import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

async function loadCss(t, file = 'css/ad-slot-states.css') {
  let JSDOM;
  try { ({ JSDOM } = await import('jsdom')); } catch { t.skip('jsdom not installed'); return null; }
  const css = fs.readFileSync(file, 'utf8');
  const dom = new JSDOM(`<style>${css}</style><body>
    <div id="banner" class="ad-banner-slot"></div>
    <div id="adsterra" class="ad-slot-adsterra"></div>
    <div id="policy" class="ad-slot-policy"></div>
    <div id="legacy" class="ad-slot"></div>
    <div id="native" class="ad-banner-slot-native"></div>
    <div id="rail" class="mx-ad-rail-slot"></div>
    <div id="probe" class="adsbox ad-banner adsbygoogle" data-ad-probe="1"></div>
  </body>`, { url: 'https://states.test/' });
  return dom;
}

test('shared CSS keeps idle shells hidden and observing/filled states measurable', async t => {
  const dom = await loadCss(t);
  if (!dom) return;
  const { window } = dom;
  try {
    for (const id of ['banner', 'adsterra', 'policy']) {
      const el = window.document.getElementById(id);
      assert.equal(window.getComputedStyle(el).display, 'none', `${id} idle shell collapses`);
      el.classList.add('ad-observing');
      assert.equal(window.getComputedStyle(el).display, 'flex', `${id} observing probe remains observable`);
      assert.equal(window.getComputedStyle(el).visibility, 'hidden');
      el.classList.remove('ad-observing');
      el.classList.add('ad-pending');
      assert.equal(window.getComputedStyle(el).display, 'flex', `${id} pending probe remains observable`);
      el.classList.remove('ad-pending');
      el.classList.add('ad-banner-visible');
      assert.equal(window.getComputedStyle(el).display, 'flex', `${id} confirmed banner is visible`);
      assert.equal(window.getComputedStyle(el).visibility, 'visible');
    }
    for (const id of ['legacy', 'native', 'rail']) {
      assert.equal(window.getComputedStyle(window.document.getElementById(id)).display, 'none', `${id} retired mount stays hidden`);
    }
    // The blocker probe is deliberately not an ad container and must not be hidden.
    assert.notEqual(window.getComputedStyle(window.document.getElementById('probe')).display, 'none');
  } finally { window.close(); }
});

test('text-only unconfirmed shells stay hidden until a lifecycle state arrives', async t => {
  const dom = await loadCss(t);
  if (!dom) return;
  const { window } = dom;
  try {
    const placeholder = window.document.createElement('div');
    placeholder.className = 'ad-slot-adsterra';
    placeholder.textContent = 'Loading ad';
    window.document.body.appendChild(placeholder);
    assert.equal(window.getComputedStyle(placeholder).display, 'none');
    placeholder.classList.add('ad-observing');
    assert.equal(window.getComputedStyle(placeholder).display, 'flex');
    placeholder.classList.remove('ad-observing');
    placeholder.classList.add('ad-banner-visible');
    assert.equal(window.getComputedStyle(placeholder).display, 'flex');
  } finally { window.close(); }
});

test('active advertising runtime does not create house promos or custom-HTML states', () => {
  const controller = fs.readFileSync('js/ad-controller.js', 'utf8');
  const frame = fs.readFileSync('ad-frame.html', 'utf8');
  const grade = fs.readFileSync('css/cinema-grade.css', 'utf8');
  assert.ok(!controller.includes('mx-house-filled'));
  assert.ok(!controller.includes('mx-house-ad'));
  assert.ok(!frame.includes('mx-house-filled'));
  assert.ok(!frame.includes('Install MIZANFLIX'));
  assert.ok(!grade.includes('mx-house-filled'));
  assert.ok(!grade.includes('mx-ad-custom-loaded'));
});

test('policy and main/blog pages use the shared lifecycle contract', async t => {
  const dom = await loadCss(t);
  if (!dom) return;
  const { window } = dom;
  try {
    const policy = window.document.getElementById('policy');
    assert.equal(window.getComputedStyle(policy).display, 'none');
    policy.classList.add('ad-pending');
    assert.equal(window.getComputedStyle(policy).display, 'flex');
    policy.classList.remove('ad-pending');
    policy.classList.add('ad-banner-visible');
    assert.equal(window.getComputedStyle(policy).display, 'flex');
    assert.equal(window.getComputedStyle(policy).visibility, 'visible');
  } finally { window.close(); }
  for (const page of ['index.html', 'contact.html', 'privacy-policy.html', 'terms-of-service.html', 'disclaimer.html', 'dmca.html', 'blog/index.html']) {
    assert.ok(fs.readFileSync(page, 'utf8').includes('/css/ad-slot-states.css'), `${page} loads shared states`);
  }
});
