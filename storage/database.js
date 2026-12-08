/**
 * chrome.storage.local persistence layer.
 *
 * Shapes:
 *   movies       { [movieId]: Movie }
 *   watchlist    { [movieId]: { movieId, addedAt, watched, watchedAt } }
 *   settings     { ...preferences }
 *   sync         { status, lastSuccessAt, lastAttemptAt, lastError, progress }
 *   notifications{ [key]: { notificationId, movieId, type, releaseDate, sentAt } }
 *   meta         { monthCounts, discoveredMonths, installedAt }
 *
 * The watchlist is intentionally stored separately from the movie cache, so a
 * failed or partial sync can never delete a user's list.
 */

import { mergeListingDates } from '../utils/helpers.js';

export const KEYS = Object.freeze({
  MOVIES: 'drt_movies',
  WATCHLIST: 'drt_watchlist',
  SETTINGS: 'drt_settings',
  SYNC: 'drt_sync',
  NOTIFICATIONS: 'drt_notifications',
  META: 'drt_meta'
});

export const DEFAULT_SETTINGS = Object.freeze({
  notificationsEnabled: true,
  notifyOnAvailable: true,
  notifyOneDayBefore: true,
  avoidDuplicates: true,
  syncIntervalHours: 6,
  monthsAhead: 3,
  monthsBehind: 1,
  activeTab: 'home',
  autoSyncOnOpen: true
});

export const DEFAULT_SYNC = Object.freeze({
  status: 'idle',
  lastSuccessAt: null,
  lastAttemptAt: null,
  lastError: null,
  progress: null,
  moviesFound: 0,
  newMovies: 0,
  pagesProcessed: 0,
  warnings: []
});

async function readKey(key, fallback) {
  const result = await chrome.storage.local.get(key);
  return result[key] === undefined ? fallback : result[key];
}

async function writeKey(key, value) {
  await chrome.storage.local.set({ [key]: value });
  return value;
}

export async function ensureDefaults() {
  const result = await chrome.storage.local.get([
    KEYS.MOVIES, KEYS.WATCHLIST, KEYS.SETTINGS, KEYS.SYNC, KEYS.NOTIFICATIONS, KEYS.META
  ]);
  const patch = {};
  if (!result[KEYS.MOVIES]) patch[KEYS.MOVIES] = {};
  if (!result[KEYS.WATCHLIST]) patch[KEYS.WATCHLIST] = {};
  if (!result[KEYS.NOTIFICATIONS]) patch[KEYS.NOTIFICATIONS] = {};
  if (!result[KEYS.META]) {
    patch[KEYS.META] = {
      monthCounts: {},
      discoveredMonths: [],
      installedAt: new Date().toISOString()
    };
  }
  const existingSettings = result[KEYS.SETTINGS] || {};
  patch[KEYS.SETTINGS] = { ...DEFAULT_SETTINGS, ...existingSettings };
  const existingSync = result[KEYS.SYNC] || {};
  patch[KEYS.SYNC] = { ...DEFAULT_SYNC, ...existingSync };
  if (Object.keys(patch).length) await chrome.storage.local.set(patch);
  return {
    settings: patch[KEYS.SETTINGS],
    sync: patch[KEYS.SYNC]
  };
}

export async function getSettings() {
  const settings = await readKey(KEYS.SETTINGS, {});
  return { ...DEFAULT_SETTINGS, ...settings };
}

export async function saveSettings(patch) {
  const current = await getSettings();
  const next = { ...current, ...patch };
  await writeKey(KEYS.SETTINGS, next);
  return next;
}

export async function getMovies() {
  return readKey(KEYS.MOVIES, {});
}

export async function saveMovies(movies) {
  return writeKey(KEYS.MOVIES, movies || {});
}

export async function getWatchlist() {
  return readKey(KEYS.WATCHLIST, {});
}

export async function saveWatchlist(watchlist) {
  return writeKey(KEYS.WATCHLIST, watchlist || {});
}

export async function addToWatchlist(movieId) {
  const watchlist = await getWatchlist();
  if (watchlist[movieId]) return { added: false, entry: watchlist[movieId] };
  const entry = {
    movieId,
    addedAt: new Date().toISOString(),
    watched: false,
    watchedAt: null
  };
  watchlist[movieId] = entry;
  await saveWatchlist(watchlist);
  return { added: true, entry };
}

export async function removeFromWatchlist(movieId) {
  const watchlist = await getWatchlist();
  if (!watchlist[movieId]) return { removed: false };
  delete watchlist[movieId];
  await saveWatchlist(watchlist);
  return { removed: true };
}

export async function setWatched(movieId, watched) {
  const watchlist = await getWatchlist();
  const entry = watchlist[movieId];
  if (!entry) return { updated: false };
  entry.watched = Boolean(watched);
  entry.watchedAt = watched ? new Date().toISOString() : null;
  watchlist[movieId] = entry;
  await saveWatchlist(watchlist);
  return { updated: true, entry };
}

export async function toggleWatched(movieId) {
  const watchlist = await getWatchlist();
  const entry = watchlist[movieId];
  if (!entry) return { updated: false };
  return setWatched(movieId, !entry.watched);
}

export async function getSyncState() {
  const state = await readKey(KEYS.SYNC, {});
  return { ...DEFAULT_SYNC, ...state };
}

export async function saveSyncState(patch) {
  const current = await getSyncState();
  const next = { ...current, ...patch };
  await writeKey(KEYS.SYNC, next);
  return next;
}

export async function getNotificationHistory() {
  return readKey(KEYS.NOTIFICATIONS, {});
}

