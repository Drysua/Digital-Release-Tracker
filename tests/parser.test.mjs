/**
 * Parser verification against real WhenToStream HTML captured during
 * development. Run with: node tests/parser.test.mjs <month.html> <movie.html>
 *
 * The repository also ships small expectations so regressions are obvious.
 */

import fs from 'node:fs';
import assert from 'node:assert/strict';
import { parseMonthPage, parseMoviePage, cleanMovieTitle } from '../scraper/parser.js';
import { getMovieForMonth, getMovieStatus, STATUS } from '../utils/movie-status.js';
import { parseLongDate, daysUntil, monthKeyToUrl, urlToMonthKey } from '../utils/dates.js';
import { buildSyncMonths, discoverMonthLinks } from '../scraper/month-discovery.js';

const monthPath = process.argv[2];
const moviePath = process.argv[3];

assert.equal(parseLongDate('November 3, 2026'), '2026-11-03');
assert.equal(parseLongDate('February 29, 2027'), null);
assert.equal(monthKeyToUrl('2027-01'), 'https://whentostream.com/streaming-january-2027/');
assert.equal(urlToMonthKey('https://whentostream.com/streaming-december-2026/'), '2026-12');

assert.deepEqual(cleanMovieTitle('The Odyssey 101', 'the-odyssey-2026'), { title: 'The Odyssey', source: 'image' });
assert.deepEqual(cleanMovieTitle("Ocean's 11", 'oceans-11-2026'), { title: "Ocean's 11", source: 'image' });
assert.deepEqual(cleanMovieTitle('Screenshot', 'guarding-stars-2026'), { title: 'Guarding Stars', source: 'slug' });

const now = new Date(2026, 10, 2); // Nov 2 2026, local
assert.equal(getMovieStatus({ releaseDate: '2026-11-01' }, null, now), STATUS.AVAILABLE);
assert.equal(getMovieStatus({ releaseDate: '2026-11-02' }, null, now), STATUS.AVAILABLE);
assert.equal(getMovieStatus({ releaseDate: '2026-11-05' }, null, now), STATUS.SOON);
assert.equal(getMovieStatus({ releaseDate: '2026-11-20' }, null, now), STATUS.UPCOMING);
assert.equal(getMovieStatus({ releaseDate: '2026-11-05' }, { watched: true }, now), STATUS.WATCHED);
assert.equal(getMovieStatus({}, null, now), STATUS.UNKNOWN);
assert.equal(daysUntil('2026-11-03', now), 1);

const monthListing = {
  id: 'april-x-2026',
  releaseDate: '2026-11-03',
  releaseMonth: '2026-11',
  listingDates: { '2026-11': '2026-11-03', '2026-12': '2026-12-16' }
};
assert.equal(getMovieForMonth(monthListing, '2026-12').releaseDate, '2026-12-16');
assert.equal(getMovieForMonth(monthListing, '2026-12').viewMonth, '2026-12');
assert.equal(getMovieForMonth(monthListing, 'all').releaseDate, '2026-11-03');

const months = buildSyncMonths({ now, behind: 1, ahead: 3 });
assert.deepEqual(months.map((m) => m.key), ['2026-10', '2026-11', '2026-12', '2027-01', '2027-02']);

if (monthPath) {
  const html = fs.readFileSync(monthPath, 'utf8');
  const parsed = parseMonthPage(html, { pageUrl: 'https://whentostream.com/streaming-november-2026/' });
  assert.equal(parsed.ok, true, 'month page should parse');
  assert.equal(parsed.monthKey, '2026-11');
  assert.ok(parsed.dateSections >= 10, `expected date sections, got ${parsed.dateSections}`);
  assert.ok(parsed.movies.length >= 30, `expected movies, got ${parsed.movies.length}`);

  const ids = new Set();
  for (const movie of parsed.movies) {
    assert.ok(movie.id && !ids.has(movie.id), `duplicate id ${movie.id}`);
    ids.add(movie.id);
    assert.match(movie.releaseDate, /^2026-11-\d{2}$/);
    assert.match(movie.sourceUrl, /^https:\/\/whentostream\.com\//);
    assert.match(movie.posterUrl, /^https:\/\//);
    assert.ok(movie.title.length > 0);
    assert.equal(movie.releaseMonth, '2026-11');
    assert.ok(movie.sourceMonths.includes('2026-11'), `source month missing for ${movie.id}`);
    assert.equal(movie.listingDates['2026-11'], movie.releaseDate);
  }

  const sample = parsed.movies.slice(0, 6).map((m) => `${m.releaseDate}  ${m.title}`);
  console.log(`Month page: ${parsed.movies.length} movies across ${parsed.dateSections} dates`);
  console.log(sample.join('\n'));

  const titles = parsed.movies.map((m) => m.title);
  assert.ok(titles.includes('April X'), 'April X should be present');
  assert.ok(titles.includes('The Odyssey'), 'The Odyssey should be present');
  assert.ok(!titles.some((t) => /\s10\d?$/.test(t)), 'revision counters should be stripped');

  const links = discoverMonthLinks(html, 'https://whentostream.com/streaming-november-2026/');
  assert.ok(links.has('2026-10') || links.has('2026-12'), 'neighbour months should be discovered');
}

if (moviePath) {
  const html = fs.readFileSync(moviePath, 'utf8');
  const details = parseMoviePage(html, { url: 'https://whentostream.com/april-x-2026/' });
  assert.equal(details.ok, true);
  assert.equal(details.title, 'April X');
  assert.match(details.genre, /Drama/);
  assert.match(details.description, /twin sister April/);
  assert.equal(details.runtime, '92 mins');
  assert.match(details.distributor, /Vertigo/);
  console.log('Detail page:', {
    title: details.title,
    genre: details.genre,
    runtime: details.runtime,
    distributor: details.distributor,
    synopsisLength: details.description.length
  });
}

console.log('All parser tests passed.');
