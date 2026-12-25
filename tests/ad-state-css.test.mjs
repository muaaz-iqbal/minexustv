import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

async function loadCss(t, file) {
  let JSDOM;
  try { ({ JSDOM } = await import('jsdom')); } catch { t.skip('jsdom not installed'); return null; }
  const css = fs.readFileSync(file, 'utf8');
  const dom = new JSDOM(`<style>${css}</style><body>
    <div id="custom" class="ad-slot"></div>
    <div id="banner" class="ad-slot-adsterra"></div>
    <div id="rail" class="mx-ad-rail-slot"></div>
    <div id="policy" class="ad-slot-policy"></div>
    <div id="probe" class="adsbox ad-banner adsbygoogle" data-ad-probe="1"></div>
  </body>`, { url: 'https://states.test/' });
  return dom;
}

test('fixed custom, banner, rail, and policy shells have visible observing/filled states', async t => {
  const dom = await loadCss(t, 'css/cinema-grade.css');
  if (!dom) return;
  const { window } = dom;
  try {
    for (const [id, filledClass] of [
      ['custom', 'mx-ad-custom-loaded'], ['banner', 'ad-banner-visible'],
      ['rail', 'mx-ad-custom-loaded']
    ]) {
      const el = window.document.getElementById(id);
      assert.equal(window.getComputedStyle(el).display, 'none', `${id} empty shell collapses`);
      el.classList.add('ad-observing');
      assert.equal(window.getComputedStyle(el).display, 'flex', `${id} observing probe remains observable`);
      assert.equal(window.getComputedStyle(el).visibility, 'hidden');
      el.classList.remove('ad-observing');
      el.classList.add('ad-pending');
      assert.equal(window.getComputedStyle(el).display, 'flex', `${id} pending probe remains observable`);
      el.classList.remove('ad-pending');
      el.classList.add(filledClass);
      assert.equal(window.getComputedStyle(el).display, 'flex', `${id} filled state is visible`);
      assert.equal(window.getComputedStyle(el).visibility, 'visible');
    }
    // The blocker probe is deliberately not an ad container and must not be
    // hidden by the empty-slot rules.
    assert.notEqual(window.getComputedStyle(window.document.getElementById('probe')).display, 'none');
  } finally { window.close(); }
});

test('text-only unconfirmed shells stay hidden until a lifecycle state arrives', async t => {
  for (const file of ['css/cinema-grade.css', 'css/ad-slot-states.css']) {
    const dom = await loadCss(t, file);
    if (!dom) return;
    const { window } = dom;
    try {
      const placeholder = window.document.createElement('div');
      placeholder.className = 'ad-slot';
      placeholder.textContent = 'Loading ad';
      window.document.body.appendChild(placeholder);
      assert.equal(window.getComputedStyle(placeholder).display, 'none', `${file} hides unconfirmed text`);
      placeholder.classList.add('ad-observing');
      assert.equal(window.getComputedStyle(placeholder).display, 'flex', `${file} permits the observing probe`);
      placeholder.classList.remove('ad-observing');
      placeholder.classList.add('mx-house-filled');
      assert.equal(window.getComputedStyle(placeholder).display, 'flex', `${file} permits a house fallback`);
    } finally { window.close(); }
  }
});

test('house promos remain opaque and clickable in Lights Off modes', async t => {
  const dom = await loadCss(t, 'css/cinema-grade.css');
  if (!dom) return;
  const { window } = dom;
  try {
    const { document } = window;
    const pair = document.createElement('div');
    pair.className = 'ad-pair';
    pair.innerHTML = '<div id="house" class="ad-banner-slot mx-house-filled"><button type="button">Install</button></div>';
    document.body.appendChild(pair);
    document.body.classList.add('cinema-lights-off');
    const legacy = document.createElement('style');
    legacy.textContent = 'body.cinema-lights-off .ad-pair{opacity:.14}';
    document.head.appendChild(legacy);
    const house = document.getElementById('house');
    assert.equal(window.getComputedStyle(house).opacity, '1');
    assert.equal(window.getComputedStyle(house).pointerEvents, 'auto');
    assert.equal(window.getComputedStyle(pair).opacity, '1');
    document.body.classList.remove('cinema-lights-off');
    document.body.classList.add('mx-lights-out');
    assert.equal(window.getComputedStyle(house).opacity, '1');
    assert.equal(window.getComputedStyle(house).pointerEvents, 'auto');
  } finally { window.close(); }
});

test('shared policy CSS exposes custom-filled policy slots without a blank shell', async t => {
  const dom = await loadCss(t, 'css/ad-slot-states.css');
  if (!dom) return;
  const { window } = dom;
  try {
    const policy = window.document.getElementById('policy');
    assert.equal(window.getComputedStyle(policy).display, 'none');
    policy.classList.add('ad-pending');
    assert.equal(window.getComputedStyle(policy).display, 'flex');
    policy.classList.remove('ad-pending');
    policy.classList.add('mx-ad-custom-loaded');
    assert.equal(window.getComputedStyle(policy).display, 'flex');
    assert.equal(window.getComputedStyle(policy).visibility, 'visible');
  } finally { window.close(); }
});
