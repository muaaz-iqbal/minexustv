// Studios & Industries hub: catalog integrity, TMDB discover params,
// A–Z/Z–A collation, multi-axis sorting, Marvel dual-timeline ordering,
// dedupe with merge, org custom-company merging, and index/admin wiring.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  STUDIO_CATALOG, STUDIO_GROUPS, MARVEL_TIMELINE, MARVEL_TIMELINE_INDEX,
  marvelSagaForPhase, buildDiscoverParams, supportsMedia,
  normalizeTitleForSort, compareTitles, sortCatalog, dedupeById, itemKey,
  normalizeCustomStudio, mergeCustomStudios, getStudioBySlug
} from '../lib/studios.js';

const index = fs.readFileSync('index.html', 'utf8');
const ui = fs.readFileSync('js/studios-ui.js', 'utf8');
const admin = fs.readFileSync('admin.html', 'utf8');
const gradeCss = fs.readFileSync('css/cinema-grade.css', 'utf8');

const mk = (tmdbId, title, extra = {}) => ({
  tmdbId, title, id: `tmdb-${tmdbId}`, tmdbType: 'movie', type: 'movie',
  year: '', releaseDate: '', rating: '', poster: '', _pop: 0, _votes: 0, ...extra
});

test('catalog: spec-mandated entries exist with unique slugs + valid ids', () => {
  const slugs = STUDIO_CATALOG.map(e => e.slug);
  assert.equal(new Set(slugs).size, slugs.length, 'slugs unique');
  for (const want of ['marvel', 'disney', 'pixar', 'fox', 'hulu', 'netflix', 'warner',
    'universal', 'paramount', 'sony', 'a24', 'indian', 'pakistani', 'turkish', 'anime']) {
    assert.ok(slugs.includes(want), `missing ${want}`);
  }
  const groupIds = new Set(STUDIO_GROUPS.map(g => g.id));
  for (const e of STUDIO_CATALOG) {
    assert.ok(groupIds.has(e.group), `${e.slug} group ${e.group}`);
    assert.ok(['movie', 'tv', 'both'].includes(e.media), `${e.slug} media`);
    if (e.kind === 'company' || e.kind === 'network') {
      assert.ok(Number.isInteger(e.tmdbId) && e.tmdbId > 0, `${e.slug} tmdbId`);
    }
    if (e.kind === 'industry') assert.ok(e.params && e.params.with_original_language, `${e.slug} params`);
  }
  assert.equal(getStudioBySlug(STUDIO_CATALOG, 'MARVEL').name, 'Marvel Studios');
  assert.equal(getStudioBySlug(STUDIO_CATALOG, 'nope'), null);
});

test('discover params: company / network / industry shapes', () => {
  const marvel = getStudioBySlug(STUDIO_CATALOG, 'marvel');
  assert.deepEqual(
    { c: buildDiscoverParams(marvel, 'movie', 3).with_companies, p: buildDiscoverParams(marvel, 'movie', 3).page },
    { c: 420, p: 3 });
  const netflix = getStudioBySlug(STUDIO_CATALOG, 'netflix');
  assert.equal(buildDiscoverParams(netflix, 'tv', 1).with_networks, 213);
  assert.equal(buildDiscoverParams(netflix, 'movie', 1).with_companies, 71362);
  const hbo = getStudioBySlug(STUDIO_CATALOG, 'hbo');
  assert.equal(buildDiscoverParams(hbo, 'tv', 2).with_networks, 49);
  assert.equal(buildDiscoverParams(hbo, 'movie', 1), null, 'network w/o company mapping has no movie discover');
  const indian = buildDiscoverParams(getStudioBySlug(STUDIO_CATALOG, 'indian'), 'movie', 1);
  assert.match(indian.with_original_language, /hi/);
  assert.match(indian.with_original_language, /te/);
  const anime = buildDiscoverParams(getStudioBySlug(STUDIO_CATALOG, 'anime'), 'tv', 1);
  assert.equal(anime.with_original_language, 'ja');
  assert.equal(anime.with_genres, '16');
  assert.equal(supportsMedia(marvel, 'movie'), true);
  assert.equal(supportsMedia(marvel, 'tv'), false);
  assert.equal(supportsMedia(netflix, 'tv'), true);
});

