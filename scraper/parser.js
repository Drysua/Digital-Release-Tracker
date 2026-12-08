/**
 * HTML parser for WhenToStream.
 *
 * Deliberately regex/token based rather than DOMParser based: MV3 service
 * workers have no DOM, and the same parser must run in the popup for previews
 * and in the background for scheduled syncs.
 *
 * Verified against the live markup (November 2026):
 *   <h2 class="wp-block-heading">November 3, 2026</h2>
 *   <figure class="wp-block-image size-large">
 *     <a href="https://whentostream.com/april-x-2026/">
 *       <img src="..." data-image-title="April X" ...>
 *     </a>
 *   </figure>
 */

import {
  decodeEntities,
  mergeListingDates,
  parseAttributes,
  safeHttpUrl,
  slugFromUrl,
  stripTags,
  thumbUrl,
  titleFromSlug
} from '../utils/helpers.js';
import { parseLongDate, urlToMonthKey } from '../utils/dates.js';

const RATE_LIMIT_RE = /Too Many Requests|rate-limited|rate limited/i;

const RESERVED_SLUGS = /^(streaming|in-theaters|when-to-streams|when-to-stream|weekly|box-office|category|tag|author|page|feed|wp-|wp-content|top-posts|about|contact|privacy|terms|news|reviews?|search|movies?|tv|shows?)-/i;

const FIGURE_RE = /<figure\b([^>]*)>([\s\S]*?)<\/figure>/gi;
const DATE_HEADING_RE = /<h2\b([^>]*)>([\s\S]*?)<\/h2>/gi;

/**
 * A movie page URL on WhenToStream is a slug that ends in a four digit year,
 * e.g. /april-x-2026/. Month pages also end in a year, so the reserved prefix
 * list keeps navigation, category and index pages out.
 */
export function isMovieSourceUrl(href) {
  const safe = safeHttpUrl(href);
  if (!safe) return false;
  try {
    const parsed = new URL(safe);
    if (!/(^|\.)whentostream\.com$/i.test(parsed.hostname)) return false;
    const slug = parsed.pathname.replace(/^\/+|\/+$/g, '');
    if (!slug || !/-\d{4}$/.test(slug)) return false;
    if (RESERVED_SLUGS.test(slug)) return false;
    if (parsed.search) return false;
    return true;
  } catch {
    return false;
  }
}

/** Turn an image title into a human title, removing WordPress revision counters. */
export function cleanMovieTitle(imageTitle, slug) {
  let title = decodeEntities(imageTitle || '').replace(/\s+/g, ' ').trim();
  if (!title || /^(screenshot|untitled|image|poster)$/i.test(title) || title.length < 2) {
    return { title: titleFromSlug(slug), source: 'slug' };
  }

  // "The Odyssey 101", "Crawlers 100", "April X 10" are image revision names.
  // Only strip the number when the URL slug does not itself end in that number,
  // so real titles such as "Ocean's 11" survive.
  const match = title.match(/^(.*\S)\s+(\d{1,3})$/);
  if (match) {
    const baseSlug = slug.replace(/-\d{4}$/, '');
    const hasNumberInSlug = new RegExp(`(?:^|-)${match[2]}$`).test(baseSlug);
    if (!hasNumberInSlug) title = match[1];
  }

  return { title, source: 'image' };
}

function extractFigures(chunk) {
  const figures = [];
  let match;
  FIGURE_RE.lastIndex = 0;
  while ((match = FIGURE_RE.exec(chunk))) {
    const figureAttrs = parseAttributes(`<figure ${match[1]}>`);
    const classes = figureAttrs.class || '';
    if (!/\bwp-block-image\b/.test(classes)) continue;

    const inner = match[2];
    const anchor = inner.match(/<a\b([^>]*)>/i);
    const image = inner.match(/<img\b([^>]*)>/i);
    if (!anchor || !image) continue;

    const anchorAttrs = parseAttributes(`<a ${anchor[1]}>`);
    const imageAttrs = parseAttributes(`<img ${image[1]}>`);
    if (!anchorAttrs.href || !imageAttrs.src) continue;
    if (!isMovieSourceUrl(anchorAttrs.href)) continue;

    figures.push({ href: anchorAttrs.href, image: imageAttrs });
  }
  return figures;
}

/**
 * Parse a monthly streaming page.
 * @returns {{ok:boolean,error?:string,title:string,monthKey:string|null,pageUrl:string,movies:Array,dateSections:number,warnings:string[]}}
 */
