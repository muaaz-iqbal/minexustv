// Home-feed bug sweep (Studios & Industries grids):
//  1. Empty/duplicate shelves — every studio feeds exactly once, empty
//     shelves fall back (movie -> TV -> relaxed votes) or collapse, there
//     is no duplicate brand strip, and sponsored items live only in one
//     dedicated slot after the rows.
//  2. Card metadata hygiene — no blank star slots, RRR/Thunderbolts*
//     normalization, future titles never labelled "Released".
//  3. Layout/ads/install bar — per-row [<][>] controls inside fixed-height
//     rail wrappers, no trailing (empty) ad slots, #viewHome safe-area
//     bottom padding so the install bar clears the footer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {
  STUDIO_CATALOG, dedupeStudioEntries, homeFeedEntries, buildDiscoverParams
} from '../lib/studios.js';
import { normalizeTitle, strictReleasePill } from '../lib/data-hygiene.js';

const index = fs.readFileSync('index.html', 'utf8');
const ui = fs.readFileSync('js/studios-ui.js', 'utf8');
const gridSource = fs.readFileSync('js/ad-grid.js', 'utf8');
const gradeCss = fs.readFileSync('css/cinema-grade.css', 'utf8');

test('home feed plan: EVERY studio/network/industry appears exactly once', () => {
  const plan = homeFeedEntries(STUDIO_CATALOG);
  assert.equal(plan.length, STUDIO_CATALOG.length, 'all catalog entries feed');
  const slugs = plan.map((e) => e.slug);
  assert.equal(new Set(slugs).size, slugs.length, 'no studio renders twice');
  for (const want of ['marvel', 'pixar', 'netflix', 'warner', 'a24', 'ghibli',
    'indian', 'pakistani', 'turkish', 'korean', 'anime', 'paramount', 'sony']) {
    assert.ok(slugs.includes(want), `feed includes ${want}`);
  }
  // Catalog order is preserved (Marvel first, Anime last).
  assert.equal(slugs[0], 'marvel');
  assert.equal(slugs[slugs.length - 1], 'anime');
});

test('home feed plan: duplicate slugs collapse, undiscoverable entries drop', () => {
  const marvel = STUDIO_CATALOG.find((e) => e.slug === 'marvel');
  const deduped = dedupeStudioEntries([marvel, { ...marvel }, { nope: 1 }, null]);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].slug, 'marvel');
  const deadNetwork = { slug: 'deadnet', name: 'DeadNet', kind: 'network', tmdbId: 999, media: 'movie', group: 'networks', minVotes: 5 };
  assert.equal(buildDiscoverParams(deadNetwork, 'movie', 1), null, 'movie-only network w/o companyId cannot discover');
  const plan = homeFeedEntries([marvel, marvel, deadNetwork]);
  assert.deepEqual(plan.map((e) => e.slug), ['marvel']);
});

test('empty shelves: no dead note, fallback chain + collapse + retry state', () => {
  assert.ok(!ui.includes('No titles available right now.'), 'empty-note shelf is gone');
  assert.ok(ui.includes('async function fetchHomeFeedItems(entry, media, sort)'));
  assert.ok(ui.includes("attempts.push([other, sortOpts])"), 'falls back to the other media type');
  assert.ok(ui.includes("minVotes: 0"), 'falls back to vote floor 0');
  assert.ok(ui.includes('var plainOpts = { sortBy:'), 'falls back to a plain popularity shelf');
  assert.ok(ui.includes("rowEl.style.display = 'none'"), 'genuinely-empty shelf collapses entirely');
  assert.ok(ui.includes('data-mxfeed-retry'), 'network errors get a clean Retry button');
  assert.ok(ui.includes("rowEl.setAttribute('data-mxfeed-state', 'error')"));
  assert.ok(ui.includes('function sanitizeFeedItem(it)'), 'feed items pass rating/title/release hygiene');
});

test('duplicate headers: brand strip hidden, feed sync is idempotent', () => {
  assert.ok(ui.includes('row.hidden = true'), 'legacy brand strip is emptied + hidden');
  assert.ok(ui.includes("existing[String(r.getAttribute('data-mxfeedkey')).toLowerCase()] = 1"),
    'existing feed rows are checked by key before appending');
  assert.ok(ui.includes('buildHomeFeedPlan(state.entries)'), 'plan derives from the full catalog');
  assert.ok(ui.includes('function homeFeedEntries(entries)'), 'legacy plan helper still defined');
  assert.ok(gradeCss.includes('#mxHomeStudiosRow[hidden]'));
  assert.ok(gradeCss.includes('#mxHomeStudiosRow:empty{display:none!important}'));
});

test('sponsored detachment: one dedicated slot after rows, none in rails', () => {
  assert.ok(!ui.includes('buildRowWithAds'), 'studios-ui never interleaves ads into poster rails');
  assert.equal((index.match(/mx-studio-sponsored-slot/g) || []).length, 1, 'exactly one dedicated sponsored slot');
  const sectionStart = index.indexOf('id="mxHomeStudiosSection"');
  const rowsAt = index.indexOf('id="mxHomeStudiosRows"');
  const slotAt = index.indexOf('mx-studio-sponsored-slot');
  const liveAt = index.indexOf('id="livePrevRow"');
  assert.ok(sectionStart < rowsAt && rowsAt < slotAt && slotAt < liveAt,
    'sponsored slot sits after the studio rows, inside the section');
  assert.ok(index.includes('aria-label="Advertisement"'));
  assert.ok(gradeCss.includes('.mx-studio-sponsored-slot{margin:0!important;height:66px'));
});

