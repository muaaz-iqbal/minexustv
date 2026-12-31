import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

let JSDOM = null;
try { ({ JSDOM } = await import('jsdom')); } catch { /* optional dev dependency */ }

const src = fs.readFileSync('js/newyear-celebration.js', 'utf8');
const css = fs.readFileSync('css/newyear.css', 'utf8');

function loadModule() {
  const ctx = { URL, URLSearchParams, console };
  ctx.globalThis = ctx;
  vm.runInNewContext(src, ctx, { filename: 'js/newyear-celebration.js' });
  return ctx.MizanflixNewYear;
}

const api = loadModule();

test('new year module targets 2027 with a festive window and non-blocking design', () => {
  assert.equal(api.YEAR, 2027);
  assert.equal(api.isFestiveWindow(new Date(2026, 11, 31)), true);
  assert.equal(api.isFestiveWindow(new Date(2027, 0, 2)), true);
  assert.equal(api.isFestiveWindow(new Date(2026, 10, 15)), false);
  assert.equal(api.isAutoShowMoment(new Date(2026, 11, 31, 20)), true);
  assert.equal(api.isAutoShowMoment(new Date(2027, 0, 1, 2)), true);
  assert.equal(api.isAutoShowMoment(new Date(2026, 11, 20, 20)), false);
  assert.ok(!src.includes('document.write'));
  assert.ok(!src.includes('<script'));
  assert.ok(src.includes('prefers-reduced-motion'));
});

test('CSS ships the celebration keyframes, launcher, and reduced-motion guard', () => {
  for (const kf of ['mxNyCardIn', 'mxNyGlow', 'mxNySpin', 'mxNyShimmer', 'mxNyPop', 'mxNyTwinkle', 'mxNyFloat']) {
    assert.ok(css.includes('@keyframes ' + kf), 'missing keyframe: ' + kf);
  }
  assert.ok(css.includes('@media (prefers-reduced-motion: reduce)'));
  assert.ok(css.includes('pointer-events:none'));
  assert.ok(css.includes('.mx-ny-launcher'));
});

test('celebration is wired into the public pages and service worker cache is bumped', () => {
  for (const file of ['index.html', 'deals.html', 'about.html', 'blog/index.html']) {
    const html = fs.readFileSync(file, 'utf8');
    assert.ok(html.includes('/js/newyear-celebration.js'), file + ' must load the celebration');
    assert.ok(html.includes('/css/newyear.css'), file + ' must load celebration styles');
  }
  assert.match(fs.readFileSync('sw.js', 'utf8'), /mizanflix-cinema-v4[2-9]-/);
});

const domTest = JSDOM ? test : (name) => test(name, (t) => t.skip('jsdom unavailable — run: npm ci'));
domTest('celebrate() builds a glowing 2027 card and canvas, and close() cleans up', (t) => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'https://minexustvs.web.app/', runScripts: 'outside-only', pretendToBeVisual: true
  });
  const { window } = dom;
  t.after(() => window.close());
  window.matchMedia = () => ({ matches: false });
  window.HTMLCanvasElement.prototype.getContext = () => ({
    setTransform() {}, fillRect() {}, clearRect() {}, beginPath() {}, moveTo() {},
    lineTo() {}, stroke() {}, arc() {}, fill() {}, save() {}, restore() {}, translate() {}, rotate() {}
  });
  window.eval(src);

  const ny = window.MizanflixNewYear;
  ny.celebrate({ silent: true });
  const stage = window.document.getElementById('mxNewYearStage');
  const canvas = window.document.getElementById('mxNewYearCanvas');
  assert.ok(stage.classList.contains('mx-ny-active'));
  assert.ok(canvas.classList.contains('mx-ny-active'));
  assert.equal(stage.querySelector('.mx-ny-year').textContent, '2027');
  assert.ok(stage.querySelector('.mx-ny-title').textContent.includes('HAPPY NEW YEAR'));
  assert.ok(stage.querySelector('button.mx-ny-btn.primary'));

  ny.close();
  assert.ok(!canvas.classList.contains('mx-ny-active'));
});

domTest('reduced-motion users get the static greeting without fireworks', (t) => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'https://minexustvs.web.app/', runScripts: 'outside-only', pretendToBeVisual: true
  });
  const { window } = dom;
  t.after(() => window.close());
  window.matchMedia = () => ({ matches: true });
  window.eval(src);

  window.MizanflixNewYear.celebrate({ silent: true });
  assert.ok(window.document.getElementById('mxNewYearStage').classList.contains('mx-ny-active'));
  assert.ok(!window.document.getElementById('mxNewYearCanvas').classList.contains('mx-ny-active'));
});
