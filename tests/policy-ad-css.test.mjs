import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

for (const file of ['privacy-policy.html', 'terms-of-service.html']) {
  test(`${file}: empty, observing, and filled ad slots have distinct display states`, async (t) => {
    let JSDOM;
    try { ({ JSDOM } = await import('jsdom')); } catch { t.skip('jsdom not installed — run: npm i -D jsdom'); return; }
    const dom = new JSDOM(fs.readFileSync(file, 'utf8'), { url: 'https://policy.test/' });
    const { window } = dom;
    const slot = window.document.querySelector('.ad-banner-slot-970x250');
    assert.ok(slot, 'policy page contains the sized ad slot');
    // The markup starts display:none; the engine removes that inline style
    // when it arms observation. Model that transition before checking CSS.
    slot.style.removeProperty('display');
    try {
      assert.equal(window.getComputedStyle(slot).display, 'none', 'empty slot collapses');
      slot.classList.add('ad-observing');
      assert.equal(window.getComputedStyle(slot).display, 'flex', 'observation must override :empty');
      assert.equal(window.getComputedStyle(slot).visibility, 'hidden', 'reserved box does not paint');
      slot.innerHTML = '<iframe title="advertisement"></iframe>';
      slot.classList.remove('ad-observing');
      assert.equal(window.getComputedStyle(slot).display, 'flex', 'filled slot is visible');
    } finally { window.close(); }
  });
}
