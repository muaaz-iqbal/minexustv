import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

async function boot(t, html, withManager = false) {
  let JSDOM;
  try { ({ JSDOM } = await import('jsdom')); } catch { t.skip('jsdom not installed'); return null; }
  const dom = new JSDOM(html, { url: 'https://confirmation.test/', runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  const { document } = window;
  const observers = [];
  window.IntersectionObserver = class {
    constructor(callback) { this.callback = callback; observers.push(this); }
    observe(element) { this.element = element; }
    unobserve() {}
  };
  const listeners = {};
  const db = { ref(path) { return { on(event, callback) { listeners[path] = callback; }, push() { return Promise.resolve(); } }; } };
  window.db = db;
  if (withManager) window.eval(fs.readFileSync('js/ad-slot-manager.js', 'utf8'));
  window.eval(fs.readFileSync('ads-engine.js', 'utf8'));
  const engine = window.MinexusAdsEngine;
  engine._detectAdBlocker = () => {};
  engine.init(db);
  const emit = (path, value) => {
    assert.ok(listeners[path], `missing listener ${path}`);
    listeners[path]({ val: () => value });
  };
  return { dom, window, document, engine, emit, observers };
}

function visible(window, element) {
  Object.defineProperty(element, 'offsetParent', { configurable: true, get() { return window.document.body; } });
  Object.defineProperty(element, 'getClientRects', { configurable: true, value() { return [{}]; } });
}

function cleanup(context) {
  if (!context) return;
  context.engine._adSlotElements().forEach(el => context.engine._clearRetryTimer(el));
  context.window.close();
}

test('banner confirmation requires the exact iframe source and unit ID', async t => {
  const context = await boot(t, '<body><div id="adsterraSlot320x50"></div></body>');
  if (!context) return;
  const { window, document, engine, emit } = context;
  try {
    emit('app_config/adToggles', {});
    emit('app_config/adsterra', { key320x50: 'confirmed-key' });
    const slot = document.getElementById('adsterraSlot320x50');
    const frame = slot.querySelector('iframe[data-ad-unit-id]');
    assert.ok(frame);
    assert.equal(slot.dataset.adState, 'pending');
    assert.equal(slot.dataset.adConfirmed, undefined);
    assert.ok(!slot.classList.contains('ad-banner-visible'));
    assert.equal(engine._proofLogsSent, 0);
    assert.equal(slot.style.height, '1px');

    const message = data => new window.MessageEvent('message', {
      data: { source: 'minexus-adsterra', ...data }, source: frame.contentWindow
    });
    window.dispatchEvent(new window.MessageEvent('message', {
      data: { source: 'minexus-adsterra', unitId: frame.dataset.adUnitId }, source: null
    }));
    window.dispatchEvent(message({ unitId: 'another-unit' }));
    assert.equal(slot.dataset.adState, 'pending', 'null/stale messages do not confirm');

    window.dispatchEvent(message({ unitId: frame.dataset.adUnitId }));
    assert.equal(slot.dataset.adState, 'filled');
    assert.equal(slot.dataset.adConfirmed, '1');
    assert.ok(slot.classList.contains('ad-banner-visible'));
    assert.equal(slot.style.height, '50px');
    assert.equal(engine._proofLogsSent, 1);
  } finally { cleanup(context); }
});

test('banner producer ignores placeholders and empty wrappers but confirms real content', async t => {
  const context = await boot(t, '<body><div id="adsterraSlot320x50"></div></body>');
  if (!context) return;
  const { window, document, emit } = context;
  let producerDom;
  const { JSDOM } = await import('jsdom');
  try {
    emit('app_config/adToggles', {});
    emit('app_config/adsterra', { key320x50: 'producer-key' });
    const frame = document.querySelector('iframe[data-ad-unit-id]');
    const sourceDom = new JSDOM(frame.srcdoc);
    const producer = Array.from(sourceDom.window.document.scripts)
      .find(script => script.textContent.includes('function meaningful')).textContent;
    sourceDom.window.close();

    producerDom = new JSDOM('<body></body>', { url: 'https://producer.test/', runScripts: 'outside-only' });
    const messages = [];
    producerDom.window.MutationObserver = undefined;
    producerDom.window.parent = { postMessage: data => messages.push(data) };
    producerDom.window.eval(producer);
    const body = producerDom.window.document.body;
    body.innerHTML = '<div>Advertisement</div><div>Sponsored</div><div>Loading ad</div><ins></ins><svg></svg><canvas></canvas><script>void 0</script><!-- comment -->';
    producerDom.window.__mxAdsterraNotify();
    assert.equal(messages.length, 0, 'labels, scripts, comments and empty elements are not ads');
    body.innerHTML += '<div><span>rendered creative</span></div>';
    producerDom.window.__mxAdsterraNotify();
    assert.equal(messages.length, 1);
    assert.equal(messages[0].source, 'minexus-adsterra');
    assert.equal(messages[0].unitId, frame.dataset.adUnitId);
    producerDom.window.__mxAdsterraNotify();
    assert.equal(messages.length, 1, 'confirmation is sent only once');
  } finally {
    if (producerDom) producerDom.window.close();
    cleanup(context);
  }
});

test('banner producer confirms a late iframe after its load event', async t => {
  const context = await boot(t, '<body><div id="adsterraSlot320x50"></div></body>');
  if (!context) return;
  const { document, emit } = context;
  let producerDom;
  const { JSDOM } = await import('jsdom');
  try {
    emit('app_config/adToggles', {});
    emit('app_config/adsterra', { key320x50: 'late-iframe-key' });
    const frame = document.querySelector('iframe[data-ad-unit-id]');
    const sourceDom = new JSDOM(frame.srcdoc);
    const producer = Array.from(sourceDom.window.document.scripts)
      .find(script => script.textContent.includes('function meaningful')).textContent;
    sourceDom.window.close();

    producerDom = new JSDOM('<body></body>', { url: 'https://producer.test/', runScripts: 'outside-only' });
    const messages = [];
    producerDom.window.parent = { postMessage: data => messages.push(data) };
    producerDom.window.eval(producer);
    const nested = producerDom.window.document.createElement('iframe');
    nested.setAttribute('src', 'https://creative.test/');
    producerDom.window.document.body.appendChild(nested);
    // Fire before the MutationObserver callback installs its target listener.
    // This is the late-insertion race: only a document-level capture listener
    // can still observe the load and confirm the cross-origin creative.
    nested.dispatchEvent(new producerDom.window.Event('load'));
    assert.equal(messages.length, 1, 'the load must be captured without reading frame content');
    await new Promise(resolve => setTimeout(resolve, 20));
    producerDom.window.__mxAdsterraNotify();
    assert.equal(nested.getAttribute('data-mx-loaded'), '1');
    assert.equal(messages.length, 1, 'the late frame load must not lose the confirmation');
    assert.equal(messages[0].unitId, frame.dataset.adUnitId);
  } finally {
    if (producerDom) producerDom.window.close();
    cleanup(context);
  }
});

test('script-only custom slots stay pending until meaningful content arrives', async t => {
  const context = await boot(t, '<body><div id="adSlotHomeTop"></div></body>');
  if (!context) return;
  const { window, document, engine, emit } = context;
  try {
    emit('app_config/adToggles', {});
    emit('app_config/ad_slots', { adSlotHomeTop: '<script src="https://cdn.test/custom.js"></script>' });
    const slot = document.getElementById('adSlotHomeTop');
    assert.equal(slot.dataset.adState, 'pending');
    assert.equal(engine._proofLogsSent, 0);
    const injected = document.createElement('div');
    injected.textContent = 'rendered creative';
    slot.appendChild(injected);
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(slot.dataset.adState, 'filled');
    assert.ok(slot.classList.contains('mx-ad-custom-loaded'));
    assert.equal(engine._proofLogsSent, 1);
  } finally { cleanup(context); }
});

test('duplicate keys are pruned to one size and a released key is reusable', async t => {
  const context = await boot(t, '<body><div id="adsterraSlot320x50"></div><div id="adsterraSlot468x60"></div></body>');
  if (!context) return;
  const { document, engine, emit } = context;
  try {
    emit('app_config/adToggles', {});
    emit('app_config/adsterra', { key320x50: 'shared-key', key468x60: 'shared-key' });
    const first = document.getElementById('adsterraSlot320x50');
    const second = document.getElementById('adsterraSlot468x60');
    assert.ok(first.querySelector('iframe'));
    assert.equal(second.querySelector('iframe'), null, 'a pruned duplicate never mounts a second unit');
    const report = engine.adConfigReport();
    assert.equal(report.duplicateKeys.length, 1);
    assert.equal(report.duplicateKeys[0], 'shared-key');
    // The key is resolved to exactly ONE size before invoke.js runs.
    assert.equal(JSON.stringify(report.droppedUnits), JSON.stringify([{ key: 'shared-key', keptSize: '320x50', droppedSize: '468x60' }]));
    // Releasing the claim still allows another eligible slot to use the key.
    engine._clearSlot(first);
    engine.renderBanner(second, 'shared-key', 320, 50);
    assert.ok(second.querySelector('iframe'), 'released key is reusable');
    assert.equal(document.querySelectorAll('iframe').length, 1);
  } finally { cleanup(context); }
});

test('house fallback survives identical config but retries a changed key', async t => {
  const context = await boot(t, '<body><div id="adsterraSlot320x50"></div></body>', true);
  if (!context) return;
  const { window, document, emit } = context;
  try {
    // The in-house SPONSORED promo is an explicit opt-in (sponsor override).
    emit('app_config/adToggles', { housePromos: true });
    emit('app_config/adsterra', { key320x50: 'fallback-one' });
    const slot = document.getElementById('adsterraSlot320x50');
    assert.equal(window.AdSlotManager.failSlot(slot, 'timeout'), true);
    assert.ok(slot.classList.contains('mx-house-filled'));
    assert.equal(slot.dataset.adState, 'house');
    assert.equal(slot.getAttribute('aria-hidden'), null, 'visible house promo is not hidden from assistive tech');
    assert.equal(slot.style.height, '');
    assert.equal(slot.querySelector('iframe'), null);
    emit('app_config/adsterra', { key320x50: 'fallback-one' });
    assert.ok(slot.classList.contains('mx-house-filled'), 'same snapshot does not replace the promo');
    emit('app_config/adsterra', { key320x50: 'fallback-two' });
    assert.ok(!slot.classList.contains('mx-house-filled'));
    assert.ok(slot.querySelector('iframe'), 'changed key retries the mount');
  } finally { cleanup(context); }
});

test('placeholder and unloaded media do not confirm custom slots', async t => {
  const context = await boot(t, '<body><div id="adSlotHomeTop"></div></body>');
  if (!context) return;
  const { window, document, emit } = context;
  try {
    emit('app_config/adToggles', {});
    emit('app_config/ad_slots', { adSlotHomeTop: '<div><script src="https://cdn.test/x.js"></script><span>Loading ad</span><canvas></canvas><video></video></div>' });
    const slot = document.getElementById('adSlotHomeTop');
    assert.equal(slot.dataset.adState, 'pending');
    const video = slot.querySelector('video');
    Object.defineProperty(video, 'readyState', { configurable: true, value: 2 });
    video.dispatchEvent(new window.Event('loadeddata'));
    assert.equal(slot.dataset.adState, 'filled');
  } finally { cleanup(context); }
});

test('script errors collapse without a manager and use a visible house promo with one', async t => {
  const standalone = await boot(t, '<body><div id="adSlotHomeTop" style="margin:12px"></div></body>');
  if (!standalone) return;
  try {
    const { document, engine, emit } = standalone;
    emit('app_config/adToggles', {});
    emit('app_config/ad_slots', { adSlotHomeTop: '<script src="https://cdn.test/fail.js"></script>' });
    const slot = document.getElementById('adSlotHomeTop');
    const script = slot.querySelector('script');
    engine._scriptFailed(slot, 'custom', script);
    assert.equal(slot.dataset.adState, 'empty');
    assert.equal(slot.style.display, 'none');
    assert.equal(slot.style.margin, '12px', 'the original inline style survives a failed probe');
    assert.ok(!slot.classList.contains('ad-pending'));
    assert.equal(slot.querySelector('script'), null);
  } finally { cleanup(standalone); }

  const managed = await boot(t, '<body><div id="adSlotHomeTop"></div></body>', true);
  if (!managed) return;
  try {
    const { document, engine, emit } = managed;
    emit('app_config/adToggles', {});
    emit('app_config/ad_slots', { adSlotHomeTop: '<script src="https://cdn.test/fail.js"></script>' });
    const slot = document.getElementById('adSlotHomeTop');
    engine._scriptFailed(slot, 'custom', slot.querySelector('script'));
    assert.equal(slot.dataset.adState, 'house');
    assert.ok(slot.classList.contains('mx-house-filled'));
    assert.notEqual(slot.style.display, 'none');
    assert.equal(slot.getAttribute('aria-hidden'), null);
  } finally { cleanup(managed); }
});

test('adblock detection collapses a standalone pending slot', async t => {
  const context = await boot(t, '<body><div id="adSlotHomeTop"></div></body>');
  if (!context) return;
  try {
    const { document, engine, emit } = context;
    emit('app_config/adToggles', {});
    emit('app_config/ad_slots', { adSlotHomeTop: '<script src="https://cdn.test/fail.js"></script>' });
    const slot = document.getElementById('adSlotHomeTop');
    engine._adBlockDetected = true;
    engine._confirmOrRetry(slot, 'custom', null, 0);
    assert.equal(slot.dataset.adState, 'empty');
    assert.equal(slot.style.display, 'none');
    assert.equal(slot.innerHTML, '');
  } finally { cleanup(context); }
});

test('a fixed visible slot can finish its timeout without an offsetParent', async t => {
  const context = await boot(t, '<body><div id="adSlotHomeTop"></div></body>');
  if (!context) return;
  const { window, document, engine, emit } = context;
  try {
    emit('app_config/adToggles', {});
    emit('app_config/ad_slots', { adSlotHomeTop: '<script src="https://cdn.test/x.js"></script>' });
    const slot = document.getElementById('adSlotHomeTop');
    slot.style.display = 'flex';
    Object.defineProperty(slot, 'offsetParent', { configurable: true, get() { return null; } });
    let timeoutCallback;
    const originalSetTimeout = window.setTimeout;
    window.setTimeout = (callback, delay, ...args) => {
      if (delay === 4000) { timeoutCallback = () => callback(...args); return 1; }
      return originalSetTimeout(callback, delay, ...args);
    };
    engine._confirmOrRetry(slot, 'fixed-slot', null, 1);
    assert.equal(typeof timeoutCallback, 'function');
    timeoutCallback();
    assert.equal(slot.dataset.adState, 'empty');
    assert.equal(slot.style.display, 'none');
    window.setTimeout = originalSetTimeout;
  } finally {
    // Keep cleanup safe if an assertion fails before the timer is restored.
    cleanup(context);
  }
});

test('manager never registers Admin textareas as ad containers', async t => {
  const context = await boot(t, '<body><textarea id="adSlotHomeTop"></textarea><div class="ad-banner-slot"></div></body>', true);
  if (!context) return;
  const { window, document } = context;
  try {
    window.AdSlotManager.scan(document);
    const records = [...window.AdSlotManager._registry.values()];
    assert.ok(records.every(record => record.el.tagName !== 'TEXTAREA'));
    assert.equal(document.getElementById('adSlotHomeTop').value, '');
  } finally { cleanup(context); }
});

test('banner srcdoc installs the storage compatibility shim before Adsterra', async t => {
  const context = await boot(t, '<body><div id="adsterraSlot320x50"></div></body>');
  if (!context) return;
  const { document, emit } = context;
  let sourceDom;
  try {
    emit('app_config/adToggles', {});
    emit('app_config/adsterra', { key320x50: 'shim-key' });
    const frame = document.querySelector('iframe[data-ad-unit-id]');
    assert.ok(frame);
    const { JSDOM } = await import('jsdom');
    sourceDom = new JSDOM(frame.srcdoc);
    const scripts = Array.from(sourceDom.window.document.scripts);
    const shimIndex = scripts.findIndex(script => script.textContent.includes('__mxAdStorageShimInstalled'));
    const optionsIndex = scripts.findIndex(script => script.textContent.includes('window.atOptions='));
    const invokeIndex = scripts.findIndex(script => (script.getAttribute('src') || '').includes('bancadeltempoidea.org/22/'));
    assert.ok(shimIndex >= 0, 'the compatibility shim is present');
    assert.ok(optionsIndex > shimIndex, 'storage is ready before atOptions');
    assert.ok(invokeIndex > optionsIndex, 'the provider loader remains last');
    assert.equal(scripts[invokeIndex].getAttribute('src'), 'https://bancadeltempoidea.org/22/shim-key');
    assert.equal(scripts[invokeIndex].getAttribute('data-cfasync'), 'false');
    assert.ok(!scripts[optionsIndex].textContent.includes('var atOptions='), 'the provider receives an assignable window property');
    assert.ok(!frame.getAttribute('sandbox').includes('allow-same-origin'));
  } finally {
    if (sourceDom) sourceDom.window.close();
    cleanup(context);
  }
});

test('storage shim works when opaque-origin APIs throw and leaves native APIs alone', async t => {
  let JSDOM;
  try { ({ JSDOM } = await import('jsdom')); } catch { t.skip('jsdom not installed'); return; }
  const context = await boot(t, '<body><div id="adsterraSlot320x50"></div></body>');
  if (!context) return;
  const { document, emit } = context;
  let sourceDom;
  let deniedDom;
  let nativeDom;
  try {
    emit('app_config/adToggles', {});
    emit('app_config/adsterra', { key320x50: 'shim-key' });
    const frame = document.querySelector('iframe[data-ad-unit-id]');
    sourceDom = new JSDOM(frame.srcdoc);
    const shim = Array.from(sourceDom.window.document.scripts)
      .find(script => script.textContent.includes('__mxAdStorageShimInstalled')).textContent;

    deniedDom = new JSDOM('<body></body>', { url: 'https://ad-frame.test/', runScripts: 'outside-only' });
    const deniedWindow = deniedDom.window;
    const securityError = () => new deniedWindow.DOMException('opaque origin', 'SecurityError');
    Object.defineProperty(deniedWindow.document, 'cookie', {
      configurable: true,
      get() { throw securityError(); },
      set() { throw securityError(); }
    });
    for (const name of ['localStorage', 'sessionStorage']) {
      Object.defineProperty(deniedWindow, name, { configurable: true, get() { throw securityError(); } });
    }
    deniedWindow.eval(shim);
    deniedWindow.document.cookie = 'c1=cap=3; Path=/; SameSite=Lax';
    deniedWindow.document.cookie = 'seen=1; Max-Age=3600';
    assert.equal(deniedWindow.document.cookie, 'c1=cap=3; seen=1');
    deniedWindow.document.cookie = 'c1=gone; Max-Age=0';
    assert.equal(deniedWindow.document.cookie, 'seen=1');
    deniedWindow.localStorage.setItem('cap', '3');
    deniedWindow.sessionStorage.setItem('seen', '1');
    assert.equal(deniedWindow.localStorage.getItem('cap'), '3');
    assert.equal(deniedWindow.sessionStorage.getItem('seen'), '1');
    assert.equal(deniedWindow.localStorage.key(0), 'cap');
    assert.equal(deniedWindow.localStorage.length, 1);
    deniedWindow.localStorage.removeItem('cap');
    assert.equal(deniedWindow.localStorage.getItem('cap'), null);

    // A normal origin keeps its real cookie jar and Storage objects.
    nativeDom = new JSDOM('<body></body>', { url: 'https://reader.test/', runScripts: 'outside-only' });
    const nativeWindow = nativeDom.window;
    const nativeStorage = nativeWindow.localStorage;
    nativeStorage.setItem('real', 'yes');
    nativeWindow.document.cookie = 'real=1';
    nativeWindow.eval(shim);
    assert.equal(nativeWindow.localStorage, nativeStorage);
    assert.equal(nativeWindow.localStorage.getItem('real'), 'yes');
    assert.match(nativeWindow.document.cookie, /real=1/);
  } finally {
    if (sourceDom) sourceDom.window.close();
    if (deniedDom) deniedDom.window.close();
    if (nativeDom) nativeDom.window.close();
    cleanup(context);
  }
});
