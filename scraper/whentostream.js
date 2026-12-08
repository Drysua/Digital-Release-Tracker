/**
 * Network layer for WhenToStream.
 *
 * All requests are made from the extension service worker using host
 * permissions, so CORS never applies. Requests are sequential, paced, retried
 * with exponential backoff, and bounded to a small monthly window.
 */

import { parseMonthPage, parseMoviePage } from './parser.js';
import { clampMonthWindow, discoverMonthLinks } from './month-discovery.js';
import { jitter, mergeListingDates, sleep } from '../utils/helpers.js';
import { formatMonthKey, monthKeyOf, monthKeyToUrl } from '../utils/dates.js';

const BASE_URL = 'https://whentostream.com';
const RATE_LIMIT_TITLE = /<title>\s*429/i;

async function fetchOnce(url, { timeout = 20000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'follow',
      headers: {
        Accept: 'text/html,application/xhtml+xml'
      },
      signal: controller.signal
    });
    const html = await response.text();
    return {
      ok: response.ok && !RATE_LIMIT_TITLE.test(html),
      status: response.status,
      url: response.url || url,
      html,
      retryAfter: Number(response.headers.get('retry-after')) || 0
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * GET an HTML page with retries. Never throws for HTTP failures: callers get
 * `{ok:false, error}` so a single bad page cannot abort the whole sync.
 */
export async function fetchHtml(url, { retries = 3, timeout = 20000, onRetry = null } = {}) {
  let lastError = null;
  let lastStatus = 0;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const result = await fetchOnce(url, { timeout });
      if (result.status === 404) {
        return { ok: false, status: 404, notFound: true, url, html: '', error: 'Page not found' };
      }
      if (result.status === 401 || result.status === 403) {
        return { ok: false, status: result.status, url, html: result.html, error: `Access denied (HTTP ${result.status})` };
      }
      if (result.ok) return result;

      lastStatus = result.status;
      lastError = new Error(
        result.status === 429
          ? 'Rate limited by WhenToStream (HTTP 429)'
          : `Unexpected response (HTTP ${result.status})`
      );
    } catch (error) {
      lastStatus = 0;
      lastError = error?.name === 'AbortError'
        ? new Error('Request timed out')
        : new Error(error?.message || 'Network request failed');
    }

    if (attempt < retries) {
      const backoff = Math.min(15000, 1200 * 2 ** attempt);
      const delay = jitter(backoff, 700) + (lastStatus === 429 ? 4000 : 0);
      if (onRetry) onRetry({ attempt: attempt + 1, delay, error: lastError?.message });
      await sleep(delay);
    }
  }

  return { ok: false, status: lastStatus, url, html: '', error: lastError?.message || 'Request failed' };
}

export async function fetchMonthPage(url) {
  return fetchHtml(url, { retries: 3 });
}

export async function fetchMovieDetails(url) {
  const page = await fetchHtml(url, { retries: 2 });
  if (!page.ok) {
    return { ok: false, error: page.error || 'Could not load movie page', status: page.status };
  }
  const parsed = parseMoviePage(page.html, { url });
  return parsed.ok ? { ok: true, details: parsed } : { ok: false, error: 'Could not parse movie page' };
}

function dedupeMovies(pages) {
  const byId = new Map();
  for (const page of pages) {
    for (const movie of page.movies) {
      const existing = byId.get(movie.id);
      if (!existing) {
        byId.set(movie.id, { ...movie });
        continue;
      }
      if (movie.releaseDate && (!existing.releaseDate || movie.releaseDate < existing.releaseDate)) {
        existing.releaseDate = movie.releaseDate;
        existing.releaseDateRaw = movie.releaseDateRaw;
        existing.releaseMonth = movie.releaseMonth;
        existing.sourceMonth = movie.sourceMonth;
        existing.monthPageUrl = movie.monthPageUrl;
      }
      if (!existing.posterUrl && movie.posterUrl) {
        existing.posterUrl = movie.posterUrl;
        existing.posterThumbUrl = movie.posterThumbUrl;
      }
      if ((!existing.title || existing.titleSource === 'slug') && movie.title) {
        existing.title = movie.title;
        existing.titleSource = movie.titleSource;
      }
      existing.sourceMonths = [...new Set([
        ...(existing.sourceMonths || []),
        ...(movie.sourceMonths || [movie.sourceMonth].filter(Boolean))
      ])];
      existing.listingDates = mergeListingDates(existing.listingDates, movie.listingDates);
    }
  }
  return [...byId.values()];
}

/**
 * Fetch and parse the configured monthly window.
 *
 * @param {object} options
 * @param {number} options.monthsBehind
 * @param {number} options.monthsAhead
 * @param {Record<string, number>} options.previousCounts counts from last sync
 * @param {(progress: object) => void} options.onProgress
 */
