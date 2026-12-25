// AdsterraSlot (js/adsterra-slot.js): reserved-height containers, grid ribbon
// cadence, and per-zone on/off. Loaded the same way as ads-engine tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = fs.readFileSync(path.join(root, 'js/adsterra-slot.js'), 'utf8');

function boot(html = '<!doctype html><body></body>') {
  const dom = new JSDOM(html, { url: 'https://minexustv.vercel.app/', runScripts: 'outside-only', pretendToBeVisual: true });
  dom.window.localStorage.clear();
  dom.window.eval(src);
  return dom.window;
}

test('createElement reserves min-height and never emits a 0px box', () => {
  const w = boot();
  const el = w.AdsterraSlot.createElement({ zoneId: 'home-top', format: '728x90' });
  assert.equal(el.getAttribute('data-mx-azone'), 'home-top');
  const inner = el.querySelector('.mx-adsterra-inner');
  assert.ok(inner, 'inner container present');
  assert.match(inner.style.minHeight, /^\d+px$/);
  assert.ok(parseInt(inner.style.minHeight, 10) > 0, 'reserved height is positive');
});

test('grid ribbon is inserted full-row every Nth card when enabled', () => {
  const w = boot('<!doctype html><body><div class="grid" id="g">' +
    Array.from({ length: 8 }, (_, i) => `<div class="card" data-i="${i}"></div>`).join('') +
    '</div></body>');
  w.AdsterraSlot.setPlacementConfig({ ribbonInterval: 4, zones: { 'card-ribbon': true } });
  // setPlacementConfig refreshes the page, which applies the ribbon cadence.
  const ribbons = w.document.querySelectorAll('#g .mx-ad-ribbon');
  assert.equal(ribbons.length, 2);
  // Each ribbon sits right after the 4th and 8th card.
  assert.equal(ribbons[0].previousElementSibling.getAttribute('data-i'), '3');
  assert.equal(ribbons[1].previousElementSibling.getAttribute('data-i'), '7');
});

test('grid ribbon stays off when its zone toggle or interval is off', () => {
  const w = boot('<!doctype html><body><div class="grid" id="g">' +
    Array.from({ length: 8 }, () => '<div class="card"></div>').join('') + '</div></body>');
  w.AdsterraSlot.setPlacementConfig({ ribbonInterval: 4, zones: { 'card-ribbon': false } });
  assert.equal(w.AdsterraSlot.injectCardRibbons(w.document), 0);
  assert.equal(w.document.querySelectorAll('.mx-ad-ribbon').length, 0);
});

test('densityFromMax maps the admin cap onto AdSlotManager density levels', () => {
  const w = boot();
  const d = w.AdsterraSlot.densityFromMax;
  assert.equal(d(1), 'low');
  assert.equal(d(3), 'balanced');
  assert.equal(d(5), 'high');
  assert.equal(d(9), 'cinemasafe');
});
