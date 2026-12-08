<div align="center">

# Digital Release Tracker

**A Chrome extension that turns the WhenToStream monthly release calendar into a personal watchlist — and tells you the moment a tracked movie goes digital.**

[![Manifest V3](https://img.shields.io/badge/Manifest-V3-8B5CF6?style=flat-square)](https://developer.chrome.com/docs/extensions/develop/migrate)
[![Chrome 116+](https://img.shields.io/badge/Chrome-116%2B-22C55E?style=flat-square)](https://www.google.com/chrome/)
[![No build step](https://img.shields.io/badge/build-none-F59E0B?style=flat-square)](#install)
[![License: MIT](https://img.shields.io/badge/license-MIT-A1A1AA?style=flat-square)](LICENSE)

[Features](#features) · [Install](#install) · [Usage](#usage) · [How it works](#how-it-works) · [Permissions](#permissions) · [Development](#development) · [Troubleshooting](#troubleshooting)

</div>

> **Unofficial project.** Digital Release Tracker is not affiliated with, endorsed by, or sponsored by WhenToStream. Release schedules, titles, and poster artwork belong to their respective owners.

---

## Why this exists

WhenToStream publishes a useful monthly list of digital and streaming releases, but it is a website — not a watchlist. You have to remember which films you care about and check the page again on release day.

Digital Release Tracker keeps that workflow inside the Chrome toolbar:

- browse the scraped monthly schedule,
- track the movies you want,
- let the background service worker watch the release dates,
- get a desktop notification when a tracked movie becomes available.

Everything lives in the popup. There is **no dashboard, external server, account, API key, analytics, or remote code**.

## Features

### 🏠 Home

A release radar for your list: an available-now poster shelf and the next upcoming releases. Sync progress, partial updates and failures are visible without leaving the popup.

### 🔖 My List

Your personal watchlist with **All / Upcoming / Available / Watched** filters and release-date, recently-added, title or availability sorting. Mark films watched, open the original source page, or remove them from the list.

### 🧭 Discover

A searchable, month-filterable and status-filterable grid of every release the extension has scraped. Month chips are built from the cached schedule, so you can browse the current window without leaving the popup. If a film is listed on more than one monthly page, Discover shows the date that belongs to the month you are browsing. One click adds a film to My List.

### ⚙️ Settings

- Desktop notification master switch
- Availability alerts
- One-day-before reminders
- Duplicate-notification protection
- 6 / 12 / 24-hour automatic sync
- 1–6 months of look-ahead
- Database statistics and a manual **Sync now**
- Guarded **Clear local database** action that keeps your watchlist and the movie records it references

### 🔔 Background monitoring

The MV3 service worker uses `chrome.alarms`, so monitoring continues after the popup closes. Alarms and data survive service-worker suspension and Chrome restarts. A separate hourly notification check means a 12- or 24-hour sync interval can still deliver a one-day reminder and a release-day alert on the correct local date.

### 🛡️ Resilient scraping

- Automatic discovery of neighbouring monthly pages
- Sequential, paced requests with retry and exponential backoff
- Stable movie IDs derived from URL slugs, deduplicated across months
- Suspicious-page protection: if a month previously had at least 8 movies and suddenly parses fewer than 40% (or zero), the old data is kept instead of overwriting it
- Lazy detail-page enrichment for synopsis, genre, runtime, rating, director, cast and distributor
- A failed sync never deletes the cached database or the watchlist

### 📅 Local-timezone dates

Release dates are treated as calendar dates in the user's local timezone, not UTC instants. A movie is never shown as available before the user's local release day.

### 🎨 Premium dark UI

A 420 × 600 popup with a dark, high-contrast design:

| Token | Value |
| --- | --- |
| Background | `#101014` |
| Surface | `#1A1A22` |
| Raised surface | `#22222C` |
| Accent | `#8B5CF6` |
| Success | `#22C55E` |
| Warning | `#F59E0B` |
| Text | `#FFFFFF` |
| Secondary text | `#A1A1AA` |

## Install

No build step, bundler, or `npm install` is required. The extension runs directly from the source folder.

1. Clone or download this repository.
2. Open `chrome://extensions/` in Chrome.
3. Turn on **Developer mode** (top-right).
4. Click **Load unpacked** and select the folder that contains `manifest.json`.
5. Pin **Digital Release Tracker** to the toolbar and open it.

The first sync starts automatically. Chrome 116 or newer is required.

> Loading an unpacked extension is a developer workflow. Chrome may warn that the extension is not from the Chrome Web Store; this is expected for local development.

## Usage

### Track a movie

1. Open **Discover**.
2. Search by title or choose a month.
3. Click **Track movie** on a card, or open the movie detail sheet and click **Track movie**.
4. The film appears in **My List** and on **Home**.

### Mark a movie watched

In **My List**, use **Mark watched**. Watched films stay in your list but are excluded from availability notifications.

### Get release alerts

Open **Settings** and make sure desktop notifications are enabled. The extension sends:

- an **availability alert** on the local release date, and
- an optional **one-day-before reminder**.

Clicking a notification opens the original WhenToStream movie page. Notification history is stored locally and capped at 500 entries.

### Reset local data

**Settings → Clear local database** removes cached movies, sync state and notification history while keeping your watchlist and the movie records it references. The action is disabled while a sync or detail enrichment is running.

## How it works

```
manifest.json
└── background/service-worker.js       alarms, sync orchestration, enrichment, message API
    ├── scraper/whentostream.js        fetch, retry/backoff, month window, merge
    │   ├── scraper/parser.js          regex/token HTML parser (no DOM in MV3 workers)
    │   └── scraper/month-discovery.js neighbour-month link discovery
    ├── storage/database.js            chrome.storage.local schema and merge rules
    └── notifications/
        └── notification-manager.js    notification rules, dedupe, click handling

popup/
├── popup.html + popup.css + popup.js  shell, routing, storage listeners, actions
└── components/
    ├── home.js, watchlist.js, discover.js, settings.js
    ├── movie-card.js                  poster cards, rows and status badges
    ├── movie-modal.js                 detail sheet and confirmation dialog
    └── icons.js                       inline SVG icon set

utils/
├── dates.js                           timezone-safe calendar-date helpers
├── helpers.js                         parsing, escaping, URLs, small utilities
└── movie-status.js                    single source of truth for availability states

tests/
├── parser.test.mjs                    parser, date and status assertions
└── notifications.test.mjs            notification rules with an in-memory chrome mock
```

The parser is deliberately **regex/token based instead of `DOMParser`**: MV3 service workers have no DOM, and the same parser must run in both the popup and the background worker. All untrusted strings are escaped before being inserted into popup HTML, and only `http(s)` URLs are allowed through href/src attributes.

### Sync flow

1. The worker builds a bounded window around the current month (default: 1 month behind, 3 months ahead).
2. It fetches monthly pages sequentially, pacing requests and retrying failed pages with exponential backoff.
3. Movie IDs are stable URL slugs, so the same film is recognized across monthly pages.
4. If a month previously had at least 8 movies and now parses fewer than 40% (or zero), that month's new data is skipped and the existing records are kept.
5. New records are merged into the cache. Existing valid fields are never replaced with empty values.
6. Tracked movies are checked for availability and reminder notifications.
7. Up to two missing movie-detail pages are enriched per sync, tracked movies first. Opening a movie also enriches it immediately.

### Status model

| Status | Meaning |
| --- | --- |
| **UPCOMING** | Release is more than 7 calendar days away. |
| **AVAILABLE SOON** | Release is within the next 7 calendar days. |
| **AVAILABLE NOW** | The local release date has arrived. |
| **WATCHED** | The user marked the movie watched; overrides the date-based status. |
| **DATE UNKNOWN** | No trustworthy release date is stored. |

### Notification rules

- Only movies in **My List** can notify.
- A movie that was already available when it was added is not announced.
- Availability alerts fire when the local release date arrives.
- Reminders fire when the release is exactly one local day away.
- Dedupe keys include the notification type, movie ID and release date. A rescheduled movie can notify again for its new date.
- If duplicate protection is disabled, alerts are still rate-limited to one per 24 hours.
- Notification evaluations are serialized so a sync and the hourly check cannot deliver the same alert twice.
- Notification history lives in `chrome.storage.local` and survives Chrome restarts.

### Local data

All state is stored in `chrome.storage.local`:

| Key | Contents |
| --- | --- |
| `drt_movies` | Cached movie records, keyed by URL slug |
| `drt_watchlist` | Tracked movie IDs with `addedAt`, `watched` and `watchedAt` |
| `drt_settings` | Notification and sync preferences |
| `drt_sync` | Last sync status, timestamps, progress and warnings |
| `drt_notifications` | Notification history |
| `drt_meta` | Month counts, discovered months and install metadata |

## Data source

WhenToStream publishes monthly pages such as:

```text
https://whentostream.com/streaming-november-2026/
https://whentostream.com/streaming-december-2026/
```

The extension reads the public schedule, including:

- date headings (`November 3, 2026`),
- movie links and poster images,
- movie detail pages for title, synopsis, genre, runtime, rating, director, cast, distributor and any detectable platforms.

No movie data is invented. If a field is not available on the source page, the UI shows a neutral fallback rather than a fabricated value. Detail pages are enriched lazily because fetching every movie page on every sync would be slow and likely rate-limited.

## Permissions

| Permission | Why it is needed |
| --- | --- |
| `storage` / `unlimitedStorage` | Persist movies, watchlist, settings, sync state and notification history locally. |
| `alarms` | Run syncs and hourly notification checks after the popup closes or Chrome restarts. |
| `notifications` | Deliver desktop release alerts and one-day reminders. |
| `https://whentostream.com/*` | Fetch monthly pages and movie detail pages. |
| `https://*.whentostream.com/*` | Follow WhenToStream subdomains used by the site. |
| `https://i0.wp.com/*` | Allow the WordPress image CDN used by WhenToStream posters. |

No remote code, analytics, account, or external API is used.

## Privacy

- All state stays in `chrome.storage.local` on your machine.
- The only network requests are to `whentostream.com` for public release pages and to the WordPress image CDN for posters.
- There is no telemetry, tracking, account system, or remote backend.
- Notification content is generated locally from the cached schedule.

## Development

The extension has **no runtime dependencies** and no bundler. Node.js is only needed for the test suite.

```bash
# Run parser/date/status and notification tests
npm test
```

Run the parser against real saved HTML fixtures:

```bash
node tests/parser.test.mjs /path/to/month-page.html /path/to/movie-page.html
```

The fixture arguments are optional; the core suite still passes without them.

### Manual Chrome checklist

1. Load the folder with **Load unpacked**.
2. Confirm the popup opens at 420 × 600 and all four tabs render.
3. Click **Sync now** and confirm movies appear in **Discover**.
4. Track a movie and confirm it appears in **My List** and **Home**.
5. Use **Send test notification** in Settings.
6. Close the popup, wait for the alarm interval, and confirm the service worker still syncs.
7. Reload the extension and Chrome, then confirm the watchlist and notification history are still present.
8. Use **Clear local database** and confirm the watchlist survives.

### Project conventions

- Keep the parser free of `document`, `window` and other DOM APIs.
- Escape every untrusted value before inserting it into HTML.
- Preserve the no-dependency, no-build-step architecture.
- Add or update a test when changing parser, date, status or notification behavior.
- Do not silently replace valid cached data with an empty or failed parse.

## Troubleshooting

**No movies appear after installing.**  
The first sync may still be running. Open the popup, wait for the sync banner to finish, or click **Sync now**. If the site is rate-limiting requests, the extension retries with backoff and keeps existing data.

**A month looks incomplete.**  
Monthly pages are populated by WhenToStream over time. The extension syncs on its configured interval; use **Sync now** to refresh immediately. Only months inside the configured look-ahead window are fetched — increase **Look ahead** in Settings to browse further ahead.

**Notifications do not appear.**  
Check the Chrome notification permission for the extension, your operating system's notification settings, and the **Desktop notifications** master switch. Use **Send test notification** to verify the pipeline.

**The source layout changed.**  
Suspicious-page protection keeps the last valid data instead of overwriting it. The parser may need an update if WhenToStream changes its WordPress markup.

**Clearing the database caused a notification again.**  
Clearing local data also clears notification history, so a still-available tracked movie can be announced again after the next sync. This is intentional reset behavior.

## Limitations

- Scraping depends on WhenToStream's current WordPress markup. A layout change can require a parser update.
- WhenToStream can rate-limit requests. The extension retries with backoff and paces requests, but a very aggressive environment may still see temporary sync failures.
- Detail data is enriched lazily, not on every sync.
- Streaming-platform data is only shown when it can be detected on the movie page; WhenToStream does not consistently publish a platform list.
- Chrome must be running for alarms and desktop notifications. A missed alarm fires when Chrome next resumes.
- Release dates are calendar dates from the source, not verified real-time availability on a specific streaming service.
- The same film can appear on more than one monthly page. The extension treats it as one movie with one release record to avoid duplicate watchlist entries.

## Contributing

Issues and pull requests are welcome.

1. Fork the repository.
2. Create a branch for your change.
3. Run `npm test`.
4. If you change the parser, test it against a saved WhenToStream page and describe the markup you targeted.
5. Open a pull request with a short explanation and screenshots for UI changes.

Please keep changes focused and preserve the extension's local-only, no-dependency design.

## Disclaimer

Digital Release Tracker is an independent, unofficial project. It is not affiliated with WhenToStream. All release schedules, titles, poster images and other source content remain the property of their respective owners. The extension only reads publicly available pages for personal release tracking.

## License

Released under the [MIT License](LICENSE).
