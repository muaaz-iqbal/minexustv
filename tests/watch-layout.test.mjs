import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('install clearance is zero without a visible bar and follows its real rectangle', async t => {
  let JSDOM;
  try { ({ JSDOM } = await import('jsdom')); } catch { t.skip('jsdom not installed'); return; }
  const dom = new JSDOM('<body><div id="pwaBanner" style="display:none"></div><div id="pwaInstallNudge" style="display:none"></div></body>', {
    url: 'https://layout.test/', runScripts: 'outside-only', pretendToBeVisual: true
  });
  const { window } = dom;
  const { document } = window;
  try {
    window.eval(fs.readFileSync('js/watch-layout.js', 'utf8'));
    const layout = window.MXWatchLayout;
    const banner = document.getElementById('pwaBanner');
    assert.equal(layout.syncInstallClearance(), 0);
    assert.equal(document.documentElement.style.getPropertyValue('--mx-install-clearance'), '0px');
    assert.ok(!document.body.classList.contains('mx-install-bar-visible'));

    banner.classList.add('show');
    banner.style.display = 'flex';
    Object.defineProperty(banner, 'getBoundingClientRect', { configurable: true, value() {
      return { top: 700, bottom: 740, width: 320, height: 40 };
    } });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    const clearance = layout.syncInstallClearance();
    assert.equal(clearance, 116); // 60px bottom gap + 40px bar + 16px breathing room
    assert.equal(document.documentElement.style.getPropertyValue('--mx-install-clearance'), '116px');
    assert.ok(document.body.classList.contains('mx-install-bar-visible'));

    banner.style.display = 'none';
    assert.equal(layout.syncInstallClearance(), 0);
    assert.equal(document.documentElement.style.getPropertyValue('--mx-install-clearance'), '0px');
    assert.ok(!document.body.classList.contains('mx-install-bar-visible'));
  } finally { window.close(); }
});
