// Mizanora Ads is the site's only ad system: no Adsterra, no frame document,
// no third-party loader. These tests drive the real engine inside jsdom with a
// stubbed fetch and prove that a served creative really renders, that an empty
// answer falls back to a labelled house creative, and that a broken or disabled
// system collapses the slot instead of leaving a hole.
import { test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let JSDOM = null;
try { ({ JSDOM } = await import('jsdom')); } catch { /* optional dev dependency */ }
const test = JSDOM ? nodeTest : (name) => nodeTest(name, (t) => t.skip('jsdom unavailable — run: npm ci'));

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const engineSource = fs.readFileSync(path.join(root, 'js/mizanora-ads.js'), 'utf8');
const cinemaCss = fs.readFileSync(path.join(root, 'css/cinema-grade.css'), 'utf8');
const adCss = fs.readFileSync(path.join(root, 'css/mizanora-ads.css'), 'utf8');

const BANNER = {
  id: 'camp-1', type: 'banner', name: 'Mizanora Store', headline: 'Big winter sale',
  sub: 'Up to 60% off', cta: 'Shop now', href: 'https://mizanora.vercel.app/', token: 'tok-1', ctoken: 'ctok-1',
  bg: 'linear-gradient(135deg,#0B6B45,#0E8556)'
};
const SECOND = Object.assign({}, BANNER, { id: 'camp-2', headline: 'Second creative', token: 'tok-2' });
// A real key usually has several campaigns; these three let the tests check
// that the same creative is never pasted twice on one page.
const CAMPAIGNS = [BANNER, Object.assign({}, BANNER, { id: 'ad-2', headline: 'Second campaign' }),
  Object.assign({}, BANNER, { id: 'ad-3', headline: 'Third campaign' })];

const PRODUCT = {
  id: 'camp-3', type: 'product', name: 'Wireless Earbuds', headline: 'Wireless Earbuds',
  sub: 'Bluetooth 5.4', cta: 'Buy now', href: '/product/earbuds', token: 'tok-3',
  product: { title: 'Wireless Earbuds', price: '2,499', oldPrice: '3,999', href: '/product/earbuds', img: 'https://cdn.example/earbuds.jpg' }
};

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

function page(body, options = {}) {
  const dom = new JSDOM(`<!doctype html><html><body>${body}</body></html>`, {
    url: options.url || 'https://minexustvs.web.app/',
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  const { window } = dom;
  const calls = [];
  window.fetch = (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || 'GET', body: init.body || '' });
    if (String(url).includes('/api/ads/')) {
      const answer = typeof options.answer === 'function' ? options.answer(String(url)) : options.answer;
      if (answer instanceof Error) return Promise.reject(answer);
      const payload = answer === undefined ? { ok: true, ads: [BANNER], rotateMs: 8000 } : answer;
      return Promise.resolve({ status: payload.status || 200, ok: true, json: async () => payload.body || payload });
    }
    return Promise.resolve({ status: 204, ok: true, json: async () => ({}) });
  };
  window.open = () => null; // keep jsdom quiet; navigation itself is asserted through tracking
  // Native rendering is the default for these unit tests; the official
  // embed.js path is exercised by its own tests below.
  if (options.io) window.IntersectionObserver = options.io;
  window.MX_MIZANORA_ADS = Object.assign({ renderer: 'native', officialTimeoutMs: 200 }, options.config || {});
  window.eval(engineSource);
  return { dom, window, engine: window.MizanoraAds, calls };
}

/* ------------------------------------------------------------- inventory */

test('the engine is the only advertising runtime and exposes its public API', () => {
  assert.match(engineSource, /win\.MizanoraAds = engine;/);
  assert.ok(engineSource.includes("var VERSION = '2.0.0'"));
  const { dom, engine } = page('<div class="ad-banner-slot"></div>');
  try {
    for (const name of ['init', 'scan', 'claim', 'refresh', 'report', 'api', 'setConfig', 'config', 'placement', 'providerReport', 'releaseAll']) {
      assert.equal(typeof engine[name], 'function', `${name}() is part of the public API`);
    }
    assert.equal(engine._initialized, true, 'the engine boots itself on load');
    assert.equal(typeof engine.version, 'string');
  } finally { dom.window.close(); }
});

test('every page loads the single ad engine and stylesheet, and no retired runtime', () => {
  const pages = ['index.html', 'contact.html', 'disclaimer.html', 'privacy-policy.html', 'terms-of-service.html', 'dmca.html', 'blog/index.html']
    .filter((file) => fs.existsSync(path.join(root, file)));
  for (const file of pages) {
    const html = fs.readFileSync(path.join(root, file), 'utf8');
    assert.ok(html.includes('/js/mizanora-ads.js'), `${file} loads the Mizanora engine`);
    assert.ok(html.includes('/css/mizanora-ads.css'), `${file} loads the Mizanora stylesheet`);
    for (const retired of ['js/ad-controller.js', 'ad-frame.html', 'css/adsterra-slot.css', 'css/ad-slot-states.css']) {
      assert.ok(!html.includes(retired), `${file} no longer references ${retired}`);
    }
    assert.ok(!html.includes('MizanflixAdController'), `${file} has no controller init`);
    assert.ok(!/adsterra/i.test(html), `${file} carries no Adsterra markup`);
  }
  for (const retired of ['js/ad-controller.js', 'ad-frame.html', 'css/adsterra-slot.css', 'css/ad-slot-states.css']) {
    assert.ok(!fs.existsSync(path.join(root, retired)), `${retired} is deleted from the repo`);
  }
});

/* --------------------------------------------------- official embed mode */

test('official mode loads MIZANORA\'s own embed.js and lets it own the slots', async () => {
  const { dom, window } = page('<div class="ad-banner-slot" data-mz-ads="auto"></div>', { config: { renderer: 'official' } });
  try {
    await tick();
    const script = window.document.getElementById('mzads-embed');
    assert.ok(script, 'the documented one-line integration is injected');
    assert.match(script.src, /mizanora\.vercel\.app\/api\/ads\/embed\.js\?key=mza_/);
    assert.equal(script.async, true, 'it is loaded async, as documented');
    assert.equal(window.MizanoraAds.report().length, 0, 'the engine does not fight the official renderer');
  } finally { dom.window.close(); }
});

test('the guardian fills whatever the official script leaves empty', async () => {
  const { dom, window } = page('<div class="ad-banner-slot" data-mz-ads="auto"></div>', {
    config: { renderer: 'official', officialTimeoutMs: 200 }
  });
  try {
    await new Promise((resolve) => setTimeout(resolve, 700));
    const slot = window.document.querySelector('.ad-banner-slot');
    assert.equal(window.MizanoraAds.report().length, 1, 'an empty slot is taken over after the grace period');
    assert.equal(slot.getAttribute('data-mz-state'), 'filled');
    assert.ok(slot.querySelector('.mz-card'), 'the fallback creative is a real card');
  } finally { dom.window.close(); }
});

test('the guardian never overwrites a slot the official script already painted', async () => {
  const { dom, window } = page('<div class="ad-banner-slot" data-mz-ads="auto"><div class="mza-creative">official</div></div>', {
    config: { renderer: 'official', officialTimeoutMs: 200 }
  });
  try {
    await new Promise((resolve) => setTimeout(resolve, 700));
    const slot = window.document.querySelector('.ad-banner-slot');
    assert.equal(window.MizanoraAds.report().length, 0, 'the official creative is left alone');
    assert.equal(slot.querySelectorAll('.mza-creative').length, 1);
    assert.equal(slot.querySelectorAll('.mz-card').length, 0, 'no second creative is injected');
  } finally { dom.window.close(); }
});

test('switching renderer at runtime releases or claims the slots', async () => {
  const { dom, window } = page('<div class="ad-banner-slot" data-mz-ads="auto"></div>');
  try {
    const engine = window.MizanoraAds;
    await tick();
    const slot = window.document.querySelector('.ad-banner-slot');
    assert.equal(engine.report().length, 1, 'native mode renders');
    engine.setConfig({ renderer: 'official' });
    assert.equal(engine.report().length, 0, 'switching to official hands the slot over');
    assert.ok(window.document.getElementById('mzads-embed'), 'and loads the official script');
    engine.setConfig({ renderer: 'native' });
    assert.equal(window.document.getElementById('mzads-embed'), null, 'switching back removes the script');
    await tick();
    assert.equal(engine.report().length, 1, 'native rendering resumes');
    assert.ok(slot.querySelector('.mz-card'));
  } finally { dom.window.close(); }
});

test('every slot carries the official data-mz-ads contract', () => {
  const dom = new JSDOM(fs.readFileSync(path.join(root, 'index.html'), 'utf8'));
  try {
    const slots = [...dom.window.document.querySelectorAll('.ad-banner-slot, .ad-slot-mizanora')];
    assert.ok(slots.length >= 25, 'the inventory is still there');
    for (const slot of slots) {
      const value = slot.getAttribute('data-mz-ads');
      assert.ok(value, `${slot.className} exposes data-mz-ads for the official embed`);
      assert.ok(['auto', 'banner', 'video', 'animation', 'product', 'html'].includes(value), `${value} is a documented slot type`);
    }
  } finally { dom.window.close(); }
  const grid = fs.readFileSync(path.join(root, 'js/ad-grid.js'), 'utf8');
  assert.ok(grid.includes('data-mz-ads="product"'), 'in-feed grid cells ask for a product card');
  const css = adCss;
  assert.ok(css.includes('.mza-creative'), 'official creatives are revealed by the stylesheet');
  assert.ok(css.includes('.mza-badge') || css.includes(':has(.mza-creative)'), 'official fills are not hidden');
});

/* --------------------------------------------------------------- styling */

test('the engine injects its own critical CSS so a stale stylesheet cannot break a creative', async () => {
  const { dom, window } = page('<div class="ad-banner-slot"></div>');
  try {
    await tick();
    const style = window.document.getElementById('mzAdsCritical');
    assert.ok(style, 'a critical style block is appended at runtime');
    assert.equal(window.document.querySelectorAll('#mzAdsCritical').length, 1, 'it is injected exactly once');
    for (const rule of ['.mz-card', '.mz-banner-title', '.mz-banner-cta', '.mz-ad-badge', '.mz-ad-close']) {
      assert.ok(style.textContent.includes(rule), `critical CSS styles ${rule}`);
    }
    assert.ok(style.textContent.includes('ad-banner-slot::after'), 'the legacy Sponsored placeholder is switched off');
    assert.ok(style.textContent.includes('content:none'), 'legacy labels are cleared');
  } finally { dom.window.close(); }
});

test('a filled slot claims the legacy visible flag so old placeholder CSS stands down', async () => {
  const { dom, window } = page('<div class="ad-banner-slot"></div>', { answer: { ok: true, ads: [] } });
  try {
    await tick();
    const slot = window.document.querySelector('.ad-banner-slot');
    assert.ok(slot.classList.contains('ad-banner-visible'), 'legacy .ad-banner-visible is set on fill');
    assert.equal(slot.querySelectorAll('.mz-ad-badge').length, 1, 'exactly one label is rendered');
    assert.equal(slot.querySelector('.mz-ad-badge').textContent, 'House ad');
    assert.equal(slot.querySelectorAll('.mz-ad-close').length, 1, 'exactly one close button is rendered');
  } finally { dom.window.close(); }
});

test('the stylesheet hides duplicate legacy labels instead of doubling our badge', () => {
  assert.ok(adCss.includes("content: none !important"), 'placeholder labels are cleared');
  assert.ok(/\.ad-pair:has\(\.mz-ad-filled\)::before/.test(adCss), 'the ADVERTISEMENT label hides when the pair is filled');
  assert.ok(adCss.includes('.ad-grid-card:has(.mz-ad-filled) > .ad-grid-badge'), 'the grid AD chip hides behind a real creative');
  assert.ok(adCss.includes('.mz-ad-house .mz-ad-badge'), 'house creatives keep their own badge colour');
});

test('every page loads the current, cache-busted ad assets', () => {
  const pages = ['index.html', 'contact.html', 'privacy-policy.html', 'terms-of-service.html', 'disclaimer.html', 'dmca.html', 'blog/index.html', 'admin.html']
    .filter((file) => fs.existsSync(path.join(root, file)));
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  for (const file of pages) {
    const html = fs.readFileSync(path.join(root, file), 'utf8');
    const engine = html.match(/\/js\/mizanora-ads\.js\?v=([\w-]+)/);
    const css = html.match(/\/css\/mizanora-ads\.css\?v=([\w-]+)/);
    if (engine) assert.equal(engine[1], '20270102i', `${file} loads the current engine build`);
    if (css) assert.equal(css[1], '20270102i', `${file} loads the current stylesheet build`);
  }
  assert.match(sw, /CACHE_VERSION = 'mizanflix-cinema-v52-20270102ads9'/);
});

test('the admin panel explains where a real ad comes from', () => {
  const admin = fs.readFileSync(path.join(root, 'admin.html'), 'utf8');
  assert.ok(admin.includes('Ad kahan se aata hai?'), 'the serving pipeline is documented in place');
  assert.ok(admin.includes('401'), 'key failures are mapped');
  assert.ok(admin.includes('Ads are switched off'), 'the 503 config failure is mapped');
  assert.ok(admin.includes('data-mz-source="house"'), 'house creatives are explained');
  assert.ok(admin.includes('mizanora.vercel.app'), 'the shop admin is linked');
});

/* ---------------------------------------------------------------- serving */

test('a served banner renders inside the slot with the sponsored link contract', async () => {
  const { dom, engine, calls, window } = page('<div class="ad-banner-slot ad-banner-slot-320x50" id="mzAdSlot320x50"></div>');
  try {
    await tick();
    const slot = window.document.getElementById('mzAdSlot320x50');
    assert.ok(calls.some((call) => call.url.includes('/api/ads/serve?key=mza_')), 'the serve endpoint is called with the key');
    assert.ok(calls[0].url.includes('&slot=') && calls[0].url.includes('&count='), 'slot type and count are requested');
    assert.equal(slot.getAttribute('data-mz-state'), 'filled');
    assert.equal(slot.getAttribute('data-mz-source'), 'mizanora');
    assert.ok(slot.classList.contains('mz-ad-filled'), 'the filled class reveals the wrapper');
    const link = slot.querySelector('a.mz-card.mz-banner');
    assert.ok(link, 'a banner creative was rendered');
    assert.equal(link.getAttribute('target'), '_blank');
    assert.match(link.getAttribute('rel') || '', /noopener/);
    assert.match(link.getAttribute('rel') || '', /sponsored/);
    assert.ok(link.textContent.includes('Big winter sale'), 'the headline is shown');
    assert.equal(slot.querySelector('.mz-ad-badge').textContent, 'Ad');
    assert.ok(slot.querySelector('.mz-ad-close'), 'every creative can be dismissed');
    assert.equal(engine.report().length, 1);
    assert.equal(engine.api().ok, true);
  } finally { dom.window.close(); }
});

test('a product creative renders price and CTA from the product payload', async () => {
  const { dom, window } = page('<div class="ad-banner-slot" data-mz-type="product"></div>', { answer: { ok: true, ads: [PRODUCT] } });
  try {
    await tick();
    const slot = window.document.querySelector('.ad-banner-slot');
    assert.ok(slot.classList.contains('mz-ad-product'), 'product creatives get their own layout');
    assert.ok(slot.textContent.includes('2,499'), 'the price is displayed');
    assert.ok(/buy|shop/i.test(slot.textContent), 'a call to action is displayed');
  } finally { dom.window.close(); }
});

test('an empty answer falls back to a labelled house creative instead of an empty hole', async () => {
  const { dom, window, calls } = page('<div class="ad-banner-slot"></div>', { answer: { ok: true, ads: [] } });
  try {
    await tick();
    const slot = window.document.querySelector('.ad-banner-slot');
    assert.equal(slot.getAttribute('data-mz-source'), 'house');
    assert.ok(slot.classList.contains('mz-ad-house'));
    assert.equal(slot.querySelector('.mz-ad-badge').textContent, 'House ad');
    assert.ok(slot.querySelector('a.mz-card'), 'a house creative is rendered');
    assert.ok(!calls.some((call) => call.url.includes('/api/ads/impression')), 'house creatives are never tracked');
  } finally { dom.window.close(); }
});

test('a network or API failure is reported and still leaves the layout complete', async () => {
  const { dom, window, engine } = page('<div class="ad-banner-slot"></div>', { answer: { status: 503, body: { ok: false, error: 'Ads are switched off.' } } });
  try {
    await tick();
    const slot = window.document.querySelector('.ad-banner-slot');
    assert.equal(engine.api().status, 503);
    assert.equal(engine.api().ok, false);
    assert.match(engine.api().error || '', /switched off/i);
    assert.match(slot.getAttribute('data-mz-error') || '', /switched off/i);
    assert.equal(slot.getAttribute('data-mz-source'), 'house', 'the failure is visible and the slot is still filled');
  } finally { dom.window.close(); }
});

test('with the house fallback disabled a broken slot collapses completely', async () => {
  const { dom, window } = page('<div class="ad-banner-slot"></div>', { answer: { ok: true, ads: [] } });
  try {
    const engine = window.MizanoraAds;
    engine.setConfig({ houseAds: false });
    engine.refresh({ retry: true });
    await tick();
    const slot = window.document.querySelector('.ad-banner-slot');
    assert.equal(slot.getAttribute('data-mz-state'), 'empty');
    assert.equal(slot.getAttribute('data-mz-source'), null);
    assert.ok(!slot.classList.contains('mz-ad-filled'));
    assert.match(slot.getAttribute('style') || '', /display:\s*none/);
  } finally { dom.window.close(); }
});

/* -------------------------------------------------------------- inventory */

test('rails, retired mounts, disabled boundaries and admin pages are never claimed', async () => {
  const { dom, window } = page(`
    <div class="ad-banner-slot" id="good"></div>
    <div class="h-scroll"><div class="ad-banner-slot" id="rail"></div></div>
    <div class="ad-banner-slot" id="adSlotPlayer"></div>
    <div class="ad-banner-slot" id="off" data-mz-ads="off"></div>
    <div data-mx-azone="player"><div class="ad-banner-slot" id="zoned"></div></div>
    <div data-ad-disabled="1"><div class="ad-banner-slot" id="disabled"></div></div>`,
    { config: { placement: { zones: { player: false } } } });
  try {
    await tick();
    const claimed = (id) => window.document.getElementById(id).hasAttribute('data-mz-slot');
    assert.equal(claimed('good'), true);
    assert.equal(claimed('rail'), false, 'horizontal content rails stay untouched');
    assert.equal(claimed('adSlotPlayer'), false, 'retired admin mounts stay dead');
    assert.equal(claimed('off'), false, 'data-mz-ads="off" opts a slot out');
    assert.equal(claimed('zoned'), false, 'a disabled placement zone stays empty');
    assert.equal(claimed('disabled'), false, 'data-ad-disabled="1" opts every child out');
  } finally { dom.window.close(); }
});

test('density caps how many slots carry an ad and the rest collapse', async () => {
  const slots = Array.from({ length: 9 }, (_, i) => `<div class="ad-banner-slot" id="s${i}"></div>`).join('');
  const { dom, window } = page(slots, { answer: { ok: true, ads: CAMPAIGNS } });
  try {
    await tick();
    const engine = window.MizanoraAds;
    assert.equal(engine.report().length, 9, 'the page has fewer slots than the high cap');
    engine.setConfig({ density: 'low' });
    await tick();
    assert.equal(engine.report().length, 3, 'a lower density releases the extra slots');
    assert.equal(window.document.querySelectorAll('.ad-banner-slot.mz-ad-filled').length, 3, 'released slots keep no creative');
    assert.equal(window.document.querySelectorAll('.ad-banner-slot.mz-ad-slot').length, 3);
  } finally { dom.window.close(); }
});

test('every view keeps its own density budget, so no view is left without an ad', async () => {
  const slots = (prefix, n) => Array.from({ length: n }, (_, i) => `<div class="ad-banner-slot" id="${prefix}${i}"></div>`).join('');
  const { dom, window } = page(`
    <div class="view active" id="viewHome">${slots('home', 10)}</div>
    <div class="view" id="viewMovies">${slots('movies', 1)}</div>
    <div class="view" id="viewDeveloper">${slots('dev', 1)}</div>`);
  try {
    await tick();
    const engine = window.MizanoraAds;
    const byView = engine.report().reduce((acc, row) => {
      acc[row.view] = (acc[row.view] || 0) + 1;
      return acc;
    }, {});
    assert.equal(byView.viewHome, 10, 'a busy view fills every one of its slots');
    assert.equal(byView.viewMovies, 1, 'a second view is not blocked by the home cap');
    assert.equal(byView.viewDeveloper, 1, 'a third view is not blocked either');
  } finally { dom.window.close(); }
});

test('the shipped index.html advertises in every view', () => {
  const source = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const dom = new JSDOM(source);
  try {
    const { document } = dom.window;
    const selector = '.ad-banner-slot, .mz-ad-slot, [data-mz-ads], [id^="mzAdSlot"]';
    const slots = [...document.querySelectorAll(selector)];
    assert.ok(slots.length >= 25, `index.html still carries its slot inventory (${slots.length})`);
    for (const slot of slots) {
      assert.ok(!slot.closest('.h-scroll, .mx-feeds-rail, .mx-shorts-rail'), 'no slot sits inside a content rail');
      assert.ok(!slot.closest('[data-mz-ads="off"]'), 'no slot is opted out of the engine');
    }
    const views = new Set(slots.map((slot) => (slot.closest('.view') || {}).id || 'page'));
    assert.ok(views.size >= 12, `slots are spread across the views (${views.size})`);
    for (const id of ['viewHome', 'viewPlayer', 'viewIslamic', 'viewDeveloper']) {
      assert.ok(views.has(id), `${id} keeps its ad slot`);
    }
    assert.ok(!source.includes('ad-frame'), 'no frame document is referenced');
  } finally { dom.window.close(); }
});

test('only one creative is claimed per visual boundary', async () => {
  const { dom, window } = page(`
    <div class="ad-pair"><div class="ad-banner-slot" id="pairA"></div><div class="ad-banner-slot" id="pairB"></div></div>`);
  try {
    await tick();
    const engine = window.MizanoraAds;
    assert.equal(engine.report().length, 1);
    assert.equal(window.document.querySelectorAll('.ad-banner-slot.mz-ad-slot').length, 1);
  } finally { dom.window.close(); }
});

/* ---------------------------------------------------------------- tracking */

test('an impression is posted once per campaign with the signed token', async () => {
  const { dom, calls } = page('<div class="ad-banner-slot"></div><div class="ad-banner-slot"></div>');
  try {
    await tick();
    const impressions = calls.filter((call) => call.url.includes('/api/ads/impression'));
    assert.equal(impressions.length, 1, 'the same campaign is not counted twice in a minute');
    assert.equal(impressions[0].method, 'POST');
    const body = JSON.parse(impressions[0].body);
    assert.equal(body.campaign, 'camp-1');
    assert.equal(body.token, 'tok-1');
    assert.match(body.key, /^mza_/);
  } finally { dom.window.close(); }
});

test('a click posts the click token to the click endpoint', async () => {
  const { dom, engine, calls } = page('<div class="ad-banner-slot"></div>');
  try {
    await tick();
    engine._track('click', BANNER);
    const clicks = calls.filter((call) => call.url.includes('/api/ads/click'));
    assert.equal(clicks.length, 1);
    assert.equal(JSON.parse(clicks[0].body).token, 'ctok-1');
  } finally { dom.window.close(); }
});

test('rotation shows the next creative from the same serve answer', async () => {
  const { dom, window, engine } = page('<div class="ad-banner-slot"></div>', { answer: { ok: true, ads: [BANNER, SECOND], rotateMs: 3000 } });
  try {
    await tick();
    const slot = window.document.querySelector('.ad-banner-slot');
    const record = engine._records.get(slot);
    assert.equal(record.ads.length, 2);
    assert.ok(slot.textContent.includes('Big winter sale'));
    engine._show(record, 1);
    assert.ok(slot.textContent.includes('Second creative'), 'the next creative replaces the first in place');
    assert.ok(slot.querySelector('a.mz-card'), 'the slot keeps a single creative node');
  } finally { dom.window.close(); }
});

/* ---------------------------------------------------------------- lazy/fast */

test('offscreen slots are not fetched until they get close (fast first paint)', async () => {
  const observers = [];
  function FakeIO(cb) {
    this.cb = cb;
    this.targets = [];
    observers.push(this);
  }
  FakeIO.prototype.observe = function (el) { this.targets.push(el); };
  FakeIO.prototype.unobserve = function () {};
  FakeIO.prototype.disconnect = function () {};

  const { dom, window } = page([1, 2, 3].map((i) => `<div class="ad-banner-slot" id="s${i}"></div>`).join(''), { io: FakeIO });
  try {
    const engine = window.MizanoraAds;
    await tick();
    assert.equal(engine.report().length, 0, 'nothing is rendered before the observer answers');
    assert.equal(observers.length, 1, 'one observer is shared by every slot');
    assert.equal(observers[0].targets.length, 3, 'every slot is watched');

    observers[0].cb([{ target: window.document.getElementById('s1'), isIntersecting: true }]);
    await tick();
    assert.equal(engine.report().length, 1, 'only the visible slot is loaded');
  } finally { dom.window.close(); }
});

test('every filled boundary shows exactly one label, native or official', () => {
  assert.ok(adCss.includes('.ad-pair:has(.mza-badge)::before'), 'the ADVERTISEMENT label hides for official fills');
  assert.ok(adCss.includes('.ad-pair:has(.mz-ad-filled)::before'), 'and for native fills');
  assert.ok(adCss.includes('.ad-grid-card:has(.mza-badge) > .ad-grid-badge'), 'the grid AD chip hides too');
});

test('the fast native renderer is the default; official stays opt-in', () => {
  assert.match(engineSource, /renderer: 'native',/);
  const admin = fs.readFileSync(path.join(root, 'admin.html'), 'utf8');
  assert.match(admin, /renderer: 'native', officialTimeoutMs: 7000/);
  assert.ok(admin.includes('sab se fast'), 'the admin explains why native is the default');
  assert.ok(engineSource.includes('placement.gridInterval = 3'), 'in-feed ads come after every three cards by default');
  assert.ok(engineSource.includes('withPlacementDefaults'), 'and an admin value still wins');
});

/* ------------------------------------------------------------------ images */

test('a product ad always renders its picture box, even without a photo', async () => {
  const { dom, window } = page('<div class="ad-banner-slot" data-mz-ads="product"></div>', { answer: { ok: true, ads: [PRODUCT] } });
  try {
    await tick();
    const card = window.document.querySelector('.mz-ad-product');
    const pic = card.querySelector('.mz-product-pic');
    assert.ok(pic, 'the photo frame exists');
    const img = pic.querySelector('img');
    assert.ok(img, 'the served photo is used');
    assert.equal(img.getAttribute('src'), PRODUCT.product.img);
    assert.match(img.getAttribute('style') || '', /position:\s*absolute/, 'the photo is pinned inside its frame');
  } finally { dom.window.close(); }
});

test('a blocked photo falls back to a branded tile instead of a broken frame', async () => {
  const { dom, window } = page('<div class="ad-banner-slot" data-mz-ads="product"></div>', { answer: { ok: true, ads: [PRODUCT] } });
  try {
    await tick();
    const img = window.document.querySelector('.mz-product-pic img');
    img.dispatchEvent(new window.Event('error'));
    const relayed = img.getAttribute('src');
    assert.match(relayed, /\/api\/img\?u=/, 'the shop image relay is tried next');
    img.dispatchEvent(new window.Event('error'));
    assert.equal(img.style.display, 'none', 'a broken image is hidden');
    const pic = window.document.querySelector('.mz-product-pic');
    assert.ok(pic.classList.contains('mz-pic-empty'), 'a branded tile takes over');
    assert.ok(pic.getAttribute('data-initial'), 'the tile shows the product initial');
  } finally { dom.window.close(); }
});

test('the shop\'s own product card is never hidden by our slot rules', () => {
  for (const cls of ['.mza-card', '.mza-creative', '.mza-video', '.mza-badge']) {
    assert.ok(adCss.includes(`:has(${cls})`), `a slot containing ${cls} is revealed`);
  }
  assert.ok(adCss.includes('.mza-pimg'), 'the official product photo keeps its height');
  assert.ok(adCss.includes('.mz-product-pic.mz-pic-empty'), 'the branded tile is styled');
  assert.ok(engineSource.includes('_picPlaceholder'), 'the engine can paint the tile');
});

test('ad density scales with the shop inventory', () => {
  const source = engineSource;
  assert.match(source, /var DENSITY = \{ low: 3, cinemasafe: 6, balanced: 10, high: 14 \}/,
    'a busy page may show a lot of slots');
  const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.ok((index.match(/data-mz-ads=/g) || []).length >= 38, 'the home page carries a deep inventory');
});

test('a creative can never grow past its slot (grid stays intact)', async () => {
  const { dom, window } = page('<div class="ad-banner-slot" data-mz-ads="product"></div>', { answer: { ok: true, ads: [PRODUCT] } });
  try {
    await tick();
    const slot = window.document.querySelector('.ad-banner-slot');
    const style = slot.getAttribute('style') || '';
    assert.match(style, /overflow:\s*hidden/, 'the slot clips its creative');
    assert.match(style, /max-height:\s*168px/, 'a product slot has a hard cap');
    assert.match(style, /contain:\s*layout paint/, 'the slot is isolated from the grid layout');
    assert.ok(adCss.includes('max-height: 168px'), 'the stylesheet caps filled slots too');
    assert.ok(adCss.includes('[data-mz-ads] .mza-creative { max-height: 120px'), 'official creatives are capped as well');
    assert.ok(engineSource.includes('.mx-ad-slot-wrap:has(.mza-badge)::before'), 'the ADVERTISEMENT label dies for official fills');
  } finally { dom.window.close(); }
});

/* ------------------------------------------------------- rejected key (401) */

test('a rejected key stops after ONE request and never floods the console', async () => {
  const { dom, window, calls } = page(
    '<div class="ad-banner-slot" data-mz-ads="auto"></div><div class="ad-banner-slot" data-mz-ads="product"></div><div class="ad-banner-slot" data-mz-ads="banner"></div>',
    { answer: { status: 401, body: { ok: false, error: 'Invalid API key.' } } }
  );
  const warns = [];
  window.console.warn = (...args) => warns.push(args.join(' '));
  try {
    window.MizanoraAds.scan(window.document);
    await tick(); await tick();
    const serveCalls = calls.filter(c => c.url.includes('/api/ads/serve'));
    assert.equal(serveCalls.length, 1, 'a 401 is never retried per slot');
    assert.match(serveCalls[0].url, /key=mza_/, 'the key really was sent (the server said no)');
    const status = window.MizanoraAds.apiStatus();
    assert.equal(status.blocked, true, 'the engine reports the rejection');
    assert.equal(status.authFailed.status, 401);
    assert.ok(window.localStorage.getItem('mzAdsAuthFail'), 'the failure is remembered for the next page-load');
    assert.ok(warns.some(w => /rejected/i.test(w) && /Admin/i.test(w)), 'the warning says where to get a new key');
    assert.equal(warns.length, 1, 'exactly one warning, not one per slot');
  } finally { dom.window.close(); }
});

test('a remembered rejection keeps the next page-load off the network', async () => {
  const first = page('<div class="ad-banner-slot"></div>', { answer: { status: 401, body: { ok: false, error: 'Invalid API key.' } } });
  let saved = null;
  try {
    first.window.console.warn = () => {};
    first.window.MizanoraAds.scan(first.window.document);
    await tick(); await tick();
    saved = first.window.localStorage.getItem('mzAdsAuthFail');
  } finally { first.dom.window.close(); }
  assert.ok(saved, 'the first page-load stored the rejection');

  const { dom, window, calls } = page('<main id="later"></main>');
  try {
    window.console.warn = () => {};
    window.localStorage.setItem('mzAdsAuthFail', saved);
    window.MizanoraAds._cache.clear();
    // The slot appears after boot, exactly like a lazily rendered page section.
    window.document.getElementById('later').innerHTML = '<div class="ad-banner-slot"></div>';
    window.MizanoraAds.scan(window.document);
    await tick(); await tick();
    assert.equal(calls.filter(c => c.url.includes('/api/ads/serve')).length, 0, 'no doomed request is fired again');
    assert.equal(window.MizanoraAds.apiStatus().blocked, true);
  } finally { dom.window.close(); }
});

test('pasting a new key clears the rejection and serves again', async () => {
  const { dom, window, calls } = page('<div class="ad-banner-slot"></div>', {
    answer: (url) => String(url).includes('mza_NEWKEY') ? { ok: true, ads: [BANNER] } : { status: 401, body: { ok: false, error: 'Invalid API key.' } }
  });
  try {
    window.console.warn = () => {};
    window.MizanoraAds.scan(window.document);
    await tick(); await tick();
    assert.equal(window.MizanoraAds.apiStatus().blocked, true);
    window.MizanoraAds.setConfig({ key: 'mza_NEWKEY' });
    assert.equal(window.MizanoraAds.apiStatus().blocked, false, 'a new key re-arms the engine');
    assert.equal(window.localStorage.getItem('mzAdsAuthFail'), null, 'and forgets the old failure');
    window.MizanoraAds.refresh();
    await tick(); await tick();
    assert.ok(calls.some(c => c.url.includes('mza_NEWKEY')), 'the new key is actually used');
  } finally { dom.window.close(); }
});

/* ------------------------------------------------------- one ad per creative */

test('the same creative is never pasted twice on one page', async () => {
  const { dom, window } = page(
    '<div class="mx-ad-boundary" data-ad-boundary="1"><div class="ad-banner-slot" id="a"></div></div>' +
    '<div class="mx-ad-boundary" data-ad-boundary="1"><div class="ad-banner-slot" id="b"></div></div>' +
    '<div class="mx-ad-boundary" data-ad-boundary="1"><div class="ad-banner-slot" id="c"></div></div>',
    { answer: { ok: true, ads: [BANNER] } }
  );
  try {
    await tick(); await tick();
    const filled = window.document.querySelectorAll('.ad-banner-slot.mz-ad-filled');
    assert.equal(filled.length, 1, 'the single campaign shows in one slot, not three');
    const hidden = window.document.getElementById('b');
    assert.equal(hidden.style.display, 'none', 'the duplicate collapses instead of repeating the photo');
    assert.match(hidden.getAttribute('data-mz-error') || '', /already showing/i);
  } finally { dom.window.close(); }
});

test('three campaigns fill three slots, each with its own creative', async () => {
  const { dom, window } = page(
    '<div class="ad-banner-slot" id="a"></div><div class="ad-banner-slot" id="b"></div><div class="ad-banner-slot" id="c"></div>',
    { answer: { ok: true, ads: CAMPAIGNS } }
  );
  try {
    await tick(); await tick();
    const filled = [...window.document.querySelectorAll('.ad-banner-slot.mz-ad-filled')];
    assert.equal(filled.length, 3, 'every distinct campaign gets a slot');
    const heads = filled.map(s => s.querySelector('.mz-banner-title').textContent.trim());
    assert.equal(new Set(heads).size, 3, 'and no two slots show the same headline');
  } finally { dom.window.close(); }
});

test('releasing a slot frees its creative for the next one', async () => {
  const { dom, window } = page('<div class="ad-banner-slot" id="a"></div><div class="ad-banner-slot" id="b"></div>',
    { answer: { ok: true, ads: [BANNER] } });
  try {
    await tick(); await tick();
    assert.equal(window.document.querySelectorAll('.ad-banner-slot.mz-ad-filled').length, 1);
    window.MizanoraAds.refresh({ retry: true });
    await tick(); await tick();
    assert.ok(window.document.querySelectorAll('.ad-banner-slot.mz-ad-filled').length >= 1, 'a retry re-opens the pool');
  } finally { dom.window.close(); }
});

test('one label per ad: the wrapper strip is retired in both stylesheets', () => {
  assert.ok(!/content: 'ADVERTISEMENT'/.test(cinemaCss), 'no CSS still prints ADVERTISEMENT on the wrapper');
  assert.ok(/\.ad-pair::before \{ content: none !important/.test(cinemaCss), 'the retired strip is explicitly disabled');
  assert.ok(!/content: 'Sponsored'/.test(cinemaCss), 'the Sponsored fallback pill is gone');
  assert.ok(engineSource.includes('[data-ad-boundary]::before'), 'the critical CSS kills wrapper labels too');
  assert.ok(adCss.includes('.mza-creative'), 'official creatives are capped like native ones');
});

/* ------------------------------------------------------ no zoom / tidy row */

test('an ad can never zoom the app and its photo always sits on the side', () => {
  assert.ok(/\.mz-product \{[^}]*flex-direction: row/s.test(adCss), 'the product card is a row, not a stacked banner');
  assert.match(adCss, /@media \(min-width: 360px\)/, 'the row layout starts on phones, not only on desktop');
  assert.ok(/touch-action: manipulation/.test(adCss), 'double-tap zoom is disabled on ad surfaces');
  assert.ok(/\[data-mz-ads\] img[^{]*\{[^}]*max-width: 100%/s.test(adCss), 'ad photos can never be wider than their slot');
  assert.ok(adCss.includes('overflow-x: clip'), 'an ad can never stretch the page sideways');
  assert.equal(/ad-banner-slot[^{]*\{[^}]*zoom:\s*[2-9]/.test(adCss), false, 'no ad rule scales the page with CSS zoom');
});

/* --------------------------------------------------------------- stability */

test('a claimed slot reserves its height immediately and keeps it', async () => {
  const { dom, window } = page('<div class="ad-banner-slot"></div>');
  try {
    const engine = window.MizanoraAds;
    const slot = window.document.querySelector('.ad-banner-slot');
    assert.match(slot.getAttribute('style') || '', /min-height:\s*96px/, 'space is reserved before the creative lands');
    await tick();
    assert.equal(slot.getAttribute('data-mz-state'), 'filled');
    assert.ok(slot.querySelector('.mz-card').classList.contains('mz-ad-enter'), 'the creative fades in instead of popping');
    const record = engine._records.get(slot);
    assert.ok(engine.report().length === 1 && record, 'the slot stays owned by the engine');
    assert.match(slot.getAttribute('style') || '', /min-height:\s*\d+px/, 'the measured height is locked');
  } finally { dom.window.close(); }
});

test('rotation never leaves an empty frame and skips what the visitor cannot see', () => {
  assert.ok(engineSource.includes('while (el.firstChild) el.removeChild(el.firstChild);\n      el.appendChild(node);')
    || /while \(el\.firstChild\) el\.removeChild\(el\.firstChild\);\s*el\.appendChild\(node\);/.test(engineSource),
    'the new creative is built first, then swapped in one go');
  assert.ok(engineSource.includes("record.el.getClientRects().length === 0"), 'offscreen slots are not rebuilt in the background');
  assert.ok(engineSource.includes('var stagger = Math.floor(Math.random() * gap);'), 'slots do not all rotate in the same frame');
  assert.ok(engineSource.includes('_lockHeight(record)'), 'the slot height is locked after the first paint');
  assert.ok(/record\.lockedHeight = Math\.max/.test(engineSource), 'the lock can grow but never shrink');
});

test('unrenderable creatives fall back instead of blanking a working slot', () => {
  assert.ok(engineSource.includes('} else if (!el.firstChild) {'), 'a slot that already shows an ad is never emptied');
  assert.ok(engineSource.includes("record.source = 'house';"), 'a broken network creative degrades to the house promo');
});

test('the stylesheet pins the creative height so rotation cannot resize the page', () => {
  assert.ok(/\.mz-card \{ height: 96px; max-height: 96px; overflow: hidden; \}/.test(adCss), 'the card height is fixed');
  assert.ok(adCss.includes('.ad-grid-card .mz-card { height: auto; }'), 'grid cells keep their poster ratio');
  assert.ok(adCss.includes('@media (prefers-reduced-motion: reduce)'), 'the entrance animation is optional');
  assert.ok(adCss.includes('.mz-card { flex-direction: column; align-items: flex-start; gap: 10px; padding: 14px; height: 112px; }')
    || adCss.includes('height: 112px;'), 'mobile keeps a taller strip');
});

test('policy and blog pages fill their slots too', async () => {
  const { dom, window } = page(`
    <div class="ad-slot-policy" id="mzAdSlot320x50" style="display:none"></div>
    <div class="ad-banner-slot" data-ad-placement="BLOG INLINE"></div>`, { answer: { ok: true, ads: CAMPAIGNS } });
  try {
    await tick();
    const slots = [...window.document.querySelectorAll('.ad-banner-slot, .ad-slot-policy')];
    assert.equal(slots.length, 2);
    for (const slot of slots) {
      assert.equal(slot.getAttribute('data-mz-state'), 'filled', `${slot.className} is filled`);
      assert.ok(slot.querySelector('.mz-card'), 'a real creative is rendered');
    }
  } finally { dom.window.close(); }
});

/* --------------------------------------------------------------- lifecycle */

test('disabling the engine releases every slot back to its original state', async () => {
  const { dom, window } = page('<div class="ad-banner-slot" style="display:none"></div>');
  try {
    await tick();
    const engine = window.MizanoraAds;
    const slot = window.document.querySelector('.ad-banner-slot');
    assert.ok(slot.classList.contains('mz-ad-filled'));
    engine.setConfig({ enabled: false });
    assert.equal(engine.report().length, 0, 'no slot is owned by the engine any more');
    assert.ok(!slot.classList.contains('mz-ad-filled'));
    assert.equal(slot.children.length, 0, 'the creative is removed');
    assert.equal(slot.hasAttribute('data-mz-state'), false);
  } finally { dom.window.close(); }
});

test('the admin page never runs advertising', async () => {
  const { dom, window } = page('<div class="ad-banner-slot"></div>', { url: 'https://minexustvs.web.app/admin.html' });
  try {
    await tick();
    assert.equal(window.MizanoraAds.report().length, 0);
    assert.equal(window.document.querySelectorAll('.mz-ad-filled').length, 0);
  } finally { dom.window.close(); }
});

test('the debug panel needs ?adsdebug=1 and lists the real slot state', async () => {
  const plain = page('<div class="ad-banner-slot"></div>');
  try {
    await tick();
    assert.equal(plain.window.MizanoraAds._debugEnabled(), false);
    assert.equal(plain.window.document.querySelectorAll('#mxMizanoraDebug').length, 0);
  } finally { plain.dom.window.close(); }

  const debugged = page('<div class="ad-banner-slot"></div>', { url: 'https://minexustvs.web.app/?adsdebug=1' });
  try {
    await tick();
    const engine = debugged.window.MizanoraAds;
    assert.equal(engine._debugEnabled(), true);
    const panel = engine._renderDebug();
    assert.ok(panel);
    assert.match(panel.textContent, /MIZANORA ADS/);
    assert.match(panel.textContent, /filled/);
  } finally { debugged.dom.window.close(); }
});

test('the stylesheet sizes slots from their content, never from a fixed Adsterra box', () => {
  assert.ok(adCss.includes('.mz-ad-filled'), 'the filled state is the only visible state');
  assert.ok(adCss.includes('.mz-ad-house'), 'house creatives are styled as a fallback');
  assert.ok(adCss.includes('.mz-card'), 'network creatives use the cinema card');
  assert.ok(adCss.includes('.mz-ad-badge') && adCss.includes('.mz-ad-close'), 'badge and dismiss are styled');
  assert.ok(adCss.includes('prefers-reduced-motion'), 'motion is optional');
  assert.ok(!/\.ad-slot-adsterra\s*\{[^}]*height:\s*\d+px/.test(adCss), 'no fixed Adsterra heights survive');
  assert.ok(!adCss.includes('#adsterraSlot'), 'no Adsterra id selectors survive');
});
