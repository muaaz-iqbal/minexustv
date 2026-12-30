import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const index = fs.readFileSync('index.html', 'utf8');
const upgrade = fs.readFileSync('js/cinema-upgrade.js', 'utf8');
const sw = fs.readFileSync('sw.js', 'utf8');

function hlsHarness() {
  const scripts = [];
  const head = {
    appendChild(script) { script.parentNode = head; scripts.push(script); },
    removeChild(script) { script.parentNode = null; }
  };
  const context = vm.createContext({
    window: {},
    document: { head, createElement: () => ({}) },
    console
  });
  const start = index.indexOf('let _mxHlsPromise = null;');
  const end = index.indexOf('window.mxEnsureHls = mxEnsureHls;', start);
  assert.ok(start >= 0 && end > start, 'HLS loader must be present');
  vm.runInContext(index.slice(start, end + 'window.mxEnsureHls = mxEnsureHls;'.length), context);
  return { context, scripts };
}

test('HLS is downloaded on demand and concurrent callers share one request', async () => {
  const { context, scripts } = hlsHarness();
  assert.equal(scripts.length, 0, 'evaluating the page must not fetch HLS');
  const ensure = context.window.mxEnsureHls;
  const first = ensure();
  const second = ensure();
  assert.equal(scripts.length, 1);
  assert.match(scripts[0].src, /hls\.js@1\.5\.17/);
  context.window.Hls = { isSupported: () => true };
  scripts[0].onload();
  assert.equal(await first, context.window.Hls);
  assert.equal(await second, context.window.Hls);
  assert.equal(scripts.length, 1);
});

test('HLS download failure clears the cached promise so a retry can succeed', async () => {
  const { context, scripts } = hlsHarness();
  const ensure = context.window.mxEnsureHls;
  const failed = ensure();
  scripts[0].onerror();
  await assert.rejects(failed, /HLS download failed/);
  assert.equal(scripts[0].parentNode, null);
  const retry = ensure();
  assert.equal(scripts.length, 2, 'a failed download must not poison later playback');
  context.window.Hls = { isSupported: () => true };
  scripts[1].onload();
  assert.equal(await retry, context.window.Hls);
});

test('performance patch keeps Firebase local and HLS out of initial script tags', () => {
  assert.ok(fs.existsSync('vendor/firebase-compat.js'));
  assert.ok(index.includes('/vendor/firebase-compat.js'));
  assert.ok(!index.includes('firebase-analytics-compat'));
  assert.ok(!index.includes('https://www.gstatic.com/firebasejs/'));
  assert.ok(!/<script[^>]+src=["']https:\/\/cdn\.jsdelivr\.net\/npm\/hls\.js/.test(index));
  assert.ok(index.includes('window.mxEnsureHls = mxEnsureHls'));
  assert.ok(upgrade.includes('await window.mxEnsureHls()'));
});

test('service worker bypasses remote Firebase services but not the local vendor bundle', () => {
  const start = sw.indexOf('const BYPASS_PATTERNS = [');
  const end = sw.indexOf('function shouldBypass', start);
  assert.ok(start >= 0 && end > start);
  const context = vm.createContext({});
  vm.runInContext(sw.slice(start, end) + '\n' + sw.slice(end, sw.indexOf('self.addEventListener', end)), context);
  assert.equal(context.shouldBypass('https://minexustvs.web.app/vendor/firebase-compat.js'), false);
  assert.equal(context.shouldBypass('https://project.firebaseio.com/users.json'), true);
  assert.equal(context.shouldBypass('https://minexustvs.web.app/admin.html'), true);
  assert.ok(sw.includes("const isAppScript = pathname === '/mx-domain.js';"));
});

function serviceWorkerRuntime(cachedResponses = {}) {
  const listeners = {};
  const stored = new Map(Object.entries(cachedResponses));
  const networkRequests = [];
  const cache = {
    addAll: async () => {},
    put: async (request, response) => { stored.set(request.url, response); }
  };
  const response = (body) => ({
    ok: true,
    type: 'basic',
    body,
    clone() { return response(body); }
  });
  const context = vm.createContext({
    self: {
      location: { origin: 'https://example.test' },
      addEventListener: (name, handler) => { listeners[name] = handler; },
      skipWaiting: () => {},
      clients: { claim: async () => {} }
    },
    caches: {
      open: async () => cache,
      match: async (request) => stored.get(request.url),
      keys: async () => [],
      delete: async () => true
    },
    fetch: async (request) => {
      networkRequests.push(request.url);
      return response('network');
    },
    URL,
    Response: class Response {
      constructor(body, init = {}) { this.body = body; this.status = init.status || 200; }
    },
    console
  });
  vm.runInContext(sw, context);
  return { listeners, stored, networkRequests };
}

function workerRequest(url) {
  return {
    method: 'GET', url, mode: 'same-origin',
    headers: { get: () => '' }
  };
}

test('service worker fetch handler caches the local bundle but bypasses private Firebase requests', async () => {
  const vendorUrl = 'https://example.test/vendor/firebase-compat.js?v=20261230perf';
  const cached = { ok: true, type: 'basic', body: 'cached bundle' };
  const h = serviceWorkerRuntime({ [vendorUrl]: cached });
  let pending;
  h.listeners.fetch({ request: workerRequest(vendorUrl), respondWith: (value) => { pending = value; } });
  assert.ok(pending, 'the local static bundle must use the service-worker fetch handler');
  assert.equal(await pending, cached, 'a cached bundle should be served immediately');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(h.networkRequests, [vendorUrl], 'stale-while-revalidate should refresh in the background');

  const privateUrl = 'https://project.firebaseio.com/users/user-1.json';
  let privateHandled = false;
  h.listeners.fetch({ request: workerRequest(privateUrl), respondWith: () => { privateHandled = true; } });
  assert.equal(privateHandled, false, 'private Firebase traffic must not be intercepted');
  assert.deepEqual(h.networkRequests, [vendorUrl]);
});

test('local Firebase bundle has no unresolved SDK placeholder and ships its license', () => {
  const bundle = fs.readFileSync('vendor/firebase-compat.js', 'utf8');
  assert.ok(!bundle.includes('${JSCORE_VERSION}'));
  assert.ok(bundle.includes('SDK_VERSION:"10.12.2"'));
  const license = fs.readFileSync('vendor/firebase-compat.LICENSE.txt', 'utf8');
  assert.match(license, /Apache License/);
  assert.match(license, /Version 2\.0/);
  const notices = fs.readFileSync('vendor/firebase-compat.THIRD_PARTY_NOTICES.txt', 'utf8');
  assert.match(notices, /idb 7\.1\.1/);
  assert.match(notices, /ISC License/);
  assert.match(notices, /tslib 2\.9\.1/);
  assert.match(notices, /0BSD/);
  assert.match(license, /THIRD_PARTY_NOTICES/);
});

test('hosting configs cache the versioned local Firebase bundle', () => {
  for (const file of ['firebase.json', 'vercel.json']) {
    const config = JSON.parse(fs.readFileSync(file, 'utf8'));
    const headers = config.hosting ? config.hosting.headers : config.headers;
    assert.ok(headers.some((entry) => entry.source === '/vendor/firebase-compat.js' && /immutable/.test(entry.headers.find((h) => h.key === 'Cache-Control').value)), file);
  }
});
