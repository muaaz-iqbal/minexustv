/* ============================================================================
   AdSlotManager — virtualized ad inventory for MINEXUS CINEMA
   ----------------------------------------------------------------------------
   Scales to 10,000+ registered slot IDs (slot_0001 … slot_10000+) WITHOUT
   ever mounting 10,000 iframes: a slot only renders a real ad when it is
   near the viewport (IntersectionObserver, rootMargin 300px), and off-screen
   slots are unmounted/recycled back to their reserved (zero-CLS) box.

   Policy ceiling (Mizanora): at most 6 ad slots may be MOUNTED at once,
   further narrowed by the Admin density setting
     Low = 2 · Balanced = 4 · High = 6 · Cinema-Safe = 3
   (app_config/adDensity in Firebase, mirrored to localStorage).

   Fallback: if a near-viewport slot shows no ad within 3s (blocker,
   timeout, empty fill), a clean house promo card fills the SAME reserved
   box — never a white/broken iframe.

   Cinema Dock: a slim non-blocking sponsored bar inside the player view
   (normal flow, under the topbar) with a 5s skip countdown. It never
   overlays the video, controls, fullscreen, or subtitles.
   ============================================================================ */
(function () {
  'use strict';

  var HARD_MAX_MOUNTED = 6;
  var DENSITY_CAPS = { low: 2, balanced: 4, high: 6, cinemasafe: 3 };
  var FALLBACK_MS = 3000;
  var NEAR_MARGIN = '300px';

  var HOUSE_PROMOS = [
    { icon: 'fa-solid fa-download', title: 'Install MINEXUS App', sub: 'Faster cinema, offline-ready', cta: 'Install', action: 'install' },
    { icon: 'fa-solid fa-clapperboard', title: 'Join Mizanora Org', sub: 'One app — movies, TV, music & more', cta: 'Visit', action: 'home' },
    { icon: 'fa-solid fa-calendar-days', title: 'Explore Release Calendar', sub: 'Every upcoming premiere, tracked', cta: 'Open', action: 'calendar' }
  ];

  var seq = 0;
  var registry = new Map(); // slotId -> { el, state, timer, promoIdx }
  var density = 'high';
  var stats = { registered: 0, impressions: 0, fallbacks: 0, recycled: 0, peakMounted: 0 };

  function cap() {
    var c = DENSITY_CAPS[density];
    return Math.min(HARD_MAX_MOUNTED, (typeof c === 'number' ? c : HARD_MAX_MOUNTED));
  }

  function setDensity(d) {
    d = String(d || '').toLowerCase().replace(/[^a-z]/g, '');
    if (!Object.prototype.hasOwnProperty.call(DENSITY_CAPS, d)) return cap();
    density = d;
    try { window.__MX_AD_DENSITY_CAP__ = cap(); } catch (_) {}
    try { localStorage.setItem('mx_ad_density', d); } catch (_) {}
    return cap();
  }

  function slotIdFor(n) {
    return 'slot_' + String(n).padStart(4, '0');
  }

  function engine() {
    try { return window.MinexusAdsEngine || null; } catch (_) { return null; }
  }

  function slotHasAd(el) {
    if (!el) return false;
    if (el.classList.contains('mx-house-filled')) return false;
    return !!el.querySelector('iframe, ins.ad, .native-ad-wrapper');
  }

  function mountedCount() {
    var eng = engine();
    if (eng && eng._activeInlineSlots) return eng._activeInlineSlots.size;
    var n = 0;
    registry.forEach(function (r) { if (r.state === 'mounted') n++; });
    return n;
  }

  function nextPromo() {
    var idx = stats.fallbacks % HOUSE_PROMOS.length;
    stats.fallbacks++;
    return HOUSE_PROMOS[idx];
  }

  function showHousePromo(el, rec) {
    if (!el || !el.isConnected || slotHasAd(el)) return;
    var promo = nextPromo();
    rec.promoIdx = HOUSE_PROMOS.indexOf(promo);
    el.classList.add('mx-house-filled');
    el.innerHTML =
      '<div class="mx-house-ad" role="complementary" aria-label="Sponsored">' +
        '<span class="mx-house-badge">SPONSORED</span>' +
        '<span class="mx-house-icon"><i class="' + promo.icon + '"></i></span>' +
        '<span class="mx-house-text"><strong>' + promo.title + '</strong><small>' + promo.sub + '</small></span>' +
        '<button type="button" class="mx-house-cta" data-mx-house-action="' + promo.action + '">' + promo.cta + '</button>' +
      '</div>';
  }

  function clearHousePromo(el) {
    if (!el) return;
    if (el.classList.contains('mx-house-filled')) {
      el.classList.remove('mx-house-filled');
      el.innerHTML = '';
    }
  }

  function mountSlot(el, rec) {
    if (!el || !el.isConnected) return;
    if (mountedCount() >= cap()) { rec.state = 'queued'; return; }
    var eng = engine();
    if (eng && typeof eng._hydrateSlot === 'function') {
      try { eng._hydrateSlot(el); } catch (_) {}
    }
    rec.state = 'mounted';
    stats.impressions++;
    if (mountedCount() > stats.peakMounted) stats.peakMounted = mountedCount();
    // 3s fill watchdog → house promo (blocker / timeout / empty fill).
    if (rec.timer) clearTimeout(rec.timer);
    rec.timer = setTimeout(function () {
      if (rec.state === 'mounted' && el.isConnected && !slotHasAd(el)) showHousePromo(el, rec);
    }, FALLBACK_MS);
  }

  function unmountSlot(el, rec) {
    if (rec.timer) { clearTimeout(rec.timer); rec.timer = null; }
    if (rec.state !== 'mounted' && rec.state !== 'queued') return;
    // Recycle: drop the heavy iframe/script, KEEP the reserved box (0 CLS).
    var eng = engine();
    if (eng && eng._activeInlineSlots) eng._activeInlineSlots.delete(el);
    clearHousePromo(el);
    el.innerHTML = '';
    el.classList.remove('ad-banner-visible');
    // Clear fill markers so scrolling back near re-renders a fresh ad.
    delete el.dataset.bannerKey;
    delete el.dataset.adsterraLoaded;
    delete el.dataset.nativeLoaded;
    rec.state = 'idle';
    stats.recycled++;
  }

  var io = null;
  function ensureObserver() {
    if (io || typeof IntersectionObserver === 'undefined') return io;
    io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        var el = entry.target;
        var rec = registry.get(el.__mxSlotId);
        if (!rec) return;
        if (entry.isIntersecting) {
          rec.near = true;
          mountSlot(el, rec);
        } else {
          rec.near = false;
          // Far outside the prefetch margin → recycle the mounted ad.
          var rect = el.getBoundingClientRect();
          if (rect.bottom < -600 || rect.top > (window.innerHeight || 800) + 600) {
            unmountSlot(el, rec);
          }
        }
      });
    }, { rootMargin: NEAR_MARGIN, threshold: 0.01 });
    return io;
  }

  function register(el) {
    if (!el || el.__mxSlotId) return el && el.__mxSlotId;
    seq++;
    var id = slotIdFor(seq);
    el.__mxSlotId = id;
    el.dataset.adSlotId = id;
    var rec = { el: el, state: 'idle', near: false, timer: null, promoIdx: 0 };
    registry.set(id, rec);
    stats.registered++;
    var obs = ensureObserver();
    if (obs) obs.observe(el);
    else mountSlot(el, rec);
    return id;
  }

  var SLOT_SELECTOR = '.ad-banner-slot, .ad-banner-slot-native, .ad-banner-slot-160x300, .ad-banner-slot-300x250, .ad-banner-slot-728x90, [data-adslot]';

  function scan(root) {
    try {
      (root || document).querySelectorAll(SLOT_SELECTOR).forEach(register);
    } catch (_) {}
  }

  /* ---- House promo actions (one delegated listener) ---- */
  document.addEventListener('click', function (e) {
    var btn = e.target && e.target.closest ? e.target.closest('[data-mx-house-action]') : null;
    if (!btn) return;
    var action = btn.getAttribute('data-mx-house-action');
    try {
      if (action === 'install') {
        var installBtn = document.getElementById('btnPwaInstall');
        if (installBtn) installBtn.click();
        else if (typeof window.__mxPromptInstall === 'function') window.__mxPromptInstall();
      } else if (action === 'calendar' && typeof window.switchView === 'function') {
        window.switchView('calendar');
      } else if (action === 'home' && typeof window.switchView === 'function') {
        window.switchView('home');
      }
    } catch (_) {}
  });

  /* ---- Cinema Dock (non-blocking pre-roll companion) ---- */
  var dockEl = null, dockTimer = null, dockDismissed = false;

  function buildDock() {
    if (dockEl && dockEl.isConnected) return dockEl;
    var player = document.getElementById('viewPlayer');
    if (!player) return null;
    dockEl = document.createElement('div');
    dockEl.className = 'mx-cinema-dock';
    dockEl.id = 'mxCinemaDock';
    dockEl.innerHTML =
      '<span class="mx-cinema-dock-badge">SPONSORED</span>' +
      '<div class="mx-cinema-dock-slot ad-banner-slot" data-adslot="cinema-dock"></div>' +
      '<button type="button" class="mx-cinema-dock-skip" id="mxCinemaDockSkip">Skip in 5s</button>' +
      '<button type="button" class="mx-cinema-dock-close" id="mxCinemaDockClose" aria-label="Dismiss sponsor">×</button>';
    var topbar = player.querySelector('.player-topbar');
    if (topbar && topbar.nextSibling) player.insertBefore(dockEl, topbar.nextSibling);
    else player.insertBefore(dockEl, player.firstChild);
    register(dockEl.querySelector('[data-adslot]'));

    var skipBtn = dockEl.querySelector('#mxCinemaDockSkip');
    var closeBtn = dockEl.querySelector('#mxCinemaDockClose');
    var remaining = 5;
    function stopCountdown(done) {
      if (dockTimer) { clearInterval(dockTimer); dockTimer = null; }
      if (skipBtn) { skipBtn.textContent = done ? 'Enjoy the film' : 'Skip'; skipBtn.disabled = !!done; }
    }
    if (skipBtn) skipBtn.addEventListener('click', function () { stopCountdown(false); });
    if (closeBtn) closeBtn.addEventListener('click', function () {
      dockDismissed = true;
      if (dockEl) dockEl.style.display = 'none';
      if (dockTimer) { clearInterval(dockTimer); dockTimer = null; }
    });
    dockTimer = setInterval(function () {
      remaining--;
      if (remaining <= 0) { stopCountdown(true); return; }
      if (skipBtn) skipBtn.textContent = 'Skip in ' + remaining + 's';
    }, 1000);
    return dockEl;
  }

  function showCinemaDock() {
    if (dockDismissed) return null;
    var dock = buildDock();
    if (dock) dock.style.display = '';
    return dock;
  }

  // Auto-open the dock whenever the player view becomes active; hide with it.
  function watchPlayer() {
    var player = document.getElementById('viewPlayer');
    if (!player) return;
    var sync = function () {
      if (player.classList.contains('active')) showCinemaDock();
      else if (dockEl) dockEl.style.display = 'none';
    };
    try { new MutationObserver(sync).observe(player, { attributes: true, attributeFilter: ['class'] }); } catch (_) {}
    sync();
  }

  /* ---- Density sync: localStorage mirror first, Firebase live if present ---- */
  function initDensity() {
    try {
      var saved = localStorage.getItem('mx_ad_density');
      if (saved) setDensity(saved);
    } catch (_) {}
    try {
      if (typeof db !== 'undefined' && db && db.ref) {
        db.ref('app_config/adDensity').on('value', function (snap) {
          var v = snap && snap.val ? snap.val() : null;
          if (v) setDensity(v);
        });
      }
    } catch (_) {}
  }

  function testRotation() {
    // Cycle fresh house promos into every currently-unfilled registered slot.
    registry.forEach(function (rec) {
      if (rec.el.isConnected && !slotHasAd(rec.el)) {
        clearHousePromo(rec.el);
        showHousePromo(rec.el, rec);
      }
    });
  }

  function init() {
    setDensity(density);
    initDensity();
    scan(document);
    watchPlayer();
    // Infinite feeds / view switches add slots dynamically — keep the
    // registry current (throttled single scan per burst).
    var t = null;
    try {
      new MutationObserver(function () {
        clearTimeout(t);
        t = setTimeout(function () { scan(document); }, 350);
      }).observe(document.body, { childList: true, subtree: true });
    } catch (_) {}
  }

  window.AdSlotManager = {
    register: register,
    scan: scan,
    setDensity: setDensity,
    density: function () { return density; },
    cap: cap,
    showCinemaDock: showCinemaDock,
    testRotation: testRotation,
    stats: function () {
      return {
        registered: stats.registered,
        mountedNow: mountedCount(),
        impressions: stats.impressions,
        fallbacks: stats.fallbacks,
        recycled: stats.recycled,
        capacity: cap(),
        density: density,
        virtualCapacity: '10000+ slot IDs (slot_0001…); mounted ceiling ' + HARD_MAX_MOUNTED
      };
    },
    _registry: registry,
    _housePromos: HOUSE_PROMOS
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
