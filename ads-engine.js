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

  const AdsEngine = {
    _db: null,
    _adBlockDetected: false,
    _loadedMonetagZones: new Set(),
    _socialBarLoaded: false,
    _toggles: {},
    _lastBannerKey: null,
    _last468x60Key: null,
    _lastCustomSlots: null,
    _lastNativeScriptSrc: null,
    _last160x300Key: null,
    _last300x250Key: null,
    _last728x90Key: null,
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

    _clearSlot(el) {
      if (!el) return;
      this._managerRelease(el);
      this._clearRetryTimer(el);
      el.innerHTML = '';
      // CLS-safe: do NOT collapse the shell. The fixed-height slot stays
      // reserved (cinema-grade.css shows the Sponsored placeholder) so a
      // late fill never shifts cards/footer. Admin toggle-OFF uses the
      // explicit _hideSlot() below instead.
      el.style.removeProperty('display');
      el.classList.remove('ad-banner-visible');
      el.classList.add('ad-empty');
      delete el.dataset.bannerKey;
      delete el.dataset.nativeLoaded;
      delete el.dataset.adsterraLoaded;
      delete el.dataset.adQueued;
    },

    _hideSlot(el) {
      // Admin toggle OFF: fully remove the shell (deliberate layout change).
      if (!el) return;
      this._managerRelease(el);
      this._clearRetryTimer(el);
      el.innerHTML = '';
      el.style.display = 'none';
      el.classList.remove('ad-banner-visible', 'ad-empty');
      delete el.dataset.bannerKey;
      delete el.dataset.nativeLoaded;
      delete el.dataset.adsterraLoaded;
      delete el.dataset.adQueued;
    },

    _queueSlot(el) {
      if (!el || !el.isConnected) return;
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

      // Skip slots inside hidden tabs/views until that view actually opens
      if (el.offsetParent === null) {
        if (this._io) {
          el.dataset.adQueued = '1';
          this._io.observe(el);
        }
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
      if (!this._isOn('monetag')) this._hideAllMonetag();
      if (!this._isOn('adsterraBanners')) {
        ['adsterraSlot320x50', 'adsterraSlot468x60', 'adsterraSlot160x300'].forEach(id => {
          const el = document.getElementById(id);
          if (el) {
            this._clearRetryTimer(el);
            el.innerHTML = '';
            el.style.display = 'none';
            delete el.dataset.bannerKey320x50;
            delete el.dataset.bannerKey468x60;
            delete el.dataset.bannerKey160x300;
          }
        });
        document.querySelectorAll('.ad-banner-slot, .ad-banner-slot-160x300, .ad-banner-slot-300x250, .ad-banner-slot-728x90').forEach(el => {
          this._hideSlot(el);
          this._activeInlineSlots.delete(el);
        });
      } else {
        if (this._lastBannerKey) this._fillAllBannerSlots(this._lastBannerKey);
        if (this._last160x300Key) this._fillAll160x300Slots(this._last160x300Key);
        if (this._last300x250Key) this._fillAll300x250Slots(this._last300x250Key);
        if (this._last728x90Key) this._fillAll728x90Slots(this._last728x90Key);
      }
      if (!this._isOn('adsterraNative')) {
        const el = document.getElementById('adsterraSlotNative');
        if (el) {
          this._clearRetryTimer(el);
          el.innerHTML = '';
          el.style.display = 'none';
          delete el.dataset.adsterraLoaded;
        }
        document.querySelectorAll('.ad-banner-slot-native').forEach(el2 => {
          this._hideSlot(el2);
          this._activeInlineSlots.delete(el2);
        });
      } else if (this._lastNativeScriptSrc || this._lastBannerKey) {
        this._fillAllNativeSlots(this._lastNativeScriptSrc, this._lastBannerKey);
      }
      if (!this._isOn('adsterraSocialBar')) this._removeSocialBar();
      if (!this._isOn('customSlots')) this._hideCustomSlots();
    },

    _hideAllMonetag() {
      document.querySelectorAll('[data-monetag-raw]').forEach(el => el.remove());
      document.querySelectorAll('script[data-monetag-zone]').forEach(el => el.remove());
      this._loadedMonetagZones.clear();
    },

    _removeSocialBar() {
      document.querySelectorAll('script[data-adsterra-social-bar]').forEach(el => el.remove());
      document.querySelectorAll('[id*="social-bar" i], [class*="social-bar" i]').forEach(el => el.remove());
      this._socialBarLoaded = false;
    },

    _hideCustomSlots() {
      ['adSlotHomeTop', 'adSlotHomeMid', 'adSlotPlayer', 'adSlotPolicyPage'].forEach(slotId => {
        const el = document.getElementById(slotId);
        if (el) {
          this._clearRetryTimer(el);
          el.innerHTML = '';
          el.style.display = 'none';
          delete el.dataset.customSlotHtml;
        }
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
        if (!container.isConnected || container.offsetParent === null || this._adBlockDetected) return;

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
          hasContent = !!(container.querySelector('ins, .native-ad-wrapper') || container.children.length > 0);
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
          container.querySelectorAll('iframe').forEach(f => f.remove());
          container.classList.add('ad-fill-failed');
          container.classList.remove('ad-banner-visible');
          try {
            document.dispatchEvent(new CustomEvent('minexus:ad-slot-failed', {
              detail: { slot: slotName, reason: 'timeout', timeoutMs: SLOT_TIMEOUT_MS, el: container }
            }));
          } catch (_) {}
          this._managerFail(container, 'timeout');
          // Manager absent (policy pages): collapse the failed slot cleanly
          // rather than leaving an empty reserved box on screen.
          if (!this._manager() && (container.classList.contains('ad-slot-adsterra') || container.classList.contains('ad-slot'))) {
            container.style.display = 'none';
          }
        }
      }, graceMs);
    },

    _forceHttps(url) {
      if (!url || typeof url !== 'string') return '';
      return url.trim().replace(/^http:\/\//i, 'https://').replace(/^\/\//, 'https://');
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
      if (!zoneId || this._loadedMonetagZones.has(zoneId)) return;
      try {
        this._loadedMonetagZones.add(zoneId);
        const script = document.createElement('script');
        script.src = 'https://libtl.com/sdk.js';
        script.async = true;
        script.dataset.zone = zoneId;
        script.dataset.monetagZone = zoneId;
        script.dataset.monetagKind = kind;
        script.setAttribute('data-cfasync', 'false');
        script.onerror = () => this._logError(`monetag-${kind}`, 'script failed to load');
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
          const newScript = document.createElement('script');
          [...oldScript.attributes].forEach(attr => {
            const val = attr.name.toLowerCase() === 'src' ? this._forceHttps(attr.value) : attr.value;
            newScript.setAttribute(attr.name, val);
          });
          newScript.textContent = oldScript.textContent;
          newScript.onerror = () => this._logError(`monetag-${kind}-raw`, 'raw script failed to load');
          oldScript.replaceWith(newScript);
        });
      } catch (e) { this._logError(`monetag-${kind}-raw`, e); }
    },

    _watchMonetag() {
      if (!this._db) return;
      this._db.ref('app_config/monetag').on('value', snap => {
        try {
          if (!this._isOn('monetag')) return;
          const cfg = snap.val() || {};
          const vignetteZone = cfg.vignetteZone || (cfg.vignetteRaw ? '' : '11656016');
          const ippZone = cfg.ippZone || (cfg.ippRaw ? '' : '11656097');
          if (cfg.vignetteRaw) this._loadMonetagRaw(cfg.vignetteRaw, 'vignette');
          else this._loadMonetagScript(vignetteZone, 'vignette');
          if (cfg.ippRaw) this._loadMonetagRaw(cfg.ippRaw, 'ipp');
          else this._loadMonetagScript(ippZone, 'ipp');
        } catch (e) { this._logError('monetag-config-listener', e); }
      }, err => this._logError('monetag-firebase-read', err));
    },

    /* ---- ADSTERRA ---- */
    renderBanner(container, key, width, height, isRetry) {
      if (!container || !container.isConnected) return;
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
        const srcdoc = `<!DOCTYPE html><html><head><style>body{margin:0;display:flex;align-items:center;justify-content:center;background:transparent;overflow:hidden}</style></head><body><script type="text/javascript">atOptions={'key':'${key}','format':'iframe','height':${height},'width':${width},'params':{}};${closeTag}<script type="text/javascript" src="//www.highperformanceformat.com/${key}/invoke.js">${closeTag}</body></html>`;
        const iframe = document.createElement('iframe');
        iframe.srcdoc = srcdoc;
        iframe.loading = 'lazy';
        iframe.style.cssText = `width:${width}px;height:${height}px;border:none;overflow:hidden;max-width:100%`;
        iframe.setAttribute('scrolling', 'no');
        iframe.onerror = () => this._logError(`adsterra-${width}x${height}`, 'iframe failed to load');
        container.innerHTML = '';
        container.appendChild(iframe);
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

    renderDirectScript(container, scriptSrc, slotName, isRetry) {
      if (!container || !container.isConnected) return;
      if (this._inFullscreenOutside(container)) return;
      if (!this._managerAllows(container)) return;
      scriptSrc = this._forceHttps(this._extractScriptSrc(scriptSrc));
      if (!scriptSrc) {
        this._clearRetryTimer(container);
        this._managerRelease(container);
        container.style.display = 'none';
        return;
      }
      if (!isRetry && container.dataset.adsterraLoaded === scriptSrc) return;
      try {
        container.classList.remove('ad-fill-failed');
        container.innerHTML = '';
        const script = document.createElement('script');
        script.async = true;
        script.setAttribute('data-cfasync', 'false');
        script.src = scriptSrc;
        script.onerror = () => this._logError(slotName, 'script failed to load');
        container.appendChild(script);
        this._managerMark(container);
        container.dataset.adsterraLoaded = scriptSrc;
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
      if (!scriptSrc || this._socialBarLoaded) return;
      try {
        // Dedupe: drop any older social-bar script so a config refresh can
        // never stack duplicates.
        document.querySelectorAll('script[data-adsterra-social-bar]').forEach(el => el.remove());
        this._socialBarLoaded = true;
        const script = document.createElement('script');
        script.async = true;
        script.src = scriptSrc;
        script.setAttribute('data-cfasync', 'false');
        script.setAttribute('data-adsterra-social-bar', 'true');
        script.onload = () => this._logLoadConfirmed('adsterra-social-bar');
        script.onerror = () => {
          // Reset so a later config refresh can retry — previously the flag
          // stayed true forever after one failure ("0 ok / 1 err" wedged).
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
          this._lastBannerKey = cfg.key320x50 || null;
          this._last468x60Key = cfg.key468x60 || null;
          this._lastNativeScriptSrc = cfg.nativeScriptSrc || null;
          this._last160x300Key = cfg.key160x300 || null;
          this._last300x250Key = cfg.key300x250 || null;
          this._last728x90Key = cfg.key728x90 || null;

          if (this._isOn('adsterraBanners')) {
            this._renderBannerIfChanged(document.getElementById('adsterraSlot320x50'), cfg.key320x50, 320, 50);
            this._renderBannerIfChanged(document.getElementById('adsterraSlot468x60'), cfg.key468x60, 468, 60);
            this._renderBannerIfChanged(document.getElementById('adsterraSlot160x300'), cfg.key160x300, 160, 300);
            this._fillAllBannerSlots(this._lastBannerKey);
            this._fillAll160x300Slots(this._last160x300Key);
            this._fillAll300x250Slots(this._last300x250Key);
            this._fillAll728x90Slots(this._last728x90Key);
          }
          if (this._isOn('adsterraNative')) {
            this.renderDirectScript(document.getElementById('adsterraSlotNative'), cfg.nativeScriptSrc, 'adsterra-native');
            this._fillAllNativeSlots(this._lastNativeScriptSrc, this._lastBannerKey);
          }
          if (this._isOn('adsterraSocialBar')) this.loadSocialBar(cfg.socialBarScriptSrc);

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
      if (!this._managerAllows(container)) {
        // Watch-view cap / duplicate: collapse cleanly, show nothing broken.
        container.classList.add('mx-ad-watch-capped');
        container.style.display = 'none';
        return;
      }
      const cacheAttr = `bannerKey${width}x${height}`;
      if (container.dataset[cacheAttr] === (key || '')) return;
      container.dataset[cacheAttr] = key || '';
      this.renderBanner(container, key, width, height);
    },

    _fillAllBannerSlots(key) {
      if (!key || !this._isOn('adsterraBanners')) return;
      document.querySelectorAll('.ad-banner-slot').forEach(el => {
        if (el.dataset.bannerKey === key) return;
        this._queueSlot(el);
      });
    },

    _fillAllNativeSlots(nativeScriptSrc, fallbackKey) {
      if (!this._isOn('adsterraNative')) return;
      if (!nativeScriptSrc && !fallbackKey) return;
      document.querySelectorAll('.ad-banner-slot-native').forEach(el => {
        if (nativeScriptSrc && el.dataset.nativeLoaded === nativeScriptSrc) return;
        if (!nativeScriptSrc && el.dataset.bannerKey === fallbackKey) return;
        this._queueSlot(el);
      });
    },

    _fillAll160x300Slots(key) {
      if (!key || !this._isOn('adsterraBanners')) return;
      document.querySelectorAll('.ad-banner-slot-160x300').forEach(el => {
        if (el.dataset.bannerKey === key) return;
        this._queueSlot(el);
      });
    },

    _fillAll300x250Slots(key) {
      if (!key || !this._isOn('adsterraBanners')) return;
      document.querySelectorAll('.ad-banner-slot-300x250').forEach(el => {
        if (el.dataset.bannerKey === key) return;
        this._queueSlot(el);
      });
    },

    _fillAll728x90Slots(key) {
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

      const obs = new MutationObserver(mutationList => {
        for (const m of mutationList) {
          for (const node of m.addedNodes) {
            if (node.nodeType !== 1) continue;
            if (node.matches && node.matches(selector)) {
              pendingNodes.add(node);
            } else if (node.querySelectorAll) {
              const found = node.querySelectorAll(selector);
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
      if (!el || !this._isOn('customSlots')) return;
      html = html || '';
      if (el.dataset.customSlotHtml === html) return;
      el.dataset.customSlotHtml = html;
      if (html.trim() && !this._managerAllows(el)) {
        // Another below-player/top slot already owns this zone.
        el.classList.add('mx-ad-watch-capped');
        el.style.display = 'none';
        return;
      }
      if (html.trim()) {
        this._managerMark(el);
        el.innerHTML = html;
        el.style.display = 'flex';
        el.querySelectorAll('script').forEach(oldScript => {
          const newScript = document.createElement('script');
          [...oldScript.attributes].forEach(attr => newScript.setAttribute(attr.name, attr.value));
          newScript.textContent = oldScript.textContent;
          newScript.onerror = () => this._logError(slotId, 'custom slot script failed to load');
          oldScript.replaceWith(newScript);
        });
        this._confirmOrRetry(el, slotId, null, 0);
      } else {
        this._clearRetryTimer(el);
        this._managerRelease(el); // free the zone for the other below-player slot
        el.innerHTML = '';
        el.style.display = 'none';
      }
    },

    /* Fullscreen exit refill for by-id slots (AdSlotManager unmounted
       their iframes during fullscreen; class slots remount via its
       observer lane). Cache markers are cleared first so the normal
       "already filled" guards let the fresh mount through. */
    _resumeAfterFullscreen() {
      try {
        if (document.fullscreenElement || document.webkitFullscreenElement) return;
        if (this._isOn('adsterraBanners')) {
          const banners = [
            ['adsterraSlot320x50', this._lastBannerKey, 320, 50],
            ['adsterraSlot468x60', this._last468x60Key, 468, 60],
            ['adsterraSlot160x300', this._last160x300Key, 160, 300]
          ];
          banners.forEach(([id, key, w, h]) => {
            const el = document.getElementById(id);
            if (!el || !key) return;
            delete el.dataset[`bannerKey${w}x${h}`];
            el.classList.remove('mx-ad-watch-capped');
            this._renderBannerIfChanged(el, key, w, h);
          });
        }
        if (this._isOn('adsterraNative') && this._lastNativeScriptSrc) {
          const el = document.getElementById('adsterraSlotNative');
          if (el) {
            delete el.dataset.adsterraLoaded;
            this.renderDirectScript(el, this._lastNativeScriptSrc, 'adsterra-native');
          }
        }
        if (this._isOn('customSlots') && this._lastCustomSlots) {
          ['adSlotHomeTop', 'adSlotHomeMid', 'adSlotPlayer', 'adSlotPolicyPage'].forEach(slotId => {
            const el = document.getElementById(slotId);
            if (!el) return;
            delete el.dataset.customSlotHtml;
            el.classList.remove('mx-ad-watch-capped');
            this._applyCustomSlot(el, slotId, this._lastCustomSlots[slotId] || '');
          });
        }
      } catch (_) {}
    },

    _watchCustomSlots() {
      if (!this._db) return;
      this._db.ref('app_config/ad_slots').on('value', snap => {
        try {
          if (!this._isOn('customSlots')) return;
          const slots = snap.val() || {};
          this._lastCustomSlots = slots;
          ['adSlotHomeTop', 'adSlotHomeMid', 'adSlotPlayer', 'adSlotPolicyPage'].forEach(slotId => {
            const el = document.getElementById(slotId);
            if (!el) return;
            this._applyCustomSlot(el, slotId, slots[slotId] || '');
          });
        } catch (e) { this._logError('custom-slots-listener', e); }
      }, err => this._logError('custom-slots-firebase-read', err));
    }
  };

  document.addEventListener('minexus:adblock-detected', () => {
    console.info('[AdsEngine] Ad-blocker detected — some ad slots may not display.');
  });

  window.MinexusAdsEngine = AdsEngine;
})();