test('collation: ignore leading The/A/An toggle + deterministic ties', () => {
  assert.equal(normalizeTitleForSort('The Dark Knight', true), 'dark knight');
  assert.equal(normalizeTitleForSort('The Dark Knight', false), 'the dark knight');
  assert.equal(normalizeTitleForSort('A Star Is Born', true), 'star is born');
  assert.equal(normalizeTitleForSort('  An   American Tale ', true), 'american tale');
  const items = [mk(3, 'Zootopia'), mk(1, 'The Dark Knight'), mk(2, 'Avatar'), mk(4, 'A Star Is Born')];
  assert.deepEqual(sortCatalog(items, 'az', { ignoreArticles: true }).map(i => i.tmdbId), [2, 1, 4, 3]);
  assert.deepEqual(sortCatalog(items, 'za', { ignoreArticles: true }).map(i => i.tmdbId), [3, 4, 1, 2]);
  assert.deepEqual(sortCatalog(items, 'az', { ignoreArticles: false }).map(i => i.tmdbId), [4, 2, 1, 3]);
  // identical normalized titles break ties by tmdbId (deterministic)
  const ties = [mk(9, 'Dune'), mk(5, 'Dune')];
  assert.deepEqual(sortCatalog(ties, 'az').map(i => i.tmdbId), [5, 9]);
});

test('multi-axis sorts: year / rating / trending with missing values last', () => {
  const items = [
    mk(1, 'Bravo', { year: '2020', rating: '7.5', _votes: 100, _pop: 50 }),
    mk(2, 'Alpha', { year: '2024', rating: '', _votes: 0, _pop: 90 }),
    mk(3, 'Charlie', { year: '', rating: '8.0', _votes: 10, _pop: 10 }),
    mk(4, 'Delta', { year: '2020', rating: '7.5', _votes: 500, _pop: 70 })
  ];
  assert.deepEqual(sortCatalog(items, 'yearDesc').map(i => i.tmdbId), [2, 1, 4, 3]);
  assert.deepEqual(sortCatalog(items, 'yearAsc').map(i => i.tmdbId), [1, 4, 2, 3]);
  assert.deepEqual(sortCatalog(items, 'rating').map(i => i.tmdbId), [3, 4, 1, 2]);
  assert.deepEqual(sortCatalog(items, 'trending').map(i => i.tmdbId), [2, 4, 1, 3]);
  assert.deepEqual(sortCatalog(items, 'relAsc').map(i => i.tmdbId), [2, 1, 3, 4], 'releaseDate-less fall back to title A–Z order');
  const dated = [mk(1, 'X', { releaseDate: '2021-05-01' }), mk(2, 'Y', { releaseDate: '2019-01-01' }), mk(3, 'Z', {})];
  assert.deepEqual(sortCatalog(dated, 'relAsc').map(i => i.tmdbId), [2, 1, 3]);
  assert.deepEqual(sortCatalog(dated, 'relDesc').map(i => i.tmdbId), [1, 2, 3]);
});

test('sorting never mutates the loaded pool (re-sort keeps all items)', () => {
  const pool = [mk(3, 'Zulu'), mk(1, 'Alpha'), mk(2, 'Mike')];
  const before = pool.map(i => i.tmdbId);
  const sorted = sortCatalog(pool, 'az');
  assert.notEqual(sorted, pool);
  assert.deepEqual(pool.map(i => i.tmdbId), before, 'input order untouched');
  assert.equal(sorted.length, 3);
  assert.deepEqual(sortCatalog(pool, 'featured').map(i => i.tmdbId), before);
});

