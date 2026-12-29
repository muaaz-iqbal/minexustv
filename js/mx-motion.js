/* Mizanflix Cinema — motion helpers (2026-12-29)
 *
 * Two behaviours, both purely additive and both fail-safe:
 *
 *  1. Scroll reveal — content fades/rises into view once. The hidden state is
 *     only ever applied after this file adds `.mx-reveal-ready` to <html>, so
 *     if anything goes wrong the content is simply visible.
 *  2. Button ripple — a material-style ink spread on press, positioned from the
 *     real pointer coordinates.
 *
 * Both honour `prefers-reduced-motion` (the CSS drops the animation; here we
 * skip the observer entirely so no work is done for visitors who opted out).
 */
(function (win, doc) {
  'use strict';

  var reduced = false;
  try {
    reduced = win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch (_) {}

  /* ---------------- 1. Scroll reveal ---------------- */

  var REVEAL_SELECTOR = [
    '.card',
    '.section-inner',
    '.settings-row',
    '.mx-dev-stats',
    '.footer',
    '.mx-feed-row',
    '.cal-day',
    '.mx-actors-card'
  ].join(',');

  function revealAll() {
    var nodes = doc.querySelectorAll('.mx-reveal:not(.mx-in)');
    for (var i = 0; i < nodes.length; i++) nodes[i].classList.add('mx-in');
  }

  function initReveal() {
    if (reduced || !win.IntersectionObserver) return;
    var root = doc.documentElement;
    if (!root || !root.classList) return;

    var io = new IntersectionObserver(function (entries) {
      for (var i = 0; i < entries.length; i++) {
        if (entries[i].isIntersecting) {
          entries[i].target.classList.add('mx-in');
          io.unobserve(entries[i].target);
        }
      }
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.06 });

    function scan() {
      var nodes = doc.querySelectorAll(REVEAL_SELECTOR);
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        if (n.classList.contains('mx-reveal') || n.classList.contains('mx-in')) continue;
        // Never animate anything inside the video player — it would flicker.
        if (n.closest && n.closest('.player-wrap, #cinemaFrame, .in-player')) continue;
        n.classList.add('mx-reveal');
        io.observe(n);
      }
    }

    root.classList.add('mx-reveal-ready');
    scan();

    // Cards and rows are rendered continuously; re-scan, but never on every tick.
    var queued = false;
    function schedule() {
      if (queued) return;
      queued = true;
      win.requestAnimationFrame(function () {
        queued = false;
        scan();
      });
    }
    if (win.MutationObserver) {
      try {
        new MutationObserver(schedule).observe(doc.body, { childList: true, subtree: true });
      } catch (_) {}
    }

    // Hard safety net: nothing may stay hidden for more than 4 seconds.
    win.setTimeout(revealAll, 4000);
  }

  /* ---------------- 2. Button ripple ---------------- */

  var RIPPLE_SELECTOR = 'button, .btn, .nav-tab, .tab-btn, .filter-pill, .srv-btn, .cal-tab, .home-quick-pill';

  function spawnRipple(host, x, y) {
    var rect = host.getBoundingClientRect();
    var size = Math.max(rect.width, rect.height);
    var ink = doc.createElement('span');
    ink.className = 'mx-ripple-ink';
    ink.style.width = ink.style.height = size + 'px';
    ink.style.left = (x - rect.left - size / 2) + 'px';
    ink.style.top = (y - rect.top - size / 2) + 'px';
    host.appendChild(ink);
    win.setTimeout(function () {
      if (ink.parentNode) ink.parentNode.removeChild(ink);
    }, 700);
  }

  function initRipple() {
    if (reduced) return;
    doc.addEventListener('pointerdown', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var host = t.closest(RIPPLE_SELECTOR);
      if (!host) return;
      if (host.disabled || host.getAttribute('aria-disabled') === 'true') return;
      if (!host.classList.contains('mx-ripple-host')) host.classList.add('mx-ripple-host');
      spawnRipple(host, e.clientX, e.clientY);
    }, { passive: true });
  }

  function boot() {
    initReveal();
    initRipple();
  }

  if (doc.readyState === 'loading') {
    doc.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window, document);
