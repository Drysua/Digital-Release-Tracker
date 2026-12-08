/**
 * MV3 background service worker.
 *
 * Responsibilities:
 *  - keep a chrome.alarms schedule in sync with the user's interval
 *  - fetch WhenToStream monthly pages, merge results defensively
 *  - detect tracked-movie availability transitions and notify
 *  - enrich a couple of movie pages per sync (paced, best effort)
 *
 * It never deletes cached movies or the watchlist because a request failed.
 */

import {
  applyMovieDetails,
  clearDatabase,
  ensureDefaults,
  getMeta,
  getMovies,
  getSettings,
  getSyncState,
  getWatchlist,
  mergeMovieRecords,
  saveMeta,
  saveMovies,
  saveSyncState
} from '../storage/database.js';
import { fetchMovieDetails, syncFromSource } from '../scraper/whentostream.js';
import {
  evaluateAndSendNotifications,
  handleNotificationClick,
  sendTestNotification
} from '../notifications/notification-manager.js';
import { sleep } from '../utils/helpers.js';

const SYNC_ALARM = 'drt-auto-sync';
const NOTIFICATION_ALARM = 'drt-notification-check';
const NOTIFICATION_CHECK_MINUTES = 60;
const ENRICH_COOLDOWN_MS = 5000;
const DETAIL_TTL_MS = 21 * 24 * 60 * 60 * 1000;

let activeSync = null;
let activeEnrich = null;
let activeCheck = null;
let lastEnrichStartedAt = 0;

function alarmGet(name) {
  return new Promise((resolve) => chrome.alarms.get(name, (alarm) => resolve(alarm || null)));
}

function alarmCreate(name, info) {
  return new Promise((resolve) => chrome.alarms.create(name, info, () => resolve()));
}

/** Recreate the alarms if they are missing or the sync interval changed. */
async function ensureAlarm({ force = false } = {}) {
  const settings = await getSettings();
  const periodInMinutes = Math.max(1, Number(settings.syncIntervalHours) || 6) * 60;
  const existing = await alarmGet(SYNC_ALARM);
  if (!existing || force || existing.periodInMinutes !== periodInMinutes) {
    await alarmCreate(SYNC_ALARM, {
      periodInMinutes,
      delayInMinutes: Math.min(periodInMinutes, 1)
    });
  }

  // The hourly check is intentionally independent of the sync interval: a
  // 24-hour sync must still be able to deliver a one-day-before reminder and
  // an availability alert on the correct local date.
  const notificationAlarm = await alarmGet(NOTIFICATION_ALARM);
  if (!notificationAlarm || force || notificationAlarm.periodInMinutes !== NOTIFICATION_CHECK_MINUTES) {
    await alarmCreate(NOTIFICATION_ALARM, {
      periodInMinutes: NOTIFICATION_CHECK_MINUTES,
      delayInMinutes: 1
    });
  }
  return periodInMinutes;
}

async function enrichMovie(movieId, { force = false } = {}) {
  const movies = await getMovies();
  const movie = movies[movieId];
  if (!movie) throw new Error('Movie not found');
  if (!movie.sourceUrl) throw new Error('Movie has no source page');

  const fetchedAt = Date.parse(movie.detailsFetchedAt || '');
  if (!force && Number.isFinite(fetchedAt) && Date.now() - fetchedAt < DETAIL_TTL_MS) {
    return movie;
  }

  const result = await fetchMovieDetails(movie.sourceUrl);
  if (!result.ok) throw new Error(result.error || 'Could not load movie details');

  const current = await getMovies();
  if (!current[movieId]) return null;
  current[movieId] = applyMovieDetails(current[movieId], result.details);
  await saveMovies(current);
  return current[movieId];
}

