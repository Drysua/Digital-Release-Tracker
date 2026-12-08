/**
 * Single source of truth for availability status.
 *
 * UPCOMING       release is more than 7 calendar days away
 * AVAILABLE SOON release is within the next 7 calendar days
 * AVAILABLE NOW  release date has arrived (local calendar date)
 * WATCHED        user marked the movie as watched (overrides the rest)
 * DATE UNKNOWN   no trustworthy release date is stored
 */

import { daysUntil } from './dates.js';

export const STATUS = Object.freeze({
  AVAILABLE: 'available',
  SOON: 'soon',
  UPCOMING: 'upcoming',
  WATCHED: 'watched',
  UNKNOWN: 'unknown'
});

export const STATUS_META = Object.freeze({
  [STATUS.AVAILABLE]: {
    label: 'AVAILABLE NOW',
    shortLabel: 'Available',
    tone: 'success'
  },
  [STATUS.SOON]: {
    label: 'AVAILABLE SOON',
    shortLabel: 'Soon',
    tone: 'warning'
  },
  [STATUS.UPCOMING]: {
    label: 'UPCOMING',
    shortLabel: 'Upcoming',
    tone: 'accent'
  },
  [STATUS.WATCHED]: {
    label: 'WATCHED',
    shortLabel: 'Watched',
    tone: 'watched'
  },
  [STATUS.UNKNOWN]: {
    label: 'DATE UNKNOWN',
    shortLabel: 'Unknown',
    tone: 'muted'
  }
});

export function getMovieStatus(movie, watchEntry = null, now = new Date()) {
  if (watchEntry && watchEntry.watched) return STATUS.WATCHED;
  if (!movie || !movie.releaseDate) return STATUS.UNKNOWN;
  const days = daysUntil(movie.releaseDate, now);
  if (days === null) return STATUS.UNKNOWN;
  if (days <= 0) return STATUS.AVAILABLE;
  if (days <= 7) return STATUS.SOON;
  return STATUS.UPCOMING;
}

export function getStatusMeta(status) {
  return STATUS_META[status] || STATUS_META[STATUS.UNKNOWN];
}

/** True once the local release date has arrived. Never guess. */
export function isReleased(movie, now = new Date()) {
  if (!movie || !movie.releaseDate) return false;
  const days = daysUntil(movie.releaseDate, now);
  return days !== null && days <= 0;
}

export function isUpcoming(movie, now = new Date()) {
  const days = daysUntil(movie?.releaseDate, now);
  return days !== null && days > 0;
}

export function getDaysUntilRelease(movie, now = new Date()) {
  return daysUntil(movie?.releaseDate, now);
}

/**
 * Return a movie as it was listed on a specific monthly page. A film can appear
 * on more than one month page with different dates; the cached record keeps the
 * earliest date as its canonical release, while Discover can show the date that
 * belongs to the month the user is browsing.
 */
export function getMovieForMonth(movie, month) {
  if (!movie || !month || month === 'all') return movie;
  const listingDate = movie.listingDates?.[month];
  return {
    ...movie,
    ...(listingDate ? { releaseDate: listingDate, releaseMonth: month } : {}),
    viewMonth: month
  };
}

/** Sort helper: available first, then soonest release. */
export function compareByReleaseDate(a, b) {
  const aDate = a.releaseDate || '9999-99-99';
  const bDate = b.releaseDate || '9999-99-99';
  return aDate.localeCompare(bDate);
}
