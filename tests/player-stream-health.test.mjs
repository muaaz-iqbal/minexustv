// Player server state machine and shared layout guarantees.
// Advertising lifecycle behaviour lives in mizanora-ads.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const idx = fs.readFileSync('index.html', 'utf8');
const engine = fs.readFileSync('js/mizanora-ads.js', 'utf8');
const adCss = fs.readFileSync('css/mizanora-ads.css', 'utf8');
const cinema = fs.readFileSync('js/cinema-upgrade.js', 'utf8');
const gradeCss = fs.readFileSync('css/cinema-grade.css', 'utf8');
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
  // MIZANFLIX YT participates too
  assert.ok(idx.includes("mxServerSetState('mizanflix_yt', mxServerStateForReason(why), why)"), 'YT embed failure classified');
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

test('ads: only a filled creative reserves space (zero CLS) + aligned Enjoy-the-film control', () => {
  assert.ok(adCss.includes('.mz-ad-filled'), 'space is reserved by the filled state, not an empty shell');
  assert.ok(adCss.includes('aspect-ratio: 16/9'), 'video creatives keep a stable ratio');
  assert.ok(adCss.includes('aspect-ratio: 16/10'), 'product creatives keep a stable ratio');
  assert.ok(gradeCss.includes('.mx-ad-duplicate,.mx-ad-watch-capped{display:none!important}'), 'duplicate/capped collapse');
  // "Enjoy the film" dismiss: fixed-width, vertically centred, no jump
  assert.ok(gradeCss.includes('.mx-cinema-dock-skip{min-width:118px'), 'fixed-width skip/dismiss');
  assert.ok(gradeCss.includes('.mx-cinema-dock-skip,.mx-cinema-dock-close{align-self:center}'), 'centred dock controls');
  // Corner polish: soft desktop frame corners, hard reset in fullscreen
  assert.ok(gradeCss.includes('.player-frame-wrap:fullscreen,'), 'fullscreen corner reset');
  assert.ok(gradeCss.includes('border-radius: 20px;'), 'polished frame corners');
  assert.ok(gradeCss.includes('.srv-btn { border-radius: 10px; }'), 'soft server-button corners');
});

test('modules parse cleanly (ad engine + upgrade)', () => {
  for (const src of [engine, cinema]) assert.doesNotThrow(() => new Function(src));
});
