import { test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

let JSDOM = null;
try { ({ JSDOM } = await import('jsdom')); } catch { /* optional dev dependency */ }
const test = JSDOM ? nodeTest : (name) => nodeTest(name, (t) => t.skip('jsdom unavailable — run: npm ci'));
const source = fs.readFileSync('js/ad-controller.js', 'utf8');
const KEY = '0a6d2096c22915f0f992169cd34920ea';

function makeController(t, body = '<div class="ad-banner-slot-320x50"></div>') {
  const dom = new JSDOM(`<!doctype html><html><body>${body}</body></html>`, {
    url: 'https://minexustvs.web.app/', runScripts: 'outside-only', pretendToBeVisual: true
  });
  const { window } = dom;
  // The fallback path is deterministic in jsdom. Browser tests exercise the
  // IntersectionObserver path separately through the public scan/refresh API.
  window.IntersectionObserver = undefined;
  window.eval(source);
  const controller = window.MizanflixAdController;
  controller.init();
  controller.configure({
    adsterra: { key320x50: KEY, key468x60: '11111111111111111111111111111111', key300x250: '22222222222222222222222222222222' },
    toggles: { adsterraBanners: true }, density: 'high', placement: {}
  });
  t.after(() => window.close());
  return { dom, window, controller };
}

function mount(controller, el) {
  const record = controller.register(el);
  record.nearViewport = true;
  controller._mount(record);
  return record;
}

function message(window, record, overrides = {}) {
  const data = {
    source: 'mizanflix-adsterra-v2',
    unitId: record.frame.getAttribute('data-ad-unit-id'),
    token: record.token,
    type: 'filled',
    ...overrides
  };
  window.dispatchEvent(new window.MessageEvent('message', {
    data, origin: overrides.origin || window.location.origin, source: overrides.source || record.frame.contentWindow
  }));
}

test('new controller is the only runtime global and init is idempotent', (t) => {
  const { window, controller } = makeController(t);
  assert.equal(window.MizanflixAdController, controller);
  assert.equal(window.MizanflixAdsEngine, undefined);
  assert.equal(window.AdSlotManager, undefined);
  assert.equal(window.AdsterraSlot, undefined);
  assert.equal(controller.init(), controller);
});

test('scan discovers banners but retires custom, native and admin form mounts', (t) => {
  const { window, controller } = makeController(t, `
    <div class="ad-banner-slot-320x50" id="banner"></div>
    <div class="ad-slot" id="adSlotPlayer"></div>
    <div class="ad-slot-adsterra" id="adsterraSlotNative"></div>
    <textarea id="adSlotHomeTop"></textarea>
    <div class="ad-banner-slot-native"></div>
  `);
  controller.scan(window.document);
  assert.equal(controller._records.size, 1);
  assert.equal(controller.register(window.document.getElementById('banner')), controller._records.get(window.document.getElementById('banner')));
  assert.equal(controller.register(window.document.getElementById('adSlotPlayer')), null);
  assert.equal(controller.register(window.document.getElementById('adsterraSlotNative')), null);
});

test('mount uses a real same-origin frame URL with correlated token and no srcdoc', (t) => {
  const { window, controller } = makeController(t);
  const record = mount(controller, window.document.querySelector('.ad-banner-slot-320x50'));
  const frame = record.frame;
  assert.ok(frame);
  assert.equal(frame.getAttribute('srcdoc'), null);
  const url = new URL(frame.src);
  assert.equal(url.origin, window.location.origin);
  assert.equal(url.pathname, '/ad-frame.html');
  assert.equal(url.searchParams.get('key'), KEY);
  assert.equal(url.searchParams.get('width'), '320');
  assert.equal(url.searchParams.get('height'), '50');
  assert.ok(url.searchParams.get('unit'));
  assert.ok(url.searchParams.get('token'));
  assert.equal(frame.getAttribute('referrerpolicy'), 'strict-origin-when-cross-origin');
  const sandbox = frame.getAttribute('sandbox') || '';
  assert.ok(sandbox.includes('allow-same-origin'), 'publisher referrer requires a real origin');
  assert.ok(!sandbox.includes('allow-popups'), 'advertising frames cannot open pop-under windows');
  assert.ok(!sandbox.includes('allow-top-navigation'), 'advertising frames cannot redirect the top page');
  assert.equal(record.el.getAttribute('data-ad-state'), 'loading');
  assert.ok(record.el.classList.contains('ad-banner-visible'));
});

test('only the exact frame, origin, unit and token can confirm a fill', (t) => {
  const { window, controller } = makeController(t);
  const record = mount(controller, window.document.querySelector('.ad-banner-slot-320x50'));
  message(window, record, { token: 'wrong-token' });
  message(window, record, { origin: 'https://attacker.test' });
  message(window, record, { source: window });
  assert.equal(record.state, 'loading');
  message(window, record);
  assert.equal(record.state, 'filled');
  assert.equal(record.el.getAttribute('data-ad-state'), 'filled');
  assert.equal(record.el.getAttribute('data-ad-confirmed'), '1');
  assert.equal(controller.slotReport()[0].state, 'filled');
  assert.equal(controller._unitRecords.size, 1);
});

test('a stale message cannot confirm a replacement frame', (t) => {
  const { window, controller } = makeController(t);
  const el = window.document.querySelector('.ad-banner-slot-320x50');
  const first = mount(controller, el);
  const oldToken = first.token;
  const oldUnit = first.frame.getAttribute('data-ad-unit-id');
  const oldSource = first.frame.contentWindow;
  controller._unmount(first);
  const second = mount(controller, el);
  window.dispatchEvent(new window.MessageEvent('message', {
    data: { source: 'mizanflix-adsterra-v2', unitId: oldUnit, token: oldToken, type: 'filled' },
    origin: window.location.origin, source: oldSource
  }));
  assert.equal(second.state, 'loading');
  assert.notEqual(second.frame.getAttribute('data-ad-unit-id'), oldUnit);
  message(window, second);
  assert.equal(second.state, 'filled');
});

test('density and same-key caps are enforced without mounting duplicate frames', (t) => {
  const { window, controller } = makeController(t, `
    <div class="ad-banner-slot-320x50" id="a"></div>
    <div class="ad-banner-slot-320x50" id="b"></div>
    <div class="ad-banner-slot-320x50" id="c"></div>
  `);
  controller.setDensity('low');
  const records = [...window.document.querySelectorAll('.ad-banner-slot-320x50')].map((el) => {
    const record = controller.register(el); record.nearViewport = true; return record;
  });
  records.forEach((record) => controller._mount(record));
  assert.equal(controller._mounted.size, 2);
  assert.equal(records.filter((record) => record.frame).length, 2);
  assert.equal(controller._mountedRecords().filter((record) => record.key === KEY).length, 2);
});

test('disabling banners removes executable frames and configuration can remount them', (t) => {
  const { window, controller } = makeController(t);
  const el = window.document.querySelector('.ad-banner-slot-320x50');
  const record = mount(controller, el);
  controller.configure({ adsterra: { key320x50: KEY }, toggles: { adsterraBanners: false }, density: 'high' });
  controller._sync();
  assert.equal(el.querySelector('iframe'), null);
  assert.equal(record.state, 'disabled');
  controller.configure({ adsterra: { key320x50: KEY }, toggles: { adsterraBanners: true }, density: 'high' });
  record.nearViewport = true;
  controller._mount(record);
  assert.ok(el.querySelector('iframe'));
});

test('a timed-out frame stays collapsed until configuration or rotation explicitly retries it', (t) => {
  const { window, controller } = makeController(t);
  const el = window.document.querySelector('.ad-banner-slot-320x50');
  const record = mount(controller, el);
  controller._fail(record, 'timeout');
  assert.equal(record.retryBlocked, true);
  assert.equal(el.querySelector('iframe'), null);
  controller._sync();
  assert.equal(el.querySelector('iframe'), null, 'sync does not create a retry fork');
  controller.testRotation();
  controller._sync();
  assert.ok(el.querySelector('iframe'), 'an explicit rotation retries the slot');
  controller._unmount(record);
});

test('slot report masks keys and exposes the real frame for diagnostics', (t) => {
  const { window, controller } = makeController(t);
  const record = mount(controller, window.document.querySelector('.ad-banner-slot-320x50'));
  const row = controller.slotReport()[0];
  assert.equal(row.state, 'loading');
  assert.ok(row.key.includes('…'));
  assert.ok(!row.key.includes(KEY));
  assert.ok(row.frame.startsWith('/ad-frame.html?'));
  assert.equal(controller.providerReport().adsterraNative, false);
  assert.equal(controller.providerReport().monetag, false);
  assert.ok(controller.providerReport().retired.includes('srcdoc'));
  controller._unmount(record);
});

test('retired runtime files are absent and the Firebase build includes the new frame', () => {
  for (const file of ['ads-engine.js', 'js/ad-slot-manager.js', 'js/adsterra-slot.js']) {
    assert.equal(fs.existsSync(file), false, `${file} must be retired`);
  }
  const build = fs.readFileSync('scripts/build-firebase.mjs', 'utf8');
  assert.ok(build.includes("'ad-frame.html'"));
  assert.ok(!build.includes("'ads-engine.js'"));
});

test('pages with advertising use the new controller and none load retired runtime files', () => {
  const pages = ['index.html', 'admin.html', 'contact.html', 'disclaimer.html', 'dmca.html', 'privacy-policy.html', 'terms-of-service.html', ...fs.readdirSync('blog').filter((name) => name.endsWith('.html')).map((name) => `blog/${name}`)];
  for (const page of pages) {
    const html = fs.readFileSync(page, 'utf8');
    assert.ok(!html.includes('<script src="/ads-engine.js'), `${page} has no old engine script`);
    assert.ok(!html.includes('<script src="/js/ad-slot-manager.js'), `${page} has no old manager script`);
    assert.ok(!html.includes('<script src="/js/adsterra-slot.js'), `${page} has no old component script`);
    assert.ok(!html.includes('window.MizanflixAdsEngine'), `${page} has no old global`);
    if (html.includes('/js/ad-controller.js')) {
      assert.ok(html.includes('MizanflixAdController.init'), `${page} initializes the new controller`);
    }
  }
  assert.ok(pages.some((page) => fs.readFileSync(page, 'utf8').includes('/js/ad-controller.js')));
});

test('hidden slots get a real observation probe before intersection mounting', (t) => {
  const dom = new JSDOM('<!doctype html><body><div class="ad-banner-slot" style="display:none"></div></body>', {
    url: 'https://minexustvs.web.app/', runScripts: 'outside-only', pretendToBeVisual: true
  });
  const { window } = dom;
  let intersectionCallback;
  const observed = [];
  window.IntersectionObserver = class {
    constructor(callback) { intersectionCallback = callback; }
    observe(el) { observed.push(el); }
    unobserve() {}
  };
  window.eval(source);
  const controller = window.MizanflixAdController;
  controller.init();
  controller.configure({ adsterra: { key320x50: KEY }, toggles: { adsterraBanners: true }, density: 'high', placement: {} });
  controller._sync();
  const el = window.document.querySelector('.ad-banner-slot');
  const record = controller._records.get(el);
  assert.equal(record.state, 'observing');
  assert.equal(el.style.display, 'flex');
  assert.equal(el.style.getPropertyPriority('display'), 'important');
  assert.equal(observed.length, 1);
  intersectionCallback([{ target: el, isIntersecting: true }]);
  assert.equal(record.state, 'loading');
  assert.ok(record.frame);
  assert.ok(el.classList.contains('ad-banner-visible'));
  t.after(() => window.close());
});

test('placement zones disable and re-enable their mounted frames', (t) => {
  const { window, controller } = makeController(t, '<div data-mx-azone="home-top"><div class="ad-banner-slot-320x50"></div></div>');
  const el = window.document.querySelector('.ad-banner-slot-320x50');
  const record = controller.register(el);
  record.nearViewport = true;
  controller.configure({ placement: { zones: { 'home-top': false } } });
  controller._sync();
  assert.equal(record.frame, null);
  assert.equal(el.closest('[data-mx-azone]').getAttribute('data-ad-disabled'), '1');
  controller.configure({ placement: { zones: { 'home-top': true } } });
  record.nearViewport = true;
  controller._sync();
  assert.ok(record.frame);
});

test('card ribbon cadence follows placement config and collapses when disabled', (t) => {
  const { window, controller } = makeController(t, '<div class="grid" id="ribbon-grid"><div class="card">1</div><div class="card">2</div><div class="card">3</div><div class="card">4</div><div class="card">5</div></div>');
  controller.configure({ placement: { ribbonInterval: 2, zones: { 'card-ribbon': true } } });
  controller._sync();
  assert.equal(window.document.querySelectorAll('[data-mx-card-ribbon]').length, 2);
  controller.configure({ placement: { ribbonInterval: 2, zones: { 'card-ribbon': false } } });
  controller._sync();
  assert.equal(window.document.querySelectorAll('[data-mx-card-ribbon]').length, 0);
});

test('boundary and player caps keep only one creative in each competing zone', (t) => {
  const { window, controller } = makeController(t, `
    <div class="ad-pair"><div class="ad-banner-slot-320x50" id="first"></div><div class="ad-banner-slot-320x50" id="second"></div></div>
    <div id="viewPlayer" class="view active"><div class="ad-banner-slot-320x50 mx-ad-slot-watch" id="player-a"></div><div class="ad-banner-slot-320x50 mx-ad-slot-watch" id="player-b"></div></div>
  `);
  const records = [...window.document.querySelectorAll('.ad-banner-slot-320x50')].map((el) => {
    const record = controller.register(el); record.nearViewport = true; return record;
  });
  controller._sync();
  assert.equal(controller._mountedRecords().filter((record) => record.el.closest('.ad-pair')).length, 1);
  assert.equal(controller._mountedRecords().filter((record) => record.el.closest('#viewPlayer')).length, 1);
  assert.equal(records.filter((record) => record.duplicate).length, 1);
});

test('confirmed loads and errors use the admin analytics timestamp and fields', (t) => {
  const { window, controller } = makeController(t);
  window.localStorage.setItem('mx_analytics_consent', 'granted');
  const writes = [];
  controller._db = { ref(path) { return { push(value) { writes.push({ path, value }); return Promise.resolve(); } }; } };
  const record = mount(controller, window.document.querySelector('.ad-banner-slot-320x50'));
  message(window, record);
  controller._logError('frame-test', 'synthetic failure');
  const load = writes.find((write) => write.path === 'adAnalytics/loads');
  const error = writes.find((write) => write.path === 'adAnalytics/errors');
  assert.ok(load && Number.isFinite(load.value.ts));
  assert.equal(load.value.slot, record.id);
  assert.equal(load.value.page, '/');
  assert.ok(error && Number.isFinite(error.value.ts));
  assert.equal(error.value.context, 'frame-test');
  assert.equal(error.value.message, 'synthetic failure');
});

test('ad analytics writes are suppressed until consent is granted', (t) => {
  const { window, controller } = makeController(t);
  const writes = [];
  controller._db = { ref(path) { return { push(value) { writes.push({ path, value }); return Promise.resolve(); } }; } };
  const record = mount(controller, window.document.querySelector('.ad-banner-slot-320x50'));
  controller._logLoad(record, true);
  controller._logError('frame-test', 'synthetic failure');
  assert.equal(writes.length, 0, 'default/denied consent must not write ad telemetry');
  window.localStorage.setItem('mx_analytics_consent', 'granted');
  controller._logLoad(record, true);
  controller._logError('frame-test', 'synthetic failure');
  assert.deepEqual(writes.map((write) => write.path), ['adAnalytics/loads', 'adAnalytics/errors']);
});

test('changed keys replace a mounted unit and addebug enables the shared panel', (t) => {
  const { window, controller } = makeController(t);
  const el = window.document.querySelector('.ad-banner-slot-320x50');
  const record = mount(controller, el);
  const oldUnit = record.frame.getAttribute('data-ad-unit-id');
  controller.configure({ adsterra: { key320x50: 'ffffffffeeeeeeeedddddddddddddddd' } });
  record.nearViewport = true;
  controller._sync();
  assert.ok(record.frame);
  assert.notEqual(record.frame.getAttribute('data-ad-unit-id'), oldUnit);
  assert.equal(new URL(record.frame.src).searchParams.get('key'), 'ffffffffeeeeeeeedddddddddddddddd');
  window.history.replaceState({}, '', '/?addebug=1');
  const panel = controller.renderDebug();
  assert.ok(panel);
  assert.ok(panel.textContent.includes('loading'));
});

test('a fixed wide slot stays collapsed when the viewport cannot fit it', (t) => {
  const dom = new JSDOM('<!doctype html><body><div class="ad-banner-slot-728x90"></div></body>', {
    url: 'https://minexustvs.web.app/', runScripts: 'outside-only', pretendToBeVisual: true
  });
  const { window } = dom;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });
  window.IntersectionObserver = undefined;
  window.eval(source);
  const controller = window.MizanflixAdController;
  controller.init();
  controller.configure({
    adsterra: { key728x90: '33333333333333333333333333333333' },
    toggles: { adsterraBanners: true }, density: 'high', placement: {}
  });
  const el = window.document.querySelector('.ad-banner-slot-728x90');
  const record = controller.register(el);
  record.nearViewport = true;
  controller._sync();
  assert.equal(record.frame, null);
  assert.equal(el.querySelector('iframe'), null);
  assert.equal(el.style.display, 'none');
  t.after(() => window.close());
});

