import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';

const gridSource = fs.readFileSync('js/ad-grid.js', 'utf8');
const engineSource = fs.readFileSync('ads-engine.js', 'utf8');

function gridDom() {
  const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', {
    url: 'https://player.test/', runScripts: 'outside-only', pretendToBeVisual: true
  });
  dom.window.eval(gridSource);
  return dom;
}

function engineDom() {
  const dom = new JSDOM('<!doctype html><body></body>', {
    url: 'https://player.test/', runScripts: 'outside-only', pretendToBeVisual: true
  });
  dom.window.eval(engineSource);
  const engine = dom.window.MinexusAdsEngine;
  engine._managerAllows = () => true;
  engine._managerMark = () => {};
  engine._managerRelease = () => {};
  engine._confirmOrRetry = () => {};
  engine._inFullscreenOutside = () => false;
  return { dom, engine };
}

test('feed helper inserts one ad after every four cards and never trails the last card', () => {
  const dom = gridDom();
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

test('DOM injection is idempotent and leaves mounting to the existing manager scan', () => {
  const dom = gridDom();
  try {
    const { window } = dom;
    const root = window.document.getElementById('root');
    root.innerHTML = Array.from({ length: 8 }, (_, i) => `<div class="card" data-key="${i}">${i}</div>`).join('');
    let scans = 0;
    window.AdSlotManager = { scan: () => { scans += 1; } };
    assert.equal(window.AdGrid.inject(root), 1);
    assert.equal(root.querySelectorAll('[data-ad-grid-card="1"]').length, 1);
    assert.equal(window.AdGrid.inject(root), 0);
    assert.equal(root.querySelectorAll('[data-ad-grid-card="1"]').length, 1);
    assert.equal(scans, 1);
  } finally { dom.window.close(); }
});

test('DOM injection picks up newly appended cards without duplicate mounts', () => {
  const dom = gridDom();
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

test('responsive selection uses configured formats that fit and banner iframes are sandboxed', () => {
  const { dom, engine } = engineDom();
  try {
    const { window } = dom;
    window.document.body.innerHTML = '<div class="ad-grid-card"><div id="gridSlot" class="ad-banner-slot ad-banner-slot-300x250" data-ad-formats="300x250,468x60,320x50,160x300"></div></div>';
    const slot = window.document.getElementById('gridSlot');
    Object.defineProperty(slot, 'clientWidth', { value: 300, configurable: true });
    engine._adsterraConfig = { key300x250: 'box-key', key468x60: 'wide-key', key320x50: 'mobile-key', key160x300: 'tall-key' };
    const selected = engine._bannerFormatFor(slot);
    assert.equal(selected.size, '300x250');
    assert.equal(selected.key, 'box-key');
    Object.defineProperty(slot, 'clientWidth', { value: 200, configurable: true });
    assert.equal(engine._bannerFormatFor(slot).size, '160x300');
    engine.renderBanner(slot, 'box-key', 300, 250);
    const frame = slot.querySelector('iframe');
    assert.ok(frame);
    assert.equal(frame.getAttribute('sandbox'), 'allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms');
    assert.ok(!frame.getAttribute('sandbox').includes('allow-same-origin'));
  } finally { dom.window.close(); }
});

test('a repeated custom script URL is claimed before insertion and cannot execute twice', () => {
  const { dom, engine } = engineDom();
  try {
    const { window } = dom;
    window.document.body.innerHTML = '<div id="one" data-adslot="one"></div><div id="two" data-adslot="two"></div>';
    const html = '<span>Placement</span><script src="https://cdn.example.com/sitewide.js"></script>';
    engine._applyCustomSlot(window.document.getElementById('one'), 'one', html);
    engine._applyCustomSlot(window.document.getElementById('two'), 'two', html);
    assert.equal(window.document.querySelectorAll('#one script').length, 1);
    assert.equal(window.document.querySelectorAll('#two script').length, 0);
    assert.equal(engine._customScriptClaims.size, 1);
  } finally { dom.window.close(); }
});
