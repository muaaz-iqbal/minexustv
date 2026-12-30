import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import seoHandler from '../api/seo-verify.js';
import { referralHandler } from '../lib/referral-api.js';

function response() {
  return {
    headers: {},
    statusCode: 0,
    body: null,
    setHeader(key, value) { this.headers[key.toLowerCase()] = value; },
    getHeader(key) { return this.headers[key.toLowerCase()]; },
    removeHeader(key) { delete this.headers[key.toLowerCase()]; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
    end() { return this; }
  };
}

test('referral remains inside the existing Vercel function through an explicit rewrite', () => {
  const vercel = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
  const route = vercel.rewrites.find((entry) => entry.source === '/api/referral');
  assert.ok(route);
  assert.equal(route.destination, '/api/seo-verify?mode=referral');
  assert.equal(fs.existsSync('api/referral.js'), false);
});

test('combined SEO function dispatches referral requests without public CORS', async () => {
  const res = response();
  await seoHandler({
    method: 'POST', query: { mode: 'referral' }, headers: { origin: 'https://untrusted.example' }, body: {}
  }, res);
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.error, 'unauthorized');
  assert.equal(res.headers['access-control-allow-origin'], undefined);
});

test('referral adapter rejects methods and missing bearer tokens before Admin initialization', async () => {
  const get = response();
  await referralHandler({ method: 'GET', headers: {}, query: {} }, get);
  assert.equal(get.statusCode, 405);
  assert.equal(get.headers.allow, 'POST, OPTIONS');

  const post = response();
  await referralHandler({ method: 'POST', headers: {}, query: {}, body: { refCode: 'abcdefgh' } }, post);
  assert.equal(post.statusCode, 401);
  assert.equal(post.body.error, 'unauthorized');
});