/** Enrich a small number of missing detail pages, tracked movies first. */
async function enrichPending(max = 2) {
  if (activeEnrich) return activeEnrich;
  if (Date.now() - lastEnrichStartedAt < ENRICH_COOLDOWN_MS) return [];

  activeEnrich = (async () => {
    lastEnrichStartedAt = Date.now();
    const [movies, watchlist] = await Promise.all([getMovies(), getWatchlist()]);
    const candidates = Object.values(movies)
      .filter((movie) => {
        if (!movie.sourceUrl) return false;
        const fetchedAt = Date.parse(movie.detailsFetchedAt || '');
        return !Number.isFinite(fetchedAt) || Date.now() - fetchedAt > DETAIL_TTL_MS;
      })
      .sort((a, b) => {
        const aTracked = watchlist[a.id] ? 1 : 0;
        const bTracked = watchlist[b.id] ? 1 : 0;
        if (aTracked !== bTracked) return bTracked - aTracked;
        return String(b.firstSeenAt || '').localeCompare(String(a.firstSeenAt || ''));
      })
      .slice(0, Math.max(0, max));

    const enriched = [];
    for (const movie of candidates) {
      try {
        await enrichMovie(movie.id);
        enriched.push(movie.id);
      } catch (error) {
        console.warn(`[DRT] Detail enrichment skipped for ${movie.id}:`, error.message);
      }
      await sleep(1500);
    }
    return enriched;
  })().finally(() => {
    activeEnrich = null;
  });

  return activeEnrich;
}

async function runSync(reason = 'manual') {
  if (activeSync) return activeSync;

  activeSync = (async () => {
    const startedAt = new Date().toISOString();
    const settings = await getSettings();
    const meta = await getMeta();

    await saveSyncState({
      status: 'syncing',
      lastAttemptAt: startedAt,
      lastError: null,
      progress: { current: 0, total: 0, label: 'Connecting to WhenToStream…' },
      warnings: []
    });

    try {
      const result = await syncFromSource({
        monthsBehind: settings.monthsBehind,
        monthsAhead: settings.monthsAhead,
        previousCounts: meta.monthCounts || {},
        onProgress: (progress) => {
          saveSyncState({ progress }).catch(() => {});
        }
      });

      if (!result.ok) {
        const message = result.errors[0] || 'Synchronization failed. Existing data was kept.';
        await saveSyncState({
          status: 'error',
          lastError: message,
          progress: null,
          pagesProcessed: result.fetchedPages || 0,
          warnings: result.warnings || []
        });
        return {
          ok: false,
          error: message,
          keptExistingData: true,
          warnings: result.warnings || []
        };
      }

      const beforeMovies = await getMovies();
      const nowIso = new Date().toISOString();
      const afterMovies = { ...beforeMovies };
      let newMovies = 0;

      for (const incoming of result.movies) {
        const existing = afterMovies[incoming.id];
        if (!existing) newMovies += 1;
        afterMovies[incoming.id] = mergeMovieRecords(existing, incoming, nowIso);
      }

      await saveMovies(afterMovies);

      const watchlist = await getWatchlist();
      const notifications = await evaluateAndSendNotifications({
        afterMovies,
        watchlist,
        settings,
        now: new Date()
      });

      await saveMeta({
        ...meta,
        monthCounts: { ...(meta.monthCounts || {}), ...result.monthCounts },
        discoveredMonths: result.discoveredMonths,
        lastSyncAt: nowIso
      });

      const warning = result.errors[0] || result.warnings[0] || null;
      await saveSyncState({
        status: result.partial ? 'partial' : 'success',
        lastSuccessAt: nowIso,
        lastError: result.partial ? warning : null,
        progress: null,
        moviesFound: result.movies.length,
        newMovies,
        pagesProcessed: result.fetchedPages,
        warnings: result.warnings || []
      });

      // Best effort and never allowed to fail the sync.
      enrichPending(2).catch((error) => {
        console.warn('[DRT] Enrichment pass failed:', error.message);
      });

      return {
        ok: true,
        reason,
        moviesFound: result.movies.length,
        newMovies,
        notifications: notifications.length,
        warnings: result.warnings || [],
        errors: result.errors || [],
        partial: Boolean(result.partial),
        pagesProcessed: result.fetchedPages
      };
    } catch (error) {
      const message = error?.message || 'Synchronization failed. Existing data was kept.';
      await saveSyncState({
        status: 'error',
        lastError: message,
        progress: null
      });
      console.error('[DRT] Sync failed:', error);
      return { ok: false, error: message, keptExistingData: true };
    } finally {
      activeSync = null;
    }
  })();

  return activeSync;
}

