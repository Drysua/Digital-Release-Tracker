/**
 * SETTINGS view: notifications, schedule, data management.
 */

import { escapeHtml } from '../../utils/helpers.js';
import { formatDateTime } from '../../utils/dates.js';
import { icons } from './icons.js';

function toggleRow({ setting, name, description, checked, disabled = false }) {
  return `
    <div class="setting-row${disabled ? ' is-disabled' : ''}">
      <div class="setting-info">
        <span class="setting-name">${escapeHtml(name)}</span>
        <span class="setting-desc">${escapeHtml(description)}</span>
      </div>
      <label class="switch">
        <input type="checkbox" data-action="toggle-setting" data-setting="${setting}"
          ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''}
          aria-label="${escapeHtml(name)}">
        <span class="switch-track"><span class="switch-thumb"></span></span>
      </label>
    </div>`;
}

export function renderSettings(state) {
  const settings = state.settings || {};
  const sync = state.sync || {};
  const moviesCount = Object.keys(state.movies).length;
  const trackedCount = Object.keys(state.watchlist).length;
  const notificationCount = Object.keys(state.notifications || {}).length;
  const notificationsOn = settings.notificationsEnabled !== false;

  const intervals = [6, 12, 24].map((hours) => `
    <button class="seg${Number(settings.syncIntervalHours) === hours ? ' is-active' : ''}"
      type="button" data-action="set-interval" data-value="${hours}">
      ${hours}H
    </button>`).join('');

  const lookAhead = [1, 2, 3, 4, 5, 6].map((months) => `
    <option value="${months}"${Number(settings.monthsAhead) === months ? ' selected' : ''}>${months} month${months === 1 ? '' : 's'} ahead</option>`).join('');

  const lastError = sync.status === 'error' && sync.lastError
    ? `<div class="settings-error">${icons.alert}<span>${escapeHtml(sync.lastError)}</span></div>`
    : '';

  return `
    <div class="view-head">
      <div>
        <p class="eyebrow">PREFERENCES & DATA</p>
        <h1 class="view-title">Settings</h1>
      </div>
      <span class="head-pill">v1.0.0</span>
    </div>

    <section class="settings-group">
      <div class="settings-title">
        <span class="settings-title-icon">${icons.bell}</span>
        <h2>Notifications</h2>
      </div>
      ${toggleRow({
        setting: 'notificationsEnabled',
        name: 'Desktop notifications',
        description: 'Master switch for all release alerts.',
        checked: notificationsOn
      })}
      ${toggleRow({
        setting: 'notifyOnAvailable',
        name: 'When a movie becomes available',
        description: 'Alert me the moment a tracked movie goes digital.',
        checked: settings.notifyOnAvailable !== false,
        disabled: !notificationsOn
      })}
      ${toggleRow({
        setting: 'notifyOneDayBefore',
        name: 'One day before release',
        description: 'A reminder the day before a tracked movie arrives.',
        checked: settings.notifyOneDayBefore !== false,
        disabled: !notificationsOn
      })}
      ${toggleRow({
        setting: 'avoidDuplicates',
        name: 'Avoid duplicate notifications',
        description: 'Never alert twice for the same release date.',
        checked: settings.avoidDuplicates !== false,
        disabled: !notificationsOn
      })}
      <div class="setting-row setting-row--action">
        <button class="btn btn--ghost btn--small" type="button" data-action="test-notification" ${notificationsOn ? '' : 'disabled'}>
          ${icons.bell}<span>SEND TEST NOTIFICATION</span>
        </button>
      </div>
    </section>

    <section class="settings-group">
      <div class="settings-title">
        <span class="settings-title-icon">${icons.clock}</span>
        <h2>Automatic sync</h2>
      </div>
      <div class="setting-row setting-row--stack">
        <div class="setting-info">
          <span class="setting-name">Check for updates</span>
          <span class="setting-desc">Runs in the background even when the popup is closed.</span>
        </div>
        <div class="segmented">${intervals}</div>
      </div>
      <div class="setting-row">
        <div class="setting-info">
          <span class="setting-name">Look ahead</span>
          <span class="setting-desc">How many future monthly pages to scan.</span>
        </div>
        <label class="select-wrap select-wrap--compact">
          <select class="select" data-action="set-months-ahead" aria-label="Months to look ahead">
            ${lookAhead}
          </select>
          <span class="select-chevron">${icons.chevronDown}</span>
        </label>
      </div>
    </section>

    <section class="settings-group">
      <div class="settings-title">
        <span class="settings-title-icon">${icons.database}</span>
        <h2>Data management</h2>
      </div>
      ${lastError}
      <div class="data-grid">
        <div class="data-cell">
          <span class="data-label">LAST SUCCESSFUL SYNC</span>
          <span class="data-value data-value--small">${escapeHtml(formatDateTime(sync.lastSuccessAt))}</span>
        </div>
        <div class="data-cell">
          <span class="data-label">MOVIES IN DATABASE</span>
          <span class="data-value">${moviesCount}</span>
        </div>
        <div class="data-cell">
          <span class="data-label">TRACKED MOVIES</span>
          <span class="data-value">${trackedCount}</span>
        </div>
        <div class="data-cell">
          <span class="data-label">NOTIFICATIONS SENT</span>
          <span class="data-value">${notificationCount}</span>
        </div>
      </div>
      <div class="settings-actions">
        <button class="btn btn--primary" type="button" data-action="sync" ${sync.status === 'syncing' ? 'disabled' : ''}>
          ${icons.refresh}<span>${sync.status === 'syncing' ? 'SYNCING…' : 'SYNC NOW'}</span>
        </button>
      </div>
      <div class="danger-zone">
        <div class="setting-info">
          <span class="setting-name">Clear local database</span>
          <span class="setting-desc">Removes cached releases, sync history and notification history. Your watchlist and its movies are kept.</span>
        </div>
        <button class="btn btn--danger btn--small" type="button" data-action="clear-db" ${sync.status === 'syncing' ? 'disabled' : ''}>
          ${icons.trash}<span>CLEAR DATABASE</span>
        </button>
      </div>
    </section>

    <section class="settings-group settings-group--about">
      <div class="about-row">
        <span class="about-label">DATA SOURCE</span>
        <a class="about-link" href="https://whentostream.com/" data-action="open-wts" target="_blank" rel="noopener">
          WhenToStream ${icons.external}
        </a>
      </div>
      <p class="about-note">Digital Release Tracker reads publicly published monthly release schedules. Release dates are shown in your local timezone.</p>
    </section>
  `;
}