export function parseMonthPage(html, { pageUrl = '' } = {}) {
  const warnings = [];
  if (!html || typeof html !== 'string') {
    return { ok: false, error: 'Empty response', title: '', monthKey: null, pageUrl, movies: [], dateSections: 0, warnings };
  }
  if (RATE_LIMIT_RE.test(html) && /<title>\s*429/i.test(html)) {
    return { ok: false, error: 'Rate limited by WhenToStream', title: '', monthKey: null, pageUrl, movies: [], dateSections: 0, warnings };
  }

  // The article body ends before the "Top Posts" widget. Truncating there keeps
  // unrelated thumbnails out of the last date section.
  let content = html;
  const topPosts = content.search(/<h2\b[^>]*>\s*Top Posts\s*<\/h2>/i);
  if (topPosts > 0) content = content.slice(0, topPosts);

  const headingMatch = content.match(/<h1\b[^>]*class="[^"]*entry-title[^"]*"[^>]*>([\s\S]*?)<\/h1>/i);
  const title = headingMatch ? decodeEntities(stripTags(headingMatch[1])) : '';

  let monthKey = urlToMonthKey(pageUrl);
  const titleMonth = title.match(/Streaming\s*[\u2013\u2014-]\s*([A-Za-z]+)\s+(\d{4})/i);
  if (titleMonth) {
    const fromTitle = urlToMonthKey(`https://whentostream.com/streaming-${titleMonth[1].toLowerCase()}-${titleMonth[2]}/`);
    if (fromTitle) monthKey = fromTitle;
  }

  const headings = [];
  let heading;
  DATE_HEADING_RE.lastIndex = 0;
  while ((heading = DATE_HEADING_RE.exec(content))) {
    const attrs = parseAttributes(`<h2 ${heading[1]}>`);
    const classes = attrs.class || '';
    if (!/\bwp-block-heading\b/.test(classes)) continue;
    const text = decodeEntities(stripTags(heading[2]));
    const iso = parseLongDate(text);
    if (!iso) continue;
    headings.push({ start: heading.index, end: DATE_HEADING_RE.lastIndex, iso, text });
  }

  const byId = new Map();
  for (let i = 0; i < headings.length; i += 1) {
    const section = headings[i];
    const sectionEnd = i + 1 < headings.length ? headings[i + 1].start : content.length;
    const chunk = content.slice(section.end, sectionEnd);
    for (const figure of extractFigures(chunk)) {
      const slug = slugFromUrl(figure.href);
      if (!slug) continue;
      const cleaned = cleanMovieTitle(figure.image['data-image-title'] || figure.image.alt, slug);
      const poster = safeHttpUrl(figure.image.src);
      if (!poster) {
        warnings.push(`Missing poster for ${cleaned.title}`);
        continue;
      }

      const existing = byId.get(slug);
      const releaseMonth = section.iso.slice(0, 7);
      const sourceMonth = monthKey || releaseMonth;
      const movie = {
        id: slug,
        title: cleaned.title,
        titleSource: cleaned.source,
        sourceUrl: safeHttpUrl(figure.href),
        posterUrl: poster,
        posterThumbUrl: thumbUrl(poster, 300),
        releaseDate: section.iso,
        releaseDateRaw: section.text,
        releaseMonth,
        dateConfidence: 'confirmed',
        description: '',
        genre: '',
        genres: [],
        director: '',
        cast: '',
        distributor: '',
        runtime: '',
        rating: '',
        theaterDate: '',
        platforms: [],
        sourceMonth,
        sourceMonths: [sourceMonth],
        listingDates: { [sourceMonth]: section.iso },
        monthPageUrl: pageUrl,
        detailsFetchedAt: null
      };

      if (existing) {
        // The same film can appear twice on a page. Keep the earliest digital
        // date and fill in anything the duplicate happens to have.
        if (movie.releaseDate < existing.releaseDate) {
          existing.releaseDate = movie.releaseDate;
          existing.releaseDateRaw = movie.releaseDateRaw;
          existing.releaseMonth = movie.releaseMonth;
        }
        existing.sourceMonths = [...new Set([...(existing.sourceMonths || []), ...movie.sourceMonths])];
        existing.listingDates = mergeListingDates(existing.listingDates, movie.listingDates);
        if (!existing.posterUrl && movie.posterUrl) {
          existing.posterUrl = movie.posterUrl;
          existing.posterThumbUrl = movie.posterThumbUrl;
        }
        continue;
      }
      byId.set(slug, movie);
    }
  }

  const movies = [...byId.values()];
  const ok = Boolean(title) || headings.length > 0;
  if (!ok) warnings.push('Could not find the streaming schedule in this page.');
  if (headings.length > 0 && movies.length === 0) {
    warnings.push('The schedule had dates but no movie entries.');
  }

  return { ok, title, monthKey, pageUrl, movies, dateSections: headings.length, warnings };
}

