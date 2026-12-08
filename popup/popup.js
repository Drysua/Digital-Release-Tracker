/**
 * Popup controller: loads state from chrome.storage, routes between the four
 * sections, and dispatches every user action. Rendering is template based and
 * re-runs on storage changes so background syncs appear live.
 */

import {
  KEYS,
  addToWatchlist,
  ensureDefaults,
  getMeta,
  getMovies,
  getNotificationHistory,
  getSettings,
  getSyncState,
  getWatchlist,
  removeFromWatchlist,
  saveSettings,
  setWatched
} from '../storage/database.js';
import { escapeHtml, formatRelativeTime, safeHttpUrl } from '../utils/helpers.js';
import { hydrateIcons, icons } from './components/icons.js';
import { renderHome } from './components/home.js';
import { renderWatchlist, watchlistRowsHtml } from './components/watchlist.js';
import {
  discoverCountText,
  discoverResultsHtml,
  renderDiscover
} from './components/discover.js';
import { renderSettings } from './components/settings.js';
import { renderConfirmClear, renderMovieModal } from './components/movie-modal.js';

const VIEWS = new Set(['home', 'watchlist', 'discover', 'settings']);

const state = {
  movies: {},
  watchlist: {},
  settings: {},
  sync: {},
  notifications: {},
  meta: {},
  tab: 'home',
  tabInitialized: false,
  ui: {
    listFilter: 'all',
    listSort: 'release',
    discoverSearch: '',
    discoverMonth: 'all',
    discoverStatus: 'all',
    discoverSort: 'release',
    modal: null,
    modalContext: null,
    modalMonth: null,
    confirmClear: false,
    enrichingId: null
  }
};

const viewEl = document.getElementById('view');
const modalRoot = document.getElementById('modal-root');
const statusEl = document.getElementById('global-status');
const toastEl = document.getElementById('toast');
const lastSyncEl = document.getElementById('last-sync');
const syncBtn = document.getElementById('sync-btn');
const tabBadge = document.getElementById('tab-badge');

let toastTimer = null;
let reloadTimer = null;
let previousSyncStatus = null;
let lastRenderedTab = null;
let enrichAttempted = new Set();

/* --------------------------------------------------------------- data load */

async function reload() {
  const [movies, watchlist, settings, sync, notifications, meta] = await Promise.all([
    getMovies(),
    getWatchlist(),
    getSettings(),
    getSyncState(),
    getNotificationHistory(),
    getMeta()
  ]);

  state.movies = movies || {};
  state.watchlist = watchlist || {};
  state.settings = settings || {};
  state.sync = sync || {};
  state.notifications = notifications || {};
  state.meta = meta || {};

  if (!state.tabInitialized) {
    state.tab = VIEWS.has(state.settings.activeTab) ? state.settings.activeTab : 'home';
    state.tabInitialized = true;
  }

  if (state.ui.modal && !state.movies[state.ui.modal]) {
    state.ui.modal = null;
    state.ui.modalContext = null;
    state.ui.modalMonth = null;
  }

  detectSyncTransition();
  render();
}

function detectSyncTransition() {
  const next = state.sync.status;
  if (previousSyncStatus === 'syncing' && next === 'success') {
    showToast('✓ Database updated');
  } else if (previousSyncStatus === 'syncing' && next === 'partial') {
    showToast('Partial update — existing data was kept', 'warning');
  } else if (previousSyncStatus === 'syncing' && next === 'error') {
    showToast(state.sync.lastError || 'Sync failed — existing data was kept', 'error');
  }
  previousSyncStatus = next;
}

/* ------------------------------------------------------------------ render */

function render() {
  renderTopbar();
  renderGlobalStatus();
  renderTabs();
  renderView();
  renderModal();
  hydrateIcons(document);
}

