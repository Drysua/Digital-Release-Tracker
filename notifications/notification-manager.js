/**
 * Desktop notification orchestration.
 *
 * Rules:
 *  - only movies in the watchlist can produce notifications
 *  - a movie that was already available when it was added is never announced
 *  - dedupe keys include the release date, so a rescheduled movie can notify
 *    again when its new date arrives
 *  - history lives in chrome.storage.local and survives Chrome restarts
 */

import {
  getNotificationHistory,
  recordNotification
} from '../storage/database.js';
import { STATUS, getMovieStatus } from '../utils/movie-status.js';
import { daysUntil, formatReleaseDate, toISODateLocal } from '../utils/dates.js';
import { hashString, safeHttpUrl } from '../utils/helpers.js';

const ICON_URL = 'assets/icons/icon128.png';

function keyFor(type, movie) {
  return `${type}:${movie.id}:${movie.releaseDate || 'unknown'}`;
}

function notificationIdFor(type, movie) {
  return `drt_${type}_${hashString(`${movie.id}:${movie.releaseDate || 'unknown'}`)}`;
}

function alreadyNotified(history, key, settings, now) {
  const record = history[key];
  if (!record) return false;
  if (settings.avoidDuplicates !== false) return true;
  const sentAt = Date.parse(record.sentAt);
  if (!Number.isFinite(sentAt)) return true;
  // With duplicate protection disabled, still avoid spamming on every 6h sync.
  return now.getTime() - sentAt < 24 * 60 * 60 * 1000;
}

function createNotification(id, options) {
  return new Promise((resolve, reject) => {
    chrome.notifications.create(id, options, (createdId) => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve(createdId);
    });
  });
}

async function deliver({ type, movie, now }) {
  const isAvailable = type === 'available';
  const id = notificationIdFor(type, movie);
  const releaseLabel = formatReleaseDate(movie.releaseDate, { long: true });

  const options = {
    type: 'basic',
    iconUrl: chrome.runtime.getURL(ICON_URL),
    title: isAvailable ? '🎬 Movie Available Now!' : '🎬 Releasing Tomorrow',
    message: isAvailable
      ? `${movie.title} is now available digitally!`
      : `${movie.title} releases digitally tomorrow (${releaseLabel}).`,
    contextMessage: `Digital Release Tracker • ${releaseLabel}`,
    priority: 2,
    silent: false
  };

  await createNotification(id, options);

  const key = keyFor(type, movie);
  const record = {
    key,
    notificationId: id,
    movieId: movie.id,
    movieTitle: movie.title,
    sourceUrl: movie.sourceUrl,
    type,
    releaseDate: movie.releaseDate || null,
    sentAt: now.toISOString()
  };
  await recordNotification(key, record);
  return record;
}

let evaluationQueue = Promise.resolve();

/**
 * Serialize notification evaluations. A sync completion and the hourly
 * reminder check can otherwise read the same empty history and both deliver
 * the same alert.
 */
export function evaluateAndSendNotifications(options = {}) {
  const result = evaluationQueue.then(() => evaluateInternal(options));
  evaluationQueue = result.then(() => {}, () => {});
  return result;
}

/**
 * Evaluate tracked movies after a sync and deliver any notifications they
 * deserve. Notification history is the source of truth for "already sent";
 * the stored release date plus the watchlist addedAt guard against announcing
 * a movie the user added after it was already available.
 */
async function evaluateInternal({
  afterMovies = {},
  watchlist = {},
  settings = {},
  now = new Date()
} = {}) {
  const sent = [];
  if (!settings.notificationsEnabled) return sent;

  const history = await getNotificationHistory();

  for (const [movieId, entry] of Object.entries(watchlist)) {
    if (!entry || entry.watched) continue;
    const movie = afterMovies[movieId];
    if (!movie || !movie.releaseDate) continue;

    const newStatus = getMovieStatus(movie, entry, now);

    if (settings.notifyOnAvailable !== false && newStatus === STATUS.AVAILABLE) {
      // Do not announce a movie that was already out when it was added. The
      // transition itself is represented by the stored release date and the
      // notification history key, not by comparing two snapshots: both would
      // be evaluated with today's date and the transition would be invisible.
      const addedISO = entry.addedAt ? toISODateLocal(new Date(entry.addedAt)) : null;
      const addedOnOrAfterRelease = Boolean(addedISO && addedISO >= movie.releaseDate);
      if (addedOnOrAfterRelease) continue;

      const key = keyFor('available', movie);
      if (alreadyNotified(history, key, settings, now)) continue;
      try {
        const record = await deliver({ type: 'available', movie, now });
        history[key] = record;
        sent.push(record);
      } catch (error) {
        console.warn('[DRT] Could not send availability notification:', error.message);
      }
    }

    if (settings.notifyOneDayBefore) {
      const remaining = daysUntil(movie.releaseDate, now);
      if (remaining === 1) {
        const key = keyFor('reminder', movie);
        if (!alreadyNotified(history, key, settings, now)) {
          try {
            const record = await deliver({ type: 'reminder', movie, now });
            history[key] = record;
            sent.push(record);
          } catch (error) {
            console.warn('[DRT] Could not send reminder notification:', error.message);
          }
        }
      }
    }
  }

  return sent;
}

export async function sendTestNotification() {
  const now = new Date();
  const id = `drt_test_${now.getTime()}`;
  await createNotification(id, {
    type: 'basic',
    iconUrl: chrome.runtime.getURL(ICON_URL),
    title: '🎬 Digital Release Tracker',
    message: 'Notifications are working. You will be alerted when tracked movies go digital.',
    contextMessage: 'Test notification',
    priority: 1
  });
  return id;
}

/** Open the original movie page when a notification is clicked. */
export async function handleNotificationClick(notificationId) {
  try {
    const history = await getNotificationHistory();
    const record = Object.values(history).find((item) => item.notificationId === notificationId);
    const url = safeHttpUrl(record?.sourceUrl);
    if (url) {
      await chrome.tabs.create({ url });
    }
    chrome.notifications.clear(notificationId);
  } catch (error) {
    console.warn('[DRT] Notification click failed:', error.message);
  }
}
