/**
 * Timezone-safe date helpers.
 *
 * WhenToStream publishes calendar dates ("November 3, 2026") with no time or
 * timezone. We deliberately treat those as local calendar dates: a release is
 * available on the user's local date, not at an arbitrary UTC instant.
 */

export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

const MONTH_LOOKUP = Object.fromEntries(
  MONTH_NAMES.map((name, index) => [name.toLowerCase(), index])
);

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function pad2(value) {
  return String(value).padStart(2, '0');
}

/** "November 3, 2026" -> "2026-11-03" (or null). */
export function parseLongDate(text) {
  if (!text) return null;
  const match = String(text).trim().match(/^([A-Za-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/);
  if (!match) return null;
  const month = MONTH_LOOKUP[match[1].toLowerCase()];
  if (month === undefined) return null;
  const day = Number(match[2]);
  const year = Number(match[3]);
  if (!isValidYmd(year, month + 1, day)) return null;
  return `${year}-${pad2(month + 1)}-${pad2(day)}`;
}

function isValidYmd(year, month, day) {
  if (year < 1900 || year > 2200) return false;
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

/** Parse "YYYY-MM-DD" into a Date at local midnight. */
export function parseISODateLocal(iso) {
  if (!iso) return null;
  const match = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!isValidYmd(year, month, day)) return null;
  return new Date(year, month - 1, day, 0, 0, 0, 0);
}

/** Format a Date as a local "YYYY-MM-DD" (never use toISOString here). */
export function toISODateLocal(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
}

/** Whole calendar days from `now` until the release date (negative = past). */
export function daysUntil(iso, now = new Date()) {
  const release = parseISODateLocal(iso);
  if (!release) return null;
  const today = startOfDay(now);
  return Math.round((release.getTime() - today.getTime()) / 86400000);
}

export function formatReleaseDate(iso, { long = false, weekday = false } = {}) {
  const date = parseISODateLocal(iso);
  if (!date) return 'Date unknown';
  const options = long
    ? { weekday: weekday ? 'long' : undefined, month: 'long', day: 'numeric', year: 'numeric' }
    : { month: 'short', day: 'numeric', year: 'numeric' };
  return date.toLocaleDateString('en-US', options);
}

export function formatMonthKey(key, { short = false } = {}) {
  const match = String(key || '').match(/^(\d{4})-(\d{2})$/);
  if (!match) return 'Unknown month';
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  if (month < 0 || month > 11) return 'Unknown month';
  return `${short ? MONTH_SHORT[month] : MONTH_NAMES[month]} ${year}`;
}

export function monthKeyOf(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`;
}

export function addMonths(date, count) {
  const result = new Date(date.getFullYear(), date.getMonth() + count, 1, 0, 0, 0, 0);
  return result;
}

export function monthKeyToUrl(key) {
  const match = String(key || '').match(/^(\d{4})-(\d{2})$/);
  if (!match) return '';
  const month = Number(match[2]);
  if (month < 1 || month > 12) return '';
  const slug = MONTH_NAMES[month - 1].toLowerCase();
  return `https://whentostream.com/streaming-${slug}-${match[1]}/`;
}

export function urlToMonthKey(url) {
  try {
    const path = new URL(String(url), 'https://whentostream.com').pathname;
    const match = path.match(/\/streaming-([a-z]+)-(\d{4})\/?$/i);
    if (!match) return null;
    const month = MONTH_LOOKUP[match[1].toLowerCase()];
    if (month === undefined) return null;
    return `${match[2]}-${pad2(month + 1)}`;
  } catch {
    return null;
  }
}

export function formatDateTime(iso) {
  if (!iso) return 'Never';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Never';
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
}

/** Friendly countdown such as "Today", "Tomorrow", "in 4 days". */
export function countdownLabel(iso, now = new Date()) {
  const days = daysUntil(iso, now);
  if (days === null) return 'Date unknown';
  if (days < 0) return `Released ${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'} ago`;
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days < 7) return `In ${days} days`;
  if (days < 31) {
    const weeks = Math.floor(days / 7);
    const rest = days % 7;
    return rest === 0 ? `In ${weeks} week${weeks === 1 ? '' : 's'}` : `In ${weeks}w ${rest}d`;
  }
  return `In ${Math.round(days / 30)} months`;
}
