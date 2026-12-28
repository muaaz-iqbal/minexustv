/* ==================== MINEXUS TV — SHARED ADS ENGINE (v8) ====================
   One reliable, memory-safe ad-loading script shared by index.html and
   standalone policy pages.

   v8 PERFORMANCE & MEMORY FIXES:
   - Fixes the exponential retry fork bomb in _confirmOrRetry() where
     renderBanner()/renderDirectScript() called _confirmOrRetry() which called
     renderBanner() again (spawning 2^N concurrent iframe rebuild loops until
     the browser tab ran out of memory and froze).
   - Uses IntersectionObserver to lazy-load inline .ad-banner-slot containers
     ONLY when they are visible and approaching the viewport (zero off-screen /
     hidden-tab ad iframe storms).
   - Caps simultaneous active inline ad iframes so long browsing sessions stay
     lightweight on mobile and desktop RAM.
   - Cancels pending retry timers whenever a slot is hidden, toggled off, or
     detached from the DOM, and skips retries when an ad-blocker is detected.
   - Rate-limits Firebase adAnalytics/loads and adAnalytics/errors writes so a
     single session can never flood RTDB. */

(function () {
  'use strict';

  // Policy-safe high-viewability set: at most 6 inline ad slots hydrate at
  // once (mirrors the visible cap in cinema-upgrade.js) — revenue from
  // viewable slots, never a slot-count arms race.
  const MAX_ACTIVE_INLINE_ADS = 6;
  // Adsterra runs every unit in its own iframe with its own atOptions, so a
  // page can legitimately show several units of the SAME key. Past this many
  // simultaneous embeds of one key the extra slots collapse — more than this
  // only cannibalises the same impression and looks like spam.
  const MAX_SAME_KEY_SLOTS = 2;
  const sameKeyCap = () => {
    const override = Number(typeof window !== 'undefined' ? window.__MX_AD_SAME_KEY_CAP__ : 0);
    return Number.isFinite(override) && override > 0 ? Math.min(override, MAX_ACTIVE_INLINE_ADS) : MAX_SAME_KEY_SLOTS;
  };
  // Per-slot fill timeout: a slot that shows no real ad content within 4s
  // is handed to AdSlotManager.failSlot() (single house promo / clean
  // collapse) instead of keeping a broken/empty iframe alive.
  const SLOT_TIMEOUT_MS = 4000;
  // Current Adsterra GET CODE for this publisher uses /22/<key> on its
  // delivery host. Keep the complete current URL shape; do not use the legacy
  // highperformanceformat.com/.../invoke.js endpoint for this site.
  const ADSTERRA_BANNER_SCRIPT_BASE = 'https://bancadeltempoidea.org/22/';
  const MAX_PROOF_LOGS_PER_SESSION = 15;
  const MAX_ERROR_LOGS_PER_SESSION = 15;
  const BANNER_FORMATS = {
    '320x50': { key: 'key320x50', width: 320, height: 50 },
    '468x60': { key: 'key468x60', width: 468, height: 60 },
    '160x300': { key: 'key160x300', width: 160, height: 300 },
    '300x250': { key: 'key300x250', width: 300, height: 250 },
    '728x90': { key: 'key728x90', width: 728, height: 90 },
    '970x250': { key: 'key970x250', width: 970, height: 250 },
    '300x600': { key: 'key300x600', width: 300, height: 600 },
    '336x280': { key: 'key336x280', width: 336, height: 280 }
  };
  // Class-based placements may fall back to a configured creative that fits
  // the actual rail/grid. Fixed-ID slots stay on their named size unless the
  // markup explicitly supplies data-ad-formats.
  const CLASS_FORMAT_FALLBACKS = {
    '320x50': ['320x50', '468x60', '300x250', '336x280', '160x300'],
    '160x300': ['160x300', '300x250', '336x280', '320x50'],
    '300x250': ['300x250', '336x280', '320x50', '468x60'],
    '468x60': ['468x60', '320x50', '300x250', '336x280'],
    '728x90': ['728x90', '468x60', '320x50', '300x250'],
    '970x250': ['970x250', '728x90', '468x60', '320x50', '300x250'],
    '300x600': ['300x600', '300x250', '336x280', '320x50'],
    '336x280': ['336x280', '300x250', '320x50', '468x60']
  };
  const CUSTOM_SLOT_IDS = [
    'adSlotHomeTop', 'adSlotHomeMid', 'adSlotPlayer', 'adSlotPolicyPage',
    'adSlotStudioHeader', 'adSlotHomeFeedInline', 'adSlotPlayerModal'
  ];
  const CUSTOM_SLOT_KEYS = new Set(CUSTOM_SLOT_IDS.map(id => id.toLowerCase()));
  // Keep discovery limited to actual ad containers. In particular, Admin has
  // textareas and forms named adSlotHomeTop/adSlotPlayer/etc.; those controls
  // are configuration fields, never mount points for an advertisement.
  const FIXED_AD_SLOT_SELECTOR = CUSTOM_SLOT_IDS.map(id => `#${id}`).join(', ') +
    ', [id^="adsterraSlot"]';
  const BANNER_CLASS_SELECTOR = '.ad-banner-slot, ' + Object.keys(BANNER_FORMATS)
    .map(size => `.ad-banner-slot-${size}`).join(', ');
  const NATIVE_CLASS_SELECTOR = '.ad-banner-slot-native';

  const AdsEngine = {
    _db: null,
    _adBlockDetected: false,
    _loadedMonetagZones: new Set(),
    _nativeClaims: new Map(),
    _customScriptClaims: new Map(),
    _customScriptSyncInProgress: false,
    _nativeOwnerSyncInProgress: false,
    _socialBarLoaded: false,
    _toggles: {},
    _lastBannerKey: null,
    _last468x60Key: null,
    _lastCustomSlots: null,
    _lastNativeScriptSrc: null,
    _last160x300Key: null,
    _last300x250Key: null,
    _last728x90Key: null,
    _last970x250Key: null,
    _last300x600Key: null,
    _last336x280Key: null,
    _lastSocialBarScriptSrc: null,
    _lastMonetagConfig: null,
    _monetagConfigLoaded: false,
    _monetagSignatures: {},
    _dynamicCustomSlotIds: new Set(),
    _dynamicCustomSlotElements: new Map(),
    _adsterraConfig: {},
    _adsterraConfigLoaded: false,
    _io: null,
    _activeInlineSlots: new Set(),
    _proofLogsSent: 0,
    _errorLogsSent: 0,
    _adUnitSeq: 0,
    _adsterraDuplicateKeys: new Set(),
    _adsterraKeyOwners: new Map(),
    _adsterraKeyClaims: new Map(),
    _adContentObservers: new WeakMap(),
    _adMessageBound: false,

    init(databaseInstance) {
      if (this._initialized) return;
      this._initialized = true;
      this._db = databaseInstance;
      this._setupVisibilityObserver();
      this._detectAdBlocker();
      this._bindAdMessages();
      this._watchToggles();
      this._watchMonetag();
      this._watchAdsterra();
      this._watchCustomSlots();
      this._observeNewBannerSlots();
      // Fullscreen exit → refill by-id slots that AdSlotManager unmounted
      // while fullscreen playback was running (class slots are remounted
      // by the manager's own observer lane).
      const _onFsExit = () => this._resumeAfterFullscreen();
      document.addEventListener('fullscreenchange', _onFsExit);
      document.addEventListener('webkitfullscreenchange', _onFsExit);
      // Grid slots carry a small allowed-format list. Re-evaluate only after
      // resize settles; fixed slots and one-time script tags are not rebuilt
      // on every pixel of a drag-resize event.
      let resizeTimer = null;
      window.addEventListener('resize', () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => this._reapplyAll(), 180);
      });
    },

    /* ---- AdSlotManager single-registry delegation -------------------------
       When ad-slot-manager.js is present it owns registration, the ONE
       IntersectionObserver and all mount caps; this engine only renders
       into slots the manager approved (canMount) and reports outcomes
       (markMounted / failSlot). Without the manager (policy pages) the
       engine's own observer works exactly as before. */
    _manager() {
      try { return (typeof window !== 'undefined' && window.AdSlotManager) || null; } catch (_) { return null; }
    },
    _managerAllows(el) {
      if (!el || el.dataset.adDisabled === '1' || el.dataset.adDuplicate === '1' || !this._slotEnabled(el)) return false;
      const m = this._manager();
      if (!m || typeof m.canMount !== 'function') return true;
      try { return m.canMount(el); } catch (_) { return true; }
    },
    _managerMark(el) {
      const m = this._manager();
      if (m && typeof m.markMounted === 'function') { try { m.markMounted(el); } catch (_) {} }
    },
    _managerRelease(el) {
      const m = this._manager();
      if (m && typeof m.release === 'function') { try { m.release(el); } catch (_) {} }
    },
    _managerFail(el, reason) {
      // Adsterra-only mode: a failed unit collapses. No house/sponsor creative
      // is allowed to borrow the Adsterra box, so no empty ADVERTISEMENT shell
      // and no mismatched ad survive a timeout.
      if (!this._housePromoAllowed()) {
        this._collapseFailedSlot(el, reason);
        return false;
      }
      const m = this._manager();
      if (m && typeof m.failSlot === 'function') { try { return m.failSlot(el, reason); } catch (_) { return false; } }
      return false;
    },

    _bannerFailureSignature(key, width, height) {
      return `${String(key || '').trim()}|${Number(width) || 0}x${Number(height) || 0}`;
    },

    _adsterraRetrySignature(cfg) {
      return JSON.stringify([
        this._bannerConfigSignature(cfg),
        String((cfg && cfg.nativeScriptSrc) || '').trim(),
        String((cfg && cfg.socialBarScriptSrc) || '').trim()
      ]);
    },

    _rememberSlotFailure(el, reason) {
      if (!el) return;
      if (!el._mxAdSlotFailure) {
        const attempt = el._mxAdSlotAttempt || {};
        const format = attempt.format || this._slotFormat(el);
        let signature = '';
        let html = '';
        if (format === 'adsterraBanners') {
          const key = attempt.key || el.dataset.bannerKey || el.dataset.adHouseKey || '';
          const size = attempt.size || el.dataset.bannerSize || el.dataset.adHouseSize ||
            el.dataset.adSelectedSize || el.dataset.adRequestedSize || '';
          const dimensions = String(size).split('x');
          signature = this._bannerFailureSignature(key, dimensions[0], dimensions[1]);
        } else if (format === 'adsterraNative') {
          signature = String(attempt.src || el.dataset.nativeLoaded || el.dataset.adsterraLoaded || '');
        } else {
          html = String(attempt.html || el.dataset.customSlotHtml || el.dataset.adHouseCustom || '');
          signature = html;
        }
        el._mxAdSlotFailure = {
          format, signature, html,
          config: this._adsterraRetrySignature(this._adsterraConfig),
          toggles: this._snapshotSignature(this._toggles),
          reason: reason || 'timeout'
        };
      }
      el.classList.add('ad-fill-failed');
    },

    _clearSlotFailure(el) {
      if (!el) return;
      delete el._mxAdSlotFailure;
      delete el._mxAdSlotAttempt;
      el.classList.remove('ad-fill-failed');
    },

    _slotFailureIsCurrent(el) {
      const failure = el && el._mxAdSlotFailure;
      if (!failure) return false;
      const currentFormat = this._slotFormat(el);
      let sourceChanged = failure.format === 'customSlots' &&
        failure.html !== String(this._customHtmlForSlot(el) || '');
      if (currentFormat === 'adsterraNative') {
        // A native slot can fall back to a banner when its claim is busy.
        // Suppress only the source that is actually selected now; a later
        // claim release may legitimately switch native -> banner or reverse.
        const nativeSrc = this._forceHttps(this._extractScriptSrc(this._lastNativeScriptSrc || ''));
        const bannerFallback = this._isOn('adsterraBanners') ? String(this._lastBannerKey || '').trim() : '';
        if (failure.format === 'adsterraNative') {
          sourceChanged = sourceChanged || !nativeSrc || nativeSrc !== failure.signature;
        } else if (failure.format === 'adsterraBanners') {
          sourceChanged = sourceChanged || !!nativeSrc || !bannerFallback;
        } else {
          sourceChanged = true;
        }
      } else if (failure.format !== currentFormat) {
        sourceChanged = true;
      }
      if (failure.config !== this._adsterraRetrySignature(this._adsterraConfig) ||
          failure.toggles !== this._snapshotSignature(this._toggles) || sourceChanged) {
        this._clearSlotFailure(el);
        return false;
      }
      return true;
    },

    _slotFailureMatches(el, format, signature) {
      if (!this._slotFailureIsCurrent(el)) return false;
      const failure = el._mxAdSlotFailure;
      if (failure.format !== format || failure.signature !== signature) {
        this._clearSlotFailure(el);
        return false;
      }
      return true;
    },

    _bannerFailureMatches(el, key, width, height) {
      return this._slotFailureMatches(el, 'adsterraBanners',
        this._bannerFailureSignature(key, width, height));
    },

    _refreshManagerAfterFailure(el) {
      // Every failed source now has a same-source suppression marker. It is
      // safe to hand its released capacity to the next queued slot.
      if (!el || !el._mxAdSlotFailure) return;
      const m = this._manager();
      if (!m) return;
      try {
        if (typeof m.refreshSoon === 'function') m.refreshSoon();
        else if (typeof m.refresh === 'function') m.refresh();
      } catch (_) {}
    },

    _inFullscreenOutside(el) {
      try {
        const fs = document.fullscreenElement || document.webkitFullscreenElement;
        return !!(fs && el && !fs.contains(el));
      } catch (_) { return false; }
    },

    _slotHiddenByAncestor(el) {
      if (!el) return true;
      // Fixed slots intentionally start with inline display:none. That is the
      // enable signal, not a hidden parent; only ancestors (and the hidden
      // attribute) suppress mounting.
      if (el.hidden) return true;
      let node = el.parentElement;
      while (node && node.nodeType === 1) {
        if (node.hidden || (node.style && node.style.display === 'none')) return true;
        try {
          const style = window.getComputedStyle(node);
          if (style.display === 'none' || style.visibility === 'hidden') return true;
        } catch (_) {}
        node = node.parentElement;
      }
      return false;
    },

    _isAdSlotElement(el) {
      if (!el || el.nodeType !== 1 || !el.tagName) return false;
      // Admin's fixed-slot textareas/forms share IDs with visitor ad slots.
      // They are controls, never advertisement mount points.
      return !/^(INPUT|TEXTAREA|SELECT|BUTTON|FORM|OPTION)$/.test(el.tagName);
    },

    _slotSelector() {
      return BANNER_CLASS_SELECTOR + ', ' + NATIVE_CLASS_SELECTOR + ', ' +
        FIXED_AD_SLOT_SELECTOR + ', [data-adslot]';
    },

    _syncAdWrapper(el) {
      if (!el || typeof el.closest !== 'function') return;
      const wrappers = ['.ad-pair', '.ad-grid-card', '.mx-studio-sponsored']
        .map(selector => el.closest(selector)).filter(Boolean);
      wrappers.forEach(wrapper => {
        if (!wrapper.contains(el)) return;
        const slots = Array.from(wrapper.querySelectorAll(this._slotSelector()))
          .filter(slot => this._isAdSlotElement(slot));
        if (!slots.length) return;
        const filled = slots.some(slot => slot.dataset.adState === 'filled' ||
          slot.classList.contains('mx-house-filled') || slot.classList.contains('mx-ad-custom-loaded'));
        const observing = slots.some(slot => slot.dataset.adState === 'observing' ||
          slot.dataset.adState === 'pending' || slot.classList.contains('ad-observing') ||
          slot.classList.contains('ad-pending'));
        const state = filled ? 'filled' : (observing ? 'observing' : 'empty');
        wrapper.dataset.adState = state;
        wrapper.classList.toggle('mx-ad-shell-filled', state === 'filled');
        wrapper.classList.toggle('mx-ad-shell-observing', state === 'observing');
        wrapper.classList.toggle('mx-ad-shell-empty', state === 'empty');
        if (state === 'filled') wrapper.removeAttribute('aria-hidden');
        else wrapper.setAttribute('aria-hidden', 'true');
      });
    },

    _rememberProbeStyles(el) {
      if (el._adProbeStyles) return;
      el._adProbeStyles = {};
      ['display', 'visibility', 'height', 'min-height', 'max-height', 'margin', 'padding', 'border', 'aspect-ratio']
        .forEach(property => { el._adProbeStyles[property] = el.style.getPropertyValue(property); });
    },

    _restoreProbeStyles(el) {
      const saved = el && el._adProbeStyles;
      if (!saved) return;
      Object.keys(saved).forEach(property => {
        if (saved[property]) el.style.setProperty(property, saved[property]);
        else el.style.removeProperty(property);
      });
      delete el._adProbeStyles;
    },

    _setAdState(el, state) {
      if (!this._isAdSlotElement(el)) return;
      if (state === 'empty') {
        // Empty is terminal for the current mount: never restore a reserved
        // creative-sized box from the probe/pending state.
        delete el._adProbeStyles;
        ['visibility', 'height', 'min-height', 'max-height', 'aspect-ratio'].forEach(property => {
          el.style.removeProperty(property);
        });
      } else if (state === 'observing' || state === 'pending') {
        this._rememberProbeStyles(el);
        // A real 1px box lets IntersectionObserver work without painting a
        // blank creative-sized rectangle. The shared stylesheet repeats this
        // as !important for legacy inline styles.
        el.style.display = state === 'pending' ? 'flex' : '';
        el.style.visibility = 'hidden';
        el.style.height = '1px';
        el.style.minHeight = '0';
        el.style.maxHeight = '1px';
        el.style.margin = '0';
        el.style.padding = '0';
        el.style.border = '0';
      } else if (state === 'filled' || state === 'house') {
        this._restoreProbeStyles(el);
      }

      el.dataset.adState = state;
      el.classList.toggle('ad-empty', state === 'empty');
      el.classList.toggle('ad-observing', state === 'observing');
      el.classList.toggle('ad-pending', state === 'pending');
      // This legacy class means “confirmed and visible”, not merely mounted.
      // Keeping it off pending slots prevents density/UI code from treating a
      // blank iframe as a successful fill.
      el.classList.toggle('ad-banner-visible', state === 'filled');
      el.classList.toggle('mx-ad-custom-loaded',
        state === 'filled' && this._slotFormat(el) === 'customSlots' &&
        !el.classList.contains('mx-house-filled'));
      if (state === 'filled' || state === 'house') {
        el.style.removeProperty('visibility');
        el.classList.remove('ad-fill-failed');
        el.removeAttribute('aria-hidden');
      } else {
        el.setAttribute('aria-hidden', 'true');
      }
      this._syncAdWrapper(el);
    },

    /* Letterbox an Adsterra creative inside its aspect-matched grid frame.
       The frame is always 2/3 (poster ratio) so grid rows never change; the
       creative keeps its own aspect and is scaled down to fit instead of
       being cropped or stretched. No-op outside `.mx-grid-ad`. */
    _fitGridAd(container, width, height) {
      const card = container && typeof container.closest === 'function'
        ? container.closest('.mx-grid-ad') : null;
      if (!card) return;
      const creativeWidth = Number(width) || 0;
      const creativeHeight = Number(height) || 0;
      if (!creativeWidth || !creativeHeight) return;
      let cardWidth = 0;
      let cardHeight = 0;
      try {
        const rect = card.getBoundingClientRect();
        cardWidth = Number(rect && rect.width) || 0;
        cardHeight = Number(rect && rect.height) || 0;
      } catch (_) {}
      if (!cardWidth) cardWidth = Number(card.clientWidth) || 0;
      if (!cardHeight && cardWidth) cardHeight = cardWidth * 1.5;
      if (!cardWidth || !cardHeight) {
        container.style.removeProperty('--mx-ad-grid-scale');
        return;
      }
      const scale = Math.min(1, cardWidth / creativeWidth, cardHeight / creativeHeight);
      const next = String(Math.round(scale * 1000) / 1000);
      container.style.setProperty('--mx-ad-grid-scale', next);
      container.dataset.adGridScale = next;
    },

    _restoreBannerSizing(el) {
      if (!el || this._slotFormat(el) !== 'adsterraBanners') return;
      const width = Number(el.dataset.adRenderWidth) || 0;
      const height = Number(el.dataset.adRenderHeight) || 0;
      if (!width || !height) return;
      const size = `${width}x${height}`;
      el.style.height = `${height}px`;
      el.style.minHeight = `${height}px`;
      el.style.maxHeight = `${height}px`;
      el.style.removeProperty('aspect-ratio');
      el.style.setProperty('--mx-ad-loaded-width', `${width}px`);
      el.style.setProperty('--mx-ad-loaded-height', `${height}px`);
      el.dataset.adSelectedSize = size;
      const primary = el.dataset.adRequestedSize || size;
      if (primary !== size) el.dataset.adViewportFallback = '1';
      else delete el.dataset.adViewportFallback;
    },

    _slotHasRenderableContent(el) {
      if (!el || el.classList.contains('mx-house-filled')) return false;
      const bannerFrame = el.querySelector('iframe[data-ad-unit-id]');
      if (bannerFrame) return el.dataset.adConfirmed === '1';

      const textIsContent = value => {
        const text = String(value || '').trim();
        if (!text) return false;
        // Labels and loading placeholders are not creative content.
        return !/^(?:advertisements?|ads?|sponsored|loading(?:\s+ad(?:vertisement)?)?|ad\s+loading|ad\s+space|your\s+ad(?:vertisement)?\s+here|advertise\s+here|ad\s+goes\s+here)$/i.test(text);
      };
      const loaded = node => !!(node.dataset && node.dataset.adLoaded === '1');
      const meaningful = (node, seen) => {
        if (!node || (seen && seen.has(node))) return false;
        const nextSeen = seen || new Set();
        nextSeen.add(node);
        if (node.nodeType === 3) return textIsContent(node.textContent);
        if (node.nodeType !== 1) return false;
        if (/^(SCRIPT|STYLE|LINK|META|NOSCRIPT|TEMPLATE)$/.test(node.tagName)) return false;
        if (node.dataset && node.dataset.adContent === '1') return true;
        if (node.tagName === 'IFRAME' || node.tagName === 'OBJECT' || node.tagName === 'EMBED') {
          if (loaded(node)) return true;
          // A same-origin custom embed can be inspected without weakening the
          // sandbox boundary used for Adsterra's opaque-origin frames.
          try {
            const doc = node.contentDocument;
            if (doc && doc.body && meaningful(doc.body, nextSeen)) return true;
          } catch (_) {}
          return false;
        }
        if (node.tagName === 'IMG') {
          return !!((node.complete && node.naturalWidth > 0) || loaded(node));
        }
        if (node.tagName === 'VIDEO' || node.tagName === 'AUDIO') {
          return loaded(node) || Number(node.readyState) >= 2;
        }
        if (node.tagName === 'CANVAS') return loaded(node);
        if (node.tagName === 'SVG') {
          return Array.from(node.childNodes).some(child => meaningful(child, nextSeen));
        }
        if (node.tagName === 'INS' && !node.textContent.trim() && !node.children.length && !loaded(node)) return false;
        // Only direct text is considered here. Nested scripts, placeholder
        // labels and empty wrappers are handled by the recursive branch below.
        const directText = Array.from(node.childNodes)
          .filter(child => child.nodeType === 3)
          .some(child => textIsContent(child.textContent));
        if (directText) return true;
        return Array.from(node.childNodes).some(child => meaningful(child, nextSeen));
      };

      return Array.from(el.childNodes).some(node => meaningful(node));
    },

    _stopContentObserver(el) {
      const observer = el && this._adContentObservers.get(el);
      if (observer) {
        try { observer.disconnect(); } catch (_) {}
        this._adContentObservers.delete(el);
      }
    },

    _watchSlotContent(el) {
      if (!el || this._slotFormat(el) === 'adsterraBanners' || this._adContentObservers.has(el)) return;
      const slotName = el.id || el.dataset.adslot || 'ad-slot';
      const confirmIfReady = () => {
        if (!el.isConnected || el.dataset.adDisabled === '1' || !this._slotEnabled(el)) return;
        if (this._slotHasRenderableContent(el)) this._confirmSlot(el, slotName);
      };
      // Custom/native embeds often inject an iframe or image after the
      // script's load event. Arm those nodes as well as observing mutations;
      // a script's own onload is not treated as ad confirmation.
      const armLoad = node => {
        if (node.dataset.adLoaded === '1' || node._mxAdLoadArmed) return;
        node._mxAdLoadArmed = true;
        const markLoaded = () => {
          node.dataset.adLoaded = '1';
          confirmIfReady();
        };
        node.addEventListener('load', markLoaded, { once: true });
        if (node.tagName === 'VIDEO' || node.tagName === 'AUDIO') {
          node.addEventListener('loadeddata', markLoaded, { once: true });
          node.addEventListener('canplay', markLoaded, { once: true });
        }
      };
      el.querySelectorAll('iframe, img, video, audio, object, embed').forEach(armLoad);
      if (typeof MutationObserver !== 'function') return;
      try {
        const observer = new MutationObserver(() => {
          if (!el.isConnected) { this._stopContentObserver(el); return; }
          el.querySelectorAll('iframe, img, video, audio, object, embed').forEach(armLoad);
          confirmIfReady();
        });
        observer.observe(el, { childList: true, subtree: true, characterData: true, attributes: true,
          attributeFilter: ['src', 'data-ad-loaded', 'data-ad-content'] });
        this._adContentObservers.set(el, observer);
      } catch (_) {}
    },

    _adConfirmed(container) {
      if (!container) return false;
      if (this._slotFormat(container) === 'adsterraBanners') {
        return container.dataset.adConfirmed === '1' && !!container.querySelector('iframe[data-ad-unit-id]');
      }
      return this._slotHasRenderableContent(container);
    },

    _confirmSlot(el, slotName, confirmed) {
      if (!el || !el.isConnected || el.dataset.adDisabled === '1' || !this._slotEnabled(el)) return false;
      const format = this._slotFormat(el);
      if (format === 'adsterraBanners' && !confirmed && el.dataset.adConfirmed !== '1') return false;
      if (format !== 'adsterraBanners' && !this._slotHasRenderableContent(el)) return false;
      if (confirmed) el.dataset.adConfirmed = '1';
      el.dataset.adConfirmation = 'confirmed';
      this._clearRetryTimer(el);
      this._stopContentObserver(el);
      this._setAdState(el, 'filled');
      this._restoreBannerSizing(el);
      this._fitGridAd(el, el.dataset.adRenderWidth, el.dataset.adRenderHeight);
      el.style.display = 'flex';
      el.style.justifyContent = 'center';
      this._managerMark(el);
      if (el.dataset.adLoadLogged !== '1') {
        el.dataset.adLoadLogged = '1';
        this._logLoadConfirmed(slotName || el.dataset.adUnitId || el.id || 'ad-slot');
      }
      return true;
    },

    _setupVisibilityObserver() {
      // Single observer guarantee: if AdSlotManager is loaded it already
      // observes every slot — a second engine observer would re-mount the
      // same slots (the duplicate-iframe bug this refactor removes).
      if (this._manager()) return;
      if (typeof IntersectionObserver !== 'function') return;
      this._io = new IntersectionObserver(
        entries => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const el = entry.target;
            this._io.unobserve(el);
            this._hydrateSlot(el);
          }
        },
        { rootMargin: '240px 0px', threshold: 0.01 }
      );
    },

    _pruneDetachedInlineSlots() {
      for (const el of this._activeInlineSlots) {
        if (!el.isConnected) {
          this._clearRetryTimer(el);
          this._activeInlineSlots.delete(el);
        }
      }
    },

    _canHydrateInlineSlot(el) {
      if (!el || !el.isConnected) return false;
      if (this._inFullscreenOutside(el)) return false;
      if (!this._managerAllows(el)) return false;
      this._pruneDetachedInlineSlots();
      if (this._activeInlineSlots.has(el)) return true;
      const _densityCap = (typeof window !== 'undefined' && window.__MX_AD_DENSITY_CAP__) || MAX_ACTIVE_INLINE_ADS;
      if (this._activeInlineSlots.size < Math.min(MAX_ACTIVE_INLINE_ADS, _densityCap)) return true;
      // Recycle the oldest off-screen slot when cap is hit so newly scrolled
      // slots still show ads without growing memory unbounded.
      for (const old of this._activeInlineSlots) {
        const rect = old.getBoundingClientRect();
        const farOffscreen = rect.bottom < -600 || rect.top > window.innerHeight + 600 || old.offsetParent === null;
        if (farOffscreen) {
          this._clearSlot(old);
          this._clearSlotFailure(old);
          this._activeInlineSlots.delete(old);
          return true;
        }
      }
      return false;
    },

    _clearRetryTimer(container) {
      if (container && container._adRetryTimer) {
        clearTimeout(container._adRetryTimer);
        container._adRetryTimer = null;
      }
    },

    _elementHasScriptUrl(el, scriptUrl) {
      if (!el || !scriptUrl) return false;
      return Array.from(el.querySelectorAll('script[src]')).some(script =>
        script.src === scriptUrl || script.getAttribute('src') === scriptUrl);
    },

    _retryCustomScriptWaiters(releasedBy, scriptUrls) {
      if (this._customScriptSyncInProgress) return;
      const urls = scriptUrls instanceof Set ? scriptUrls : new Set(scriptUrls || []);
      this._customScriptSyncInProgress = true;
      try {
        this._adSlotElements().forEach(other => {
          if (other === releasedBy || !other.isConnected || this._slotFormat(other) !== 'customSlots') return;
          const waiting = other._mxCustomScriptWait;
          if (!waiting || !waiting.size) return;
          const relevant = urls.size
            ? Array.from(waiting).filter(url => urls.has(url))
            : Array.from(waiting);
          if (!relevant.length) return;
          const available = relevant.some(url => {
            const owner = this._customScriptClaims.get(url);
            if (owner && owner.isConnected) return false;
            // Release can happen before the owner's DOM is emptied. Do not
            // execute a second copy while that old script is still present.
            return !(releasedBy && this._elementHasScriptUrl(releasedBy, url));
          });
          if (!available) return;
          const html = this._customHtmlForSlot(other);
          if (html && html.trim()) {
            this._applyCustomSlot(other, other.dataset.adslot || other.id, html);
          }
        });
      } finally { this._customScriptSyncInProgress = false; }
    },

    _releaseNativeClaim(el) {
      if (!el) return;
      this._nativeClaims.forEach((owner, src) => {
        if (owner === el) this._nativeClaims.delete(src);
      });
      // Custom slots can also own a sitewide script URL. Releasing both
      // claim types here keeps manager recycle/unregister paths consistent.
      const releasedCustomScripts = new Set();
      this._customScriptClaims.forEach((owner, src) => {
        if (owner === el) {
          this._customScriptClaims.delete(src);
          releasedCustomScripts.add(src);
        }
      });
      if (releasedCustomScripts.size) {
        // Let the current cleanup finish before handing the URL to another
        // slot. The retry checks the old DOM as well as the claim map.
        const retry = () => {
          try { this._retryCustomScriptWaiters(el, releasedCustomScripts); } catch (_) {}
        };
        if (typeof window !== 'undefined' && typeof window.queueMicrotask === 'function') {
          window.queueMicrotask(retry);
        } else Promise.resolve().then(retry);
      }
    },

    _onSlotOwnerRemoved(el) {
      if (this._nativeOwnerSyncInProgress || !el ||
          (el.id !== 'adsterraSlotNative' && !el.classList.contains('ad-banner-slot-native'))) return;
      // A fallback may now be eligible to claim the released native unit.
      // Re-run only the native synchronizer; do not trigger a page-wide ad
      // refresh or recursively unregister dynamic slots.
      this._nativeOwnerSyncInProgress = true;
      try {
        this._adSlotElements().forEach(other => {
          if (other === el || !other.isConnected || this._slotFormat(other) !== 'adsterraNative') return;
          this._syncSlot(other);
        });
        // Clearing a mounted fallback does not guarantee a fresh
        // IntersectionObserver callback. Let the manager re-evaluate idle
        // slots once; the guard covers disconnected owners during that scan.
        const manager = this._manager();
        if (manager && typeof manager.refresh === 'function') manager.refresh();
      } finally { this._nativeOwnerSyncInProgress = false; }
    },

    _syncAdsterraKeyRegistry(cfg) {
      const owners = new Map();
      Object.keys(BANNER_FORMATS).forEach(size => {
        const key = String((cfg && cfg[BANNER_FORMATS[size].key]) || '').trim();
        if (!key) return;
        const normalized = key.toLowerCase();
        if (!owners.has(normalized)) owners.set(normalized, { key, sizes: [] });
        owners.get(normalized).sizes.push(size);
      });
      this._adsterraDuplicateKeys = new Set();
      this._adsterraKeyOwners = new Map();
      owners.forEach((record, normalized) => {
        this._adsterraKeyOwners.set(normalized, record.sizes[0]);
        if (record.sizes.length > 1) this._adsterraDuplicateKeys.add(normalized);
      });
      return this.adConfigReport();
    },

    _configuredSizeForKey(key) {
      const normalized = String(key || '').trim().toLowerCase();
      if (!normalized) return '';
      const units = this._resolvedAdsterraUnits();
      return Object.keys(units).find(size => String(units[size]).toLowerCase() === normalized) || '';
    },

    _keyAllowedForSize(key, size) {
      return !!BANNER_FORMATS[size] && /^[a-zA-Z0-9_-]+$/.test(String(key || '').trim());
    },

    _keyAllowedForElement(el, key, candidate, primarySize) {
      // Duplicate configuration is reported to Admin, but does not make every
      // placement disappear. _claimAdsterraKey arbitrates the single live
      // owner after viewport and toggle eligibility have been evaluated.
      return this._keyAllowedForSize(key, candidate);
    },

    _keyClaimSet(key, create) {
      const normalized = String(key || '').trim().toLowerCase();
      if (!normalized) return null;
      let set = this._adsterraKeyClaims.get(normalized);
      if (!set && create) {
        set = new Set();
        this._adsterraKeyClaims.set(normalized, set);
      }
      return set || null;
    },

    /* Number of LIVE embeds already using this key. Dead, disabled and
       collapsed owners are pruned first so a recycled slot frees capacity. */
    _keyClaimCount(key) {
      const set = this._keyClaimSet(key, false);
      if (!set) return 0;
      for (const owner of Array.from(set)) {
        if (!owner || !owner.isConnected || owner.dataset.adDisabled === '1' || owner.dataset.adState === 'empty') {
          set.delete(owner);
        }
      }
      if (!set.size) this._adsterraKeyClaims.delete(String(key || '').trim().toLowerCase());
      return set.size;
    },

    /* Can this slot still take `key`? An element that already owns the key
       always can (re-render/replace); otherwise the cap decides. */
    _keyHasCapacity(key, el) {
      const set = this._keyClaimSet(key, false);
      if (set && el && set.has(el)) return true;
      return this._keyClaimCount(key) < sameKeyCap();
    },

    _claimAdsterraKey(el, key, size) {
      const normalized = String(key || '').trim().toLowerCase();
      if (!normalized || !this._isAdSlotElement(el) || !this._keyAllowedForSize(key, size)) return false;
      let set = this._adsterraKeyClaims.get(normalized);
      if (!set) { set = new Set(); this._adsterraKeyClaims.set(normalized, set); }
      // Prune dead/disabled/collapsed owners first: a recycled slot must free
      // its capacity, and a stale element must never block a live one.
      for (const owner of Array.from(set)) {
        if (!owner || !owner.isConnected || owner.dataset.adDisabled === '1' || owner.dataset.adState === 'empty') {
          set.delete(owner);
        }
      }
      if (set.has(el)) return true;
      if (set.size >= sameKeyCap()) {
        if (!set.size) this._adsterraKeyClaims.delete(normalized);
        return false;
      }
      set.add(el);
      return true;
    },

    _releaseAdsterraKey(el) {
      if (!el) return;
      this._adsterraKeyClaims.forEach((set, key) => {
        if (set && set.delete(el) && !set.size) this._adsterraKeyClaims.delete(key);
      });
    },

    _releaseStaleAdsterraClaims() {
      this._adsterraKeyClaims.forEach((set, key) => {
        if (!set) { this._adsterraKeyClaims.delete(key); return; }
        for (const el of Array.from(set)) {
          const current = String(el.dataset.bannerKey || '').trim().toLowerCase();
          if (!el.isConnected || el.dataset.adDisabled === '1' || this._slotFormat(el) !== 'adsterraBanners' ||
              current !== key || el.dataset.adState === 'empty') {
            set.delete(el);
          }
        }
        if (!set.size) this._adsterraKeyClaims.delete(key);
      });
    },

    /* Live inventory of every ad slot on the page: what size it asked for,
       what it actually mounted, which key it is using and why it is not
       showing (state / duplicate / unconfigured). Powers `?addebug=1` and the
       console audit — this is the fastest way to answer "kahan hai kaunsa
       size aur kyun khali hai". */
    slotReport() {
      const mask = (key) => {
        const value = String(key || '').trim();
        if (!value) return '';
        return value.length <= 8 ? value : `${value.slice(0, 4)}…${value.slice(-4)}`;
      };
      const closest = (el, selector) => {
        let node = el;
        while (node && node.nodeType === 1) {
          if (node.matches && node.matches(selector)) return node;
          node = node.parentElement;
        }
        return null;
      };
      return this._adSlotElements().map(el => {
        const format = this._slotFormat(el);
        const unit = format === 'adsterraBanners' ? this._bannerFormatFor(el) : null;
        const boundary = closest(el, '.mx-ad-boundary, .ad-pair, .ad-grid-card');
        const view = closest(el, '.view');
        const rects = typeof el.getClientRects === 'function' ? el.getClientRects() : null;
        return {
          id: el.id || '',
          classes: String(el.className || ''),
          placement: el.dataset.adPlacement ||
            (boundary && (boundary.dataset.adPlacement || boundary.className)) ||
            (view && view.id) || 'page',
          format,
          requestedSize: el.dataset.adRequestedSize || (unit && unit.primarySize) || '',
          size: el.dataset.bannerSize || (unit ? `${unit.width}x${unit.height}` : ''),
          key: mask(el.dataset.bannerKey || (unit && unit.key) || ''),
          state: el.dataset.adState || 'idle',
          duplicate: el.dataset.adDuplicate === '1',
          live: !!el.isConnected && !!(rects && rects.length)
        };
      });
    },

    adConfigReport() {
      return {
        duplicateKeys: Array.from(this._adsterraDuplicateKeys || []),
        keyOwners: Array.from(this._adsterraKeyOwners || []).map(([key, size]) => ({ key, size })),
        // Duplicate keys that were dropped before invoke.js ran (one live
        // format per key); Admin renders this list in the Adsterra card.
        droppedUnits: (this._adsterraDroppedUnits || []).slice(),
        provider: this.providerReport()
      };
    },

    _bindAdMessages() {
      if (this._adMessageBound || typeof window === 'undefined') return;
      this._adMessageBound = true;
      window.addEventListener('message', event => {
        const data = event && event.data;
        if (!data || data.source !== 'minexus-adsterra' || !data.unitId) return;
        const slot = this._adSlotElements().find(el => {
          const frame = el.querySelector('iframe[data-ad-unit-id]');
          return frame && frame.dataset.adUnitId === data.unitId &&
            el.dataset.adUnitId === data.unitId &&
            !!event.source && frame.contentWindow === event.source;
        });
        if (!slot || slot.dataset.adDisabled === '1' || !this._slotEnabled(slot)) return;
        // The unit ID and source window must both match. A script tag,
        // about:blank frame, or another unit's message cannot confirm a fill.
        this._confirmSlot(slot, slot.dataset.adUnitId || 'adsterra-banner', true);
      });
    },

    _clearFillMarkers(el) {
      if (!el || !el.dataset) return;
      // Remember the last attempted source before removing its markers. A
      // house promo can then survive identical config snapshots without
      // blocking a genuinely changed key or embed from retrying.
      el.dataset.adHouseKey = el.dataset.bannerKey || el.dataset.adHouseKey || '';
      el.dataset.adHouseSize = el.dataset.bannerSize || el.dataset.adHouseSize || '';
      el.dataset.adHouseNative = el.dataset.nativeLoaded || el.dataset.adsterraLoaded || el.dataset.adHouseNative || '';
      el.dataset.adHouseCustom = el.dataset.customSlotHtml || el.dataset.adHouseCustom || '';
      this._stopContentObserver(el);
      this._releaseAdsterraKey(el);
      delete el.dataset.bannerKey;
      delete el.dataset.bannerSize;
      delete el.dataset.adFormat;
      delete el.dataset.nativeLoaded;
      delete el.dataset.adsterraLoaded;
      delete el.dataset.adQueued;
      delete el.dataset.customSlotHtml;
      delete el.dataset.adConfirmed;
      delete el.dataset.adConfirmation;
      delete el.dataset.adUnitId;
      delete el.dataset.adFrameLoaded;
      delete el.dataset.adLoadLogged;
      delete el.dataset.adSelectedSize;
      delete el.dataset.adViewportFallback;
      delete el.dataset.adState;
      // House-source metadata is deliberately retained by this lower-level
      // marker clear; _clearSlot removes it when the whole slot is recycled.
      Object.keys(el.dataset).forEach(key => {
        if (key.indexOf('bannerKey') === 0) delete el.dataset[key];
      });
      el._adHydratedKey = '';
      el._adHydratedAt = 0;
    },

    _clearSlotSizing(el) {
      if (!el || !el.style) return;
      ['height', 'min-height', 'max-height', 'aspect-ratio', '--mx-ad-loaded-width', '--mx-ad-loaded-height']
        .forEach(property => el.style.removeProperty(property));
      const gridCard = typeof el.closest === 'function' ? el.closest('.ad-grid-card') : null;
      if (gridCard) {
        gridCard.style.removeProperty('aspect-ratio');
        gridCard.style.removeProperty('min-height');
      }
    },

    _collapseFailedSlot(el, reason) {
      if (!el) return;
      const failed = !!reason;
      if (failed) {
        // Remember the attempted source before any cleanup removes its data
        // attributes. The manager record must also give up its density slot.
        this._rememberSlotFailure(el, reason);
        if (el._mxAdSlotFailure) {
          this._managerRelease(el);
          this._activeInlineSlots.delete(el);
        }
      }
      this._clearRetryTimer(el);
      this._releaseNativeClaim(el);
      this._releaseAdsterraKey(el);
      const alreadyCollapsed = el.dataset.adState === 'empty' &&
        el.style.display === 'none' && !el.hasChildNodes();
      if (alreadyCollapsed) {
        if (failed) this._refreshManagerAfterFailure(el);
        return;
      }
      this._clearFillMarkers(el);
      ['adHouseKey', 'adHouseSize', 'adHouseNative', 'adHouseCustom'].forEach(key => delete el.dataset[key]);
      el.innerHTML = '';
      el._mxCustomScriptWait = new Set();
      el.classList.remove('mx-house-filled');
      // Restore the markup's original inline styles before discarding the
      // temporary probe styles. Otherwise a later successful fill inherits
      // zero margins/padding from the failed attempt.
      this._restoreProbeStyles(el);
      this._clearSlotSizing(el);
      this._setAdState(el, 'empty');
      el.style.display = 'none';
      if (failed) {
        if (el._mxAdSlotFailure) el.classList.add('ad-fill-failed');
        this._refreshManagerAfterFailure(el);
      }
    },

    _clearSlot(el) {
      if (!this._isAdSlotElement(el)) return;
      this._managerRelease(el);
      this._activeInlineSlots.delete(el);
      delete el.dataset.adRenderWidth;
      delete el.dataset.adRenderHeight;
      delete el.dataset.adDisabled;
      el.classList.remove('mx-house-filled', 'ad-fill-failed', 'mx-ad-watch-capped');
      this._collapseFailedSlot(el);
    },

    _slotFormat(el) {
      if (!el) return '';
      if (el.id === 'adsterraSlotNative' || el.classList.contains('ad-banner-slot-native')) return 'adsterraNative';
      if ((el.id && el.id.indexOf('adsterraSlot') === 0) || el.classList.contains('ad-slot-adsterra') ||
          el.classList.contains('ad-banner-slot') ||
          Array.from(el.classList).some(c => /^ad-banner-slot-\d+x\d+$/.test(c))) return 'adsterraBanners';
      return 'customSlots';
    },

    _slotEnabled(el) {
      return !!el && !!this._slotFormat(el) && this._isOn(this._slotFormat(el));
    },

    _enableSlot(el) {
      if (!this._isAdSlotElement(el)) return;
      delete el.dataset.adDisabled;
      el.style.removeProperty('display');
      el.classList.remove('mx-ad-watch-capped', 'ad-empty');
    },

    _hideSlot(el) {
      // Explicit Admin toggle OFF: remove executable content and release the
      // manager slot. The disabled marker also blocks house-promo fallback.
      if (!this._isAdSlotElement(el)) return;
      this._clearSlot(el);
      // An explicit off transition is a fresh retry signal when the format is
      // enabled again; it is not an unchanged-config failure loop.
      this._clearSlotFailure(el);
      el.dataset.adDisabled = '1';
      el.style.display = 'none';
      this._setAdState(el, 'empty');
      el.style.display = 'none';
      this._activeInlineSlots.delete(el);
    },

    _capSlot(el) {
      if (!this._isAdSlotElement(el)) return;
      this._activeInlineSlots.delete(el);
      el.classList.remove('mx-house-filled', 'ad-fill-failed', 'mx-ad-watch-capped');
      this._collapseFailedSlot(el);
      el.classList.add('mx-ad-watch-capped');
      if (el.dataset.adDuplicate === '1') el.classList.add('mx-ad-duplicate');
    },

    _prepareSlotForObservation(el) {
      if (!this._isAdSlotElement(el) || !el.isConnected) return;
      if (el.dataset.adDuplicate === '1') { this._capSlot(el); return; }
      if (el.dataset.adDisabled === '1' || !this._slotEnabled(el)) {
        if (!this._slotEnabled(el)) this._hideSlot(el);
        return;
      }
      if (el.classList.contains('mx-house-filled') || el.dataset.adState === 'filled') return;
      const format = this._slotFormat(el);
      if (this._slotFailureIsCurrent(el) && !el.classList.contains('mx-house-filled') &&
          el.dataset.adState !== 'filled') {
        this._collapseFailedSlot(el);
        return;
      }
      let configured = false;
      if (format === 'adsterraBanners') {
        const unit = this._bannerFormatFor(el);
        configured = !!(unit && unit.key);
      } else if (format === 'adsterraNative') {
        configured = !!this._lastNativeScriptSrc ||
          (this._isOn('adsterraBanners') && !!this._lastBannerKey);
      } else {
        configured = !!this._customHtmlForSlot(el);
      }
      if (!configured) { this._clearSlot(el); return; }
      this._enableSlot(el);
      this._setAdState(el, 'observing');
    },

    _queueSlot(el) {
      if (!this._isAdSlotElement(el) || !el.isConnected || el.dataset.adDisabled === '1' || !this._slotEnabled(el)) return;
      this._prepareSlotForObservation(el);
      if (el.dataset.adState === 'empty') return;
      // AdSlotManager owns registration and the single IntersectionObserver
      // whenever it is loaded. Never start a second mount lane.
      const m = this._manager();
      if (m && typeof m.register === 'function') {
        try { m.register(el); } catch (_) {}
        return;
      }
      if (el.dataset.adQueued === '1') return;
      el.dataset.adQueued = '1';
      if (this._io) this._io.observe(el);
      else this._hydrateSlot(el);
    },

    _hydrateSlot(el) {
      if (!el || !el.isConnected) return;
      delete el.dataset.adQueued;

      // Skip slots inside hidden tabs/views until that view actually opens.
      // Fixed-position slots can have a null offsetParent while visible.
      const hasLayout = el.offsetParent !== null ||
        (typeof el.getClientRects === 'function' && el.getClientRects().length > 0);
      if (!hasLayout) {
        if (this._io) {
          el.dataset.adQueued = '1';
          this._io.observe(el);
        }
        return;
      }

      if (this._slotFailureIsCurrent(el) && !el.classList.contains('mx-house-filled') &&
          el.dataset.adState !== 'filled') {
        this._collapseFailedSlot(el);
        return;
      }

      // Custom embeds use the same manager lifecycle as banners. This branch
      // is what restores a dynamic slot after its off-screen recycle.
      if (this._slotFormat(el) === 'customSlots') {
        const html = this._customHtmlForSlot(el);
        if (!html || !html.trim()) { this._clearSlot(el); return; }
        if (!this._isOn('customSlots')) { this._hideSlot(el); return; }
        this._applyCustomSlot(el, el.dataset.adslot || el.id, html);
        return;
      }

      // Generic size-aware banner path. It covers the original sizes and the
      // new in-feed/studio/player sizes through one isolated iframe per unit.
      const bannerUnit = this._bannerFormatFor(el);
      const isSizedBanner = el.classList.contains('ad-banner-slot') ||
        Array.from(el.classList).some(c => /^ad-banner-slot-\d+x\d+$/.test(c));
      if (bannerUnit && isSizedBanner) {
        if (!this._isOn('adsterraBanners')) { this._hideSlot(el); return; }
        if (!bannerUnit.key) { this._clearSlot(el); return; }
        if (el.dataset.bannerKey === bannerUnit.key && el.dataset.bannerSize === `${bannerUnit.width}x${bannerUnit.height}` && el.querySelector('iframe')) return;
        if (!this._canHydrateInlineSlot(el)) return;
        this._enableSlot(el);
        el.dataset.bannerKey = bannerUnit.key;
        this._activeInlineSlots.add(el);
        this.renderBanner(el, bannerUnit.key, bannerUnit.width, bannerUnit.height);
        return;
      }

      // Same-second burst guard: config + toggle listeners often fire in
      // the same tick — a slot hydrated with the same key <1s ago is never
      // re-rendered (no duplicate iframes/scripts per burst).
      const _hk = el.dataset.bannerKey || el.dataset.nativeLoaded || '';
      const _nowMs = Date.now();
      if (_hk && el._adHydratedKey === _hk && (_nowMs - (el._adHydratedAt || 0)) < 1000) return;
      if (_hk) { el._adHydratedKey = _hk; el._adHydratedAt = _nowMs; }

      if (el.classList.contains('ad-banner-slot-160x300')) {
        if (!this._isOn('adsterraBanners')) { this._hideSlot(el); return; }
        if (!this._last160x300Key) { this._clearSlot(el); return; }
        if (el.dataset.bannerKey === this._last160x300Key) return;
        if (!this._canHydrateInlineSlot(el)) return;
        el.dataset.bannerKey = this._last160x300Key;
        this._activeInlineSlots.add(el);
        this.renderBanner(el, this._last160x300Key, 160, 300);
        return;
      }

      if (el.classList.contains('ad-banner-slot-native')) {
        if (!this._isOn('adsterraNative')) { this._hideSlot(el); return; }
        if (this._lastNativeScriptSrc) {
          if (el.dataset.nativeLoaded === this._lastNativeScriptSrc) return;
          if (!this._canHydrateInlineSlot(el)) return;
          el.dataset.nativeLoaded = this._lastNativeScriptSrc;
          this._activeInlineSlots.add(el);
          this.renderDirectScript(el, this._lastNativeScriptSrc, 'ad-banner-slot-native');
          } else if (this._lastBannerKey && this._isOn('adsterraBanners')) {
          if (el.dataset.bannerKey === this._lastBannerKey) return;
          if (!this._canHydrateInlineSlot(el)) return;
          el.dataset.bannerKey = this._lastBannerKey;
          this._activeInlineSlots.add(el);
          this.renderBanner(el, this._lastBannerKey, 320, 50);
          }
        return;
      }

      if (el.classList.contains('ad-banner-slot-300x250')) {
        if (!this._isOn('adsterraBanners')) { this._hideSlot(el); return; }
        if (!this._last300x250Key) { this._clearSlot(el); return; }
        if (el.dataset.bannerKey === this._last300x250Key) return;
        if (!this._canHydrateInlineSlot(el)) return;
        el.dataset.bannerKey = this._last300x250Key;
        this._activeInlineSlots.add(el);
        this.renderBanner(el, this._last300x250Key, 300, 250);
        return;
      }

      if (el.classList.contains('ad-banner-slot-728x90')) {
        if (!this._isOn('adsterraBanners')) { this._hideSlot(el); return; }
        if (!this._last728x90Key) { this._clearSlot(el); return; }
        if (el.dataset.bannerKey === this._last728x90Key) return;
        if (!this._canHydrateInlineSlot(el)) return;
        el.dataset.bannerKey = this._last728x90Key;
        this._activeInlineSlots.add(el);
        this.renderBanner(el, this._last728x90Key, 728, 90);
        return;
      }

      if (el.classList.contains('ad-banner-slot')) {
        if (!this._isOn('adsterraBanners')) { this._hideSlot(el); return; }
        if (!this._lastBannerKey) { this._clearSlot(el); return; }
        if (el.dataset.bannerKey === this._lastBannerKey) return;
        if (!this._canHydrateInlineSlot(el)) return;
        el.dataset.bannerKey = this._lastBannerKey;
        this._activeInlineSlots.add(el);
        this.renderBanner(el, this._lastBannerKey, 320, 50);
      }
    },

    _snapshotSignature(value) {
      if (!value || typeof value !== 'object') return String(value || '');
      return JSON.stringify(Object.keys(value).sort().map(key => [key, value[key]]));
    },

    _bannerConfigSignature(cfg) {
      return JSON.stringify(Object.keys(BANNER_FORMATS).map(size =>
        String((cfg && cfg[BANNER_FORMATS[size].key]) || '').trim()));
    },

    _clearSlotFailures() {
      this._adSlotElements().forEach(el => this._clearSlotFailure(el));
    },

    _watchToggles() {
      if (!this._db) return;
      this._db.ref('app_config/adToggles').on('value', snap => {
        const next = snap.val() || {};
        if (this._snapshotSignature(this._toggles) !== this._snapshotSignature(next)) {
          this._clearSlotFailures();
        }
        this._toggles = next;
        this._reapplyAll();
      }, err => this._logError('ad-toggles-firebase-read', err));
    },

    /* ---- PROVIDER RESOLUTION (ADSTERRA-FIRST) ---------------------------
       Adsterra is the single active ad provider whenever its banner toggle is
       enabled in /admin. Monetag (vignette / in-page push pop-unders) and the
       Admin "custom slots" third-party overrides remain BYPASSED unless the
       Admin explicitly re-enables them:
         app_config/adToggles/allowMultiProvider = true   → second provider ok
         app_config/adToggles/housePromos        = true   → in-house promo ok
       Before this gate every unset key counted as "on" (_isOn only returned
       false for an explicit false), so a Monetag vignette plus custom sponsor
       embeds loaded on top of the Adsterra units — the non-Adsterra bleed.
       Explicit keys still win over the inferred default. */
    _rawOn(key) {
      const value = this._toggles ? this._toggles[key] : undefined;
      return value !== false && value !== 'false' && value !== 0 && value !== '0';
    },
    _flagOn(key) {
      const value = this._toggles ? this._toggles[key] : undefined;
      return value === true || value === 'true' || value === 1 || value === '1';
    },
    _thirdPartyProvider(key) {
      return key === 'monetag' || key === 'customSlots';
    },
    _adsterraPrimary() {
      // Adsterra owns monetization while ANY of its three surfaces is on (in
      // /admin), that surface has a real unit configured, and no second
      // provider was deliberately re-enabled. "No keys at all" is not
      // exclusivity — it just means Adsterra has nothing to serve yet.
      // Banners OFF + Native/Social ON must still keep Monetag and the custom
      // sponsor slots out.
      if (this._flagOn('allowMultiProvider')) return false;
      const bannersOn = this._rawOn('adsterraBanners');
      const nativeOn = this._rawOn('adsterraNative');
      const socialOn = this._rawOn('adsterraSocialBar');
      if (!bannersOn && !nativeOn && !socialOn) return false;
      const hasBannerUnit = bannersOn && Object.keys(this._resolvedAdsterraUnits()).length > 0;
      const hasNative = nativeOn && !!this._lastNativeScriptSrc;
      const hasSocial = socialOn && !!this._lastSocialBarScriptSrc;
      return hasBannerUnit || hasNative || hasSocial;
    },
    _housePromoAllowed() {
      // The in-house "SPONSORED" card that AdSlotManager drops into a failed
      // slot is a sponsor override: never in Adsterra-only mode unless the
      // Admin turns it on, so failed units collapse instead of showing a
      // mismatched creative inside an Adsterra box.
      return this._flagOn('housePromos') || !this._adsterraPrimary();
    },
    providerReport() {
      return {
        primary: this._adsterraPrimary() ? 'adsterra' : 'multi',
        adsterraBanners: this._isOn('adsterraBanners'),
        adsterraNative: this._isOn('adsterraNative'),
        adsterraSocialBar: this._isOn('adsterraSocialBar'),
        monetag: this._isOn('monetag'),
        customSlots: this._isOn('customSlots'),
        housePromos: this._housePromoAllowed(),
        allowMultiProvider: this._flagOn('allowMultiProvider')
      };
    },
    _isOn(key) {
      if (!this._rawOn(key)) return false;
      // Sole-provider enforcement: with Adsterra active, non-Adsterra
      // providers stay off regardless of their own (default-on) toggle.
      if (this._adsterraPrimary() && this._thirdPartyProvider(key)) return false;
      return true;
    },

    _reapplyAll() {
      // Every listener funnels through this one synchronization pass. In
      // particular, do not return early while a format is off: the latest
      // config must still be cached so switching it back on is instantaneous.
      this._purgeThirdPartyProviders();
      this._dedupeBoundarySlots();
      this._syncMonetag();
      // Custom placement is synchronized first so watch-zone priority is
      // deterministic when custom and legacy player slots coexist.
      this._syncCustomSlots();
      this._syncAdsterra();
      this._syncSocialBar();
      const manager = this._manager();
      if (manager && typeof manager.refresh === 'function') {
        try { manager.refresh(); } catch (_) {}
      }
    },

    /* Removes every executable non-Adsterra artifact from the document. This
       runs on every sync pass while Adsterra-only mode is active, so a stale
       Monetag vignette / pop-under or a third-party sponsor embed injected by
       an older configuration can never outlive the toggle change. */
    _purgeThirdPartyProviders() {
      if (!this._adsterraPrimary()) return;
      this._hideAllMonetag();
      const kill = [
        '[data-monetag-raw]',
        'script[data-monetag-zone]',
        'script[data-monetag-kind]',
        'script[data-mx-third-party-ad]',
        '[data-mx-third-party-ad]'
      ];
      kill.forEach(selector => {
        document.querySelectorAll(selector).forEach(el => {
          try { el.remove(); } catch (_) {}
        });
      });
      this._hideCustomSlots();
    },

    /* One visible ADVERTISEMENT per boundary. Markup such as `.ad-pair`,
       `.mx-ad-boundary`, a grid ad card or the studios sponsor block must never
       stack two creatives (which renders two labels and doubles the height).
       The first slot in DOM order wins; every sibling slot in the same
       boundary is marked duplicate and collapsed by the manager/engine. */
    _dedupeBoundarySlots() {
      const BOUNDARY_SELECTOR = '.ad-pair, .mx-ad-boundary, .ad-grid-card, .mx-studio-sponsored';
      document.querySelectorAll(BOUNDARY_SELECTOR).forEach(wrapper => {
        const slots = Array.from(wrapper.querySelectorAll(this._slotSelector()))
          .filter(slot => this._isAdSlotElement(slot))
          .filter(slot => {
            const owner = slot.parentElement && slot.parentElement.closest
              ? slot.parentElement.closest(BOUNDARY_SELECTOR) : null;
            return !owner || owner === wrapper;
          });
        if (slots.length < 2) return;
        slots.slice(1).forEach(extra => {
          if (extra.dataset.adDuplicate !== '1') {
            extra.dataset.adDuplicate = '1';
            this._capSlot(extra);
          }
        });
        if (slots[0].dataset.adDuplicate === '1') {
          delete slots[0].dataset.adDuplicate;
          slots[0].classList.remove('mx-ad-watch-capped', 'mx-ad-duplicate');
        }
      });
    },

    _adSlotElements() {
      const found = new Set();
      document.querySelectorAll(BANNER_CLASS_SELECTOR + ', ' + NATIVE_CLASS_SELECTOR +
        ', ' + FIXED_AD_SLOT_SELECTOR + ', [data-adslot]').forEach(el => {
        if (this._isAdSlotElement(el)) found.add(el);
      });
      return Array.from(found);
    },

    _bannerFormatFor(el) {
      if (!this._isAdSlotElement(el)) return null;
      const fixed = {
        adsterraSlot320x50: '320x50', adsterraSlot468x60: '468x60',
        adsterraSlot160x300: '160x300', adsterraSlot300x250: '300x250',
        adsterraSlot728x90: '728x90', adsterraSlot970x250: '970x250',
        adsterraSlot300x600: '300x600', adsterraSlot336x280: '336x280'
      };
      const primarySize = fixed[el.id] || (() => {
        const match = Array.from(el.classList)
          .map(c => c.match(/^ad-banner-slot-(\d+x\d+)$/)).find(Boolean);
        if (match) return match[1];
        if (el.classList.contains('ad-banner-slot')) return '320x50';
        if (el.dataset.adWidth && el.dataset.adHeight) return `${el.dataset.adWidth}x${el.dataset.adHeight}`;
        return '';
      })();
      if (!BANNER_FORMATS[primarySize]) return null;

      const units = this._resolvedAdsterraUnits();
      const keyFor = (candidate) => {
        const explicit = candidate === primarySize ? el.dataset.adKey : '';
        // Resolved units only: a key configured for another size is never
        // borrowed here, so invoke.js only ever receives one format per key.
        const key = String(explicit || units[candidate] ||
          (candidate === '320x50' ? this._lastBannerKey : this[`_last${candidate}Key`]) || '').trim();
        if (!/^[a-zA-Z0-9_-]+$/.test(key)) return null;
        return this._keyAllowedForElement(el, key, candidate, primarySize) ? key : null;
      };
      const requested = String(el.dataset.adFormats || '').split(',')
        .map(v => v.trim()).filter(v => BANNER_FORMATS[v]);
      const isFixedId = Object.prototype.hasOwnProperty.call(fixed, el.id);
      const allowed = Array.from(new Set(requested.length ? requested :
        (!isFixedId ? (CLASS_FORMAT_FALLBACKS[primarySize] || [primarySize]) : [primarySize])));
      const rect = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
      const parent = el.parentElement;
      const parentRect = parent && typeof parent.getBoundingClientRect === 'function' ? parent.getBoundingClientRect() : null;
      const available = Number(el.clientWidth) || Number(rect && rect.width) ||
        Number(parent && parent.clientWidth) || Number(parentRect && parentRect.width) ||
        (typeof window !== 'undefined' ? Number(window.innerWidth) : 0) || 300;
      const candidates = allowed.map(candidate => ({ size: candidate, key: keyFor(candidate) }));
      const configured = candidates.filter(candidate => candidate.key);
      if (!configured.length) {
        const base = BANNER_FORMATS[primarySize];
        return { size: primarySize, primarySize, key: null, width: base.width, height: base.height };
      }
      const fitting = configured.filter(candidate => {
        const format = BANNER_FORMATS[candidate.size];
        return available >= format.width || (format.width === 160 && available >= 120);
      });
      // Never crop a wide creative to fit a phone/rail. If nothing configured
      // fits, leave the shell unconfigured so it collapses until resize.
      if (!fitting.length) {
        const base = BANNER_FORMATS[primarySize];
        return { size: primarySize, primarySize, key: null, width: base.width, height: base.height };
      }
      // Spread the page across every configured key. A slot used to collapse
      // whenever the first key it would prefer was already mounted elsewhere,
      // even though a second configured format was free — that is why most
      // boundaries stayed empty on a page with several slots.
      const withCapacity = fitting.filter(candidate => this._keyHasCapacity(candidate.key, el));
      if (!withCapacity.length) {
        // Every configured format for this slot is already at its cap (or is
        // mounted elsewhere): collapse instead of stacking a duplicate embed.
        const base = BANNER_FORMATS[primarySize];
        return { size: primarySize, primarySize, key: null, width: base.width, height: base.height };
      }
      const rotation = Number.isFinite(Number(el.dataset.adRotation)) ? Math.abs(Number(el.dataset.adRotation)) : 0;
      const selected = withCapacity[rotation % withCapacity.length] || withCapacity[0];
      const base = BANNER_FORMATS[selected.size];
      return { size: selected.size, primarySize, key: selected.key, width: base.width, height: base.height };
    },

    _customHtmlForSlot(el) {
      if (!el) return '';
      const slots = this._lastCustomSlots || {};
      const key = el.dataset.adslot || el.id;
      const identities = [el.id, key].filter(Boolean);
      // RTDB keys are case-insensitive for the fixed-slot compatibility
      // aliases, while the canonical Admin IDs remain preferred.
      let fixedKey = identities.find(id => Object.prototype.hasOwnProperty.call(slots, id));
      if (!fixedKey) {
        fixedKey = Object.keys(slots).find(candidate =>
          identities.some(id => id.toLowerCase() === candidate.toLowerCase()));
      }
      if (fixedKey) {
        const fixed = slots[fixedKey];
        return typeof fixed === 'string' ? fixed : (fixed && fixed.html) || '';
      }
      const custom = slots.custom && typeof slots.custom === 'object' ? slots.custom : {};
      const customKey = Object.keys(custom).find(candidate =>
        candidate.toLowerCase() === String(key || '').toLowerCase());
      const rec = customKey ? custom[customKey] : null;
      return typeof rec === 'string' ? rec : (rec && rec.html) || '';
    },

    _queueChangedSlot(el, changed) {
      const hadContent = !!(el && el.querySelector('iframe, script'));
      if (changed) this._clearSlot(el);
      this._queueSlot(el);
      // Without the manager, an already-visible slot must be retried directly:
      // observing the same target again need not produce a new callback.
      if (changed && hadContent && !this._manager()) {
        const hasLayout = el.offsetParent !== null ||
          (typeof el.getClientRects === 'function' && el.getClientRects().length > 0);
        if (hasLayout) this._hydrateSlot(el);
      }
    },

    _syncSlot(el) {
      if (!this._isAdSlotElement(el) || !el.isConnected) return;
      // A boundary keeps exactly ONE live slot. The redundant sibling is
      // collapsed before any config is read, so a second invoke.js call can
      // never overwrite atOptions or double-count the impression.
      if (el.dataset.adDuplicate === '1') { this._capSlot(el); return; }
      const format = this._slotFormat(el);
      if (!this._isOn(format)) { this._hideSlot(el); return; }
      // A previous toggle-off may have left the disabled marker behind. The
      // current enabled snapshot is authoritative, including while a view is
      // hidden and its observer is waiting to become visible.
      if (this._slotFailureIsCurrent(el) &&
          !el.classList.contains('mx-house-filled') && el.dataset.adState !== 'filled') {
        this._collapseFailedSlot(el);
        return;
      }
      this._enableSlot(el);
      if (this._slotHiddenByAncestor(el)) {
        // Do not execute an ad in an inactive watch/home view. The view
        // observer/manager will synchronize it when that view becomes visible.
        if (el.dataset.adState === 'filled' || el.querySelector('iframe, script')) this._clearSlot(el);
        this._queueSlot(el);
        return;
      }
      if (format === 'adsterraBanners') {
        const unit = this._bannerFormatFor(el);
        if (!unit || !unit.key) { this._clearSlot(el); return; }
        this._enableSlot(el);
        el.dataset.adRequestedSize = unit.primarySize || unit.size;
        if (el.id && el.id.indexOf('adsterraSlot') === 0) {
          this._renderBannerIfChanged(el, unit.key, unit.width, unit.height);
        } else {
          const classBanner = el.classList.contains('ad-banner-slot') ||
            Array.from(el.classList).some(name => /^ad-banner-slot-\d+x\d+$/.test(name));
          const mountedKey = el.dataset.bannerKey || el.dataset.adHouseKey || '';
          const mountedSize = el.dataset.bannerSize || el.dataset.adHouseSize || '';
          const changed = classBanner && !!mountedKey &&
            (mountedKey !== unit.key || (mountedSize && mountedSize !== `${unit.width}x${unit.height}`));
          this._queueChangedSlot(el, changed);
        }
        return;
      }
      if (format === 'adsterraNative') {
        const src = this._lastNativeScriptSrc;
        // Native OFF is handled above. A banner fallback is allowed only when
        // banners themselves are ON; native OFF can never bypass its switch.
        const fallback = this._isOn('adsterraBanners') ? this._lastBannerKey : null;
        const currentNative = el.dataset.nativeLoaded || '';
        const currentBanner = el.dataset.bannerKey || '';
        if (!src) this._releaseNativeClaim(el);
        if (!src && !fallback) { this._clearSlot(el); return; }
        this._enableSlot(el);
        if (el.id === 'adsterraSlotNative') {
          if (src) this.renderDirectScript(el, src, 'adsterra-native');
          else this._renderBannerIfChanged(el, fallback, 320, 50);
        } else {
          const nextNative = src || '';
          const nextBanner = !src && fallback ? fallback : '';
          const nativeChanged = currentNative !== nextNative;
          const bannerChanged = (!!currentBanner !== !!nextBanner) ||
            (!!currentBanner && currentBanner !== nextBanner);
          const claimOwner = src ? this._nativeClaims.get(src) : null;
          const canClaimNative = !claimOwner || !claimOwner.isConnected || claimOwner === el;
          const hasContent = !!(currentNative || currentBanner || el.querySelector('iframe, script'));
          const replaceNative = nativeChanged && (!src || canClaimNative || !!currentNative);
          const replaceBanner = !src && bannerChanged && !!(currentBanner || nextBanner);
          this._queueChangedSlot(el, hasContent && (replaceNative || replaceBanner));
        }
        return;
      }
      const html = this._customHtmlForSlot(el);
      if (!html || !html.trim()) { this._clearSlot(el); return; }
      this._enableSlot(el);
      this._applyCustomSlot(el, el.dataset.adslot || el.id, html);
    },

    /* Duplicate keys across different sizes are resolved BEFORE invoke.js is
       ever asked to run: one Adsterra key identifies one creative/format, so
       the same key pasted into several size fields would either overwrite a
       sibling unit's global atOptions (the mismatched-ad bug) or render one
       creative at a size it was not booked for. The first declared size keeps
       the key; every later duplicate is dropped for this config snapshot. */
    _resolveAdsterraUnits(cfg) {
      cfg = cfg || {};
      const order = ['320x50', '468x60', '300x250', '336x280', '160x300', '728x90', '970x250', '300x600'];
      const units = {};
      const owners = new Map();
      const dropped = [];
      order.forEach(size => {
        const format = BANNER_FORMATS[size];
        if (!format) return;
        const key = String(cfg[format.key] || '').trim();
        if (!key) return;
        const normalized = key.toLowerCase();
        if (owners.has(normalized)) {
          dropped.push({ key, keptSize: owners.get(normalized), droppedSize: size });
          return;
        }
        owners.set(normalized, size);
        units[size] = key;
      });
      this._adsterraDroppedUnits = dropped;
      return units;
    },

    _resolvedAdsterraUnits() {
      // Recomputed from the live config snapshot; cheap (8 keys) and always
      // consistent with the duplicate-key pruning above.
      return this._resolveAdsterraUnits(this._adsterraConfig || {});
    },

    _cacheAdsterraUnits(cfg, units) {
      const resolved = units || this._resolveAdsterraUnits(cfg);
      this._lastBannerKey = resolved['320x50'] || null;
      this._last468x60Key = resolved['468x60'] || null;
      this._last160x300Key = resolved['160x300'] || null;
      this._last300x250Key = resolved['300x250'] || null;
      this._last728x90Key = resolved['728x90'] || null;
      this._last970x250Key = resolved['970x250'] || null;
      this._last300x600Key = resolved['300x600'] || null;
      this._last336x280Key = resolved['336x280'] || null;
      this._lastNativeScriptSrc = String((cfg && cfg.nativeScriptSrc) || '').trim() || null;
      this._lastSocialBarScriptSrc = String((cfg && cfg.socialBarScriptSrc) || '').trim() || null;
      return resolved;
    },

    _syncAdsterra() {
      const cfg = this._adsterraConfig || {};
      this._syncAdsterraKeyRegistry(cfg);
      this._cacheAdsterraUnits(cfg);
      this._releaseStaleAdsterraClaims();
      this._adSlotElements().forEach(el => this._syncSlot(el));
      // Keep the original fill helpers as the compatibility path for older
      // placements; the generic synchronizer above also covers new sizes.
      if (this._isOn('adsterraBanners')) {
        if (this._lastBannerKey) this._fillAllBannerSlots(this._lastBannerKey);
        if (this._last160x300Key) this._fillAll160x300Slots(this._last160x300Key);
        if (this._last300x250Key) this._fillAll300x250Slots(this._last300x250Key);
        if (this._last728x90Key) this._fillAll728x90Slots(this._last728x90Key);
      }
      // This legacy selector remains intentionally explicit for policy pages
      // and older embeds; new sizes are included by BANNER_CLASS_SELECTOR.
      document.querySelectorAll('.ad-banner-slot, .ad-banner-slot-160x300, .ad-banner-slot-300x250, .ad-banner-slot-728x90').forEach(el => {
        if (!this._isOn('adsterraBanners')) this._hideSlot(el);
      });
    },

    _syncSocialBar() {
      if (!this._isOn('adsterraSocialBar')) { this._removeSocialBar(); return; }
      if (this._lastSocialBarScriptSrc) this.loadSocialBar(this._lastSocialBarScriptSrc);
    },

    _hideAllMonetag() {
      document.querySelectorAll('[data-monetag-raw], script[data-monetag-zone], script[data-monetag-kind]').forEach(el => el.remove());
      this._loadedMonetagZones.clear();
      this._monetagSignatures = {};
    },

    _clearMonetagKind(kind) {
      document.querySelectorAll(`[data-monetag-raw="${kind}"], script[data-monetag-kind="${kind}"]`).forEach(el => el.remove());
      Array.from(this._loadedMonetagZones).forEach(key => {
        if (key.startsWith(`${kind}:`)) this._loadedMonetagZones.delete(key);
      });
      delete this._monetagSignatures[kind];
    },

    _syncMonetag() {
      if (!this._isOn('monetag')) { this._hideAllMonetag(); return; }
      if (!this._monetagConfigLoaded) return;
      const cfg = this._lastMonetagConfig || {};
      ['vignette', 'ipp'].forEach(kind => {
        const raw = String(cfg[`${kind}Raw`] || '').trim();
        // An empty Admin configuration means OFF. Never silently opt viewers
        // into a hard-coded production zone when settings are missing/empty.
        const zone = String(cfg[`${kind}Zone`] || '').trim();
        if (cfg[`${kind}Disabled`] === true || (!raw && !zone)) {
          this._clearMonetagKind(kind);
          return;
        }
        const signature = raw ? `raw:${raw}` : `zone:${zone}`;
        const existing = raw
          ? document.querySelector(`[data-monetag-raw="${kind}"]`)
          : document.querySelector(`script[data-monetag-kind="${kind}"]`);
        if (this._monetagSignatures[kind] === signature && existing) return;
        this._clearMonetagKind(kind);
        if (raw) this._loadMonetagRaw(raw, kind);
        else this._loadMonetagScript(zone, kind);
        this._monetagSignatures[kind] = signature;
      });
    },

    _removeSocialBar() {
      document.querySelectorAll('script[data-adsterra-social-bar], [data-adsterra-social-container]').forEach(el => el.remove());
      this._socialBarLoaded = false;
    },

    _hideCustomSlots() {
      this._adSlotElements().forEach(el => {
        if (this._slotFormat(el) === 'customSlots') this._hideSlot(el);
      });
    },

    _logError(context, err) {
      try {
        if (this._errorLogsSent >= MAX_ERROR_LOGS_PER_SESSION) return;
        this._errorLogsSent++;
        console.warn('[AdsEngine]', context, err);
        if (this._db) {
          this._db.ref('adAnalytics/errors').push({
            context,
            message: String((err && err.message) || err),
            page: location.pathname,
            ts: Date.now()
          }).catch(() => {});
        }
      } catch (e) {}
    },

    _logLoadConfirmed(slotName) {
      try {
        if (!this._db || this._proofLogsSent >= MAX_PROOF_LOGS_PER_SESSION) return;
        this._proofLogsSent++;
        this._db.ref('adAnalytics/loads').push({
          slot: slotName,
          page: location.pathname,
          ts: Date.now()
        }).catch(() => {});
      } catch (e) {}
    },

    _detectAdBlocker() {
      const bait = document.createElement('div');
      bait.className = 'adsbox ad-banner adsbygoogle';
      bait.dataset.adProbe = '1';
      bait.style.cssText = 'position:absolute;top:-9999px;left:-9999px;width:1px;height:1px;';
      document.body.appendChild(bait);
      setTimeout(() => {
        const rect = bait.getBoundingClientRect();
        this._adBlockDetected = (
          rect.height === 0 ||
          bait.offsetParent === null ||
          getComputedStyle(bait).display === 'none'
        );
        bait.remove();
        if (this._adBlockDetected) {
          document.dispatchEvent(new CustomEvent('minexus:adblock-detected'));
        }
      }, 300);
    },

    /* Safe non-recursive confirmation check.
       NEVER triggers a new _confirmOrRetry from inside retryFn (passes
       isRetry=true so at most 1 retry ever runs per slot). Also bails out
       immediately if the container was detached, hidden, or adblock is active. */
    _confirmOrRetry(container, slotName, retryFn, attempt) {
      if (!container || !container.isConnected) return;
      if (this._adBlockDetected) {
        // Blocked: use the single house promo when the manager is available;
        // standalone pages collapse instead of retaining a blank reserved box.
        const fallbackShown = this._managerFail(container, 'adblock');
        if (!fallbackShown) this._collapseFailedSlot(container, 'adblock');
        return;
      }
      attempt = attempt || 0;
      const maxAttempts = 1;
      const graceMs = SLOT_TIMEOUT_MS;

      this._clearRetryTimer(container);
      container._adRetryTimer = setTimeout(() => {
        container._adRetryTimer = null;
        let displayNone = false;
        try { displayNone = window.getComputedStyle(container).display === 'none'; } catch (_) {}
        if (!container.isConnected || this._slotHiddenByAncestor(container) || displayNone || this._adBlockDetected ||
            container.dataset.adDisabled === '1' || !this._slotEnabled(container)) return;

        // Sandboxed banner documents cannot be inspected from the parent;
        // only their correlated confirmation counts. Custom/native embeds
        // use the same meaningful-content check as their mutation observer.
        const hasContent = this._adConfirmed(container);

        if (hasContent) {
          this._confirmSlot(container, slotName);
          return;
        }

        if (attempt < maxAttempts && typeof retryFn === 'function') {
          retryFn();
          this._confirmOrRetry(container, slotName, null, attempt + 1);
        } else {
          // Final failure (per-slot timeout): purge any blank/empty iframe
          // so no about:blank husk lingers, then hand the SAME reserved box
          // to AdSlotManager for the single house-promo fallback.
          container.querySelectorAll('iframe, script').forEach(f => f.remove());
          this._releaseNativeClaim(container);
          this._clearFillMarkers(container);
          container.classList.add('ad-fill-failed');
          container.classList.remove('ad-banner-visible', 'ad-observing', 'ad-pending');
          try {
            document.dispatchEvent(new CustomEvent('minexus:ad-slot-failed', {
              detail: { slot: slotName, reason: 'timeout', timeoutMs: SLOT_TIMEOUT_MS, el: container }
            }));
          } catch (_) {}
          const fallbackShown = this._managerFail(container, 'timeout');
          // A house promo is a visible fallback, not a confirmed ad. Without
          // a manager (standalone policy pages), collapse instead of leaving
          // an empty creative-sized box or a hidden-layout probe behind.
          if (!fallbackShown) this._collapseFailedSlot(container, 'timeout');
        }
      }, graceMs);
    },

    _forceHttps(url) {
      if (!url || typeof url !== 'string') return '';
      const value = url.trim().replace(/^http:\/\//i, 'https://').replace(/^\/\//, 'https://');
      // Only network script URLs are accepted. In particular, never pass a
      // pasted javascript:/data: value to a script element.
      return /^https:\/\/[^\s]+$/i.test(value) ? value : '';
    },

    _safeCustomScriptUrl(value) {
      const raw = String(value || '').trim();
      if (!raw) return '';
      const secure = this._forceHttps(raw);
      if (secure) return secure;
      // Admin-authored custom slots may use same-origin relative scripts.
      // Anything with an explicit non-HTTP scheme is not executable here.
      if (!/^[a-z][a-z0-9+.-]*:/i.test(raw) && !raw.startsWith('//')) return raw;
      return '';
    },

    /* Admins often paste a whole <script> tag into a URL field — extract
       the real src instead of assigning markup to script.src (which can
       never load and wedges the slot at "0 ok / 1 err" forever). */
    _extractScriptSrc(value) {
      const v = String(value || '').trim();
      if (!v) return '';
      const m = v.match(/<script[^>]*\ssrc\s*=\s*["']([^"']+)["']/i) || v.match(/src\s*=\s*["']([^"']+)["']/i);
      return m ? m[1].trim() : v;
    },

    /* ---- MONETAG ---- */
    _loadMonetagScript(zoneId, kind) {
      const dedupeKey = `${kind}:${zoneId}`;
      if (!zoneId || this._loadedMonetagZones.has(dedupeKey)) return;
      try {
        this._loadedMonetagZones.add(dedupeKey);
        const script = document.createElement('script');
        script.src = 'https://libtl.com/sdk.js';
        script.async = true;
        script.dataset.zone = zoneId;
        script.dataset.monetagZone = zoneId;
        script.dataset.monetagKind = kind;
        script.setAttribute('data-cfasync', 'false');
        script.onerror = () => {
          script.remove();
          this._loadedMonetagZones.delete(dedupeKey);
          delete this._monetagSignatures[kind];
          this._logError(`monetag-${kind}`, 'script failed to load');
        };
        document.body.appendChild(script);
      } catch (e) { this._logError(`monetag-${kind}`, e); }
    },

    _loadMonetagRaw(html, kind) {
      if (!html || !html.trim()) return;
      if (document.querySelector(`[data-monetag-raw="${kind}"]`)) return;
      try {
        const wrapper = document.createElement('div');
        wrapper.style.display = 'none';
        wrapper.setAttribute('data-monetag-raw', kind);
        wrapper.innerHTML = html;
        document.body.appendChild(wrapper);
        wrapper.querySelectorAll('script').forEach(oldScript => {
          if (oldScript.hasAttribute('src') && !this._safeCustomScriptUrl(oldScript.getAttribute('src'))) {
            oldScript.remove();
            return;
          }
          const newScript = document.createElement('script');
          [...oldScript.attributes].forEach(attr => {
            const val = attr.name.toLowerCase() === 'src' ? this._safeCustomScriptUrl(attr.value) : attr.value;
            newScript.setAttribute(attr.name, val);
          });
          newScript.textContent = oldScript.textContent;
          newScript.onerror = () => {
            newScript.remove();
            delete this._monetagSignatures[kind];
            this._logError(`monetag-${kind}-raw`, 'raw script failed to load');
          };
          oldScript.replaceWith(newScript);
        });
      } catch (e) { this._logError(`monetag-${kind}-raw`, e); }
    },

    _watchMonetag() {
      if (!this._db) return;
      this._db.ref('app_config/monetag').on('value', snap => {
        try {
          // Cache even while off; _syncMonetag applies the toggle and any
          // raw-script override without requiring a page refresh.
          this._lastMonetagConfig = snap.val() || {};
          this._monetagConfigLoaded = true;
          this._syncMonetag();
        } catch (e) { this._logError('monetag-config-listener', e); }
      }, err => this._logError('monetag-firebase-read', err));
    },

    /* ---- ADSTERRA ---- */
    renderBanner(container, key, width, height, isRetry) {
      if (!this._isAdSlotElement(container) || !container.isConnected) return;
      if (!this._isOn('adsterraBanners')) { this._hideSlot(container); return; }
      key = String(key || '').trim();
      width = Number(width) || 320;
      height = Number(height) || 50;
      const size = `${width}x${height}`;
      if (!BANNER_FORMATS[size] || !/^[a-zA-Z0-9_-]+$/.test(key)) {
        this._clearSlot(container);
        return;
      }
      const primarySize = container.dataset.adRequestedSize || size;
      if (this._bannerFailureMatches(container, key, width, height)) {
        this._collapseFailedSlot(container);
        return;
      }
      // Keep the last attempted source outside the DOM markers as well. The
      // timeout cleanup can then record a failure even after it clears those
      // markers, without confusing a normal recycle with a failed mount.
      container._mxAdSlotAttempt = { format: 'adsterraBanners', key, size };
      // One key = one booked format. A key that Admin configured under a
      // different size never executes here (the duplicate-key guard), which
      // is what stops a 300x250 creative being asked to render at 320x50.
      const configuredUnder = this._configuredSizeForKey(key);
      if (configuredUnder && configuredUnder !== size) {
        this._clearSlot(container);
        return;
      }
      if (!this._keyAllowedForElement(container, key, size, primarySize) ||
          !this._claimAdsterraKey(container, key, size)) {
        this._clearSlot(container);
        return;
      }
      const existing = container.querySelector('iframe[data-ad-unit-id]');
      // Replace a genuinely changed creative, but never stack a second frame
      // on top of an unchanged one. Clear first so the legacy single-frame
      // guard remains the final deduplication barrier.
      if (!isRetry && existing &&
          (container.dataset.bannerKey !== key || container.dataset.bannerSize !== size)) {
        this._clearRetryTimer(container);
        container.innerHTML = '';
        this._clearFillMarkers(container);
      }
      if (!isRetry && container.querySelector('iframe')) return;
      if (this._inFullscreenOutside(container)) return;
      if (!this._managerAllows(container)) return;
      this._bindAdMessages();
      try {
        const closeTag = '</scr' + 'ipt>';
        const unitId = `mx-adsterra-${++this._adUnitSeq}`;
        const unitJson = JSON.stringify(unitId);
        // An opaque-origin srcdoc has no cookie jar or persistent storage.
        // Adsterra reads/writes frequency-cap state before drawing its creative,
        // so an uncaught SecurityError there can leave every banner blank even
        // though Native/Social Bar (which run in the main document) work.
        // Supply frame-local, in-memory stand-ins ONLY when the native APIs
        // throw. This keeps the sandbox opaque: the ad can use its own temporary
        // state, but cannot read the reader page's real cookies or storage.
        const storageCompat = String.raw`(function(){
          try { document.cookie; } catch (e) {
            var jar = Object.create(null);
            try {
              Object.defineProperty(document, 'cookie', {
                configurable: true,
                get: function () {
                  return Object.keys(jar).map(function (key) {
                    return key + '=' + jar[key];
                  }).join('; ');
                },
                set: function (value) {
                  var parts = String(value).split(';');
                  var pair = parts[0];
                  var index = pair.indexOf('=');
                  if (index <= 0) return;
                  var key = pair.slice(0, index).trim();
                  var val = pair.slice(index + 1).trim();
                  var expired = parts.slice(1).some(function (part) {
                    part = part.trim();
                    if (/^max-age\s*=\s*0(?:\s|$)/i.test(part)) return true;
                    if (/^expires\s*=/i.test(part)) {
                      var when = Date.parse(part.slice(part.indexOf('=') + 1));
                      return Number.isFinite(when) && when <= Date.now();
                    }
                    return false;
                  });
                  if (expired) delete jar[key];
                  else jar[key] = val;
                }
              });
            } catch (_) {}
          }
          ['localStorage', 'sessionStorage'].forEach(function (name) {
            try {
              // Probe the native API as well as its getter. Some WebViews
              // expose the property but still reject its methods.
              window[name].getItem('__mx_ad_storage_probe__');
            } catch (e) {
              var values = Object.create(null);
              var memory = {
                getItem: function (key) {
                  key = String(key);
                  return Object.prototype.hasOwnProperty.call(values, key) ? values[key] : null;
                },
                setItem: function (key, value) { values[String(key)] = String(value); },
                removeItem: function (key) { delete values[String(key)]; },
                clear: function () { values = Object.create(null); },
                key: function (index) { return Object.keys(values)[index] || null; },
                get length() { return Object.keys(values).length; }
              };
              try {
                Object.defineProperty(window, name, { configurable: true, value: memory });
              } catch (_) {}
            }
          });
          window.__mxAdStorageShimInstalled = true;
        })();`;
        // Install the producer before invoke.js so synchronous creative
        // injection is observed. Iframes/images confirm on load; scripts and
        // empty wrapper elements never confirm a fill.
        const producer = `(function(){
          var sent=false;
          function post(){if(sent)return;sent=true;parent.postMessage({source:'minexus-adsterra',unitId:${unitJson}},'*');}
          function placeholder(value){var text=String(value||'').trim();return /^(?:advertisements?|ads?|sponsored|loading(?:\\s+ad(?:vertisement)?)?|ad\\s+loading|ad\\s+space|your\\s+ad(?:vertisement)?\\s+here|advertise\\s+here|ad\\s+goes\\s+here)$/i.test(text);}
          function meaningful(el){
            if(!el||el.nodeType!==1||/^(SCRIPT|STYLE|LINK|META|NOSCRIPT|TEMPLATE)$/.test(el.tagName))return false;
            var loaded=el.getAttribute('data-ad-loaded')==='1'||el.getAttribute('data-mx-loaded')==='1';
            if(el.getAttribute('data-ad-content')==='1')return true;
            if(el.tagName==='IFRAME')return loaded;
            if(el.tagName==='IMG')return loaded||(el.complete&&el.naturalWidth>0);
            if(el.tagName==='VIDEO'||el.tagName==='AUDIO')return loaded||Number(el.readyState)>=2;
            if(el.tagName==='OBJECT'||el.tagName==='EMBED'||el.tagName==='CANVAS')return loaded;
            var direct=false;
            for(var i=0;i<el.childNodes.length;i++){
              var child=el.childNodes[i];
              if(child.nodeType===3){var text=String(child.textContent||'').trim();if(text&&!placeholder(text)){direct=true;break;}}
            }
            if(direct)return true;
            for(var j=0;j<el.children.length;j++){if(meaningful(el.children[j]))return true;}
            return false;
          }
          function notify(){if(sent||!document.body)return;var nodes=document.body.querySelectorAll('*');if(Array.prototype.some.call(nodes,meaningful))post();}
          function watch(node){
            if(!node||node.nodeType!==1)return;
            if(node.tagName==='IFRAME'&&node.getAttribute('data-mx-loaded')!=='1'){
              node.addEventListener('load',function(){node.setAttribute('data-mx-loaded','1');notify();},{once:true});
            }
            if((node.tagName==='IMG'||node.tagName==='VIDEO'||node.tagName==='AUDIO'||node.tagName==='OBJECT'||node.tagName==='EMBED')&&!node.getAttribute('data-ad-loaded')){
              node.addEventListener('load',function(){node.setAttribute('data-ad-loaded','1');notify();},{once:true});
              if(node.tagName==='VIDEO'||node.tagName==='AUDIO'){
                node.addEventListener('loadeddata',function(){node.setAttribute('data-ad-loaded','1');notify();},{once:true});
                node.addEventListener('canplay',function(){node.setAttribute('data-ad-loaded','1');notify();},{once:true});
              }
            }
            if(node.querySelectorAll)Array.prototype.forEach.call(node.querySelectorAll('iframe,img,video,audio,object,embed'),watch);
          }
          // Capture nested creative loads at the document, before Adsterra
          // inserts them. A target listener installed by a later MutationObserver
          // callback can miss an already-fired load and leave this banner pending.
          // Capture works for cross-origin frames too; no content inspection needed.
          document.addEventListener('load',function(event){
            var node=event.target;
            if(!node||node.nodeType!==1)return;
            if(node.tagName==='IFRAME')node.setAttribute('data-mx-loaded','1');
            else if(/^(IMG|VIDEO|AUDIO|OBJECT|EMBED)$/.test(node.tagName))node.setAttribute('data-ad-loaded','1');
            else return;
            notify();
          },true);
          if(window.MutationObserver){
            new MutationObserver(function(mutations){mutations.forEach(function(m){Array.prototype.forEach.call(m.addedNodes,watch);});notify();}).observe(document.documentElement,{childList:true,subtree:true});
          }
          Array.prototype.forEach.call(document.querySelectorAll('iframe,img,video,audio,object,embed'),watch);
          window.__mxAdsterraNotify=notify;notify();setTimeout(notify,500);setTimeout(notify,1500);
        })();`;
        // JSON encoding keeps the key inside this iframe's own atOptions
        // object; no value can escape into the parent or another banner unit.
        const srcdoc = `<!DOCTYPE html><html><head><style>html,body{margin:0;width:100%;height:100%;display:flex;align-items:center;justify-content:center;background:transparent;overflow:hidden}iframe{max-width:100%}</style><script type="text/javascript">${storageCompat}${closeTag}</head><body><script type="text/javascript">window.atOptions={key:${JSON.stringify(key)},format:'iframe',height:${height},width:${width},params:{}};${closeTag}<script type="text/javascript">${producer}${closeTag}<script type="text/javascript" data-cfasync="false" src="${ADSTERRA_BANNER_SCRIPT_BASE}${encodeURIComponent(key)}">${closeTag}<script type="text/javascript">window.__mxAdsterraNotify&&window.__mxAdsterraNotify();${closeTag}</body></html>`;
        const iframe = document.createElement('iframe');
        iframe.srcdoc = srcdoc;
        // The manager's observer owns lazy mounting. Once mounted, eager
        // loading prevents a hidden 1px probe from deadlocking the handshake.
        iframe.loading = 'eager';
        iframe.title = `Advertisement ${width}x${height}`;
        // Send the page URL as referrer (no-referrer-when-downgrade). Adsterra
        // selects and fills creatives per publisher domain; a stripped referrer
        // is a known cause of empty banners. Sandbox stays WITHOUT allow-same-origin.
        iframe.referrerPolicy = 'no-referrer-when-downgrade';
        iframe.dataset.adUnitId = unitId;
        iframe.setAttribute('data-adsterra-unit', unitId);
        // No allow-same-origin: ad code gets an opaque origin and cannot read
        // or write the host document or a sibling frame's globals.
        iframe.setAttribute('sandbox', 'allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms');
        iframe.style.cssText = `display:block;width:100%;max-width:${width}px;height:${height}px;border:none;overflow:hidden;margin:0 auto`;
        iframe.setAttribute('scrolling', 'no');
        this._clearFillMarkers(container);
        container.dataset.adRequestedSize = primarySize;
        container.dataset.bannerKey = key;
        container.dataset.bannerSize = size;
        container.dataset.adFormat = size;
        container.dataset.adRenderWidth = String(width);
        container.dataset.adRenderHeight = String(height);
        container.dataset.adUnitId = unitId;
        container.dataset.adConfirmation = 'handshake';
        delete container.dataset.adConfirmed;
        container.style.height = `${height}px`;
        container.style.minHeight = `${height}px`;
        const gridCard = typeof container.closest === 'function' ? container.closest('.ad-grid-card') : null;
        if (gridCard) {
          // The card keeps the POSTER ratio (2/3) — never the creative ratio.
          // Writing `aspect-ratio: 300/250` here was what stretched one grid
          // row and left the neighbouring poster cards misaligned.
          gridCard.style.aspectRatio = '2/3';
          gridCard.style.removeProperty('min-height');
        }
        iframe.onerror = () => this._logError(`adsterra-${width}x${height}`, 'iframe failed to load');
        container.innerHTML = '';
        container.classList.remove('mx-house-filled', 'ad-fill-failed');
        container.appendChild(iframe);
        container.style.display = 'flex';
        container.style.justifyContent = 'center';
        this._fitGridAd(container, width, height);
        this._setAdState(container, 'pending');
        this._managerMark(container);
        // _clearFillMarkers released the previous claim; reclaim this unit.
        this._claimAdsterraKey(container, key, size);
        if (!isRetry) {
          this._confirmOrRetry(
            container,
            `adsterra-${width}x${height}`,
            () => this.renderBanner(container, key, width, height, true),
            0
          );
        }
      } catch (e) { this._logError(`adsterra-${width}x${height}`, e); }
    },

    _scriptFailed(container, slotName, script) {
      if (!container || !container.isConnected) return;
      if (script) script.remove();
      delete container.dataset.adsterraLoaded;
      delete container.dataset.nativeLoaded;
      if (this._slotFormat(container) === 'customSlots') delete container.dataset.customSlotHtml;
      this._managerRelease(container);
      this._logError(slotName, 'script failed to load');
      // If the provider injected real content before failing, confirm that
      // content instead of replacing it with a fallback or an empty shell.
      if (this._slotFormat(container) !== 'adsterraBanners' && this._slotHasRenderableContent(container)) {
        this._confirmSlot(container, slotName);
        return;
      }
      if (!this._managerFail(container, 'script-error')) this._collapseFailedSlot(container, 'script-error');
    },

    renderDirectScript(container, scriptSrc, slotName, isRetry) {
      if (!container || !container.isConnected) return;
      const requiredToggle = container.id === 'adsterraSlotNative' || container.classList.contains('ad-banner-slot-native')
        ? 'adsterraNative' : 'customSlots';
      if (!this._isOn(requiredToggle)) { this._hideSlot(container); return; }
      if (this._inFullscreenOutside(container)) return;
      if (!this._managerAllows(container)) return;
      scriptSrc = this._forceHttps(this._extractScriptSrc(scriptSrc));
      if (!scriptSrc) {
        this._clearSlot(container);
        return;
      }
      const failureFormat = requiredToggle === 'adsterraNative' ? 'adsterraNative' : 'customSlots';
      const attemptedHtml = failureFormat === 'customSlots' ? String(this._customHtmlForSlot(container) || '') : '';
      const failureSignature = failureFormat === 'customSlots' ? attemptedHtml : scriptSrc;
      if (!container.classList.contains('mx-house-filled') &&
          this._slotFailureMatches(container, failureFormat, failureSignature)) {
        this._collapseFailedSlot(container);
        return;
      }
      container._mxAdSlotAttempt = { format: failureFormat, src: scriptSrc, html: attemptedHtml };
      if (requiredToggle === 'adsterraNative' && container.classList.contains('mx-house-filled') &&
          container.dataset.adHouseNative === scriptSrc) return;
      const claimOwner = requiredToggle === 'adsterraNative' ? this._nativeClaims.get(scriptSrc) : null;
      if (claimOwner && claimOwner !== container && claimOwner.isConnected) {
        // A native invoke URL represents one unit, not permission to execute
        // that unit in every rail. Reuse the banner fallback for other rails.
        this._releaseNativeClaim(container);
        this._clearFillMarkers(container);
        if (this._lastBannerKey && this._isOn('adsterraBanners')) {
          this.renderBanner(container, this._lastBannerKey, 320, 50);
        } else this._clearSlot(container);
        return;
      }
      if (requiredToggle === 'adsterraNative') {
        this._nativeClaims.forEach((owner, src) => {
          if (owner === container && src !== scriptSrc) this._nativeClaims.delete(src);
        });
        this._nativeClaims.set(scriptSrc, container);
      }
      if (!isRetry && container.dataset.adsterraLoaded === scriptSrc) return;
      try {
        container.classList.remove('ad-fill-failed', 'mx-house-filled');
        this._clearFillMarkers(container);
        container.innerHTML = '';
        const script = document.createElement('script');
        script.async = true;
        script.setAttribute('data-cfasync', 'false');
        script.src = scriptSrc;
        script.setAttribute('data-adsterra-native-script', slotName || 'native');
        script.onerror = () => this._scriptFailed(container, slotName, script);
        container.appendChild(script);
        container.classList.remove('ad-observing');
        container.dataset.adsterraLoaded = scriptSrc;
        if (requiredToggle === 'adsterraNative') container.dataset.nativeLoaded = scriptSrc;
        container.style.display = 'block';
        this._setAdState(container, 'pending');
        this._watchSlotContent(container);
        this._managerMark(container);
        if (this._confirmSlot(container, slotName)) return;
        if (!isRetry) {
          this._confirmOrRetry(
            container,
            slotName,
            () => this.renderDirectScript(container, scriptSrc, slotName, true),
            0
          );
        }
      } catch (e) { this._logError(slotName, e); }
    },

    loadSocialBar(scriptSrc) {
      scriptSrc = this._forceHttps(this._extractScriptSrc(scriptSrc));
      if (scriptSrc) this._lastSocialBarScriptSrc = scriptSrc;
      if (!this._isOn('adsterraSocialBar')) { this._removeSocialBar(); return; }
      if (!scriptSrc) { this._removeSocialBar(); return; }
      const existing = Array.from(document.querySelectorAll('script[data-adsterra-social-bar]'))
        .find(el => el.dataset.adsterraScriptSrc === scriptSrc);
      if (existing && this._socialBarLoaded) return;
      try {
        // One social-bar script sitewide. A changed src replaces the old tag;
        // repeated Firebase snapshots never stack another copy.
        document.querySelectorAll('script[data-adsterra-social-bar]').forEach(el => el.remove());
        this._socialBarLoaded = true;
        const script = document.createElement('script');
        script.async = true;
        script.src = scriptSrc;
        script.dataset.adsterraScriptSrc = scriptSrc;
        script.setAttribute('data-cfasync', 'false');
        script.setAttribute('data-adsterra-social-bar', 'true');
        script.onload = () => this._logLoadConfirmed('adsterra-social-bar');
        script.onerror = () => {
          script.remove();
          this._socialBarLoaded = false;
          this._logError('adsterra-social-bar', 'script failed to load');
        };
        document.body.appendChild(script);
      } catch (e) { this._socialBarLoaded = false; this._logError('adsterra-social-bar', e); }
    },

    _watchAdsterra() {
      if (!this._db) return;
      this._db.ref('app_config/adsterra').on('value', snap => {
        try {
          const cfg = snap.val() || {};
          if (this._adsterraRetrySignature(this._adsterraConfig) !== this._adsterraRetrySignature(cfg)) {
            // A real provider-config edit is an explicit retry signal. Identical
            // Firebase snapshots must not erase a failed-mount marker.
            this._clearSlotFailures();
          }
          this._adsterraConfig = cfg;
          this._adsterraConfigLoaded = true;
          this._syncAdsterraKeyRegistry(cfg);
          this._cacheAdsterraUnits(cfg);
          this._reapplyAll();

          const supportLink = document.getElementById('supportUsSmartlink');
          if (supportLink) {
            if (cfg.smartlinkUrl) { supportLink.href = cfg.smartlinkUrl; supportLink.style.display = 'inline-flex'; }
            else supportLink.style.display = 'none';
          }
        } catch (e) { this._logError('adsterra-config-listener', e); }
      }, err => this._logError('adsterra-firebase-read', err));
    },

    _renderBannerIfChanged(container, key, width, height) {
      if (!container) return;
      if (!this._isOn('adsterraBanners')) { this._hideSlot(container); return; }
      if (!this._managerAllows(container)) {
        // Watch-view cap / duplicate: collapse cleanly, show nothing broken.
        this._capSlot(container);
        return;
      }
      const cacheAttr = `bannerKey${width}x${height}`;
      const nextKey = key || '';
      const nextSize = `${width}x${height}`;
      const houseKey = container.dataset.adHouseKey || '';
      const houseSize = container.dataset.adHouseSize || '';
      if (container.classList.contains('mx-house-filled') && houseKey === nextKey &&
          houseSize === nextSize) return;
      const mountedKey = container.dataset.bannerKey || '';
      const mountedSize = container.dataset.bannerSize || '';
      const hasMountedUnit = !!container.querySelector('iframe, script');
      // renderBanner() clears the legacy bannerKey… cache markers while it
      // installs a frame. Use the canonical key/size for the actual guard so
      // an unchanged Firebase snapshot cannot reload a live creative.
      if (mountedKey === nextKey && mountedSize === nextSize && hasMountedUnit &&
          !container.dataset.adDisabled) {
        container.dataset[cacheAttr] = nextKey;
        return;
      }
      if (mountedKey || mountedSize || container.dataset[cacheAttr] !== nextKey) {
        this._clearRetryTimer(container);
        container.innerHTML = '';
        this._clearFillMarkers(container);
      }
      container.dataset[cacheAttr] = nextKey;
      this.renderBanner(container, nextKey, width, height);
    },

    _fillAllBannerSlots(key) {
      // Generic _syncSlot + AdSlotManager already own class banners. The
      // legacy helper remains only for pages without the manager.
      if (this._manager()) return;
      if (!key || !this._isOn('adsterraBanners')) return;
      document.querySelectorAll('.ad-banner-slot').forEach(el => {
        if (el.dataset.bannerKey === key) return;
        this._queueSlot(el);
      });
    },

    _fillAllNativeSlots(nativeScriptSrc, fallbackKey) {
      if (this._manager()) return;
      if (!this._isOn('adsterraNative')) return;
      if (!nativeScriptSrc && !fallbackKey) return;
      document.querySelectorAll('.ad-banner-slot-native').forEach(el => {
        if (nativeScriptSrc && el.dataset.nativeLoaded === nativeScriptSrc) return;
        if (!nativeScriptSrc && el.dataset.bannerKey === fallbackKey) return;
        this._queueSlot(el);
      });
    },

    _fillAll160x300Slots(key) {
      if (this._manager()) return;
      if (!key || !this._isOn('adsterraBanners')) return;
      document.querySelectorAll('.ad-banner-slot-160x300').forEach(el => {
        if (el.dataset.bannerKey === key) return;
        this._queueSlot(el);
      });
    },

    _fillAll300x250Slots(key) {
      if (this._manager()) return;
      if (!key || !this._isOn('adsterraBanners')) return;
      document.querySelectorAll('.ad-banner-slot-300x250').forEach(el => {
        if (el.dataset.bannerKey === key) return;
        this._queueSlot(el);
      });
    },

    _fillAll728x90Slots(key) {
      if (this._manager()) return;
      if (!key || !this._isOn('adsterraBanners')) return;
      document.querySelectorAll('.ad-banner-slot-728x90').forEach(el => {
        if (el.dataset.bannerKey === key) return;
        this._queueSlot(el);
      });
    },

    _observeNewBannerSlots() {
      // Manager present → its MutationObserver owns slot discovery too;
      // a second engine observer would double-register/scans per burst.
      if (this._manager()) return;
      let debounceTimer = null;
      const pendingNodes = new Set();
      const selector = '.ad-banner-slot, .ad-banner-slot-native, .ad-banner-slot-160x300, .ad-banner-slot-300x250, .ad-banner-slot-728x90';
      const extendedSelector = selector + ', .ad-banner-slot-970x250, .ad-banner-slot-300x600, .ad-banner-slot-336x280, [data-adslot], ' + FIXED_AD_SLOT_SELECTOR;

      const obs = new MutationObserver(mutationList => {
        for (const m of mutationList) {
          for (const node of m.addedNodes) {
            if (node.nodeType !== 1) continue;
            if (node.matches && node.matches(extendedSelector)) {
              pendingNodes.add(node);
            } else if (node.querySelectorAll) {
              const found = node.querySelectorAll(extendedSelector);
              for (let i = 0; i < found.length; i++) pendingNodes.add(found[i]);
            }
          }
        }
        if (!pendingNodes.size) return;
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          const batch = Array.from(pendingNodes);
          pendingNodes.clear();
          for (const el of batch) {
            if (!el.isConnected) continue;
            // Manager present → registration only (its observer mounts);
            // _queueSlot already encodes that delegation.
            this._queueSlot(el);
          }
        }, 180);
      });

      obs.observe(document.body, { childList: true, subtree: true });
    },

    /* ---- CUSTOM AD SLOTS ---- */
    _applyCustomSlot(el, slotId, html) {
      if (!el) return;
      if (!this._isOn('customSlots')) { this._hideSlot(el); return; }
      html = String(html || '');
      const wasDisabled = el.dataset.adDisabled === '1';
      if (wasDisabled) this._enableSlot(el);
      const retryableScriptWait = !!(el._mxCustomScriptWait && Array.from(el._mxCustomScriptWait).some(url => {
        const owner = this._customScriptClaims.get(url);
        return !owner || !owner.isConnected || owner === el;
      }));
      if (el.classList.contains('mx-house-filled') && el.dataset.adHouseCustom === html && !retryableScriptWait) return;
      if (!el.classList.contains('mx-house-filled') &&
          this._slotFailureMatches(el, 'customSlots', html)) {
        this._collapseFailedSlot(el);
        return;
      }
      if (el.dataset.customSlotHtml === html && el.childNodes.length && !wasDisabled && !retryableScriptWait &&
          !el.classList.contains('mx-house-filled') && !el.classList.contains('ad-fill-failed')) {
        // Do not execute unchanged markup again, but restore the intended
        // layout after another config/toggle synchronization pass.
        if (!el.classList.contains('mx-ad-watch-capped')) el.style.display = 'flex';
        return;
      }
      el._mxAdSlotAttempt = { format: 'customSlots', html };
      this._clearRetryTimer(el);
      if (!html.trim()) { this._clearSlot(el); return; }
      this._enableSlot(el);
      if (!this._managerAllows(el)) {
        this._capSlot(el);
        return;
      }
      this._releaseNativeClaim(el);
      el._mxCustomScriptWait = new Set();
      el.dataset.customSlotHtml = html;
      el.innerHTML = html;
      el.classList.remove('mx-house-filled', 'ad-fill-failed', 'ad-observing');
      el.style.display = 'flex';
      const seenScriptUrls = new Set();
      el.querySelectorAll('script').forEach(oldScript => {
        if (oldScript.hasAttribute('src') && !this._safeCustomScriptUrl(oldScript.getAttribute('src'))) {
          oldScript.remove();
          return;
        }
        const newScript = document.createElement('script');
        [...oldScript.attributes].forEach(attr => {
          const value = attr.name.toLowerCase() === 'src' ? this._safeCustomScriptUrl(attr.value) : attr.value;
          newScript.setAttribute(attr.name, value);
        });
        newScript.textContent = oldScript.textContent;
        newScript.onerror = () => this._scriptFailed(el, slotId, newScript);
        const scriptUrl = newScript.src || newScript.getAttribute('src') || '';
        if (scriptUrl && seenScriptUrls.has(scriptUrl)) { oldScript.remove(); return; }
        if (scriptUrl) seenScriptUrls.add(scriptUrl);
        const owner = scriptUrl ? this._customScriptClaims.get(scriptUrl) : null;
        if (owner && owner !== el && owner.isConnected) {
          // Check before insertion: replacing a script node starts execution
          // immediately, so removing it afterwards is too late. Remember the
          // URL so a later release/configuration pass can retry this slot.
          el._mxCustomScriptWait.add(scriptUrl);
          oldScript.remove();
        } else {
          oldScript.replaceWith(newScript);
          if (scriptUrl) {
            this._customScriptClaims.set(scriptUrl, el);
            el._mxCustomScriptWait.delete(scriptUrl);
          }
        }
      });
      this._setAdState(el, 'pending');
      this._watchSlotContent(el);
      this._managerMark(el);
      // Static/custom DOM is confirmation immediately. Script-only embeds
      // remain pending until their injected content is actually observable.
      if (this._confirmSlot(el, slotId)) return;
      this._confirmOrRetry(el, slotId, null, 0);
    },

    _additionalCustomRecords() {
      const slots = this._lastCustomSlots || {};
      const raw = slots.custom;
      if (!raw || typeof raw !== 'object') return [];
      const entries = Array.isArray(raw)
        ? raw.map((rec, i) => [rec && (rec.key || rec.id || rec.slotId) || `custom-${i + 1}`, rec])
        : Object.entries(raw);
      return entries.map(([key, value]) => {
        const rec = value && typeof value === 'object' ? value : { html: String(value || '') };
        const width = rec.width == null || rec.width === '' ? 0 : Number(rec.width);
        const height = rec.height == null || rec.height === '' ? 0 : Number(rec.height);
        if (!Number.isFinite(width) || !Number.isFinite(height) ||
            width < 0 || width > 1200 || height < 0 || height > 1200) return null;
        return {
          key: String(key || '').trim().toLowerCase(),
          html: String(rec.html || ''),
          target: ['home', 'studios', 'player', 'body'].includes(rec.target) ? rec.target : 'body',
          width,
          height
        };
      }).filter(rec => rec && /^[a-z0-9][a-z0-9_-]{1,79}$/.test(rec.key) &&
        !CUSTOM_SLOT_KEYS.has(rec.key) && rec.html.trim());
    },

    _customSlotTarget(rec) {
      const targets = {
        home: document.getElementById('mxHomeStudiosSection') || document.getElementById('viewHome'),
        studios: document.getElementById('viewStudios'),
        player: document.getElementById('viewPlayer'),
        body: document.body
      };
      return targets[rec.target] || document.body || null;
    },

    _findCustomSlotElement(key) {
      const wanted = String(key || '').trim().toLowerCase();
      if (!wanted) return null;
      const matches = el => {
        if (!this._isAdSlotElement(el)) return false;
        const id = String(el.id || '').toLowerCase();
        const dataKey = String(el.dataset.adslot || '').toLowerCase();
        const fixedId = CUSTOM_SLOT_IDS.some(fixed => fixed.toLowerCase() === id);
        // Do not let an arbitrary element with a colliding ID become an ad
        // container. Dynamic elements always carry data-adslot as well.
        return (!!dataKey && dataKey === wanted) ||
          (fixedId && id === wanted) ||
          (el.dataset.mxDynamicCustom === '1' && id === wanted);
      };
      const exact = document.getElementById(key);
      if (matches(exact)) return exact;
      // Admin keys are normalized for identity, while older RTDB records and
      // hand-authored markup may use different casing. Never interpolate a
      // key into a selector: compare the normalized values instead.
      const candidates = document.querySelectorAll('[data-adslot], [id]');
      for (let i = 0; i < candidates.length; i++) {
        if (matches(candidates[i])) return candidates[i];
      }
      return null;
    },

    _applyCustomSlotLayout(el, rec) {
      if (!el) return;
      el.style.width = '100%';
      el.style.maxWidth = rec.width ? `${rec.width}px` : '100%';
      el.style.margin = '12px auto';
      el.style.minHeight = rec.height ? `${rec.height}px` : '66px';
      if (rec.width && rec.height) el.style.aspectRatio = `${rec.width}/${rec.height}`;
      else el.style.removeProperty('aspect-ratio');
      if (rec.width) el.dataset.adWidth = String(rec.width);
      else delete el.dataset.adWidth;
      if (rec.height) el.dataset.adHeight = String(rec.height);
      else delete el.dataset.adHeight;
    },

    _ensureCustomSlotElement(rec) {
      const existing = this._findCustomSlotElement(rec.key);
      const target = this._customSlotTarget(rec);
      if (existing) {
        // Fixed/admin-authored markup keeps its original placement. Only an
        // element created by this engine may be moved when Admin changes the
        // record's target or dimensions.
        if (existing.dataset.mxDynamicCustom === '1') {
          this._dynamicCustomSlotIds.add(rec.key);
          this._dynamicCustomSlotElements.set(rec.key, existing);
          if (!target) {
            this._hideSlot(existing);
            const manager = this._manager();
            if (manager && typeof manager.unregister === 'function') {
              try { manager.unregister(existing); } catch (_) {}
            }
            existing.remove();
            this._dynamicCustomSlotIds.delete(rec.key);
            this._dynamicCustomSlotElements.delete(rec.key);
            return null;
          }
          if (existing.parentNode !== target) target.appendChild(existing);
          this._applyCustomSlotLayout(existing, rec);
        }
        return existing;
      }
      if (!target) return null;
      const el = document.createElement('div');
      el.id = rec.key;
      el.className = 'ad-slot ad-custom-slot';
      el.dataset.adslot = rec.key;
      el.dataset.mxDynamicCustom = '1';
      this._applyCustomSlotLayout(el, rec);
      target.appendChild(el);
      this._dynamicCustomSlotIds.add(rec.key);
      this._dynamicCustomSlotElements.set(rec.key, el);
      const manager = this._manager();
      if (manager && typeof manager.register === 'function') {
        try { manager.register(el); } catch (_) {}
      }
      return el;
    },

    _syncCustomSlots() {
      if (!this._isOn('customSlots')) { this._hideCustomSlots(); return; }
      const active = new Set();
      CUSTOM_SLOT_IDS.forEach(id => {
        // Do not resolve an Admin textarea/form with the same fixed ID.
        const el = this._adSlotElements().find(candidate => candidate.id === id);
        if (!el) return;
        active.add(id);
        this._syncSlot(el);
      });
      this._additionalCustomRecords().forEach(rec => {
        active.add(rec.key);
        const el = this._ensureCustomSlotElement(rec);
        if (el) this._syncSlot(el);
      });
      // Remove only elements created by this engine. Fixed/admin-authored
      // markup is hidden, never deleted from the page.
      this._dynamicCustomSlotIds.forEach(key => {
        if (active.has(key)) return;
        // Keep the element reference, not just its normalized ID: a key/target
        // edit must not leave the old node behind or remove a different node
        // that happens to reuse the ID later.
        const el = this._dynamicCustomSlotElements.get(key) || this._findCustomSlotElement(key);
        if (el && el.dataset.mxDynamicCustom === '1') {
          this._hideSlot(el);
          const manager = this._manager();
          if (manager && typeof manager.unregister === 'function') {
            try { manager.unregister(el); } catch (_) {}
          }
          el.remove();
        }
        this._dynamicCustomSlotIds.delete(key);
        this._dynamicCustomSlotElements.delete(key);
      });
    },

    _resumeAfterFullscreen() {
      try {
        if (document.fullscreenElement || document.webkitFullscreenElement) return;
        this._adSlotElements().forEach(el => {
          el.classList.remove('mx-ad-watch-capped');
          // The manager has already recycled slots outside fullscreen. Do not
          // erase the identity/confirmation of a live mount that stayed in the
          // fullscreen view; only empty slots need their markers reset.
          const hasLiveMount = el.classList.contains('mx-house-filled') ||
            !!el.querySelector('iframe, script') ||
            (el.dataset.adState === 'filled' && this._slotHasRenderableContent(el));
          if (!hasLiveMount) {
            this._clearFillMarkers(el);
            ['adHouseKey', 'adHouseSize', 'adHouseNative', 'adHouseCustom'].forEach(key => delete el.dataset[key]);
          }
        });
        this._reapplyAll();
      } catch (_) {}
    },

    _watchCustomSlots() {
      if (!this._db) return;
      this._db.ref('app_config/ad_slots').on('value', snap => {
        try {
          // Cache while off as well; toggling Custom Slots back on must use
          // the latest records rather than waiting for another DB write.
          this._lastCustomSlots = snap.val() || {};
          this._reapplyAll();
        } catch (e) { this._logError('custom-slots-listener', e); }
      }, err => this._logError('custom-slots-firebase-read', err));
    }
  };

  document.addEventListener('minexus:adblock-detected', () => {
    console.info('[AdsEngine] Ad-blocker detected — some ad slots may not display.');
  });

  window.MinexusAdsEngine = AdsEngine;
})();
