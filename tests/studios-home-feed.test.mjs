// Studios in the Home feed (v12/v13): mid-feed section placement,
// MIZANFLIX-style Trending + Top Rated rows per network (movies AND series),
// featured studio poster rows, real TMDB company/network logos with emoji
// fallback + localStorage caching, and network search.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  STUDIO_CATALOG, STUDIO_GROUPS, buildHomeFeedPlan, feedMediaPlan,
  searchNetworks, networkMatchesQuery
} from '../lib/studios.js';

const index = fs.readFileSync('index.html', 'utf8');
const ui = fs.readFileSync('js/studios-ui.js', 'utf8');
const gradeCss = fs.readFileSync('css/cinema-grade.css', 'utf8');

test('studio catalog uses the verified TMDB company and network identities', () => {
  const a24 = STUDIO_CATALOG.find((entry) => entry.slug === 'a24');
  const zee = STUDIO_CATALOG.find((entry) => entry.slug === 'zee');
  assert.equal(a24?.tmdbId, 41077);
  assert.equal(zee?.tmdbId, 526);
  const match = ui.match(/var DATA = (.*);/);
  assert.ok(match, 'embedded browser catalog is present');
  const embedded = JSON.parse(match[1]).catalog;
  assert.equal(embedded.find((entry) => entry.slug === 'a24')?.tmdbId, 41077);
  assert.equal(embedded.find((entry) => entry.slug === 'zee')?.tmdbId, 526);
  assert.ok(!ui.includes('endpoioint'), 'logo requests use the declared endpoint variable');
});

test('home feed: Studios section sits mid-feed (after Series, before Live TV)', () => {
  const shelf = index.indexOf('id="mxHomeStudiosSection"');
  const series = index.indexOf('id="seriesRow"');
  const live = index.indexOf('id="livePrevRow"');
  assert.ok(shelf > series, 'shelf after Top Web Series section');
  assert.ok(shelf < live, 'shelf before Live Channels preview (mid-feed, not footer)');
  assert.ok(index.indexOf('id="mxHomeStudiosRows"') > shelf, 'feed rows container inside section');
  assert.ok(index.indexOf('id="mxHomeStudiosRow"') > shelf, 'brand logo row inside section');
});

