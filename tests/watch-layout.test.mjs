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

test('phone install prompts follow the active view in flow and restore fixed player/desktop UI', async t => {
  let JSDOM;
  try { ({ JSDOM } = await import('jsdom')); } catch { t.skip('jsdom not installed'); return; }
  const dom = new JSDOM(`<body>
    <div id="pwaBanner" style="display:none"></div>
    <div id="pwaInstallNudge" style="display:none"></div>
    <div class="view active" id="viewHome"><footer id="homeFooter"></footer></div>
    <div class="view" id="viewMovies"></div>
    <div class="view" id="viewPlayer"></div>
  </body>`, { url: 'https://layout.test/', runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  const { document } = window;
  let mobile = true;
  window.matchMedia = query => ({
    matches: mobile && query.includes('768px'),
    addEventListener() {}, addListener() {}
  });
  try {
    window.eval(fs.readFileSync('js/watch-layout.js', 'utf8'));
    const layout = window.MXWatchLayout;
    const banner = document.getElementById('pwaBanner');
    const nudge = document.getElementById('pwaInstallNudge');
    const home = document.getElementById('viewHome');
    const movies = document.getElementById('viewMovies');
    const player = document.getElementById('viewPlayer');

    layout.syncInstallPlacement();
    assert.equal(nudge.parentElement, home);
    assert.equal(banner.parentElement, home);
    assert.ok(document.body.classList.contains('mx-install-inline'));
    nudge.style.display = 'flex';
    assert.equal(layout.syncInstallClearance(), 0, 'in-flow prompt must not reserve a floating viewport gap');

    home.classList.remove('active'); movies.classList.add('active');
    layout.syncInstallPlacement();
    assert.equal(nudge.parentElement, movies);
    assert.equal(banner.parentElement, movies);

    movies.classList.remove('active'); player.classList.add('active');
    layout.syncInstallPlacement();
    assert.equal(nudge.parentElement, document.body);
    assert.equal(banner.parentElement, document.body);
    assert.ok(!document.body.classList.contains('mx-install-inline'));

    mobile = false;
    layout.syncInstallPlacement();
    assert.equal(nudge.parentElement, document.body);
    assert.equal(banner.parentElement, document.body);
  } finally { window.close(); }
});
