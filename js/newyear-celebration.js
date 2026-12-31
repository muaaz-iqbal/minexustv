/* Mizanflix Cinema — New Year 2027 celebration (fireworks + confetti + card).
 *
 * Non-blocking by design: creates its DOM lazily on the festive window or on
 * demand, never runs during initial paint, respects prefers-reduced-motion,
 * pauses when the tab is hidden, and cleans up its canvas when finished.
 * Public API: window.MizanflixNewYear.celebrate() / .close() / .init()
 */
(function (root) {
  'use strict';

  var YEAR = 2027;
  var DURATION_MS = 13500;
  var MAX_PARTICLES = 1100;
  var PALETTE = ['#f5c518', '#ffd86b', '#e50914', '#ff4b5c', '#00d2ff', '#7fe3ff', '#b388ff', '#ffffff'];
  var SESSION_KEY = 'mx_newyear_' + YEAR + '_shown';

  var stage = null;
  var canvas = null;
  var ctx = null;
  var launcher = null;
  var rafId = 0;
  var running = false;
  var startTs = 0;
  var lastTs = 0;
  var rockets = [];
  var sparks = [];
  var confetti = [];
  var finaleFired = false;
  var nextLaunch = 0;
  var reducedMotion = false;
  var onVisibility = null;
  var onKey = null;
  var onResize = null;

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  }

  function prefersReducedMotion() {
    try {
      return root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (_) {
      return false;
    }
  }

  function isFestiveWindow(now) {
    var d = now || new Date();
    var m = d.getMonth();
    var day = d.getDate();
    var hour = d.getHours();
    // Dec 28 – Jan 3: launcher available to replay anytime.
    return (m === 11 && day >= 28) || (m === 0 && day <= 3);
  }

  function isAutoShowMoment(now) {
    var d = now || new Date();
    var m = d.getMonth();
    var day = d.getDate();
    var hour = d.getHours();
    return (m === 11 && day === 31 && hour >= 18) || (m === 0 && day === 1 && hour < 6);
  }

  function buildDom() {
    if (stage) return;

    canvas = el('canvas');
    canvas.id = 'mxNewYearCanvas';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.appendChild(canvas);
    try { ctx = canvas.getContext('2d'); } catch (_) { ctx = null; }

    stage = el('div', 'mx-ny-stage');
    stage.id = 'mxNewYearStage';
    stage.setAttribute('role', 'dialog');
    stage.setAttribute('aria-label', 'Happy New Year ' + YEAR + ' celebration');
    stage.setAttribute('aria-modal', 'false');

    var card = el('div', 'mx-ny-card');
    ['s1', 's2', 's3', 's4'].forEach(function (c) { card.appendChild(el('span', 'mx-ny-spark ' + c)); });
    card.appendChild(el('div', 'mx-ny-kicker', '✦ MIZANFLIX CINEMA ✦'));
    card.appendChild(el('div', 'mx-ny-year', String(YEAR)));
    card.appendChild(el('div', 'mx-ny-title', 'HAPPY NEW YEAR!'));
    card.appendChild(el('p', 'mx-ny-sub',
      'Naya saal, naye blockbusters, naye dekhte hue — thank you for making Mizanflix Cinema part of your cinema nights. ✨'));

    var actions = el('div', 'mx-ny-actions');
    var again = el('button', 'mx-ny-btn primary', '🎆 Fireworks again');
    again.type = 'button';
    again.addEventListener('click', function () { celebrate({ force: true }); });
    var closeBtn = el('button', 'mx-ny-btn', '✕ Close');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', close);
    actions.appendChild(again);
    actions.appendChild(closeBtn);
    card.appendChild(actions);
    stage.appendChild(card);
    document.body.appendChild(stage);

    launcher = el('button', 'mx-ny-launcher');
    launcher.id = 'mxNewYearLauncher';
    launcher.type = 'button';
    launcher.appendChild(el('span', null, '🎉 Happy New Year'));
    launcher.appendChild(el('span', 'mx-ny-launcher-pill', String(YEAR)));
    launcher.addEventListener('click', function () { celebrate({ force: true }); });
    document.body.appendChild(launcher);

    onKey = function (e) {
      if (e.key === 'Escape' && stage && stage.classList.contains('mx-ny-active')) close();
    };
    onResize = function () { sizeCanvas(); };
    onVisibility = function () {
      if (document.hidden) pause();
      else if (running) resume();
    };
    document.addEventListener('keydown', onKey);
    root.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVisibility);
    sizeCanvas();
  }

  function sizeCanvas() {
    if (!canvas) return;
    var dpr = Math.min(root.devicePixelRatio || 1, 1.5);
    canvas.width = Math.floor(root.innerWidth * dpr);
    canvas.height = Math.floor(root.innerHeight * dpr);
    if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function addRocket(targetX, targetY, style) {
    if (rockets.length > 14) return;
    rockets.push({
      x: targetX + (Math.random() - 0.5) * 90,
      y: root.innerHeight + 12,
      tx: targetX,
      ty: targetY,
      vx: (targetX - (targetX + (Math.random() - 0.5) * 90)) / 34,
      vy: -(10 + Math.random() * 4),
      color: PALETTE[(Math.random() * PALETTE.length) | 0],
      style: style || (Math.random() < 0.3 ? 'willow' : 'peony'),
      trail: []
    });
  }

  function burst(x, y, color, style) {
    var count = style === 'grand' ? 115 : (style === 'willow' ? 75 : 88);
    for (var i = 0; i < count && sparks.length < MAX_PARTICLES; i++) {
      var angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.14;
      var speed = (style === 'grand' ? 2.6 : 2.0) + Math.random() * (style === 'willow' ? 2.8 : 3.4);
      sparks.push({
        x: x, y: y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: 1,
        decay: (style === 'willow' ? 0.008 : 0.012) + Math.random() * 0.008,
        gravity: style === 'willow' ? 0.075 : 0.045,
        size: 1.2 + Math.random() * 1.8,
        color: Math.random() < 0.22 ? PALETTE[(Math.random() * PALETTE.length) | 0] : color,
        twinkle: Math.random() < 0.4
      });
    }
  }

  function addConfetti() {
    var w = root.innerWidth;
    for (var i = 0; i < 85; i++) {
      confetti.push({
        x: Math.random() * w,
        y: -20 - Math.random() * root.innerHeight * 0.7,
        vx: (Math.random() - 0.5) * 1.4,
        vy: 1.4 + Math.random() * 2.2,
        w: 4 + Math.random() * 5,
        h: 8 + Math.random() * 9,
        rot: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * 0.16,
        sway: Math.random() * Math.PI * 2,
        color: PALETTE[(Math.random() * PALETTE.length) | 0]
      });
    }
  }

  function frame(now) {
    if (!running) return;
    if (!lastTs) lastTs = now;
    var dt = Math.min(2, (now - lastTs) / 16.67);
    lastTs = now;
    var elapsed = now - startTs;

    if (ctx) {
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = 'rgba(5,6,11,0.20)';
      ctx.fillRect(0, 0, root.innerWidth, root.innerHeight);
      ctx.globalCompositeOperation = 'lighter';

      // Launch scheduled rockets
      if (elapsed >= nextLaunch && elapsed < DURATION_MS - 2400) {
        addRocket(root.innerWidth * (0.14 + Math.random() * 0.72), root.innerHeight * (0.12 + Math.random() * 0.34));
        nextLaunch = elapsed + 280 + Math.random() * 420;
      }
      // Grand finale
      if (!finaleFired && elapsed > DURATION_MS - 3200) {
        finaleFired = true;
        for (var f = 0; f < 4; f++) {
          addRocket(root.innerWidth * (0.2 + f * 0.2), root.innerHeight * (0.14 + Math.random() * 0.16), 'grand');
        }
      }

      // Rockets rising
      for (var r = rockets.length - 1; r >= 0; r--) {
        var rocket = rockets[r];
        rocket.trail.push({ x: rocket.x, y: rocket.y });
        if (rocket.trail.length > 10) rocket.trail.shift();
        rocket.x += rocket.vx * dt;
        rocket.y += rocket.vy * dt;
        rocket.vy += 0.13 * dt;
        ctx.strokeStyle = rocket.color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (var t = 0; t < rocket.trail.length; t++) {
          var p = rocket.trail[t];
          if (t === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
        }
        ctx.lineTo(rocket.x, rocket.y);
        ctx.stroke();
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(rocket.x, rocket.y, 2, 0, Math.PI * 2);
        ctx.fill();
        if (rocket.y <= rocket.ty || rocket.vy >= -1) {
          burst(rocket.x, rocket.y, rocket.color, rocket.style);
          rockets.splice(r, 1);
        }
      }

      // Burst sparks
      for (var s = sparks.length - 1; s >= 0; s--) {
        var sp = sparks[s];
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;
        sp.vx *= Math.pow(0.985, dt);
        sp.vy = sp.vy * Math.pow(0.985, dt) + sp.gravity * dt;
        sp.life -= sp.decay * dt;
        if (sp.life <= 0) { sparks.splice(s, 1); continue; }
        var alpha = sp.twinkle ? sp.life * (0.55 + Math.random() * 0.45) : sp.life;
        ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
        ctx.fillStyle = sp.color;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, sp.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // Confetti ribbons (normal blending so they stay crisp)
      ctx.globalCompositeOperation = 'source-over';
      for (var c = confetti.length - 1; c >= 0; c--) {
        var cf = confetti[c];
        cf.x += (cf.vx + Math.sin(cf.sway) * 0.8) * dt;
        cf.y += cf.vy * dt;
        cf.rot += cf.spin * dt;
        cf.sway += 0.05 * dt;
        if (cf.y > root.innerHeight + 30) { confetti.splice(c, 1); continue; }
        ctx.save();
        ctx.translate(cf.x, cf.y);
        ctx.rotate(cf.rot);
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = cf.color;
        ctx.fillRect(-cf.w / 2, -cf.h / 2, cf.w, cf.h);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    }

    if (elapsed >= DURATION_MS && !rockets.length && !sparks.length) {
      stopCanvas();
      return;
    }
    rafId = root.requestAnimationFrame(frame);
  }

  function stopCanvas() {
    if (rafId) { root.cancelAnimationFrame(rafId); rafId = 0; }
    running = false;
    rockets = [];
    sparks = [];
    confetti = [];
    if (ctx && canvas) ctx.clearRect(0, 0, root.innerWidth, root.innerHeight);
    if (canvas) canvas.classList.remove('mx-ny-active');
  }

  function pause() {
    if (rafId) { root.cancelAnimationFrame(rafId); rafId = 0; }
  }

  function resume() {
    if (!running || rafId) return;
    lastTs = 0;
    rafId = root.requestAnimationFrame(frame);
  }

  function startCanvas() {
    if (!ctx || reducedMotion) return;
    sizeCanvas();
    running = true;
    startTs = performance.now();
    lastTs = 0;
    nextLaunch = 0;
    finaleFired = false;
    rockets = [];
    sparks = [];
    confetti = [];
    canvas.classList.add('mx-ny-active');
    addConfetti();
    addRocket(root.innerWidth * 0.3, root.innerHeight * 0.24, 'grand');
    addRocket(root.innerWidth * 0.7, root.innerHeight * 0.2, 'grand');
    if (!rafId) rafId = root.requestAnimationFrame(frame);
  }

  function showCard() {
    if (!stage) return;
    stage.classList.remove('mx-ny-closing');
    stage.classList.add('mx-ny-active');
  }

  function close() {
    if (stage) {
      stage.classList.add('mx-ny-closing');
      root.setTimeout(function () {
        if (stage) stage.classList.remove('mx-ny-active', 'mx-ny-closing');
      }, 420);
    }
    stopCanvas();
  }

  function celebrate(options) {
    var opts = options || {};
    if (!document.body) return;
    reducedMotion = prefersReducedMotion();
    buildDom();
    showCard();
    if (!opts.silent) {
      try { root.sessionStorage.setItem(SESSION_KEY, '1'); } catch (_) {}
    }
    if (!reducedMotion) startCanvas();
  }

  function afterSplash(fn) {
    var splash = document.getElementById('mxCinemaSplash');
    if (splash && splash.style.display !== 'none' && !splash.hidden) {
      var done = false;
      var fire = function () {
        if (done) return;
        done = true;
        document.removeEventListener('mx-splash-done', fire);
        root.clearTimeout(timer);
        root.setTimeout(fn, 450);
      };
      var timer = root.setTimeout(fire, 6500);
      document.addEventListener('mx-splash-done', fire);
    } else {
      root.setTimeout(fn, 600);
    }
  }

  function init() {
    var params = {};
    try { params = new URLSearchParams(root.location.search); } catch (_) {}
    var forced = params.get('newyear') === '1';

    var schedule = function () {
      if (forced) {
        celebrate({ silent: true });
        return;
      }
      var now = new Date();
      if (isFestiveWindow(now)) {
        buildDom();
        if (launcher) launcher.classList.add('mx-ny-show');
      }
      var seen = false;
      try { seen = root.sessionStorage.getItem(SESSION_KEY) === '1'; } catch (_) {}
      if (!seen && isAutoShowMoment(now)) {
        afterSplash(function () { celebrate(); });
      }
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', function () {
        root.setTimeout(schedule, 900);
      });
    } else {
      root.setTimeout(schedule, 900);
    }
  }

  var api = {
    YEAR: YEAR,
    celebrate: celebrate,
    close: close,
    init: init,
    isFestiveWindow: isFestiveWindow,
    isAutoShowMoment: isAutoShowMoment
  };
  root.MizanflixNewYear = api;
  if (typeof root.document !== 'undefined') init();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