test('a visible shell keeps its mounted unit instead of selecting a new key', (t) => {
  const dom = new JSDOM('<!doctype html><body><div class="ad-banner-slot" data-ad-formats="970x250,728x90,468x60,320x50"></div></body>', {
    url: 'https://minexustvs.web.app/', runScripts: 'outside-only', pretendToBeVisual: true
  });
  const { window } = dom;
  window.IntersectionObserver = undefined;
  window.eval(source);
  const controller = window.MizanflixAdController;
  controller.init();
  controller.configure({
    adsterra: {
      key970x250: '44444444444444444444444444444444', key728x90: '33333333333333333333333333333333',
      key468x60: '11111111111111111111111111111111', key320x50: KEY
    },
    toggles: { adsterraBanners: true }, density: 'high', placement: {}
  });
  const el = window.document.querySelector('.ad-banner-slot');
  const record = controller.register(el);
  record.nearViewport = true;
  controller._mount(record);
  const frame = record.frame;
  const size = record.size;
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: 1000 });
  el.getBoundingClientRect = () => ({ width: 1000, height: 68, top: 0, bottom: 68 });
  controller._sync();
  assert.equal(record.frame, frame);
  assert.equal(record.size, size);
  t.after(() => window.close());
});

test('grid creatives retain native dimensions and scale to the poster card', (t) => {
  const dom = new JSDOM('<!doctype html><body><div class="ad-grid-card mx-grid-ad"><div class="ad-grid-frame"><div class="ad-banner-slot" data-ad-formats="160x300"></div></div></div></body>', {
    url: 'https://minexustvs.web.app/', runScripts: 'outside-only', pretendToBeVisual: true
  });
  const { window } = dom;
  window.IntersectionObserver = undefined;
  window.eval(source);
  const controller = window.MizanflixAdController;
  controller.init();
  controller.configure({
    adsterra: { key160x300: '55555555555555555555555555555555' },
    toggles: { adsterraBanners: true }, density: 'high', placement: {}
  });
  const card = window.document.querySelector('.mx-grid-ad');
  const el = card.querySelector('.ad-banner-slot');
  Object.defineProperty(card, 'clientWidth', { configurable: true, value: 150 });
  Object.defineProperty(card, 'clientHeight', { configurable: true, value: 225 });
  card.getBoundingClientRect = () => ({ width: 150, height: 225, top: 0, bottom: 225 });
  const record = controller.register(el);
  record.nearViewport = true;
  controller._mount(record);
  assert.equal(record.renderWidth, 120);
  assert.equal(record.renderHeight, 225);
  assert.equal(el.style.height, '300px');
  assert.match(el.style.transform, /scale\(0\.75\)/);
  assert.match(record.frame.style.width, /100%/);
  t.after(() => window.close());
});
