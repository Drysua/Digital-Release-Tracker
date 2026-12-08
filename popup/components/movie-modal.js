/**
 * Movie detail sheet rendered inside the popup (no external tabs).
 */

import { escapeHtml, formatRelativeTime } from '../../utils/helpers.js';
import { countdownLabel, formatReleaseDate } from '../../utils/dates.js';
import { getMovieForMonth, getMovieStatus, getStatusMeta } from '../../utils/movie-status.js';
import { icons } from './icons.js';
import { posterMarkup, statusBadge } from './movie-card.js';

function fact(label, value) {
  if (!value) return '';
  return `
    <div class="fact">
      <span class="fact-label">${escapeHtml(label)}</span>
      <span class="fact-value">${escapeHtml(value)}</span>
    </div>`;
}

export function renderMovieModal(state, movieId, now = new Date()) {
  const baseMovie = state.movies[movieId];
  if (!baseMovie) return '';
  const movie = getMovieForMonth(baseMovie, state.ui.modalMonth);

  const entry = state.watchlist[movieId];
  const tracked = Boolean(entry);
  const watched = Boolean(entry?.watched);
  const status = getMovieStatus(movie, entry, now);
  const meta = getStatusMeta(status);
  const dateChanged = movie.previousReleaseDate && movie.previousReleaseDate !== movie.releaseDate;
  const enriching = state.ui.enrichingId === movieId;
  const compact = state.ui.modalContext === 'home';

  const synopsis = movie.description
    ? escapeHtml(movie.description)
    : enriching
      ? 'Loading details from WhenToStream…'
      : compact
        ? 'No synopsis is available yet.'
        : 'No synopsis is available yet. Open the original page for the full movie details.';

  const platforms = Array.isArray(movie.platforms) && movie.platforms.length
    ? movie.platforms.join(' · ')
    : '';

  const added = entry?.addedAt
    ? new Date(entry.addedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
    : '';
  const backdrop = movie.backdropUrl || movie.posterUrl || movie.posterThumbUrl || '';

  const facts = [
    compact ? '' : fact('STATUS', meta.label),
    compact ? '' : fact('RELEASE DATE', formatReleaseDate(movie.releaseDate)),
    compact ? '' : fact('GENRE', movie.genre),
    fact('RUNTIME', movie.runtime),
    fact('RATING', movie.rating),
    fact('DIRECTOR', movie.director),
    fact('CAST', movie.cast),
    fact('DISTRIBUTOR', movie.distributor),
    fact('PLATFORMS', platforms),
    compact ? '' : fact('RELEASE MONTH', movie.releaseMonth ? movie.releaseMonth : ''),
    compact ? '' : fact('ADDED TO LIST', added),
    compact ? '' : fact('LAST UPDATED', movie.updatedAt ? formatRelativeTime(movie.updatedAt) : '')
  ].join('');

  return `
    <div class="modal is-open" role="dialog" aria-modal="true" aria-label="${escapeHtml(movie.title)} details">
      <div class="modal-backdrop" data-action="close-modal"></div>
      <div class="modal-sheet">
        <button class="modal-close" type="button" data-action="close-modal" aria-label="Close details">${icons.close}</button>

        <div class="detail-hero">
          ${backdrop ? `<img class="detail-hero-bg" src="${escapeHtml(backdrop)}" alt="" aria-hidden="true">` : ''}
          <div class="detail-hero-overlay"></div>
          <div class="detail-hero-content">
            ${posterMarkup(movie, { className: 'detail-poster', eager: true })}
            <div class="detail-heading">
              ${compact ? '' : statusBadge(status)}
              <h2 class="detail-title">${escapeHtml(movie.title)}</h2>
              ${compact ? '' : `
                <p class="detail-date">${escapeHtml(formatReleaseDate(movie.releaseDate, { long: true, weekday: true }))}</p>
                <p class="detail-countdown">${escapeHtml(countdownLabel(movie.releaseDate, now))}</p>`}
            </div>
          </div>
        </div>

        <div class="detail-content">
          ${!compact && dateChanged ? `
            <div class="detail-notice">
              ${icons.info}
              <span>Release date changed from ${escapeHtml(formatReleaseDate(movie.previousReleaseDate))} to ${escapeHtml(formatReleaseDate(movie.releaseDate))}.</span>
            </div>` : ''}

          <p class="detail-synopsis${movie.description ? '' : ' is-muted'}">${synopsis}</p>

          ${facts ? `<div class="detail-facts">${facts}</div>` : ''}

          ${!compact && movie.dateConfidence && movie.dateConfidence !== 'confirmed' ? `
            <p class="detail-confidence">${icons.info} This release date is ${escapeHtml(movie.dateConfidence)} and has not been confirmed by the source.</p>` : ''}

          <div class="detail-actions">
            <button class="btn ${tracked ? 'btn--ghost' : 'btn--primary'}" type="button" data-action="toggle-track" data-id="${escapeHtml(movie.id)}">
              ${tracked ? icons.check : icons.sparkles}
              <span>${compact
                ? (tracked ? 'UNTRACK MOVIE' : 'TRACK MOVIE')
                : (tracked ? 'TRACKING' : 'TRACK MOVIE')}</span>
            </button>
            ${!compact && tracked ? `
              <button class="btn btn--ghost" type="button" data-action="toggle-watched" data-id="${escapeHtml(movie.id)}">
                ${watched ? icons.eye : icons.eyeOff}
                <span>${watched ? 'WATCHED' : 'MARK WATCHED'}</span>
              </button>` : ''}
            ${compact ? '' : `
              <button class="btn btn--ghost" type="button" data-action="open-source" data-id="${escapeHtml(movie.id)}">
                ${icons.external}
                <span>SOURCE PAGE</span>
              </button>`}
          </div>

          ${enriching ? `<div class="detail-loading"><span class="spinner"></span><span>Fetching movie details…</span></div>` : ''}
        </div>
      </div>
    </div>`;
}

export function renderConfirmClear() {
  return `
    <div class="modal is-open" role="dialog" aria-modal="true" aria-label="Clear local database">
      <div class="modal-backdrop" data-action="cancel-clear"></div>
      <div class="modal-sheet modal-sheet--confirm">
        <div class="confirm-icon">${icons.trash}</div>
        <h2 class="confirm-title">Clear local database?</h2>
        <p class="confirm-text">
          This removes all cached movie releases, sync history and notification history.
          <strong>Your watchlist is kept</strong>, along with the movie records it references.
        </p>
        <div class="confirm-actions">
          <button class="btn btn--ghost" type="button" data-action="cancel-clear">CANCEL</button>
          <button class="btn btn--danger" type="button" data-action="confirm-clear">CLEAR DATABASE</button>
        </div>
      </div>
    </div>`;
}
