/* ADSTERRA SLOT COVERAGE (2026-12-25)

   The site has far more banner slots than Adsterra keys: 26 generic
   `.ad-banner-slot` boundaries, one fixed slot per size plus the in-grid
   slots. A single-key page therefore has to spread across every configured
   format instead of collapsing as soon as the first key is already mounted.

   These tests lock:
     1. up to two live embeds per key (each in its own iframe/atOptions),
     2. a slot falling back to the next configured size when a key is full,
     3. `slotReport()` describing every slot (size + state + masked key). */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const engineSource = fs.readFileSync('ads-engine.js', 'utf8');

async function boot(t, html, { toggles = {}, adsterra = {} } = {}) {
  let JSDOM;
  try { ({ JSDOM } = await import('jsdom')); } catch { t.skip('jsdom not installed — run: npm ci'); return null; }
  const dom = new JSDOM(html, { url: 'https://slots.test/', runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  const listeners = {};
  const db = { ref(path) { return { on(evt, cb) { listeners[path] = cb; }, push() { return Promise.resolve(); } }; } };
  window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  window.eval(engineSource);
  const engine = window.MinexusAdsEngine;
  engine._detectAdBlocker = () => {};
  engine.init(db);
  const emit = (path, value) => listeners[path]({ val: () => value });
  emit('app_config/adToggles', toggles);
  emit('app_config/adsterra', adsterra);
  return {
    window,
    document: window.document,
    engine,
    cleanup() { engine._adSlotElements().forEach(el => engine._clearRetryTimer(el)); window.close(); }
  };
}

const slotHtml = (count) => `<body>${Array.from({ length: count }, (_, i) =>
  `<div class="ad-pair mx-ad-boundary" data-ad-boundary="1"><div class="ad-banner-slot" id="mxSlot${i}"></div></div>`).join('')}</body>`;

test('two live embeds per key, then the slot falls back to the next configured size', async t => {
  const ctx = await boot(t, slotHtml(7), {
    adsterra: { key320x50: 'keyA320', key468x60: 'keyB468', key160x300: 'keyC160' }
  });
  if (!ctx) return;
  const { document, engine, cleanup } = ctx;
  try {
    const slots = Array.from(document.querySelectorAll('.ad-banner-slot'));
    const mounted = [];
    for (const slot of slots) {
      const unit = engine._bannerFormatFor(slot);
      if (!unit || !unit.key) { mounted.push(null); continue; }
      engine.renderBanner(slot, unit.key, unit.width, unit.height);
      mounted.push(`${unit.width}x${unit.height}`);
    }

    // With three configured keys the page fills 2x320x50 + 2x468x60 +
    // 2x160x300 (the per-key cap is 2) and only the 7th slot is left with
    // nothing free — it collapses instead of stacking a duplicate embed.
    assert.deepEqual(mounted, ['320x50', '320x50', '468x60', '468x60', '160x300', '160x300', null]);

    const frames = Array.from(document.querySelectorAll('.ad-banner-slot iframe'));
    assert.equal(frames.length, 6, 'one isolated iframe per live unit');
    assert.equal(new Set(frames.map(frame => frame.dataset.adUnitId)).size, 6, 'every frame is its own unit');
    // Each iframe carries its OWN atOptions (no shared page-global state).
    const srcdocs = frames.map(frame => frame.getAttribute('srcdoc') || '');
    assert.equal(new Set(srcdocs).size, 6);
    assert.ok(srcdocs.every(src => /window\.atOptions=/.test(src)), 'each unit declares atOptions inside its own document');
    assert.ok(srcdocs.every(src => src.includes('https://bancadeltempoidea.org/22/')), 'each unit uses the current Adsterra GET CODE endpoint');
    assert.ok(srcdocs.every((src, i) => src.includes(`height:${[50, 50, 60, 60, 300, 300][i]}`)));

    // A third embed of the same key is refused.
    assert.equal(engine._keyClaimCount('keyA320'), 2);
    assert.equal(engine._claimAdsterraKey(slots[6], 'keyA320', '320x50'), false);
  } finally { cleanup(); }
});

test('a fixed-size slot keeps its own size and never borrows another format', async t => {
  const ctx = await boot(t, `<body>
    <div id="adsterraSlot320x50"></div>
    <div id="adsterraSlot970x250"></div>
  </body>`, { adsterra: { key320x50: 'solo320' } });
  if (!ctx) return;
  const { document, engine, cleanup } = ctx;
  try {
    const small = engine._bannerFormatFor(document.getElementById('adsterraSlot320x50'));
    assert.equal(small.size, '320x50');
    assert.equal(small.key, 'solo320');

    const wide = engine._bannerFormatFor(document.getElementById('adsterraSlot970x250'));
    assert.equal(wide.primarySize, '970x250');
    assert.equal(wide.key, null, 'an unconfigured size stays unconfigured instead of borrowing the 320x50 key');
  } finally { cleanup(); }
});

test('slotReport describes every slot with its size, state and masked key', async t => {
  const ctx = await boot(t, `<body>
    <div class="view active" id="viewHome">
      <div class="ad-pair mx-ad-boundary" data-ad-boundary="1" data-ad-placement="HOME TOP"><div class="ad-banner-slot" id="mxHomeTop"></div></div>
      <div class="ad-grid-card mx-grid-ad" data-ad-grid-card="1"><div class="ad-grid-frame"><div class="ad-banner-slot ad-banner-slot-300x250" id="mxGridAd"></div></div></div>
    </div>
    <div class="ad-pair mx-ad-boundary"><div class="ad-banner-slot" id="mxDup"></div></div>
  </body>`, { adsterra: { key320x50: 'abcdef1234567890' } });
  if (!ctx) return;
  const { document, engine, cleanup } = ctx;
  try {
    document.getElementById('mxDup').dataset.adDuplicate = '1';
    const report = engine.slotReport();
    assert.ok(Array.isArray(report) && report.length === 3, 'every slot is listed');
    const byId = Object.fromEntries(report.map(row => [row.id, row]));

    assert.equal(byId.mxHomeTop.requestedSize, '320x50');
    assert.equal(byId.mxHomeTop.placement, 'HOME TOP');
    assert.equal(byId.mxHomeTop.key, 'abcd…7890', 'keys are masked, never printed in full');
    assert.equal(byId.mxGridAd.requestedSize, '300x250');
    assert.equal(byId.mxGridAd.format, 'adsterraBanners');
    assert.equal(byId.mxDup.duplicate, true, 'duplicate boundary siblings are flagged');
    assert.ok(report.every(row => typeof row.state === 'string' && row.state.length));
  } finally { cleanup(); }
});
