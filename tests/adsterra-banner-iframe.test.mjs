// Guards the Adsterra banner iframe: it must send a referrer (Adsterra fills
// per publisher domain) and must stay sandboxed WITHOUT allow-same-origin so
// creative code cannot reach the host page.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('Adsterra banner iframe sends the page referrer and stays sandboxed without same-origin', async (t) => {
  let JSDOM;
  try { ({ JSDOM } = await import('jsdom')); } catch { t.skip('jsdom not installed'); return; }
  const dom = new JSDOM(`<!doctype html><body><div class="ad-banner-slot" id="s"></div></body>`,
    { url: 'https://minexustv.vercel.app/', runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  window.IntersectionObserver = class { observe() {} unobserve() {} };
  window.MutationObserver = class { observe() {} disconnect() {} };
  const listeners = {};
  const db = { ref(p) { return { on(e, cb) { listeners[p] = cb; }, once() { return Promise.resolve({ val: () => null }); }, push() { return Promise.resolve(); }, update() { return Promise.resolve(); }, set() { return Promise.resolve(); } }; } };
  const emit = (p, v) => listeners[p] && listeners[p]({ val: () => v });
  window.eval(fs.readFileSync('ads-engine.js', 'utf8'));
  const e = window.MinexusAdsEngine;
  e._detectAdBlocker = () => {};
  e.init(db);
  emit('app_config/adToggles', {});
  emit('app_config/adsterra', { key320x50: 'banner-a' });
  const el = window.document.getElementById('s');
  e.renderBanner(el, 'banner-a', 320, 50);
  const frame = el.querySelector('iframe');
  assert.ok(frame, 'banner iframe rendered');
  assert.equal(frame.referrerPolicy, 'no-referrer-when-downgrade');
  const sandbox = frame.getAttribute('sandbox').split(/\s+/);
  assert.ok(sandbox.includes('allow-scripts'));
  assert.ok(!sandbox.includes('allow-same-origin'), 'creative must not get same-origin access');
  assert.ok(!sandbox.includes('allow-top-navigation'));
});
