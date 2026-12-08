/**
 * HOME view: overview, stats, available shelf and upcoming list.
 */

import { escapeHtml, formatRelativeTime } from '../../utils/helpers.js';
import { getMovieStatus, isReleased, isUpcoming } from '../../utils/movie-status.js';
import { icons } from './icons.js';
import { shelfCard, upcomingRow } from './movie-card.js';

function trackedMovies(state) {
  return Object.values(state.watchlist)
    .map((entry) => state.movies[entry.movieId])
    .filter(Boolean);
}

function syncBanner(state) {
  const sync = state.sync || {};
  if (sync.status === 'syncing') {
    const progress = sync.progress || {};
    const current = Number(progress.current) || 0;
    const total = Number(progress.total) || 0;
    const percent = total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 8;
    const label = progress.label ? `Fetching ${escapeHtml(progress.label)}` : 'Connecting to WhenToStream';
    return `
      <div class="sync-banner is-syncing">
        <div class="sync-banner-top">
          <span class="spinner"></span>
          <strong>SYNCING MOVIES…</strong>
          <span class="sync-progress-text">${total > 0 ? `${current}/${total}` : ''}</span>
        </div>
        <div class="progress-track"><div class="progress-fill" style="width:${percent}%"></div></div>
        <p class="sync-banner-text">${label}</p>
      </div>`;
  }
  if (sync.status === 'error') {
    return `
      <div class="sync-banner is-error">
        <div class="sync-banner-top">
          <span class="sync-banner-icon">${icons.alert}</span>
          <strong>SYNC FAILED</strong>
        </div>
        <p class="sync-banner-text">${escapeHtml(sync.lastError || 'Could not reach WhenToStream. Your existing data was kept.')}</p>
        <button class="btn btn--small btn--ghost" type="button" data-action="sync">${icons.refresh}<span>TRY AGAIN</span></button>
      </div>`;
  }
  if (sync.status === 'partial') {
    return `
      <div class="sync-banner is-warning">
        <div class="sync-banner-top">
          <span class="sync-banner-icon">${icons.info}</span>
          <strong>PARTIAL UPDATE</strong>
        </div>
        <p class="sync-banner-text">${escapeHtml(sync.lastError || 'Some monthly pages could not be read. Existing data was preserved.')}</p>
      </div>`;
  }
  const last = Date.parse(sync.lastSuccessAt || '');
  if (Number.isFinite(last) && Date.now() - last < 5 * 60 * 1000) {
    return `
      <div class="sync-banner is-success">
        <div class="sync-banner-top">
          <span class="sync-banner-icon">${icons.check}</span>
          <strong>✓ DATABASE UPDATED</strong>
          <span class="sync-progress-text">${Number(sync.moviesFound) || 0} releases</span>
        </div>
      </div>`;
  }
  return '';
}

export function renderHome(state, now = new Date()) {
  const tracked = trackedMovies(state);
  const unwatched = tracked.filter((movie) => !state.watchlist[movie.id]?.watched);
  const available = unwatched
    .filter((movie) => isReleased(movie, now))
    .sort((a, b) => String(b.releaseDate).localeCompare(String(a.releaseDate)));
  const upcoming = unwatched
    .filter((movie) => isUpcoming(movie, now))
    .sort((a, b) => String(a.releaseDate).localeCompare(String(b.releaseDate)));

  const banner = syncBanner(state);
  const emptyDatabase = Object.keys(state.movies).length === 0;
  const lastSuccess = state.sync?.lastSuccessAt
    ? `Synced ${formatRelativeTime(state.sync.lastSuccessAt)}`
    : null;

  const availableSection = available.length
    ? `<div class="shelf">${available.map((movie) => shelfCard(
      movie,
      state.watchlist[movie.id],
      now,
      getMovieStatus(movie, state.watchlist[movie.id], now)
    )).join('')}</div>`
    : `<div class="inline-empty">${icons.play}<span>No tracked movies are available yet.</span></div>`;

  const upcomingSection = upcoming.length
    ? `<div class="rows">${upcoming.slice(0, 8).map((movie) => upcomingRow(
      movie,
      state.watchlist[movie.id],
      now,
      getMovieStatus(movie, state.watchlist[movie.id], now)
    )).join('')}</div>`
    : `<div class="inline-empty">${icons.calendar}<span>No upcoming releases in your list.</span></div>`;

  return `
    <div class="view-head">
      <div>
        <p class="eyebrow">YOUR RELEASE RADAR</p>
        <h1 class="view-title">Home</h1>
      </div>
      ${lastSuccess ? `<span class="head-pill">${escapeHtml(lastSuccess)}</span>` : ''}
    </div>

    ${banner}

    ${emptyDatabase ? `
      <div class="empty empty--card">
        <div class="empty-icon">${icons.film}</div>
        <h2 class="empty-title">No movies yet</h2>
        <p class="empty-text">Sync the latest WhenToStream schedule, then track the movies you want to watch.</p>
        <button class="btn btn--primary" type="button" data-action="sync">${icons.refresh}<span>SYNC MOVIES</span></button>
      </div>
    ` : ''}

    ${emptyDatabase ? '' : `
      <section class="section">
        <div class="section-head">
          <h2 class="section-title">AVAILABLE NOW</h2>
          <button class="section-action" type="button" data-action="tab" data-tab="watchlist">MY LIST ${icons.arrowRight}</button>
        </div>
        ${availableSection}
      </section>

      <section class="section">
        <div class="section-head">
          <h2 class="section-title">UPCOMING RELEASES</h2>
          <button class="section-action" type="button" data-action="tab" data-tab="watchlist">VIEW ALL ${icons.arrowRight}</button>
        </div>
        ${upcomingSection}
      </section>
    `}

    ${!emptyDatabase && tracked.length === 0 ? `
      <div class="empty empty--card empty--soft">
        <div class="empty-icon">${icons.bookmark}</div>
        <h2 class="empty-title">Start your watchlist</h2>
        <p class="empty-text">Discover ${Object.keys(state.movies).length} movies from WhenToStream and track the ones you care about.</p>
        <button class="btn btn--primary" type="button" data-action="tab" data-tab="discover">${icons.compass}<span>BROWSE DISCOVER</span></button>
      </div>
    ` : ''}
  `;
}