test('Marvel timeline: chronological anchors, phases, sagas, specials', () => {
  const ids = MARVEL_TIMELINE.map(e => e.tmdbId);
  assert.equal(new Set(ids).size, ids.length, 'timeline ids unique');
  assert.equal(ids[0], 44, 'Captain America: The First Avenger opens the timeline (1940s)');
  const pos = id => MARVEL_TIMELINE_INDEX.get(id).position;
  assert.ok(pos(1726) < pos(24428), 'Iron Man before The Avengers');
  assert.ok(pos(24428) < pos(299536), 'Avengers before Infinity War');
  assert.ok(pos(299536) < pos(299534), 'Infinity War before Endgame');
  assert.ok(pos(299534) < pos(420818), 'Endgame before Far From Home');
  assert.ok(pos(271110) < pos(497698) && pos(497698) < pos(284052), 'Black Widow sits chrono right after Civil War');
  assert.equal(MARVEL_TIMELINE_INDEX.get(24428).phase, 1);
  assert.equal(MARVEL_TIMELINE_INDEX.get(24428).saga, 'Infinity Saga');
  assert.equal(MARVEL_TIMELINE_INDEX.get(299534).saga, 'Infinity Saga');
  assert.equal(MARVEL_TIMELINE_INDEX.get(986056).phase, 6);
  assert.equal(MARVEL_TIMELINE_INDEX.get(986056).saga, 'Multiverse Saga');
  assert.equal(MARVEL_TIMELINE_INDEX.get(988300).special, true, 'Holiday Special flagged');
  assert.equal(marvelSagaForPhase(4), 'Multiverse Saga');
});

test('Marvel chrono sort: timeline order wins, unknowns append by date', () => {
  const shuffled = [mk(299534, 'Avengers: Endgame'), mk(44, 'Captain America: The First Avenger'),
    mk(1726, 'Iron Man'), mk(24428, 'The Avengers'), mk(999999, 'Future Film', { releaseDate: '2030-01-01' })];
  const sorted = sortCatalog(shuffled, 'chrono');
  assert.deepEqual(sorted.map(i => i.tmdbId), [44, 1726, 24428, 299534, 999999]);
});

test('dedupe: merges posters/ratings, keys by media+tmdbId', () => {
  const a = mk(10, 'Dune', { poster: '', rating: '' });
  const b = mk(10, 'Dune', { poster: 'p.jpg', rating: '8.0' });
  const c = mk(10, 'Dune (TV cut)', { tmdbType: 'tv', type: 'series', poster: 't.jpg' });
  const out = dedupeById([a, b, c, mk(11, 'Dune Part Two')]);
  assert.equal(out.length, 3);
  assert.equal(out[0].poster, 'p.jpg');
  assert.equal(out[0].rating, '8.0');
  assert.equal(out[0].title, 'Dune', 'first copy wins identity');
  assert.equal(itemKey({ id: 'tt1', title: 'X' }), 'tt1');
  assert.equal(dedupeById(null).length, 0);
});

test('custom studios: validation + merge override/append', () => {
  assert.equal(normalizeCustomStudio('Bad Slug', { name: 'X', kind: 'company', tmdbId: 5 }), null);
  assert.equal(normalizeCustomStudio('ok-name', { name: 'X', kind: 'banana', tmdbId: 5 }), null);
  assert.equal(normalizeCustomStudio('ok-name', { name: 'X', kind: 'company', tmdbId: 'abc' }), null);
  assert.equal(normalizeCustomStudio('ok-name', { name: '', kind: 'company', tmdbId: 5 }), null);
  const custom = normalizeCustomStudio('Hum-Films', { name: 'Hum Films', kind: 'company', tmdbId: 123, media: 'movie' });
  assert.equal(custom.slug, 'hum-films');
  assert.equal(custom.group, 'custom');
  const merged = mergeCustomStudios(STUDIO_CATALOG, {
    'hum-films': { name: 'Hum Films', kind: 'company', tmdbId: 123, media: 'movie' },
    marvel: { name: 'Marvel (Org Pick)', kind: 'company', tmdbId: 420, media: 'movie' },
    junk: { name: 'Junk', kind: 'nope', tmdbId: -1 }
  });
  assert.equal(getStudioBySlug(merged, 'hum-films').tmdbId, 123);
  assert.equal(getStudioBySlug(merged, 'marvel').name, 'Marvel (Org Pick)', 'org override replaces built-in');
  assert.equal(getStudioBySlug(merged, 'junk'), null);
  assert.equal(merged.length, STUDIO_CATALOG.length + 1);
});

