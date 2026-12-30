import { test } from 'node:test';
import assert from 'node:assert/strict';

import { callGemini, getAiConfig, aiSearch, aiExplain } from '../lib/ai.js';
import { getBearerToken, isAdminRequest } from '../lib/admin-auth.js';
import handler from '../api/seo-verify.js';

await import('../js/catalog-match.js');
const catalog = globalThis.MXCatalogMatch;

function jsonResponse(value, ok = true, status = 200) {
  return { ok, status, json: async () => value, text: async () => JSON.stringify(value) };
}

function geminiText(text) {
  return jsonResponse({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] });
}

function useFetch(t, implementation) {
  const previous = globalThis.fetch;
  globalThis.fetch = implementation;
  t.after(() => { globalThis.fetch = previous; });
}

function firebaseToken(uid) {
  const payload = Buffer.from(JSON.stringify({ user_id: uid })).toString('base64url');
  return `header.${payload}.signature`;
}

function mockResponse() {
  return {
    statusCode: 200,
    headerMap: {},
    body: null,
    setHeader(key, value) { this.headerMap[key] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
    send(value) { this.body = value; return this; },
    end() { return this; }
  };
}

function aiRequest(action, body = {}, token = '') {
  return {
    method: 'POST',
    query: { mode: 'ai', action },
    body,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    socket: { remoteAddress: `198.51.100.${Math.floor(Math.random() * 200) + 1}` }
  };
}

test('catalog matcher requires exact title, type, year, and identity', () => {
  const exact = { id: 'tt0000001', title: 'Dune: Part Two', type: 'movie', year: '2024' };
  assert.equal(catalog.chooseMatch([exact], { title: 'dune part two', type: 'movie', year: 2024 }), exact);
  assert.equal(catalog.chooseMatch([{ ...exact, title: 'Dune Part Two' }], { title: 'Dune', type: 'movie' }), null);
  assert.equal(catalog.chooseMatch([{ ...exact, type: 'series' }], { title: 'Dune: Part Two', type: 'movie' }), null);
  assert.equal(catalog.chooseMatch([{ ...exact, year: '2023' }], { title: 'Dune: Part Two', type: 'movie', year: 2024 }), null);
  assert.equal(catalog.chooseMatch([{ ...exact, id: '' }], { title: 'Dune: Part Two', type: 'movie' }), null);
});

test('catalog resolver disables recursive AI and never chooses the first fuzzy result', async () => {
  const exact = { id: 'tt0000002', title: 'Dune', type: 'movie', year: '2021' };
  let receivedOptions;
  const result = await catalog.resolveSearch(async (query, options) => {
    assert.equal(query, 'Dune');
    receivedOptions = options;
    return {
      movies: [{ id: 'wrong', title: 'Dune: Part Two', type: 'movie', year: '2024' }, exact],
      series: [{ id: 'wrong-series', title: 'Dune', type: 'series', year: '2021' }]
    };
  }, { title: 'Dune', year: 2021, type: 'movie' });
  assert.deepEqual(receivedOptions, { ai: false });
  assert.equal(result, exact);
});

test('catalog dedupe coalesces TMDB and Cinemeta aliases of one title', () => {
  const items = catalog.unique([
    { id: 'tmdb-1', title: 'Dune', type: 'movie', year: '2021' },
    { id: 'tt0000001', title: 'Dune', type: 'movie', year: '2021' }
  ]);
  assert.equal(items.length, 1);
});

test('Gemini request preserves zero temperature and uses current structured output', async (t) => {
  let request;
  useFetch(t, async (url, options) => {
    request = { url, options };
    return geminiText('{"answer":"ok"}');
  });
  const schema = { type: 'object', properties: { answer: { type: 'string' } } };
  const text = await callGemini({
    key: 'dummy-test-key', model: 'gemini-3.5-flash-lite', system: 'test', prompt: 'test',
    json: true, schema, temperature: 0, maxTokens: 128
  });
  assert.equal(text, '{"answer":"ok"}');
  const body = JSON.parse(request.options.body);
  assert.equal(body.generationConfig.temperature, 0);
  assert.equal(body.generationConfig.maxOutputTokens, 256);
  assert.equal(body.generationConfig.thinkingConfig.thinkingLevel, 'LOW');
  assert.equal(body.generationConfig.responseFormat.text.mimeType, 'APPLICATION_JSON');
  assert.deepEqual(body.generationConfig.responseFormat.text.schema, schema);
  assert.equal(request.options.headers['x-goog-api-key'], 'dummy-test-key');
  assert.ok(!request.url.includes('dummy-test-key'));
});

test('Gemini 3.6+ omits ignored temperature but retains thinking configuration', async (t) => {
  let body;
  useFetch(t, async (_url, options) => {
    body = JSON.parse(options.body);
    return geminiText('ok');
  });
  await callGemini({ key: 'dummy', model: 'gemini-3.8-flash', prompt: 'test', temperature: 0 });
  assert.ok(!Object.hasOwn(body.generationConfig, 'temperature'));
  assert.equal(body.generationConfig.thinkingConfig.thinkingLevel, 'LOW');
});

test('older Gemini models do not receive thinkingLevel', async (t) => {
  let body;
  useFetch(t, async (_url, options) => {
    body = JSON.parse(options.body);
    return geminiText('ok');
  });
  await callGemini({ key: 'dummy', model: 'gemini-2.5-flash', prompt: 'test', temperature: 0 });
  assert.equal(body.generationConfig.temperature, 0);
  assert.ok(!Object.hasOwn(body.generationConfig, 'thinkingConfig'));
});

test('admin authorization reads only the caller admin flag', async (t) => {
  const token = firebaseToken('admin_123');
  const urls = [];
  useFetch(t, async (url) => {
    urls.push(url);
    return jsonResponse(true);
  });
  assert.equal(await isAdminRequest({ headers: { Authorization: `Bearer ${token}` } }), true);
  assert.equal(urls.length, 1);
  assert.match(urls[0], /\/admins\/admin_123\.json\?auth=/);
  assert.ok(!urls[0].includes('/admins.json'));
  assert.ok(!urls[0].includes('shallow=true'));
  assert.equal(getBearerToken({ headers: { authorization: `Bearer ${token}` } }), token);
});

test('a valid but non-admin Firebase token cannot use admin endpoints', async (t) => {
  const token = firebaseToken('visitor_123');
  useFetch(t, async (url) => {
    assert.match(url, /\/admins\/visitor_123\.json\?auth=/);
    return jsonResponse(null);
  });
  assert.equal(await isAdminRequest({ headers: { authorization: `Bearer ${token}` } }), false);
  const res = mockResponse();
  await handler(aiRequest('diagnose', {}, token), res);
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.error, 'admin_required');
});