async function maybeSyncOnStartup() {
  try {
    const [settings, state] = await Promise.all([getSettings(), getSyncState()]);
    const intervalMs = Math.max(1, Number(settings.syncIntervalHours) || 6) * 60 * 60 * 1000;
    const last = Date.parse(state.lastSuccessAt || '');
    const stale = !Number.isFinite(last) || Date.now() - last > intervalMs;
    if (stale) await runSync('startup');
  } catch (error) {
    console.warn('[DRT] Startup sync check failed:', error.message);
  }
}

/**
 * Fast, network-free notification pass. The hourly alarm uses this so release
 * dates are honored even when the user's sync interval is 12 or 24 hours.
 */
async function checkNotifications() {
  if (activeSync) return [];
  if (activeCheck) return activeCheck;

  activeCheck = (async () => {
    const [movies, watchlist, settings] = await Promise.all([
      getMovies(),
      getWatchlist(),
      getSettings()
    ]);
    if (!settings.notificationsEnabled) return [];
    return evaluateAndSendNotifications({
      afterMovies: movies,
      watchlist,
      settings,
      now: new Date()
    });
  })().finally(() => {
    activeCheck = null;
  });

  return activeCheck;
}

/* ------------------------------------------------------------------ events */

chrome.runtime.onInstalled.addListener(async (details) => {
  try {
    await ensureDefaults();
    await ensureAlarm({ force: true });
    if (details.reason === 'install' || details.reason === 'update') {
      runSync(details.reason).catch(() => {});
    }
  } catch (error) {
    console.error('[DRT] Install setup failed:', error);
  }
});

chrome.runtime.onStartup.addListener(async () => {
  try {
    await ensureDefaults();
    await ensureAlarm();
    await maybeSyncOnStartup();
    await checkNotifications();
  } catch (error) {
    console.error('[DRT] Startup failed:', error);
  }
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === SYNC_ALARM) {
    runSync('alarm').catch(() => {});
  } else if (alarm.name === NOTIFICATION_ALARM) {
    checkNotifications().catch(() => {});
  }
});

chrome.notifications.onClicked.addListener((notificationId) => {
  handleNotificationClick(notificationId);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const type = message?.type;

  if (type === 'SYNC_NOW') {
    runSync('manual').then(sendResponse).catch((error) => {
      sendResponse({ ok: false, error: error?.message || 'Synchronization failed' });
    });
    return true;
  }

  if (type === 'ENRICH_MOVIE') {
    enrichMovie(message.movieId, { force: Boolean(message.force) })
      .then((movie) => sendResponse({ ok: Boolean(movie), movie }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (type === 'SETTINGS_UPDATED') {
    ensureAlarm()
      .then((period) => sendResponse({ ok: true, period }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (type === 'CLEAR_DATABASE') {
    if (activeSync || activeEnrich) {
      sendResponse({ ok: false, error: 'Wait for the current background update to finish before clearing data.' });
      return false;
    }
    clearDatabase()
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (type === 'SEND_TEST_NOTIFICATION') {
    sendTestNotification()
      .then((id) => sendResponse({ ok: true, id }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (type === 'GET_SYNC_STATE') {
    getSyncState()
      .then((state) => sendResponse({ ok: true, state }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  return false;
});

// A fresh service worker may have been woken without an install/startup event.
ensureDefaults()
  .then(() => ensureAlarm())
  .catch((error) => console.warn('[DRT] Worker init failed:', error.message));
