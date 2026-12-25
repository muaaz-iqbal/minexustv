import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const index = fs.readFileSync('index.html', 'utf8');
const cacheStart = index.indexOf('const _cache = new Map()');
const cacheEnd = index.indexOf('/* ---- DATA HYGIENE', cacheStart);
const cacheCode = index.slice(cacheStart, cacheEnd);
const admin = fs.readFileSync('admin.html', 'utf8');
const revisionStart = admin.indexOf('let _mxCatalogRevisionLast = 0;');
const revisionEnd = admin.indexOf('function _mxResetStudioForm', revisionStart);
const revisionCode = admin.slice(revisionStart, revisionEnd);

async function loadJsdom(t) {
  try { return (await import('jsdom')).JSDOM; } catch { t.skip('jsdom not installed — run: npm i -D jsdom'); return null; }
}

function bootCache(window, db) {
  window.db = db;
  window.eval(cacheCode);
}

test('cache invalidation retries an in-flight stale response in the new generation', async (t) => {
  const JSDOM = await loadJsdom(t); if (!JSDOM) return;
  const dom = new JSDOM('<body></body>', { url: 'https://cache.test/', runScripts: 'outside-only' });
  const { window } = dom;
  const pending = [];
  window.fetch = url => new Promise(resolve => { pending.push({ url, resolve }); });
  try {
    bootCache(window, { ref: () => ({ on() {} }) });
    const url = 'https://api.themoviedb.org/3/discover/tv?page=1';
    const resultPromise = window._fetch(url, 0, 600000);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(pending.length, 1);
    window.MXInvalidateCatalogCache();
    pending[0].resolve({ ok: true, json: async () => ({ value: 'old' }) });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(pending.length, 2, 'old generation starts a fresh request');
    pending[1].resolve({ ok: true, json: async () => ({ value: 'new' }) });
    assert.deepEqual(await resultPromise, { value: 'new' });
  } finally { window.close(); }
});

test('RTDB catalog revisions refresh visitors once and ignore duplicates', async (t) => {
  const JSDOM = await loadJsdom(t); if (!JSDOM) return;
  const dom = new JSDOM('<body></body>', { url: 'https://revision.test/', runScripts: 'outside-only' });
  const { window } = dom;
  let revisionListener;
  const db = { ref(path) { return { on(event, callback) { if (path === 'app_config/catalog_revision') revisionListener = callback; } }; } };
  let refreshes = 0;
  window.MXStudios = { refresh() { refreshes++; } };
  try {
    bootCache(window, db);
    assert.equal(typeof revisionListener, 'function');
    revisionListener({ val: () => ({ revision: 10, updatedAt: 10 }) });
    assert.equal(refreshes, 0, 'initial snapshot establishes the baseline');
    revisionListener({ val: () => ({ revision: 11, updatedAt: 11 }) });
    revisionListener({ val: () => ({ revision: 11, updatedAt: 11 }) });
    assert.equal(refreshes, 1);
    window.dispatchEvent(new window.StorageEvent('storage', { key: 'mx_catalog_revision', newValue: '12' }));
    assert.equal(refreshes, 2, 'same-origin tabs also receive local revision events');
  } finally { window.close(); }
});

test('Admin catalog revisions are monotonic even within one millisecond', async (t) => {
  const JSDOM = await loadJsdom(t); if (!JSDOM) return;
  const dom = new JSDOM('<body></body>', { url: 'https://admin-revision.test/', runScripts: 'outside-only' });
  const { window } = dom;
  const writes = [];
  window.db = { ref() { return { set: async value => { writes.push(value); } }; } };
  window.Date.now = () => 1000;
  try {
    window.eval(revisionCode);
    await window._mxCatalogRevision();
    await window._mxCatalogRevision();
    assert.equal(writes.length, 2);
    assert.ok(writes[1].revision > writes[0].revision, 'rapid writes cannot publish the same revision');
    assert.equal(writes[0].updatedAt, writes[0].revision);
    assert.equal(window.localStorage.getItem('mx_catalog_revision'), String(writes[1].revision));
  } finally { window.close(); }
});
