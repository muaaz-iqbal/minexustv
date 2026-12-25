import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

async function loadJsdom(t) {
  try { return (await import('jsdom')).JSDOM; } catch { t.skip('jsdom not installed — run: npm i -D jsdom'); return null; }
}

function mockObservers(window) {
  window.IntersectionObserver = class {
    constructor(callback) { this.callback = callback; }
    observe(element) { this.element = element; }
    unobserve() {}
  };
  window.MutationObserver = class { observe() {} disconnect() {} };
}

function firebaseMock() {
  const listeners = {};
  const db = { ref(path) { return { on(event, callback) { listeners[path] = callback; }, push() { return Promise.resolve(); } }; } };
  return { db, listeners, emit(path, value) { listeners[path]({ val: () => value }); } };
}

test('class ad shells become observable without painting and render once', async (t) => {
  const JSDOM = await loadJsdom(t); if (!JSDOM) return;
  const dom = new JSDOM('<body><div class="ad-banner-slot" style="display:none"></div></body>', {
    url: 'https://lazy.test/', runScripts: 'outside-only', pretendToBeVisual: true
  });
  const { window } = dom; const { document } = window; mockObservers(window);
  const { db, listeners, emit } = firebaseMock();
  try {
    window.eval(fs.readFileSync('ads-engine.js', 'utf8'));
    const engine = window.MinexusAdsEngine; engine._detectAdBlocker = () => {}; engine.init(db);
    emit('app_config/adToggles', {});
    emit('app_config/adsterra', { key320x50: 'lazy-key' });
    const element = document.querySelector('.ad-banner-slot');
    assert.ok(element.classList.contains('ad-observing'));
    assert.equal(element.style.display, '');
    const observer = engine._io;
    assert.equal(observer.element, element);
    Object.defineProperty(element, 'offsetParent', { get() { return document.body; } });
    observer.callback([{ target: element, isIntersecting: true }]);
    assert.equal(document.querySelectorAll('iframe').length, 1);
    assert.match(element.querySelector('iframe').srcdoc, /lazy-key/);
    assert.ok(!element.classList.contains('ad-observing'));
  } finally { window.close(); }
});

test('below-player priority is stable through toggle off/on and custom removal', async (t) => {
  const JSDOM = await loadJsdom(t); if (!JSDOM) return;
  const dom = new JSDOM(`<body><div id="viewPlayer">
    <div id="adSlotPlayer"></div><div id="adsterraSlot468x60"></div>
  </div></body>`, { url: 'https://watch.test/', runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom; const { document } = window; mockObservers(window);
  const { db, emit } = firebaseMock(); window.db = db;
  try {
    window.eval(fs.readFileSync('ads-engine.js', 'utf8'));
    window.eval(fs.readFileSync('js/ad-slot-manager.js', 'utf8'));
    const engine = window.MinexusAdsEngine; engine._detectAdBlocker = () => {}; engine.init(db);
    // Custom slots are an opt-in second provider now; this test covers the
    // priority order when both providers are deliberately allowed.
    emit('app_config/adToggles', { allowMultiProvider: true });
    emit('app_config/adsterra', { key468x60: 'player-banner' });
    emit('app_config/ad_slots', { adSlotPlayer: '<div>custom player</div>' });
    const custom = document.getElementById('adSlotPlayer');
    const fallback = document.getElementById('adsterraSlot468x60');
    assert.equal(custom.style.display, 'flex');
    assert.equal(fallback.style.display, 'none');
    assert.equal([...window.AdSlotManager._registry.values()].find(rec => rec.el === custom).state, 'mounted');
    assert.equal([...window.AdSlotManager._registry.values()].find(rec => rec.el === fallback).state, 'capped');
    window.AdSlotManager.testRotation();
    assert.match(custom.innerHTML, /custom player/, 'real custom content is not replaced by a house promo');

    emit('app_config/adToggles', { customSlots: false, adsterraBanners: false, allowMultiProvider: true });
    assert.equal(document.querySelectorAll('iframe, script').length, 0);
    assert.equal(custom.style.display, 'none');
    assert.equal(fallback.style.display, 'none');
    emit('app_config/adToggles', { allowMultiProvider: true });
    assert.equal(custom.style.display, 'flex');
    assert.equal(fallback.style.display, 'none');
    assert.equal([...window.AdSlotManager._registry.values()].find(rec => rec.el === custom).state, 'mounted');

    emit('app_config/ad_slots', {});
    assert.equal(custom.style.display, 'none');
    assert.equal(fallback.style.display, 'flex');
    assert.equal(document.querySelectorAll('iframe').length, 1);

    // Adsterra-only default: the custom third-party slot is bypassed even
    // though its own switch is on, and the Adsterra unit keeps the boundary.
    emit('app_config/ad_slots', { adSlotPlayer: '<div>custom player</div>' });
    assert.equal(custom.style.display, 'flex');
    emit('app_config/adToggles', {});
    assert.equal(custom.style.display, 'none', 'third-party slot is bypassed in Adsterra-only mode');
    assert.ok(!custom.querySelector('script, iframe'), 'no third-party script survives the purge');
    assert.equal(fallback.style.display, 'flex');
    assert.equal(document.querySelectorAll('iframe').length, 1);
  } finally { window.close(); }
});
