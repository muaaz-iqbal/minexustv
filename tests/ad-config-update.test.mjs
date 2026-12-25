import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

async function loadJsdom(t) {
  try { return (await import('jsdom')).JSDOM; } catch { t.skip('jsdom not installed — run: npm i -D jsdom'); return null; }
}

function setup(t, html) {
  return loadJsdom(t).then(JSDOM => {
    if (!JSDOM) return null;
    const dom = new JSDOM(html, { url: 'https://config.test/', runScripts: 'outside-only', pretendToBeVisual: true });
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
    const db = {
      ref(path) {
        return {
          on(event, callback) { listeners[path] = callback; },
          push() { return Promise.resolve(); }
        };
      }
    };
    window.db = db;
    return { dom, window, document, observers, listeners, db };
  });
}

function emit(listeners, path, value) {
  assert.ok(listeners[path], `missing listener ${path}`);
  listeners[path]({ val: () => value });
}

function visibleLayout(window, element, isHidden = () => false) {
  Object.defineProperty(element, 'offsetParent', {
    configurable: true,
    get() { return isHidden() ? null : window.document.body; }
  });
  Object.defineProperty(element, 'getClientRects', {
    configurable: true,
    value() { return isHidden() ? [] : [{}]; }
  });
}

test('class banner key changes replace the mounted iframe through AdSlotManager', async (t) => {
  const context = await setup(t, '<body><div class="ad-banner-slot" id="classBanner" style="display:none"></div></body>');
  if (!context) return;
  const { window, document, listeners } = context;
  const element = document.getElementById('classBanner');
  visibleLayout(window, element);
  try {
    // Match index.html: manager object exists before engine.init(db).
    window.eval(fs.readFileSync('js/ad-slot-manager.js', 'utf8'));
    window.eval(fs.readFileSync('ads-engine.js', 'utf8'));
    const engine = window.MinexusAdsEngine;
    engine._detectAdBlocker = () => {};
    engine.init(context.db);
    emit(listeners, 'app_config/adToggles', {});
    emit(listeners, 'app_config/adsterra', { key320x50: 'key-one' });
    assert.equal(document.querySelectorAll('iframe').length, 1);
    assert.match(element.querySelector('iframe').srcdoc, /key-one/);

    emit(listeners, 'app_config/adsterra', { key320x50: 'key-two' });
    assert.equal(document.querySelectorAll('iframe').length, 1, 'replacement never stacks iframes');
    assert.match(element.querySelector('iframe').srcdoc, /key-two/);
    assert.ok(!element.querySelector('iframe').srcdoc.includes('key-one'));
  } finally { window.close(); }
});

test('a class slot in a hidden view stays idle and hydrates when shown', async (t) => {
  const context = await setup(t, '<body><div id="hiddenView" style="display:none"><div class="ad-banner-slot" id="hiddenBanner"></div></div></body>');
  if (!context) return;
  const { window, document, listeners } = context;
  const hiddenView = document.getElementById('hiddenView');
  const element = document.getElementById('hiddenBanner');
  visibleLayout(window, element, () => hiddenView.style.display === 'none');
  try {
    window.eval(fs.readFileSync('js/ad-slot-manager.js', 'utf8'));
    window.eval(fs.readFileSync('ads-engine.js', 'utf8'));
    const engine = window.MinexusAdsEngine;
    engine._detectAdBlocker = () => {};
    engine.init(context.db);
    emit(listeners, 'app_config/adToggles', {});
    emit(listeners, 'app_config/adsterra', { key320x50: 'visible-key' });
    assert.equal(document.querySelectorAll('iframe').length, 0);
    const record = [...window.AdSlotManager._registry.values()].find(rec => rec.el === element);
    assert.equal(record.state, 'idle', 'hidden layout is not falsely mounted');

    hiddenView.style.display = '';
    window.AdSlotManager.refresh();
    assert.equal(document.querySelectorAll('iframe').length, 1);
    assert.match(element.querySelector('iframe').srcdoc, /visible-key/);
    assert.equal(record.state, 'mounted');
  } finally { window.close(); }
});
