import { test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
let JSDOM = null;
try { ({ JSDOM } = await import('jsdom')); } catch { /* optional dev dependency */ }
const test = JSDOM ? nodeTest : (name) => nodeTest(name, (t) => t.skip('jsdom unavailable — run: npm ci'));
const gridSource = fs.readFileSync('js/ad-grid.js', 'utf8');
function gridDom() {
  const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', {
    url: 'https://player.test/', runScripts: 'outside-only', pretendToBeVisual: true
  });
  dom.window.eval(gridSource);
  return dom;
}

test('feed helper inserts one ad after every four cards and never trails the last card', () => { const dom = gridDom();
  try {
    const { window } = dom;
    const pieces = Array.from({ length: 9 }, (_, i) => `<div class="card" data-key="${i}">${i}</div>`);
    const html = window.AdGrid.interleaveHtml(pieces, { placement: 'MOVIES / SERIES GRID' });
    assert.equal((html.match(/data-ad-grid-card="1"/g) || []).length, 2);
    assert.ok(html.indexOf('data-key="3"') < html.indexOf('data-ad-grid-card="1"'));
    assert.ok(html.indexOf('data-ad-grid-card="1"') < html.indexOf('data-key="4"'));
    assert.equal((window.AdGrid.interleaveHtml(pieces.slice(0, 4))).includes('data-ad-grid-card'), false);
    assert.equal((window.AdGrid.interleaveHtml(pieces.slice(0, 8)).match(/data-ad-grid-card="1"/g) || []).length, 1);
    assert.equal((window.AdGrid.interleaveHtml(pieces.slice(0, 7), { every: 3 }).match(/data-ad-grid-card="1"/g) || []).length, 2);
    assert.equal(window.AdGrid.chooseFormat('HOME FEED MID', 100), null);
  } finally { dom.window.close(); }
});

test('DOM injection is idempotent and leaves rendering to the ad engine scan', () => { const dom = gridDom();
  try {
    const { window } = dom;
    const root = window.document.getElementById('root');
    root.innerHTML = Array.from({ length: 8 }, (_, i) => `<div class="card" data-key="${i}">${i}</div>`).join('');
    let scans = 0;
    window.MizanoraAds = { scan: () => { scans += 1; } };
    assert.equal(window.AdGrid.inject(root), 1);
    assert.equal(root.querySelectorAll('[data-ad-grid-card="1"]').length, 1);
    assert.equal(window.AdGrid.inject(root), 0);
    assert.equal(root.querySelectorAll('[data-ad-grid-card="1"]').length, 1);
    assert.equal(scans, 1);
  } finally { dom.window.close(); }
});

test('grid cadence uses placement config and leaves creative selection to the engine', () => {
  const dom = gridDom();
  try {
    const { window } = dom;
    window.MizanoraAds = { placement: () => ({ gridInterval: 2 }), scan: () => {} };
    const html = window.AdGrid.interleaveHtml(['<div class="card">1</div>', '<div class="card">2</div>', '<div class="card">3</div>', '<div class="card">4</div>', '<div class="card">5</div>'], { rail: false });
    assert.equal((html.match(/data-ad-grid-card="1"/g) || []).length, 2);
    assert.ok(!html.includes('data-ad-format='), 'a missing configured unit can fall back to another allowed size');
  } finally { dom.window.close(); }
});

test('DOM injection never adds advertising to horizontal content rails', () => {
  const dom = gridDom();
  try {
    const { window } = dom;
    const root = window.document.getElementById('root');
    root.className = 'h-scroll';
    root.innerHTML = Array.from({ length: 6 }, (_, i) => `<div class="card" data-key="${i}">${i}</div>`).join('');
    assert.equal(window.AdGrid.inject(root), 0);
    assert.equal(root.querySelectorAll('[data-ad-grid-card]').length, 0);
    // A rail only gets an ad when the caller explicitly asks for one tile in its
    // own position (feeds rows); the plain rail API stays clean.
    const pieces = ['<div class="card">1</div>', '<div class="card">2</div>', '<div class="card">3</div>'];
    assert.equal(window.AdGrid.interleaveHtml(pieces, { rail: true, every: 999 }).includes('data-ad-grid-card'), false, 'plain rail API emits no ad markup');
    const withAd = window.AdGrid.interleaveHtml(pieces, { rail: true, every: 3 });
    assert.equal((withAd.match(/data-ad-grid-card/g) || []).length, 1, 'an explicit rail cadence inserts exactly one tile');
    assert.ok(withAd.includes('ad-grid-rail-card'), 'and it is marked as a rail tile');
  } finally { dom.window.close(); }
});

test('DOM injection picks up newly appended cards without duplicate mounts', () => { const dom = gridDom();
  try {
    const { window } = dom;
    const root = window.document.getElementById('root');
    root.innerHTML = Array.from({ length: 4 }, (_, i) => `<div class="card" data-key="${i}">${i}</div>`).join('');
    assert.equal(window.AdGrid.inject(root), 0);
    root.insertAdjacentHTML('beforeend', '<div class="card" data-key="4">4</div><div class="card" data-key="5">5</div>');
    assert.equal(window.AdGrid.inject(root), 1);
    assert.equal(window.AdGrid.inject(root), 0);
    assert.equal(root.querySelectorAll('[data-ad-grid-card="1"]').length, 1);
  } finally { dom.window.close(); }
});
