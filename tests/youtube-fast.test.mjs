import { test } from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/youtube.js';

function fakeRes() {
  return {
    headers: {},
    statusCode: null,
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(o) { this.body = o; return this; },
    end() { return this; }
  };
}

function ytHtml(videos) {
  const inner = videos.map((v) => ({
    videoRenderer: {
      videoId: v.videoId,
      title: { simpleText: v.title },
      ownerText: { runs: [{ text: v.channel || 'Some Channel' }] },
      lengthText: { simpleText: v.durationText || '1:45:00' },
      shortViewCountText: { simpleText: v.views || '' }
    }
  }));
  const data = { contents: inner };
  return `<html><head></head><body><script>var ytInitialData = ${JSON.stringify(data)};</script></body></html>`;
}

test('youtube api full mode: parallel queries, views parsed, most-watched first, repeats cached', async () => {
  let fetchCalls = 0;
  const html = ytHtml([
    { videoId: 'a'.repeat(11), title: 'Speed Test Movie (2024) Full Movie', views: '12K views' },
    { videoId: 'b'.repeat(11), title: 'Speed Test Movie (2024) Full Movie', views: '3.4M views' }
  ]);
  globalThis.fetch = async () => { fetchCalls++; return { ok: true, text: async () => html }; };

  const req = { method: 'GET', query: { q: 'Speed Test Movie', tab: 'full', year: '2024', type: 'movie', limit: '12' } };
  const res1 = fakeRes();
  await handler(req, res1);
  assert.equal(res1.statusCode, 200);
  assert.ok(res1.body.success);
  assert.equal(res1.body.videos.length, 2);
  assert.equal(res1.body.videos[0].videoId, 'b'.repeat(11), 'most-watched upload ranks first');
  assert.equal(res1.body.videos[0].viewsCount, 3400000);
  assert.equal(res1.body.videos[1].viewsCount, 12000);
  assert.equal(res1.body.primary.videoId, 'b'.repeat(11));
  assert.ok(typeof res1.body.tookMs === 'number');
  assert.ok(fetchCalls >= 2, 'full mode searches two queries in parallel');

  const callsAfterFirst = fetchCalls;
  const res2 = fakeRes();
  await handler(req, res2);
  assert.equal(res2.statusCode, 200);
  assert.equal(res2.body.cached, true);
  assert.equal(fetchCalls, callsAfterFirst, 'repeat served from in-memory cache without re-scraping YouTube');
});

test('youtube api full mode: a failed YouTube fetch degrades to empty success, not 502', async () => {
  globalThis.fetch = async () => { throw new Error('network down'); };
  const req = { method: 'GET', query: { q: 'Offline Movie XYZ', tab: 'full', year: '2024', type: 'movie', limit: '12' } };
  const res = fakeRes();
  await handler(req, res);
  assert.equal(res.statusCode, 200);
  assert.ok(res.body.success);
  assert.deepEqual(res.body.videos, []);
});

test('youtube api episode mode preserves exact identity and rejects invalid coordinates', async () => {
  let fetchCalls = 0;
  const html = ytHtml([
    { videoId: 'a'.repeat(11), title: 'Mannat S01E195', channel: 'ARY Digital', views: '10K views' },
    { videoId: 'b'.repeat(11), title: 'Mannat S01E194', channel: 'ARY Digital', views: '20K views' }
  ]);
  globalThis.fetch = async () => { fetchCalls++; return { ok: true, text: async () => html }; };
  const res = fakeRes();
  await handler({ method: 'GET', query: {
    q: 'Mannat', kind: 'episode', type: 'episode', season: '1', episode: '195', tmdbId: '123', networkId: '815', limit: '12'
  } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.identity.season, 1);
  assert.equal(res.body.identity.episode, 195);
  assert.equal(res.body.identity.tmdbId, 123);
  assert.equal(res.body.identity.networkId, 815);
  assert.deepEqual(res.body.videos.map(v => v.videoId), ['a'.repeat(11)]);
  assert.ok(fetchCalls > 0);

  for (const query of [
    { q: 'Mannat', kind: 'episode', season: '-1', episode: '2' },
    { q: 'Mannat', kind: 'episode', season: '1.5', episode: '2' },
    { q: 'Mannat', kind: 'episode', season: '1e2', episode: '195' },
    { q: 'Mannat', kind: 'episode', season: '1', episode: '195', tmdbId: 'abc' },
    { q: 'Mannat', kind: 'episode', season: '1', episode: '195', networkId: '1.5' }
  ]) {
    const invalid = fakeRes();
    await handler({ method: 'GET', query }, invalid);
    assert.equal(invalid.statusCode, 400);
  }
});

test('youtube api: missing q is still a 400', async () => {
  const res = fakeRes();
  await handler({ method: 'GET', query: {} }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.success, false);
});
