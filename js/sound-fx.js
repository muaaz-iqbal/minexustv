/* Mizanflix Cinema — Sound FX engine
 *
 * Every sound is synthesised on the fly with the Web Audio API, so the site
 * ships zero audio files and pays zero network cost for them.
 *
 * Sounds: click, tap, toggle, success, error, splash (the intro stinger).
 *
 * Browser policy: an AudioContext may not make noise before the visitor has
 * interacted with the page. The splash intro plays on load, so its sound is
 * queued and fired on the first gesture instead of being lost.
 *
 * The mute preference persists in localStorage under `mizanflix_sfx_v1`.
 */
(function (win, doc) {
  'use strict';

  var KEY = 'mizanflix_sfx_v1';
  var ctx = null;
  var master = null;
  var enabled = true;
  var unlocked = false;
  var splashQueued = false;

  try {
    enabled = win.localStorage.getItem(KEY) !== 'off';
  } catch (_) {}

  function ensureCtx() {
    if (ctx) return ctx;
    var AC = win.AudioContext || win.webkitAudioContext;
    if (!AC) return null;
    try {
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.32;
      master.connect(ctx.destination);
    } catch (_) {
      ctx = null;
    }
    return ctx;
  }

  /* Browsers keep the context suspended until a real user gesture. */
  function unlock() {
    if (unlocked) return;
    var c = ensureCtx();
    if (!c) return;
    if (c.state === 'suspended') {
      try { c.resume().catch(function () {}); } catch (_) {}
    }
    unlocked = true;
    if (splashQueued) {
      splashQueued = false;
      // Let the context settle before the stinger so the first note is not clipped.
      setTimeout(function () { play('splash'); }, 60);
    }
  }

  function tone(o) {
    var c = ensureCtx();
    if (!c || !master || !enabled) return;
    var t0 = c.currentTime + (o.when || 0);
    var dur = o.dur || 0.08;
    var osc = c.createOscillator();
    var g = c.createGain();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(o.freq, t0);
    if (o.slideTo) {
      try {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.slideTo), t0 + dur);
      } catch (_) {}
    }
    var peak = o.gain == null ? 0.4 : o.gain;
    var attack = Math.min(0.014, dur * 0.35);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.03);
  }

  var RECIPES = {
    /* Crisp UI tick — the default for buttons, tabs and cards. */
    click: function () {
      tone({ freq: 1500, slideTo: 950, dur: 0.055, type: 'triangle', gain: 0.30 });
      tone({ freq: 3000, dur: 0.025, type: 'sine', gain: 0.10 });
    },
    /* Softer tick for rapid-fire controls (server switch, filters). */
    tap: function () {
      tone({ freq: 820, slideTo: 620, dur: 0.045, type: 'sine', gain: 0.22 });
    },
    /* Two-note rise for toggles and switches. */
    toggle: function () {
      tone({ freq: 660, dur: 0.06, type: 'triangle', gain: 0.24 });
      tone({ freq: 990, dur: 0.08, type: 'triangle', gain: 0.22, when: 0.055 });
    },
    /* Major arpeggio — successful action (server selected, saved, copied). */
    success: function () {
      tone({ freq: 523.25, dur: 0.10, type: 'sine', gain: 0.24 });
      tone({ freq: 659.25, dur: 0.10, type: 'sine', gain: 0.22, when: 0.075 });
      tone({ freq: 783.99, dur: 0.16, type: 'sine', gain: 0.20, when: 0.15 });
    },
    /* Low buzz — a failed or blocked action. */
    error: function () {
      tone({ freq: 190, slideTo: 120, dur: 0.16, type: 'sawtooth', gain: 0.18 });
    },
    /* Intro stinger: rising sweep into a bright cinema chord. */
    splash: function () {
      tone({ freq: 160, slideTo: 880, dur: 0.85, type: 'sine', gain: 0.20 });
      tone({ freq: 80, slideTo: 300, dur: 0.85, type: 'triangle', gain: 0.14 });
      tone({ freq: 392.00, dur: 0.95, type: 'sine', gain: 0.15, when: 0.72 });
      tone({ freq: 523.25, dur: 0.95, type: 'sine', gain: 0.13, when: 0.72 });
      tone({ freq: 659.25, dur: 1.05, type: 'sine', gain: 0.11, when: 0.72 });
      tone({ freq: 1046.50, dur: 0.60, type: 'triangle', gain: 0.07, when: 0.78 });
    }
  };

  function play(name) {
    if (!enabled) return;
    var fn = RECIPES[name];
    if (!fn) return;
    if (!unlocked) {
      // Not allowed to make noise yet — remember the stinger for later.
      if (name === 'splash') splashQueued = true;
      return;
    }
    fn();
  }

  function setEnabled(on) {
    enabled = !!on;
    try { win.localStorage.setItem(KEY, enabled ? 'on' : 'off'); } catch (_) {}
    if (enabled) {
      unlock();
      play('toggle');
    }
    return enabled;
  }

  function isEnabled() { return enabled; }

  /* ---- Global click sounds ------------------------------------------------
     One delegated listener covers every button, tab, pill, card and link in
     the app, so no individual handler needs to know about audio. */
  var SOUND_SELECTOR = [
    'button', '.btn', '.nav-tab', '.tab-btn', '.filter-pill', '.srv-btn',
    '.card', '.mx-theme-chip', '.settings-row .switch', 'a[href]',
    '.mx-rail-btn', '.cal-tab', '.mc-cal-day', '.home-quick-pill'
  ].join(',');

  function onPointer(e) {
    unlock();
    if (!enabled) return;
    var t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('.srv-btn')) { play('tap'); return; }
    if (t.closest(SOUND_SELECTOR)) { play('click'); return; }
    if (t.closest('input[type="checkbox"], input[type="radio"], .switch')) { play('toggle'); }
  }

  function onKey(e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    var t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('button, a[href], input, .switch, [role="button"]')) {
      unlock();
      play('click');
    }
  }

  if (doc.addEventListener) {
    doc.addEventListener('pointerdown', onPointer, { passive: true });
    doc.addEventListener('keydown', onKey);
    // Any first touch/click anywhere unlocks audio for the rest of the visit.
    ['pointerdown', 'keydown', 'touchstart'].forEach(function (ev) {
      win.addEventListener(ev, unlock, { once: true, passive: true });
    });
  }

  /* The splash markup and its inline engine run during parsing, before this
     deferred file executes. If the intro is already on screen, queue its
     stinger so it still fires on the visitor's first gesture. */
  (function queueIntroIfRunning() {
    try {
      var sp = doc.getElementById('mxCinemaSplash');
      if (sp && sp.classList && sp.classList.contains('active')) play('splash');
    } catch (_) {}
  })();

  win.MX_SFX = {
    play: play,
    click: function () { play('click'); },
    tap: function () { play('tap'); },
    toggle: function () { play('toggle'); },
    success: function () { play('success'); },
    error: function () { play('error'); },
    splash: function () { play('splash'); },
    setEnabled: setEnabled,
    isEnabled: isEnabled
  };
})(window, document);
