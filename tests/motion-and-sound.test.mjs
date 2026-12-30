import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const idx = fs.readFileSync('index.html', 'utf8');
const sfx = fs.readFileSync('js/sound-fx.js', 'utf8');
const motion = fs.readFileSync('js/mx-motion.js', 'utf8');
const css = fs.readFileSync('css/cinema-grade.css', 'utf8');
const sw = fs.readFileSync('sw.js', 'utf8');

/* ---- Player compatibility and popup/ad protection ------------------ */
test('external player frames are unsandboxed while ad frames stay contained', () => {
  const initialFrame = idx.match(/<iframe id="cinemaFrame"[\s\S]*?<\/iframe>/)?.[0] || '';
  assert.ok(initialFrame, 'main player iframe must exist');
  assert.ok(!initialFrame.includes('sandbox='), '2Embed and similar providers reject a sandbox');

  const customStart = idx.indexOf('const newFrame = document.createElement');
  const customEnd = idx.indexOf('let settled = false;', customStart);
  assert.ok(customStart > -1 && customEnd > customStart, 'custom server frame factory must exist');
  const customFactory = idx.slice(customStart, customEnd);
  assert.ok(customFactory.includes('mxPreparePlayerFrame(newFrame'), 'custom servers use the shared frame policy');
  assert.ok(!customFactory.includes("setAttribute('sandbox'"), 'custom server frames must not be sandboxed');

  const ytStart = idx.indexOf('function mxMountYtIframe');
  const ytEnd = idx.indexOf('let settled = false;', ytStart);
  assert.ok(ytStart > -1 && ytEnd > ytStart, 'YouTube frame factory must exist');
  const ytFactory = idx.slice(ytStart, ytEnd);
  assert.ok(ytFactory.includes('mxPreparePlayerFrame(frame'), 'YouTube uses the same reload/dock policy');
  assert.ok(!ytFactory.includes("setAttribute('sandbox'"), 'YouTube fallback must not reintroduce a sandbox');
  assert.ok(idx.includes("frame.removeAttribute('sandbox');"), 'replacement/dock path re-asserts compatibility');

  const adController = fs.readFileSync('js/ad-controller.js', 'utf8');
  const adStart = adController.indexOf('frame.src =');
  const adEnd = adController.indexOf('record.frame = frame;', adStart);
  assert.ok(adStart > -1 && adEnd > adStart, 'ad frame factory must exist');
  const adFactory = adController.slice(adStart, adEnd);
  assert.ok(adFactory.includes("frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms');"));
  assert.ok(!/allow-popups|allow-top-navigation/.test(adFactory), 'first-party ads cannot open popups or redirect the top page');
});

/* ---- Sound engine -------------------------------------------------- */
test('sound engine synthesises every recipe and honours the mute key', () => {
  assert.ok(sfx.includes('AudioContext'), 'must use the Web Audio API');
  assert.ok(sfx.includes('win.MX_SFX'), 'must expose the public API');
  for (const name of ['click', 'tap', 'toggle', 'success', 'error', 'splash']) {
    assert.ok(sfx.includes(name + ':'), 'missing sound recipe: ' + name);
  }
  assert.ok(sfx.includes('mizanflix_sfx_v1'), 'mute preference must persist');
  assert.ok(sfx.includes('splashQueued'), 'the intro stinger must be queued until the first gesture');
  assert.ok(sfx.includes('setEnabled') && sfx.includes('isEnabled'), 'must expose mute controls');
});

/* ---- Motion helpers ------------------------------------------------ */
test('motion helpers are fail-safe and reduced-motion aware', () => {
  assert.ok(motion.includes('IntersectionObserver'), 'scroll reveal needs an observer');
  assert.ok(motion.includes('mx-reveal-ready'), 'hidden state must be gated behind a JS-added class');
  assert.ok(motion.includes('mx-ripple-ink'), 'ripple ink element missing');
  assert.ok(motion.includes('prefers-reduced-motion'), 'must respect reduced motion');
  assert.ok(motion.includes('revealAll'), 'must have a safety net that reveals everything');
});

/* ---- Wiring -------------------------------------------------------- */
test('index.html loads both engines and exposes the settings toggle', () => {
  assert.ok(idx.includes('/js/sound-fx.js'), 'sound engine not loaded');
  assert.ok(idx.includes('/js/mx-motion.js'), 'motion engine not loaded');
  assert.ok(idx.includes('id="setSoundFx"'), 'sound toggle missing from settings');
  assert.ok(idx.includes('MX_SFX.splash()'), 'splash stinger not hooked');
  assert.ok(idx.includes('mx-splash-eq'), 'splash equaliser bars missing');
});

test('motion pack CSS ships every keyframe and a reduced-motion guard', () => {
  assert.ok(css.includes('MOTION PACK'), 'motion pack header missing');
  for (const kf of ['mxRippleOut', 'mxSrvPulse', 'mxLogoBreathe', 'mxUnderlineIn', 'mxEqBar']) {
    assert.ok(css.includes('@keyframes ' + kf), 'missing keyframes: ' + kf);
  }
  assert.ok(css.includes('html.mx-reveal-ready .mx-reveal'), 'reveal hidden state must be gated');
  assert.ok(css.includes('@media (prefers-reduced-motion: reduce)'), 'motion pack needs a reduced-motion guard');
});

test('service worker cache is bumped so returning visitors get the upgrade', () => {
  assert.ok(!sw.includes('v34-'), 'cache version must be bumped past the previous release');
  assert.ok(/CACHE_VERSION = 'mizanflix-cinema-v\d+/.test(sw), 'cache version must follow the naming scheme');
});