export async function saveNotificationHistory(history) {
  // Keep the history bounded so storage never grows without limit.
  const entries = Object.entries(history || {})
    .sort((a, b) => String(b[1]?.sentAt || '').localeCompare(String(a[1]?.sentAt || '')))
    .slice(0, 500);
  return writeKey(KEYS.NOTIFICATIONS, Object.fromEntries(entries));
}

export async function recordNotification(key, record) {
  const history = await getNotificationHistory();
  history[key] = record;
  await saveNotificationHistory(history);
  return record;
}

export async function getMeta() {
  return readKey(KEYS.META, { monthCounts: {}, discoveredMonths: [], installedAt: null });
}

export async function saveMeta(patch) {
  const current = await getMeta();
  const next = { ...current, ...patch };
  await writeKey(KEYS.META, next);
  return next;
}

/** Title quality: a detail-page title beats a poster title beats a slug guess. */
function titlePriority(source) {
  if (source === 'detail') return 3;
  if (source === 'image') return 2;
  return 1;
}

export function mergeMovieRecords(existing, incoming, nowIso = new Date().toISOString()) {
  if (!existing) {
    return {
      ...incoming,
      firstSeenAt: incoming.firstSeenAt || nowIso,
      lastSeenAt: nowIso,
      updatedAt: nowIso
    };
  }

  const merged = { ...existing };

  if (incoming.title && titlePriority(incoming.titleSource) >= titlePriority(existing.titleSource)) {
    merged.title = incoming.title;
    merged.titleSource = incoming.titleSource || existing.titleSource;
  }

  if (incoming.releaseDate) {
    if (existing.releaseDate && existing.releaseDate !== incoming.releaseDate) {
      merged.previousReleaseDate = existing.releaseDate;
      merged.releaseDateChangedAt = nowIso;
    }
    merged.releaseDate = incoming.releaseDate;
    merged.releaseDateRaw = incoming.releaseDateRaw || existing.releaseDateRaw || '';
    merged.releaseMonth = incoming.releaseMonth || incoming.releaseDate.slice(0, 7);
    merged.dateConfidence = incoming.dateConfidence || existing.dateConfidence || 'confirmed';
  }

  const textFields = [
    'description', 'genre', 'director', 'cast', 'distributor', 'runtime',
    'rating', 'theaterDate', 'sourceUrl', 'monthPageUrl', 'sourceMonth',
    'backdropUrl'
  ];
  for (const field of textFields) {
    if (incoming[field]) merged[field] = incoming[field];
  }

  if (Array.isArray(incoming.genres) && incoming.genres.length) merged.genres = incoming.genres;
  const sourceMonths = [...new Set([
    ...(existing.sourceMonths || []),
    ...(incoming.sourceMonths || []),
    ...[incoming.sourceMonth, existing.sourceMonth].filter(Boolean)
  ])];
  if (sourceMonths.length) merged.sourceMonths = sourceMonths;
  merged.listingDates = mergeListingDates(existing.listingDates, incoming.listingDates);
  if (Array.isArray(incoming.platforms) && incoming.platforms.length) {
    merged.platforms = [...new Set([...(existing.platforms || []), ...incoming.platforms])];
  }
  if (incoming.posterUrl && !existing.posterUrl) {
    merged.posterUrl = incoming.posterUrl;
    merged.posterThumbUrl = incoming.posterThumbUrl || incoming.posterUrl;
  }

  merged.lastSeenAt = nowIso;
  merged.updatedAt = nowIso;
  return merged;
}

/** Merge a parsed detail page into a cached movie without losing list data. */
export function applyMovieDetails(movie, details, nowIso = new Date().toISOString()) {
  if (!movie) return movie;
  return {
    ...movie,
    title: details.title || movie.title,
    titleSource: details.title ? 'detail' : movie.titleSource,
    description: details.description || movie.description || '',
    genre: details.genre || movie.genre || '',
    genres: details.genres?.length ? details.genres : (movie.genres || []),
    director: details.director || movie.director || '',
    cast: details.cast || movie.cast || '',
    distributor: details.distributor || movie.distributor || '',
    runtime: details.runtime || movie.runtime || '',
    rating: details.rating || movie.rating || '',
    theaterDate: details.theaterDate || movie.theaterDate || '',
    backdropUrl: details.backdropUrl || movie.backdropUrl || '',
    platforms: [...new Set([...(movie.platforms || []), ...(details.platforms || [])])],
    detailsFetchedAt: nowIso,
    updatedAt: nowIso
  };
}

/**
 * Clear cached data while preserving the user's watchlist and the movie
 * records it references. Settings and notification preferences are kept.
 */
export async function clearDatabase() {
  const [movies, watchlist, meta] = await Promise.all([getMovies(), getWatchlist(), getMeta()]);
  const kept = {};
  for (const movieId of Object.keys(watchlist)) {
    if (movies[movieId]) kept[movieId] = movies[movieId];
  }
  const clearedAt = new Date().toISOString();
  await chrome.storage.local.set({
    [KEYS.MOVIES]: kept,
    [KEYS.SYNC]: { ...DEFAULT_SYNC, status: 'idle' },
    [KEYS.NOTIFICATIONS]: {},
    [KEYS.META]: {
      monthCounts: {},
      discoveredMonths: [],
      installedAt: meta?.installedAt || clearedAt,
      clearedAt
    }
  });
  return {
    keptMovies: Object.keys(kept).length,
    removedMovies: Math.max(0, Object.keys(movies).length - Object.keys(kept).length),
    watchlistCount: Object.keys(watchlist).length
  };
}
