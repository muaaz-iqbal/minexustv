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
  // Per-slot fill timeout: a slot that shows no real ad content within 4s
  // is handed to AdSlotManager.failSlot() (single house promo / clean
  // collapse) instead of keeping a broken/empty iframe alive.
  const SLOT_TIMEOUT_MS = 4000;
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
  const CUSTOM_SLOT_IDS = [
    'adSlotHomeTop', 'adSlotHomeMid', 'adSlotPlayer', 'adSlotPolicyPage',
    'adSlotStudioHeader', 'adSlotHomeFeedInline', 'adSlotPlayerModal'
  ];
  const CUSTOM_SLOT_KEYS = new Set(CUSTOM_SLOT_IDS.map(id => id.toLowerCase()));
  const BANNER_CLASS_SELECTOR = '.ad-banner-slot, .ad-banner-slot-160x300, .ad-banner-slot-300x250, .ad-banner-slot-728x90, .ad-banner-slot-970x250, .ad-banner-slot-300x600, .ad-banner-slot-336x280';
  const NATIVE_CLASS_SELECTOR = '.ad-banner-slot-native';

  const AdsEngine = {
    _db: null,
    _adBlockDetected: false,
    _loadedMonetagZones: new Set(),
    _nativeClaims: new Map(),
    _customScriptClaims: new Map(),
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

    init(databaseInstance) {
      if (this._initialized) return;
      this._initialized = true;
      this._db = databaseInstance;
      this._setupVisibilityObserver();
      this._detectAdBlocker();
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
      if (!el || el.dataset.adDisabled === '1' || !this._slotEnabled(el)) return false;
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
      const m = this._manager();
      if (m && typeof m.failSlot === 'function') { try { return m.failSlot(el, reason); } catch (_) { return false; } }
      return false;
    },
    _inFullscreenOutside(el) {
      try {
        const fs = document.fullscreenElement || document.webkitFullscreenElement;
        return !!(fs && el && !fs.contains(el));
      } catch (_) { return false; }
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

    _releaseNativeClaim(el) {
      if (!el) return;
      this._nativeClaims.forEach((owner, src) => {
        if (owner === el) this._nativeClaims.delete(src);
      });
      // Custom slots can also own a sitewide script URL. Releasing both
      // claim types here keeps manager recycle/unregister paths consistent.
      this._customScriptClaims.forEach((owner, src) => {
        if (owner === el) this._customScriptClaims.delete(src);
      });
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

    _clearFillMarkers(el) {
      if (!el || !el.dataset) return;
      delete el.dataset.bannerKey;
      delete el.dataset.nativeLoaded;
      delete el.dataset.adsterraLoaded;
      delete el.dataset.adQueued;
      delete el.dataset.customSlotHtml;
      Object.keys(el.dataset).forEach(key => {
        if (key.indexOf('bannerKey') === 0) delete el.dataset[key];
      });
      el._adHydratedKey = '';
      el._adHydratedAt = 0;
    },

    _clearSlot(el) {
      if (!el) return;
      this._managerRelease(el);
      this._activeInlineSlots.delete(el);
      this._releaseNativeClaim(el);
      this._clearRetryTimer(el);
      el.innerHTML = '';
      // Recycling keeps the reserved shell for zero CLS. An explicit admin
      // toggle-off uses _hideSlot(), which also marks the slot disabled.
      el.style.removeProperty('display');
      el.style.removeProperty('visibility');
      el.classList.remove('ad-banner-visible', 'mx-house-filled', 'ad-observing');
      el.classList.add('ad-empty');
      this._clearFillMarkers(el);
    },

    _slotFormat(el) {
      if (!el) return '';
      if (el.id === 'adsterraSlotNative' || el.classList.contains('ad-banner-slot-native')) return 'adsterraNative';
      if ((el.id && el.id.indexOf('adsterraSlot') === 0) || el.classList.contains('ad-banner-slot') ||
          /^ad-banner-slot-\d+x\d+$/.test(Array.from(el.classList).find(c => /^ad-banner-slot-\d+x\d+$/.test(c)) || '')) return 'adsterraBanners';
      return 'customSlots';
    },

    _slotEnabled(el) {
      return !!el && this._isOn(this._slotFormat(el));
    },

    _enableSlot(el) {
      if (!el) return;
      delete el.dataset.adDisabled;
      el.style.removeProperty('display');
      el.classList.remove('mx-ad-watch-capped');
    },

    _hideSlot(el) {
      // Admin toggle OFF: remove executable content and release the manager
      // slot. The disabled marker prevents its observer from mounting a house
      // promo or an iframe while the format is switched off.
      if (!el) return;
      this._managerRelease(el);
      this._releaseNativeClaim(el);
      this._clearRetryTimer(el);
      el.innerHTML = '';
      el.style.display = 'none';
      el.style.removeProperty('visibility');
      el.dataset.adDisabled = '1';
      el.classList.remove('ad-banner-visible', 'ad-empty', 'mx-house-filled', 'ad-observing');
      this._clearFillMarkers(el);
      this._activeInlineSlots.delete(el);
    },

    _prepareSlotForObservation(el) {
      if (!el || el.dataset.adDisabled === '1' || !this._slotEnabled(el)) return;
      const isClassBanner = el.classList.contains('ad-banner-slot') ||
        el.classList.contains('ad-banner-slot-native') ||
        Array.from(el.classList).some(name => /^ad-banner-slot-\d+x\d+$/.test(name));
      if (!isClassBanner) return;
      const format = this._slotFormat(el);
      let configured = false;
      if (format === 'adsterraBanners') {
        const unit = this._bannerFormatFor(el);
        configured = !!(unit && unit.key);
      } else if (format === 'adsterraNative') {
        configured = !!(this._lastNativeScriptSrc || this._lastBannerKey);
      } else {
        configured = !!this._customHtmlForSlot(el);
      }
      if (!configured) return;
      // display:flex + visibility:hidden gives IntersectionObserver a real
      // layout box without painting an empty/CLS-shifting advertisement.
      el.classList.add('ad-observing');
      if (el.style.display === 'none') el.style.removeProperty('display');
    },

    _queueSlot(el) {
      if (!el || !el.isConnected || el.dataset.adDisabled === '1' || !this._slotEnabled(el)) return;
      this._prepareSlotForObservation(el);
      // Manager present → it registers + lazy-loads via its own observer;
      // never start a parallel engine mount for the same slot.
      const m = this._manager();
      if (m && typeof m.register === 'function') { try { m.register(el); } catch (_) {} return; }
      if (el.dataset.adQueued === '1') return;
      el.dataset.adQueued = '1';
      if (this._io) {
        this._io.observe(el);
      } else {
        this._hydrateSlot(el);
      }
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

      // Custom embeds use the same manager lifecycle as banners. This branch
      // is what restores a dynamic slot after its off-screen recycle.
      if (this._slotFormat(el) === 'customSlots') {
        const html = this._customHtmlForSlot(el);
        if (!html || !html.trim()) { this._hideSlot(el); return; }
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
        if (!bannerUnit.key) { this._hideSlot(el); return; }
        if (el.dataset.bannerKey === bannerUnit.key && el.dataset.bannerSize === `${bannerUnit.width}x${bannerUnit.height}` && el.querySelector('iframe')) return;
        if (!this._canHydrateInlineSlot(el)) return;
        this._enableSlot(el);
        el.dataset.bannerKey = bannerUnit.key;
        this._activeInlineSlots.add(el);
        this.renderBanner(el, bannerUnit.key, bannerUnit.width, bannerUnit.height);
        el.classList.remove('ad-empty'); el.classList.add('ad-banner-visible');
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
        if (!this._last160x300Key || !this._isOn('adsterraBanners')) return;
        if (el.dataset.bannerKey === this._last160x300Key) return;
        if (!this._canHydrateInlineSlot(el)) return;
        el.dataset.bannerKey = this._last160x300Key;
        this._activeInlineSlots.add(el);
        this.renderBanner(el, this._last160x300Key, 160, 300);
        el.classList.remove('ad-empty'); el.classList.add('ad-banner-visible');
        return;
      }

      if (el.classList.contains('ad-banner-slot-native')) {
        if (!this._isOn('adsterraNative')) return;
        if (this._lastNativeScriptSrc) {
          if (el.dataset.nativeLoaded === this._lastNativeScriptSrc) return;
          if (!this._canHydrateInlineSlot(el)) return;
          el.dataset.nativeLoaded = this._lastNativeScriptSrc;
          this._activeInlineSlots.add(el);
          this.renderDirectScript(el, this._lastNativeScriptSrc, 'ad-banner-slot-native');
          el.classList.remove('ad-empty'); el.classList.add('ad-banner-visible');
        } else if (this._lastBannerKey && this._isOn('adsterraBanners')) {
          if (el.dataset.bannerKey === this._lastBannerKey) return;
          if (!this._canHydrateInlineSlot(el)) return;
          el.dataset.bannerKey = this._lastBannerKey;
          this._activeInlineSlots.add(el);
          this.renderBanner(el, this._lastBannerKey, 320, 50);
          el.classList.remove('ad-empty'); el.classList.add('ad-banner-visible');
        }
        return;
      }

      if (el.classList.contains('ad-banner-slot-300x250')) {
        if (!this._last300x250Key || !this._isOn('adsterraBanners')) return;
        if (el.dataset.bannerKey === this._last300x250Key) return;
        if (!this._canHydrateInlineSlot(el)) return;
        el.dataset.bannerKey = this._last300x250Key;
        this._activeInlineSlots.add(el);
        this.renderBanner(el, this._last300x250Key, 300, 250);
        el.classList.remove('ad-empty'); el.classList.add('ad-banner-visible');
        return;
      }

      if (el.classList.contains('ad-banner-slot-728x90')) {
        if (!this._last728x90Key || !this._isOn('adsterraBanners')) return;
        if (el.dataset.bannerKey === this._last728x90Key) return;
        if (!this._canHydrateInlineSlot(el)) return;
        el.dataset.bannerKey = this._last728x90Key;
        this._activeInlineSlots.add(el);
        this.renderBanner(el, this._last728x90Key, 728, 90);
        el.classList.remove('ad-empty'); el.classList.add('ad-banner-visible');
        return;
      }

      if (el.classList.contains('ad-banner-slot')) {
        if (!this._lastBannerKey || !this._isOn('adsterraBanners')) return;
        if (el.dataset.bannerKey === this._lastBannerKey) return;
        if (!this._canHydrateInlineSlot(el)) return;
        el.dataset.bannerKey = this._lastBannerKey;
        this._activeInlineSlots.add(el);
        this.renderBanner(el, this._lastBannerKey, 320, 50);
        el.classList.remove('ad-empty'); el.classList.add('ad-banner-visible');
      }
    },

    _watchToggles() {
      if (!this._db) return;
      this._db.ref('app_config/adToggles').on('value', snap => {
        this._toggles = snap.val() || {};
        this._reapplyAll();
      }, err => this._logError('ad-toggles-firebase-read', err));
    },

    _isOn(key) {
      return this._toggles[key] !== false;
    },

    _reapplyAll() {
      // Every listener funnels through this one synchronization pass. In
      // particular, do not return early while a format is off: the latest
      // config must still be cached so switching it back on is instantaneous.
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

    _adSlotElements() {
      const found = new Set();
      document.querySelectorAll(BANNER_CLASS_SELECTOR + ', ' + NATIVE_CLASS_SELECTOR +
        ', [id^="adsterraSlot"], [id^="adSlot"], [data-adslot]').forEach(el => found.add(el));
      return Array.from(found);
    },

    _bannerFormatFor(el) {
      if (!el) return null;
      const fixed = {
        adsterraSlot320x50: '320x50', adsterraSlot468x60: '468x60',
        adsterraSlot160x300: '160x300'
      };
      let size = fixed[el.id] || '';
      if (!size) {
        const match = Array.from(el.classList).map(c => c.match(/^ad-banner-slot-(\d+x\d+)$/)).find(Boolean);
        size = match ? match[1] : (el.classList.contains('ad-banner-slot') ? '320x50' : '');
      }
      if (!size && el.dataset.adWidth && el.dataset.adHeight) size = `${el.dataset.adWidth}x${el.dataset.adHeight}`;
      if (!size) return null;

      const keyFor = (candidate) => {
        const format = BANNER_FORMATS[candidate] || BANNER_FORMATS['320x50'];
        return el.dataset.adKey || this._adsterraConfig[format.key] ||
          (candidate === '320x50' ? this._lastBannerKey : this[`_last${candidate}Key`]) || null;
      };
      const allowed = String(el.dataset.adFormats || '').split(',')
        .map(v => v.trim()).filter(v => BANNER_FORMATS[v]);
      if (allowed.length) {
        const available = Number(el.clientWidth) || Number(el.parentElement && el.parentElement.clientWidth) ||
          (typeof window !== 'undefined' ? Number(window.innerWidth) : 0) || 300;
        const candidates = allowed.map(candidate => ({ size: candidate, key: keyFor(candidate) }));
        const configured = candidates.filter(candidate => candidate.key);
        const fitting = configured.filter(candidate => {
          const format = BANNER_FORMATS[candidate.size];
          return available >= format.width || (format.width === 160 && available >= 120);
        });
        // A wide creative must never be cropped to fit a phone/rail. If no
        // configured format fits, return an unconfigured unit so the normal
        // synchronization path hides the shell until a suitable key arrives.
        if (configured.length && !fitting.length) return { size, key: null, width: 0, height: 0 };
        const pool = fitting.length ? fitting : candidates;
        const rotation = Number.isFinite(Number(el.dataset.adRotation)) ? Math.abs(Number(el.dataset.adRotation)) : 0;
        const selected = pool[rotation % pool.length] || candidates[0];
        size = selected.size;
      }
      const base = BANNER_FORMATS[size] || BANNER_FORMATS['320x50'];
      const width = Number(el.dataset.adWidth) || base.width;
      const height = Number(el.dataset.adHeight) || base.height;
      return { size, key: keyFor(size), width, height };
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
      if (!el || !el.isConnected) return;
      const format = this._slotFormat(el);
      if (!this._isOn(format)) { this._hideSlot(el); return; }
      if (format === 'adsterraBanners') {
        const unit = this._bannerFormatFor(el);
        if (!unit || !unit.key) { this._hideSlot(el); return; }
        this._enableSlot(el);
        if (el.id && el.id.indexOf('adsterraSlot') === 0) {
          this._renderBannerIfChanged(el, unit.key, unit.width, unit.height);
        } else {
          const classBanner = el.classList.contains('ad-banner-slot') ||
            Array.from(el.classList).some(name => /^ad-banner-slot-\d+x\d+$/.test(name));
          const mountedSize = el.dataset.bannerSize || '';
          const changed = classBanner && !!el.dataset.bannerKey &&
            (el.dataset.bannerKey !== unit.key || (mountedSize && mountedSize !== `${unit.width}x${unit.height}`));
          this._queueChangedSlot(el, changed);
        }
        return;
      }
      if (format === 'adsterraNative') {
        const src = this._lastNativeScriptSrc;
        const fallback = this._lastBannerKey;
        const currentNative = el.dataset.nativeLoaded || '';
        const currentBanner = el.dataset.bannerKey || '';
        if (!src) this._releaseNativeClaim(el);
        if (!src && !fallback) { this._hideSlot(el); return; }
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
          // Do not evict a working fallback on every snapshot while another
          // connected slot owns the native unit. Once that owner is gone (or
          // the native config changes), re-evaluate and hand off cleanly.
          const replaceNative = nativeChanged && (!src || canClaimNative || !!currentNative);
          const replaceBanner = !src && bannerChanged && !!(currentBanner || nextBanner);
          this._queueChangedSlot(el, hasContent && (replaceNative || replaceBanner));
        }
        return;
      }
      const html = this._customHtmlForSlot(el);
      if (!html || !html.trim()) { this._hideSlot(el); return; }
      this._applyCustomSlot(el, el.dataset.adslot || el.id, html);
    },

    _syncAdsterra() {
      const cfg = this._adsterraConfig || {};
      this._lastBannerKey = cfg.key320x50 || null;
      this._last468x60Key = cfg.key468x60 || null;
      this._lastNativeScriptSrc = cfg.nativeScriptSrc || null;
      this._last160x300Key = cfg.key160x300 || null;
      this._last300x250Key = cfg.key300x250 || null;
      this._last728x90Key = cfg.key728x90 || null;
      this._last970x250Key = cfg.key970x250 || null;
      this._last300x600Key = cfg.key300x600 || null;
      this._last336x280Key = cfg.key336x280 || null;
      this._lastSocialBarScriptSrc = cfg.socialBarScriptSrc || null;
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
      bait.className = 'adsbox ad-slot ad-banner adsbygoogle';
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
        // Blocked: swap to the single house promo instead of an empty box.
        if (!this._managerFail(container, 'adblock')) { /* manager absent: shell stays reserved */ }
        return;
      }
      attempt = attempt || 0;
      const maxAttempts = 1;
      const graceMs = SLOT_TIMEOUT_MS;

      this._clearRetryTimer(container);
      container._adRetryTimer = setTimeout(() => {
        container._adRetryTimer = null;
        if (!container.isConnected || container.offsetParent === null || this._adBlockDetected ||
            container.dataset.adDisabled === '1' || !this._slotEnabled(container)) return;

        const iframe = container.querySelector('iframe');
        let hasContent = false;
        if (iframe) {
          try {
            const doc = iframe.contentDocument || (iframe.contentWindow && iframe.contentWindow.document);
            const body = doc && doc.body;
            hasContent = !!(body && (body.scrollHeight > 5 || body.scrollWidth > 5) && body.children.length > 0);
          } catch (e) {
            hasContent = true;
          }
        } else {
          // A script tag alone is not proof that an ad rendered. Custom HTML
          // with real elements counts; script-only units wait for injected
          // content instead of being marked successful forever.
          hasContent = !!(container.querySelector('ins, .native-ad-wrapper') ||
            Array.from(container.children).some(child => child.tagName !== 'SCRIPT'));
        }

        if (hasContent) {
          this._logLoadConfirmed(slotName);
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
          container.classList.remove('ad-banner-visible');
          try {
            document.dispatchEvent(new CustomEvent('minexus:ad-slot-failed', {
              detail: { slot: slotName, reason: 'timeout', timeoutMs: SLOT_TIMEOUT_MS, el: container }
            }));
          } catch (_) {}
          this._managerFail(container, 'timeout');
          // Manager absent (policy pages): collapse the failed slot cleanly
          // rather than leaving an empty reserved box on screen. Also remove
          // the hidden-layout observation state so it cannot be stuck invisible.
          container.classList.remove('ad-observing');
          if (!this._manager()) container.style.display = 'none';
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
      if (!container || !container.isConnected) return;
      if (!this._isOn('adsterraBanners')) { this._hideSlot(container); return; }
      key = String(key || '').trim();
      if (!/^[a-zA-Z0-9_-]+$/.test(key)) {
        this._clearRetryTimer(container);
        this._managerRelease(container);
        container.style.display = 'none';
        return;
      }
      // Never stack nested iframes: a slot with an iframe already mounted
      // is left alone (the _confirmOrRetry path passes isRetry to replace).
      if (!isRetry && container.querySelector('iframe')) return;
      if (this._inFullscreenOutside(container)) return;
      if (!this._managerAllows(container)) return;
      if (!key) {
        this._clearRetryTimer(container);
        this._managerRelease(container);
        container.style.display = 'none';
        return;
      }
      try {
        const closeTag = '</scr' + 'ipt>';
        // JSON encoding keeps the key inside this iframe's own atOptions
        // object; no value can escape into the parent document or another
        // banner unit. HTTPS also avoids mixed-content console errors.
        const srcdoc = `<!DOCTYPE html><html><head><style>html,body{margin:0;width:100%;height:100%;display:flex;align-items:center;justify-content:center;background:transparent;overflow:hidden}iframe{max-width:100%}</style></head><body><script type="text/javascript">atOptions={key:${JSON.stringify(key)},format:'iframe',height:${Number(height)},width:${Number(width)},params:{}};${closeTag}<script type="text/javascript" src="https://www.highperformanceformat.com/${encodeURIComponent(key)}/invoke.js">${closeTag}</body></html>`;
        const iframe = document.createElement('iframe');
        iframe.srcdoc = srcdoc;
        iframe.loading = 'lazy';
        iframe.title = `Advertisement ${width}x${height}`;
        iframe.referrerPolicy = 'no-referrer';
        // srcdoc is same-origin with the parent by default. Do not grant
        // allow-same-origin to third-party ad code: scripts/popups still work,
        // while the ad document remains isolated from the host page.
        iframe.setAttribute('sandbox', 'allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms');
        iframe.style.cssText = `display:block;width:100%;max-width:${width}px;height:${height}px;border:none;overflow:hidden;margin:0 auto`;
        iframe.setAttribute('scrolling', 'no');
        container.dataset.bannerSize = `${width}x${height}`;
        const gridCard = typeof container.closest === 'function' ? container.closest('.ad-grid-card') : null;
        if (gridCard) {
          gridCard.style.aspectRatio = `${width}/${height}`;
          gridCard.style.minHeight = `${height + 12}px`;
        }
        container.style.height = `${height}px`;
        container.style.minHeight = `${height}px`;
        iframe.onerror = () => this._logError(`adsterra-${width}x${height}`, 'iframe failed to load');
        container.innerHTML = '';
        container.classList.remove('mx-house-filled', 'ad-fill-failed');
        container.appendChild(iframe);
        container.classList.remove('ad-observing');
        this._managerMark(container);
        container.style.display = 'flex';
        container.style.justifyContent = 'center';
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
      this._releaseNativeClaim(container);
      this._managerRelease(container);
      container.classList.remove('ad-banner-visible', 'ad-observing');
      this._logError(slotName, 'script failed to load');
      if (this._managerFail(container, 'script-error')) return;
      if (!this._manager() && !container.children.length) container.style.display = 'none';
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
        this._clearRetryTimer(container);
        this._managerRelease(container);
        container.style.display = 'none';
        return;
      }
      const claimOwner = requiredToggle === 'adsterraNative' ? this._nativeClaims.get(scriptSrc) : null;
      if (claimOwner && claimOwner !== container && claimOwner.isConnected) {
        // A native invoke URL represents one unit, not permission to execute
        // that unit in every rail. Reuse the banner fallback for other rails.
        this._clearFillMarkers(container);
        if (this._lastBannerKey && this._isOn('adsterraBanners')) {
          this.renderBanner(container, this._lastBannerKey, 320, 50);
        } else this._hideSlot(container);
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
        this._managerMark(container);
        container.dataset.adsterraLoaded = scriptSrc;
        if (requiredToggle === 'adsterraNative') container.dataset.nativeLoaded = scriptSrc;
        container.style.display = 'block';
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
          this._adsterraConfig = cfg;
          this._adsterraConfigLoaded = true;
          this._lastBannerKey = cfg.key320x50 || null;
          this._last468x60Key = cfg.key468x60 || null;
          this._lastNativeScriptSrc = cfg.nativeScriptSrc || null;
          this._last160x300Key = cfg.key160x300 || null;
          this._last300x250Key = cfg.key300x250 || null;
          this._last728x90Key = cfg.key728x90 || null;
          this._last970x250Key = cfg.key970x250 || null;
          this._last300x600Key = cfg.key300x600 || null;
          this._last336x280Key = cfg.key336x280 || null;
          this._lastSocialBarScriptSrc = cfg.socialBarScriptSrc || null;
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
        container.classList.add('mx-ad-watch-capped');
        container.style.display = 'none';
        return;
      }
      const cacheAttr = `bannerKey${width}x${height}`;
      const nextKey = key || '';
      if (container.dataset[cacheAttr] === nextKey && !container.dataset.adDisabled &&
          container.querySelector('iframe, script')) return;
      if (container.dataset[cacheAttr] !== nextKey) {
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
      const extendedSelector = selector + ', .ad-banner-slot-970x250, .ad-banner-slot-300x600, .ad-banner-slot-336x280, [data-adslot], [id^="adSlot"]';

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
      if (el.dataset.customSlotHtml === html && el.childNodes.length && !wasDisabled &&
          !el.classList.contains('mx-house-filled') && !el.classList.contains('ad-fill-failed')) {
        // Do not execute unchanged markup again, but restore the intended
        // layout after another config/toggle synchronization pass.
        if (!el.classList.contains('mx-ad-watch-capped')) el.style.display = 'flex';
        return;
      }
      this._clearRetryTimer(el);
      if (!html.trim()) { this._hideSlot(el); return; }
      this._enableSlot(el);
      if (!this._managerAllows(el)) {
        el.classList.add('mx-ad-watch-capped');
        el.style.display = 'none';
        return;
      }
      this._releaseNativeClaim(el);
      el.dataset.customSlotHtml = html;
      el.innerHTML = html;
      el.classList.remove('mx-house-filled', 'ad-fill-failed', 'ad-observing');
      el.style.display = 'flex';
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
        const owner = scriptUrl ? this._customScriptClaims.get(scriptUrl) : null;
        if (owner && owner !== el && owner.isConnected) {
          // Check before insertion: replacing a script node starts execution
          // immediately, so removing it afterwards is too late.
          oldScript.remove();
        } else {
          oldScript.replaceWith(newScript);
          if (scriptUrl) this._customScriptClaims.set(scriptUrl, el);
        }
      });
      this._managerMark(el);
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
        if (!el) return false;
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
        const el = document.getElementById(id);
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
          this._clearFillMarkers(el);
          el.classList.remove('mx-ad-watch-capped');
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
