import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';

const html = fs.readFileSync('index.html', 'utf8');

function sourceBetween(start, end) {
  const from = html.indexOf(start);
  const to = html.indexOf(end, from);
  assert.ok(from >= 0 && to > from, `source section not found: ${start}`);
  return html.slice(from, to);
}

const posterHelpers = sourceBetween('function mxIsBrokenMetahubPoster', '\n\nconst _cache');
const mapMetaSource = sourceBetween('function mapMeta(m, type)', '\n\n/* Helper: returns true only for a real IMDb');
const buildCardSource = sourceBetween('function buildCard(item, size', '\n\n/* Poster fallback:');

function posterHarness() {
  const dom = new JSDOM('<!doctype html><body></body>', {
    runScripts: 'outside-only',
    url: 'https://minexustv.vercel.app/'
  });
  const w = dom.window;
  w._fallbackPosterSvg = 'data:image/svg+xml,placeholder';
  w.mxNormalizeTitle = (value) => String(value || 'Untitled');
  w.mxCleanRatingVal = (value) => value || '';
  w.esc = (value) => String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  w.isRealImdbId = (value) => /^tt\d{5,12}$/i.test(String(value || ''));
  w.registerItem = () => 'audit-key';
  w.mxReleaseCountdown = () => null;
  w.mxIsReminded = () => false;
  w.S = { settings: { dataSaver: false }, watchlist: {} };
  w.eval(`${posterHelpers}\n${mapMetaSource}\n${buildCardSource}\nwindow.__posterTest = { mxSafePosterUrl, mapMeta, buildCard };`);
  return dom;
}

test('dead and sparse Cinemeta posters never become external image requests', (t) => {
  const dom = posterHarness();
  t.after(() => dom.window.close());
  const w = dom.window;
  const sparse = w.__posterTest.mapMeta({ id: 'tt10850020', type: 'movie' }, 'movie');
  assert.equal(sparse.poster, '');
  assert.equal(sparse.backdrop, '');
  assert.equal(w.__posterTest.mxSafePosterUrl('https://live.metahub.space'), '');
  assert.equal(w.__posterTest.mxSafePosterUrl('https://live.metahub.space/poster/medium/tt10850020/img'), '');
  assert.equal(w.__posterTest.mxSafePosterUrl('https://live.metahub.space./poster/medium/tt10850020/img'), '');

  const deadCard = w.__posterTest.buildCard({
    id: 'tt10850020', title: 'Mere Paas Tum Ho', type: 'movie',
    poster: 'https://live.metahub.space/poster/medium/tt10850020/img', backdrop: ''
  }, 'big');
  assert.ok(!deadCard.includes('live.metahub.space'), 'dead host is not emitted into card markup');
  assert.ok(deadCard.includes('data:image/svg+xml'), 'local placeholder is used');

  const sparseCard = w.__posterTest.buildCard(sparse, 'big');
  assert.ok(sparseCard.includes('data:image/svg+xml'), 'sparse metadata uses the same safe fallback');
});

test('valid provider posters remain intact', (t) => {
  const dom = posterHarness();
  t.after(() => dom.window.close());
  const w = dom.window;
  const poster = 'https://images.metahub.space/poster/small/tt1375666/img';
  const mapped = w.__posterTest.mapMeta({ id: 'tt1375666', name: 'Inception', poster }, 'movie');
  assert.equal(mapped.poster, poster);
  const card = w.__posterTest.buildCard({ id: 'tt1375666', title: 'Inception', type: 'movie', poster }, 'big');
  assert.ok(card.includes(poster), 'valid catalog artwork is preserved');
});

test('valid non-Metahub artwork never invents a generated provider fallback', (t) => {
  const dom = posterHarness();
  t.after(() => dom.window.close());
  const w = dom.window;
  const poster = 'https://image.tmdb.org/t/p/w500/poster.jpg';
  const backdrop = 'https://image.tmdb.org/t/p/w1280/back.jpg';
  const card = w.__posterTest.buildCard({ id: 'tt1375666', title: 'Inception', type: 'movie', poster, backdrop }, 'big');
  assert.ok(card.includes(poster), 'the valid TMDB poster remains the primary image');
  assert.ok(!card.includes('images.metahub.space'), 'no speculative Metahub URL is emitted');
  assert.ok(card.includes(backdrop), 'the supplied backdrop remains a safe alternate');

  const sparse = w.__posterTest.buildCard({ id: 'tt1375666', title: 'Sparse', type: 'movie' }, 'big');
  assert.ok(!sparse.includes('images.metahub.space'), 'an IMDb id alone does not generate a CDN URL');
  assert.ok(sparse.includes('data:image/svg+xml'), 'sparse artwork uses local artwork');
});

test('responsive card posters override intrinsic HTML height', () => {
  const rule = html.match(/\.card-poster\{[^}]+\}/g)?.join('\n') || '';
  assert.match(rule, /height:auto/);
  assert.match(rule, /aspect-ratio:2\/3/);
  assert.match(rule, /width:100%/);
});
