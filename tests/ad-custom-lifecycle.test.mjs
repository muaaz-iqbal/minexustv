import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

async function boot(t, html) {
  let JSDOM;
  try { ({ JSDOM } = await import('jsdom')); } catch { t.skip('jsdom not installed — run: npm i -D jsdom'); return null; }
  const dom = new JSDOM(html, { url: 'https://custom-ad.test/', runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  const { document } = window;
  const observers = [];
  window.IntersectionObserver = class {
    constructor(callback) { this.callback = callback; observers.push(this); }
    observe(element) { this.element = element; }
    unobserve() {}
  };
  window.MutationObserver = class { observe() {} disconnect() {} };
  const listeners = {};
  const db = { ref(path) { return { on(event, callback) { listeners[path] = callback; }, push() { return Promise.resolve(); } }; } };
  window.db = db;
  window.eval(fs.readFileSync('js/ad-slot-manager.js', 'utf8'));
  window.eval(fs.readFileSync('ads-engine.js', 'utf8'));
  const engine = window.MinexusAdsEngine;
  engine._detectAdBlocker = () => {};
  engine.init(db);
  const emit = (path, value) => {
    assert.ok(listeners[path], `missing listener ${path}`);
    listeners[path]({ val: () => value });
  };
  return { window, document, observers, emit };
}

test('fixed custom-slot RTDB keys are matched case-insensitively', async (t) => {
  const context = await boot(t, '<body><div id="adSlotPlayer"></div></body>');
  if (!context) return;
  const { window, document, emit } = context;
  try {
    emit('app_config/adToggles', {});
    emit('app_config/ad_slots', { ADSLOTPLAYER: '<div>uppercase-key</div>' });
    const element = document.getElementById('adSlotPlayer');
    assert.match(element.innerHTML, /uppercase-key/);
    emit('app_config/ad_slots', {});
    assert.equal(element.innerHTML, '');
    assert.equal(element.style.display, 'none');
  } finally { window.close(); }
});

test('duplicate promotion and native-claim release survive registry lifecycle changes', async (t) => {
  const context = await boot(t, '<body><div class="ad-banner-slot" data-adslot="same-key" id="first"></div><div class="ad-banner-slot" data-adslot="same-key" id="second"></div></body>');
  if (!context) return;
  const { window, document } = context;
  try {
    const first = document.getElementById('first');
    const second = document.getElementById('second');
    window.AdSlotManager.register(first);
    window.AdSlotManager.register(second);
    assert.equal(second.dataset.adDuplicate, '1');
    window.AdSlotManager.unregister(first);
    window.AdSlotManager.register(second);
    assert.notEqual(second.dataset.adDuplicate, '1', 'surviving duplicate can be promoted');
    assert.equal(window.AdSlotManager._registry.get(second.__mxSlotId).el, second);

    window.MinexusAdsEngine._nativeClaims.set('https://cdn.test/native.js', second);
    window.AdSlotManager.release(second);
    assert.equal(window.MinexusAdsEngine._nativeClaims.size, 0, 'release drops the native ownership claim');
  } finally { window.close(); }
});

test('a disconnected duplicate owner releases its identity on the next registration', async (t) => {
  const context = await boot(t, '<body><div class="ad-banner-slot" data-adslot="stale-key" id="original"></div><div class="ad-banner-slot" data-adslot="stale-key" id="survivor"></div></body>');
  if (!context) return;
  const { window, document } = context;
  try {
    const original = document.getElementById('original');
    const survivor = document.getElementById('survivor');
    window.AdSlotManager.register(original);
    window.AdSlotManager.register(survivor);
    assert.equal(survivor.dataset.adDuplicate, '1');
    original.remove();
    // No explicit unregister: registration itself must notice the dead owner.
    window.AdSlotManager.register(survivor);
    assert.notEqual(survivor.dataset.adDuplicate, '1');
    const record = window.AdSlotManager._registry.get(survivor.__mxSlotId);
    assert.equal(record.el, survivor);
  } finally { window.close(); }
});

test('dynamic custom records follow case-insensitive keys and Admin target edits', async (t) => {
  const context = await boot(t, '<body><div id="mxHomeStudiosSection"></div><div id="viewPlayer"></div></body>');
  if (!context) return;
  const { window, document, emit } = context;
  try {
    Object.defineProperty(window.HTMLElement.prototype, 'offsetParent', {
      configurable: true, get() { return document.body; }
    });
    Object.defineProperty(window.HTMLElement.prototype, 'getClientRects', {
      configurable: true, value() { return [{}]; }
    });
    emit('app_config/adToggles', {});
    emit('app_config/ad_slots', { custom: {
      'My-Slot': { html: '<div>first</div>', target: 'home', width: 320, height: 50 }
    } });
    const element = document.getElementById('my-slot');
    assert.ok(element, 'normalized dynamic key is created');
    assert.equal(element.parentNode.id, 'mxHomeStudiosSection');
    emit('app_config/ad_slots', { custom: {
      'MY-SLOT': { html: '<div>second</div>', target: 'player', width: 640, height: 100 }
    } });
    assert.equal(document.querySelectorAll('[data-adslot="my-slot"]').length, 1, 'case change does not duplicate the slot');
    assert.equal(element.parentNode.id, 'viewPlayer', 'engine-owned element follows the new target');
    assert.equal(element.style.maxWidth, '640px');
    assert.equal(element.style.minHeight, '100px');
    assert.match(element.innerHTML, /second/);
    emit('app_config/ad_slots', { custom: {} });
    assert.equal(document.querySelectorAll('[data-adslot="my-slot"]').length, 0, 'removal uses the tracked element reference');
  } finally { window.close(); }
});

test('dynamic custom records reuse case-insensitive admin-authored elements', async (t) => {
  const context = await boot(t, '<body><div id="Legacy" data-adslot="Legacy"></div></body>');
  if (!context) return;
  const { window, document, emit } = context;
  try {
    Object.defineProperty(window.HTMLElement.prototype, 'offsetParent', {
      configurable: true, get() { return document.body; }
    });
    Object.defineProperty(window.HTMLElement.prototype, 'getClientRects', {
      configurable: true, value() { return [{}]; }
    });
    emit('app_config/adToggles', {});
    emit('app_config/ad_slots', { custom: {
      legacy: { html: '<div>reused</div>', target: 'body', width: 320, height: 50 }
    } });
    assert.equal(document.querySelectorAll('[data-adslot]').length, 1, 'no duplicate is created for casing differences');
    assert.match(document.getElementById('Legacy').innerHTML, /reused/);
    assert.equal(document.getElementById('Legacy').dataset.mxDynamicCustom, undefined, 'fixed markup is not claimed as engine-owned');
  } finally { window.close(); }
});

test('native fallback releases its claim for a later owner', async (t) => {
  const context = await boot(t, '<body><div class="ad-banner-slot-native" id="nativeA"></div><div class="ad-banner-slot-native" id="nativeB"></div></body>');
  if (!context) return;
  const { window, document } = context;
  try {
    Object.defineProperty(window.HTMLElement.prototype, 'offsetParent', {
      configurable: true, get() { return document.body; }
    });
    Object.defineProperty(window.HTMLElement.prototype, 'getClientRects', {
      configurable: true, value() { return [{}]; }
    });
    const engine = window.MinexusAdsEngine;
    const src = 'https://cdn.test/native.js';
    engine._lastNativeScriptSrc = src;
    engine._lastBannerKey = 'fallback-key';
    engine._toggles = {};
    const first = document.getElementById('nativeA');
    const second = document.getElementById('nativeB');
    engine.renderDirectScript(first, src, 'nativeA');
    engine.renderDirectScript(second, src, 'nativeB');
    assert.equal(document.querySelectorAll('script').length, 1, 'only one native owner executes the script');
    assert.equal(document.querySelectorAll('iframe').length, 1, 'the other slot gets a banner fallback');
    assert.equal(engine._nativeClaims.size, 1);
    first.remove();
    window.AdSlotManager.unregister(first);
    assert.ok(!engine._activeInlineSlots.has(first), 'unregister releases the active-inline capacity reference');
    assert.equal(engine._nativeClaims.get(src), second, 'unregister releases and hands off the native claim');
    assert.ok(second.querySelector('script'), 'surviving slot automatically claims the released native unit');
    assert.equal(second.querySelector('iframe'), null, 'native handoff replaces the fallback iframe');
    assert.equal(document.querySelectorAll('script').length, 1, 'handoff never stacks native scripts');
  } finally { window.close(); }
});

test('dynamic custom slots reject invalid dimensions and restore after recycling', async (t) => {
  const context = await boot(t, '<body></body>');
  if (!context) return;
  const { window, document, observers, emit } = context;
  try {
    // jsdom has no layout engine; model a visible body child for dynamically
    // created slots before Firebase synchronization runs.
    Object.defineProperty(window.HTMLElement.prototype, 'offsetParent', {
      configurable: true, get() { return document.body; }
    });
    Object.defineProperty(window.HTMLElement.prototype, 'getClientRects', {
      configurable: true, value() { return [{}]; }
    });
    emit('app_config/adToggles', {});
    emit('app_config/ad_slots', { custom: {
      'bad-dimensions': { html: '<div>bad</div>', target: 'body', width: 1201, height: 50 },
      'dynamic-ad': { html: '<div>dynamic-content</div>', target: 'body', width: 320, height: 50 }
    } });
    assert.equal(document.getElementById('bad-dimensions'), null);
    const element = document.getElementById('dynamic-ad');
    assert.match(element.innerHTML, /dynamic-content/);
    Object.defineProperty(element, 'offsetParent', { get() { return document.body; } });
    Object.defineProperty(element, 'getClientRects', { value() { return [{}]; } });
    let far = true;
    element.getBoundingClientRect = () => far ? { top: 5000, bottom: 5100 } : { top: 0, bottom: 50 };
    const observer = observers.find(item => item.element === element);
    assert.ok(observer);
    observer.callback([{ target: element, isIntersecting: false }]);
    assert.equal(element.innerHTML, '', 'off-screen recycle removes the embed');
    assert.equal(element.dataset.adState, 'empty', 'recycle leaves a real empty state');
    assert.equal(element.style.display, 'none', 'recycled empty slot collapses');
    assert.ok(!element.classList.contains('ad-pending'), 'recycle clears the probe state');
    assert.equal(element.style.height, '', 'recycle removes creative/probe sizing');
    far = false;
    observer.callback([{ target: element, isIntersecting: true }]);
    assert.match(element.innerHTML, /dynamic-content/, 're-entry restores the embed');
    assert.equal(document.querySelectorAll('#dynamic-ad').length, 1, 're-entry does not create a duplicate slot');
  } finally { window.close(); }
});
