/* EMERGENCY ROLLBACK REGRESSION SUITE (2026-12-25)
   Locks the four promises of the rollback:
     1. Adsterra is the sole provider by default (Monetag / custom / house
        sponsor overrides bypassed unless explicitly re-enabled).
     2. Exactly one live format per Adsterra key (no atOptions overwrite).
     3. Unfilled slots collapse — never an empty ADVERTISEMENT box.
     4. Ads never enter a horizontal carousel track and grid ads keep the
        poster (2/3) ratio. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const engineSource = fs.readFileSync('ads-engine.js', 'utf8');
const managerSource = fs.readFileSync('js/ad-slot-manager.js', 'utf8');
const gridSource = fs.readFileSync('js/ad-grid.js', 'utf8');
const index = fs.readFileSync('index.html', 'utf8');
const gradeCss = fs.readFileSync('css/cinema-grade.css', 'utf8');
const admin = fs.readFileSync('admin.html', 'utf8');
const watchLayout = fs.readFileSync('js/watch-layout.js', 'utf8');

async function boot(t, html, { manager = false, toggles = {}, adsterra = {} } = {}) {
  let JSDOM;
  try { ({ JSDOM } = await import('jsdom')); } catch { t.skip('jsdom not installed'); return null; }
  const dom = new JSDOM(html, { url: 'https://rollback.test/', runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  const { document } = window;
  window.IntersectionObserver = class {
    constructor(cb) { this.callback = cb; }
    observe(el) { this.element = el; }
    unobserve() {}
  };
  const listeners = {};
  const db = { ref(path) { return { on(evt, cb) { listeners[path] = cb; }, push() { return Promise.resolve(); } }; } };
  window.db = db;
  if (manager) window.eval(managerSource);
  window.eval(engineSource);
  const engine = window.MinexusAdsEngine;
  engine._detectAdBlocker = () => {};
  engine.init(db);
  const emit = (path, value) => {
    assert.ok(listeners[path], `missing listener ${path}`);
    listeners[path]({ val: () => value });
  };
  emit('app_config/adToggles', toggles);
  emit('app_config/adsterra', adsterra);
  return { dom, window, document, engine, emit, cleanup() {
    engine._adSlotElements().forEach(el => engine._clearRetryTimer(el));
    window.close();
  } };
}

test('Adsterra-only default: Monetag, custom slots and third-party scripts are bypassed and purged', async t => {
  const ctx = await boot(t, `<body>
    <div id="adsterraSlot320x50"></div>
    <div id="adSlotHomeTop" data-adslot="home-top"></div>
    <script data-monetag-kind="vignette"></script>
  </body>`, { toggles: {}, adsterra: { key320x50: 'adsterra-key' } });
  if (!ctx) return;
  const { document, engine, emit, cleanup } = ctx;
  try {
    emit('app_config/monetag', { vignetteZone: '999111', ippRaw: '<script src="https://cdn.test/ipp.js"></script>' });
    emit('app_config/ad_slots', { adSlotHomeTop: '<script src="https://cdn.test/sponsor.js"></script>' });

    assert.equal(document.querySelectorAll('script[data-monetag-kind], [data-monetag-raw]').length, 0,
      'Monetag tags are removed while Adsterra is the sole provider');
    assert.equal(document.querySelectorAll('script[src*="libtl.com"], script[src*="sponsor.js"]').length, 0,
      'no third-party provider script executes');
    assert.ok(document.getElementById('adsterraSlot320x50').querySelector('iframe'),
      'the Adsterra unit still fills');
    assert.equal(document.getElementById('adSlotHomeTop').dataset.adDisabled, '1',
      'the custom slot is explicitly disabled, not left as an empty shell');

    const report = engine.providerReport();
    assert.equal(report.primary, 'adsterra');
    assert.equal(report.monetag, false);
    assert.equal(report.customSlots, false);
    assert.equal(report.housePromos, false);

    // Explicit admin re-enable restores the second provider.
    emit('app_config/adToggles', { allowMultiProvider: true, housePromos: true });
    assert.equal(engine.providerReport().primary, 'multi');
    assert.equal(engine.providerReport().customSlots, true);
    assert.ok(document.querySelector('script[src*="sponsor.js"]'), 'custom slot runs again after opt-in');
    assert.ok(engine._housePromoAllowed(), 'house promo restored by its own opt-in');
  } finally { cleanup(); }
});

test('banners OFF + Native ON still keeps Monetag and custom slots out', async t => {
  const ctx = await boot(t, '<body><div id="adsterraSlotNative"></div><div id="adSlotHomeTop" data-adslot="home-top"></div></body>', {
    toggles: { adsterraBanners: false, adsterraNative: true },
    adsterra: { nativeScriptSrc: 'https://cdn.test/native.js' }
  });
  if (!ctx) return;
  const { document, engine, emit, cleanup } = ctx;
  try {
    emit('app_config/monetag', { vignetteZone: '424242' });
    emit('app_config/ad_slots', { adSlotHomeTop: '<span>sponsor</span>' });
    assert.equal(engine.providerReport().primary, 'adsterra');
    assert.equal(document.querySelectorAll('script[data-monetag-kind]').length, 0);
    assert.equal(document.querySelector('#adSlotHomeTop span'), null);
    assert.equal(document.querySelectorAll('script[src="https://cdn.test/native.js"]').length, 1,
      'the Adsterra native unit still runs');
  } finally { cleanup(); }
});

test('one Adsterra key maps to exactly one size before invoke.js runs', async t => {
  const ctx = await boot(t, '<body><div id="adsterraSlot320x50"></div></body>', { toggles: {} });
  if (!ctx) return;
  const { document, engine, emit, cleanup } = ctx;
  try {
    const shared = 'samekey123456';
    emit('app_config/adsterra', {
      key320x50: shared, key468x60: shared, key300x250: shared,
      key336x280: shared, key160x300: shared, key728x90: shared,
      key970x250: shared, key300x600: shared,
      nativeScriptSrc: 'https://cdn.test/native.js'
    });
    const units = engine._resolvedAdsterraUnits();
    assert.deepEqual(JSON.parse(JSON.stringify(units)), { '320x50': shared },
      'only the first declared size keeps a duplicated key');
    const dropped = engine.adConfigReport().droppedUnits.map(d => d.droppedSize).sort();
    assert.deepEqual(JSON.parse(JSON.stringify(dropped)),
      ['160x300', '300x250', '300x600', '336x280', '468x60', '728x90', '970x250']);
    // A key configured for 320x50 can never be executed at another size.
    const slot = document.getElementById('adsterraSlot320x50');
    engine.renderBanner(slot, shared, 468, 60);
    assert.equal(slot.querySelector('iframe'), null, 'size mismatch is refused');
    engine.renderBanner(slot, shared, 320, 50);
    assert.ok(slot.querySelector('iframe'), 'the booked size still renders');
    assert.equal(document.querySelectorAll('iframe').length, 1, 'never two units for one key');
  } finally { cleanup(); }
});

test('a slot that never fills collapses: no empty ADVERTISEMENT box, no house promo', async t => {
  const ctx = await boot(t, '<body><div class="ad-pair mx-ad-boundary"><div id="adsterraSlot320x50"></div></div></body>', {
    manager: true, toggles: {}, adsterra: { key320x50: 'slow-key' }
  });
  if (!ctx) return;
  const { window, document, engine, cleanup } = ctx;
  try {
    const slot = document.getElementById('adsterraSlot320x50');
    // Force the failure path the 4s watchdog would take.
    engine._managerFail(slot, 'timeout');
    assert.equal(document.body.querySelector('.mx-house-filled'), null,
      'no sponsor creative is injected in Adsterra-only mode');
    assert.equal(window.AdSlotManager.failSlot(slot, 'timeout'), false,
      'the manager refuses the house fallback as well');
    assert.equal(slot.dataset.adState, 'empty');
    assert.equal(slot.style.display, 'none');
    assert.equal(slot.querySelector('iframe, script'), null, 'no blank husk is left behind');
    assert.ok(!slot.classList.contains('ad-banner-visible'), 'the ADVERTISEMENT label stays hidden');
  } finally { cleanup(); }
});

test('boundary dedupe keeps exactly one slot per wrapper', async t => {
  const ctx = await boot(t, `<body>
    <div class="ad-pair mx-ad-boundary" data-ad-boundary="1">
      <div id="adsterraSlot320x50"></div>
      <div id="adsterraSlot468x60"></div>
    </div>
  </body>`, { toggles: {}, adsterra: { key320x50: 'a', key468x60: 'b' } });
  if (!ctx) return;
  const { document, engine, cleanup } = ctx;
  try {
    const primary = document.getElementById('adsterraSlot320x50');
    const extra = document.getElementById('adsterraSlot468x60');
    assert.equal(extra.dataset.adDuplicate, '1', 'duplicate sibling is marked');
    assert.ok(extra.classList.contains('mx-ad-watch-capped'), 'duplicate sibling is collapsed');
    assert.notEqual(primary.dataset.adDuplicate, '1');
    assert.ok(primary.querySelector('iframe'));
    // CSS hides duplicate-marked boundary children outright.
    assert.ok(gradeCss.includes('.mx-ad-boundary > [data-ad-duplicate="1"]'));
    // And the manager refuses to mount a duplicate even if something asks.
    assert.equal(engine._managerAllows(extra), false);
  } finally { cleanup(); }
});

test('grid ads keep the poster 2/3 frame; carousels receive no ad cards', async t => {
  let JSDOM;
  try { ({ JSDOM } = await import('jsdom')); } catch { t.skip('jsdom not installed'); return; }
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://grid.test/', runScripts: 'outside-only' });
  try {
    const { window } = dom;
    window.eval(gridSource);
    const pieces = Array.from({ length: 6 }, (_, i) => `<div class="card" data-key="${i}">${i}</div>`);
    const html = window.AdGrid.interleaveHtml(pieces, { placement: 'MOVIES / SERIES GRID', every: 4 });
    assert.ok(html.includes('mx-grid-ad'), 'grid cards get the aspect-matched frame');
    assert.ok(html.includes('data-ad-fit="2/3"'), 'frame is declared as 2/3');
    assert.ok(html.includes('ad-grid-frame'));
    assert.ok(!/ad-banner-slot-(320x50|468x60|728x90|970x250)/.test(html),
      'no horizontal strip is offered inside a poster grid');
    assert.ok(html.includes('data-ad-formats="160x300,300x250,336x280"'));
  } finally { dom.window.close(); }

  // index.html must never put an ad inside a horizontal-scroll track.
  const buildRow = index.slice(index.indexOf('function buildRowWithAds'),
    index.indexOf('function interleaveAdCards'));
  assert.ok(buildRow.includes('buildCard(item, size)'));
  assert.ok(!buildRow.includes('ad-banner-slot'), 'rail builder emits cards only');
  const interleave = index.slice(index.indexOf('function interleaveAdCards'),
    index.indexOf('/* ---- FLAGSHIP: release countdown badges'));
  assert.ok(!interleave.includes('ad-banner-slot'), 'rail interleaver emits cards only');
  // The engine refuses to stretch a grid card to the creative ratio.
  assert.ok(engineSource.includes("gridCard.style.aspectRatio = '2/3'"));
  assert.ok(!engineSource.includes('gridCard.style.aspectRatio = `${width}/${height}`'));
});

test('uniform card geometry + install-bar clearance are enforced in CSS', () => {
  for (const selector of ['.card.featured { min-width: 200px; }', '.card.big, .card.standard { min-width: var(--mx-card-min-w); }']) {
    assert.ok(gradeCss.includes(selector), selector);
  }
  assert.ok(gradeCss.includes('--mx-pill-h: 17px'), 'status pill height is fixed');
  assert.ok(gradeCss.includes('.card .card-title,'), 'titles truncate to one line');
  assert.ok(gradeCss.includes('text-overflow: ellipsis'));
  // Clearance now applies to the document and every view, not just the player,
  // and it is merged with max() so the fixed tab bar is never counted twice.
  assert.ok(gradeCss.includes('padding-bottom: max('));
  assert.ok(gradeCss.includes('calc(var(--bottom-h, 64px) + var(--footer-h, 0px) + env(safe-area-inset-bottom, 0px))'));
  assert.ok(gradeCss.includes('calc(var(--mx-install-clearance, 0px) + 12px)'));
  assert.ok(!gradeCss.includes('var(--bottom-h, 64px) + var(--footer-h, 0px) + var(--mx-install-clearance, 0px)'),
    'install clearance must not be added on top of the nav clearance');
  assert.ok(watchLayout.includes("setProperty('--mx-install-clearance'"));
  assert.ok(watchLayout.includes("classList.toggle('mx-install-bar-visible'"));
});

test('admin exposes the sole-provider and house-promo policy switches', () => {
  assert.ok(admin.includes('id="toggle-allowMultiProvider"'));
  assert.ok(admin.includes('id="toggle-housePromos"'));
  assert.ok(admin.includes("const AD_TOGGLE_DEFAULT_OFF = ['allowMultiProvider', 'housePromos'];"));
  assert.ok(admin.includes('Sole-provider mode'));
  assert.ok(admin.includes('Shared key pruned'));
});
