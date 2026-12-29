import { test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

let JSDOM = null;
try { ({ JSDOM } = await import('jsdom')); } catch { /* optional dev dependency */ }
const test = JSDOM ? nodeTest : (name) => nodeTest(name, (t) => t.skip('jsdom unavailable — run: npm ci'));
const html = fs.readFileSync('index.html', 'utf8');
const loginHtml = fs.readFileSync('login.html', 'utf8');

function hasLabel(document, element) {
  if (element.closest('label') || element.hasAttribute('aria-label') || element.hasAttribute('aria-labelledby')) return true;
  return Boolean(element.id && Array.from(document.querySelectorAll('label[for]')).some((label) => label.htmlFor === element.id));
}

test('login is a same-origin MIZANFLIX frame, never a Google Accounts frame', () => {
  const document = new JSDOM(html).window.document;
  const frame = document.getElementById('mxLoginFrame');
  assert.ok(frame, 'account gate contains the login frame');
  assert.equal(frame.getAttribute('src'), '/login.html?embedded=1');
  assert.equal(frame.hasAttribute('allow'), false, 'no unrecognized popup Permissions Policy token');
  assert.equal(frame.hasAttribute('sandbox'), false, 'same-origin frame remains unsandboxed so popups work by default');
  assert.ok(!document.querySelector('iframe[src*="google.com"]'), 'third-party Google UI is not embedded');
  const login = new JSDOM(loginHtml).window.document;
  assert.ok(login.getElementById('loginForm'));
  assert.ok(login.getElementById('googleSignIn'));
  assert.ok(loginHtml.includes('signInWithPopup'));
  assert.ok(loginHtml.includes('signInWithRedirect'));
});

test('all password fields are in forms and all static controls have labels', () => {
  for (const [source, document] of [[html, new JSDOM(html).window.document], [loginHtml, new JSDOM(loginHtml).window.document]]) {
    for (const password of document.querySelectorAll('input[type="password"]')) {
      assert.ok(password.closest('form'), 'password field must have a form owner');
    }
    for (const control of document.querySelectorAll('input, select, textarea')) {
      assert.ok(hasLabel(document, control), `missing label for ${control.id || control.name || control.outerHTML}`);
    }
    assert.ok(source.includes('<form'), 'document contains semantic forms');
  }
});

test('every lazy-image template declares intrinsic width and height', () => {
  for (const file of ['index.html', 'js/calendar-ui.js', 'js/cinema-upgrade.js', 'js/studios-ui.js']) {
    const source = fs.readFileSync(file, 'utf8');
    const tags = source.match(/<img\b[^>]*>/gis) || [];
    for (const tag of tags) {
      if (!/loading\s*=\s*["']lazy["']/i.test(tag)) continue;
      assert.match(tag, /\bwidth\s*=\s*["']\d+["']/i, `${file}: ${tag}`);
      assert.match(tag, /\bheight\s*=\s*["']\d+["']/i, `${file}: ${tag}`);
    }
  }
});

test('install prompt uses the native banner and a single guarded prompt path', () => {
  const start = html.indexOf("window.addEventListener('beforeinstallprompt'");
  const end = html.indexOf("document.getElementById('pwaBannerCloseBtn')", start);
  assert.ok(start > -1 && end > start);
  const handler = html.slice(start, end);
  assert.ok(!handler.includes('event.preventDefault'), 'native install banner is not suppressed');
  assert.ok(handler.includes('deferredPrompt = event'));
  assert.ok(html.includes('await promptRef.prompt()'), 'install button calls the deferred prompt');
  assert.ok(html.includes("window.addEventListener('appinstalled'"), 'installed state clears stale UI');
});

test('both hosting configurations deploy and protect the login document', () => {
  const firebase = JSON.parse(fs.readFileSync('firebase.json', 'utf8'));
  const vercel = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
  for (const config of [firebase.hosting, vercel]) {
    assert.ok(config.rewrites.some((rewrite) => rewrite.source === '/login' && rewrite.destination === '/login.html'));
    for (const source of ['/login', '/login.html']) {
      assert.ok(config.headers.some((header) => header.source === source && header.headers.some((item) => item.key === 'X-Frame-Options' && item.value === 'SAMEORIGIN')), `${source} must allow only same-origin framing`);
    }
  }
  assert.ok(fs.readFileSync('scripts/build-firebase.mjs', 'utf8').includes("'login.html'"));
  assert.ok(fs.readFileSync('sw.js', 'utf8').includes("'/login.html'"));
});
