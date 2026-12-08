/**
 * Shared, dependency-free helpers used by both the service worker and the popup.
 * Nothing in this file may touch `document` / `window`: it runs in an MV3
 * service worker where the DOM is not available.
 */

export const WTS_BASE = 'https://whentostream.com';

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '\u2013',
  mdash: '\u2014',
  hellip: '\u2026',
  rsquo: '\u2019',
  lsquo: '\u2018',
  ldquo: '\u201c',
  rdquo: '\u201d',
  copy: '\u00a9',
  reg: '\u00ae',
  trade: '\u2122',
  eacute: '\u00e9',
  egrave: '\u00e8',
  agrave: '\u00e0',
  ccedil: '\u00e7',
  uuml: '\u00fc',
  ouml: '\u00f6',
  auml: '\u00e4',
  ntilde: '\u00f1'
};

/** Decode the handful of HTML entities that appear in WhenToStream markup. */
export function decodeEntities(input) {
  if (!input) return '';
  return String(input).replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, body) => {
    if (body[0] === '#') {
      const isHex = body[1] === 'x' || body[1] === 'X';
      const code = parseInt(body.slice(isHex ? 2 : 1), isHex ? 16 : 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return match;
      try {
        return String.fromCodePoint(code);
      } catch {
        return match;
      }
    }
    const value = NAMED_ENTITIES[body.toLowerCase()];
    return value === undefined ? match : value;
  });
}

/** Remove every HTML tag and collapse whitespace. */
export function stripTags(input) {
  if (!input) return '';
  return String(input)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Escape untrusted strings before injecting them into popup HTML. */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Only allow http(s) URLs through to href/src attributes. */
export function safeHttpUrl(url) {
  if (!url) return '';
  try {
    const parsed = new URL(String(url), WTS_BASE);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

/** Parse all `key="value"` pairs out of a raw HTML tag. */
export function parseAttributes(tag) {
  const attrs = {};
  if (!tag) return attrs;
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match;
  while ((match = re.exec(tag))) {
    const key = match[1].toLowerCase();
    attrs[key] = decodeEntities(match[2] !== undefined ? match[2] : match[3]);
  }
  return attrs;
}

/** Turn a WordPress/i0.wp.com image URL into a small, popup-friendly poster. */
export function thumbUrl(url, width = 300) {
  const safe = safeHttpUrl(url);
  if (!safe) return '';
  try {
    const parsed = new URL(safe);
    if (/(^|\.)wp\.com$/i.test(parsed.hostname)) {
      parsed.searchParams.delete('resize');
      parsed.searchParams.delete('fit');
      parsed.searchParams.delete('h');
      parsed.searchParams.set('w', String(width));
      parsed.searchParams.set('ssl', '1');
      return parsed.toString();
    }
    return parsed.toString();
  } catch {
    return safe;
  }
}

/** Extract the canonical slug (stable movie id) from a movie page URL. */
export function slugFromUrl(url) {
  try {
    const parsed = new URL(String(url), WTS_BASE);
    return parsed.pathname.replace(/^\/+|\/+$/g, '').toLowerCase();
  } catch {
    return '';
  }
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Randomised delay so scheduled requests never march in lockstep. */
export function jitter(baseMs, spreadMs = 400) {
  return baseMs + Math.floor(Math.random() * spreadMs);
}

/** Small deterministic string hash, used for notification ids. */
export function hashString(input) {
  let hash = 5381;
  const text = String(input);
  for (let i = 0; i < text.length; i += 1) {
    hash = ((hash << 5) + hash + text.charCodeAt(i)) >>> 0;
  }
  return hash.toString(36);
}

/** Merge `month -> release date` maps, keeping the earliest date per month. */
export function mergeListingDates(existing, incoming) {
  const merged = { ...(existing || {}) };
  for (const [month, date] of Object.entries(incoming || {})) {
    if (!date) continue;
    if (!merged[month] || date < merged[month]) merged[month] = date;
  }
  return merged;
}

export function normalizeTitle(title) {
  return String(title || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** "just now", "12 min ago", "3 hours ago", "Nov 2, 2026" */
export function formatRelativeTime(iso, now = Date.now()) {
  if (!iso) return 'never';
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return 'never';
  const seconds = Math.max(0, Math.round((now - then) / 1000));
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days} day${days === 1 ? '' : 's'} ago`;
  return new Date(then).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });
}

export function pluralize(count, singular, plural) {
  return count === 1 ? singular : plural || `${singular}s`;
}

/** Build a readable title from a URL slug when no better title exists. */
export function titleFromSlug(slug) {
  const cleaned = String(slug || '').replace(/-\d{4}$/, '');
  const smallWords = new Set([
    'a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'in', 'into',
    'nor', 'of', 'on', 'or', 'over', 'the', 'to', 'vs', 'with'
  ]);
  return cleaned
    .split('-')
    .filter(Boolean)
    .map((word, index) => {
      const lower = word.toLowerCase();
      if (index > 0 && smallWords.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}