test('browser UI mirrors the lib catalog (slug order cannot drift)', () => {
  const libSlugs = [...fs.readFileSync('lib/studios.js', 'utf8').matchAll(/slug: '([a-z0-9-]+)'/g)].map(m => m[1]);
  const uiSlugs = [...ui.matchAll(/"slug":"([a-z0-9-]+)"/g)].map(m => m[1]);
  assert.deepEqual(uiSlugs, libSlugs);
  assert.ok(ui.includes('"tmdbId":44'), 'timeline injected');
  assert.ok(ui.includes('"tmdbId":617126'), 'timeline tail injected');
});

test('index wiring: nav, pill, view, hook, route, script, home shelf', () => {
  assert.ok(index.includes('<button class="nav-tab" data-view="studios">'));
  assert.ok(index.includes('data-view="studios"><i class="fas fa-industry"></i> Studios</button>'));
  assert.ok(index.includes('id="viewStudios"'));
  assert.ok(index.includes("if (name === 'studios' && window.MXStudios) MXStudios.init();"));
  assert.ok(index.includes("'/studios': 'studios'"));
  assert.match(index, /<script src="\/js\/studios-ui\.js\?v=[0-9a-z]+"[^>]*><\/script>/, 'studios-ui is cache-busted');
  assert.ok(index.includes('id="mxHomeStudiosRow"'));
  assert.ok(index.includes('id="mxStudioGrid"'));
  assert.ok(index.includes('data-mxtimeline="chrono"'));
  assert.ok(index.includes('id="mxStudioIgnoreArticles"'));
});

test('routes + sitemap expose /studios on both hosts', () => {
  const vercel = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
  assert.ok(vercel.rewrites.some(r => r.source === '/studios' && r.destination === '/index.html'));
  const firebase = JSON.parse(fs.readFileSync('firebase.json', 'utf8')).hosting;
  assert.ok(firebase.rewrites.some(r => r.source === '/studios' && r.destination === '/index.html'));
  const sitemap = fs.readFileSync('api/sitemap.js', 'utf8');
  assert.ok(sitemap.includes("{ path: '/studios'"), 'STATIC_ROUTES has /studios');
});

test('admin: custom company manager wired to RTDB node', () => {
  for (const id of ['studioCustomForm', 'studioName', 'studioTmdbId', 'studioKind', 'studioMedia', 'studioCustomList']) {
    assert.ok(admin.includes(`id="${id}"`), `admin field ${id}`);
  }
  assert.ok(admin.includes("'app_config/studios_custom/'"), 'writes to studios_custom');
  assert.ok(admin.includes('_mxSlugifyStudio'));
});

test('CSS: safe-area bottom spacing keeps Install bar clear of last row', () => {
  assert.match(gradeCss, /#viewStudios,\s*#viewHome\s*\{[^}]*--mx-install-clearance/s);
  assert.ok(gradeCss.includes('--fixed-bottom-clearance'), 'fixed footer and mobile nav have shared clearance');
  assert.ok(gradeCss.includes('.mx-pos-badge{position:absolute;top:26px;left:6px'));
  assert.ok(gradeCss.includes('.mx-brand-card{'));
});

test('studios-ui is syntactically valid standalone script', () => {
  assert.doesNotThrow(() => new Function(ui));
});
