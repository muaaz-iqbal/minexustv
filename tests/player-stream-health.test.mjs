// Player server state machine + ad-slot refactor guarantees.
// Static wiring checks (always run) + a jsdom behaviour check for the
// AdSlotManager single-registry dedupe / watch caps / fullscreen pause
// (skipped only when jsdom is not installed, like upgrade-ui.test.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const idx = fs.readFileSync('index.html', 'utf8');
const mgr = fs.readFileSync('js/ad-slot-manager.js', 'utf8');
const eng = fs.readFileSync('ads-engine.js', 'utf8');
const cinema = fs.readFileSync('js/cinema-upgrade.js', 'utf8');
const gradeCss = fs.readFileSync('css/cinema-grade.css', 'utf8');
const admin = fs.readFileSync('admin.html', 'utf8');
const rules = JSON.parse(fs.readFileSync('database.rules.json', 'utf8'));

const slice = (src, from, to) => {
  const a = src.indexOf(from);
  assert.ok(a > -1, `missing ${from}`);
  const b = to ? src.indexOf(to, a + from.length) : src.length;
  assert.ok(b > a, `missing end after ${from}`);
  return src.slice(a, b);
};

test('player: 10s timeout + idle|connecting|playing|timeout|error|blocked state machine for every server', () => {
  assert.ok(idx.includes('const SERVER_CONNECT_TIMEOUT_MS = 10000;'), '10-second connection timeout');
  assert.ok(idx.includes("const SERVER_STATES = ['idle', 'connecting', 'playing', 'timeout', 'error', 'blocked'];"), 'exact state list');
  assert.ok(idx.includes('function mxServerSetState(serverKey, state, reason)'), 'state setter');
  assert.ok(idx.includes('mxArmServerTimeout(item, serverKey, token)'), 'deadline armed per attempt');
  assert.ok(idx.includes('autoAdvanceServer(item, \'timeout\')'), 'timeout auto-fails over');
  // Embed error path is immediate (not a silent 10s wait)
  assert.ok(idx.includes("newFrame.onerror = () => failEmbed('embed-blocked');"), 'iframe onerror → blocked failover');
  // Native (resolver) player participates in the same machine
  assert.ok(cinema.includes("window.mxMarkServerPlaying(src.key)"), 'native ready → playing');
  assert.ok(cinema.includes("why === 'timeout' ? 'timeout' : 'error'"), 'native failure classified');
  // MINEXUS YT participates too
  assert.ok(idx.includes("mxServerSetState('minexus_yt', mxServerStateForReason(why), why)"), 'YT embed failure classified');
  assert.ok(idx.includes('recordServerSuccess(item, serverKey)'), 'success path retained');
});

test('player: exact reason labels + error card with Retry Server / Switch Server / Open Trailer', () => {
  for (const label of ["return 'Timeout';", "return 'Embed Blocked';", "return 'Source Offline';"]) {
    assert.ok(idx.includes(label), label);
  }
  const card = slice(idx, 'function mxShowPlayerErrorCard', 'function mxRetryServer');
  for (const btn of ['Retry Server', 'Switch Server', 'Open Trailer']) {
    assert.ok(card.includes(btn), `error card button: ${btn}`);
  }
  assert.ok(card.includes('mx-stream-error-card'), 'dark-cinema error card class');
  assert.ok(idx.includes('function mxRetryServer()') && idx.includes('function mxSwitchServer()'), 'card actions wired');
  // Loader is never a dead spinner: elapsed + auto-switch hint
  assert.ok(idx.includes('id="mxConnectElapsed"') && idx.includes('id="mxConnectHint"'), 'connect diagnostics in loader');
  assert.ok(idx.includes('switching to the next server automatically'), 'auto-switch explained to viewer');
});

test('player: passive health badge per server button + structured logs (no stack traces to users)', () => {
  assert.ok(idx.includes('mx-srv-health'), 'health dot markup');
  assert.ok(idx.includes('data-health-state='), 'health state on button');
  assert.ok(idx.includes('function mxPaintServerHealth()'), 'badge repaint');
  assert.ok(idx.includes('function mxLogStreamError(serverKey, state, reason)'), 'structured logger');
  assert.ok(idx.includes("db.ref('stream_error_logs')"), 'logs pushed for admin panel');
  const logFn = slice(idx, 'function mxLogStreamError', 'function mxPaintServerHealth');
  assert.ok(!logFn.includes('.stack'), 'logger never stores a stack trace');
  assert.ok(!logFn.includes('err.message'), 'logger never stores raw error messages');
  assert.ok(rules.rules.stream_error_logs, 'stream_error_logs rules node exists');
  assert.ok(rules.rules.stream_error_logs['$logId']['.validate'].includes("'blocked'"), 'rules validate the state machine');
});

