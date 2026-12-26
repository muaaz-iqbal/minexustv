/* ============================================================================
   AdsterraSlot — dedicated, layout-safe Adsterra placement component for
   MINEXUS CINEMA (vanilla-JS SPA; mirrors the React-style <AdsterraSlot/>
   the brief calls for, but without the unmount/remount pitfalls of dropping a
   raw Adsterra <script> into a re-rendering view).

   What this gives us on top of the existing MinexusAdsEngine / AdSlotManager:
   ---------------------------------------------------------------------------
   1. Declarative slot creation.  AdsterraSlot.create({zoneId, format, ...})
      returns a self-describing wrapper that the engine already knows how to
      fill — explicit format class, reserved min-height/aspect-ratio, and the
      data-* hooks AdSlotManager scans for. No hand-written boilerplate, no
      raw <script> tags, no unmount-on-route-change surprises.
   2. Layout-safe containers.  Every slot reserves its real height up front
      (so an ad never loads into a collapsed 0px box and never triggers CLS),
      is capped to 100% width (zero horizontal overflow), and is clipped.
   3. Debounced re-mount on route/tab/view changes.  Rails re-render a lot;
      we coalesce those into a single throttled refresh instead of spamming
      Adsterra with a new request on every keystroke/scroll.
   4. Clean failure handling.  A blocked / empty / timed-out unit collapses to
      a compact, collapsible "Advertisement" fallback — never a dead white or
      broken iframe box.
   5. CSP sanity.  cspAllowed() tells ops whether the document's CSP would
      block Adsterra's script/frame, before a visitor ever sees a blank slot.
   6. Admin placement config.  per-zone On/Off, grid interval, ribbon cadence
      and "max ads per viewport" — read live from app_config/adPlacement and
      mirrored to localStorage so the SPA reacts instantly without a deploy.

   This file is intentionally dependency-free and attaches to window.AdsterraSlot.
   Load it AFTER ads-engine.js + ad-slot-manager.js (it only calls them lazily).
   ============================================================================ */
