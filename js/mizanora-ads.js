/* Mizanora Ads — the site's ONLY ad engine (v2, 2027-01)
 *
 * Adsterra, its iframe document, its frame controller, its keys and its
 * toggles are gone. Every ad on Minexus / Mizanflix now comes from the
 * Mizanora Ads API (https://mizanora.vercel.app), rendered by this file.
 *
 * WHY OUR OWN RENDERER INSTEAD OF THE THIRD-PARTY EMBED SCRIPT
 *   1. The embed silently renders nothing when the API answer is empty or an
 *      error ("Ads are switched off", "Invalid API key", zero campaigns).
 *      This engine knows the difference and says so — in the console and in
 *      the ?adsdebug=1 panel.
 *   2. An empty slot is a broken-looking page. If the network has nothing to
 *      serve, slots fall back to a local house creative, so the layout is
 *      always complete.
 *   3. We own the layout: the same dark cinema card, the same poster-grid
 *      ratio, no iframe inside our page.
 *
 * API (verified against the Mizanora source):
 *   GET  {host}/api/ads/serve?key=…&slot=auto|banner|video|animation|product|html&count=N
 *        → { ok, ads: [creative…], rotateMs, base } | { ok:false, error }
 *   POST {host}/api/ads/impression  { key, campaign, token }
 *   POST {host}/api/ads/click       { key, campaign, token }
 * Both trackers are CORS-open and signed per campaign by /serve.
 *
 * CONFIG (defaults below; live overrides from RTDB app_config/mizanoraAds)
 *   { enabled, key, host, slotType, count, rotateMs, density, houseAds, debug }
 *
 * PUBLIC API
 *   MizanoraAds.report()   – every slot + its state and source
 *   MizanoraAds.api()      – last serve request: url, status, ok, error, ads
 *   MizanoraAds.refresh()  – re-scan the DOM and re-render empty slots
 *   MizanoraAds.setConfig({...}) / .config()
 *   MizanoraAds.version
 */
