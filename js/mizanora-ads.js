/* Mizanora Ads API bridge — second ad network for Mizanflix Cinema (2027-01)
 *
 * WHAT THIS DOES
 * The site already has js/ad-controller.js, which mounts real Adsterra banner
 * frames into `.ad-banner-slot` / `#adsterraSlot*` mount points and only calls
 * a slot "filled" after a correlated postMessage from /ad-frame.html.
 *
 * This file adds the Mizanora ads network (https://mizanora.vercel.app) as the
 * PREFERRED provider on the very same mount points, without touching that
 * frame controller's confirmation logic:
 *
 *   1. It claims a slot (sets data-mz-ads + mx-mz-slot + ad-banner-visible)
 *      and unregisters that element from MizanflixAdController, so the two
 *      networks can never mount into one element at the same time.
 *   2. It loads the Mizanora embed script once:
 *        https://mizanora.vercel.app/api/ads/embed.js?key=mza_…
 *      The embed fetches /api/ads/serve and renders the creative (banner,
 *      product card, video player, CSS animation or HTML) inside the slot.
 *   3. A MutationObserver confirms the fill. If the slot is still empty after
 *      MIZANORA.ADS.fillTimeoutMs (or the script itself cannot load), the slot
 *      is released and handed back to the Adsterra controller, so inventory is
 *      never wasted: Mizanora first, Adsterra as the fallback.
 *
 * CONFIG
 * Defaults live in DEFAULTS below. Override per page with
 * `window.MX_MIZANORA_ADS = { … }` before this file runs, or live from
 * Firebase RTDB `app_config/mizanoraAds` (read-only, public):
 *
 *   { "enabled": true, "key": "mza_…", "slotType": "auto",
 *     "rotateMs": 8000, "fillTimeoutMs": 6000, "maxSlots": 0,
 *     "fallbackAdsterra": true }
 *
 * PUBLIC API (browser console)
 *   MizanoraAds.report()          // one row per claimed slot
 *   MizanoraAds.config()          // effective configuration
 *   MizanoraAds.refresh()         // re-scan the DOM / re-render slots
 *   MizanoraAds.refresh({retry:true}) // also retry slots that failed before
 *   MizanoraAds.disable()         // release everything back to Adsterra
 *   MizanoraAds.version
 */
