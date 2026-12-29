import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const idx = fs.readFileSync('index.html', 'utf8');
const sfx = fs.readFileSync('js/sound-fx.js', 'utf8');
const motion = fs.readFileSync('js/mx-motion.js', 'utf8');
const css = fs.readFileSync('css/cinema-grade.css', 'utf8');
const sw = fs.readFileSync('sw.js', 'utf8');

/* ---- Pop-under / new-tab ads on server click ---------------------- */
test('player iframes are sandboxed without allow-popups', () => {
  const values = [];
  for (const m of idx.matchAll(/sandbox="([^"]*)"/g)) values.push(m[1]);
  for (const m of idx.matchAll(/setAttribute\('sandbox', '([^']*)'\)/g)) values.push(m[1]);

  assert.ok(values.length >= 3, 'static, embed and YouTube iframes must all be sandboxed');

  for (const v of values) {
    assert.ok(!/\ballow-popups\b/.test(v), 'a player sandbox must never allow popups: ' + v);
    assert.ok(!/\ballow-top-navigation\b/.test(v), 'a player sandbox must never allow top navigation: ' + v);
    assert.ok(v.includes('allow-scripts'), 'player needs scripts to play: ' + v);
    assert.ok(v.includes('allow-same-origin'), 'player needs its own origin for cookies/storage: ' + v);
  }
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
