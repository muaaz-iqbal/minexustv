import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STUDIO_CATALOG,
  buildDiscoverParams,
  normalizeCustomStudio,
  normalizeTmdbPage,
  normalizeTmdbPageMeta,
  supportsMedia
} from '../lib/studios.js';

test('ARY Digital uses network 815 for TV and linked company 83223 only for movies', () => {
  const ary = STUDIO_CATALOG.find(entry => entry.slug === 'ary');
  assert.ok(ary);
  assert.equal(ary.tmdbId, 815);
  assert.equal(ary.companyId, 83223);
  const tv = buildDiscoverParams(ary, 'tv', 2);
  assert.equal(String(tv.with_networks), '815');
  assert.equal(tv.with_companies, undefined);
  const movie = buildDiscoverParams(ary, 'movie', 2);
  assert.equal(String(movie.with_companies), '83223');
  assert.equal(movie.with_networks, undefined);
  assert.equal(movie.page, 2);
});

test('TV-only networks do not invent a movie catalog without a company ID', () => {
  const entry = normalizeCustomStudio('regional-tv', {
    name: 'Regional TV', tmdbId: 1204, kind: 'network', media: 'both'
  });
  assert.equal(entry.media, 'tv');
  assert.equal(supportsMedia(entry, 'movie'), false);
  assert.equal(buildDiscoverParams(entry, 'movie', 1), null);
  const linked = normalizeCustomStudio('regional-both', {
    name: 'Regional TV', tmdbId: 815, companyId: 83223, kind: 'network', media: 'both'
  });
  assert.equal(supportsMedia(linked, 'movie'), true);
  assert.equal(String(buildDiscoverParams(linked, 'movie', 1).with_companies), '83223');
});

test('TMDB page metadata preserves totals and enforces the API page boundary', () => {
  assert.deepEqual(normalizeTmdbPageMeta({ total_results: 45, total_pages: 3 }, 2), {
    page: 2, totalResults: 45, totalPages: 3, hasMore: true
  });
  assert.equal(normalizeTmdbPageMeta({ total_results: 45, total_pages: 999 }, 1).totalPages, 500);
  assert.equal(normalizeTmdbPage(0), 1);
  assert.equal(normalizeTmdbPage(501), 500);
  assert.equal(normalizeTmdbPage('not-a-page'), 1);
});

test('regional catalog parameters retain zero-vote and explicit adult settings', () => {
  const pakistani = STUDIO_CATALOG.find(entry => entry.slug === 'pakistani');
  const params = buildDiscoverParams(pakistani, 'movie', 4, { page: 99 });
  assert.equal(params.page, 4, 'catalog params cannot overwrite the requested page');
  assert.equal(params['vote_count.gte'], 0);
  assert.equal(params.include_adult, 'true');
  assert.match(params.with_original_language, /pa/);
});