function renderTopbar() {
  const syncing = state.sync.status === 'syncing';
  lastSyncEl.textContent = state.sync.lastSuccessAt
    ? formatRelativeTime(state.sync.lastSuccessAt)
    : 'Never';
  syncBtn.classList.toggle('is-syncing', syncing);
  syncBtn.disabled = syncing;
  syncBtn.title = syncing ? 'Sync in progress' : 'Sync now';

  const count = Object.keys(state.watchlist).length;
  if (count > 0) {
    tabBadge.textContent = count > 99 ? '99+' : String(count);
    tabBadge.classList.remove('hidden');
  } else {
    tabBadge.classList.add('hidden');
  }
}

function renderGlobalStatus() {
  // Home has its own richer sync banner; other tabs get a compact strip.
  if (state.tab === 'home') {
    statusEl.classList.add('hidden');
    statusEl.innerHTML = '';
    return;
  }

  const sync = state.sync;
  if (sync.status === 'syncing') {
    const progress = sync.progress || {};
    const current = Number(progress.current) || 0;
    const total = Number(progress.total) || 0;
    const percent = total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 8;
    statusEl.innerHTML = `
      <div class="global-status-inner">
        <span class="spinner"></span>
        <span class="global-status-text">SYNCING MOVIES…</span>
        <span class="global-status-meta">${total > 0 ? `${current}/${total}` : ''}</span>
      </div>
      <div class="progress-track progress-track--slim"><div class="progress-fill" style="width:${percent}%"></div></div>`;
    statusEl.className = 'global-status is-syncing';
  } else if (sync.status === 'error') {
    statusEl.innerHTML = `
      <div class="global-status-inner">
        <span class="global-status-icon">${icons.alert}</span>
        <span class="global-status-text">${escapeHtml(sync.lastError || 'Sync failed. Existing data was kept.')}</span>
        <button class="global-status-action" type="button" data-action="sync">RETRY</button>
      </div>`;
    statusEl.className = 'global-status is-error';
  } else if (sync.status === 'partial') {
    statusEl.innerHTML = `
      <div class="global-status-inner">
        <span class="global-status-icon">${icons.info}</span>
        <span class="global-status-text">${escapeHtml(sync.lastError || 'Partial update. Existing data was kept.')}</span>
      </div>`;
    statusEl.className = 'global-status is-warning';
  } else {
    statusEl.classList.add('hidden');
    statusEl.innerHTML = '';
    return;
  }
  statusEl.classList.remove('hidden');
  hydrateIcons(statusEl);
}

