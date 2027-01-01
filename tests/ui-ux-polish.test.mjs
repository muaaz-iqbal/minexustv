import { test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

let JSDOM = null;
try { ({ JSDOM } = await import('jsdom')); } catch { /* optional dev dependency */ }
const test = JSDOM ? nodeTest : (name) => nodeTest(name, (t) => t.skip('jsdom unavailable — run: npm ci'));
const html = fs.readFileSync('index.html', 'utf8');
const engineSource = fs.readFileSync('js/mizanora-ads.js', 'utf8');
const gradeCss = fs.readFileSync('css/cinema-grade.css', 'utf8');

test('the ad debug overlay needs an explicit opt-in, not a saved admin preference', (t) => {
  const dom = new JSDOM('<!doctype html><body><div class="ad-banner-slot"></div></body>', {
    url: 'https://minexustvs.web.app/', runScripts: 'outside-only', pretendToBeVisual: true
  });
  const { window } = dom;
  t.after(() => window.close());
  window.localStorage.setItem('mizanflix.admin', '1');
  window.fetch = () => Promise.resolve({ status: 503, json: async () => ({ ok: false, error: 'Ads are switched off.' }) });
  window.eval(engineSource);
  const engine = window.MizanoraAds;
  engine.init();

  assert.equal(engine._debugEnabled(), false, 'a saved admin preference is ignored on a public page');
  assert.equal(window.document.querySelectorAll('#mxMizanoraDebug').length, 0);

  window.history.replaceState({}, '', '/?adsdebug=1');
  assert.equal(engine._debugEnabled(), true, 'the documented query flag enables diagnostics');
  assert.ok(engine._renderDebug(), 'the panel renders');
  assert.equal(window.document.querySelectorAll('#mxMizanoraDebug').length, 1);
});

test('the inline inspector delegates to the single ad engine panel', () => {
  assert.ok(html.includes('mxMizanoraDebug'), 'the panel id is owned by the engine');
  assert.ok(!html.includes("panel.id = 'mxAdControllerDebug'"), 'no second overlay can be created');
  assert.ok(html.includes('MizanoraAds._renderDebug()'), 'the page delegates diagnostics to the engine');
});

test('developer page sections stay inside their view and reuse the full profile', () => {
  const document = new JSDOM(html).window.document;
  const view = document.getElementById('viewDeveloper');
  assert.ok(view);
  for (const id of ['devAboutSection', 'devPartnersSection', 'devContactSection']) {
    const section = document.getElementById(id);
    assert.ok(section && view.contains(section), `${id} remains inside #viewDeveloper`);
  }
  const profile = view.querySelector('a[href="/blog/muaaz-iqbal-full-profile"]');
  assert.ok(profile, 'developer view links to the existing complete profile');
});

test('footer keeps the credit and exposes verified founder details', () => {
  const document = new JSDOM(html).window.document;
  const footer = document.getElementById('siteFooter');
  const text = footer.textContent.replace(/\s+/g, ' ');
  assert.ok(text.includes('Developed by Muaaz Iqbal & MI Org Partners'));
  assert.ok(text.includes('Founder & Lead Developer'));
  assert.ok(text.includes('Kasur, Punjab, Pakistan'));
  assert.equal(footer.querySelector('a').getAttribute('href'), '/blog/muaaz-iqbal-full-profile');
  assert.ok(document.getElementById('homeFooter').textContent.includes('Developed by Muaaz Iqbal & MI Org Partners'));
  assert.ok(gradeCss.includes('.view.active'), 'active views retain their motion/clearance rules');
  assert.ok(gradeCss.includes('--fixed-bottom-clearance'));
  assert.ok(gradeCss.includes('prefers-reduced-motion: reduce'));
});

test('fullscreen iframes use allow without the conflicting legacy attribute', () => {
  const document = new JSDOM(html).window.document;
  for (const frame of document.querySelectorAll('iframe')) {
    const allow = frame.getAttribute('allow') || '';
    assert.ok(!(frame.hasAttribute('allowfullscreen') && /(?:^|;)\s*fullscreen\s*(?:;|$)/.test(allow)),
      `${frame.id || 'iframe'} does not combine fullscreen allow and allowfullscreen`);
  }
  for (const id of ['mxTrailerIframe', 'cinemaFrame', 'ytMusicFrame', 'ytRelModalFrame']) {
    assert.ok(/(?:^|;)\s*fullscreen\s*(?:;|$)/.test(document.getElementById(id).getAttribute('allow') || ''), `${id} retains fullscreen`);
  }
  const upgrade = fs.readFileSync('js/cinema-upgrade.js', 'utf8');
  const calendar = fs.readFileSync('js/calendar-ui.js', 'utf8');
  assert.ok(!upgrade.includes('allowFullscreen = true'));
  assert.ok(calendar.includes('allow="fullscreen"'));
});

test('visible splash and footer labels are domain-neutral and name-correct', () => {
  assert.ok(html.includes('Mizanflix Cinema · ONLINE'));
  assert.ok(!html.includes('HOST: <span class="mx-hud-red">MINEXUSTVS.WEB.APP</span>'));
  assert.ok(!html.includes('MUAZ IQBAL'));
  assert.ok(html.includes('MUAAZ IQBAL'));
});