export async function syncFromSource({
  monthsBehind = 1,
  monthsAhead = 3,
  previousCounts = {},
  now = new Date(),
  onProgress = () => {}
} = {}) {
  const window = clampMonthWindow(monthsBehind, monthsAhead);
  const currentKey = monthKeyOf(now);

  const plan = [];
  for (let i = window.behind; i >= 1; i -= 1) plan.push(-i);
  plan.push(0);
  for (let i = 1; i <= window.ahead; i += 1) plan.push(i);

  const discovered = new Map();
  const pages = [];
  const errors = [];
  const warnings = [];
  const monthCounts = {};
  let fetched = 0;
  let stopFuture = false;
  let currentPageMissing = false;

  for (let index = 0; index < plan.length; index += 1) {
    const offset = plan[index];
    if (stopFuture && offset > 0) {
      pages.push({ offset, skipped: true, reason: 'Future page not published' });
      continue;
    }

    const date = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    const key = monthKeyOf(date);
    const url = discovered.get(key) || monthKeyToUrl(key);

    if (!url) {
      pages.push({ offset, key, skipped: true, reason: 'Could not build URL' });
      continue;
    }

    onProgress({
      current: index + 1,
      total: plan.length,
      label: formatMonthKey(key),
      key,
      offset
    });

    const response = await fetchMonthPage(url);
    fetched += 1;

    if (response.notFound) {
      pages.push({ offset, key, url, notFound: true });
      if (offset > 0) stopFuture = true;
      if (offset === 0) {
        currentPageMissing = true;
        warnings.push(`${formatMonthKey(key)}: page is not published yet; keeping any existing data for this month`);
      }
      await sleep(jitter(500, 300));
      continue;
    }

    if (!response.ok) {
      const message = `${formatMonthKey(key)}: ${response.error || 'Could not load page'}`;
      errors.push(message);
      pages.push({ offset, key, url, error: response.error || 'Could not load page', status: response.status });
      if (offset === 0) currentPageMissing = true;
      await sleep(jitter(900, 500));
      continue;
    }

    const parsed = parseMonthPage(response.html, { pageUrl: response.url || url });
    const pageKey = parsed.monthKey || key;

    // Feed navigation links back into the URL map for the remaining pages.
    const links = discoverMonthLinks(response.html, response.url || url);
    for (const [linkKey, linkUrl] of links) {
      if (!discovered.has(linkKey)) discovered.set(linkKey, linkUrl);
    }

    const previousCount = Number(previousCounts[pageKey] || previousCounts[key] || 0);
    const count = parsed.movies.length;
    const suspicious =
      (previousCount > 0 && count === 0) ||
      (previousCount >= 8 && count < Math.max(3, Math.floor(previousCount * 0.4)));

    if (!parsed.ok) {
      const message = `${formatMonthKey(pageKey)}: page structure could not be parsed`;
      errors.push(message);
      pages.push({ offset, key: pageKey, url, error: message, status: response.status });
      await sleep(jitter(700, 400));
      continue;
    }

    if (suspicious) {
      const message = `${formatMonthKey(pageKey)}: only ${count} movies parsed (previously ${previousCount}); keeping existing data for this month`;
      warnings.push(message);
    } else if (count === 0) {
      warnings.push(`${formatMonthKey(pageKey)}: no movies listed yet`);
    }

    monthCounts[pageKey] = suspicious ? previousCount : count;
    pages.push({
      offset,
      key: pageKey,
      url,
      ok: true,
      suspicious,
      movies: suspicious ? [] : parsed.movies,
      count,
      dateSections: parsed.dateSections,
      title: parsed.title,
      warnings: parsed.warnings
    });

    await sleep(jitter(700, 500));
  }

  const usablePages = pages.filter((page) => page.ok && !page.suspicious && Array.isArray(page.movies));
  const movies = dedupeMovies(usablePages);
  const currentPage = pages.find((page) => page.offset === 0);

  if (currentPageMissing && movies.length === 0) {
    errors.push('The current month page is unavailable and no other month could be read.');
  }
  if (movies.length === 0 && errors.length === 0) {
    errors.push('No movies could be parsed from any monthly page.');
  }

  const ok = movies.length > 0;
  return {
    ok,
    hardFailure: !ok,
    movies,
    pages,
    errors,
    warnings,
    monthCounts,
    discoveredMonths: [...discovered.keys()],
    currentMonth: currentKey,
    fetchedPages: fetched,
    successfulPages: usablePages.length,
    partial: ok && (errors.length > 0 || warnings.length > 0 || pages.some((page) => page.suspicious)),
    sourceUrl: `${BASE_URL}/streaming-${currentKey}/`
  };
}
