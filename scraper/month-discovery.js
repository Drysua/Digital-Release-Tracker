/**
 * Monthly page discovery.
 *
 * WhenToStream exposes neighbouring months in its navigation:
 *   <a href="https://whentostream.com/streaming-december-2026/">December 2026 ></a>
 *
 * We build a small, bounded window around the current month (previous months
 * are useful for "available now", future months for upcoming releases) and
 * prefer URLs discovered in the page navigation when they are available.
 */

import {
  addMonths,
  formatMonthKey,
  monthKeyOf,
  monthKeyToUrl,
  urlToMonthKey
} from '../utils/dates.js';

export function discoverMonthLinks(html, baseUrl = 'https://whentostream.com/') {
  const links = new Map();
  if (!html) return links;
  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = anchorRe.exec(html))) {
    const hrefMatch = match[1].match(/href\s*=\s*"([^"]+)"/i) || match[1].match(/href\s*=\s*'([^']+)'/i);
    if (!hrefMatch) continue;
    let href;
    try {
      href = new URL(hrefMatch[1].replace(/&amp;/g, '&'), baseUrl).toString();
    } catch {
      continue;
    }
    const key = urlToMonthKey(href);
    if (!key) continue;
    if (!links.has(key)) links.set(key, href);
  }
  return links;
}

/**
 * Build the list of month pages for a sync, oldest first.
 * @param {Date} now
 * @param {number} behind months before the current month
 * @param {number} ahead months after the current month
 * @param {Map<string,string>} discovered optional monthKey -> url overrides
 */
export function buildSyncMonths({ now = new Date(), behind = 1, ahead = 3, discovered = new Map() } = {}) {
  const months = [];
  const start = addMonths(now, -Math.max(0, behind));
  const total = Math.max(0, behind) + Math.max(0, ahead) + 1;
  for (let i = 0; i < total; i += 1) {
    const date = addMonths(start, i);
    const key = monthKeyOf(date);
    const url = discovered.get(key) || monthKeyToUrl(key);
    if (!url) continue;
    months.push({
      key,
      label: formatMonthKey(key),
      url,
      offset: i - Math.max(0, behind)
    });
  }
  return months;
}

/** Keep only a sane number of requests even if settings are abused. */
export function clampMonthWindow(behind, ahead) {
  return {
    behind: Math.min(6, Math.max(0, Number(behind) || 0)),
    ahead: Math.min(9, Math.max(1, Number(ahead) || 3))
  };
}
