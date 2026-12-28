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

   SINGLE REGISTRY (dedup): this manager is the only owner of slot mounts
   on pages that load it. ads-engine.js delegates to canMount() /
   markMounted() / failSlot() instead of running a second observer/mount
   path, and any second element claiming the same explicit slot key
   (data-adslot / fixed id) is marked duplicate and never mounts — so the
   same iframe/slot can never be mounted twice on one watch page.

   WATCH-VIEW CAPS: inside #viewPlayer at most 1 top slot (the Cinema
   Dock) and 1 below-player slot (custom OR adsterra468) may be mounted;
   the loser collapses cleanly instead of stacking a broken box.

   FULLSCREEN: off-screen ad iframes are unmounted while any element is
   fullscreen (they are invisible but would keep timers/audio running)
   and re-mounted near the viewport on exit.

   DEBUG: the admin toggle (localStorage `minexus.admin` = '1', set from
   minexus.admin → Analytics) shows a small panel with per-slot state,
   load time and fallback reason. Off by default for normal viewers.

   Cinema Dock: a slim non-blocking sponsored bar inside the player view
   (normal flow, under the topbar) with a 5s skip countdown. It never
   overlays the video, controls, fullscreen, or subtitles.
   ============================================================================ */
(function () {
  'use strict';

  var HARD_MAX_MOUNTED = 6;
  var DENSITY_CAPS = { low: 2, balanced: 4, high: 6, cinemasafe: 3 };
  var FALLBACK_MS = 3000;
  var AD_SLOT_TIMEOUT_MS = 4000; // engine-side fill confirmation grace (ads-engine SLOT_TIMEOUT_MS)
  var NEAR_MARGIN = '300px';
  // Watch-view caps: 1 top banner (Cinema Dock) + 1 below-player slot.
  var WATCH_SLOT_CAPS = { top: 1, belowPlayer: 1 };
  var WATCH_TOP_MAX = 1;
  var WATCH_BELOW_PLAYER_MAX = 1;
  var MAX_WATCH_AD_SLOTS = 2;
  // Fixed-id slots are filled by ads-engine (by id); the manager only
  // CLAIMS/registers them here so dedupe + watch caps still apply to them.
  var ID_SLOTS = ['adSlotPlayer', 'adsterraSlot468x60', 'adsterraSlot320x50', 'adsterraSlotNative', 'adsterraSlot160x300', 'adSlotHomeTop', 'adSlotHomeMid', 'adSlotPolicyPage', 'adSlotStudioHeader', 'adSlotHomeFeedInline', 'adSlotPlayerModal'];

  var HOUSE_PROMOS = [
    { icon: 'fa-solid fa-download', title: 'Install MINEXUS App', sub: 'Faster cinema, offline-ready', cta: 'Install', action: 'install' },
    { icon: 'fa-solid fa-clapperboard', title: 'Join Mizanora Org', sub: 'One app — movies, TV, music & more', cta: 'Visit', action: 'home' },
    { icon: 'fa-solid fa-calendar-days', title: 'Explore Release Calendar', sub: 'Every upcoming premiere, tracked', cta: 'Open', action: 'calendar' }
  ];

  var seq = 0;
  var registry = new Map(); // generated slotId -> { el, state, timer, promoIdx, zone, key, ... }
  var refreshTimer = null;
  var keyRegistry = new Map(); // explicit slot key (data-adslot / fixed id) -> element (single mount guarantee)
  var density = 'high';
  var stats = { registered: 0, impressions: 0, fallbacks: 0, recycled: 0, peakMounted: 0, duplicates: 0, capped: 0 };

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

  function normalizedId(el) {
    return String(el && el.id || '').toLowerCase();
  }

  function isAdContainer(el) {
    // Admin forms intentionally reuse fixed slot IDs for their configuration
    // textareas. They are not visitor advertisement mount points.
    return !!(el && el.nodeType === 1 &&
      !/^(INPUT|TEXTAREA|SELECT|BUTTON|FORM|OPTION)$/.test(el.tagName));
  }

  function slotKeys(el) {
    if (!el) return [];
    var keys = [];
    var dataKey = String((el.dataset && el.dataset.adslot) || '').trim().toLowerCase().slice(0, 80);
    var fixedId = String(el.id || '').trim().toLowerCase().slice(0, 80);
    if (dataKey) keys.push(dataKey);
    // A fixed ID is an identity even when hand-authored markup also has a
    // different data-adslot alias. Both must be claimed to prevent collisions.
    if (fixedId && isIdSlot(el) && keys.indexOf(fixedId) < 0) keys.push(fixedId);
    return keys;
  }

  function slotKey(el) {
    return slotKeys(el)[0] || '';
  }

  function isIdSlot(el) {
    var id = normalizedId(el);
    return !!id && (ID_SLOTS.some(function (fixedId) { return fixedId.toLowerCase() === id; }) ||
      /^adsterraslot(?:\d+x\d+|native)$/.test(id));
  }

  /* Which watch-view zone (if any) a slot competes for. */
  function watchZone(el) {
    if (!el || typeof el.closest !== 'function') return null;
    try {
      if (!el.closest('#viewPlayer')) return null;
      var id = normalizedId(el);
      if (el.id === 'adSlotPlayer' || el.id === 'adsterraSlot468x60' || id === 'adslotplayer' || id === 'adsterraslot468x60') return 'belowPlayer';
      if (String(el.dataset.adslot || '').toLowerCase() === 'cinema-dock' || el.closest('.mx-cinema-dock')) return 'top';
      return 'belowPlayer';
    } catch (_) { return null; }
  }

  function zoneCapFor(zone) {
    if (!zone) return null;
    var zc = WATCH_SLOT_CAPS[zone];
    return (typeof zc === 'number') ? zc : null;
  }

  function mountedInZone(zone, exceptEl) {
    var n = 0;
    registry.forEach(function (r) {
      if (r.zone === zone && r.state === 'mounted' && r.el !== exceptEl && r.el.isConnected) n++;
    });
    return n;
  }

  // Listener arrival order must not decide which below-player format wins.
  // Custom player placement has priority over the legacy Adsterra fallback;
  // a lower-priority mounted unit is recycled when a higher-priority one
  // arrives, then the normal cap is rechecked.
  function watchPriority(el) {
    if (!el) return 0;
    var id = normalizedId(el);
    if (id === 'adslotplayer' || id === 'adslotplayermodal') return 30;
    if (id === 'adsterraslot468x60') return 20;
    return 10;
  }

  function displaceLowerPriority(el, zone) {
    var displaced = null;
    var priority = watchPriority(el);
    registry.forEach(function (r) {
      if (!displaced && r.zone === zone && r.state === 'mounted' && r.el !== el &&
          r.el.isConnected && watchPriority(r.el) < priority) displaced = r.el;
    });
    if (!displaced) return false;
    var eng = engine();
    if (eng && typeof eng._clearSlot === 'function') eng._clearSlot(displaced);
    else releaseSlot(displaced);
    displaced.classList.add('mx-ad-watch-capped');
    displaced.style.display = 'none';
    return true;
  }

  function inFullscreenOutside(el) {
    try {
      var fs = document.fullscreenElement || document.webkitFullscreenElement;
      return !!(fs && el && !fs.contains(el));
    } catch (_) { return false; }
  }

  function slotHasLayout(el) {
    if (!el) return false;
    if (el.offsetParent !== null) return true;
    // Fixed-position elements can have a null offsetParent while still being
    // visible. getClientRects() distinguishes those from display:none parents.
    return typeof el.getClientRects === 'function' && el.getClientRects().length > 0;
  }

  function slotHasAd(el) {
    if (!el) return false;
    if (el.classList.contains('mx-house-filled')) return false;
    if (el.dataset && el.dataset.customSlotHtml) {
      return Array.from(el.childNodes).some(function (node) {
        if (node.nodeType === 1 && node.tagName !== 'SCRIPT') return true;
        return node.nodeType === 3 && !!node.textContent.trim();
      });
    }
    return !!el.querySelector('iframe, ins.ad, .native-ad-wrapper, script');
  }

  // A script element proves that an engine mount was attempted, not that an
  // advertisement actually rendered. Fallback decisions use this stricter
  // content check so a failed/empty script cannot wedge the reserved slot.
  function slotHasRenderableContent(el) {
    if (!el || el.classList.contains('mx-house-filled')) return false;
    var eng = engine();
    if (eng && typeof eng._slotHasRenderableContent === 'function') {
      return eng._slotHasRenderableContent(el);
    }
    if (el.dataset && el.dataset.customSlotHtml) {
      return Array.from(el.childNodes).some(function (node) {
        if (node.nodeType === 1 && node.tagName !== 'SCRIPT') return true;
        return node.nodeType === 3 && !!node.textContent.trim();
      });
    }
    return !!el.querySelector('iframe, ins.ad, .native-ad-wrapper');
  }

  function mountedCount() {
    var n = 0;
    registry.forEach(function (r) { if (r.state === 'mounted' && r.el.isConnected) n++; });
    var eng = engine();
    if (eng && eng._activeInlineSlots) n = Math.max(n, eng._activeInlineSlots.size);
    return n;
  }

  function nextPromo() {
    var idx = stats.fallbacks % HOUSE_PROMOS.length;
    stats.fallbacks++;
    return HOUSE_PROMOS[idx];
  }

  /* The in-house promo is a sponsor override, not an ad network. In
     Adsterra-only mode ads-engine.js reports it as disallowed, and a failed
     unit collapses (no empty ADVERTISEMENT shell, no mismatched creative). */
  function housePromosAllowed() {
    var eng = engine();
    if (!eng || typeof eng._housePromoAllowed !== 'function') return true;
    try { return !!eng._housePromoAllowed(); } catch (_) { return true; }
  }

  function showHousePromo(el, rec, reason) {
    if (!el || !el.isConnected || el.classList.contains('mx-house-filled') ||
        slotHasRenderableContent(el) || slotDisabled(el)) return false;
    if (!housePromosAllowed()) {
      // Collapse the reserved box through the engine so no blank creative
      // frame, label chip or reserved height is left behind.
      var engCollapse = engine();
      if (engCollapse && typeof engCollapse._collapseFailedSlot === 'function') {
        try { engCollapse._collapseFailedSlot(el, reason || 'empty-fill'); } catch (_) { releaseSlot(el); }
      } else {
        el.innerHTML = '';
        el.style.display = 'none';
        releaseSlot(el);
      }
      if (rec) rec.fallbackReason = 'collapsed';
      // A failed source now has a same-source suppression marker, so its
      // released capacity can safely go to the next queued mount.
      if (el._mxAdSlotFailure) refreshSoon();
      renderDebugSoon();
      return false;
    }
    var promo = nextPromo();
    if (rec) {
      rec.promoIdx = HOUSE_PROMOS.indexOf(promo);
      rec.fallbackReason = reason || 'empty-fill';
      if (rec.mountedAt) rec.loadMs = Date.now() - rec.mountedAt;
    }
    var engineRef = engine();
    if (engineRef && typeof engineRef._clearRetryTimer === 'function') {
      try { engineRef._clearRetryTimer(el); } catch (_) {}
    }
    if (engineRef && typeof engineRef._releaseNativeClaim === 'function') {
      try { engineRef._releaseNativeClaim(el); } catch (_) {}
    }
    if (engineRef && typeof engineRef._clearFillMarkers === 'function') {
      try { engineRef._clearFillMarkers(el); } catch (_) {}
    }
    if (engineRef && typeof engineRef._restoreProbeStyles === 'function') {
      try { engineRef._restoreProbeStyles(el); } catch (_) {}
    }
    if (engineRef && typeof engineRef._clearSlotSizing === 'function') {
      try { engineRef._clearSlotSizing(el); } catch (_) {}
    }
    el.classList.remove('mx-house-filled', 'ad-observing', 'ad-pending', 'ad-empty', 'ad-banner-visible', 'mx-ad-custom-loaded');
    el.style.removeProperty('visibility');
    el.style.removeProperty('margin');
    el.style.removeProperty('padding');
    el.style.removeProperty('border');
    el.style.display = 'flex';
    el.classList.add('mx-house-filled');
    el.innerHTML =
      '<div class="mx-house-ad" role="complementary" aria-label="Sponsored">' +
        '<span class="mx-house-badge">SPONSORED</span>' +
        '<span class="mx-house-icon"><i class="' + promo.icon + '"></i></span>' +
        '<span class="mx-house-text"><strong>' + promo.title + '</strong><small>' + promo.sub + '</small></span>' +
        '<button type="button" class="mx-house-cta" data-mx-house-action="' + promo.action + '">' + promo.cta + '</button>' +
      '</div>';
    if (engineRef && typeof engineRef._setAdState === 'function') {
      try { engineRef._setAdState(el, 'house'); } catch (_) {}
    } else {
      el.dataset.adState = 'house';
      el.removeAttribute('aria-hidden');
    }
    renderDebugSoon();
    return true;
  }

  function clearHousePromo(el) {
    if (!el) return;
    if (el.classList.contains('mx-house-filled')) {
      el.classList.remove('mx-house-filled');
      el.innerHTML = '';
    }
  }

  /* ---- Single-registry gates used by ads-engine.js ----------------------- */
  function slotDisabled(el) {
    if (!el) return true;
    if (el.dataset && el.dataset.adDisabled === '1') return true;
    var eng = engine();
    return !!(eng && typeof eng._slotEnabled === 'function' && !eng._slotEnabled(el));
  }

  function canMount(el) {
    if (!isAdContainer(el) || !el.isConnected || slotDisabled(el)) {
      if (el) releaseSlot(el);
      return false;
    }
    if (el.dataset && el.dataset.adDuplicate === '1') return false;
    var rec = registry.get(el.__mxSlotId);
    if (!rec || rec.el !== el) {
      register(el);
      rec = registry.get(el.__mxSlotId);
      if (!rec || rec.el !== el) return false;
      if (el.dataset && el.dataset.adDuplicate === '1') return false;
    }
    if (rec.state === 'duplicate') return false;
    if (rec.state === 'mounted') return true;
    if (inFullscreenOutside(el)) return false;
    var zc = zoneCapFor(rec.zone);
    if (zc !== null && mountedInZone(rec.zone, el) >= zc) {
      displaceLowerPriority(el, rec.zone);
    }
    if (zc !== null && mountedInZone(rec.zone, el) >= zc) {
      rec.state = 'capped';
      el.classList.add('mx-ad-watch-capped');
      var engForCap = engine();
      if (engForCap && typeof engForCap._capSlot === 'function') {
        try { engForCap._capSlot(el); } catch (_) {}
      }
      stats.capped++;
      renderDebugSoon();
      return false;
    }
    if (mountedCount() >= cap()) { rec.state = 'queued'; return false; }
    return true;
  }

  function markMounted(el) {
    if (!isAdContainer(el) || !el.isConnected || slotDisabled(el)) return false;
    if (el.dataset && el.dataset.adDuplicate === '1') return false;
    if (!canMount(el)) return false;
    var rec = registry.get(el.__mxSlotId);
    if (!rec) return false;
    el.classList.remove('mx-ad-watch-capped');
    if (rec.state !== 'mounted') {
      rec.state = 'mounted';
      rec.mountedAt = Date.now();
      try {
        var eng = engine();
        if (eng && eng._activeInlineSlots) eng._activeInlineSlots.add(el);
      } catch (_) {}
    }
    if (mountedCount() > stats.peakMounted) stats.peakMounted = mountedCount();
    renderDebugSoon();
    return true;
  }

  function releaseSlot(el) {
    if (!el) return;
    var engineRef = engine();
    if (engineRef && typeof engineRef._releaseAdsterraKey === 'function') {
      try { engineRef._releaseAdsterraKey(el); } catch (_) {}
    }
    if (engineRef && typeof engineRef._releaseNativeClaim === 'function') {
      try { engineRef._releaseNativeClaim(el); } catch (_) {}
    }
    var rec = registry.get(el.__mxSlotId);
    if (!rec || rec.el !== el) return;
    if (rec.timer) { clearTimeout(rec.timer); rec.timer = null; }
    if (rec.state === 'mounted' || rec.state === 'capped' || rec.state === 'queued') {
      rec.state = 'idle';
      el.classList.remove('mx-ad-watch-capped');
      try {
        var eng = engine();
        if (eng && eng._activeInlineSlots) eng._activeInlineSlots.delete(el);
      } catch (_) {}
    }
    renderDebugSoon();
  }

  /* Fill a failed/blocked slot with the single house promo (same reserved
     box — zero CLS). `reason` is a short code kept for the admin debug
     view ('timeout' | 'adblock' | 'empty-fill' | ...), never shown raw. */
  function failSlot(el, reason) {
    if (!isAdContainer(el) || !el.isConnected || slotDisabled(el)) return false;
    if (el.dataset && el.dataset.adDuplicate === '1') return false;
    var rec = registry.get(el.__mxSlotId);
    if (!rec || rec.el !== el) {
      if (!canMount(el)) return false;
      rec = registry.get(el.__mxSlotId);
      if (!rec) return false;
    }
    if (rec.state === 'duplicate' || rec.state === 'capped') return false;
    if (slotHasRenderableContent(el)) return false;
    if (rec.state !== 'mounted') {
      rec.state = 'mounted';
      rec.mountedAt = rec.mountedAt || Date.now();
    }
    return showHousePromo(el, rec, reason || 'empty-fill') === true;
  }

  function mountSlot(el, rec) {
    if (!el || !el.isConnected || !rec || slotDisabled(el)) return;
    if (el.dataset && el.dataset.adDuplicate === '1') { rec.state = 'duplicate'; return; }
    if (rec.state === 'mounted') return; // never mount the same slot twice
    if (rec.state === 'duplicate' || rec.state === 'capped') return;
    if (inFullscreenOutside(el)) { rec.pausedFullscreen = true; rec.state = 'idle'; return; }
    if (!slotHasLayout(el)) {
      // Do not claim a hidden view as mounted. Its observer remains armed and
      // will retry when the view becomes visible.
      rec.state = 'idle';
      rec.near = false;
      var hiddenObserver = ensureObserver();
      if (hiddenObserver) hiddenObserver.observe(el);
      return;
    }
    if (!canMount(el)) { if (rec.state !== 'capped') rec.state = 'queued'; return; }
    rec.state = 'mounted';
    rec.mountedAt = Date.now();
    var eng = engine();
    var attemptedHydration = false;
    if (eng && isIdSlot(el) && typeof eng._syncSlot === 'function') {
      attemptedHydration = true;
      try { eng._syncSlot(el); } catch (_) {}
    } else if (eng && typeof eng._hydrateSlot === 'function') {
      attemptedHydration = true;
      try { eng._hydrateSlot(el); } catch (_) {}
    }
    if (slotDisabled(el)) { rec.state = 'idle'; return; }
    if (attemptedHydration && !slotHasAd(el) && !el.classList.contains('mx-house-filled')) {
      // The engine can decline a missing config, a cap, or a still-hidden
      // parent. Never leave a false mounted state that blocks the next try.
      rec.state = 'idle';
      rec.mountedAt = 0;
      if (rec.timer) { clearTimeout(rec.timer); rec.timer = null; }
      if (eng._activeInlineSlots) eng._activeInlineSlots.delete(el);
      var retryObserver = ensureObserver();
      if (retryObserver) retryObserver.observe(el);
      renderDebugSoon();
      return;
    }
    stats.impressions++;
    if (mountedCount() > stats.peakMounted) stats.peakMounted = mountedCount();
    // 3s fill watchdog → retry once if still loading, then house promo (blocker / timeout / empty fill).
    if (rec.timer) clearTimeout(rec.timer);
    rec.timer = setTimeout(function () {
      if (rec.state !== 'mounted' || !el.isConnected || slotDisabled(el)) return;
      if (slotHasRenderableContent(el)) {
        rec.loadMs = Date.now() - (rec.mountedAt || Date.now());
        renderDebugSoon();
        return;
      }
      if (!rec.retried) {
        rec.retried = true;
        rec.timer = setTimeout(function () {
          if (rec.state !== 'mounted' || !el.isConnected || slotDisabled(el)) return;
          rec.loadMs = Date.now() - (rec.mountedAt || Date.now());
          if (!slotHasRenderableContent(el)) showHousePromo(el, rec, 'timeout');
          renderDebugSoon();
        }, Math.max(1500, AD_SLOT_TIMEOUT_MS - FALLBACK_MS + 1000));
        return;
      }
      rec.loadMs = Date.now() - (rec.mountedAt || Date.now());
      showHousePromo(el, rec, 'timeout');
      renderDebugSoon();
    }, FALLBACK_MS);
    renderDebugSoon();
  }

  function unmountSlot(el, rec) {
    if (!rec) rec = registry.get(el && el.__mxSlotId);
    if (!rec) return;
    var engineRef = engine();
    if (engineRef && typeof engineRef._releaseAdsterraKey === 'function') {
      try { engineRef._releaseAdsterraKey(el); } catch (_) {}
    }
    if (rec.timer) { clearTimeout(rec.timer); rec.timer = null; }
    rec.retried = false;
    if (rec.state !== 'mounted' && rec.state !== 'queued') return;
    // Recycle: drop the heavy iframe/script, KEEP the reserved box (0 CLS).
    var eng = engine();
    if (eng && typeof eng._releaseNativeClaim === 'function') {
      try { eng._releaseNativeClaim(el); } catch (_) {}
    }
    if (eng && eng._activeInlineSlots) eng._activeInlineSlots.delete(el);
    clearHousePromo(el);
    el.innerHTML = '';
    // Use the engine's marker/state cleanup as well as the manager's local
    // cleanup. A recycled slot is empty again: it must not retain a pending
    // probe, stale unit confirmation, or a creative-sized inline box.
    if (engineRef && typeof engineRef._clearRetryTimer === 'function') {
      try { engineRef._clearRetryTimer(el); } catch (_) {}
    }
    // Recycling is a visibility lifecycle event, not a provider failure.
    // Clear only the failure suppression marker so the same config can mount
    // normally when the slot comes back near the viewport.
    if (engineRef && typeof engineRef._clearSlotFailure === 'function') {
      try { engineRef._clearSlotFailure(el); } catch (_) {}
    }
    if (engineRef && typeof engineRef._clearFillMarkers === 'function') {
      try { engineRef._clearFillMarkers(el); } catch (_) {}
    }
    delete el.dataset.bannerKey;
    delete el.dataset.adsterraLoaded;
    delete el.dataset.nativeLoaded;
    delete el.dataset.customSlotHtml;
    delete el.dataset.adHouseKey;
    delete el.dataset.adHouseSize;
    delete el.dataset.adHouseNative;
    delete el.dataset.adHouseCustom;
    if (engineRef && typeof engineRef._restoreProbeStyles === 'function') {
      try { engineRef._restoreProbeStyles(el); } catch (_) {}
    }
    if (engineRef && typeof engineRef._clearSlotSizing === 'function') {
      try { engineRef._clearSlotSizing(el); } catch (_) {}
    }
    if (engineRef && typeof engineRef._setAdState === 'function') {
      try { engineRef._setAdState(el, 'empty'); } catch (_) {}
    } else {
      delete el.dataset.adState;
      el.classList.remove('ad-empty', 'ad-observing', 'ad-pending', 'ad-banner-visible', 'mx-ad-custom-loaded');
    }
    el.classList.remove('ad-fill-failed', 'mx-ad-watch-capped');
    el.style.removeProperty('visibility');
    el.style.removeProperty('margin');
    el.style.removeProperty('padding');
    el.style.removeProperty('border');
    el.style.display = 'none';
    rec.state = 'idle';
    stats.recycled++;
    renderDebugSoon();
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
          // Hidden views and far-offscreen slots must not retain an ad or its
          // native script claim while they are not visible.
          var rect = el.getBoundingClientRect();
          if (!slotHasLayout(el) || rect.bottom < -600 || rect.top > (window.innerHeight || 800) + 600) {
            unmountSlot(el, rec);
          }
        }
      });
    }, { rootMargin: NEAR_MARGIN, threshold: 0.01 });
    return io;
  }

  function register(el) {
    if (!isAdContainer(el)) return '';
    if (el.__mxSlotId) {
      var existingRecord = registry.get(el.__mxSlotId);
      if (existingRecord && existingRecord.el === el) {
        var existingEngine = engine();
        // A capped/recycled record can be idle while its element still has
        // display:none. Re-arm it on the next scan instead of waiting for an
        // unrelated Firebase write. The guard prevents engine->register->sync
        // recursion for fixed-ID slots.
        if (existingEngine && existingRecord.state === 'idle' && !slotDisabled(el) &&
            !el.dataset.adRegisterSync) {
          el.dataset.adRegisterSync = '1';
          try {
            if (isIdSlot(el) && typeof existingEngine._syncSlot === 'function') existingEngine._syncSlot(el);
            else if (typeof existingEngine._prepareSlotForObservation === 'function') existingEngine._prepareSlotForObservation(el);
          } catch (_) {} finally { delete el.dataset.adRegisterSync; }
        }
        return el.__mxSlotId;
      }
      if (existingRecord && existingRecord.el.isConnected) {
        // A connected original still owns this generated ID. A duplicate may
        // share the ID for dedupe, but can never become its mount owner.
        return el.__mxSlotId;
      }
      if (existingRecord) unregister(existingRecord.el);
      // No live owner remains. Clear stale identity/duplicate markers and let
      // this element register normally, including when the original was just
      // removed without an explicit unregister call.
      el.__mxSlotId = '';
      if (el.dataset) {
        delete el.dataset.adSlotId;
        delete el.dataset.adDuplicate;
      }
      el.classList.remove('mx-ad-duplicate');
    }
    // Single-mount guarantee: a second element with the same explicit key
    // (data-adslot / fixed id) is a duplicate — collapse it, never mount it.
    var keys = slotKeys(el);
    var key = keys[0] || '';
    var existingEl = null;
    keys.forEach(function (candidate) {
      var owner = keyRegistry.get(candidate);
      if (owner && owner !== el && owner.isConnected && !existingEl) existingEl = owner;
    });
    if (existingEl) {
      el.__mxSlotId = existingEl.__mxSlotId;
      try { el.dataset.adDuplicate = '1'; } catch (_) {}
      el.classList.add('mx-ad-duplicate');
      stats.duplicates++;
      renderDebugSoon();
      return el.__mxSlotId;
    }
    if (el.dataset && el.dataset.adDuplicate === '1') {
      // No connected owner won the key race; clear a stale marker from a
      // previously removed duplicate before creating a fresh record.
      delete el.dataset.adDuplicate;
      el.classList.remove('mx-ad-duplicate');
    }
    keys.forEach(function (candidate) {
      var owner = keyRegistry.get(candidate);
      if (owner && owner !== el && !owner.isConnected) keyRegistry.delete(candidate);
      keyRegistry.set(candidate, el);
    });
    if (!key && el.dataset && el.dataset.adDuplicate === '1') {
      delete el.dataset.adDuplicate;
      el.classList.remove('mx-ad-duplicate');
    }
    seq++;
    var id = slotIdFor(seq);
    el.__mxSlotId = id;
    el.dataset.adSlotId = id;
    var rec = {
      el: el, state: 'idle', near: false, timer: null, promoIdx: 0,
      zone: watchZone(el), key: key || null, keys: keys.slice(),
      mountedAt: 0, loadMs: 0, fallbackReason: null, pausedFullscreen: false
    };
    registry.set(id, rec);
    stats.registered++;
    var eng = engine();
    if (eng && typeof eng._prepareSlotForObservation === 'function') {
      try { eng._prepareSlotForObservation(el); } catch (_) {}
    }
    renderDebugSoon();
    // Fixed-id slots (adSlotPlayer, adsterraSlot*) are filled by ads-engine
    // by id — registering them here claims the key/zone for dedupe + caps
    // without starting a second (IntersectionObserver) mount path for them.
    if (isIdSlot(el)) {
      // A fixed slot inserted after the initial page scan still needs one
      // engine synchronization. Guard against re-entering from _syncSlot's
      // own manager registration; initial config listeners remain authoritative.
      if (eng && (eng._adsterraConfigLoaded || eng._lastCustomSlots !== null) &&
          typeof eng._syncSlot === 'function' && !el.dataset.adFixedSync) {
        el.dataset.adFixedSync = '1';
        try { eng._syncSlot(el); } catch (_) {} finally { delete el.dataset.adFixedSync; }
      }
      // Fixed-ID slots still need viewport/fullscreen recycling. Their
      // engine synchronization is by ID, but the observer remains the single
      // owner of visibility decisions.
      var fixedObserver = ensureObserver();
      if (fixedObserver) fixedObserver.observe(el);
      return id;
    }
    var obs = ensureObserver();
    if (obs) obs.observe(el);
    else mountSlot(el, rec);
    return id;
  }

  function unregister(el) {
    if (!el) return;
    var engineRef = engine();
    if (engineRef && typeof engineRef._releaseAdsterraKey === 'function') {
      try { engineRef._releaseAdsterraKey(el); } catch (_) {}
    }
    if (engineRef && typeof engineRef._releaseNativeClaim === 'function') {
      try { engineRef._releaseNativeClaim(el); } catch (_) {}
    }
    if (engineRef && typeof engineRef._clearRetryTimer === 'function') {
      try { engineRef._clearRetryTimer(el); } catch (_) {}
    }
    if (engineRef && engineRef._activeInlineSlots) engineRef._activeInlineSlots.delete(el);
    var id = el.__mxSlotId;
    var rec = registry.get(id);
    // Duplicate elements share the original generated ID for deduping, but
    // removing the duplicate must never unregister the original live slot.
    if (rec && rec.el !== el) {
      if (io) { try { io.unobserve(el); } catch (_) {} }
      el.__mxSlotId = '';
      if (el.dataset) {
        delete el.dataset.adSlotId;
        delete el.dataset.adDuplicate;
      }
      el.classList.remove('mx-ad-duplicate');
      return;
    }
    if (rec && rec.timer) { clearTimeout(rec.timer); rec.timer = null; }
    if (io && el) { try { io.unobserve(el); } catch (_) {} }
    if (rec) {
      registry.delete(id);
      (rec.keys && rec.keys.length ? rec.keys : (rec.key ? [rec.key] : [])).forEach(function (candidate) {
        if (keyRegistry.get(candidate) === el) keyRegistry.delete(candidate);
      });
    }
    el.__mxSlotId = '';
    if (el.dataset) {
      delete el.dataset.adSlotId;
      delete el.dataset.adDuplicate;
    }
    el.classList.remove('mx-ad-duplicate');
    if (engineRef && typeof engineRef._onSlotOwnerRemoved === 'function') {
      try { engineRef._onSlotOwnerRemoved(el); } catch (_) {}
    }
  }

  function refresh() {
    scan(document);
    registry.forEach(function (rec) {
      var el = rec.el;
      if (!el.isConnected) { unregister(el); return; }
      if (slotDisabled(el)) { releaseSlot(el); el.style.display = 'none'; return; }
      if (rec.state === 'capped') {
        // Recover only when the zone really has room. A refresh can happen in
        // the middle of a higher-priority mount; resetting every capped record
        // there would immediately undo the just-completed displacement.
        var capForRecovery = zoneCapFor(rec.zone);
        if (capForRecovery === null || mountedInZone(rec.zone, el) < capForRecovery) {
          rec.state = 'idle';
          el.classList.remove('mx-ad-watch-capped');
          var capEngine = engine();
          if (capEngine && !isIdSlot(el) && typeof capEngine._prepareSlotForObservation === 'function') {
            try { capEngine._prepareSlotForObservation(el); } catch (_) {}
          } else if (capEngine && typeof capEngine._enableSlot === 'function') {
            try { capEngine._enableSlot(el); } catch (_) {}
          }
        }
      }
      if (!isIdSlot(el) && !slotHasLayout(el)) {
        rec.near = false;
        if (rec.state === 'mounted' || rec.state === 'queued') unmountSlot(el, rec);
        return;
      }
      if (rec.state === 'mounted') return;
      var rect = el.getBoundingClientRect();
      var near = rec.near || (rect.top < (window.innerHeight || 800) + 300 && rect.bottom > -300);
      if (near) mountSlot(el, rec);
    });
  }

  function refreshSoon() {
    if (refreshTimer) return;
    refreshTimer = setTimeout(function () {
      refreshTimer = null;
      refresh();
    }, 0);
  }

  var SLOT_SELECTOR = '.ad-banner-slot, .ad-banner-slot-native, .ad-banner-slot-160x300, .ad-banner-slot-300x250, .ad-banner-slot-728x90, .ad-banner-slot-970x250, .ad-banner-slot-300x600, .ad-banner-slot-336x280, [data-adslot], #adSlotPlayer, #adsterraSlot468x60, #adsterraSlot320x50, #adsterraSlotNative, #adsterraSlot160x300, #adSlotHomeTop, #adSlotHomeMid, #adSlotPolicyPage, #adSlotStudioHeader, #adSlotHomeFeedInline, #adSlotPlayerModal';

  function scan(root) {
    try {
      (root || document).querySelectorAll(SLOT_SELECTOR).forEach(register);
    } catch (_) {}
  }

  /* ---- Fullscreen: pause/unmount off-screen ad iframes -------------------- */
  function onFullscreenChange() {
    var fs = null;
    try { fs = document.fullscreenElement || document.webkitFullscreenElement; } catch (_) {}
    if (fs) {
      registry.forEach(function (rec) {
        if (rec.state === 'mounted' && rec.el.isConnected && !fs.contains(rec.el)) {
          rec.pausedFullscreen = true;
          unmountSlot(rec.el, rec);
        }
      });
    } else {
      registry.forEach(function (rec) {
        if (rec.pausedFullscreen) {
          rec.pausedFullscreen = false;
          if (rec.el.isConnected && rec.near) mountSlot(rec.el, rec);
          else if (rec.el.isConnected && !isIdSlot(rec.el)) {
            var obs = ensureObserver();
            if (obs) obs.observe(rec.el);
          }
        }
      });
    }
    renderDebugSoon();
  }

  /* ---- Admin debug (minexus.admin toggle) --------------------------------- */
  var debugPanel = null;
  var debugTimer = null;

  function debugEnabled() {
    try {
      if (window.__MX_AD_DEBUG__ === true) return true;
      return localStorage.getItem('minexus.admin') === '1';
    } catch (_) {
      return typeof window !== 'undefined' && window.__MX_AD_DEBUG__ === true;
    }
  }

  function escDebug(s) {
    return String(s == null ? '' : s).replace(/[<>&"]/g, '');
  }

  function renderDebug() {
    if (!debugEnabled()) {
      if (debugPanel) { debugPanel.remove(); debugPanel = null; }
      try { document.body.classList.remove('mx-ad-debug-on'); } catch (_) {}
      return;
    }
    try { document.body.classList.add('mx-ad-debug-on'); } catch (_) {}
    if (!debugPanel || !debugPanel.isConnected) {
      debugPanel = document.createElement('div');
      debugPanel.id = 'mxAdDebugPanel';
      debugPanel.className = 'mx-ad-debug-panel';
      debugPanel.setAttribute('aria-label', 'Ad slot debug (minexus.admin)');
      document.body.appendChild(debugPanel);
    }
    var rows = [], shown = 0;
    registry.forEach(function (rec) {
      if (shown >= 14) return;
      if (rec.state === 'idle' && !rec.fallbackReason) return;
      shown++;
      rows.push(
        '<div class="mx-ad-debug-row"><span>' + escDebug(rec.el.__mxSlotId) + ' · ' + escDebug(rec.key || rec.zone || 'slot') + '</span>' +
        '<span class="mx-ad-debug-state">' + escDebug(rec.state) + '</span>' +
        '<span>' + (rec.loadMs ? Math.round(rec.loadMs) + 'ms' : '—') + '</span>' +
        '<span>' + escDebug(rec.zone || '') + '</span>' +
        '<span>' + escDebug(rec.fallbackReason || '—') + '</span></div>'
      );
    });
    debugPanel.innerHTML =
      '<h4>minexus.admin · AdSlotManager</h4>' +
      '<div class="mx-ad-debug-row"><span>mounted ' + mountedCount() + '/' + cap() + '</span><span>dup ' + stats.duplicates + '</span><span>capped ' + stats.capped + '</span><span>fallback ' + stats.fallbacks + '</span></div>' +
      (rows.length ? rows.join('') : '<div class="mx-ad-debug-row"><span>no active slots</span></div>');
  }

  function renderDebugSoon() {
    if (!debugEnabled()) return;
    if (debugTimer) clearTimeout(debugTimer);
    debugTimer = setTimeout(renderDebug, 60);
  }

  function debug() {
    var slots = [];
    registry.forEach(function (rec) {
      slots.push({
        id: rec.el.__mxSlotId, key: rec.key, zone: rec.zone,
        state: rec.state, loadMs: rec.loadMs || null, fallbackReason: rec.fallbackReason
      });
    });
    return { enabled: debugEnabled(), slots: slots, stats: { registered: stats.registered, mountedNow: mountedCount(), fallbacks: stats.fallbacks, duplicates: stats.duplicates, capped: stats.capped, recycled: stats.recycled } };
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

  /* Engine failure signals → single house-promo fallback in the same box. */
  document.addEventListener('minexus:ad-slot-failed', function (e) {
    try {
      var d = (e && e.detail) || {};
      if (d.el && d.el.isConnected) { failSlot(d.el, d.reason || 'timeout'); return; }
      if (d.slot) {
        registry.forEach(function (rec) {
          if (rec.key === d.slot || (rec.el && rec.el.id === d.slot)) failSlot(rec.el, d.reason || 'timeout');
        });
      }
    } catch (_) {}
  });
  document.addEventListener('minexus:adblock-detected', function () {
    registry.forEach(function (rec) {
      if (rec.state === 'mounted' && rec.el.isConnected && !slotHasAd(rec.el)) failSlot(rec.el, 'adblock');
    });
  });
  document.addEventListener('fullscreenchange', onFullscreenChange);
  document.addEventListener('webkitfullscreenchange', onFullscreenChange);
  try {
    window.addEventListener('storage', function (e) {
      if (e && e.key === 'minexus.admin') renderDebug();
    });
  } catch (_) {}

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
    var finished = false;
    function dismissDock() {
      dockDismissed = true;
      if (dockTimer) { clearInterval(dockTimer); dockTimer = null; }
      if (dockEl) dockEl.style.display = 'none';
      var slot = dockEl && dockEl.querySelector('[data-adslot]');
      if (slot) unmountSlot(slot, registry.get(slot.__mxSlotId));
    }
    function stopCountdown(done) {
      if (dockTimer) { clearInterval(dockTimer); dockTimer = null; }
      finished = !!done;
      // After the countdown the control becomes the "Enjoy the film"
      // dismiss action; its fixed min-width (CSS) keeps it perfectly
      // aligned instead of jumping when the label changes length.
      if (skipBtn) { skipBtn.textContent = done ? 'Enjoy the film' : 'Skip'; skipBtn.disabled = false; }
    }
    if (skipBtn) skipBtn.addEventListener('click', function () {
      if (finished) dismissDock(); // "Enjoy the film" → dismiss cleanly
      else stopCountdown(true);
    });
    if (closeBtn) closeBtn.addEventListener('click', dismissDock);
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
        showHousePromo(rec.el, rec, 'rotation-test');
      }
    });
  }

  function init() {
    setDensity(density);
    initDensity();
    scan(document);
    watchPlayer();
    renderDebug();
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
    unregister: unregister,
    refresh: refresh,
    refreshSoon: refreshSoon,
    scan: scan,
    setDensity: setDensity,
    density: function () { return density; },
    cap: cap,
    canMount: canMount,
    markMounted: markMounted,
    release: releaseSlot,
    failSlot: failSlot,
    watchZone: watchZone,
    debugEnabled: debugEnabled,
    debug: debug,
    renderDebug: renderDebug,
    showCinemaDock: showCinemaDock,
    testRotation: testRotation,
    stats: function () {
      return {
        registered: stats.registered,
        mountedNow: mountedCount(),
        impressions: stats.impressions,
        fallbacks: stats.fallbacks,
        recycled: stats.recycled,
        duplicates: stats.duplicates,
        capped: stats.capped,
        capacity: cap(),
        density: density,
        virtualCapacity: '10000+ slot IDs (slot_0001…); mounted ceiling ' + HARD_MAX_MOUNTED,
        watchCaps: { top: WATCH_TOP_MAX, belowPlayer: WATCH_BELOW_PLAYER_MAX },
        slotTimeoutMs: AD_SLOT_TIMEOUT_MS
      };
    },
    _registry: registry,
    _keyRegistry: keyRegistry,
    _housePromos: HOUSE_PROMOS
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
