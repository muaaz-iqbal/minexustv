import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  DEFAULT_PREVIEW_IMAGE,
  renderPreviewPage,
  safePreviewImage
} from '../lib/preview-page.js';
import { fetchTitleMetadata, parseTitleIdentifier } from '../lib/metadata.js';
import watchHandler from '../api/watch.js';
import actorHandler from '../api/actor.js';
import shareHandler from '../api/share.js';

function mockResponse() {
  return {
    headers: {},
    statusCode: 0,
    setHeader(key, value) { this.headers[key] = value; },
    getHeader(key) { return this.headers[key]; },
    status(code) { this.statusCode = code; return this; },
    send(body) { this.body = body; },
    redirect(code, location) { this.statusCode = code; this.location = location; },
    end() {}
  };
}

function mockFetch({ cinemeta = null, person = null } = {}) {
  const previous = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const value = String(url);
    if (value.includes('/app_config/seo.json')) {
      return { ok: true, json: async () => ({ primaryDomain: 'https://minexustvs.web.app', backendOrigin: 'https://minexustv.vercel.app' }) };
    }
    if (value.includes('/app_config/tmdb_api_key.json')) return { ok: true, json: async () => null };
    if (value.includes('v3-cinemeta.strem.io')) {
      return { ok: Boolean(cinemeta), json: async () => cinemeta ? { meta: cinemeta } : {} };
    }
    if (value.includes('api.themoviedb.org/3/person/') && person) {
      return { ok: true, json: async () => person };
    }
    return { ok: false, json: async () => ({}) };
  };
  return () => { globalThis.fetch = previous; };
}

function metaContent(html, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return html.match(new RegExp(`<meta[^>]+${escaped}[^>]+content="([^"]*)"`))?.[1] || '';
}

test('social preview HTML contains item-specific OG and Twitter metadata and escapes text', () => {
  const html = renderPreviewPage({
    title: 'A <Movie> & Friends',
    description: 'Its own synopsis',
    image: 'https://img.test/backdrop.jpg',
    secondaryImage: 'https://img.test/poster.jpg',
    url: 'https://minexustv.vercel.app/watch/tt1234567?type=movie',
    target: '/?watch=tt1234567&type=movie',
    autoRedirect: false
  });
  assert.ok(html.includes('<meta property="og:title" content="A &lt;Movie&gt; &amp; Friends">'));
  assert.ok(html.includes('<meta property="og:image" content="https://img.test/backdrop.jpg">'));
  assert.ok(html.includes('<meta name="twitter:image" content="https://img.test/poster.jpg">'));
  assert.ok(html.includes('href="/?watch=tt1234567&amp;type=movie"'));
  assert.ok(!html.includes('window.location.replace'));
  assert.equal(safePreviewImage('javascript:alert(1)'), DEFAULT_PREVIEW_IMAGE);
});

test('title identifiers retain TMDB episode coordinates', () => {
  assert.deepEqual(parseTitleIdentifier('tmdb-tv-123-S01E195'), {
    imdbId: '', tmdbId: '123', tmdbKind: 'series', season: 1, episode: 195
  });
  assert.equal(parseTitleIdentifier('tt1234567-a-slug').imdbId, 'tt1234567');
  assert.equal(parseTitleIdentifier('tmdb-movie-42').tmdbId, '42');
  assert.equal(parseTitleIdentifier('tmdb-tv-123-S02E1234').episode, 1234);
});

test('dead Metahub hosts and sparse provider metadata never generate preview artwork', async (t) => {
  assert.equal(safePreviewImage('https://live.metahub.space/poster/medium/tt1234567/img', ''), '');
  assert.equal(safePreviewImage('https://live.metahub.space./poster/medium/tt1234567/img', ''), '');
  const valid = 'https://images.metahub.space/poster/small/tt1375666/img';
  assert.equal(safePreviewImage(valid, ''), valid);
  assert.equal(safePreviewImage('https://image.tmdb.org/t/p/w500/poster.jpg', ''), 'https://image.tmdb.org/t/p/w500/poster.jpg');

  const restore = mockFetch({ cinemeta: { name: 'Sparse Movie', year: 2026 } });
  t.after(restore);
  const meta = await fetchTitleMetadata('tt1234567', 'movie');
  assert.equal(meta.poster, '', 'missing provider artwork stays empty');
  assert.equal(meta.backdrop, '', 'missing provider backdrop stays empty');
  assert.equal(meta.image, '', 'no Metahub URL is synthesized from the IMDb id');
});