function renderTabs() {
  document.querySelectorAll('#tabbar .tab').forEach((button) => {
    const active = button.dataset.tab === state.tab;
    button.classList.toggle('is-active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
}

function renderView() {
  const now = new Date();
  const changedTab = lastRenderedTab !== state.tab;

  switch (state.tab) {
    case 'watchlist':
      viewEl.innerHTML = renderWatchlist(state, now);
      break;
    case 'discover':
      viewEl.innerHTML = renderDiscover(state, now);
      break;
    case 'settings':
      viewEl.innerHTML = renderSettings(state);
      break;
    case 'home':
    default:
      viewEl.innerHTML = renderHome(state, now);
      break;
  }

  hydrateIcons(viewEl);
  if (changedTab) {
    viewEl.scrollTop = 0;
    lastRenderedTab = state.tab;
  }
}

function renderModal() {
  if (state.ui.confirmClear) {
    modalRoot.innerHTML = renderConfirmClear();
    modalRoot.classList.remove('hidden');
    modalRoot.setAttribute('aria-hidden', 'false');
    hydrateIcons(modalRoot);
    return;
  }

  if (state.ui.modal) {
    const html = renderMovieModal(state, state.ui.modal, new Date());
    if (html) {
      modalRoot.innerHTML = html;
      modalRoot.classList.remove('hidden');
      modalRoot.setAttribute('aria-hidden', 'false');
      hydrateIcons(modalRoot);
      return;
    }
    state.ui.modal = null;
  }

  modalRoot.innerHTML = '';
  modalRoot.classList.add('hidden');
  modalRoot.setAttribute('aria-hidden', 'true');
}

/* ---------------------------------------------------------------- actions */

function showToast(message, type = 'success') {
  toastEl.textContent = message;
  toastEl.className = `toast is-visible toast--${type}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.classList.remove('is-visible');
  }, 3400);
}

function switchTab(tab) {
  if (!VIEWS.has(tab) || state.tab === tab) return;
  state.tab = tab;
  state.ui.modal = null;
  state.ui.modalContext = null;
  state.ui.modalMonth = null;
  state.ui.confirmClear = false;
  saveSettings({ activeTab: tab }).catch(() => {});
  render();
}

function openDetail(movieId, month = null) {
  const movie = state.movies[movieId];
  if (!movie) return;
  state.ui.confirmClear = false;
  state.ui.modal = movieId;
  state.ui.modalContext = state.tab === 'home' ? 'home' : 'full';
  state.ui.modalMonth = month;
  renderModal();

  if (!movie.detailsFetchedAt && !enrichAttempted.has(movieId)) {
    enrichAttempted.add(movieId);
    state.ui.enrichingId = movieId;
    renderModal();
    chrome.runtime.sendMessage({ type: 'ENRICH_MOVIE', movieId })
      .then((response) => {
        state.ui.enrichingId = null;
        if (!response?.ok) showToast('Could not load extra details', 'warning');
        return reload();
      })
      .catch(() => {
        state.ui.enrichingId = null;
        showToast('Could not load extra details', 'warning');
        renderModal();
      });
  }
}

function closeModal() {
  state.ui.modal = null;
  state.ui.modalContext = null;
  state.ui.modalMonth = null;
  state.ui.confirmClear = false;
  state.ui.enrichingId = null;
  renderModal();
}

async function toggleTrack(movieId) {
  const existing = state.watchlist[movieId];
  try {
    if (existing) {
      await removeFromWatchlist(movieId);
      showToast('Removed from My List', 'info');
    } else {
      const result = await addToWatchlist(movieId);
      if (result.added) {
        showToast('Added to My List');
        const movie = state.movies[movieId];
        if (movie && !movie.detailsFetchedAt) {
          chrome.runtime.sendMessage({ type: 'ENRICH_MOVIE', movieId }).catch(() => {});
        }
      }
    }
    await reload();
  } catch (error) {
    showToast(error.message || 'Could not update My List', 'error');
  }
}

async function toggleWatchedAction(movieId) {
  const entry = state.watchlist[movieId];
  if (!entry) return;
  try {
    await setWatched(movieId, !entry.watched);
    showToast(entry.watched ? 'Marked unwatched' : 'Marked watched');
    await reload();
  } catch (error) {
    showToast(error.message || 'Could not update movie', 'error');
  }
}

function openSource(movieId) {
  const movie = state.movies[movieId];
  const url = safeHttpUrl(movie?.sourceUrl);
  if (!url) {
    showToast('Source page unavailable', 'error');
    return;
  }
  chrome.tabs.create({ url });
}

async function syncNow() {
  if (state.sync.status === 'syncing') {
    showToast('A sync is already running', 'info');
    return;
  }
  try {
    await chrome.runtime.sendMessage({ type: 'SYNC_NOW' });
    // Toast is driven by the storage status transition.
    await reload();
  } catch (error) {
    showToast(error.message || 'Sync failed — existing data was kept', 'error');
    await reload();
  }
}

async function saveSetting(key, value) {
  try {
    await saveSettings({ [key]: value });
    if (key === 'syncIntervalHours' || key === 'monthsAhead') {
      chrome.runtime.sendMessage({ type: 'SETTINGS_UPDATED' }).catch(() => {});
    }
    await reload();
  } catch (error) {
    showToast(error.message || 'Could not save setting', 'error');
  }
}

async function confirmClear() {
  try {
    const result = await chrome.runtime.sendMessage({ type: 'CLEAR_DATABASE' });
    state.ui.confirmClear = false;
    state.ui.modal = null;
    state.ui.modalContext = null;
    state.ui.modalMonth = null;
    renderModal();
    if (result?.ok) {
      showToast(`Database cleared. Kept ${result.keptMovies} tracked movie${result.keptMovies === 1 ? '' : 's'}.`);
    } else {
      showToast(result?.error || 'Could not clear database', 'error');
    }
    await reload();
  } catch (error) {
    showToast(error.message || 'Could not clear database', 'error');
  }
}

async function testNotification() {
  try {
    const result = await chrome.runtime.sendMessage({ type: 'SEND_TEST_NOTIFICATION' });
    if (result?.ok) showToast('Test notification sent');
    else showToast(result?.error || 'Could not send notification', 'error');
  } catch (error) {
    showToast(error.message || 'Could not send notification', 'error');
  }
}

function refreshWatchlistResults() {
  const container = document.getElementById('watchlist-results');
  if (!container) return;
  container.innerHTML = watchlistRowsHtml(state, new Date());
  hydrateIcons(container);
}

function refreshDiscoverResults() {
  const container = document.getElementById('discover-results');
  if (container) {
    container.innerHTML = discoverResultsHtml(state, new Date());
    hydrateIcons(container);
  }
  const count = document.getElementById('discover-count');
  if (count) count.textContent = discoverCountText(state, new Date());
}

function updateSearchClearButton() {
  const input = document.getElementById('discover-search');
  if (!input) return;
  const box = input.closest('.search-box');
  if (!box) return;
  const existing = box.querySelector('.search-clear');
  if (state.ui.discoverSearch && !existing) {
    const button = document.createElement('button');
    button.className = 'search-clear';
    button.type = 'button';
    button.dataset.action = 'clear-search';
    button.setAttribute('aria-label', 'Clear search');
    button.innerHTML = icons.close;
    box.appendChild(button);
  } else if (!state.ui.discoverSearch && existing) {
    existing.remove();
  }
}

/* ----------------------------------------------------------------- events */

function onActionClick(event) {
  const target = event.target.closest('[data-action]');
  if (!target) return;
  const action = target.dataset.action;

  if (target.tagName === 'A') event.preventDefault();

  switch (action) {
    case 'tab':
      switchTab(target.dataset.tab);
      break;
    case 'sync':
      syncNow();
      break;
    case 'open-detail':
      openDetail(target.dataset.id, target.dataset.month || null);
      break;
    case 'close-modal':
      closeModal();
      break;
    case 'toggle-track':
      toggleTrack(target.dataset.id);
      break;
    case 'remove-track':
      toggleTrack(target.dataset.id);
      break;
    case 'toggle-watched':
      toggleWatchedAction(target.dataset.id);
      break;
    case 'open-source':
      openSource(target.dataset.id);
      break;
    case 'list-filter':
      state.ui.listFilter = target.dataset.filter || 'all';
      renderView();
      break;
    case 'discover-month':
      state.ui.discoverMonth = target.dataset.month || 'all';
      renderView();
      break;
    case 'discover-status':
      state.ui.discoverStatus = target.dataset.status || 'all';
      renderView();
      break;
    case 'clear-search':
      state.ui.discoverSearch = '';
      renderView();
      break;
    case 'reset-discover':
      state.ui.discoverSearch = '';
      state.ui.discoverMonth = 'all';
      state.ui.discoverStatus = 'all';
      state.ui.discoverSort = 'release';
      renderView();
      break;
    case 'set-interval':
      saveSetting('syncIntervalHours', Number(target.dataset.value) || 6);
      break;
    case 'clear-db':
      state.ui.confirmClear = true;
      state.ui.modal = null;
      state.ui.modalContext = null;
      state.ui.modalMonth = null;
      renderModal();
      break;
    case 'cancel-clear':
      state.ui.confirmClear = false;
      renderModal();
      break;
    case 'confirm-clear':
      confirmClear();
      break;
    case 'test-notification':
      testNotification();
      break;
    case 'open-wts':
      chrome.tabs.create({ url: 'https://whentostream.com/' });
      break;
    default:
      break;
  }
}

function onChange(event) {
  const target = event.target.closest('[data-action]');
  if (!target) return;
  const action = target.dataset.action;

  if (action === 'toggle-setting') {
    saveSetting(target.dataset.setting, target.checked);
  } else if (action === 'set-months-ahead') {
    saveSetting('monthsAhead', Number(target.value) || 3);
  } else if (action === 'list-sort') {
    state.ui.listSort = target.value;
    refreshWatchlistResults();
  } else if (action === 'discover-sort') {
    state.ui.discoverSort = target.value;
    refreshDiscoverResults();
  }
}

function onInput(event) {
  if (event.target.id !== 'discover-search') return;
  state.ui.discoverSearch = event.target.value;
  updateSearchClearButton();
  refreshDiscoverResults();
}

function onKeydown(event) {
  if (event.key === 'Escape') {
    if (state.ui.confirmClear) {
      state.ui.confirmClear = false;
      renderModal();
    } else if (state.ui.modal) {
      closeModal();
    }
    return;
  }

  if (event.key !== 'Enter' && event.key !== ' ') return;
  const target = event.target;
  if (!target || target.matches('input, select, textarea, button, a')) return;
  if (target.matches('[role="button"][data-action]')) {
    event.preventDefault();
    target.click();
  }
}

function onImageError(event) {
  const image = event.target;
  if (image?.tagName === 'IMG' && image.hasAttribute('data-poster')) {
    image.closest('.poster')?.classList.add('is-missing');
  }
}

function bindEvents() {
  document.addEventListener('click', onActionClick);
  document.addEventListener('change', onChange);
  document.addEventListener('input', onInput);
  document.addEventListener('keydown', onKeydown);
  document.addEventListener('error', onImageError, true);

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    const changedKeys = Object.keys(changes);
    if (!changedKeys.some((key) => Object.values(KEYS).includes(key))) return;

    const onlySyncState = changedKeys.length === 1 && changedKeys[0] === KEYS.SYNC;
    const nextSync = onlySyncState ? changes[KEYS.SYNC].newValue : null;
    if (onlySyncState && nextSync?.status === 'syncing') {
      state.sync = nextSync;
      renderTopbar();
      renderGlobalStatus();
      if (state.tab === 'home') renderView();
      return;
    }

    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => {
      reload().catch((error) => console.warn('[DRT] Popup reload failed:', error));
    }, 120);
  });
}

async function maybeAutoSync() {
  if (!state.settings.autoSyncOnOpen) return;
  if (state.sync.status === 'syncing') return;

  const intervalMs = Math.max(1, Number(state.settings.syncIntervalHours) || 6) * 60 * 60 * 1000;
  const last = Date.parse(state.sync.lastSuccessAt || '');
  const stale = !Number.isFinite(last) || Date.now() - last > intervalMs;
  const lastAttempt = Number(sessionStorage.getItem('drt-auto-attempt') || 0);
  const cooldownPassed = Date.now() - lastAttempt > 5 * 60 * 1000;

  if (stale && cooldownPassed) {
    sessionStorage.setItem('drt-auto-attempt', String(Date.now()));
    syncNow();
  }
}

async function init() {
  // Bind first so the recovery button rendered by a failed init still works.
  bindEvents();
  try {
    await ensureDefaults();
    await reload();
    await maybeAutoSync();
  } catch (error) {
    console.error('[DRT] Popup init failed:', error);
    viewEl.innerHTML = `
      <div class="empty">
        <div class="empty-icon">${icons.alert}</div>
        <h2 class="empty-title">Could not load data</h2>
        <p class="empty-text">${escapeHtml(error.message || 'Unknown storage error')}</p>
        <button class="btn btn--primary" type="button" data-action="sync">RETRY</button>
      </div>`;
    hydrateIcons(viewEl);
  }
}

init();