test('home feed rows: MIZANFLIX-style Trending + Top Rated, every network, no inline ads', () => {
  // The old hard-coded 4-studio shortlist (marvel/pixar/netflix/indian) is
  // gone: the plan derives from the full catalog via buildHomeFeedPlan().
  assert.ok(!ui.includes("var HOME_FEED = ['marvel', 'pixar', 'netflix', 'indian'];"));
  assert.ok(ui.includes('function homeFeedEntries(entries)'));
  assert.ok(ui.includes('function buildHomeFeedPlan(entries)'), 'MIZANFLIX-style plan builder');
  assert.ok(ui.includes('function renderHomeFeed()'));
  assert.ok(ui.includes('function loadHomeFeedRows()'));
  assert.ok(ui.includes('mx-feed-posters'), 'poster row container');
  assert.ok(ui.includes('mx-feed-skel'), 'skeleton placeholders while fetching');
  // Sponsored items never interleave into studio poster rails any more.
  assert.ok(!ui.includes('buildRowWithAds'), 'no ad cards inside studio rails');
  assert.ok(ui.includes("return buildCard(x, 'standard');"), 'plain standard feed cards');
  // MIZANFLIX home feed parity: aggregate Trending + Top Rated rows, then a
  // Trending AND a Top Rated shelf per network for series and movies.
  assert.ok(ui.includes('function fetchAllNetworkFeed(sort, limit)'), 'aggregate all-networks row');
  assert.ok(ui.includes('function fetchGlobalFeed(sort, media, limit)'), 'MIZANFLIX trending/top_rated endpoints');
  assert.ok(ui.includes("sort === 'topRated' ? 'top_rated' : 'trending/'"), 'uses the real TMDB endpoints');
  assert.ok(ui.includes('function fetchHomeFeedItems(entry, media, sort)'), 'media + sort aware fallback chain');
  assert.ok(ui.includes('FEED_SORTS'), 'trending / topRated sort definitions');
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

// MIZANFLIX-style network feed (v13): the reported bug was that the Studios
// home feed never showed network movies/shows, and showed no Trending or
// Top Rated rows like the MIZANFLIX home feed. These lock the fix in place.
test('networks: catalog carries every major network and Pakistani channel', () => {
  const nets = STUDIO_CATALOG.filter((e) => e.kind === 'network');
  const slugs = nets.map((e) => e.slug);
  for (const want of ['netflix', 'hulu', 'disneyplus', 'hbo', 'primevideo', 'hbomax',
    'appletv', 'paramountplus', 'peacock', 'star', 'bbc', 'itv', 'zee', 'sonyliv',
    'geotv', 'ary', 'greentv']) {
    assert.ok(slugs.includes(want), `network ${want} is in the catalog`);
  }
  assert.ok(nets.length >= 17, 'at least 17 networks/channels');
  for (const pk of ['geotv', 'ary', 'greentv']) {
    const e = STUDIO_CATALOG.find((x) => x.slug === pk);
    assert.equal(e.group, 'pakistan', `${pk} in the Pakistani Channels group`);
    assert.ok(STUDIO_GROUPS.some((g) => g.id === 'pakistan'), 'Pakistani Channels group exists');
  }
  // Movie-capable networks must carry a company mapping, otherwise their
  // MOVIES can never be discovered (the reported "movies nahi dikhta" bug).
  for (const e of nets) {
    if (e.media === 'both') {
      assert.ok(Number.isInteger(e.companyId) && e.companyId > 0,
        `${e.slug} needs companyId so its movies are discoverable`);
    }
  }
});

test('network feed plan: every network gets Trending + Top Rated for series AND movies', () => {
  const plan = buildHomeFeedPlan(STUDIO_CATALOG);
  const keys = plan.map((r) => r.key);
  assert.equal(plan[0].key, 'all:trending', 'Trending — All Networks first');
  assert.equal(plan[1].key, 'all:topRated', 'Top Rated — All Networks second');
  assert.ok(plan[0].label.includes('Trending') && plan[1].label.includes('Top Rated'));
  const nets = STUDIO_CATALOG.filter((e) => e.kind === 'network');
  for (const net of nets) {
    const media = feedMediaPlan(net);
    assert.ok(media.length, `${net.slug} produces a media plan`);
    for (const m of media) {
      assert.ok(keys.includes(`${net.slug}:${m}:trending`), `${net.slug} ${m} Trending shelf`);
      assert.ok(keys.includes(`${net.slug}:${m}:topRated`), `${net.slug} ${m} Top Rated shelf`);
    }
    if (net.media === 'both') {
      assert.ok(media.includes('tv') && media.includes('movie'),
        `${net.slug} exposes BOTH series and movies`);
    }
  }
  const covered = new Set(nets.map((n) => n.slug));
  for (const e of STUDIO_CATALOG) {
    if (covered.has(e.slug)) continue;
    assert.ok(plan.some((r) => r.slug === e.slug), `${e.slug} keeps a feed shelf`);
  }
  assert.equal(new Set(keys).size, keys.length, 'feed row keys are unique');
});

test('network search: networks are findable by name, slug and alias', () => {
  for (const [q, want] of [['geo', 'geotv'], ['ary', 'ary'], ['green', 'greentv'],
    ['hbo max', 'hbomax'], ['hotstar', 'star'], ['netflix', 'netflix'], ['bbc', 'bbc']]) {
    const hits = searchNetworks(STUDIO_CATALOG, q);
    assert.ok(hits.length, `"${q}" returns a network`);
    assert.equal(hits[0].slug, want, `"${q}" ranks ${want} first`);
  }
  // Short queries must not match on unrelated words ("ary" vs "library").
  assert.ok(!searchNetworks(STUDIO_CATALOG, 'ary').some((e) => e.slug === 'peacock'),
    'tagline words cannot create false network matches');
  assert.equal(searchNetworks(STUDIO_CATALOG, '').length, 0, 'empty query returns nothing');
  assert.equal(searchNetworks(STUDIO_CATALOG, 'zzzznotanetwork').length, 0);
  const geo = STUDIO_CATALOG.find((e) => e.slug === 'geotv');
  assert.ok(networkMatchesQuery(geo, 'geo tv'));
  assert.ok(networkMatchesQuery(geo, 'geo entertainment'), 'alias matches');
  assert.ok(!networkMatchesQuery(geo, 'marvel'));
});

test('browser UI mirrors the MIZANFLIX feed plan + network search', () => {
  assert.ok(ui.includes('function buildHomeFeedPlan(entries)'));
  assert.ok(ui.includes('function feedMediaPlan(entry)'));
  assert.ok(ui.includes('function networkMatchesQuery(entry, query)'));
  assert.ok(ui.includes('function searchNetworks(entries, query, limit)'));
  assert.ok(ui.includes("{ id: 'pakistan', label: 'Pakistani Channels' }"), 'UI group mirror');
  assert.ok(ui.includes('mxNetworkStrip'), 'All Networks strip rendered');
  assert.ok(ui.includes('mxNetworkSearchResults'), 'network search results container');
  assert.ok(ui.includes('mxNetworkTitleResults'), 'title search across networks');
  assert.ok(ui.includes('searchTitlesAcrossNetworks'), 'live TMDB title search');
  assert.ok(ui.includes('renderNetworkStrip'), 'strip renderer');
  assert.ok(index.includes('id="mxNetworkStrip"'));
  assert.ok(index.includes('id="mxNetworkSearchResults"'));
  assert.ok(index.includes('id="mxNetworkTitleResults"'));
  assert.ok(gradeCss.includes('.mx-net-result{'), 'network chip styling');
  assert.ok(gradeCss.includes('.mx-feed-row-agg'), 'aggregate row styling');
});

// Regression guards for the silent-disappearing-shelf bugs found while
// verifying the MIZANFLIX network feed in a real DOM simulation.
test('feed rows never die silently: rail is recreated, meta has a fallback', () => {
  assert.ok(ui.includes('function ensureFeedRail(rowEl)'),
    'missing poster rail is recreated instead of dropping the shelf');
  assert.ok(ui.includes('function feedRowMeta(rowEl)'));
  assert.ok(ui.includes("return { key: key, kind: 'agg', scope: 'all', media: 'both'"),
    'aggregate rows rebuild their meta from the key when the plan is stale');
  assert.ok(ui.includes("rowEl.setAttribute('data-mxfeed-state', 'error')"),
    'an unresolvable row errors (retryable) rather than collapsing silently');
  assert.ok(!ui.includes("if (!meta || !target) { rowEl.setAttribute('data-mxfeed-state', 'empty'); return; }"),
    'the old silent-empty early return is gone');
});

test('feed loading: in-viewport rows enqueue immediately, bounded safety net retries', () => {
  assert.ok(ui.includes('function isNearViewport(rowEl)'),
    'viewport proximity is a shared helper');
  assert.ok(ui.includes('if (isNearViewport(rowEl)) enqueueFeedRow(rowEl);'),
    'already-visible rows are enqueued immediately, not only via IntersectionObserver');
  assert.ok(ui.includes('function armFeedSafetyNet()'),
    'bounded safety net replaces the single 4s timer');
  assert.ok(ui.includes('_feedSafetyPasses >= 6'), 'safety net is bounded');
  assert.ok(ui.includes('data-mxfeed-state="pending"'), 'safety net watches pending/queued rows');
});