test('episode metadata lookup honors exact query-string coordinates', async (t) => {
  const previousFetch = globalThis.fetch;
  const previousKey = process.env.TMDB_API_KEY;
  process.env.TMDB_API_KEY = 'test-key';
  globalThis.fetch = async (url) => {
    const value = String(url);
    if (value.includes('/tv/123/season/2/episode/7')) {
      return { ok: true, json: async () => ({ name: 'Episode Seven', overview: 'Exact episode', still_path: '/still.jpg', air_date: '2026-12-25' }) };
    }
    if (value.includes('/tv/123?')) {
      return { ok: true, json: async () => ({ id: 123, name: 'Test Show', overview: 'Show synopsis', first_air_date: '2026-01-01', poster_path: '/poster.jpg', backdrop_path: '/back.jpg', external_ids: { imdb_id: 'tt1234567' } }) };
    }
    return { ok: false, json: async () => ({}) };
  };
  t.after(() => {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.TMDB_API_KEY;
    else process.env.TMDB_API_KEY = previousKey;
  });
  const meta = await fetchTitleMetadata('tmdb-tv-123', 'episode', { season: 2, episode: 7 });
  assert.equal(meta.title, 'Episode Seven');
  assert.equal(meta.image, 'https://image.tmdb.org/t/p/w780/still.jpg');
  assert.equal(meta.season, 2);
  assert.equal(meta.episode, 7);
});

test('watch preview serves the movie title/artwork to Telegram without running SPA JS', async (t) => {
  const restore = mockFetch({ cinemeta: {
    name: 'Test Movie', year: 2026, description: 'A test synopsis', imdbRating: '8.1',
    genres: ['Drama'], poster: 'https://img.test/poster.jpg', background: 'https://img.test/back.jpg'
  } });
  t.after(restore);
  const res = mockResponse();
  await watchHandler({
    method: 'GET',
    query: { id: 'tt1234567', type: 'movie', ref: 'abc123' },
    headers: { host: 'minexustv.vercel.app', 'user-agent': 'TelegramBot' }
  }, res);
  assert.equal(res.statusCode, 200);
  assert.ok(res.body.includes('Test Movie (2026) — Mizanflix Cinema'));
  assert.ok(res.body.includes('content="https://img.test/back.jpg"'));
  assert.ok(res.body.includes('content="https://img.test/poster.jpg"'));
  assert.ok(res.body.includes('watch=tt1234567'));
  assert.ok(res.body.includes('ref=abc123'));
  assert.ok(res.body.includes('https://minexustv.vercel.app/watch/tt1234567'));
  assert.ok(!res.body.includes('window.location.replace'), 'crawler receives stable metadata HTML');
});

test('episode preview redirects preserve exact coordinates and referrals for browsers', async (t) => {
  const restore = mockFetch({ cinemeta: {
    name: 'Exact Episode Show', year: 2026, description: 'Episode synopsis',
    poster: 'https://img.test/poster.jpg', background: 'https://img.test/back.jpg'
  } });
  t.after(restore);
  const query = { id: 'tt1234567', type: 'series', season: '2', episode: '1234', ref: 'abc123' };
  const crawlerRes = mockResponse();
  await watchHandler({ method: 'GET', query, headers: { host: 'minexustv.vercel.app', 'user-agent': 'TelegramBot' } }, crawlerRes);
  assert.ok(crawlerRes.body.includes('S02:E1234'));
  assert.ok(crawlerRes.body.includes('season=2'));
  assert.ok(crawlerRes.body.includes('episode=1234'));
  assert.ok(crawlerRes.body.includes('ref=abc123'));
  assert.ok(!crawlerRes.body.includes('window.location.replace'));

  const browserRes = mockResponse();
  await watchHandler({ method: 'GET', query, headers: { host: 'minexustv.vercel.app', 'user-agent': 'Mozilla/5.0' } }, browserRes);
  assert.ok(browserRes.body.includes('window.location.replace'));
  assert.ok(browserRes.body.includes('season=2'));
  assert.ok(browserRes.body.includes('episode=1234'));
  assert.ok(browserRes.body.includes('ref=abc123'));
});

test('TMDB-native watch links retain their own fallback title and image', async (t) => {
  const restore = mockFetch();
  t.after(restore);
  const res = mockResponse();
  await watchHandler({
    method: 'GET',
    query: {
      id: 'tmdb-movie-42', type: 'movie', title: 'Own Movie',
      description: 'Own synopsis', image: 'https://img.test/own.jpg'
    },
    headers: { host: 'minexustv.vercel.app', 'user-agent': 'WhatsApp/2' }
  }, res);
  assert.equal(res.statusCode, 200);
  assert.ok(res.body.includes('Own Movie'));
  assert.ok(res.body.includes('https://img.test/own.jpg'));
  assert.ok(res.body.includes('tmdb-movie-42'));
});