(function (win, doc) {
  'use strict';

  var VERSION = '1.0.0';
  var EMBED_ID = 'mx-mizanora-embed';
  var EMBED_PATH = '/api/ads/embed.js';
  var SIZES = ['320x50', '468x60', '160x300', '300x250', '728x90', '970x250', '300x600', '336x280'];
  var SLOT_TYPES = ['auto', 'banner', 'product', 'video', 'animation', 'html'];
  var RETIRED_IDS = new Set([
    'adslotplayer', 'adslotplayermodal', 'adslotpolicypage', 'adslotstudioheader',
    'adslothometop', 'adslothomemid', 'adslothomefeedinline', 'adsterraslotnative',
    'adslotplayer'
  ]);
  // Same inventory the Adsterra controller discovers, so "every ad slot" means
  // exactly the same set of mount points — nothing more, nothing less.
  var SLOT_SELECTOR = [
    '.ad-banner-slot',
    SIZES.map(function (size) { return '.ad-banner-slot-' + size; }).join(', '),
    '[id^="adsterraSlot"]'
  ].join(', ');
  var STYLE_PROPS = [
    'display', 'visibility', 'position', 'height', 'min-height', 'max-height',
    'max-width', 'aspect-ratio', 'overflow', 'contain', 'margin', 'padding',
    'border', 'flex', 'pointer-events'
  ];

  var DEFAULTS = {
    enabled: true,
    // Public embed key: the same value Mizanora shows in the shop dashboard.
    // It is safe to ship in client code (it is the key the <script> tag uses);
    // the serve endpoint still validates the publisher origin server-side.
    key: 'mza_RHJsd61iapuJXF1dB17XtJy5',
    host: 'https://mizanora.vercel.app',
    slotType: 'auto',
    rotateMs: 8000,
    fillTimeoutMs: 6000,
    maxSlots: 0,
    fallbackAdsterra: true,
    embeddedType: 'Mizanora Ads'
  };

  function asObject(value) {
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  }
  function falsey(value) {
    return value === false || value === 'false' || value === 0 || value === '0';
  }
  function cleanKey(value) {
    var key = String(value || '').trim();
    return /^[A-Za-z0-9_-]{8,128}$/.test(key) ? key : '';
  }
  function cleanHost(value) {
    var raw = String(value || '').trim().replace(/\/+$/, '');
    if (!raw) return '';
    if (!/^https?:\/\//i.test(raw)) raw = 'https://' + raw;
    try {
      var url = new URL(raw);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
      return url.origin;
    } catch (_) { return ''; }
  }
  function maskKey(value) {
    var key = String(value || '');
    return key.length > 12 ? key.slice(0, 4) + '…' + key.slice(-4) : key;
  }
  function slotType(value, fallback) {
    var type = String(value || '').trim().toLowerCase();
    return SLOT_TYPES.indexOf(type) >= 0 ? type : fallback;
  }
  function numberIn(value, min, max, fallback) {
    var num = Number(value);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(max, Math.max(min, Math.round(num)));
  }
  function inAdminPage() {
    // The admin control room is not public inventory. Ads are only served on
    // the real pages; ?mzads=1 still allows an explicit admin preview.
    try {
      if (new URLSearchParams(win.location.search).get('mzads') === '1') return false;
      return /\/admin(-recover)?(\.html)?\/?$/.test(String(win.location.pathname || ''));
    } catch (_) { return false; }
  }
  function closestSafe(el, selector) {
    try { return el.closest(selector); } catch (_) { return null; }
  }

  var bridge = {
    version: VERSION,
    _initialized: false,
    _db: null,
    _config: Object.assign({}, DEFAULTS, asObject(win.MX_MIZANORA_ADS)),
    _records: new Map(),
    _scanTimer: null,
    _loadTimer: null,
    _observer: null,
    _scriptLoaded: false,
    _embedArmed: false,
    _embedFailed: false,
    _sequence: 0,

    init(databaseInstance) {
      if (databaseInstance) this._db = databaseInstance;
      if (this._initialized) return this;
      this._initialized = true;
      this._config = this._normalize(this._config);
      this._bindDom();
      this._watchConfig();
      this.scan(doc);
      return this;
    },

    /* ---------------------------------------------------------------- config */

    _normalize(next) {
      var merged = Object.assign({}, DEFAULTS, asObject(next));
      var key = cleanKey(merged.key);
      return {
        enabled: !falsey(merged.enabled) && !!key,
        key: key,
        host: cleanHost(merged.host) || DEFAULTS.host,
        slotType: slotType(merged.slotType, DEFAULTS.slotType),
        rotateMs: numberIn(merged.rotateMs, 3000, 60000, DEFAULTS.rotateMs),
        fillTimeoutMs: numberIn(merged.fillTimeoutMs, 2000, 30000, DEFAULTS.fillTimeoutMs),
        maxSlots: numberIn(merged.maxSlots, 0, 60, DEFAULTS.maxSlots),
        fallbackAdsterra: !falsey(merged.fallbackAdsterra)
      };
    },

    config() {
      return Object.assign({}, this._config, { key: maskKey(this._config.key) });
    },

    setConfig(next, options) {
      var before = this._config;
      var nextConfig = this._normalize(Object.assign({}, this._config, asObject(next)));
      this._config = nextConfig;
      var keyChanged = nextConfig.key !== before.key || nextConfig.host !== before.host;
      if (keyChanged) this._resetEmbed();
      if (!nextConfig.enabled) {
        this.releaseAll({ fallback: !!nextConfig.fallbackAdsterra, skip: false });
        return this;
      }
      if (!before.enabled) this._embedFailed = false;
      this.scan(doc);
      if (options && options.force && win.MZADS_API && typeof win.MZADS_API.refresh === 'function') {
        try { win.MZADS_API.refresh(); } catch (_) {}
      }
      return this;
    },

    _watchConfig() {
      if (!this._db || typeof this._db.ref !== 'function') return;
      try {
        this._db.ref('app_config/mizanoraAds').on('value', (snap) => {
          var value = snap && typeof snap.val === 'function' ? snap.val() : null;
          if (!value) return;
          this.setConfig(value);
        }, function () { /* config is optional; defaults stay in force */ });
      } catch (_) {}
    },

    /* ------------------------------------------------------------------ DOM */

    _bindDom() {
      if (this._observer || typeof win.MutationObserver !== 'function' || !doc.documentElement) {
        win.addEventListener('mzroute', () => this.refresh());
        return;
      }
      this._observer = new win.MutationObserver((mutations) => {
        var relevant = mutations.some(function (mutation) {
          if (mutation.type === 'childList') return mutation.addedNodes && mutation.addedNodes.length > 0;
          return mutation.type === 'attributes';
        });
        if (!relevant) return;
        clearTimeout(this._scanTimer);
        this._scanTimer = setTimeout(() => this.scan(doc), 350);
      });
      // Views swap class on navigation, slots are injected by the grids, and
      // the controller flips data-ad-disabled when an admin edits zones. All
      // three can create new inventory, so re-scan (cheaply, debounced).
      this._observer.observe(doc.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'style', 'data-ad-disabled', 'data-mx-azone']
      });
      win.addEventListener('mzroute', () => {
        clearTimeout(this._scanTimer);
        this._scanTimer = setTimeout(() => {
          this.scan(doc);
          if (win.MZADS_API && typeof win.MZADS_API.refresh === 'function') {
            try { win.MZADS_API.refresh(); } catch (_) {}
          }
        }, 400);
      });
    },

    /* ---------------------------------------------------------------- claims */

    _enabled() {
      if (!this._config.enabled) return false;
      if (inAdminPage()) return false;
      return true;
    },

    _zones() {
      var controller = win.MizanflixAdController;
      try {
        if (controller && typeof controller.getPlacementConfig === 'function') {
          return asObject(asObject(controller.getPlacementConfig()).zones);
        }
      } catch (_) {}
      return {};
    },

    _maxSlots() {
      return Number(this._config.maxSlots) || 0;
    },

    _boundary(el) {
      return closestSafe(el, '.ad-pair, .mx-ad-boundary, .ad-grid-card, .mx-studio-sponsored');
    },

    _boundaryTaken(el) {
      var boundary = this._boundary(el);
      if (!boundary) return false;
      var taken = false;
      this._records.forEach(function (record) {
        if (taken || record.el === el) return;
        if (record.el.isConnected && closestSafe(record.el, '.ad-pair, .mx-ad-boundary, .ad-grid-card, .mx-studio-sponsored') === boundary) {
          taken = true;
        }
      });
      return taken;
    },

    _typeFor(el) {
      var own = el.getAttribute('data-mz-type');
      if (own) return slotType(own, this._config.slotType);
      var boundary = this._boundary(el);
      var shared = boundary && boundary.getAttribute('data-mz-type');
      if (shared) return slotType(shared, this._config.slotType);
      return this._config.slotType;
    },

    _claimable(el) {
      if (!el || !el.isConnected) return false;
      if (el.hasAttribute('data-mz-ads')) return false;   // already a Mizanora slot
      if (el.hasAttribute('data-mz-skip')) return false;  // released earlier
      if (/^(INPUT|TEXTAREA|SELECT|BUTTON|FORM|OPTION)$/.test(el.tagName || '')) return false;
      var id = String(el.id || '').toLowerCase();
      if (RETIRED_IDS.has(id)) return false;
      if (el.classList.contains('ad-banner-slot-native')) return false;
      // Horizontal rails are content tracks, not advertising inventory.
      if (closestSafe(el, '.h-scroll, .ad-grid-rail-card, .mx-feeds-rail, .mx-shorts-rail')) return false;
      var zones = this._zones();
      var node = el;
      while (node && node.nodeType === 1) {
        if (node.hasAttribute('data-mz-ads') || node.getAttribute('data-mz-ads') === 'off') return false;
        if (node.getAttribute('data-ad-disabled') === '1') return false;
        var zone = node.getAttribute('data-mx-azone');
        if (zone && Object.prototype.hasOwnProperty.call(zones, zone) && falsey(zones[zone])) return false;
        node = node.parentElement;
      }
      return !this._boundaryTaken(el);
    },

    scan(root) {
      if (!this._enabled()) return 0;
      var scope = root && root.querySelectorAll ? root : doc;
      var found = [];
      if (scope.nodeType === 1 && scope.matches && scope.matches(SLOT_SELECTOR)) found.push(scope);
      Array.prototype.forEach.call(scope.querySelectorAll(SLOT_SELECTOR), function (el) {
        if (found.indexOf(el) < 0) found.push(el);
      });
      var claimed = 0;
      found.forEach((el) => {
        // Slots the page itself marked for Mizanora are adopted, never stolen.
        if (el.hasAttribute('data-mz-ads')) { this._adopt(el); return; }
        if (this.claim(el)) claimed += 1;
      });
      return claimed;
    },

    _adopt(el) {
      var want = String(el.getAttribute('data-mz-ads') || '').toLowerCase();
      // `off`/`false` is an explicit opt-out: never style or load for it.
      if (want === 'off' || want === 'false') return;
      if (this._records.has(el)) return;
      el.classList.add('mx-mz-slot', 'ad-banner-visible');
      this._loadEmbed();
      this._armEmbedTimers();
    },

    claim(el) {
      if (!this._enabled() || this._records.has(el)) return false;
      if (!this._claimable(el)) return false;
      if (this._maxSlots() && this._records.size >= this._maxSlots()) return false;
      var record = {
        id: String(el.id || '') || 'mz-slot-' + (++this._sequence),
        el: el,
        state: 'claiming',
        type: this._typeFor(el),
        zone: this._zoneOf(el),
        styles: this._captureStyles(el),
        timer: null,
        armedAt: 0,
        observer: null,
        // A slot inside an inactive view must not be timed out before the
        // embed ever gets a chance to request a creative for it: the fill
        // timeout only starts once the slot is (nearly) on screen.
        nearViewport: typeof win.IntersectionObserver !== 'function',
        io: null
      };
      this._records.set(el, record);
      this._handOverFromAdsterra(el);
      el.setAttribute('data-mz-ads', record.type);
      el.setAttribute('data-mz-state', 'claiming');
      el.removeAttribute('data-mz-skip');
      el.classList.remove('ad-fill-failed', 'ad-observing', 'ad-pending', 'mx-ad-capped', 'mx-ad-watch-capped');
      el.classList.add('mx-mz-slot', 'ad-banner-visible');
      if (typeof win.MutationObserver === 'function') {
        record.observer = new win.MutationObserver(() => {
          if (el.children.length > 0) this._confirm(record);
        });
        record.observer.observe(el, { childList: true });
      }
      this._loadEmbed();
      if (record.nearViewport) this._arm(record);
      else this._observeSlot(record);
      return true;
    },

    _observeSlot(record) {
      if (typeof win.IntersectionObserver !== 'function' || !record) return;
      try {
        record.io = new win.IntersectionObserver((entries) => {
          entries.forEach((entry) => {
            if (!entry.isIntersecting) return;
            record.nearViewport = true;
            if (record.io) { record.io.disconnect(); record.io = null; }
            this._arm(record);
          });
        }, { rootMargin: '300px 0px', threshold: 0.01 });
        record.io.observe(record.el);
      } catch (_) {
        record.nearViewport = true;
        this._arm(record);
      }
    },

    _zoneOf(el) {
      var node = el;
      while (node && node.nodeType === 1) {
        var zone = node.getAttribute('data-mx-azone');
        if (zone) return String(zone);
        node = node.parentElement;
      }
      return '';
    },

    _captureStyles(el) {
      var saved = {};
      STYLE_PROPS.forEach(function (property) {
        saved[property] = {
          value: el.style.getPropertyValue(property),
          priority: el.style.getPropertyPriority(property)
        };
      });
      return saved;
    },

    _restoreStyles(el, saved) {
      if (!saved) return;
      STYLE_PROPS.forEach(function (property) {
        var entry = saved[property];
        if (entry && entry.value) el.style.setProperty(property, entry.value, entry.priority);
        else el.style.removeProperty(property);
      });
    },

    _handOverFromAdsterra(el) {
      var controller = win.MizanflixAdController;
      if (!controller || typeof controller.unregister !== 'function') return;
      // The frame controller owns no record for a slot it never scanned; its
      // unregister() is a no-op then. When it does own one, this removes the
      // mounted Adsterra iframe so the Mizanora creative is the only child.
      try { controller.unregister(el); } catch (_) {}
    },

    /* ----------------------------------------------------------------- embed */

    _embedUrl() {
      return this._config.host + EMBED_PATH + '?key=' + encodeURIComponent(this._config.key);
    },

    _loadEmbed() {
      if (this._embedFailed || !this._config.enabled) return;
      if (win.MZADS_LOADED) {
        this._scriptLoaded = true;
        this._embedArmed = true;
        this._armAll();
        return;
      }
      if (this._scriptLoaded) return;
      this._scriptLoaded = true;
      win.MZADS = Object.assign({}, asObject(win.MZADS), {
        key: this._config.key,
        rotate: this._config.rotateMs,
        lazy: true,
        // Never let the embed invent its own top banner: this site's inventory
        // is the explicit list of ad slots, nothing else.
        auto: false
      });
      var script = doc.getElementById(EMBED_ID);
      if (!script) {
        script = doc.createElement('script');
        script.id = EMBED_ID;
        script.async = true;
        (doc.head || doc.documentElement).appendChild(script);
      }
      script.addEventListener('load', () => {
        this._embedArmed = true;
        clearTimeout(this._loadTimer);
        this._armAll();
      });
      script.addEventListener('error', () => this._onEmbedError('script'));
      script.src = this._embedUrl();
      // A hung request must not freeze inventory: hand the slots back.
      clearTimeout(this._loadTimer);
      this._loadTimer = setTimeout(() => {
        if (!this._embedArmed) this._onEmbedError('timeout');
      }, 20000);
    },

    _onEmbedError(reason) {
      if (this._embedFailed) return;
      this._embedFailed = true;
      this._scriptLoaded = false;
      clearTimeout(this._loadTimer);
      try { console.warn('[MIZANORA ads] embed unavailable:', reason); } catch (_) {}
      this.releaseAll({ fallback: this._config.fallbackAdsterra, skip: false, reason: 'embed-' + reason });
    },

    _resetEmbed() {
      var script = doc.getElementById(EMBED_ID);
      if (script && script.parentNode) script.parentNode.removeChild(script);
      this._scriptLoaded = false;
      this._embedArmed = false;
      this._embedFailed = false;
      clearTimeout(this._loadTimer);
      try { delete win.MZADS_LOADED; } catch (_) { win.MZADS_LOADED = undefined; }
      try { delete win.MZADS_API; } catch (_) { win.MZADS_API = undefined; }
      this.releaseAll({ fallback: false, skip: false, reason: 'reload' });
    },

    _armAll() {
      this._records.forEach((record) => {
        if (record.state === 'claiming') this._arm(record);
      });
    },

    _armEmbedTimers() {
      if (this._embedArmed) this._armAll();
    },

    _arm(record) {
      if (!this._embedArmed || !record || record.timer || record.state !== 'claiming') return;
      if (!record.nearViewport) return;
      record.armedAt = Date.now();
      record.timer = setTimeout(() => {
        if (record.state !== 'claiming') return;
        this._fail(record, this._config.fallbackAdsterra ? 'fallback' : 'empty');
      }, this._config.fillTimeoutMs);
    },

    /* -------------------------------------------------------------- lifecycle */

    _confirm(record) {
      if (!record || record.state === 'filled') return;
      clearTimeout(record.timer);
      record.timer = null;
      record.state = 'filled';
      if (record.observer) { record.observer.disconnect(); record.observer = null; }
      record.el.setAttribute('data-mz-state', 'filled');
      record.el.setAttribute('data-mz-filled', '1');
      record.el.classList.remove('ad-fill-failed');
      record.el.classList.add('ad-banner-visible');
    },

    _fail(record, reason) {
      if (!record) return;
      var el = record.el;
      this._drop(record, { reason: reason || 'empty', fallback: this._config.fallbackAdsterra, skip: reason !== 'reload' });
      if (el) el.setAttribute('data-mz-fallback', String(reason || 'empty'));
    },

    _clearEmbedNodes(el) {
      Array.prototype.slice.call(el.children || []).forEach(function (child) {
        var cls = String(child.className || '');
        if (/^mza-/.test(cls) || child.hasAttribute('data-mza-ad')) {
          if (child.parentNode) child.parentNode.removeChild(child);
        }
      });
    },

    _drop(record, options) {
      var opts = options || {};
      var el = record.el;
      clearTimeout(record.timer);
      record.timer = null;
      if (record.observer) { record.observer.disconnect(); record.observer = null; }
      if (record.io) { record.io.disconnect(); record.io = null; }
      this._records.delete(el);
      this._clearEmbedNodes(el);
      el.removeAttribute('data-mz-ads');
      el.removeAttribute('data-mz-state');
      el.removeAttribute('data-mz-filled');
      el.classList.remove('mx-mz-slot', 'ad-banner-visible');
      this._restoreStyles(el, record.styles);
      if (opts.skip) el.setAttribute('data-mz-skip', '1');
      if (opts.fallback && this._config.fallbackAdsterra) {
        var controller = win.MizanflixAdController;
        if (controller && typeof controller.scan === 'function') {
          try { controller.scan(el); } catch (_) {}
        }
      }
    },

    release(el, options) {
      var record = this._records.get(el);
      if (!record) return false;
      this._drop(record, Object.assign({ skip: true }, options || {}));
      return true;
    },

    releaseAll(options) {
      var opts = options || {};
      Array.from(this._records.values()).forEach((record) => {
        this._drop(record, opts);
      });
      return this;
    },

    disable() {
      this._config.enabled = false;
      this.releaseAll({ fallback: this._config.fallbackAdsterra, skip: false, reason: 'disabled' });
      return this;
    },

    /* ----------------------------------------------------------------- public */

    refresh(options) {
      var opts = options || {};
      if (!this._config.enabled) return this;
      if (opts.retry) {
        doc.querySelectorAll('[data-mz-skip]').forEach(function (el) {
          el.removeAttribute('data-mz-skip');
        });
        this._embedFailed = false;
      }
      this.scan(doc);
      this._armAll();
      var api = win.MZADS_API;
      if (api && typeof api.refresh === 'function') {
        try { api.refresh(); } catch (_) {}
      }
      return this;
    },

    report() {
      return Array.from(this._records.values()).map(function (record) {
        return {
          id: record.id,
          slotType: record.el.getAttribute('data-mz-ads') || record.type,
          zone: record.zone,
          state: record.state,
          live: !!record.el.isConnected && record.el.children.length > 0,
          host: bridge._config.host,
          key: maskKey(bridge._config.key)
        };
      });
    },

    providerReport() {
      var filled = Array.from(this._records.values()).filter(function (record) { return record.state === 'filled'; }).length;
      return {
        primary: this._enabled() ? 'mizanora' : 'none',
        mizanora: this._enabled(),
        fallback: this._config.fallbackAdsterra ? 'adsterra' : 'none',
        claimedSlots: this._records.size,
        filledSlots: filled,
        embedLoaded: !!win.MZADS_LOADED,
        key: maskKey(this._config.key)
      };
    }
  };

  win.MizanoraAds = bridge;

  // Auto-boot: every page that includes this file starts claiming slots as
  // soon as the DOM is ready, with or without an explicit init() call.
  function boot() {
    var db = null;
    try {
      if (win.firebase && win.firebase.apps && win.firebase.apps.length && typeof win.firebase.database === 'function') {
        db = win.firebase.database();
      }
    } catch (_) { db = null; }
    bridge.init(db);
    // Pages that initialize Firebase after this script (blog/policy pages
    // load the compat SDK first but call initializeApp in a later inline
    // script) get one more chance to supply the config database.
    if (!db) {
      setTimeout(function () {
        try {
          if (win.firebase && win.firebase.apps && win.firebase.apps.length) {
            bridge._db = win.firebase.database();
            bridge._watchConfig();
            bridge.refresh();
          }
        } catch (_) {}
      }, 800);
    }
  }

  if (doc.readyState === 'loading') {
    doc.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})(window, document);