const PLATFORM_PATTERNS = [
  ['Netflix', /netflix/i],
  ['Prime Video', /prime video|amazon/i],
  ['Disney+', /disney\+/i],
  ['Hulu', /hulu/i],
  ['Max', /\bmax\b|hbo max/i],
  ['Apple TV', /apple tv/i],
  ['Paramount+', /paramount\+/i],
  ['Peacock', /peacock/i],
  ['Vudu', /\bvudu\b|fandango at home/i],
  ['YouTube Movies', /youtube/i],
  ['Google Play', /google play/i],
  ['JustWatch', /justwatch/i]
];

function extractPlatforms(content) {
  const found = new Set();
  const anchors = content.match(/<a\b[^>]*>[\s\S]*?<\/a>/gi) || [];
  for (const anchor of anchors) {
    for (const [name, pattern] of PLATFORM_PATTERNS) {
      if (pattern.test(anchor)) found.add(name);
    }
  }
  return [...found];
}

function textFromHtml(html) {
  return decodeEntities(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  )
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

/**
 * Parse an individual movie page. WhenToStream stores structured facts as
 * bold label paragraphs inside .entry-content, for example:
 *   Rating: NR / Runtime: 92 mins / Theater Date: October 2, 2026
 *   Genre: Drama, Action, Thriller / Director: ... / Synopsis: ...
 */
export function parseMoviePage(html, { url = '' } = {}) {
  if (!html || typeof html !== 'string') {
    return { ok: false, error: 'Empty response' };
  }
  if (RATE_LIMIT_RE.test(html) && /<title>\s*429/i.test(html)) {
    return { ok: false, error: 'Rate limited by WhenToStream' };
  }

  const headingMatch = html.match(/<h1\b[^>]*class="[^"]*entry-title[^"]*"[^>]*>([\s\S]*?)<\/h1>/i);
  let title = headingMatch ? decodeEntities(stripTags(headingMatch[1])) : '';
  title = title.replace(/\s*\(\d{4}\)\s*$/, '').trim();

  let contentStart = html.search(/<div\b[^>]*class="[^"]*entry-content[^"]*"[^>]*>/i);
  let content = contentStart >= 0 ? html.slice(contentStart) : html;
  const contentEnd = content.search(/<div\b[^>]*class="[^"]*sharedaddy/i);
  if (contentEnd > 0) content = content.slice(0, contentEnd);

  const fields = {};
  const paragraphRe = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
  let paragraph;
  while ((paragraph = paragraphRe.exec(content))) {
    const text = textFromHtml(paragraph[1]);
    if (!text) continue;
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const match = lines[i].match(/^(Rating|Runtime|Theater Date|Theatrical Date|Genre|Director|Cast|Distributor|Studio|Network|Digital Date|Release Date|Synopsis)\s*:?\s*(.*)$/i);
      if (!match) continue;
      const key = match[1].toLowerCase().replace(/\s+/g, ' ');
      if (key === 'synopsis') {
        fields.synopsis = [match[2], ...lines.slice(i + 1)].join(' ').trim();
        break;
      }
      fields[key] = match[2].trim();
    }
  }

  const backdropMatch = html.match(/<div\b[^>]*class="[^"]*post-thumbnail[^"]*"[^>]*>[\s\S]*?<img\b([^>]*)>/i);
  const backdropAttrs = backdropMatch ? parseAttributes(`<img ${backdropMatch[1]}>`) : {};
  const ogImage = html.match(/<meta\b[^>]*property="og:image"[^>]*content="([^"]+)"/i);

  const genre = fields.genre || '';
  const genres = genre
    ? genre.split(',').map((item) => item.trim()).filter(Boolean)
    : [];

  return {
    ok: Boolean(title || fields.synopsis),
    title,
    description: fields.synopsis || '',
    genre,
    genres,
    director: fields.director || '',
    cast: fields.cast || '',
    distributor: fields.distributor || fields.studio || '',
    runtime: fields.runtime || '',
    rating: fields.rating || '',
    theaterDate: fields['theater date'] || fields['theatrical date'] || '',
    digitalDate: fields['digital date'] || fields['release date'] || '',
    backdropUrl: safeHttpUrl(backdropAttrs.src || '') || safeHttpUrl(decodeEntities(ogImage?.[1] || '')),
    platforms: extractPlatforms(content),
    sourceUrl: safeHttpUrl(url)
  };
}
