// Studios in the Home feed (v12): mid-feed section placement, featured
// studio poster rows, and real TMDB company/network logos with emoji
// fallback + localStorage caching.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const index = fs.readFileSync('index.html', 'utf8');
const ui = fs.readFileSync('js/studios-ui.js', 'utf8');
const gradeCss = fs.readFileSync('css/cinema-grade.css', 'utf8');

test('home feed: Studios section sits mid-feed (after Series, before Live TV)', () => {
  const shelf = index.indexOf('id="mxHomeStudiosSection"');
  const series = index.indexOf('id="seriesRow"');
  const live = index.indexOf('id="livePrevRow"');
  assert.ok(shelf > series, 'shelf after Top Web Series section');
  assert.ok(shelf < live, 'shelf before Live Channels preview (mid-feed, not footer)');
  assert.ok(index.indexOf('id="mxHomeStudiosRows"') > shelf, 'feed rows container inside section');
  assert.ok(index.indexOf('id="mxHomeStudiosRow"') > shelf, 'brand logo row inside section');
});

test('home feed rows: every studio gets a lazy poster shelf, no inline ads', () => {
  // The old hard-coded 4-studio shortlist (marvel/pixar/netflix/indian) is
  // gone: the plan derives from the full catalog via homeFeedEntries().
  assert.ok(!ui.includes("var HOME_FEED = ['marvel', 'pixar', 'netflix', 'indian'];"));
  assert.ok(ui.includes('function homeFeedEntries(entries)'));
  assert.ok(ui.includes('function renderHomeFeed()'));
  assert.ok(ui.includes('function loadHomeFeedRows()'));
  assert.ok(ui.includes('mx-feed-posters'), 'poster row container');
  assert.ok(ui.includes('mx-feed-skel'), 'skeleton placeholders while fetching');
  // Sponsored items never interleave into studio poster rails any more.
  assert.ok(!ui.includes('buildRowWithAds'), 'no ad cards inside studio rails');
  assert.ok(ui.includes("return buildCard(x, 'standard');"), 'plain standard feed cards');
  assert.ok(ui.includes('fetchHomeFeedItems(entry)'), 'movie -> TV -> relaxed-votes fallback chain');
  assert.ok(ui.includes('IntersectionObserver'), 'rows load as the section scrolls into view');
});

test('real logos: TMDB company/network logo_path fetched + cached', () => {
  assert.ok(ui.includes("entry.kind === 'network' ? 'network' : 'company'"), 'network vs company endpoint');
  assert.ok(ui.includes("TMDB_BASE + '/' + endpoint + '/' + entry.tmdbId"), 'logo endpoint by TMDB id');
  assert.ok(ui.includes('d.logo_path'), 'uses official logo_path');
  assert.ok(ui.includes("'https://image.tmdb.org/t/p/w185'"), 'w185 logo CDN size');
  assert.ok(ui.includes("LOGO_CACHE_KEY = 'mx_studio_logos_v1'"), 'localStorage cache');
  assert.ok(ui.includes('function hydrateLogos(root)'));
  assert.ok(ui.includes('data-mxlogo'), 'logo imgs tagged by slug');
  assert.ok(ui.includes("entry.kind === 'industry'"), 'industries skip fetch (flag fallback)');
});

test('logos degrade gracefully: emoji fallback kept in markup + CSS', () => {
  assert.ok(ui.includes('mx-brand-emoji'), 'emoji fallback in brand cards');
  assert.ok(ui.includes('mx-chip-emoji'), 'emoji fallback in chips');
  assert.ok(gradeCss.includes('.mx-brand-logo{display:none'));
  assert.ok(gradeCss.includes('.mx-brand-logo.mx-logo-ok{display:block}'));
  assert.ok(gradeCss.includes('.mx-studio-chip.mx-has-logo .mx-chip-emoji{display:none}'));
  assert.ok(gradeCss.includes('.mx-studio-cat-head.mx-logo-ok .mx-studio-cat-emoji{display:none}'));
  assert.ok(gradeCss.includes('.mx-feed-skel{'));
  assert.ok(index.includes('id="mxStudioCatLogo"'), 'catalog header shows real logo too');
});

test('studios-ui remains syntactically valid after logo/feed additions', () => {
  assert.doesNotThrow(() => new Function(ui));
});
