/**
 * DISCOVER view: search, month/status filters, sorting, and tracking.
 */

import { escapeHtml, normalizeTitle } from '../../utils/helpers.js';
import { formatMonthKey } from '../../utils/dates.js';
import { getMovieForMonth, getMovieStatus, isReleased } from '../../utils/movie-status.js';
import { icons } from './icons.js';
import { discoverCard } from './movie-card.js';

export const DISCOVER_STATUSES = [
  { id: 'all', label: 'All' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'available', label: 'Available' }
];

export const DISCOVER_SORTS = [
  { id: 'release', label: 'Release date' },
  { id: 'title', label: 'Alphabetical' },
  { id: 'recent', label: 'Recently discovered' }
];

function movieMonths(movie) {
  const months = new Set();
  const releaseMonth = String(movie?.releaseDate || '').slice(0, 7);
  if (/^\d{4}-\d{2}$/.test(releaseMonth)) months.add(releaseMonth);
  if (/^\d{4}-\d{2}$/.test(movie?.releaseMonth || '')) months.add(movie.releaseMonth);
  if (/^\d{4}-\d{2}$/.test(movie?.sourceMonth || '')) months.add(movie.sourceMonth);
  for (const month of movie?.sourceMonths || []) {
    if (/^\d{4}-\d{2}$/.test(month)) months.add(month);
  }
  for (const month of Object.keys(movie?.listingDates || {})) {
    if (/^\d{4}-\d{2}$/.test(month)) months.add(month);
  }
  return months;
}

export function availableMonths(state) {
  const months = new Set();
  for (const movie of Object.values(state.movies)) {
    for (const month of movieMonths(movie)) months.add(month);
  }
  for (const key of Object.keys(state.meta?.monthCounts || {})) months.add(key);
  return [...months].sort();
}

function filteredMovies(state, now) {
  const search = normalizeTitle(state.ui.discoverSearch || '');
  const month = state.ui.discoverMonth || 'all';
  const status = state.ui.discoverStatus || 'all';
  const sort = state.ui.discoverSort || 'release';

  let movies = Object.values(state.movies).filter(Boolean);

  if (search) {
    movies = movies.filter((movie) => normalizeTitle(movie.title).includes(search));
  }
  if (month !== 'all') {
    movies = movies
      .filter((movie) => movieMonths(movie).has(month))
      .map((movie) => getMovieForMonth(movie, month));
  }
  if (status === 'available') {
    movies = movies.filter((movie) => isReleased(movie, now));
  } else if (status === 'upcoming') {
    movies = movies.filter((movie) => movie.releaseDate && !isReleased(movie, now));
  }

  switch (sort) {
    case 'title':
      movies.sort((a, b) => a.title.localeCompare(b.title, 'en', { sensitivity: 'base' }));
      break;
    case 'recent':
      movies.sort((a, b) => String(b.firstSeenAt || '').localeCompare(String(a.firstSeenAt || '')));
      break;
    case 'release':
    default:
      movies.sort((a, b) => {
        const aDate = a.releaseDate || '9999-99-99';
        const bDate = b.releaseDate || '9999-99-99';
        if (aDate !== bDate) return aDate.localeCompare(bDate);
        return a.title.localeCompare(b.title, 'en', { sensitivity: 'base' });
      });
  }
  return movies;
}

export function discoverCountText(state, now = new Date()) {
  const total = Object.keys(state.movies).length;
  const shown = filteredMovies(state, now).length;
  if (!total) return '0 movies';
  return shown === total ? `${total} movies` : `${shown} of ${total} movies`;
}

export function discoverResultsHtml(state, now = new Date()) {
  const total = Object.keys(state.movies).length;
  const movies = filteredMovies(state, now);

  if (!total) {
    return `
      <div class="empty">
        <div class="empty-icon">${icons.film}</div>
        <h2 class="empty-title">Database is empty</h2>
        <p class="empty-text">Sync WhenToStream to pull the current digital release schedule.</p>
        <button class="btn btn--primary" type="button" data-action="sync">${icons.refresh}<span>SYNC MOVIES</span></button>
      </div>`;
  }

  if (!movies.length) {
    const hasSearch = Boolean(state.ui.discoverSearch);
    return `
      <div class="empty">
        <div class="empty-icon">${icons.search}</div>
        <h2 class="empty-title">No movies found</h2>
        <p class="empty-text">${hasSearch
          ? `Nothing matches “${escapeHtml(state.ui.discoverSearch)}”. Try a different title.`
          : 'No movies match the selected month and status filters.'}</p>
        <button class="btn btn--ghost" type="button" data-action="${hasSearch ? 'clear-search' : 'reset-discover'}">
          ${hasSearch ? 'CLEAR SEARCH' : 'RESET FILTERS'}
        </button>
      </div>`;
  }

  return `<div class="grid">${movies.map((movie) => {
    const entry = state.watchlist[movie.id];
    const status = getMovieStatus(movie, entry, now);
    return discoverCard(movie, entry, now, status);
  }).join('')}</div>`;
}

export function renderDiscover(state, now = new Date()) {
  const search = state.ui.discoverSearch || '';
  const month = state.ui.discoverMonth || 'all';
  const status = state.ui.discoverStatus || 'all';
  const sort = state.ui.discoverSort || 'release';
  const months = availableMonths(state);

  const monthChips = [
    `<button class="chip${month === 'all' ? ' is-active' : ''}" type="button" data-action="discover-month" data-month="all">All months</button>`,
    ...months.map((key) => `
      <button class="chip${month === key ? ' is-active' : ''}" type="button" data-action="discover-month" data-month="${key}">
        ${formatMonthKey(key, { short: true })}
      </button>`)
  ].join('');

  const statusChips = DISCOVER_STATUSES.map((item) => `
    <button class="chip${status === item.id ? ' is-active' : ''}" type="button" data-action="discover-status" data-status="${item.id}">
      ${item.label}
    </button>`).join('');

  const sortOptions = DISCOVER_SORTS.map((item) => `
    <option value="${item.id}"${sort === item.id ? ' selected' : ''}>${item.label}</option>`).join('');

  return `
    <div class="view-head">
      <div>
        <p class="eyebrow">FRESH FROM WHENTOSTREAM</p>
        <h1 class="view-title">Discover</h1>
      </div>
      <span class="head-pill" id="discover-count">${escapeHtml(discoverCountText(state, now))}</span>
    </div>

    <div class="search-box">
      <span class="search-icon">${icons.search}</span>
      <input id="discover-search" type="search" placeholder="Search movies by title…"
        value="${escapeHtml(search)}" autocomplete="off" spellcheck="false" aria-label="Search movies">
      ${search ? `<button class="search-clear" type="button" data-action="clear-search" aria-label="Clear search">${icons.close}</button>` : ''}
    </div>

    <div class="filter-block">
      <div class="chips chips--scroll">${monthChips}</div>
      <div class="filter-row">
        <div class="chips">${statusChips}</div>
        <label class="select-wrap select-wrap--compact">
          <select class="select" data-action="discover-sort" aria-label="Sort movies">
            ${sortOptions}
          </select>
          <span class="select-chevron">${icons.chevronDown}</span>
        </label>
      </div>
    </div>

    <div id="discover-results" class="discover-results">
      ${discoverResultsHtml(state, now)}
    </div>
  `;
}
