import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('ad engine isolates banners, deduplicates scripts, and cleans off/on immediately', async (t) => {
  let JSDOM;
  try { ({ JSDOM } = await import('jsdom')); } catch { t.skip('jsdom not installed — run: npm i -D jsdom'); return; }
  const dom = new JSDOM(`<!doctype html><body>
    <div id="adsterraSlot320x50"></div>
    <div id="adsterraSlot468x60"></div>
    <div id="adsterraSlotNative"></div>
    <div id="adSlotHomeTop"></div>
  </body>`, { url: 'https://ads.test/', runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  const { document } = window;
  window.IntersectionObserver = class { observe() {} unobserve() {} };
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
  const emit = (path, value) => {
    assert.ok(listeners[path], `missing listener for ${path}`);
    listeners[path]({ val: () => value });
  };
  const scripts = () => Array.from(document.querySelectorAll('script'));
  const scriptSources = () => scripts().map(script => script.getAttribute('src') || '').filter(Boolean).sort();
  try {
    window.eval(fs.readFileSync('ads-engine.js', 'utf8'));
    const engine = window.MinexusAdsEngine;
    engine._detectAdBlocker = () => {};
    engine.init(db);
    emit('app_config/adToggles', {});
    emit('app_config/adsterra', {
      key320x50: 'banner-a', key468x60: 'banner-b',
      nativeScriptSrc: 'https://cdn.test/native.js',
      socialBarScriptSrc: 'https://cdn.test/social.js'
    });
    emit('app_config/ad_slots', {
      adSlotHomeTop: '<div>custom</div><script src="https://cdn.test/custom.js"></script>'
    });
    emit('app_config/monetag', {
      vignetteZone: '111',
      ippRaw: '<script src="https://cdn.test/ipp.js"></script>'
    });

    const frames = Array.from(document.querySelectorAll('iframe'));
    assert.equal(frames.length, 2);
    assert.match(frames[0].srcdoc, /banner-a/);
    assert.match(frames[1].srcdoc, /banner-b/);
    assert.notEqual(frames[0].srcdoc, frames[1].srcdoc);
    const initialSources = scriptSources();
    // Adsterra is the SOLE provider here (its units are configured and no
    // second provider was opted into), so the Monetag IPP/sdk and the
    // third-party custom slot never execute — that was the non-Adsterra bleed.
    for (const source of ['https://cdn.test/native.js', 'https://cdn.test/social.js']) {
      assert.equal(initialSources.filter(value => value === source).length, 1, source);
    }
    for (const source of ['https://cdn.test/custom.js', 'https://cdn.test/ipp.js', 'https://libtl.com/sdk.js']) {
      assert.equal(initialSources.filter(value => value === source).length, 0, source + ' must not load in Adsterra-only mode');
    }
    assert.equal(document.getElementById('adSlotHomeTop').style.display, 'none');

    // Repeated Firebase snapshots must not stack any executable tags.
    emit('app_config/adsterra', {
      key320x50: 'banner-a', key468x60: 'banner-b',
      nativeScriptSrc: 'https://cdn.test/native.js',
      socialBarScriptSrc: 'https://cdn.test/social.js'
    });
    emit('app_config/ad_slots', { adSlotHomeTop: '<div>custom</div><script src="https://cdn.test/custom.js"></script>' });
    emit('app_config/monetag', { vignetteZone: '111', ippRaw: '<script src="https://cdn.test/ipp.js"></script>' });
    assert.deepEqual(scriptSources(), initialSources);
    assert.equal(document.querySelectorAll('iframe').length, 2);

    // Changed config replaces the old unit instead of accumulating a second one.
    emit('app_config/adsterra', {
      key320x50: 'banner-new', key468x60: 'banner-b',
      nativeScriptSrc: 'https://cdn.test/native-new.js',
      socialBarScriptSrc: 'https://cdn.test/social-new.js'
    });
    assert.equal(document.querySelectorAll('iframe').length, 2);
    assert.ok(scriptSources().includes('https://cdn.test/native-new.js'));
    assert.ok(scriptSources().includes('https://cdn.test/social-new.js'));
    assert.ok(!scriptSources().includes('https://cdn.test/native.js'));
    assert.ok(!scriptSources().includes('https://cdn.test/social.js'));

    // An explicit multi-provider opt-in restores the custom slot, and unsafe
    // script URLs are still removed rather than becoming empty src tags.
    emit('app_config/adToggles', { allowMultiProvider: true });
    emit('app_config/ad_slots', {
      adSlotHomeTop: '<div>custom</div><script src="https://cdn.test/custom-safe.js"></script><script src="javascript:alert(1)"></script>'
    });
    assert.ok(scriptSources().includes('https://cdn.test/custom-safe.js'));
    assert.ok(!scriptSources().some(source => source.startsWith('javascript:')));
    assert.ok(!scriptSources().includes(''));

    emit('app_config/adToggles', {
      adsterraBanners: false, adsterraNative: false, adsterraSocialBar: false,
      customSlots: false, monetag: false
    });
    assert.equal(document.querySelectorAll('iframe, script').length, 0, 'toggle off removes all ad executables');
    assert.equal(document.getElementById('adSlotHomeTop').innerHTML, '');
    assert.equal(document.getElementById('adSlotHomeTop').style.display, 'none');

    emit('app_config/adToggles', { allowMultiProvider: true });
    assert.equal(document.querySelectorAll('iframe').length, 2, 'toggle on restores both banners');
    assert.equal(scripts().filter(script => script.getAttribute('src') === 'https://cdn.test/custom-safe.js').length, 1);
    assert.equal(scripts().filter(script => script.getAttribute('src') === 'https://cdn.test/native-new.js').length, 1);
    assert.equal(scripts().filter(script => script.getAttribute('src') === 'https://cdn.test/social-new.js').length, 1);
    assert.equal(document.getElementById('adSlotHomeTop').style.display, 'flex');

    // Back to the enforced default: the custom slot is purged again while the
    // Adsterra units keep running.
    emit('app_config/adToggles', {});
    assert.ok(!scriptSources().includes('https://cdn.test/custom-safe.js'));
    assert.equal(document.getElementById('adSlotHomeTop').style.display, 'none');
    assert.equal(document.querySelectorAll('iframe').length, 2);
  } finally {
    window.close();
  }
});

test('ad formats and Monetag kinds fail closed without cross-format side effects', async (t) => {
  let JSDOM;
  try { ({ JSDOM } = await import('jsdom')); } catch { t.skip('jsdom not installed — run: npm i -D jsdom'); return; }
  const dom = new JSDOM(`<!doctype html><body>
    <div id="adsterraSlot320x50"></div>
    <div id="adsterraSlotNative"></div>
    <div id="adSlotHomeTop"></div>
  </body>`, { url: 'https://ads.test/', runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  const { document } = window;
  window.IntersectionObserver = class { observe() {} unobserve() {} };
  window.MutationObserver = class { observe() {} disconnect() {} };
  try {
    window.eval(fs.readFileSync('ads-engine.js', 'utf8'));
    const engine = window.MinexusAdsEngine;
    engine._detectAdBlocker = () => {};
    engine._lastMonetagConfig = {};
    engine._monetagConfigLoaded = true;
    engine._syncMonetag();
    assert.equal(document.querySelectorAll('script[data-monetag-zone], script[data-monetag-kind], [data-monetag-raw]').length, 0,
      'empty Monetag config never activates implicit production zones');

    engine._lastMonetagConfig = { vignetteZone: '111', ippZone: '222' };
    engine._syncMonetag();
    assert.equal(document.querySelectorAll('script[data-monetag-zone]').length, 2);
    engine._lastMonetagConfig = { ...engine._lastMonetagConfig, ippDisabled: true };
    engine._syncMonetag();
    const remainingZones = Array.from(document.querySelectorAll('script[data-monetag-zone]')).map(s => s.dataset.monetagZone);
    assert.deepEqual(remainingZones, ['111'], 'disabling IPP leaves vignette untouched');

    engine._adsterraConfig = { key320x50: 'banner-a', nativeScriptSrc: 'https://cdn.test/native.js' };
    engine._lastNativeScriptSrc = 'https://cdn.test/native.js';
    engine._lastCustomSlots = { adSlotHomeTop: '<span>custom</span>' };
    // Adsterra-only by default: the custom slot is bypassed...
    engine._toggles = { adsterraNative: false };
    engine._syncAdsterra();
    engine._syncCustomSlots();
    assert.equal(document.getElementById('adsterraSlotNative').innerHTML, '');
    assert.equal(document.getElementById('adsterraSlot320x50').querySelectorAll('iframe').length, 1,
      'native off does not disable banners');
    assert.equal(document.querySelector('#adSlotHomeTop span'), null,
      'third-party slot is bypassed while Adsterra is the sole provider');

    // ...and returns only when the Admin opts into a second provider.
    engine._toggles = { adsterraNative: false, allowMultiProvider: true };
    engine._syncCustomSlots();
    assert.equal(document.querySelector('#adSlotHomeTop span').textContent, 'custom',
      'opt-in multi-provider mode restores custom slots');

    engine._toggles = { adsterraNative: false, adsterraBanners: false, customSlots: false, allowMultiProvider: true };
    engine._syncAdsterra();
    engine._syncCustomSlots();
    assert.equal(document.querySelectorAll('iframe').length, 0);
    assert.equal(document.getElementById('adSlotHomeTop').innerHTML, '');
    assert.equal(document.getElementById('adsterraSlotNative').style.display, 'none');
  } finally {
    window.close();
  }
});
