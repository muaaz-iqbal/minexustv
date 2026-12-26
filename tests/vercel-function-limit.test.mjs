import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import sitemapHandler from '../api/sitemap.js';

function mockResponse() {
  return {
    headers: {},
    statusCode: 0,
    body: '',
    setHeader(key, value) { this.headers[key] = value; },
    getHeader(key) { return this.headers[key]; },
    status(code) { this.statusCode = code; return this; },
    send(body) { this.body = body; return this; },
    json(body) { this.body = body; return this; },
    end() { return this; },
    redirect(code, location) { this.statusCode = code; this.location = location; return this; }
  };
}

test('Vercel API stays within the 12-serverless-function Hobby limit', () => {
  const apiFiles = fs.readdirSync('api').filter((file) => file.endsWith('.js'));
  assert.ok(apiFiles.length <= 12, `Expected at most 12 API functions, found ${apiFiles.length}: ${apiFiles.join(', ')}`);
  assert.equal(fs.existsSync('api/feed.js'), false, 'feed must share the sitemap function, not add another API file');

  const vercel = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
  for (const source of ['/api/feed', '/feed.xml', '/rss.xml']) {
    const route = vercel.rewrites.find((rewrite) => rewrite.source === source);
    assert.ok(route, `Missing Vercel rewrite for ${source}`);
    assert.equal(route.destination, '/api/sitemap?endpoint=feed');
  }
});

test('combined sitemap function preserves the RSS feed response and domain scoping', async (t) => {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({
      primaryDomain: 'https://minexustvs.web.app',
      backendOrigin: 'https://minexustv.vercel.app'
    })
  });
  t.after(() => { globalThis.fetch = previousFetch; });

  const res = mockResponse();
  await sitemapHandler({
    method: 'GET',
    query: { endpoint: 'feed', domain: 'https://minexustvs.web.app' },
    headers: { host: 'minexustv.vercel.app' },
    url: '/api/feed?domain=https%3A%2F%2Fminexustvs.web.app'
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['Content-Type'], 'application/rss+xml; charset=utf-8');
  assert.ok(res.body.includes('<rss version="2.0">'));
  assert.ok(res.body.includes('https://minexustvs.web.app/blog/best-pakistani-movies-2026'));
  assert.ok(!res.body.includes('<urlset'));
});
