import { test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

let JSDOM = null;
let jsdomImportError = null;
try {
  ({ JSDOM } = await import('jsdom'));
} catch (error) {
  jsdomImportError = error;
}
/* This suite drives real DOM behaviour. When the optional devDependency is
   absent (a bare checkout without `npm ci`), every case is reported as a skip
   instead of failing the whole file at module-load time. */
const test = JSDOM
  ? nodeTest
  : (name) => nodeTest(name, (t) => t.skip('jsdom unavailable — run: npm ci'));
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

test('DOM injection is idempotent and leaves mounting to the existing manager scan', () => { const dom = gridDom();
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
    Object.defineProperty(slot, 'clientWidth', { value: 0, configurable: true });
    Object.defineProperty(slot, 'getBoundingClientRect', { configurable: true, value: () => ({ width: 0 }) });
    Object.defineProperty(slot.parentElement, 'clientWidth', { value: 0, configurable: true });
    slot.parentElement.getBoundingClientRect = () => ({ width: 180 });
    assert.equal(engine._bannerFormatFor(slot).size, '160x300', 'a hidden probe uses its rail width');
    engine.renderBanner(slot, 'box-key', 300, 250);
    const frame = slot.querySelector('iframe');
    assert.ok(frame);
    assert.equal(frame.getAttribute('sandbox'), 'allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms');
    assert.ok(!frame.getAttribute('sandbox').includes('allow-same-origin'));
  } finally { dom.window.close(); }
});

test('unchanged banner snapshots retain the confirmed iframe and changed keys replace it', () => {
  const { dom, engine } = engineDom();
  try {
    const { window } = dom;
    window.document.body.innerHTML = '<div id="adsterraSlot320x50"></div>';
    const slot = window.document.getElementById('adsterraSlot320x50');
    engine._renderBannerIfChanged(slot, 'stable-key', 320, 50);
    const original = slot.querySelector('iframe');
    assert.ok(original);
    engine._renderBannerIfChanged(slot, 'stable-key', 320, 50);
    assert.equal(slot.querySelector('iframe'), original, 'same unit is not remounted');
    engine._renderBannerIfChanged(slot, 'changed-key', 320, 50);
    assert.notEqual(slot.querySelector('iframe'), original, 'a new key gets a new unit');
    assert.equal(slot.querySelectorAll('iframe').length, 1);
  } finally { dom.window.close(); }
});

test('fullscreen exit preserves live banners and freshly mounts recycled ones', () => {
  const { dom, engine } = engineDom();
  try {
    const { window } = dom;
    window.document.body.innerHTML = '<div id="adsterraSlot320x50"></div>';
    const slot = window.document.getElementById('adsterraSlot320x50');
    engine._adsterraConfig = { key320x50: 'stable-key' };
    engine._lastBannerKey = 'stable-key';
    engine._adsterraConfigLoaded = true;
    engine._lastCustomSlots = {};
    engine._toggles = {};
    engine._renderBannerIfChanged(slot, 'stable-key', 320, 50);
    const original = slot.querySelector('iframe');
    assert.ok(original);
    engine._resumeAfterFullscreen();
    assert.equal(slot.querySelector('iframe'), original, 'fullscreen exit does not reload a live unit');
    engine._clearSlot(slot);
    assert.equal(slot.querySelector('iframe'), null);
    engine._resumeAfterFullscreen();
    assert.ok(slot.querySelector('iframe'), 'an empty recycled slot is mounted again');
    assert.notEqual(slot.querySelector('iframe'), original);
  } finally { dom.window.close(); }
});

test('fixed banner IDs keep their named size unless explicit formats are supplied', () => {
  const { dom, engine } = engineDom();
  try {
    const { window } = dom;
    window.document.body.innerHTML = '<div id="adsterraSlot320x50" class="ad-slot-adsterra"></div>';
    const slot = window.document.getElementById('adsterraSlot320x50');
    engine._adsterraConfig = { key320x50: '', key468x60: 'wide-key' };
    assert.equal(engine._bannerFormatFor(slot).key, null);
    slot.dataset.adFormats = '468x60';
    assert.equal(engine._bannerFormatFor(slot).key, 'wide-key');
  } finally { dom.window.close(); }
});

test('repeated script URLs within one custom slot are deduplicated', () => {
  const { dom, engine } = engineDom();
  try {
    const { window } = dom;
    window.document.body.innerHTML = '<div id="one" data-adslot="one"></div>';
    const html = '<span>Placement</span><script src="https://cdn.example.com/sitewide.js"></script><script src="https://cdn.example.com/sitewide.js"></script>';
    engine._applyCustomSlot(window.document.getElementById('one'), 'one', html);
    assert.equal(window.document.querySelectorAll('#one script').length, 1);
    assert.equal(engine._customScriptClaims.size, 1);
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

test('a released custom script claim can be retried by the waiting slot', async () => {
  const { dom, engine } = engineDom();
  try {
    const { window } = dom;
    window.document.body.innerHTML = '<div id="one" data-adslot="one"></div><div id="two" data-adslot="two"></div>';
    const html = '<span>Placement</span><script src="https://cdn.example.com/sitewide.js"></script>';
    engine._lastCustomSlots = { one: html, two: html };
    const first = window.document.getElementById('one');
    const second = window.document.getElementById('two');
    engine._applyCustomSlot(first, 'one', html);
    engine._applyCustomSlot(second, 'two', html);
    assert.equal(engine._customScriptClaims.get('https://cdn.example.com/sitewide.js'), first);
    engine._clearSlot(first);
    // Let the deferred handoff run after the old slot has been emptied.
    await new Promise(resolve => {
      if (typeof window.queueMicrotask === 'function') window.queueMicrotask(resolve);
      else Promise.resolve().then(resolve);
    });
    assert.equal(second.querySelectorAll('script').length, 1, 'the waiting slot claims the released URL automatically');
    assert.equal(engine._customScriptClaims.get('https://cdn.example.com/sitewide.js'), second);
    // An unchanged configuration/observer pass must not duplicate the script.
    engine._applyCustomSlot(second, 'two', html);
    assert.equal(documentScriptCount(window.document), 1);
  } finally { dom.window.close(); }
});

function documentScriptCount(document) {
  return document.querySelectorAll('script[src="https://cdn.example.com/sitewide.js"]').length;
}
