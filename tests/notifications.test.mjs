/**
 * Notification rule tests with a small in-memory chrome mock.
 * Run with: node tests/notifications.test.mjs
 */

import assert from 'node:assert/strict';

const store = {};
const notifications = [];
const openedTabs = [];
let lastError = undefined;

globalThis.chrome = {
  storage: {
    local: {
      async get(keys) {
        if (keys == null) return { ...store };
        if (typeof keys === 'string') return { [keys]: store[keys] };
        if (Array.isArray(keys)) {
          return Object.fromEntries(keys.map((key) => [key, store[key]]));
        }
        return Object.fromEntries(
          Object.keys(keys).map((key) => [key, store[key] === undefined ? keys[key] : store[key]])
        );
      },
      async set(patch) {
        Object.assign(store, patch);
      }
    }
  },
  notifications: {
    create(id, options, callback) {
      notifications.push({ id, options });
      callback(id);
    },
    clear() {}
  },
  runtime: {
    getURL(path) {
      return `chrome-extension://test/${path}`;
    },
    get lastError() {
      return lastError;
    }
  },
  tabs: {
    async create({ url }) {
      openedTabs.push(url);
    }
  }
};

const {
  evaluateAndSendNotifications,
  handleNotificationClick
} = await import('../notifications/notification-manager.js');

const baseMovie = {
  id: 'test-movie-2026',
  title: 'Test Movie',
  releaseDate: '2026-11-03',
  sourceUrl: 'https://whentostream.com/test-movie-2026/'
};

const settings = {
  notificationsEnabled: true,
  notifyOnAvailable: true,
  notifyOneDayBefore: false,
  avoidDuplicates: true
};

function reset() {
  for (const key of Object.keys(store)) delete store[key];
  notifications.length = 0;
  openedTabs.length = 0;
  lastError = undefined;
}

/* A movie tracked before release must notify after the date arrives, even when
 * the previous snapshot still carries the same release date. */
reset();
let sent = await evaluateAndSendNotifications({
  afterMovies: { [baseMovie.id]: baseMovie },
  watchlist: {
    [baseMovie.id]: {
      movieId: baseMovie.id,
      addedAt: '2026-11-01T12:00:00.000Z',
      watched: false
    }
  },
  settings,
  now: new Date(2026, 10, 3, 8, 0, 0)
});
assert.equal(sent.length, 1);
assert.equal(notifications.length, 1);
assert.match(notifications[0].options.message, /now available digitally/);

/* Re-running the same sync must not notify twice. */
sent = await evaluateAndSendNotifications({
  afterMovies: { [baseMovie.id]: baseMovie },
  watchlist: {
    [baseMovie.id]: {
      movieId: baseMovie.id,
      addedAt: '2026-11-01T12:00:00.000Z',
      watched: false
    }
  },
  settings,
  now: new Date(2026, 10, 3, 9, 0, 0)
});
assert.equal(sent.length, 0);
assert.equal(notifications.length, 1);

/* Concurrent evaluations (sync + hourly check) must still notify only once. */
reset();
const concurrentWatch = {
  [baseMovie.id]: {
    movieId: baseMovie.id,
    addedAt: '2026-11-01T12:00:00.000Z',
    watched: false
  }
};
await Promise.all([
  evaluateAndSendNotifications({
    afterMovies: { [baseMovie.id]: baseMovie },
    watchlist: concurrentWatch,
    settings,
    now: new Date(2026, 10, 3, 8, 0, 0)
  }),
  evaluateAndSendNotifications({
    afterMovies: { [baseMovie.id]: baseMovie },
    watchlist: concurrentWatch,
    settings,
    now: new Date(2026, 10, 3, 8, 0, 1)
  })
]);
assert.equal(notifications.length, 1);

/* A movie added after it was already available must never be announced. */
reset();
sent = await evaluateAndSendNotifications({
  afterMovies: { [baseMovie.id]: baseMovie },
  watchlist: {
    [baseMovie.id]: {
      movieId: baseMovie.id,
      addedAt: '2026-11-04T12:00:00.000Z',
      watched: false
    }
  },
  settings,
  now: new Date(2026, 10, 4, 13, 0, 0)
});
assert.equal(sent.length, 0);

/* Watched movies are excluded from all notification types. */
reset();
sent = await evaluateAndSendNotifications({
  afterMovies: { [baseMovie.id]: baseMovie },
  watchlist: {
    [baseMovie.id]: {
      movieId: baseMovie.id,
      addedAt: '2026-11-01T12:00:00.000Z',
      watched: true
    }
  },
  settings,
  now: new Date(2026, 10, 3, 8, 0, 0)
});
assert.equal(sent.length, 0);

/* One-day-before reminders fire exactly once. */
reset();
const reminderSettings = { ...settings, notifyOnAvailable: false, notifyOneDayBefore: true };
const watch = {
  [baseMovie.id]: {
    movieId: baseMovie.id,
    addedAt: '2026-11-01T12:00:00.000Z',
    watched: false
  }
};
sent = await evaluateAndSendNotifications({
  afterMovies: { [baseMovie.id]: baseMovie },
  watchlist: watch,
  settings: reminderSettings,
  now: new Date(2026, 10, 2, 8, 0, 0)
});
assert.equal(sent.length, 1);
assert.equal(sent[0].type, 'reminder');
sent = await evaluateAndSendNotifications({
  afterMovies: { [baseMovie.id]: baseMovie },
  watchlist: watch,
  settings: reminderSettings,
  now: new Date(2026, 10, 2, 18, 0, 0)
});
assert.equal(sent.length, 0);

/* Clicking a notification opens the original movie page. */
await handleNotificationClick(notifications[0].id);
assert.deepEqual(openedTabs, [baseMovie.sourceUrl]);

console.log('All notification tests passed.');
