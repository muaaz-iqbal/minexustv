import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('network-chip logo image errors restore emoji and revisions reject stale events', async (t) => {
  let JSDOM;
  try { ({ JSDOM } = await import('jsdom')); } catch { t.skip('jsdom not installed — run: npm i -D jsdom'); return; }
  const css = fs.readFileSync('css/cinema-grade.css', 'utf8');
  const dom = new JSDOM(`<style>${css}</style><body><div id="mxNetworkStrip"></div></body>`, {
    url: 'https://logo-fallback.test/', runScripts: 'outside-only', pretendToBeVisual: true
  });
  const { window } = dom;
  const { document } = window;
  try {
    window.eval(fs.readFileSync('js/studios-ui.js', 'utf8'));
    window.MXStudios._helpers.renderNetworkStrip();
    const chip = document.querySelector('[data-mxstudio="ary"]');
    assert.ok(chip, 'ARY network chip is rendered');
    const img = chip.querySelector('img[data-mxlogo="ary"]');
    const emoji = chip.querySelector('.mx-net-result-emoji');
    const firstUrl = 'https://image.tmdb.org/t/p/w185/old.png';
    window.MXStudios._helpers.applyLogoToImgs('ary', firstUrl);
    assert.equal(window.getComputedStyle(emoji).display, 'none', 'a requested logo replaces the emoji');
    img.dispatchEvent(new window.Event('error'));
    assert.ok(img.classList.contains('mx-logo-failed'));
    assert.ok(!img.classList.contains('mx-logo-ok'));
    assert.ok(!chip.classList.contains('mx-logo-ok'));
    assert.notEqual(window.getComputedStyle(emoji).display, 'none', 'CDN failure reveals the emoji fallback');

    window.MXStudios.invalidateCache();
    assert.ok(!img.classList.contains('mx-logo-failed'), 'revision resets the failed state for a new ID');
    img.dispatchEvent(new window.Event('error'));
    assert.ok(!img.classList.contains('mx-logo-failed'), 'late events from the old URL are ignored');

    const nextUrl = 'https://image.tmdb.org/t/p/w185/new.png';
    window.MXStudios._helpers.applyLogoToImgs('ary', nextUrl);
    img.dispatchEvent(new window.Event('load'));
    assert.ok(img.classList.contains('mx-logo-ok'));
    assert.ok(!img.classList.contains('mx-logo-failed'));
    assert.ok(chip.classList.contains('mx-logo-ok'));
  } finally { window.close(); }
});
