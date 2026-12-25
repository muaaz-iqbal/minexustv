/* ============================================================================
   Adsterra Max — 1000+ virtual ad-slot inventory for MINEXUS CINEMA
   ----------------------------------------------------------------------------
   Generates 1200 Adsterra slots (slot_0001 … slot_1200) as lightweight empty
   divs. Only slots near the viewport ever mount a real ad iframe/script —
   the existing AdSlotManager (IntersectionObserver, 300px margin) + ads-engine
   (mounted ceiling) virtualize the whole wall, so 1200 slots cost ~1200 empty
   divs, never 1200 iframes. Off-screen slots recycle back to their reserved
   box (zero CLS). Scrolling the wall therefore yields 1000+ real Adsterra
   impressions over a session while the tab stays lightweight.

   Formats rotate across all five Adsterra sizes + native so every key the
   admin saved (320x50 / 468x60 / 160x300 / 300x250 / 728x90 / native) gets
   inventory. Slots reuse the exact classes ads-engine already fills
   (.ad-banner-slot, .ad-banner-slot-native, .ad-banner-slot-160x300,
   .ad-banner-slot-300x250, .ad-banner-slot-728x90) and unique
   data-adslot="adsterra-max-N" keys, so no new ad-loading code is needed.

   Generation is batched (120 at a time) via a scroll sentinel + a manual
   "Load more" button, so first paint stays fast. Total inventory is fixed
   at TOTAL_SLOTS (1200) — the "1000+" the owner asked for, with margin.

   Toggle: Firebase app_config/adsterraMaxEnabled (default ON), mirrored to
   localStorage mx_adsterra_max. Turning it off hides the whole wall.
   ============================================================================ */
(function () {
  'use strict';

  var TOTAL_SLOTS = 1200;   // 1000+ inventory (1200 with margin)
  var BATCH_SIZE = 120;     // slots generated per scroll batch
  var SENTINEL_MARGIN = '600px';

  // Weighted format rotation (10-slot cycle): mostly mobile-friendly
  // 320x50 + native, with regular 160x300 / 300x250 / 728x90 premium boxes.
  var FORMAT_CYCLE = [
    'ad-banner-slot',          // 320x50
    'ad-banner-slot-native',   // native
    'ad-banner-slot',          // 320x50
    'ad-banner-slot-160x300',  // 160x300
    'ad-banner-slot-native',   // native
    'ad-banner-slot',          // 320x50
    'ad-banner-slot-300x250',  // 300x250
    'ad-banner-slot-native',   // native
    'ad-banner-slot-728x90',   // 728x90 (desktop-only, hidden on phones)
    'ad-banner-slot'           // 320x50
  ];

  var generated = 0;
  var enabled = true;
  var wallEl = null;
  var sentinelEl = null;
  var moreBtn = null;
  var countEl = null;
  var sectionEl = null;
  var sentinelObs = null;

  function formatFor(n) {
    return FORMAT_CYCLE[(n - 1) % FORMAT_CYCLE.length];
  }

  function slotHtml(n) {
    return '<div class="' + formatFor(n) + ' adsterra-max-slot" data-adslot="adsterra-max-' + n + '" data-adsterra-max="' + n + '"></div>';
  }

  function updateCount() {
    if (!countEl) return;
    countEl.textContent = generated + ' / ' + TOTAL_SLOTS + ' sponsored slots loaded';
  }

  function scanNewSlots() {
    try {
      var mgr = window.AdSlotManager;
      if (mgr && typeof mgr.scan === 'function' && wallEl) mgr.scan(wallEl);
    } catch (_) {}
  }

  function generateNext() {
    if (!wallEl || !enabled || generated >= TOTAL_SLOTS) return 0;
    var end = Math.min(TOTAL_SLOTS, generated + BATCH_SIZE);
    var html = '';
    for (var n = generated + 1; n <= end; n++) html += slotHtml(n);
    // Single innerHTML append per batch — fast, and the manager's
    // MutationObserver + explicit scan register every new slot.
    wallEl.insertAdjacentHTML('beforeend', html);
    generated = end;
    scanNewSlots();
    updateCount();
    if (generated >= TOTAL_SLOTS) {
      if (sentinelEl) sentinelEl.style.display = 'none';
      if (moreBtn) moreBtn.style.display = 'none';
    }
    return end - (end - BATCH_SIZE > 0 ? end - BATCH_SIZE : 0);
  }

  function generateAll() {
    while (generated < TOTAL_SLOTS && enabled) generateNext();
  }

  function setupSentinel() {
    if (!sentinelEl || typeof IntersectionObserver === 'undefined') return;
    sentinelObs = new IntersectionObserver(function (entries) {
      for (var i = 0; i < entries.length; i++) {
        if (entries[i].isIntersecting) generateNext();
      }
    }, { rootMargin: SENTINEL_MARGIN, threshold: 0.01 });
    sentinelObs.observe(sentinelEl);
  }

  function applyEnabled(on) {
    enabled = on !== false;
    try { localStorage.setItem('mx_adsterra_max', enabled ? '1' : '0'); } catch (_) {}
    if (sectionEl) sectionEl.style.display = enabled ? '' : 'none';
    if (enabled && generated === 0) generateNext();
    if (!enabled && sentinelObs) { try { sentinelObs.disconnect(); } catch (_) {} sentinelObs = null; }
    if (enabled && !sentinelObs) setupSentinel();
  }

  function initToggle() {
    try {
      var saved = localStorage.getItem('mx_adsterra_max');
      if (saved === '0') enabled = false;
    } catch (_) {}
    try {
      if (typeof db !== 'undefined' && db && db.ref) {
        db.ref('app_config/adsterraMaxEnabled').on('value', function (snap) {
          var v = snap && snap.val ? snap.val() : null;
          if (v !== null && typeof v !== 'undefined') applyEnabled(v !== false);
        });
      }
    } catch (_) {}
  }

  function init() {
    wallEl = document.getElementById('adsterraMaxWall');
    if (!wallEl) return; // policy pages / admin: no wall, nothing to do
    sentinelEl = document.getElementById('adsterraMaxSentinel');
    moreBtn = document.getElementById('adsterraMaxMoreBtn');
    countEl = document.getElementById('adsterraMaxCount');
    sectionEl = document.getElementById('adsterraMaxSection');

    initToggle();
    if (!enabled) { applyEnabled(false); return; }

    // First batch immediately (fast paint), rest on scroll.
    generateNext();
    setupSentinel();
    if (moreBtn) {
      moreBtn.addEventListener('click', function () { generateNext(); });
    }
    updateCount();
  }

  function stats() {
    var mgrStats = null;
    try {
      if (window.AdSlotManager && typeof window.AdSlotManager.stats === 'function') {
        mgrStats = window.AdSlotManager.stats();
      }
    } catch (_) {}
    return {
      total: TOTAL_SLOTS,
      generated: generated,
      remaining: TOTAL_SLOTS - generated,
      enabled: enabled,
      batchSize: BATCH_SIZE,
      manager: mgrStats
    };
  }

  window.AdsterraMax = {
    total: TOTAL_SLOTS,
    batchSize: BATCH_SIZE,
    generated: function () { return generated; },
    generateNext: generateNext,
    generateAll: generateAll,
    setEnabled: applyEnabled,
    isEnabled: function () { return enabled; },
    stats: stats,
    formatFor: formatFor
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