test('player: Lights Off / Fullscreen / Mini-player survive a server switch', () => {
  assert.ok(idx.includes('function mxPreservePlayerMode(oldFrame, newFrame)'), 'mode preservation helper');
  const preserve = slice(idx, 'function mxPreservePlayerMode', '/* Dark-cinema error card');
  assert.ok(preserve.includes("classList.contains('cinema-lights-off')"), 'lights-off preserved');
  assert.ok(preserve.includes('document.fullscreenElement'), 'fullscreen wrap preserved');
  assert.ok(preserve.includes('MXFX._state.dockNode = newFrame'), 'mini-player dock re-pointed at new node');
  assert.ok(idx.includes('mxPreservePlayerMode(oldFrame, newFrame)'), 'embed switch preserves mode');
  assert.ok(idx.includes('mxPreservePlayerMode(oldFrame, frame)'), 'YT switch preserves mode');
  // Dock restore resolves the LIVE node (a switch replaces it in place)
  assert.ok(cinema.includes('liveFrame.parentElement === dockFrame'), 'undock resolves live iframe node');
  assert.ok(cinema.includes('nativeVid.parentElement === dockFrame'), 'undock resolves live native node');
});

test('admin: stream error log panel + ad debug toggle (minexus.admin)', () => {
  assert.ok(admin.includes('id="streamErrorLogTable"'), 'stream error table');
  assert.ok(admin.includes('async function loadStreamErrorLogs()'), 'loader');
  assert.ok(admin.includes("db.ref('stream_error_logs')"), 'reads stream_error_logs');
  assert.ok(admin.includes('id="adDebugToggle"'), 'ad debug checkbox');
  assert.ok(admin.includes("localStorage.setItem('minexus.admin'"), 'toggle persists minexus.admin');
  assert.ok(mgr.includes("localStorage.getItem('minexus.admin')"), 'manager reads minexus.admin');
  assert.ok(mgr.includes('mx-ad-debug-panel'), 'debug panel markup class');
  assert.ok(mgr.includes('fallbackReason'), 'debug shows fallback reason');
});

test('ads: single AdSlotManager registry — duplicates can never mount twice', () => {
  assert.ok(mgr.includes('var keyRegistry = new Map();'), 'key registry');
  assert.ok(mgr.includes("el.dataset.adDuplicate = '1'"), 'duplicate marker');
  assert.ok(mgr.includes("'mx-ad-duplicate'"), 'duplicate collapse class');
  assert.ok(mgr.includes('function canMount(el)'), 'canMount gate');
  assert.ok(mgr.includes('if (rec.state === \'mounted\') return; // never mount the same slot twice'), 'double-mount guard');
  // Engine delegates instead of running its own observer/mount path
  assert.ok(eng.includes('function _managerAllows') || eng.includes('_managerAllows(el)'), 'engine manager gate');
  assert.ok(eng.includes('if (this._manager()) return;'), 'engine observer disabled when manager owns slots');
  assert.ok(eng.includes('if (!isRetry && container.querySelector(\'iframe\')) return;'), 'no stacked/nested iframes');
});

test('ads: watch caps 1 top + 1 below-player, fullscreen pause, 4s slot timeout → house promo', () => {
  assert.ok(mgr.includes('var WATCH_SLOT_CAPS = { top: 1, belowPlayer: 1 };'), 'watch caps');
  assert.ok(mgr.includes('var MAX_WATCH_AD_SLOTS = 2;'), 'watch total cap');
  assert.ok(mgr.includes("el.id === 'adSlotPlayer' || el.id === 'adsterraSlot468x60'"), 'below-player zone');
  assert.ok(eng.includes('const SLOT_TIMEOUT_MS = 4000;'), 'per-slot timeout constant');
  assert.ok(eng.includes('const graceMs = SLOT_TIMEOUT_MS;'), 'engine uses the 4s timeout');
  assert.ok(eng.includes("this._managerFail(container, 'timeout')"), 'timeout → house promo fallback');
  assert.ok(eng.includes("this._managerFail(container, 'adblock')"), 'adblock → house promo fallback');
  assert.ok(mgr.includes("document.addEventListener('fullscreenchange', onFullscreenChange);"), 'fullscreen pause listener');
  assert.ok(mgr.includes('rec.pausedFullscreen = true;'), 'slots paused in fullscreen');
  assert.ok(mgr.includes('function failSlot(el, reason)'), 'failSlot fallback API');
  assert.ok(eng.includes('_resumeAfterFullscreen()'), 'engine refills by-id slots after fullscreen exit');
  assert.ok(eng.includes('_applyCustomSlot(el, slotId, html)'), 'custom slot fill is reusable/refillable');
});