(function (win, doc) {
  'use strict';

  var VERSION = '2.0.0';
  var EMBED_HOST_FALLBACK = 'https://mizanora.vercel.app';
  var SLOT_TYPES = ['auto', 'banner', 'video', 'animation', 'product', 'html'];
  var DENSITY = { low: 3, cinemasafe: 6, balanced: 10, high: 14 };
  var ANIMS = ['float', 'shine', 'pulse', 'wave', 'marquee', 'spin', 'pop', 'gradient'];
  // Space reserved the moment a slot is claimed, so the creative never pushes
  // the page down when it lands (CLS) and rotation never changes slot height.
  var RESERVE = { auto: 96, banner: 96, animation: 96, product: 104, html: 92, video: 0 };
  // A creative is clipped to its own box. Without this a product photo or a
  // long headline could overflow the slot and paint over the next section
  // (the "grid looks broken" screenshots).
  var MAX_HEIGHT = { auto: 132, banner: 132, animation: 132, product: 168, html: 200, video: 0 };
  var SIZES = ['320x50', '468x60', '160x300', '300x250', '728x90', '970x250', '300x600', '336x280'];
  // Retired Adsterra mount ids are display:none in the old markup and are not
  // advertising inventory. Everything else that looks like a slot is fair game.
  var RETIRED_IDS = new Set([
    'adslotplayer', 'adslotplayermodal', 'adslotpolicypage', 'adslotstudioheader',
    'adslothometop', 'adslothomemid', 'adslothomefeedinline', 'mzadslotnative'
  ]);
  var SLOT_SELECTOR = [
    '.ad-banner-slot',
    '.mz-ad-slot',
    '[data-mz-ads]',
    SIZES.map(function (size) { return '.ad-banner-slot-' + size; }).join(', '),
    '[id^="mzAdSlot"]'
  ].join(', ');

  var DEFAULTS = {
    enabled: true,
    key: 'mza_RHJsd61iapuJXF1dB17XtJy5',
    host: EMBED_HOST_FALLBACK,
    slotType: 'auto',
    count: 3,
    rotateMs: 8000,
    requestTimeoutMs: 9000,
    density: 'high',
    houseAds: true,
    lazy: true,
    debug: false,
    // 'official' = MIZANORA's own embed.js fills [data-mz-ads] slots (the
    // documented integration), 'native' = this file renders them. In official
    // mode this engine still guards every slot: whatever the embed leaves
    // empty after officialTimeoutMs is filled natively (network or house), so a
    // blocked/silent script can never leave a hole in the page.
    renderer: 'native',
    officialTimeoutMs: 7000
  };

  // House creatives: shown only when the network returns nothing, so a slot is
  // never an empty hole. They are ours, so they are never tracked.
  var HOUSE_ADS = [
    {
      id: 'house-mizanora',
      type: 'banner',
      headline: 'Mizanora Store — 11,000+ products',
      sub: 'Phones, fashion, home & more. Free delivery on selected items.',
      cta: 'Shop now',
      href: 'https://mizanora.vercel.app/',
      bg: 'linear-gradient(135deg,#0B6B45,#0E8556)',
      house: true
    },
    {
      id: 'house-advertise',
      type: 'banner',
      headline: 'Advertise on Mizanflix Cinema',
      sub: 'Banner, video and product ads on every Minexus page — powered by Mizanora Ads.',
      cta: 'Get a key',
      href: 'https://mizanora.vercel.app/ads',
      bg: 'linear-gradient(135deg,#12324f,#0b6b45)',
      house: true
    },
    {
      id: 'house-mizanora-app',
      type: 'banner',
      headline: 'Mizanora Org — apps, tools & stores',
      sub: 'Live TV, tools, AI and shopping: the whole ecosystem in one place.',
      cta: 'Explore',
      href: 'https://mizanoraorg.web.app/',
      bg: 'linear-gradient(135deg,#3b2a55,#0B6B45)',
      house: true
    }
  ];


  // The engine owns the look of its own creatives. The stylesheet does the same
  // job, but a visitor whose browser still has an older /css/mizanora-ads.css
  // cached (the service worker serves it stale-while-revalidate) would otherwise
  // see raw text and legacy "Sponsored"/"ADVERTISEMENT" labels. This block is
  // appended at runtime, so it always wins and is never stale.
  var CRITICAL_CSS =
    '.ad-banner-slot::after,.ad-banner-slot-native::after,.ad-slot-mizanora::after{content:none!important;display:none!important}' +
    '.ad-pair:has(.mz-ad-filled)::before,.mx-ad-boundary:has(.mz-ad-filled)::before,' +
    '.ad-pair:has(.mz-ad-filled)::after,.mx-ad-boundary:has(.mz-ad-filled)::after{content:none!important}' +
    '.ad-grid-card:has(.mz-ad-filled) > .ad-grid-badge{display:none!important}' +
    '.ad-banner-slot.mz-ad-filled,.ad-slot-mizanora.mz-ad-filled,' +
    '.ad-banner-slot.mz-ad-filled:not(.ad-banner-visible),.ad-slot-mizanora.mz-ad-filled:not(.ad-banner-visible)' +
    '{display:block!important;border:0!important;background:none!important;overflow:visible!important}' +
    '.mz-card{display:flex;position:relative;gap:14px;align-items:center;width:100%;min-height:96px;' +
    'padding:16px 18px;border-radius:16px;color:#fff;text-decoration:none;overflow:hidden;' +
    'background:linear-gradient(135deg,#0B6B45,#0E8556)}' +
    '.mz-banner-body{position:relative;z-index:2;min-width:0;flex:1}' +
    '.mz-banner-title{font:800 15px/1.3 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#fff}' +
    '.mz-banner-sub{font:500 12.5px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;opacity:.9;margin-top:3px}' +
    '.mz-banner-price{font:800 13px/1 system-ui,sans-serif;color:#F2C766;margin-top:5px}' +
    '.mz-banner-cta,.mz-product-cta{display:inline-block;margin-top:9px;padding:8px 14px;border-radius:999px;' +
    'background:#F2C766;color:#073D28;font:800 12px/1 system-ui,sans-serif;white-space:nowrap}' +
    '.mz-ad-badge{position:absolute;top:8px;left:8px;z-index:6;padding:3px 7px;border-radius:8px;' +
    'background:rgba(7,61,40,.88);color:#fff;font:800 9px/1.4 system-ui,sans-serif;' +
    'letter-spacing:.08em;text-transform:uppercase;pointer-events:none}' +
    '.mz-ad-house .mz-ad-badge{background:rgba(70,52,12,.9);color:#F2C766}' +
    // exactly one label per ad, whatever painted the creative
    '[data-ad-boundary]::before,[data-ad-boundary]::after,.ad-pair::before,.ad-pair::after,' +
    '.mx-ad-boundary::before,.mx-ad-boundary::after,.mx-ad-slot-wrap::before,.mx-ad-slot-wrap::after' +
    '{content:none!important;display:none!important}' +
    '.mza-creative{max-height:132px!important;overflow:hidden!important}' +
    '.mza-creative img,.mza-creative .mza-pimg{max-height:132px!important;object-fit:cover}' +
    '.ad-grid-card{min-width:0;max-width:100%}' +
    '.mz-ad-close{position:absolute;top:6px;right:6px;z-index:7;width:22px;height:22px;border:0;border-radius:50%;' +
    'background:rgba(0,0,0,.55);color:#fff;font:700 13px/20px system-ui,sans-serif;cursor:pointer;' +
    'display:grid;place-items:center;padding:0}' +
    '.mz-product-pic{position:relative;width:100%;aspect-ratio:16/10;min-height:96px;overflow:hidden;border-radius:12px;' +
    'background:linear-gradient(135deg,#0b1712,#123a2a);flex:none}' +
    '.mz-product-pic img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block}' +
    '.mz-product-pic.mz-pic-empty::after{content:attr(data-initial);position:absolute;inset:0;display:grid;place-items:center;' +
    'font:800 26px/1 system-ui,sans-serif;color:rgba(255,255,255,.35)}' +
    '.mz-product-pic{flex:0 0 150px;width:150px;height:92px;min-height:0;aspect-ratio:auto}' +
    '@media (max-width:699px){.mz-product-pic{flex:none;width:100%;height:auto;aspect-ratio:16/10;min-height:96px}}' +
    '.mz-product{display:flex;position:relative;gap:14px;align-items:center;width:100%;padding:12px;' +
    'border-radius:16px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.09);color:#fff}' +
    '.mz-video{position:relative;width:100%;aspect-ratio:16/9;border-radius:16px;overflow:hidden;background:#000}' +
    '.mz-card{height:96px;max-height:96px;overflow:hidden}' +
    '.mz-ad-filled{overflow:hidden!important}' +
    '.ad-pair:has(.mz-ad-filled)::before,.ad-pair:has(.mz-ad-filled)::after,' +
    '.ad-pair:has(.mza-badge)::before,.ad-pair:has(.mza-badge)::after,' +
    '.mx-ad-boundary:has(.mz-ad-filled)::before,.mx-ad-boundary:has(.mz-ad-filled)::after,' +
    '.mx-ad-boundary:has(.mza-badge)::before,.mx-ad-boundary:has(.mza-badge)::after,' +
    '.mx-ad-slot-wrap:has(.mz-ad-filled)::before,.mx-ad-slot-wrap:has(.mz-ad-filled)::after,' +
    '.mx-ad-slot-wrap:has(.mza-badge)::before,.mx-ad-slot-wrap:has(.mza-badge)::after' +
    '{content:none!important;display:none!important}' +
    '.ad-grid-card:has(.mz-ad-filled) > .ad-grid-badge,.ad-grid-card:has(.mza-badge) > .ad-grid-badge{display:none!important}' +
    '[data-mz-ads] .mza-creative{max-height:120px;overflow:hidden}' +
    '[data-mz-ads] .mza-card{max-height:150px;overflow:hidden}' +
    '[data-mz-ads] .mza-pimg{max-height:120px}' +
    '.mz-ad-enter{animation:mzAdIn .22s ease both}' +
    '@keyframes mzAdIn{from{opacity:0;transform:translateY(3px)}to{opacity:1;transform:none}}' +
    '@media (prefers-reduced-motion: reduce){.mz-ad-enter{animation:none}}';

  /* ---------------------------------------------------------------- helpers */

  // In-feed advertising cadence: one card after every third poster unless the
  // admin chose something else in app_config/adPlacement.
  function withPlacementDefaults(value) {
    var placement = asObject(value);
    if (!(Number(placement.gridInterval) > 0)) placement.gridInterval = 3;
    return placement;
  }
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
      return url.origin;
    } catch (_) { return ''; }
  }
  function maskKey(value) {
    var key = String(value || '');
    return key.length > 12 ? key.slice(0, 4) + '…' + key.slice(-4) : key;
  }
  function num(value, min, max, fallback) {
    var parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, Math.round(parsed)));
  }
  function slotType(value, fallback) {
    var type = String(value || '').trim().toLowerCase();
    return SLOT_TYPES.indexOf(type) >= 0 ? type : fallback;
  }
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch];
    });
  }
  function inAdminPage() {
    // The control room is not public inventory. ?adsdebug=1 still previews it.
    try {
      if (new URLSearchParams(win.location.search).get('mzads') === '1') return false;
      return /\/admin(-recover)?(\.html)?\/?$/.test(String(win.location.pathname || ''));
    } catch (_) { return false; }
  }
  function closestSafe(el, selector) {
    try { return el.closest(selector); } catch (_) { return null; }
  }
  function debugRequested() {
    try {
      var params = new URLSearchParams(win.location.search);
      return params.get('adsdebug') === '1' || params.get('addebug') === '1';
    } catch (_) { return false; }
  }

  var engine = {
    version: VERSION,
    _initialized: false,
    _config: Object.assign({}, DEFAULTS, asObject(win.MX_MIZANORA_ADS)),
    _records: new Map(),
    _cache: new Map(),
    _lastApi: { url: '', status: 0, ok: false, error: '', ads: 0, at: 0 },
    _sequence: 0,
    _scanTimer: null,
    _observer: null,
    _debugTimer: null,
    _db: null,
    _impressions: {},
    _embedFailed: false,

    /* ------------------------------------------------------------- lifecycle */

    init(db) {
      if (db) this._db = db;
      if (this._initialized) return this;
      this._initialized = true;
      this._config = this._normalize(this._config);
      this._ensureStyles();
      this._bindDom();
      this._watchConfig();
      this.scan(doc);
      if (this._debugEnabled()) this._renderDebug();
      return this;
    },

    _reserve(record) {
      // A claimed slot immediately occupies its final height. The creative then
      // paints inside that box instead of growing it, so nothing below moves.
      var el = record.el;
      var type = record.type === 'auto' ? 'banner' : record.type;
      if (type === 'video') {
        el.style.setProperty('aspect-ratio', '16/9', 'important');
        el.style.setProperty('min-height', '0', 'important');
        return;
      }
      var px = RESERVE[type] || RESERVE.banner;
      el.style.setProperty('min-height', px + 'px', 'important');
    },

    _ensureStyles() {
      if (doc.getElementById('mzAdsCritical')) return;
      var style = doc.createElement('style');
      style.id = 'mzAdsCritical';
      style.textContent = CRITICAL_CSS;
      (doc.head || doc.documentElement).appendChild(style);
    },

    _normalize(next) {
      var merged = Object.assign({}, DEFAULTS, asObject(next));
      var key = cleanKey(merged.key);
      var density = String(merged.density || DEFAULTS.density).toLowerCase().replace(/[^a-z]/g, '');
      return {
        enabled: !falsey(merged.enabled) && !!key,
        key: key,
        host: cleanHost(merged.host) || EMBED_HOST_FALLBACK,
        slotType: slotType(merged.slotType, DEFAULTS.slotType),
        count: num(merged.count, 1, 6, DEFAULTS.count),
        rotateMs: num(merged.rotateMs, 3000, 60000, DEFAULTS.rotateMs),
        requestTimeoutMs: num(merged.requestTimeoutMs, 3000, 20000, DEFAULTS.requestTimeoutMs),
        density: DENSITY[density] ? density : DEFAULTS.density,
        houseAds: !falsey(merged.houseAds),
        lazy: !falsey(merged.lazy),
        placement: withPlacementDefaults(merged.placement),
        renderer: String(merged.renderer || '').toLowerCase() === 'native' ? 'native' : 'official',
        officialTimeoutMs: num(merged.officialTimeoutMs, 200, 30000, DEFAULTS.officialTimeoutMs),
        debug: !!merged.debug || debugRequested()
      };
    },

    config() {
      return Object.assign({}, this._config, { key: maskKey(this._config.key) });
    },

    // What actually happened on the wire — admin and ?adsdebug=1 read this.
    apiStatus() {
      return {
        key: maskKey(this._config.key),
        host: this._config.host,
        renderer: this._config.renderer,
        blocked: !!this._authFailed,
        authFailed: this._authFailed ? Object.assign({}, this._authFailed) : null,
        last: this._lastApi ? Object.assign({}, this._lastApi) : null
      };
    },

    placement() {
      // app_config/adPlacement (zones, gridInterval, maxAdsPerViewport, …)
      return asObject(this._config.placement);
    },

    setConfig(next) {
      var before = this._config;
      this._config = this._normalize(Object.assign({}, this._config, asObject(next)));
      if (!this._config.enabled) {
        this.releaseAll();
        return this;
      }
      if (before.key !== this._config.key || before.host !== this._config.host) {
        this._authFailed = null;
        this._warned = {};
        this._probe = null;
        this._probeDone = false;
        this._forgetAuthFailure();
      }
      // A key/host/type change invalidates every cached serve answer.
      if (before.renderer !== this._config.renderer) {
        clearTimeout(this._guardTimer);
        clearTimeout(this._guardTimer2);
        this.releaseAll();
        this._cache.clear();
        if (this._config.renderer === 'native') this._removeOfficial();
      }
      if (before.key !== this._config.key || before.host !== this._config.host ||
          before.slotType !== this._config.slotType || before.count !== this._config.count ||
          before.density !== this._config.density) {
        this._cache.clear();
        this.releaseAll();
      }
      this.scan(doc);
      return this;
    },

    _watchConfig() {
      if (!this._db || typeof this._db.ref !== 'function') return;
      try {
        this._db.ref('app_config/mizanoraAds').on('value', (snap) => {
          var value = snap && typeof snap.val === 'function' ? snap.val() : null;
          if (value) this.setConfig(value);
        }, function () {});
        this._db.ref('app_config/adDensity').on('value', (snap) => {
          var value = snap && typeof snap.val === 'function' ? snap.val() : null;
          if (!value) return;
          this._config.density = DENSITY[String(value).toLowerCase()] ? String(value).toLowerCase() : this._config.density;
          this.refresh();
        }, function () {});
        this._db.ref('app_config/adPlacement').on('value', (snap) => {
          var value = snap && typeof snap.val === 'function' ? snap.val() : null;
          this._config.placement = asObject(value);
          this.refresh();
        }, function () {});
      } catch (_) {}
    },

    _bindDom() {
      if (typeof win.MutationObserver === 'function' && doc.documentElement) {
        this._observer = new win.MutationObserver((mutations) => {
          var relevant = mutations.some(function (mutation) {
            if (mutation.type === 'childList') return mutation.addedNodes && mutation.addedNodes.length > 0;
            return mutation.type === 'attributes';
          });
          if (!relevant) return;
          clearTimeout(this._scanTimer);
          this._scanTimer = setTimeout(() => this.scan(doc), 300);
        });
        this._observer.observe(doc.documentElement, {
          childList: true, subtree: true, attributes: true,
          attributeFilter: ['class', 'style', 'data-ad-disabled']
        });
      }
      win.addEventListener('mzroute', () => {
        clearTimeout(this._scanTimer);
        this._scanTimer = setTimeout(() => this.refresh(), 300);
      });
      win.addEventListener('resize', () => {
        clearTimeout(this._resizeTimer);
        this._resizeTimer = setTimeout(() => this._records.forEach((record) => this._fit(record)), 200);
      });
    },

    _debugEnabled() {
      return !!this._config.debug || debugRequested();
    },

    /* ----------------------------------------------------------------- slots */

    _enabled() {
      return !!this._config.enabled && !inAdminPage();
    },

    _zones() {
      return asObject(asObject(this._config.placement).zones);
    },

    _cap() {
      var density = String(this._config.density || 'high').toLowerCase().replace(/[^a-z]/g, '');
      var cap = DENSITY[density] || DENSITY.high;
      var placementMax = Number(asObject(this._config.placement).maxAdsPerViewport);
      if (Number.isFinite(placementMax) && placementMax > 0) cap = Math.min(cap, Math.max(1, Math.floor(placementMax)));
      return cap;
    },

    _viewOf(el) {
      // The site is an SPA: one .view is visible at a time. A per-page cap
      // would spend the whole budget on hidden views (and on the hero), so the
      // cap is counted inside the view a slot belongs to.
      var view = closestSafe(el, '.view');
      return (view && (view.id || view.getAttribute('data-view') || 'view')) || 'page';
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

    _boundary(el) {
      return closestSafe(el, '.ad-pair, .mx-ad-boundary, .ad-grid-card, .mx-studio-sponsored, .mx-ad-slot-wrap');
    },

    _typeFor(el) {
      var official = el.getAttribute('data-mz-ads');
      if (official && SLOT_TYPES.indexOf(String(official).toLowerCase()) >= 0) {
        return slotType(official, this._config.slotType);
      }
      var explicit = el.getAttribute('data-mz-type');
      if (explicit) return slotType(explicit, this._config.slotType);
      var boundary = this._boundary(el);
      var shared = boundary && boundary.getAttribute('data-mz-type');
      if (shared) return slotType(shared, this._config.slotType);
      // A 2/3 poster cell looks wrong with a wide strip, a product card fits.
      if (el.getAttribute('data-ad-grid-slot') === '1' || closestSafe(el, '.ad-grid-card')) return 'auto';
      return this._config.slotType;
    },

    _claimable(el) {
      if (!el || !el.isConnected) return false;
      if (this._records.has(el)) return false;
      if (el.getAttribute('data-mz-state') === 'house') return false;
      if (/^(INPUT|TEXTAREA|SELECT|BUTTON|FORM|OPTION)$/.test(el.tagName || '')) return false;
      var id = String(el.id || '').toLowerCase();
      if (RETIRED_IDS.has(id)) return false;
      if (el.classList.contains('ad-banner-slot-native')) return false;
      // Rails are content tracks; carousel math depends on a uniform list.
      // Content rails stay untouched, EXCEPT an explicit ad card that the grid
      // helper placed in the rail (it is a real product tile, not a banner).
      if (closestSafe(el, '.mx-feeds-rail, .mx-shorts-rail')) {
        if (!closestSafe(el, '.ad-grid-rail-card')) return false;
      } else if (closestSafe(el, '.h-scroll') && !closestSafe(el, '.ad-grid-rail-card')) {
        return false;
      }
      var zones = this._zones();
      var node = el;
      while (node && node.nodeType === 1) {
        if (node.getAttribute('data-mz-ads') === 'off') return false;
        if (node.getAttribute('data-ad-disabled') === '1') return false;
        var zone = node.getAttribute('data-mx-azone');
        if (zone && Object.prototype.hasOwnProperty.call(zones, zone) && falsey(zones[zone])) return false;
        node = node.parentElement;
      }
      // One ad per visual boundary.
      var boundary = this._boundary(el);
      if (boundary) {
        var taken = false;
        this._records.forEach(function (record) {
          if (taken || record.el === el) return;
          if (record.el.isConnected && closestSafe(record.el, '.ad-pair, .mx-ad-boundary, .ad-grid-card, .mx-studio-sponsored, .mx-ad-slot-wrap') === boundary) taken = true;
        });
        if (taken) return false;
      }
      return true;
    },

    scan(root) {
      if (!this._enabled()) return 0;
      if (this._config.renderer === 'official') return this._officialScan(root);
      var scope = root && root.querySelectorAll ? root : doc;
      var found = [];
      if (scope.nodeType === 1 && scope.matches && scope.matches(SLOT_SELECTOR)) found.push(scope);
      Array.prototype.forEach.call(scope.querySelectorAll(SLOT_SELECTOR), function (el) {
        if (found.indexOf(el) < 0) found.push(el);
      });
      var claimed = 0;
      for (var i = 0; i < found.length; i++) {
        var el = found[i];
        if (this._records.has(el)) continue;
        // Lazy: a slot outside the viewport is not fetched or measured until it
        // gets close, so a long page loads its ads as you scroll (fast first
        // paint, one shared serve answer for whatever is on screen).
        if (this._config.lazy && this._observe(el)) continue;
        if (this.claim(el)) claimed += 1;
      }
      if (this._debugEnabled()) this._renderDebug();
      return claimed;
    },

    _lazyObserver() {
      if (this._io) return this._io;
      if (typeof win.IntersectionObserver !== 'function') return null;
      this._io = new win.IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          var el = entry.target;
          this._io.unobserve(el);
          if (el.isConnected && !this._records.has(el)) this.claim(el);
        });
      }, { rootMargin: '400px 0px', threshold: 0 });
      return this._io;
    },

    _observe(el) {
      var io = this._lazyObserver();
      if (!io) return false;
      io.observe(el);
      return true;
    },

    /* ------------------------------------------------- official embed mode */

    _officialScript() {
      return doc.getElementById('mzads-embed');
    },

    _loadOfficial() {
      var existing = this._officialScript();
      if (existing) return existing;
      var script = doc.createElement('script');
      script.id = 'mzads-embed';
      script.async = true;
      script.src = this._config.host.replace(/\/+$/, '') + '/api/ads/embed.js?key=' + encodeURIComponent(this._config.key);
      script.setAttribute('data-mzads-embed', '1');
      // If the shop is unreachable / blocked, the guardian fills everything.
      script.onerror = () => this._guardian(true);
      (doc.head || doc.documentElement).appendChild(script);
      this._embedScript = script;
      return script;
    },

    _removeOfficial() {
      var script = this._officialScript();
      if (script && script.parentNode) script.parentNode.removeChild(script);
      try {
        if (win.MZADS_API && typeof win.MZADS_API.disable === 'function') win.MZADS_API.disable();
      } catch (_) {}
    },

    _officialScan(root) {
      this._loadOfficial();
      // The embed asks the same API, lazily per slot. Give it a fair head start,
      // then claim whatever it left empty (empty answer, blocked script, …).
      var timeout = this._config.officialTimeoutMs;
      clearTimeout(this._guardTimer);
      this._guardTimer = setTimeout(() => this._guardian(false), timeout);
      clearTimeout(this._guardTimer2);
      this._guardTimer2 = setTimeout(() => this._guardian(false), timeout * 2);
      return 0;
    },

    // A slot counts as "already handled" when MIZANORA's embed rendered into it.
    _officialOwned(el) {
      if (!el) return false;
      if (el.getAttribute('data-mza-skipped') === '1') return true;
      if (el.querySelector('.mza-creative, .mza-slot, .mza-badge, .mza-close')) return true;
      return false;
    },

    _guardian(immediate) {
      if (!this._enabled() || this._config.renderer !== 'official') return 0;
      var scope = doc;
      var found = Array.prototype.slice.call(scope.querySelectorAll(SLOT_SELECTOR));
      var claimed = 0;
      for (var i = 0; i < found.length; i++) {
        var el = found[i];
        if (this._records.has(el) || this._officialOwned(el)) continue;
        if (el.getAttribute('data-mz-state') === 'closed') continue;
        if (this.claim(el)) claimed += 1;
      }
      if (this._debugEnabled()) this._renderDebug();
      return claimed;
    },

    claim(el) {
      if (!this._enabled() || !this._claimable(el)) return false;
      // Density: only the first N slots of a view carry a network ad. Every
      // other view keeps its own budget, so switching views never finds the
      // cap already spent.
      var view = this._viewOf(el);
      var inView = 0;
      this._records.forEach(function (record) {
        if (record.view === view && record.el.isConnected) inView += 1;
      });
      if (inView >= this._cap()) return false;
      var record = {
        id: String(el.id || '') || 'mz-slot-' + (++this._sequence),
        el: el,
        type: this._typeFor(el),
        zone: this._zoneOf(el),
        view: view,
        state: 'loading',
        source: '',
        error: '',
        ads: [],
        index: 0,
        timer: null,
        busy: false,
        originalDisplay: el.style.getPropertyValue('display'),
        originalPriority: el.style.getPropertyPriority('display')
      };
      this._records.set(el, record);
      el.setAttribute('data-mz-slot', record.type);
      el.classList.add('mz-ad-slot');
      this._reserve(record);
      this._load(record);
      return true;
    },

    /* ------------------------------------------------------------ serve API */

    _serveUrl(type) {
      return this._config.host + '/api/ads/serve?key=' + encodeURIComponent(this._config.key) +
        '&slot=' + encodeURIComponent(type) + '&count=' + encodeURIComponent(this._config.count);
    },

    // One campaign = one place on the page. The same watch photo rendered in
    // two boundaries stacked on top of each other reads as a broken layout.
    _adId(ad) {
      if (!ad) return '';
      return String(ad.id || ad.campaign || ad.campaignId || ad.name || ad.headline || ad.image || ad.img || '').trim();
    },

    _usedByOther(record, ad) {
      var id = this._adId(ad);
      if (!id) return false;
      var owner = this._used && this._used.get(id);
      return !!owner && owner !== record.el;
    },

    _markUsed(record, ad) {
      var id = this._adId(ad);
      if (!id || !record || record.source !== 'network') return;
      if (!this._used) this._used = new Map();
      this._used.set(id, record.el);
    },

    _unmarkUsed(record) {
      if (!this._used) return;
      this._used.forEach(function (el, id) { if (el === record.el) this._used.delete(id); }, this);
    },

    _nextUnused(record) {
      var ads = record.ads || [];
      for (var step = 1; step <= ads.length; step += 1) {
        var index = (record.index + step) % ads.length;
        if (!this._usedByOther(record, ads[index])) return index;
      }
      return -1;
    },

    _authMemory() {
      try {
        var raw = win.localStorage && win.localStorage.getItem('mzAdsAuthFail');
        var hit = raw ? JSON.parse(raw) : null;
        if (!hit || !hit.at || !hit.key || hit.key !== this._config.key) return null;
        if (Date.now() - hit.at > 10 * 60 * 1000) return null;
        return hit;
      } catch (_) { return null; }
    },

    _rememberAuthFailure(status, error) {
      try {
        if (!win.localStorage) return;
        win.localStorage.setItem('mzAdsAuthFail', JSON.stringify({
          at: Date.now(), status: status, error: String(error || ''), key: this._config.key
        }));
      } catch (_) {}
    },

    _forgetAuthFailure() {
      try { if (win.localStorage) win.localStorage.removeItem('mzAdsAuthFail'); } catch (_) {}
    },

    _fetchAds(type) {
      // Key already rejected (this page-load, or in the last 10 minutes): never
      // fire the same doomed request again — the console stays clean and the
      // slots fall back to house creatives until a new key is pasted.
      if (!this._authFailed) {
        var memory = this._authMemory();
        if (memory) {
          this._authFailed = { status: memory.status, error: memory.error || 'API key rejected' };
          this._warn('API key rejected (HTTP ' + memory.status + '): ' +
            (memory.error || 'invalid key') + ' — paste a fresh key in Minexus Admin → Mizanora Ads.');
        }
      }
      if (this._authFailed) return Promise.resolve(this._authResult());

      // First call on the page doubles as the KEY PROBE: every slot waits for
      // it, so a rejected key costs exactly one request instead of one per
      // creative type (that is what filled the console with 401s).
      if (!this._probeDone) {
        if (!this._probe) {
          this._probe = this._fetchType('auto').then((result) => {
            this._probeDone = true;
            this._probeResult = result;
            return result;
          }, (error) => {
            this._probeDone = true;
            this._probeResult = this._authResult();
            throw error;
          });
        }
        return this._probe.then((result) => (result && result.ok) ? this._fetchType(type) : (this._authFailed ? this._authResult() : result));
      }
      return this._fetchType(type);
    },

    _authResult() {
      return {
        ok: false, status: this._authFailed ? this._authFailed.status : 0,
        error: this._authFailed ? this._authFailed.error : '',
        authFailed: true, ads: [], rotateMs: this._config.rotateMs, base: this._config.host
      };
    },

    _fetchType(type) {
      var cacheKey = type + ':' + this._config.count;
      var cached = this._cache.get(cacheKey);
      if (cached && Date.now() - cached.at < 30000) return Promise.resolve(cached.result);
      if (cached && cached.promise) return cached.promise;
      var url = this._serveUrl(type);
      var promise = this._request(url).then((result) => {
        this._cache.set(cacheKey, { at: Date.now(), result: result });
        if (result.ok) this._forgetAuthFailure();
        return result;
      });
      this._cache.set(cacheKey, { at: 0, promise: promise, result: null });
      return promise;
    },

    _request(url) {
      var config = this._config;
      var finish = (status, body, errorText) => {
        var ads = body && Array.isArray(body.ads) ? body.ads : [];
        var result = {
          ok: !!(body && body.ok) && ads.length > 0,
          status: status,
          error: (body && body.error) || errorText || (body && body.ok && !ads.length ? 'No active campaigns for this key.' : ''),
          ads: ads,
          rotateMs: (body && Number(body.rotateMs)) || config.rotateMs,
          base: (body && body.base) || config.host
        };
        this._lastApi = {
          url: url.replace(encodeURIComponent(config.key), maskKey(config.key)),
          status: status,
          ok: result.ok,
          error: result.error,
          ads: ads.length,
          at: Date.now()
        };
        // A rejected key (401/403) is not retried: the same request would fail
        // for every slot on every page and flood the console. One clear warning
        // instead, and the slots fall back to house creatives.
        if (status === 401 || status === 403) {
          this._authFailed = { status: status, error: result.error || 'HTTP ' + status };
          this._rememberAuthFailure(status, this._authFailed.error);
          this._warn('API key rejected (HTTP ' + status + '): ' + (result.error || 'invalid key') +
            ' — create a fresh key in Mizanora Admin → Ads API, then paste it in Minexus Admin → Mizanora Ads.');
        } else if (!result.ok) {
          this._warn(result.error);
        }
        return result;
      };
      if (typeof win.fetch !== 'function') {
        return Promise.resolve(finish(0, null, 'fetch is not available in this browser'));
      }
      var controller = typeof win.AbortController === 'function' ? new win.AbortController() : null;
      var timer = setTimeout(function () { if (controller) controller.abort(); }, config.requestTimeoutMs);
      return win.fetch(url, {
        method: 'GET',
        mode: 'cors',
        credentials: 'omit',
        cache: 'no-store',
        signal: controller ? controller.signal : undefined
      }).then(function (response) {
        clearTimeout(timer);
        return response.json().then(function (body) {
          return finish(response.status, body, '');
        }).catch(function () {
          return finish(response.status, null, 'HTTP ' + response.status + ' (unreadable answer)');
        });
      }).catch(function (error) {
        clearTimeout(timer);
        var reason = (error && error.name === 'AbortError') ? 'The ad server did not answer in time.' : ('Network/CORS error: ' + (error && error.message ? error.message : 'blocked'));
        return finish(0, null, reason);
      });
    },

    _warn(message) {
      if (!message) return;
      try {
        if (!this._warned) this._warned = {};
        if (this._warned[message]) return;
        this._warned[message] = true;
        console.warn('[MIZANORA ads] ' + message);
      } catch (_) {}
    },

    /* -------------------------------------------------------------- loading */

    _load(record) {
      var el = record.el;
      el.setAttribute('data-mz-state', 'loading');
      this._fetchAds(record.type).then((result) => {
        if (!el.isConnected) { this._records.delete(el); return; }
        var fresh = result.ok
          ? (result.ads || []).filter((ad) => !this._usedByOther(record, ad))
          : [];
        if (result.ok && !fresh.length) {
          // Every creative this key serves is already on the page: show the
          // sponsored card instead of pasting the same photo a second time.
          record.error = 'Already showing this creative elsewhere on the page.';
          el.setAttribute('data-mz-error', record.error);
          record.state = 'empty';
          el.setAttribute('data-mz-state', 'empty');
          this._hide(el);
        } else if (result.ok) {
          record.state = 'filled';
          record.source = 'network';
          record.error = '';
          record.ads = fresh;
          record.rotateMs = result.rotateMs;
          el.setAttribute('data-mz-state', 'filled');
          el.setAttribute('data-mz-source', 'mizanora');
          el.removeAttribute('data-mz-error');
          this._show(record, 0);
        } else {
          record.error = result.error || 'No ad from the network.';
          el.setAttribute('data-mz-error', record.error.slice(0, 120));
          if (this._config.houseAds) {
            record.state = 'filled';
            record.source = 'house';
            record.ads = HOUSE_ADS.slice();
            record.rotateMs = this._config.rotateMs;
            el.setAttribute('data-mz-state', 'filled');
            el.setAttribute('data-mz-source', 'house');
            this._show(record, (this._sequence + this._records.size) % HOUSE_ADS.length);
          } else {
            record.state = 'empty';
            el.setAttribute('data-mz-state', 'empty');
            this._hide(el);
          }
        }
        if (this._debugEnabled()) this._renderDebug();
      });
    },

    refresh(options) {
      var opts = options || {};
      if (opts.retry) this._used = new Map();
      if (!this._enabled()) return this;
      if (this._config.renderer === 'official') {
        this._cache.clear();
        try {
          if (win.MZADS_API && typeof win.MZADS_API.refresh === 'function') win.MZADS_API.refresh();
        } catch (_) {}
        this._officialScan(doc);
        if (opts.retry) this._guardian(true);
        return this;
      }
      this._cache.clear();
      if (opts.retry) this.releaseAll();
      this.scan(doc);
      this._records.forEach((record) => {
        if (opts.retry || record.state === 'empty' || record.state === 'error') this._load(record);
      });
      if (this._debugEnabled()) this._renderDebug();
      return this;
    },

    _handOver(record) {
      // Drop the record without touching the DOM: MIZANORA's own embed painted
      // this slot and its creative must survive.
      clearInterval(record.timer);
      clearTimeout(record.timer);
      record.timer = null;
      this._records.delete(record.el);
      try {
        record.el.classList.remove('mz-ad-slot', 'mz-ad-filled', 'mz-ad-house', 'mz-ad-enter',
          'mz-ad-banner', 'mz-ad-product', 'mz-ad-video', 'mz-ad-html', 'mz-ad-animation');
        record.el.removeAttribute('data-mz-state');
        record.el.removeAttribute('data-mz-slot');
        record.el.removeAttribute('data-mz-source');
        record.el.style.removeProperty('min-height');
      } catch (_) {}
    },

    release(record) {
      if (!record) return;
      clearInterval(record.timer);
      record.timer = null;
      var el = record.el;
      while (el.firstChild) el.removeChild(el.firstChild);
      el.classList.remove('mz-ad-slot', 'mz-ad-filled', 'mz-ad-house', 'mz-ad-banner', 'mz-ad-product',
        'mz-ad-video', 'mz-ad-html', 'mz-ad-animation', 'ad-banner-visible');
      el.removeAttribute('data-mz-state');
      el.removeAttribute('data-mz-slot');
      el.removeAttribute('data-mz-source');
      el.style.removeProperty('height');
      el.style.removeProperty('min-height');
      el.style.removeProperty('aspect-ratio');
      el.style.removeProperty('max-height');
      el.style.removeProperty('contain');
      el.style.removeProperty('overflow');
      el.style.removeProperty('display');
      this._unmarkUsed(record);
      this._records.delete(el);
    },

    releaseAll() {
      Array.from(this._records.values()).forEach((record) => this.release(record));
      return this;
    },

    /* ------------------------------------------------------------- rendering */

    _show(record, index) {
      var ad = record.ads[index];
      if (!ad) return;
      var el = record.el;
      record.index = index;
      var node = this._creative(ad, record);
      if (!node) {
        // An unrenderable creative is not an ad: fall through to a house card,
        // and never blank a slot that is already showing something.
        if (record.source === 'network' && this._config.houseAds) {
          record.source = 'house';
          record.ads = HOUSE_ADS.slice();
          el.setAttribute('data-mz-source', 'house');
          this._show(record, 0);
        } else if (!el.firstChild) {
          this._hide(el);
        }
        return;
      }
      // One single swap: the old creative stays on screen until the new one is
      // fully built, so a rotation can never flash an empty slot.
      var typeClass = 'mz-ad-' + (String(ad.type || 'banner').toLowerCase().replace(/[^a-z]/g, '') || 'banner');
      el.classList.remove('mz-ad-banner', 'mz-ad-product', 'mz-ad-video', 'mz-ad-html', 'mz-ad-animation');
      node.classList.add('mz-ad-enter');
      while (el.firstChild) el.removeChild(el.firstChild);
      el.appendChild(node);
      el.classList.add(typeClass);
      this._markUsed(record, ad);
      var badge = doc.createElement('span');
      badge.className = 'mz-ad-badge';
      badge.textContent = record.source === 'house' ? 'House ad' : 'Ad';
      el.appendChild(badge);
      var close = doc.createElement('button');
      close.type = 'button';
      close.className = 'mz-ad-close';
      close.setAttribute('aria-label', 'Close ad');
      close.textContent = '×';
      close.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        clearInterval(record.timer);
        record.timer = null;
        this._hide(el);
        record.state = 'closed';
        el.setAttribute('data-mz-state', 'closed');
        if (this._debugEnabled()) this._renderDebug();
      });
      el.appendChild(close);
      el.classList.add('mz-ad-filled');
      // Legacy cinema-grade.css paints a "Sponsored" placeholder on any
      // .ad-banner-slot without .ad-banner-visible, so a filled slot claims it.
      el.classList.add('ad-banner-visible');
      el.classList.toggle('mz-ad-house', record.source === 'house');
      el.setAttribute('data-mz-state', record.state === 'closed' ? 'closed' : 'filled');
      this._fit(record);
      this._lockHeight(record);
      this._impression(record, ad);
      this._startRotation(record);
    },

    _hide(el) {
      el.classList.remove('mz-ad-filled');
      el.style.setProperty('display', 'none', 'important');
    },

    _startRotation(record) {
      clearInterval(record.timer);
      clearTimeout(record.timer);
      record.timer = null;
      if (!record.ads || record.ads.length < 2) return;
      var gap = Math.max(3000, Number(record.rotateMs) || this._config.rotateMs);
      var tick = () => {
        if (record.busy) return;
        // The official embed took this slot over — stop rotating our creative.
        if (this._officialOwned(record.el)) { this._handOver(record); return; }
        if (doc.hidden) return;
        // Never swap a creative the visitor cannot see: offscreen slots used to
        // rebuild themselves in bursts, which read as the page twitching.
        if (!record.el.isConnected || record.el.getClientRects().length === 0) return;
        var next = this._nextUnused(record);
        if (next < 0) return;
        this._show(record, next);
      };
      // Stagger the first swap per slot, so a page with several ads does not
      // flash them all in the same frame.
      var stagger = Math.floor(Math.random() * gap);
      record.timer = setTimeout(() => {
        tick();
        record.timer = setInterval(tick, gap);
      }, stagger);
    },

    _fit(record) {
      // The slot is content-sized: no reserved Adsterra box, no clipping. The
      // inline important values beat every legacy stylesheet in the repo.
      var el = record.el;
      if (!el.classList.contains('mz-ad-filled')) return;
      el.style.setProperty('display', 'block', 'important');
      el.style.setProperty('visibility', 'visible', 'important');
      el.style.setProperty('height', 'auto', 'important');
      // min-height belongs to _reserve()/_lockHeight(): zeroing it here would
      // drop the reserved space and bring the jump back on every rotation.
      el.style.setProperty('max-height', 'none', 'important');
      el.style.setProperty('aspect-ratio', 'auto', 'important');
      el.style.setProperty('overflow', 'hidden', 'important');
      // Inside a poster cell the ad fills the 2/3 frame instead of being capped
      // (a cap here would leave a half-empty card and break the grid rhythm).
      var inGrid = closestSafe(el, '.ad-grid-card');
      var capType = record.type === 'auto' ? 'banner' : record.type;
      var cap = inGrid ? 0 : MAX_HEIGHT[capType];
      if (cap) el.style.setProperty('max-height', cap + 'px', 'important');
      if (inGrid) {
        el.style.removeProperty('max-height');
        el.style.setProperty('height', '100%', 'important');
      }
      el.style.setProperty('contain', 'layout paint', 'important');
      var width = Number(el.clientWidth) || 0;
      el.setAttribute('data-mz-width', width ? String(Math.round(width)) : 'auto');
    },

    _lockHeight(record) {
      // Rotation swaps creatives of slightly different text length. Locking the
      // tallest height already measured means the slot can grow once but never
      // shrink, so the page below it does not jump every rotateMs.
      var el = record.el;
      var measured = Math.round(Number(el.getBoundingClientRect().height) || 0);
      if (measured > 0) record.lockedHeight = Math.max(Number(record.lockedHeight) || 0, measured);
      if (record.lockedHeight > 0) el.style.setProperty('min-height', record.lockedHeight + 'px', 'important');
    },

    _abs(href) {
      var raw = String(href || '').trim();
      if (!raw) return '';
      if (/^https?:\/\//i.test(raw)) return raw;
      if (/^(mailto:|tel:)/i.test(raw)) return raw;
      var base = this._config.host.replace(/\/+$/, '');
      return base + (raw.charAt(0) === '/' ? '' : '/') + raw;
    },

    _openAd(ad) {
      var href = this._abs(ad.href || (ad.product && (ad.product.href || (ad.product.slug ? '/product/' + ad.product.slug : ''))) || '');
      if (!href) return;
      if (!ad.house) this._track('click', ad);
      try {
        var opened = win.open(href, '_blank', 'noopener');
        if (opened) opened.opener = null;
        else win.location.href = href;
      } catch (_) { win.location.href = href; }
    },

    _bindClick(node, ad) {
      node.setAttribute('data-mz-ad-id', String(ad.id || ''));
      node.style.cursor = 'pointer';
      node.addEventListener('click', (event) => {
        if (event.target.closest && event.target.closest('.mz-ad-close, .mz-v-play, .mz-v-mute, .mz-v-cta')) return;
        if (event.target.closest && event.target.closest('a,button,video,iframe')) return;
        event.preventDefault();
        this._openAd(ad);
      });
    },

    _img(parent, url, placeholder) {
      var clean = String(url || '').trim();
      parent.style.position = parent.style.position || 'relative';
      if (!clean) {
        if (placeholder) this._picPlaceholder(parent, placeholder);
        return null;
      }
      var img = doc.createElement('img');
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      img.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block';
      img.onerror = function () {
        if (img.dataset.retried) {
          // Direct + relayed load both failed: hide the broken image and show a
          // quiet branded tile instead of an empty/broken frame.
          img.style.display = 'none';
          if (placeholder) engine._picPlaceholder(parent, placeholder);
          return;
        }
        img.dataset.retried = '1';
        // Mizanora's own image relay fixes hotlink-protected / expired photos.
        img.src = engine._abs('/api/img?u=' + encodeURIComponent(engine._abs(clean)));
      };
      img.src = this._abs(clean);
      parent.appendChild(img);
      return img;
    },

    _picPlaceholder(parent, label) {
      var text = String(label || 'Mizanora').trim();
      parent.classList.add('mz-pic-empty');
      parent.setAttribute('data-initial', text.charAt(0).toUpperCase() || 'M');
    },

    _creative(ad, record) {
      var type = String(ad.type || 'banner').toLowerCase();
      if (type === 'product' && ad.product) return this._productCard(ad);
      if (type === 'video') return this._videoAd(ad, record) || this._bannerCard(ad);
      if (type === 'html' && ad.html) return this._htmlAd(ad);
      return this._bannerCard(ad);
    },

    _bannerCard(ad) {
      var anim = ANIMS.indexOf(String(ad.anim || '').toLowerCase()) >= 0 ? ' mz-anim-' + String(ad.anim).toLowerCase() : '';
      var link = doc.createElement('a');
      link.className = 'mz-card mz-banner' + anim + (ad.type === 'animation' ? ' mz-anim-' + (ANIMS.indexOf(String(ad.anim).toLowerCase()) >= 0 ? String(ad.anim).toLowerCase() : 'float') : '');
      link.href = this._abs(ad.href || '') || '#';
      link.target = '_blank';
      link.rel = 'noopener sponsored nofollow';
      link.style.background = ad.bg || 'linear-gradient(135deg,#0B6B45,#0E8556)';
      if (ad.img) {
        var pic = doc.createElement('div');
        pic.className = 'mz-banner-pic';
        this._img(pic, ad.img, ad.headline || ad.name);
        link.appendChild(pic);
        var shade = doc.createElement('div');
        shade.className = 'mz-banner-shade';
        link.appendChild(shade);
      }
      var body = doc.createElement('div');
      body.className = 'mz-banner-body';
      body.innerHTML = '<div class="mz-banner-title">' + esc(ad.headline || ad.name || 'Sponsored') + '</div>' +
        (ad.sub ? '<div class="mz-banner-sub">' + esc(ad.sub) + '</div>' : '') +
        (ad.product && ad.product.price ? '<div class="mz-banner-price">Rs ' + esc(ad.product.price) + '</div>' : '') +
        (ad.cta ? '<span class="mz-banner-cta">' + esc(ad.cta) + '</span>' : '');
      link.appendChild(body);
      this._bindClick(link, ad);
      return link;
    },

    _productCard(ad) {
      var product = asObject(ad.product);
      var card = doc.createElement('div');
      card.className = 'mz-card mz-product';
      card.setAttribute('role', 'link');
      card.setAttribute('tabindex', '0');
      // The picture box always exists: a product ad keeps its shape even when
      // the photo is missing or blocked, and shows a branded tile instead.
      var imageWrap = doc.createElement('div');
      imageWrap.className = 'mz-product-pic';
      this._img(imageWrap, product.img || ad.img, product.name || ad.headline || ad.name);
      card.appendChild(imageWrap);
      var body = doc.createElement('div');
      body.className = 'mz-product-body';
      body.innerHTML = '<div class="mz-product-name">' + esc(product.name || ad.headline || ad.name || 'Sponsored') + '</div>' +
        '<div class="mz-product-row">' +
        (product.price ? '<span class="mz-product-price">Rs ' + esc(product.price) + '</span>' : '') +
        (product.comparePrice && Number(product.comparePrice) > Number(product.price) ? '<span class="mz-product-old">Rs ' + esc(product.comparePrice) + '</span>' : '') +
        '</div>' +
        '<span class="mz-product-cta">' + esc(ad.cta || 'Buy now') + '</span>';
      card.appendChild(body);
      this._bindClick(card, ad);
      return card;
    },

    _htmlAd(ad) {
      var wrap = doc.createElement('div');
      wrap.className = 'mz-card mz-html';
      wrap.innerHTML = String(ad.html || '');
      this._bindClick(wrap, ad);
      return wrap;
    },

    _videoAd(ad, record) {
      var video = asObject(ad.video);
      var kind = String(video.kind || '').toLowerCase();
      var src = video.src || video.url || '';
      if (!kind) {
        if (/\.m3u8(\?|#|$)/i.test(src)) kind = 'hls';
        else if (/^(https?:)?\/\//i.test(src)) kind = 'file';
      }
      if (!kind || !src) return null;
      var wrap = doc.createElement('div');
      wrap.className = 'mz-video' + (video.vertical ? ' mz-video-vertical' : '');
      if (kind === 'iframe') {
        var frame = doc.createElement('iframe');
        frame.src = src;
        frame.loading = 'lazy';
        frame.title = (ad.headline || ad.name || 'Advertisement') + ' video';
        frame.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture; fullscreen');
        frame.setAttribute('allowfullscreen', '');
        frame.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
        frame.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0';
        wrap.appendChild(frame);
        var holdMs = Math.max(20000, Number(video.holdMs) || 0);
        record.busy = true;
        setTimeout(() => { record.busy = false; }, holdMs);
        wrap.appendChild(this._videoBar(ad));
        return wrap;
      }
      var player = doc.createElement('video');
      player.muted = video.muted !== false;
      player.loop = video.loop !== false;
      player.playsInline = true;
      player.setAttribute('playsinline', '');
      player.setAttribute('webkit-playsinline', '');
      player.preload = 'metadata';
      player.poster = this._abs(video.poster || video.thumb || ad.img || '');
      player.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;background:#000';
      wrap.appendChild(player);
      var play = doc.createElement('button');
      play.type = 'button';
      play.className = 'mz-v-play';
      play.setAttribute('aria-label', 'Play ad video');
      play.innerHTML = '<i class="fas fa-play"></i>';
      wrap.appendChild(play);
      var start = () => {
        play.style.display = 'none';
        var promise = null;
        try { promise = player.play(); } catch (_) {}
        if (promise && promise.catch) promise.catch(() => { play.style.display = 'grid'; });
      };
      var stop = () => { play.style.display = 'grid'; };
      play.addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); start(); });
      player.addEventListener('play', () => { play.style.display = 'none'; record.busy = true; });
      player.addEventListener('pause', () => { stop(); record.busy = false; });
      player.addEventListener('ended', () => { stop(); record.busy = false; });
      player.addEventListener('error', () => { stop(); record.busy = false; });
      if (kind === 'hls') {
        if (player.canPlayType('application/vnd.apple.mpegurl')) {
          player.src = src;
        } else {
          record.busy = true;
          this._loadHls().then((Hls) => {
            record.busy = false;
            if (!Hls || !Hls.isSupported()) {
              play.addEventListener('click', () => { win.open(this._abs(ad.href || src), '_blank', 'noopener'); }, { once: true });
              return;
            }
            var instance = new Hls({ enableWorker: true, maxBufferLength: 20 });
            instance.loadSource(src);
            instance.attachMedia(player);
            instance.on(Hls.Events.ERROR, function (_event, data) {
              if (data && data.fatal) { try { instance.destroy(); } catch (_) {} }
            });
          });
        }
      } else {
        player.src = src;
      }
      var mute = doc.createElement('button');
      mute.type = 'button';
      mute.className = 'mz-v-mute';
      mute.setAttribute('aria-label', player.muted ? 'Turn sound on' : 'Mute');
      mute.textContent = player.muted ? '🔇' : '🔊';
      mute.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        player.muted = !player.muted;
        mute.textContent = player.muted ? '🔇' : '🔊';
        if (!player.muted) start();
      });
      wrap.appendChild(mute);
      wrap.appendChild(this._videoBar(ad));
      // Muted autoplay once the player is really in the page.
      setTimeout(() => {
        if (!wrap.isConnected) return;
        try {
          var promise = player.play();
          if (promise && promise.catch) promise.catch(() => {});
        } catch (_) {}
      }, 60);
      return wrap;
    },

    _videoBar(ad) {
      var bar = doc.createElement('div');
      bar.className = 'mz-v-bar';
      bar.innerHTML = '<span class="mz-v-label">' + esc(ad.headline || ad.name || 'Sponsored') + '</span>';
      if (ad.href) {
        var cta = doc.createElement('button');
        cta.type = 'button';
        cta.className = 'mz-v-cta';
        cta.textContent = ad.cta || 'Visit';
        cta.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          this._openAd(ad);
        });
        bar.appendChild(cta);
      }
      return bar;
    },

    _loadHls() {
      if (win.Hls) return Promise.resolve(win.Hls);
      if (this._hls) return this._hls;
      this._hls = new Promise((resolve) => {
        var sources = [this._config.host + '/api/ads/hls.js', 'https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js'];
        var index = 0;
        var next = () => {
          if (index >= sources.length) return resolve(null);
          var script = doc.createElement('script');
          script.src = sources[index++];
          script.async = true;
          script.onload = () => resolve(win.Hls || null);
          script.onerror = next;
          (doc.head || doc.documentElement).appendChild(script);
        };
        next();
      });
      return this._hls;
    },

    /* ------------------------------------------------------------- tracking */

    _track(kind, ad) {
      if (!ad || !ad.id || ad.house) return;
      var token = kind === 'click' ? (ad.ctoken || ad.token) : (ad.token || ad.ctoken);
      if (!token) return;
      var body = JSON.stringify({ key: this._config.key, campaign: ad.id, token: token, href: ad.href || '' });
      try {
        win.fetch(this._config.host + '/api/ads/' + kind, {
          method: 'POST',
          mode: 'cors',
          credentials: 'omit',
          keepalive: true,
          headers: { 'Content-Type': 'application/json' },
          body: body
        }).catch(function () {});
      } catch (_) {}
    },

    _impression(record, ad) {
      if (!ad || !ad.id || record.source !== 'network') return;
      var key = 'i:' + ad.id;
      var now = Date.now();
      if (this._impressions[key] && now - this._impressions[key] < 60000) return;
      this._impressions[key] = now;
      this._track('impression', ad);
    },

    /* --------------------------------------------------------------- reports */

    report() {
      return Array.from(this._records.values()).map(function (record) {
        return {
          id: record.id,
          type: record.type,
          zone: record.zone,
          view: record.view,
          state: record.state,
          source: record.source,
          ads: record.ads ? record.ads.length : 0,
          error: record.error || '',
          rendered: !!record.el.querySelector('.mz-card, .mz-video'),
          visible: record.el.getClientRects().length > 0
        };
      });
    },

    api() {
      return Object.assign({}, this._lastApi, {
        key: maskKey(this._config.key),
        host: this._config.host
      });
    },

    providerReport() {
      var rows = this.report();
      return {
        primary: this._enabled() ? 'mizanora' : 'none',
        renderer: this._config.renderer,
        version: VERSION,
        slots: rows.length,
        filled: rows.filter(function (row) { return row.state === 'filled'; }).length,
        fromNetwork: rows.filter(function (row) { return row.source === 'network'; }).length,
        fromHouse: rows.filter(function (row) { return row.source === 'house'; }).length,
        key: maskKey(this._config.key),
        lastError: this._lastApi.error || '',
        lastStatus: this._lastApi.status
      };
    },

    /* ----------------------------------------------------------- debug panel */

    _renderDebug() {
      if (!this._debugEnabled()) return null;
      var panel = doc.getElementById('mxMizanoraDebug');
      if (!panel) {
        panel = doc.createElement('div');
        panel.id = 'mxMizanoraDebug';
        panel.style.cssText = 'position:fixed;right:8px;bottom:calc(var(--bottom-h,64px) + 8px);z-index:99999;max-width:min(440px,94vw);max-height:50vh;overflow:auto;background:rgba(9,11,18,.97);color:#cfd4e6;border:1px solid rgba(255,255,255,.16);border-radius:12px;padding:10px 12px;font:11px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace;box-shadow:0 16px 44px rgba(0,0,0,.6)';
        (doc.body || doc.documentElement).appendChild(panel);
      }
      var rows = this.report();
      var provider = this.providerReport();
      var api = this.api();
      var colour = function (row) {
        if (row.state === 'filled') return row.source === 'network' ? '#4ade80' : '#fbbf24';
        if (row.state === 'loading') return '#94a3b8';
        return '#f87171';
      };
      panel.innerHTML = '<b style="color:#fff">MIZANORA ADS · ' + rows.length + ' slots · ' + provider.filled + ' filled</b>' +
        '<div style="color:#8b93ab;margin-top:4px">key ' + esc(provider.key) + ' · ' + esc(api.host) + '</div>' +
        '<div style="color:' + (api.ok ? '#4ade80' : '#f87171') + ';margin-top:4px">last serve: HTTP ' + esc(String(api.status || '—')) +
        ' · ' + (api.ok ? api.ads + ' ad(s)' : 'error: ' + esc(api.error || 'none yet')) + '</div>' +
        (rows.length ? '<div style="margin-top:6px">' + rows.map(function (row) {
          return '<div style="border-top:1px solid rgba(255,255,255,.08);padding:3px 0;color:' + colour(row) + '">' +
            esc(row.state) + ' · ' + esc(row.source || '—') + ' · ' + esc(row.zone || 'page') +
            (row.error ? '<span style="color:#f87171"> · ' + esc(row.error) + '</span>' : '') + '</div>';
        }).join('') + '</div>' : '<div style="color:#f87171;margin-top:6px">No slots found on this view.</div>');
      return panel;
    }
  };

  win.MizanoraAds = engine;

  function boot() {
    var db = null;
    try {
      if (win.firebase && win.firebase.apps && win.firebase.apps.length && typeof win.firebase.database === 'function') {
        db = win.firebase.database();
      }
    } catch (_) { db = null; }
    engine.init(db);
    if (!db) {
      setTimeout(function () {
        try {
          if (win.firebase && win.firebase.apps && win.firebase.apps.length) {
            engine._db = win.firebase.database();
            engine._watchConfig();
            engine.refresh();
          }
        } catch (_) {}
      }, 800);
    }
    if (debugRequested()) {
      clearInterval(engine._debugTimer);
      engine._debugTimer = setInterval(function () { engine._renderDebug(); }, 3000);
    }
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})(window, document);
