/**
 * MY LIST view: watchlist with filters, sorting and per-movie actions.
 */

import { escapeHtml } from '../../utils/helpers.js';
import { getMovieStatus, isReleased, STATUS } from '../../utils/movie-status.js';
import { icons } from './icons.js';
import { watchlistRow } from './movie-card.js';

export const LIST_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'available', label: 'Available' },
  { id: 'watched', label: 'Watched' }
];

export const LIST_SORTS = [
  { id: 'release', label: 'Release date' },
  { id: 'added', label: 'Recently added' },
  { id: 'title', label: 'Movie title' },
  { id: 'available', label: 'Available now' }
];

function decorate(state, now) {
  return Object.values(state.watchlist)
    .map((entry) => {
      const movie = state.movies[entry.movieId];
      if (!movie) return null;
      return {
        entry,
        movie,
        status: getMovieStatus(movie, entry, now),
        released: isReleased(movie, now)
      };
    })
    .filter(Boolean);
}

function applyFilter(items, filter) {
  switch (filter) {
    case 'upcoming':
      return items.filter((item) => !item.entry.watched && item.movie.releaseDate && !item.released);
    case 'available':
      return items.filter((item) => !item.entry.watched && item.released);
    case 'watched':
      return items.filter((item) => item.entry.watched);
    default:
      return items;
  }
}

function applySort(items, sort) {
  const copy = [...items];
  switch (sort) {
    case 'added':
      return copy.sort((a, b) => String(b.entry.addedAt || '').localeCompare(String(a.entry.addedAt || '')));
    case 'title':
      return copy.sort((a, b) => a.movie.title.localeCompare(b.movie.title, 'en', { sensitivity: 'base' }));
    case 'available':
      return copy.sort((a, b) => {
        if (a.released !== b.released) return a.released ? -1 : 1;
        if (a.released) return String(b.movie.releaseDate).localeCompare(String(a.movie.releaseDate));
        return String(a.movie.releaseDate).localeCompare(String(b.movie.releaseDate));
      });
    case 'release':
    default:
      return copy.sort((a, b) => {
        const aDate = a.movie.releaseDate || '9999-99-99';
        const bDate = b.movie.releaseDate || '9999-99-99';
        return aDate.localeCompare(bDate);
      });
  }
}

export function watchlistRowsHtml(state, now = new Date()) {
  const all = decorate(state, now);
  const filter = state.ui.listFilter || 'all';
  const sort = state.ui.listSort || 'release';
  const items = applySort(applyFilter(all, filter), sort);

  if (!all.length) {
    return `
      <div class="empty">
        <div class="empty-icon">${icons.bookmark}</div>
        <h2 class="empty-title">Your list is empty</h2>
        <p class="empty-text">Add movies from Discover and they will show up here, with live availability updates.</p>
        <button class="btn btn--primary" type="button" data-action="tab" data-tab="discover">${icons.compass}<span>DISCOVER MOVIES</span></button>
      </div>`;
  }

  if (!items.length) {
    return `
      <div class="empty">
        <div class="empty-icon">${icons.search}</div>
        <h2 class="empty-title">Nothing here</h2>
        <p class="empty-text">No movies match the “${escapeHtml(filter)}” filter.</p>
        <button class="btn btn--ghost" type="button" data-action="list-filter" data-filter="all">SHOW ALL</button>
      </div>`;
  }

  return items
    .map(({ movie, entry, status }) => watchlistRow(movie, entry, now, status))
    .join('');
}

export function renderWatchlist(state, now = new Date()) {
  const all = decorate(state, now);
  const filter = state.ui.listFilter || 'all';
  const sort = state.ui.listSort || 'release';
  const counts = {
    all: all.length,
    upcoming: all.filter((item) => !item.entry.watched && !item.released).length,
    available: all.filter((item) => !item.entry.watched && item.released).length,
    watched: all.filter((item) => item.entry.watched).length
  };

  const chips = LIST_FILTERS.map((item) => `
    <button class="chip${filter === item.id ? ' is-active' : ''}" type="button" data-action="list-filter" data-filter="${item.id}">
      ${item.label}<span class="chip-count">${counts[item.id]}</span>
    </button>`).join('');

  const options = LIST_SORTS.map((item) => `
    <option value="${item.id}"${sort === item.id ? ' selected' : ''}>${item.label}</option>`).join('');

  return `
    <div class="view-head">
      <div>
        <p class="eyebrow">PERSONAL WATCHLIST</p>
        <h1 class="view-title">My List</h1>
      </div>
      <span class="head-pill">${all.length} ${all.length === 1 ? 'movie' : 'movies'}</span>
    </div>

    <div class="toolbar">
      <div class="chips chips--scroll">${chips}</div>
      <label class="select-wrap">
        <span class="select-label">SORT</span>
        <select class="select" data-action="list-sort" aria-label="Sort watchlist">
          ${options}
        </select>
        <span class="select-chevron">${icons.chevronDown}</span>
      </label>
    </div>

    <div id="watchlist-results" class="rows">
      ${watchlistRowsHtml(state, now)}
    </div>
  `;
}

export { STATUS };