test('ads: fixed aspect-ratio reserved boxes (zero CLS) + aligned Enjoy-the-film control', () => {
  assert.ok(idx.includes('.ad-banner-slot{height:66px') && idx.includes('aspect-ratio:320/66'), 'banner reserves ratio');
  assert.ok(gradeCss.includes('.ad-banner-slot-300x250{aspect-ratio:300/250}'), '300x250 ratio');
  assert.ok(gradeCss.includes('.ad-banner-slot-728x90{aspect-ratio:728/90}'), '728x90 ratio');
  assert.ok(gradeCss.includes('.mx-ad-duplicate,.mx-ad-watch-capped{display:none!important}'), 'duplicate/capped collapse');
  // "Enjoy the film" dismiss: fixed-width, vertically centred, no jump
  assert.ok(mgr.includes("'Enjoy the film'"), 'dismiss label exists');
  assert.ok(gradeCss.includes('.mx-cinema-dock-skip{min-width:118px'), 'fixed-width skip/dismiss');
  assert.ok(gradeCss.includes('.mx-cinema-dock-skip,.mx-cinema-dock-close{align-self:center}'), 'centred dock controls');
  // Corner polish: soft desktop frame corners, hard reset in fullscreen
  assert.ok(gradeCss.includes('.player-frame-wrap:fullscreen,'), 'fullscreen corner reset');
  assert.ok(gradeCss.includes('border-radius: 20px;'), 'polished frame corners');
  assert.ok(gradeCss.includes('.srv-btn { border-radius: 10px; }'), 'soft server-button corners');
});

test('modules parse cleanly (manager + engine + upgrade)', () => {
  for (const src of [mgr, eng, cinema]) assert.doesNotThrow(() => new Function(src));
});

/* ---- Behavioural: registry dedupe / watch caps / fullscreen pause ------- */
let JSDOM = null;
try { ({ JSDOM } = await import('jsdom')); } catch { /* optional dependency */ }

test('AdSlotManager behaviour: duplicate keys, watch caps and fullscreen unmount (jsdom)', async (t) => {
  if (!JSDOM) { t.skip('jsdom not installed — run: npm i -D jsdom'); return; }
  const dom = new JSDOM(
    '<!doctype html><body><div id="viewPlayer">' +
      '<div class="ad-banner-slot" id="slotA" data-adslot="cinema-dock"></div>' +
      '<div class="ad-banner-slot" id="slotB" data-adslot="cinema-dock"></div>' +
      '<div class="ad-slot" id="adSlotPlayer"></div>' +
      '<div class="ad-slot-adsterra" id="adsterraSlot468x60"></div>' +
    '</div></body>',
    { url: 'https://minexustvs.web.app/?watch=tt21357150&type=movie', pretendToBeVisual: true, runScripts: 'outside-only' }
  );
  const w = dom.window;
  const ioCallbacks = [];
  w.IntersectionObserver = class {
    constructor(cb) { ioCallbacks.push(cb); }
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  w.eval(mgr);
  try {
    assert.ok(w.AdSlotManager, 'manager exposed');
    const d = w.document;
    const a = d.getElementById('slotA');
    const b = d.getElementById('slotB');
    w.AdSlotManager.register(a);
    w.AdSlotManager.register(b);
    assert.ok(b.classList.contains('mx-ad-duplicate'), 'second same-key slot is a duplicate');
    assert.equal(w.AdSlotManager.canMount(b), false, 'duplicate can never mount');
    assert.equal(w.AdSlotManager.canMount(a), true, 'first slot may mount');
    assert.equal(w.AdSlotManager.markMounted(a), true, 'first (top) slot mounts');
    assert.equal(w.AdSlotManager.stats().duplicates, 1, 'duplicate counted');

    // Below-player zone: exactly one of custom / adsterra468 may mount.
    const custom = d.getElementById('adSlotPlayer');
    const banner = d.getElementById('adsterraSlot468x60');
    w.AdSlotManager.register(custom);
    w.AdSlotManager.register(banner);
    assert.equal(w.AdSlotManager.markMounted(custom), true, 'below-player: first mounts');
    assert.equal(w.AdSlotManager.canMount(banner), false, 'below-player: second is capped');
    assert.ok(banner.classList.contains('mx-ad-watch-capped'), 'capped slot collapsed cleanly');
    // Releasing the first frees the zone for the other.
    w.AdSlotManager.release(custom);
    assert.equal(w.AdSlotManager.markMounted(banner), true, 'below-player: other mounts after release');

    // Fullscreen: slots outside the fullscreen element are unmounted.
    const wrap = d.createElement('div');
    d.body.appendChild(wrap);
    Object.defineProperty(d, 'fullscreenElement', { value: wrap, configurable: true });
    d.dispatchEvent(new w.Event('fullscreenchange'));
    await new Promise((r) => setTimeout(r, 20));
    const rec = w.AdSlotManager._registry.get(banner.__mxSlotId);
    assert.notEqual(rec.state, 'mounted', 'off-screen ad unmounted during fullscreen');
    assert.equal(banner.querySelector('iframe'), null, 'no live iframe left running in fullscreen');
  } finally {
    w.close();
  }
});