test('admin authorization rejects missing or malformed tokens without a database read', async (t) => {
  let called = false;
  useFetch(t, async () => { called = true; return jsonResponse(true); });
  assert.equal(await isAdminRequest({ headers: {} }), false);
  assert.equal(await isAdminRequest({ headers: { authorization: 'Bearer not-a-jwt' } }), false);
  assert.equal(called, false);
});

test('public AI settings are enforced before key resolution or generation', async (t) => {
  let config = { enabled: false, allowExplain: false };
  useFetch(t, async () => jsonResponse(config));
  await getAiConfig(true);
  assert.equal((await aiSearch({ query: 'Dune' })).error, 'ai_disabled');
  assert.equal((await aiExplain({ title: 'Dune' })).error, 'ai_disabled');
  config = { enabled: true, allowExplain: false };
  await getAiConfig(true);
  assert.equal((await aiExplain({ title: 'Dune' })).error, 'explain_disabled');
});

test('AI test endpoint rejects anonymous callers before any upstream request', async (t) => {
  useFetch(t, async () => { throw new Error('upstream must not be called'); });
  const res = mockResponse();
  await handler(aiRequest('test'), res);
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.error, 'admin_required');
});

test('admin test endpoint verifies Bearer auth and sends the supplied generation settings', async (t) => {
  const token = firebaseToken('admin_123');
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'dummy-endpoint-key';
  t.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  });
  let generation;
  useFetch(t, async (url, options) => {
    if (url.includes('/app_config/ai.json')) {
      return jsonResponse({ enabled: true, model: 'gemini-3.5-flash-lite', temperature: 0, maxTokens: 700 });
    }
    if (url.includes('/admins/admin_123.json')) return jsonResponse(true);
    if (url.includes('generativelanguage.googleapis.com')) {
      generation = JSON.parse(options.body);
      return geminiText('Mizanflix AI connection OK.');
    }
    throw new Error(`Unexpected test URL: ${url}`);
  });
  const res = mockResponse();
  await handler(aiRequest('test', { model: 'gemini-3.5-flash-lite', temperature: 0, maxTokens: 256, persona: 'Test persona' }, token), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.keySource, 'env');
  assert.equal(generation.generationConfig.temperature, 0);
  assert.equal(generation.generationConfig.maxOutputTokens, 256);
});
