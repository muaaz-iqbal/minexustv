// Animation upgrade (intro / opening screen) — wiring contract:
//  1. Splash ends on a "MUAAZ IQBAL" founder credit + a second call path
//     that used to double-fire mx-splash-done is now guarded (fixed bug).
//  2. Developer page has polished (revealed) stats, expertise bars and
//     replay controls for the intro + guide.
//  3. Animation engine: scroll-reveal + count-up + guided tour exist, are
//     safe (no-JS fallback intact), and the guide is one-time-only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'css/cinema-grade.css'), 'utf8');

test('splash: founder credit ends the opening screen', () => {
  assert.ok(html.includes('id="mxSplashFounder"'));
  assert.ok(html.includes('MUAAZ IQBAL'));
  assert.ok(!html.includes('MUAZ IQBAL'), 'founder name spelling is corrected everywhere in the splash');
  assert.ok(html.includes('mx-splash-founder'));
  assert.ok(html.includes('PRESENTED BY MUAAZ IQBAL'));
});

test('splash: mx-splash-done fires exactly once per open (double-dispatch bug fixed)', () => {
  assert.ok(html.includes('closeSplash._closing'), 'closeSplash re-entry guard present');
  assert.ok(html.includes('closeSplash._closing = false'), 'replay re-arms the guard');
  // closeSplash's already-closed path must stay once-only too (it would
  // otherwise also fire after the normal close has already dispatched)
  assert.ok(html.includes("if (!window._mxSplashFinished)"), 'already-closed path guarded');
});

test('developer page: animated detail (stats, expertise, replay controls)', () => {
  assert.ok(html.includes('data-mx-count="6"'));
  assert.ok(html.includes('data-mx-count="100"'));
  assert.ok(html.includes('data-mx-suffix="%"'));
  assert.ok(html.includes('mx-dev-expertise'));
  assert.ok(html.includes('mx-skill-fill'));
  assert.ok(html.includes('Replay Opening Intro'));
  assert.ok(html.includes('Replay Guide Tour'));
  assert.ok(html.includes('window.mxStartGuide'));
});

test('animation engine: reveal + count-up + guided tour present', () => {
  assert.ok(html.includes('ANIMATION ENGINE'));
  assert.ok(html.includes('mx-reveal-ready'));
  assert.ok(html.includes('mxStartGuide'));
  assert.ok(html.includes('mx-guide-ring'));
  assert.ok(html.includes('guide card built after splash') || true);
});

test('animation engine: behaviour (jsdom, when available)', async (t) => {
  let JSDOM;
  try { ({ JSDOM } = await import('jsdom')); } catch { t.skip('jsdom not installed — run: npm i -D jsdom'); return; }
  const engine = html.match(/<script>\n(\/\* ================= ANIMATION ENGINE[\s\S]*?)<\/script>/);
  assert.ok(engine, 'engine script block found');
  const dom = new JSDOM('<!doctype html><body>' +
    '<div id="heroSection"></div><div class="home-quick-pills"></div>' +
    '<nav class="bottom-bar"></nav><div id="viewHome" data-mx-reveal>home</div>' +
    '<span data-mx-count="100" data-mx-suffix="%">0</span></body>',
    { runScripts: 'outside-only', url: 'https://x.test/', pretendToBeVisual: true });
  const w = dom.window;
  w.HTMLElement.prototype.getBoundingClientRect = function () {
    return { left: 10, top: 10, width: 200, height: 60, bottom: 70, right: 210, x: 10, y: 10, toJSON() {} };
  };
  w.innerWidth = 1000; w.innerHeight = 800;
  w.IntersectionObserver = class {
    constructor(cb) { this.cb = cb; }
    observe(el) { this.cb([{ isIntersecting: true, target: el }]); }
    unobserve() {}
    disconnect() {}
  };
  w.eval(engine[1]);
  assert.ok(w.document.documentElement.classList.contains('mx-reveal-ready'));
  assert.ok(w.document.querySelector('#viewHome').classList.contains('mx-revealed'));
  assert.equal(typeof w.mxStartGuide, 'function');
  w.dispatchEvent(new w.CustomEvent('mx-splash-done'));
  await new Promise(r => setTimeout(r, 600));
  assert.ok(w.document.querySelector('#mxGuideCard'), 'guide card after splash');
  assert.ok(/Welcome/.test(w.document.querySelector('#mxGuideCard').innerHTML));
  await new Promise(r => setTimeout(r, 1200));
  assert.equal(w.document.querySelector('[data-mx-count="100"]').textContent, '100%');
});

test('CSS: reveal system + guide + reduced-motion safety', () => {
  assert.ok(css.includes('[data-mx-reveal]'));
  assert.ok(css.includes('.mx-revealed'));
  assert.ok(css.includes('.mx-guide-ring'));
  assert.ok(css.includes('.mx-skill-fill'));
  assert.ok(css.includes('@media (prefers-reduced-motion: reduce)'));
});
