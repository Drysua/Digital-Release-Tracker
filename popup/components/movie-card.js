/**
 * Presentational movie cards. All user-visible strings are escaped; all
 * images are remote posters served by the WhenToStream WordPress CDN.
 */

import { escapeHtml } from '../../utils/helpers.js';
import { countdownLabel, formatReleaseDate } from '../../utils/dates.js';
import { getStatusMeta, STATUS } from '../../utils/movie-status.js';
import { icons } from './icons.js';

export function posterMarkup(movie, { className = '', eager = false } = {}) {
  const title = escapeHtml(movie.title || 'Untitled');
  const src = escapeHtml(movie.posterThumbUrl || movie.posterUrl || '');
  const initials = String(movie.title || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word.charAt(0))
    .join('')
    .toUpperCase();
  const loading = eager ? 'eager' : 'lazy';
  const image = src
    ? `<img src="${src}" alt="${title} poster" loading="${loading}" decoding="async" data-poster>`
    : '';
  return `
    <div class="poster ${className}${src ? '' : ' is-missing'}">
      ${image}
      <span class="poster-fallback" aria-hidden="true">${escapeHtml(initials || '?')}</span>
    </div>`;
}

export function statusBadge(status, { compact = false } = {}) {
  const meta = getStatusMeta(status);
  return `<span class="badge badge--${meta.tone}${compact ? ' badge--compact' : ''}"><span class="badge-dot"></span>${meta.label}</span>`;
}

function metaLine(movie, entry, now) {
  const date = formatReleaseDate(movie.releaseDate);
  const countdown = countdownLabel(movie.releaseDate, now);
  const added = entry?.addedAt
    ? `Added ${new Date(entry.addedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
    : '';
  return { date, countdown, added };
}

/** Poster-first card used in the Home "Available Now" shelf. */
export function shelfCard(movie, entry, now, status) {
  const { date } = metaLine(movie, entry, now);
  return `
    <article class="shelf-card" data-action="open-detail" data-id="${escapeHtml(movie.id)}" role="button" tabindex="0" aria-label="${escapeHtml(movie.title)} details">
      <div class="shelf-poster-wrap">
        ${posterMarkup(movie, { className: 'shelf-poster' })}
        ${statusBadge(status, { compact: true })}
      </div>
      <h3 class="shelf-title">${escapeHtml(movie.title)}</h3>
      <p class="shelf-meta">${escapeHtml(date)}</p>
    </article>`;
}

/** Compact row used for upcoming releases on Home. */
export function upcomingRow(movie, entry, now, status) {
  const { date, countdown } = metaLine(movie, entry, now);
  return `
    <article class="movie-row movie-row--compact" data-action="open-detail" data-id="${escapeHtml(movie.id)}" role="button" tabindex="0">
      ${posterMarkup(movie, { className: 'row-poster' })}
      <div class="row-body">
        <div class="row-top">
          <h3 class="row-title">${escapeHtml(movie.title)}</h3>
          ${statusBadge(status, { compact: true })}
        </div>
        <p class="row-meta">
          <span class="row-date">${escapeHtml(date)}</span>
          <span class="dot-sep">•</span>
          <span class="countdown">${escapeHtml(countdown)}</span>
        </p>
      </div>
      <span class="row-chevron" aria-hidden="true">${icons.arrowRight}</span>
    </article>`;
}

/** Full watchlist row with watch/remove/open actions. */
export function watchlistRow(movie, entry, now, status) {
  const { date, added } = metaLine(movie, entry, now);
  const watched = Boolean(entry?.watched);
  return `
    <article class="movie-row">
      <div class="row-poster-hit" data-action="open-detail" data-id="${escapeHtml(movie.id)}" role="button" tabindex="0" aria-label="${escapeHtml(movie.title)} details">
        ${posterMarkup(movie, { className: 'row-poster' })}
      </div>
      <div class="row-body">
        <div class="row-top">
          <h3 class="row-title" data-action="open-detail" data-id="${escapeHtml(movie.id)}">${escapeHtml(movie.title)}</h3>
          ${statusBadge(status, { compact: true })}
        </div>
        <p class="row-meta">
          <span class="row-date">${escapeHtml(date)}</span>
          ${added ? `<span class="dot-sep">•</span><span>${escapeHtml(added)}</span>` : ''}
        </p>
        <div class="row-actions">
          <button class="mini-btn${watched ? ' is-on' : ''}" type="button" data-action="toggle-watched" data-id="${escapeHtml(movie.id)}">
            ${watched ? icons.eye : icons.eyeOff}
            <span>${watched ? 'Watched' : 'Mark watched'}</span>
          </button>
          <button class="icon-mini" type="button" data-action="open-source" data-id="${escapeHtml(movie.id)}" title="Open original page" aria-label="Open original page">
            ${icons.external}
          </button>
          <button class="icon-mini icon-mini--danger" type="button" data-action="remove-track" data-id="${escapeHtml(movie.id)}" title="Remove from My List" aria-label="Remove from My List">
            ${icons.trash}
          </button>
        </div>
      </div>
    </article>`;
}

/** Discover grid card with the tracking toggle. */
export function discoverCard(movie, entry, now, status) {
  const tracked = Boolean(entry);
  const { date } = metaLine(movie, entry, now);
  const genre = movie.genre
    ? escapeHtml(movie.genre.split(',').slice(0, 2).join(' · '))
    : '';
  const viewMonth = movie.viewMonth ? ` data-month="${escapeHtml(movie.viewMonth)}"` : '';
  return `
    <article class="discover-card">
      <div class="card-poster-wrap" data-action="open-detail" data-id="${escapeHtml(movie.id)}"${viewMonth} role="button" tabindex="0" aria-label="${escapeHtml(movie.title)} details">
        ${posterMarkup(movie, { className: 'card-poster' })}
        <span class="card-badge">${statusBadge(status, { compact: true })}</span>
      </div>
      <div class="card-body">
        <h3 class="card-title" title="${escapeHtml(movie.title)}" data-action="open-detail" data-id="${escapeHtml(movie.id)}"${viewMonth}>${escapeHtml(movie.title)}</h3>
        <p class="card-meta">${escapeHtml(date)}</p>
        ${genre ? `<p class="card-genre">${genre}</p>` : '<p class="card-genre card-genre--empty">Genre TBA</p>'}
        <button class="track-btn${tracked ? ' is-tracking' : ''}" type="button" data-action="toggle-track" data-id="${escapeHtml(movie.id)}" aria-pressed="${tracked}">
          ${tracked ? icons.check : icons.sparkles}
          <span>${tracked ? 'TRACKING' : 'TRACK MOVIE'}</span>
        </button>
      </div>
    </article>`;
}

export function isTracked(watchlist, movieId) {
  return Boolean(watchlist[movieId]);
}

export { STATUS };