test('rating hygiene: blank star slots are never rendered', () => {
  assert.ok(index.includes("const rating = _cleanRating ? `<div class=\"card-rating\">"),
    'card rating badge only renders with a real rating');
  assert.ok(index.includes("${_cleanRating ? `<span class=\"mx-drawer-rate\">"),
    'drawer rating uses the cleaned rating, not raw item.rating');
  assert.ok(!index.includes('${item.rating ? `<span class="mx-drawer-rate">'),
    'raw-rating drawer span (blank-star bug) is gone');
  assert.ok(index.includes('.card-rating:empty,.mx-drawer-rate:empty{display:none!important}'));
  assert.ok(index.includes("m.vote_count == null || Number(m.vote_count || 0) > 0 ? m.vote_average : ''"),
    'zero-vote titles get no fabricated rating');
});

test('title normalization shared browser bundle: RRR acronym + Thunderbolts*', () => {
  assert.equal(normalizeTitle('Rrr'), 'RRR');
  assert.equal(normalizeTitle('Thunderbolts**'), 'Thunderbolts*');
  const context = vm.createContext({});
  vm.runInContext(fs.readFileSync('js/player-core.js', 'utf8'), context);
  assert.equal(context.MXPlayerCore.normalizeTitle('Rrr'), 'RRR');
  assert.equal(context.MXPlayerCore.normalizeTitle('Thunderbolts**'), 'Thunderbolts*');
  assert.ok(index.includes('<script src="/js/player-core.js'), 'index loads the shared browser bundle');
  assert.ok(index.includes('function mxNormalizeTitle(raw) { return window.MXPlayerCore.normalizeTitle(raw); }'),
    'index uses the shared bundle instead of a divergent title mirror');
});

test('release hygiene: future titles can never render "Released"', () => {
  const today = '2026-12-24';
  assert.equal(strictReleasePill({ releaseDate: '2027-05-01', statusLabel: 'Released', statusCode: 'released' }, today).label, 'Coming Soon');
  assert.ok(index.includes('notYetReleased: _futureRelease'), 'mapTmdb stamps future titles upcoming');
  assert.ok(index.includes("statusLabel: _futureRelease ? 'Coming Soon' : ''"));
  assert.ok(index.includes('const _staleReleased ='), 'buildCard rewrites stale Released labels');
  assert.ok(index.includes("const pillLabel = _futureDate"), '_mapCalendarServerItem overrides future pills');
  assert.ok(ui.includes("if (it.statusLabel && /released/i.test(it.statusLabel)) it.statusLabel = 'Coming Soon';"),
    'studio feed sanitizer rewrites stale Released labels');
});

test('ads: no trailing empty ad slot after the last card in any row/grid', () => {
  // 2D grids: the ad card is emitted by js/ad-grid.js, which refuses to trail
  // the last card; the inline fallback keeps the same guard.
  assert.ok(index.includes('if ((i + 1) % everyN === 0 && i < pieces.length - 1) {'),
    'buildGridWithAds skips trailing ad');
  assert.ok(gridSource.includes('index >= pieces.length - 1'), 'AdGrid skips trailing ad');
  // Carousel rails no longer carry ad slots at all (clean, uniform tracks).
  assert.ok(!index.includes('rowAds < 3'), 'rail interleave removed');
  assert.ok(index.includes('function buildRowWithAds(items, size) {'));
});

test('carousel controls: per-row [<][>] inside fixed-height rail wraps', () => {
  assert.ok(ui.includes('mx-feed-rail-wrap'), 'each row has its own rail wrap');
  assert.ok(ui.includes('data-mxfeed-nav="-1"') && ui.includes('data-mxfeed-nav="1"'));
  assert.ok(ui.includes("rail.scrollBy({ left: dir * step"), 'arrows scroll their own rail');
  assert.ok(gradeCss.includes('.mx-feed-rail-wrap{position:relative;min-height:262px;contain:layout paint}'));
  assert.ok(gradeCss.includes('.mx-feed-nav{'));
  assert.ok(gradeCss.includes('.mx-feed-nav.mx-feed-prev{left:4px}'));
  assert.ok(gradeCss.includes('.mx-feed-nav.mx-feed-next{right:4px}'));
  assert.ok(gradeCss.includes('@media (hover: none){.mx-feed-nav{display:none}}'), 'touch relies on swipe');
});

test('install bar clearance: Home and Studios share measured safe-area padding', () => {
  assert.match(gradeCss, /#viewStudios,\s*#viewHome\s*\{[^}]*--mx-install-clearance/s);
  assert.ok(gradeCss.includes('--fixed-bottom-clearance'), 'fixed nav/footer clearance is not added twice');
  assert.ok(gradeCss.includes('body.pwa-visible #viewHome .footer,body.pwa-nudge-visible #viewHome .footer{padding-bottom:calc(84px + env(safe-area-inset-bottom,0px))}'));
  assert.ok(index.includes('Developed by Muaaz Iqbal &amp; MI Org Partners'), 'footer credit line present to protect');
});

test('multi-host: both Mizanora Org deployments stay valid', () => {
  assert.ok(index.includes('mizanflix.vercel.app'), 'Vercel host referenced');
  assert.ok(index.includes('minexustvs.web.app'), 'Firebase host referenced');
  const vercel = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
  const firebase = JSON.parse(fs.readFileSync('firebase.json', 'utf8')).hosting;
  assert.ok(vercel.rewrites.some((r) => r.source === '/studios' && r.destination === '/index.html'));
  assert.ok(firebase.rewrites.some((r) => r.source === '/studios' && r.destination === '/index.html'));
});

test('studios-ui stays syntactically valid', () => {
  assert.doesNotThrow(() => new Function(ui));
});
