import { test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

let JSDOM = null;
try { ({ JSDOM } = await import('jsdom')); } catch { /* optional dev dependency */ }
const test = JSDOM ? nodeTest : (name) => nodeTest(name, (t) => t.skip('jsdom unavailable — run: npm ci'));

const bridgeSource = fs.readFileSync('js/mizanora-ads.js', 'utf8');
const controllerSource = fs.readFileSync('js/ad-controller.js', 'utf8');
const KEY = 'mza_TESTKEY123456';
const HOST = 'https://mizanora.vercel.app';

const PAGE = `
  <div class="mx-adsterra-slot" data-mx-azone="below-hero" data-ad-boundary="1">
    <div class="ad-banner-slot" id="heroBanner" data-ad-formats="970x250,728x90"></div>
  </div>
  <div class="ad-pair" data-mx-azone="home-top" data-ad-boundary="1">
    <div class="ad-slot-adsterra" id="adsterraSlot320x50" style="display:none"></div>
  </div>
  <div class="ad-grid-card mx-grid-ad"><span class="ad-grid-badge">AD</span>
    <div class="ad-grid-frame">
      <div class="ad-banner-slot ad-banner-slot-grid-1" data-ad-grid-slot="1" data-ad-formats="160x300,300x250"></div>
    </div>
  </div>
  <div class="ad-slot-adsterra" id="adsterraSlotNative"></div>
  <div class="ad-banner-slot-native"></div>
  <div class="h-scroll"><div class="ad-banner-slot" id="railSlot"></div></div>
  <div data-mx-azone="music"><div class="ad-banner-slot" id="musicSlot"></div></div>
  <div class="ad-pair" data-ad-boundary="1">
    <div class="ad-banner-slot" id="pairFirst"></div>
    <div class="ad-banner-slot" id="pairSecond"></div>
  </div>
`;

function makeBridge(t, options = {}) {
  const dom = new JSDOM(`<!doctype html><html><head></head><body>${options.body || PAGE}</body></html>`, {
    url: 'https://minexustvs.web.app/',
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  const { window } = dom;
  window.MX_MIZANORA_ADS = Object.assign({
    key: KEY, host: HOST, slotType: 'auto', fillTimeoutMs: 2000, fallbackAdsterra: true
  }, options.config || {});
  if (options.controller) window.MizanflixAdController = options.controller;
  window.eval(bridgeSource);
  const bridge = window.MizanoraAds;
  bridge.init();
  t.after(() => window.close());
  return { dom, window, bridge };
}

function embedScripts(window) {
  return Array.from(window.document.querySelectorAll('script[src*="embed.js"]'));
}

test('the bridge installs one global and loads the Mizanora embed script once', (t) => {
  const { window, bridge } = makeBridge(t);
  assert.equal(window.MizanoraAds, bridge);
  assert.equal(window.MizanoraAds.version, '1.0.0');
  assert.equal(window.MizanflixAdsEngine, undefined);
  const scripts = embedScripts(window);
  assert.equal(scripts.length, 1);
  const url = new URL(scripts[0].src);
  assert.equal(url.origin, HOST);
  assert.equal(url.pathname, '/api/ads/embed.js');
  assert.equal(url.searchParams.get('key'), KEY);
  assert.equal(scripts[0].async, true);
  // The embed must never invent its own top banner on this site.
  assert.equal(window.MZADS.auto, false);
  assert.equal(window.MZADS.key, KEY);
  assert.equal(window.MZADS.rotate, 8000);
});

test('every real mount point is claimed exactly like the Adsterra controller sees it', (t) => {
  const { window, bridge } = makeBridge(t);
  const doc = window.document;
  for (const id of ['heroBanner', 'adsterraSlot320x50', 'pairFirst']) {
    const el = doc.getElementById(id);
    assert.equal(el.getAttribute('data-mz-ads'), 'auto', `${id} is a Mizanora slot`);
    assert.equal(el.getAttribute('data-mz-state'), 'claiming');
    assert.ok(el.classList.contains('mx-mz-slot'));
    assert.ok(el.classList.contains('ad-banner-visible'), `${id} is shown by the shared lifecycle CSS`);
    assert.equal(el.getAttribute('data-mz-skip'), null);
  }
  const grid = doc.querySelector('.ad-banner-slot-grid-1');
  assert.equal(grid.getAttribute('data-mz-ads'), 'auto');
  // hero + home-top + grid + one of the duplicate pair + the music zone
  // (no placement policy configured in this test, so every zone is allowed).
  assert.equal(doc.getElementById('musicSlot').getAttribute('data-mz-ads'), 'auto');
  assert.equal(bridge.report().length, 5);
});

test('retired, native, rail and zone-disabled mounts are never claimed', (t) => {
  const { window, bridge } = makeBridge(t, {
    controller: { getPlacementConfig: () => ({ zones: { music: false } }) }
  });
  const doc = window.document;
  for (const id of ['adsterraSlotNative', 'railSlot', 'musicSlot']) {
    const el = doc.getElementById(id);
    assert.equal(el.getAttribute('data-mz-ads'), null, `${id} stays Adsterra inventory`);
    assert.ok(!el.classList.contains('mx-mz-slot'));
  }
  assert.equal(doc.querySelector('.ad-banner-slot-native').getAttribute('data-mz-ads'), null);
  assert.equal(doc.getElementById('pairSecond').getAttribute('data-mz-ads'), null, 'one ad per boundary');
  assert.equal(bridge.report().length, 4);
});

test('a claimed slot is unregistered from the Adsterra frame controller', (t) => {
  const unregistered = [];
  const { window } = makeBridge(t, {
    controller: {
      unregister: (el) => unregistered.push(el.id || el.className),
      scan: () => {},
      getPlacementConfig: () => ({})
    }
  });
  assert.ok(unregistered.includes('heroBanner'));
  assert.ok(unregistered.includes('adsterraSlot320x50'));
  assert.equal(window.document.getElementById('adsterraSlotNative').getAttribute('data-mz-ads'), null);
});

test('a rendered creative confirms the fill', (t) => {
  const { window, bridge } = makeBridge(t);
  const el = window.document.getElementById('heroBanner');
  const creative = window.document.createElement('a');
  creative.className = 'mza-creative mza-anim-pop';
  creative.textContent = 'Sponsored';
  el.appendChild(creative);
  // jsdom delivers MutationObserver records on a microtask/task tick.
  return new Promise((resolve) => setTimeout(resolve, 0)).then(() => {
    assert.equal(el.getAttribute('data-mz-state'), 'filled');
    assert.equal(el.getAttribute('data-mz-filled'), '1');
    assert.equal(bridge.report().find((row) => row.id === 'heroBanner').state, 'filled');
    assert.equal(bridge.providerReport().filledSlots, 1);
  });
});

test('an empty slot is released back to Adsterra and not claimed again', async (t) => {
  const scanned = [];
  const { window, bridge } = makeBridge(t, {
    controller: {
      unregister: () => {},
      scan: (el) => { if (el) scanned.push(el.id || 'scanned-scope'); },
      getPlacementConfig: () => ({})
    }
  });
  const el = window.document.getElementById('heroBanner');
  assert.equal(el.getAttribute('data-mz-ads'), 'auto');
  // The embed cannot load inside jsdom, so arm the timers the way the script
  // load event would and let the fill timeout expire.
  bridge._embedArmed = true;
  bridge._armAll();
  await new Promise((resolve) => setTimeout(resolve, 2300));
  assert.equal(el.getAttribute('data-mz-ads'), null, 'slot is handed back');
  assert.equal(el.getAttribute('data-mz-state'), null);
  assert.equal(el.getAttribute('data-mz-skip'), '1', 'a failed slot is not retried in a loop');
  assert.equal(el.getAttribute('data-mz-fallback'), 'fallback');
  assert.ok(!el.classList.contains('mx-mz-slot'));
  assert.ok(!el.classList.contains('ad-banner-visible'));
  assert.ok(scanned.includes('heroBanner'), 'Adsterra gets the slot back');
  // Every other claimed slot timed out too, so the bridge keeps no records at
  // all and the whole inventory falls back to Adsterra.
  assert.equal(bridge.report().length, 0);
  bridge.refresh();
  assert.equal(el.getAttribute('data-mz-ads'), null, 'a later scan does not re-claim a released slot');
});

test('refresh({retry:true}) clears previous failures', (t) => {
  const { window, bridge } = makeBridge(t);
  const el = window.document.getElementById('heroBanner');
  el.setAttribute('data-mz-skip', '1');
  bridge.refresh({ retry: true });
  assert.equal(el.getAttribute('data-mz-skip'), null);
  assert.equal(el.getAttribute('data-mz-ads'), 'auto');
});

test('the bridge can be switched off without touching Adsterra', (t) => {
  const scanned = [];
  const { window, bridge } = makeBridge(t, {
    config: { enabled: false },
    controller: { unregister: () => {}, scan: (el) => scanned.push(el), getPlacementConfig: () => ({}) }
  });
  assert.equal(window.document.querySelectorAll('[data-mz-ads]').length, 0);
  assert.equal(embedScripts(window).length, 0, 'no third-party script when disabled');
  assert.equal(bridge.report().length, 0);
  assert.equal(bridge.providerReport().primary, 'none');
  assert.equal(scanned.length, 0);
});

test('disable() releases every claimed slot', (t) => {
  const { window, bridge } = makeBridge(t);
  assert.ok(bridge.report().length > 0);
  bridge.disable();
  assert.equal(window.document.querySelectorAll('[data-mz-ads]').length, 0);
  assert.equal(bridge.report().length, 0);
});

test('the admin control room is not public inventory unless previewed', (t) => {
  for (const [path, expected] of [['/admin.html', 0], ['/admin', 0], ['/admin.html?mzads=1', 1], ['/', 1]]) {
    const dom = new JSDOM(`<!doctype html><html><body><div class="ad-banner-slot"></div></body></html>`, {
      url: `https://minexustvs.web.app${path}`, runScripts: 'outside-only', pretendToBeVisual: true
    });
    const { window } = dom;
    window.MX_MIZANORA_ADS = { key: KEY, host: HOST };
    window.eval(bridgeSource);
    window.MizanoraAds.init();
    const claimed = window.document.querySelectorAll('[data-mz-ads]').length;
    assert.equal(claimed, expected, `${path} claim count`);
    window.close();
  }
});

test('the Adsterra controller never registers or mounts a Mizanora-owned slot', (t) => {
  const dom = new JSDOM(`<!doctype html><html><body>
    <div class="ad-banner-slot-320x50" id="mizanoraOwned"></div>
    <div class="h-scroll"><div class="ad-banner-slot-320x50" id="adsterraOnly"></div></div>
  </body></html>`, {
    url: 'https://minexustvs.web.app/', runScripts: 'outside-only', pretendToBeVisual: true
  });
  const { window } = dom;
  window.IntersectionObserver = undefined;
  window.eval(controllerSource);
  const controller = window.MizanflixAdController;
  controller.init();
  controller.configure({
    adsterra: { key320x50: '0a6d2096c22915f0f992169cd34920ea' },
    toggles: { adsterraBanners: true }, density: 'high', placement: {}
  });
  window.MX_MIZANORA_ADS = { key: KEY, host: HOST };
  window.eval(bridgeSource);
  const bridge = window.MizanoraAds;
  bridge.init();
  const owned = window.document.getElementById('mizanoraOwned');
  assert.equal(owned.getAttribute('data-mz-ads'), 'auto');
  assert.equal(controller._records.has(owned), false, 'Mizanora slot is not an Adsterra record');
  assert.equal(controller.register(owned), null, 'register() refuses a claimed slot');
  // A rail mount point is not Mizanora inventory, so it stays with Adsterra.
  const adsterraSlot = window.document.getElementById('adsterraOnly');
  assert.equal(adsterraSlot.getAttribute('data-mz-ads'), null);
  assert.ok(controller._records.has(adsterraSlot), 'the rail slot still belongs to Adsterra');
  controller._sync();
  assert.equal(owned.querySelector('iframe'), null, 'no Adsterra frame inside a Mizanora slot');
  assert.equal(controller.slotReport().some((row) => row.id === 'mizanoraOwned'), false);
  window.close();
});

test('a slot in an inactive view is armed only when it comes on screen', (t) => {
  const dom = new JSDOM('<!doctype html><html><body><div class="ad-banner-slot" id="lateSlot"></div></body></html>', {
    url: 'https://minexustvs.web.app/', runScripts: 'outside-only', pretendToBeVisual: true
  });
  const { window } = dom;
  const observed = [];
  let notify = null;
  window.IntersectionObserver = class {
    constructor(callback) { notify = callback; }
    observe(el) { observed.push(el); }
    unobserve() {}
    disconnect() {}
  };
  window.MX_MIZANORA_ADS = { key: KEY, host: HOST };
  window.eval(bridgeSource);
  const bridge = window.MizanoraAds;
  bridge.init();
  const el = window.document.getElementById('lateSlot');
  const record = bridge._records.get(el);
  assert.equal(el.getAttribute('data-mz-ads'), 'auto');
  assert.equal(observed.length, 1, 'an off-screen slot is watched, not timed out');
  window.document.querySelector('script[src*="embed.js"]').dispatchEvent(new window.Event('load'));
  assert.equal(record.timer, null, 'no fill timeout before the slot is near the viewport');
  notify([{ target: el, isIntersecting: true }]);
  assert.equal(record.nearViewport, true);
  assert.ok(record.timer, 'the fill timeout starts on intersection');
  window.close();
});

test('the embed load event arms fill timeouts and the error event releases inventory', (t) => {
  const scanned = [];
  const { window, bridge } = makeBridge(t, {
    controller: { unregister: () => {}, scan: (el) => scanned.push(el.id || 'scope'), getPlacementConfig: () => ({}) }
  });
  const script = embedScripts(window)[0];
  script.dispatchEvent(new window.Event('load'));
  assert.equal(bridge._embedArmed, true);
  const record = bridge._records.get(window.document.getElementById('heroBanner'));
  assert.ok(record.timer, 'a claimed slot now has a fill timeout');
  // A script that cannot load must hand the whole inventory back to Adsterra.
  script.dispatchEvent(new window.Event('error'));
  assert.equal(bridge._embedFailed, true);
  assert.equal(window.document.querySelectorAll('[data-mz-ads]').length, 0);
  assert.ok(scanned.includes('heroBanner'));
});

test('per-slot slot types and RTDB config changes are applied', (t) => {
  const { window, bridge } = makeBridge(t, {
    body: '<div class="ad-pair" data-mz-type="product"><div class="ad-banner-slot" id="typedSlot"></div></div>',
    controller: { unregister: () => {}, scan: () => {}, getPlacementConfig: () => ({}) }
  });
  assert.equal(window.document.getElementById('typedSlot').getAttribute('data-mz-ads'), 'product');
  assert.equal(embedScripts(window).length, 1);
  bridge.setConfig({ key: 'mza_ROTATED998877', slotType: 'banner' });
  const scripts = embedScripts(window);
  assert.equal(scripts.length, 1, 'the old embed script is replaced, never duplicated');
  assert.equal(new URL(scripts[0].src).searchParams.get('key'), 'mza_ROTATED998877');
  const slot = window.document.getElementById('typedSlot');
  assert.equal(slot.getAttribute('data-mz-ads'), 'product', 'an explicit data-mz-type still wins');
  assert.equal(bridge.config().key, 'mza_…8877');
});

test('every advertising page loads the bridge and its stylesheet', () => {
  const pages = ['index.html', 'admin.html', 'contact.html', 'disclaimer.html', 'dmca.html', 'privacy-policy.html', 'terms-of-service.html',
    ...fs.readdirSync('blog').filter((name) => name.endsWith('.html')).map((name) => `blog/${name}`)];
  let withAds = 0;
  for (const page of pages) {
    const html = fs.readFileSync(page, 'utf8');
    if (!html.includes('/js/ad-controller.js')) continue;
    withAds += 1;
    assert.ok(html.includes('/js/mizanora-ads.js'), `${page} loads the Mizanora bridge`);
    assert.ok(html.includes('/css/mizanora-ads.css'), `${page} loads the Mizanora slot layout`);
    const cssIndex = html.indexOf('/css/ad-slot-states.css');
    assert.ok(cssIndex > -1 && html.indexOf('/css/mizanora-ads.css') > cssIndex, `${page} loads Mizanora CSS after the lifecycle CSS`);
    assert.ok(html.indexOf('/js/mizanora-ads.js') > html.indexOf('/js/ad-controller.js'), `${page} loads the bridge after the controller`);
  }
  assert.ok(withAds >= 14, `advertising pages found: ${withAds}`);
});

test('the integration is documented and the firebase build ships the new assets', () => {
  const doc = fs.readFileSync('MIZANORA_ADS.md', 'utf8');
  assert.ok(doc.includes('app_config/mizanoraAds'));
  assert.ok(doc.includes('data-mz-ads'));
  const build = fs.readFileSync('scripts/build-firebase.mjs', 'utf8');
  assert.ok(build.includes("'js'") && build.includes("'css'"), 'js/ and css/ are copied to firebase-dist');
  const css = fs.readFileSync('css/mizanora-ads.css', 'utf8');
  assert.ok(css.includes('.mx-mz-slot'));
  assert.ok(css.includes('.mza-creative'));
});