(function (root) {
  'use strict';

  var win = root;
  var doc = win.document;

  /* ---- Format registry: real creative sizes + sane responsive fallbacks -- */
  var SIZES = {
    '320x50':   { w: 320,  h: 50,  responsive: true },
    '468x60':   { w: 468,  h: 60,  responsive: true },
    '728x90':   { w: 728,  h: 90,  responsive: true, desktopOnly: true },
    '970x250':  { w: 970,  h: 250, responsive: true },
    '300x250':  { w: 300,  h: 250 },
    '336x280':  { w: 336,  h: 280 },
    '160x300':  { w: 160,  h: 300 },
    '300x600':  { w: 300,  h: 600 },
    'native':   { w: 0,    h: 0,   fluid: true }
  };
  var FORMATS = ['320x50', '468x60', '160x300', '300x250', '728x90', '970x250', '300x600', '336x280'];

  /* ---- Default per-zone placement policy (overridable from /admin) ------- */
  var DEFAULT_ZONES = {
    'home-top': true,          // top-of-page leaderboard (above/under hero)
    'below-hero': true,        // banner directly beneath the hero spotlight
    'continue-watching': true, // between Continue Watching and Trending
    'trending': true,          // below Trending Blockbusters
    'new-upcoming': true,      // below New & Upcoming Releases
    'bollywood': true,         // below Bollywood/Desi Cinema
    'web-series': true,        // between Top Web Series and Live Channels
    'studios': true,           // studios sponsored slot
    'live-tv': true,           // below Live Channels
    'music': true,             // below Trending Music / before footer
    'between-rows': true,      // any generic mid-page boundary
    'in-grid': true,           // in-grid native/banner cards (every Nth)
    'card-ribbon': false       // compact poster-card footer ribbon (off by default)
  };

  var DEFAULT_CONFIG = {
    maxAdsPerViewport: 6,   // synced to AdSlotManager density ceiling
    gridInterval: 4,        // one in-grid ad card per N content cards
    ribbonInterval: 0,      // 0 = off; otherwise every Nth poster card gets a ribbon
    zones: Object.assign({}, DEFAULT_ZONES)
  };

  var LS_KEY = 'mx_ad_placement';
  var cachedConfig = null;

  /* ---- Tiny utilities ------------------------------------------------------ */
  function debounce(fn, ms) {
    ms = Number(ms) || 200;
    var t = null;
    return function () {
      var args = arguments, ctx = this;
      if (t) clearTimeout(t);
      t = setTimeout(function () { t = null; fn.apply(ctx, args); }, ms);
    };
  }

  function escapeAttr(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function formatClass(format) {
    var f = String(format || '').toLowerCase();
    if (f === 'native') return 'ad-banner-slot-native';
    return 'ad-banner-slot ad-banner-slot-' + f;
  }

  function primaryFormat(formats) {
    var list = (formats && formats.length ? formats : FORMATS).map(function (f) { return String(f).toLowerCase(); });
    for (var i = 0; i < list.length; i++) if (SIZES[list[i]]) return list[i];
    return '300x250';
  }

  function reservedHeight(formats) {
    var f = primaryFormat(formats);
    return SIZES[f] && SIZES[f].h ? SIZES[f].h : 250;
  }

  /* ---- Declarative slot creation ----------------------------------------- */
  // opts: { zoneId, format, formats, placement, id, label, responsive }
  // Returns a detached DOM element: .mx-adsterra-slot[role=complementary] that
  // contains the engine-recognised .ad-banner-slot-XXXX inner node.
  function createElement(opts) {
    opts = opts || {};
    var zoneId = String(opts.zoneId || opts.zone || 'between-rows');
    var formats = (opts.formats && opts.formats.length)
      ? opts.formats.map(function (f) { return String(f).toLowerCase(); })
      : (opts.format ? [String(opts.format).toLowerCase()] : FORMATS.slice());
    var fmt = primaryFormat(formats);
    var responsive = opts.responsive !== false && (SIZES[fmt] && SIZES[fmt].responsive);
    var id = opts.id || ('mxAdsterra_' + zoneId + '_' + Math.random().toString(36).slice(2, 7));

    var wrap = doc.createElement('div');
    wrap.className = 'mx-adsterra-slot mx-ad-boundary' + (opts.className ? ' ' + opts.className : '');
    wrap.setAttribute('role', 'complementary');
    wrap.setAttribute('aria-label', 'Advertisement');
    wrap.setAttribute('data-mx-adsterra-slot', '1');
    wrap.setAttribute('data-mx-azone', zoneId);
    wrap.setAttribute('data-ad-boundary', '1');
    if (opts.placement) wrap.setAttribute('data-ad-placement', String(opts.placement).toUpperCase());
    wrap.id = id;

    var inner = doc.createElement('div');
    inner.className = formatClass(fmt) + ' mx-adsterra-inner';
    inner.setAttribute('data-ad-formats', formats.join(','));
    inner.setAttribute('data-ad-format', fmt);
    if (responsive) inner.setAttribute('data-ad-responsive', '1');
    // Reserve the creative height up front: no collapsed 0px box, no CLS.
    inner.style.minHeight = reservedHeight(formats) + 'px';
    wrap.appendChild(inner);
    return wrap;
  }

  // Server/static-friendly HTML string (kept in sync with createElement).
  function createHtml(opts) {
    opts = opts || {};
    var zoneId = String(opts.zoneId || opts.zone || 'between-rows');
    var formats = (opts.formats && opts.formats.length)
      ? opts.formats.map(function (f) { return String(f).toLowerCase(); })
      : (opts.format ? [String(opts.format).toLowerCase()] : FORMATS.slice());
    var fmt = primaryFormat(formats);
    var responsive = opts.responsive !== false && (SIZES[fmt] && SIZES[fmt].responsive);
    var id = opts.id || ('mxAdsterra_' + zoneId + '_' + Math.random().toString(36).slice(2, 7));
    var cls = formatClass(fmt) + ' mx-adsterra-inner';
    var label = escapeAttr(opts.label || 'Advertisement');
    var placementAttr = opts.placement ? ' data-ad-placement="' + escapeAttr(opts.placement.toUpperCase()) + '"' : '';
    var respAttr = responsive ? ' data-ad-responsive="1"' : '';
    return '<div class="mx-adsterra-slot mx-ad-boundary" role="complementary" aria-label="' + label + '"' +
      ' data-mx-adsterra-slot="1" data-mx-azone="' + escapeAttr(zoneId) + '" data-ad-boundary="1"' + placementAttr +
      ' id="' + escapeAttr(id) + '">' +
      '<div class="' + cls + '" data-ad-formats="' + formats.join(',') + '" data-ad-format="' + fmt + '"' + respAttr +
      ' style="min-height:' + reservedHeight(formats) + 'px"></div></div>';
  }

  /* ---- CSP sanity check --------------------------------------------------- */
  // Header CSP can't be read from JS; we inspect a <meta http-equiv=CSP> if
  // present and otherwise report the (correct) permissive header behaviour.
  function cspAllowed() {
    var notes = [];
    var meta = null;
    try { meta = doc.querySelector('meta[http-equiv="Content-Security-Policy" i]'); } catch (_) {}
    if (!meta) {
      notes.push('No <meta> CSP — document relies on the HTTP header, which is permissive ' +
        '(base-uri/object-src/frame-ancestors only, no script-src/frame-src/connect-src), so Adsterra scripts and frames are allowed.');
      return { allowed: true, source: 'header', notes: notes, blockers: [] };
    }
    var value = String(meta.getAttribute('content') || '');
    var blockers = [];
    ['script-src', 'frame-src', 'child-src', 'default-src', 'connect-src'].forEach(function (dir) {
      var re = new RegExp('(^|;)\\s*' + dir + '\\s+');
      var m = value.match(re);
      if (!m) return;
      var rest = value.slice(value.indexOf(dir) + dir.length).trim();
      var tokens = rest.split(';')[0].trim().split(/\s+/);
      var allowsAdsterra = tokens.some(function (t) {
        return t === "'self'" || t === "'unsafe-inline'" || /^https?:\/\//.test(t) || t === '*' || t === 'https:';
      });
      if (!allowsAdsterra) blockers.push(dir + ' restricts sources (' + tokens.join(' ') + ') — may block Adsterra');
    });
    if (blockers.length) {
      notes.push('Meta CSP may block Adsterra: ' + blockers.join('; '));
      return { allowed: false, source: 'meta', notes: notes, blockers: blockers };
    }
    notes.push('Meta CSP detected and does not block Adsterra domains.');
    return { allowed: true, source: 'meta', notes: notes, blockers: [] };
  }

  function cspSummary() {
    var r = cspAllowed();
    return (r.allowed ? 'OK — ' : 'BLOCKED — ') + r.notes.join(' ');
  }

  /* ---- Placement config (per-zone + density) ----------------------------- */
  function defaultPlacementConfig() {
    return {
      maxAdsPerViewport: DEFAULT_CONFIG.maxAdsPerViewport,
      gridInterval: DEFAULT_CONFIG.gridInterval,
      ribbonInterval: DEFAULT_CONFIG.ribbonInterval,
      zones: Object.assign({}, DEFAULT_ZONES)
    };
  }

  function mergeConfig(base, override) {
    base = base || defaultPlacementConfig();
    override = override || {};
    var out = {
      maxAdsPerViewport: Number.isFinite(Number(override.maxAdsPerViewport)) ? Number(override.maxAdsPerViewport) : base.maxAdsPerViewport,
      gridInterval: Number.isFinite(Number(override.gridInterval)) ? Math.max(1, Math.floor(Number(override.gridInterval))) : base.gridInterval,
      ribbonInterval: Number.isFinite(Number(override.ribbonInterval)) ? Math.max(0, Math.floor(Number(override.ribbonInterval))) : base.ribbonInterval,
      zones: Object.assign({}, base.zones, override.zones || {})
    };
    return out;
  }

  function readLocal() {
    try {
      var raw = win.localStorage.getItem(LS_KEY);
      return raw ? JSON.parse(raw) || {} : {};
    } catch (_) { return {}; }
  }

  function getPlacementConfig(force) {
    if (cachedConfig && !force) return cachedConfig;
    var base = defaultPlacementConfig();
    // 1) persisted mirror, 2) live Firebase snapshot (window.__MX_AD_PLACEMENT__)
    var merged = mergeConfig(base, readLocal());
    try { if (win.__MX_AD_PLACEMENT__) merged = mergeConfig(merged, win.__MX_AD_PLACEMENT__); } catch (_) {}
    cachedConfig = merged;
    return merged;
  }

  function densityFromMax(max) {
    max = Number(max) || 6;
    if (max <= 2) return 'low';
    if (max <= 4) return 'balanced';
    if (max === 5) return 'high';
    return 'cinemasafe';
  }

  function setPlacementConfig(partial, opts) {
    opts = opts || {};
    var cur = getPlacementConfig(true);
    var next = mergeConfig(cur, partial || {});
    cachedConfig = next;
    try { win.localStorage.setItem(LS_KEY, JSON.stringify(next)); } catch (_) {}
    // Push density to AdSlotManager if present.
    if (win.AdSlotManager && typeof win.AdSlotManager.setDensity === 'function') {
      win.AdSlotManager.setDensity(densityFromMax(next.maxAdsPerViewport));
    }
    // Persist to Firebase when a db handle is available (admin writes go here).
    if (opts.persist !== false && win.db && win.db.ref) {
      try {
        win.db.ref('app_config/adPlacement').update({
          maxAdsPerViewport: next.maxAdsPerViewport,
          gridInterval: next.gridInterval,
          ribbonInterval: next.ribbonInterval,
          zones: next.zones
        });
      } catch (_) {}
    }
    emit('minexus:ad-placement-changed', { config: next });
    return next;
  }

  /* ---- Zone visibility: collapse disabled zones cleanly ------------------- */
  function applyZoneVisibility(root) {
    root = root || doc;
    var cfg = getPlacementConfig();
    var nodes = [];
    try { nodes = Array.prototype.slice.call(root.querySelectorAll('[data-mx-azone]')); } catch (_) { return; }
    nodes.forEach(function (wrap) {
      var zone = wrap.getAttribute('data-mx-azone') || 'between-rows';
      var enabled = cfg.zones.hasOwnProperty(zone) ? cfg.zones[zone] : true;
      var inner = wrap.querySelector('.ad-banner-slot, .ad-banner-slot-native');
      if (!enabled) {
        wrap.setAttribute('data-ad-disabled', '1');
        if (inner) { inner.dataset.adDisabled = '1'; }
        if (win.AdSlotManager && typeof win.AdSlotManager.release === 'function' && inner) {
          try { win.AdSlotManager.release(inner); } catch (_) {}
        }
        if (inner) inner.style.display = 'none';
      } else {
        wrap.removeAttribute('data-ad-disabled');
        if (inner && inner.dataset.adDisabled === '1') delete inner.dataset.adDisabled;
      }
    });
  }

  /* ---- Card-footer / ribbon ad (controlled density) ---------------------- */
  // Adds a compact, layout-safe ribbon to every Nth poster card in a grid.
  // The ribbon overlays the card's bottom edge (absolute), so it never
  // changes card height or breaks grid alignment. When no ad key is
  // configured it collapses (display:none) and leaves the poster untouched.
  // Adds a compact, full-width "ribbon" banner into a 2D grid after every
  // Nth poster card. It is inserted as a grid child that spans the full row
  // (grid-column: 1/-1 — same pattern as the proven in-grid ad cards), so it
  // can never change an individual card's height or break grid alignment.
  // When no ad key is configured the inner slot collapses (display:none) and
  // the ribbon takes zero space. Controlled by config.zones['card-ribbon']
  // AND a positive ribbonInterval (default off).
  function injectCardRibbons(root) {
    root = root || doc;
    var cfg = getPlacementConfig();
    var interval = cfg.ribbonInterval || 0;
    if (!interval || !(cfg.zones && cfg.zones['card-ribbon'])) return 0;
    var grids = [];
    try {
      grids = Array.prototype.slice.call(root.querySelectorAll('[data-mx-grid]'));
      if (!grids.length) grids = Array.prototype.slice.call(root.querySelectorAll('.grid:not(.h-scroll), .channels-grid'));
    } catch (_) { return 0; }
    var added = 0;
    grids.forEach(function (grid) {
      if (grid.dataset.mxRibbonDone === '1') return;
      grid.dataset.mxRibbonDone = '1';
      var cards = Array.prototype.slice.call(grid.children).filter(function (el) {
        return el.matches && el.matches('.card') && !el.closest('.ad-grid-card');
      });
      // Walk from the end so insertions don't shift the indices we still need.
      for (var i = cards.length - 1; i >= 0; i--) {
        if ((i + 1) % interval !== 0) continue;
        var ribbon = doc.createElement('div');
        ribbon.className = 'mx-ad-ribbon mx-ad-boundary';
        ribbon.setAttribute('role', 'complementary');
        ribbon.setAttribute('aria-label', 'Advertisement');
        ribbon.setAttribute('data-mx-azone', 'card-ribbon');
        ribbon.setAttribute('data-ad-boundary', '1');
        ribbon.innerHTML = '<div class="ad-banner-slot ad-banner-slot-728x90" data-ad-formats="728x90,970x250,468x60,320x50" data-adslot="card-ribbon-' + (i + 1) + '"></div>';
        var ref = cards[i].nextElementSibling;
        grid.insertBefore(ribbon, ref);
        added++;
      }
    });
    if (added && win.AdSlotManager && typeof win.AdSlotManager.scan === 'function') {
      try { win.AdSlotManager.scan(root); } catch (_) {}
    }
    return added;
  }

  function getComputedStyleSafe(el) {
    try { return win.getComputedStyle(el); } catch (_) { return { position: 'static' }; }
  }

  /* ---- Failure handling: compact fallback, never a dead box -------------- */
  function onFailure(wrap, reason) {
    if (!wrap || !wrap.isConnected) return false;
    var inner = wrap.querySelector('.ad-banner-slot, .ad-banner-slot-native');
    if (!inner) return false;
    // Collapse mode requested? Just hide — no shell, no label.
    if (win.__MX_AD_FALLBACK__ === 'collapse') {
      wrap.style.display = 'none';
      return true;
    }
    // Compact, collapsible fallback chip so the box reads as an ad slot,
    // not a broken iframe, even when the network/adblocker blocked it.
    if (wrap.querySelector('.mx-ad-fallback')) return true;
    var fb = doc.createElement('div');
    fb.className = 'mx-ad-fallback';
    fb.innerHTML = '<button type="button" class="mx-ad-fallback-toggle" aria-label="Toggle advertisement">' +
      '<span class="mx-ad-fallback-dot"></span>Advertisement</button>' +
      '<div class="mx-ad-fallback-body" hidden>Sponsored content unavailable right now.</div>';
    var btn = fb.querySelector('.mx-ad-fallback-toggle');
    btn.addEventListener('click', function () {
      var body = fb.querySelector('.mx-ad-fallback-body');
      if (body) body.hidden = !body.hidden;
    });
    wrap.appendChild(fb);
    wrap.classList.add('mx-ad-has-fallback');
    return true;
  }

  /* ---- Mount + lifecycle -------------------------------------------------- */
  function engine() { try { return win.MinexusAdsEngine || null; } catch (_) { return null; } }

  function refreshAll() {
    applyZoneVisibility(doc);
    if (win.AdSlotManager && typeof win.AdSlotManager.refresh === 'function') {
      try { win.AdSlotManager.refresh(); } catch (_) {}
    }
    if (win.AdSlotManager && typeof win.AdSlotManager.scan === 'function') {
      try { win.AdSlotManager.scan(doc); } catch (_) {}
    }
    injectCardRibbons(doc);
  }

  function mount(root) {
    root = root || doc;
    // Register any AdsterraSlot wrappers (and their inner slots) with the
    // manager so the engine fills them exactly like hand-authored slots.
    if (win.AdSlotManager && typeof win.AdSlotManager.scan === 'function') {
      try { win.AdSlotManager.scan(root); } catch (_) {}
    }
    applyZoneVisibility(root);
    injectCardRibbons(root);
  }

  function emit(name, detail) {
    try { win.dispatchEvent(new win.CustomEvent(name, { detail: detail || {} })); } catch (_) {}
  }

  var debouncedRefresh = debounce(refreshAll, 260);

  function init() {
    if (win.__MX_ADSTERRA_SLOT_READY__) return;
    win.__MX_ADSTERRA_SLOT_READY__ = true;

    // Live Firebase config: the admin panel writes app_config/adPlacement; we
    // mirror it into window.__MX_AD_PLACEMENT__ and react immediately.
    if (win.db && win.db.ref) {
      try {
        win.db.ref('app_config/adPlacement').on('value', function (snap) {
          var v = snap && snap.val ? snap.val() : null;
          if (v) { win.__MX_AD_PLACEMENT__ = v; cachedConfig = null; refreshAll(); }
        }, function () {});
      } catch (_) {}
    }

    mount(doc);

    // Debounced re-mount on route / tab / view changes — rails re-render a
    // lot, so we coalesce into one refresh instead of spamming Adsterra.
    ['minexus:view-changed', 'minexus:tab-changed', 'minexus:rails-rendered', 'hashchange'].forEach(function (evt) {
      win.addEventListener(evt, debouncedRefresh, false);
    });

    // Clean failure fallback for blocked / empty / timed-out units.
    win.addEventListener('minexus:ad-slot-failed', function (e) {
      try {
        var d = (e && e.detail) || {};
        if (d.el && d.el.closest) { var w = d.el.closest('.mx-adsterra-slot'); if (w) onFailure(w, d.reason); }
        else if (d.slot) {
          doc.querySelectorAll('[data-mx-azone]').forEach(function (wrap) {
            var inner = wrap.querySelector('.ad-banner-slot, .ad-banner-slot-native');
            if (inner && (inner.id === d.slot || inner.dataset.adUnitId === d.slot)) onFailure(wrap, d.reason);
          });
        }
      } catch (_) {}
    });
    win.addEventListener('minexus:adblock-detected', function () {
      doc.querySelectorAll('.mx-adsterra-slot').forEach(function (wrap) {
        var inner = wrap.querySelector('.ad-banner-slot, .ad-banner-slot-native');
        if (inner && !wrap.querySelector('iframe, ins.ad, .native-ad-wrapper')) onFailure(wrap, 'adblock');
      });
    });

    // React to admin density changes made directly on AdSlotManager.
    win.addEventListener('minexus:ad-placement-changed', function () { refreshAll(); });
  }

  /* ---- Public API --------------------------------------------------------- */
  var AdsterraSlot = {
    SIZES: SIZES,
    FORMATS: FORMATS,
    DEFAULT_ZONES: DEFAULT_ZONES,
    defaultPlacementConfig: defaultPlacementConfig,
    createElement: createElement,
    createHtml: createHtml,
    debounce: debounce,
    cspAllowed: cspAllowed,
    cspSummary: cspSummary,
    getPlacementConfig: getPlacementConfig,
    setPlacementConfig: setPlacementConfig,
    densityFromMax: densityFromMax,
    applyZoneVisibility: applyZoneVisibility,
    injectCardRibbons: injectCardRibbons,
    onFailure: onFailure,
    mount: mount,
    refresh: refreshAll,
    init: init,
    _resetCache: function () { cachedConfig = null; }
  };

  win.AdsterraSlot = AdsterraSlot;
  if (typeof module !== 'undefined' && module.exports) module.exports = AdsterraSlot;

  if (doc && doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init);
  else if (doc) init();

})(typeof window !== 'undefined' ? window : this);