test('actor and generic shares use their own metadata and safe destinations', async (t) => {
  const restore = mockFetch();
  t.after(restore);
  const actorRes = mockResponse();
  await actorHandler({
    method: 'GET', query: { id: '123', name: 'Test Actor', image: 'https://img.test/actor.jpg' },
    headers: { host: 'minexustv.vercel.app', 'user-agent': 'TelegramBot' }
  }, actorRes);
  assert.ok(actorRes.body.includes('Test Actor'));
  assert.ok(actorRes.body.includes('https://img.test/actor.jpg'));
  assert.ok(actorRes.body.includes('/?actor=123'));

  const shareRes = mockResponse();
  await shareHandler({
    method: 'GET',
    query: {
      kind: 'video', id: 'abc123', title: 'My Video',
      image: 'https://i.ytimg.com/vi/abc123/hqdefault.jpg',
      target: 'https://www.youtube.com/watch?v=abc123'
    },
    headers: { host: 'minexustv.vercel.app', 'user-agent': 'TelegramBot' }
  }, shareRes);
  assert.ok(shareRes.body.includes('My Video'));
  assert.ok(shareRes.body.includes('https://i.ytimg.com/vi/abc123/hqdefault.jpg'));
  assert.ok(shareRes.body.includes('https://www.youtube.com/watch?v=abc123'));
  assert.ok(!shareRes.body.includes('window.location.replace'));
});

test('production share links use the metadata backend without changing their path or query', async (t) => {
  let JSDOM;
  try { ({ JSDOM } = await import('jsdom')); } catch { t.skip('jsdom not installed'); return; }
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://minexustvs.web.app/', runScripts: 'outside-only' });
  const { window } = dom;
  try {
    window.eval(fs.readFileSync('mx-domain.js', 'utf8'));
    assert.equal(window.MX_DOMAIN.previewShareOrigin(), 'https://minexustv.vercel.app');
    const html = fs.readFileSync('index.html', 'utf8');
    const start = html.indexOf('function mxPreviewShareOrigin()');
    const end = html.indexOf('function updateShareableUrl(item)', start);
    assert.ok(start >= 0 && end > start);
    window.eval(html.slice(start, end));
    const start2 = html.indexOf('async function shareVideo(video)');
    const end2 = html.indexOf('async function copyShareLink(item)', start2);
    assert.ok(start2 >= 0 && end2 > start2);
    window.eval(html.slice(start2, end2));
    const actor = new URL(window.buildActorShareUrl({ id: 123, name: 'Test Actor', photo: 'https://img.test/actor.jpg' }));
    assert.equal(actor.origin, 'https://minexustv.vercel.app');
    assert.equal(actor.pathname, '/actor/123');
    assert.equal(actor.searchParams.get('name'), 'Test Actor');
    const generic = new URL(window.buildGenericShareUrl('live', 'ARY News', {
      title: 'ARY News', image: 'https://img.test/ary.jpg', target: '/?live=ARY%20News'
    }));
    assert.equal(generic.pathname, '/share/live/ARY%20News');
    assert.equal(generic.searchParams.get('title'), 'ARY News');
    assert.equal(generic.searchParams.get('target'), '/?live=ARY%20News');
  } finally { window.close(); }
});

test('Telegram link and all share route registrations are present', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  const contact = fs.readFileSync('contact.html', 'utf8');
  assert.ok(html.includes('https://t.me/mizanflixcinema'));
  assert.ok(html.includes('<a href="https://t.me/mizanflixcinema"'), 'home footer exposes a crawlable Telegram link');
  assert.ok(contact.includes('https://t.me/mizanflixcinema'));
  assert.ok(html.includes('function buildActorShareUrl'));
  assert.ok(html.includes("buildGenericShareUrl('live'"));
  assert.ok(html.includes("buildGenericShareUrl('music'"));
  assert.ok(html.includes("buildGenericShareUrl('video'"));
  assert.ok(html.includes("buildGenericShareUrl('ayat'"));
  assert.ok(fs.readFileSync('js/cinema-upgrade.js', 'utf8').includes("buildGenericShareUrl('watchlist'"));
  const vercel = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
  assert.ok(vercel.rewrites.some((route) => route.source === '/watch/:id' && route.destination === '/api/watch?id=:id'));
  assert.ok(vercel.rewrites.some((route) => route.source === '/actor/:id(\\d+)' && route.destination === '/api/actor?id=:id'));
  assert.ok(vercel.rewrites.some((route) => route.source === '/share/:kind/:id' && route.destination === '/api/share?kind=:kind&id=:id'));
});
