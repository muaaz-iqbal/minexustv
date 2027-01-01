/* Mizanflix Cinema — new advertisement controller (2026-12-28)
 *
 * The previous srcdoc/atOptions engine and its separate slot manager are
 * intentionally not used here. This controller has one job: discover banner
 * slots, mount a real same-origin /ad-frame.html document, and confirm that
 * document's creative through a correlated postMessage.
 *
 * Legacy native, social-bar, Monetag and custom-HTML loaders are retired. They
 * are not loaded as a side effect of this file; banner units remain available
 * through the existing app_config/adsterra and adToggles records.
 */
(function (win, doc) {
  'use strict';

  var FORMATS = {
    '320x50': { key: 'key320x50', width: 320, height: 50 },
    '468x60': { key: 'key468x60', width: 468, height: 60 },
    '160x300': { key: 'key160x300', width: 160, height: 300 },
    '300x250': { key: 'key300x250', width: 300, height: 250 },
    '728x90': { key: 'key728x90', width: 728, height: 90 },
    '970x250': { key: 'key970x250', width: 970, height: 250 },
    '300x600': { key: 'key300x600', width: 300, height: 600 },
    '336x280': { key: 'key336x280', width: 336, height: 280 }
  };
  var SIZE_NAMES = Object.keys(FORMATS);
  var DENSITY = { low: 2, balanced: 4, high: 6, cinemasafe: 3 };
  var RETIRED_IDS = new Set([
    'adslotplayer', 'adslotplayermodal', 'adslotpolicypage', 'adslotstudioheader',
    'adslothometop', 'adslothomemid', 'adslothomefeedinline', 'adsterraslotnative'
  ]);
  var BOUNDARY_SELECTOR = '.ad-pair, .mx-ad-boundary, .ad-grid-card, .mx-studio-sponsored';
  var PROBE_PROPERTIES = [
    'display', 'visibility', 'pointer-events', 'height', 'min-height',
    'max-height', 'margin', 'padding', 'border', 'overflow'
  ];
  // Render layout is owned by the controller while a frame is mounted. Keep
  // a separate snapshot so a failed/off-screen frame can restore the page's
  // original sizing instead of leaving a creative-sized inline box behind.
  var LAYOUT_PROPERTIES = [
    'width', 'height', 'min-height', 'max-height', 'max-width', 'aspect-ratio',
    'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
    'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
    'transform', 'transform-origin', 'flex', 'animation'
  ];

  var SLOT_SELECTOR = [
    '.ad-banner-slot',
    SIZE_NAMES.map(function (size) { return '.ad-banner-slot-' + size; }).join(', '),
    '[id^="adsterraSlot"]'
  ].join(', ');

  function analyticsConsentGranted() {
    try { return win.localStorage.getItem('mx_analytics_consent') === 'granted'; }
    catch (_) { return false; }
  }
  function asObject(value) {
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  }
  function falsey(value) {
    return value === false || value === 'false' || value === 0 || value === '0';
  }
  function cleanKey(value) {
    var key = String(value || '').trim();
    return /^[a-zA-Z0-9_-]{8,128}$/.test(key) ? key : '';
  }
  function maskKey(value) {
    var key = String(value || '');
    return key.length > 10 ? key.slice(0, 4) + '…' + key.slice(-4) : key;
  }
  function randomToken() {
    try {
      if (win.crypto && typeof win.crypto.randomUUID === 'function') return win.crypto.randomUUID();
      if (win.crypto && typeof win.crypto.getRandomValues === 'function') {
        var bytes = new Uint8Array(16);
        win.crypto.getRandomValues(bytes);
        return Array.prototype.map.call(bytes, function (b) { return b.toString(16).padStart(2, '0'); }).join('');
      }
    } catch (_) {}
    return String(Date.now()) + '-' + String(Math.random()).slice(2) + '-' + String(++controller._sequence);
  }
  function closestView(el) {
    try { return el.closest('.view'); } catch (_) { return null; }
  }
  function activeView(el) {
    var view = closestView(el);
    if (!view) return true;
    return view.classList.contains('active') && !view.hidden && view.style.display !== 'none';
  }
  function isRetired(el) {
    // A slot owned by the Mizanora ads bridge (js/mizanora-ads.js) is not
    // Adsterra inventory. Mizanora has priority on every mount point and only
    // hands a slot back (removing data-mz-ads) when it could not fill it, so
    // two networks can never mount into the same element simultaneously.
    if (el.hasAttribute && el.hasAttribute('data-mz-ads')) return true;
    var id = String(el.id || '').toLowerCase();
    if (RETIRED_IDS.has(id) || id === 'adsterraslotnative') return true;
    if (el.classList.contains('ad-banner-slot-native')) return true;
    // Custom HTML mount points are not banner slots. Do not mistake an
    // admin textarea/form for one merely because it has data-adslot.
    if (!el.classList.contains('ad-banner-slot') &&
        !SIZE_NAMES.some(function (size) { return el.classList.contains('ad-banner-slot-' + size); }) &&
        !/^adsterraslot\d+x\d+$/i.test(id)) return true;
    return /^(INPUT|TEXTAREA|SELECT|BUTTON|FORM|OPTION)$/.test(el.tagName);
  }
  function sizeFromElement(el) {
    var id = String(el.id || '');
    var match = id.match(/^adsterraSlot(\d+x\d+)$/i);
    if (match && FORMATS[match[1]]) return match[1];
    var classes = Array.from(el.classList || []);
    for (var i = 0; i < classes.length; i++) {
      var size = classes[i].match(/^ad-banner-slot-(\d+x\d+)$/);
      if (size && FORMATS[size[1]]) return size[1];
    }
    return '';
  }
  function formatsFor(el) {
    var fixed = sizeFromElement(el);
    var explicit = String(el.getAttribute('data-ad-format') || '').trim();
    if (explicit && FORMATS[explicit]) return [explicit];
    var requested = String(el.getAttribute('data-ad-formats') || '').split(',')
      .map(function (size) { return size.trim(); }).filter(function (size) { return !!FORMATS[size]; });
    if (requested.length) return requested;
    if (fixed) return [fixed];
    return ['320x50', '468x60', '300x250', '160x300', '336x280', '728x90', '970x250', '300x600'];
  }
  function availableWidth(el) {
    var grid = null;
    try { grid = el.closest('.mx-grid-ad, .ad-grid-card'); } catch (_) {}
    var scope = grid || el;
    var rect = null;
    try { rect = scope.getBoundingClientRect(); } catch (_) {}
    var width = Number(scope.clientWidth) || Number(rect && rect.width) ||
      Number(el.clientWidth) || Number(el.parentElement && el.parentElement.clientWidth) || 0;
    // A fixed-size mount starts with display:none. Its own box and often its
    // parent probe are therefore 0px; use the viewport only for that case so
    // a desktop 728px slot is not mistaken for a phone-sized slot. Flexible
    // slots keep the conservative probe measurement and fall back to their
    // smallest configured format.
    if (!(width > 0) && formatsFor(el).length === 1) {
      width = Math.max(1, (Number(win.innerWidth) || 320) - 28);
    }
    return Math.max(1, width);
  }
  function inGrid(el) {
    try { return !!el.closest('.mx-grid-ad, .ad-grid-card'); } catch (_) { return false; }
  }
  function placementFor(el) {
    var boundary = null;
    try { boundary = el.closest('.mx-ad-boundary, .ad-pair, .ad-grid-card'); } catch (_) {}
    var view = closestView(el);
    return String(el.getAttribute('data-ad-placement') ||
      (boundary && (boundary.getAttribute('data-ad-placement') || boundary.className)) ||
      (view && view.id) || 'page');
  }

  var controller = {
    _sequence: 0,
    _initialized: false,
    _db: null,
    _records: new Map(),
    _unitRecords: new Map(),
    _config: { adsterra: {}, toggles: {}, density: 'high', placement: {} },
    _configLoaded: false,
    _observer: null,
    _intersection: null,
    _scanTimer: null,
    _syncTimer: null,
    _resizeTimer: null,
    _mounted: new Set(),
    _logCount: 0,
    _errorLogCount: 0,
    _rotation: 0,

    init(databaseInstance) {
      if (this._initialized) return this;
      this._initialized = true;
      this._db = databaseInstance || null;
      this._bindMessages();
      this._bindResize();
      this._observe();
      this._ensureIntersection();
      this._watchConfig();
      this.scan(doc);
      if (this._debugEnabled()) this.renderDebug();
      return this;
    },

    _bindMessages() {
      if (this._messageBound) return;
      this._messageBound = true;
      win.addEventListener('message', (event) => {
        var data = event && event.data;
        if (!data || data.source !== 'mizanflix-adsterra-v2' || !data.unitId || !data.token) return;
        var record = this._unitRecords.get(data.unitId);
        if (!record || !record.frame || record.token !== data.token) return;
        // A sandboxed frame with allow-same-origin retains this origin. Check
        // both origin and source window; a token alone is not a substitute for
        // identifying the frame that sent the message.
        if (event.origin !== win.location.origin || event.source !== record.frame.contentWindow) return;
        if (data.type === 'filled') this._confirm(record);
        else if (data.type === 'diagnostic') {
          record.lastDiagnostic = String(data.state || 'unknown').slice(0, 80);
          record.el.setAttribute('data-ad-diagnostic', record.lastDiagnostic);
        }
      });
    },

    _bindResize() {
      if (this._resizeBound) return;
      this._resizeBound = true;
      win.addEventListener('resize', () => {
        clearTimeout(this._resizeTimer);
        this._resizeTimer = setTimeout(() => {
          // A viewport change can make the current unit too wide or make a
          // previously hidden fixed-size slot eligible again. Re-evaluate
          // without treating an identical configuration as a retry request.
          Array.from(this._records.values()).forEach((record) => {
            if (!record.frame) return;
            var unit = this._units()[record.size];
            if (!unit || unit.key !== record.key || record.formatSignature !== formatsFor(record.el).join(',')) {
              this._unmount(record);
              return;
            }
            // Flexible creatives can be scaled by the layout pass. A fixed
            // unit that no longer fits is collapsed; a later wider resize can
            // mount it again through the normal sync path.
            if (!inGrid(record.el) && formatsFor(record.el).length === 1 && unit.width > availableWidth(record.el)) {
              this._unmount(record);
              return;
            }
            this._applyRenderLayout(record, unit);
          });
          this._sync();
        }, 150);
      });
    },

    _captureLayoutStyles(record) {
      if (!record || record.layoutStyles) return;
      var styles = {};
      LAYOUT_PROPERTIES.forEach((property) => {
        styles[property] = {
          value: record.el.style.getPropertyValue(property),
          priority: record.el.style.getPropertyPriority(property)
        };
      });
      record.layoutStyles = styles;
      record.gridScaleStyle = {
        value: record.el.style.getPropertyValue('--mx-ad-grid-scale'),
        priority: record.el.style.getPropertyPriority('--mx-ad-grid-scale')
      };
    },

    _restoreLayoutStyles(record) {
      if (!record || !record.layoutStyles) return;
      LAYOUT_PROPERTIES.forEach((property) => {
        var saved = record.layoutStyles[property];
        if (saved.value) record.el.style.setProperty(property, saved.value, saved.priority);
        else record.el.style.removeProperty(property);
      });
      if (record.gridScaleStyle) {
        if (record.gridScaleStyle.value) record.el.style.setProperty('--mx-ad-grid-scale', record.gridScaleStyle.value, record.gridScaleStyle.priority);
        else record.el.style.removeProperty('--mx-ad-grid-scale');
      }
      record.el.removeAttribute('data-ad-grid-scale');
      record.layoutStyles = null;
      record.gridScaleStyle = null;
      record.renderWidth = 0;
      record.renderHeight = 0;
    },

    _applyRenderLayout(record, unit) {
      if (!record || !record.frame || !unit) return;
      this._captureLayoutStyles(record);
      var el = record.el;
      var frame = record.frame;
      var grid = inGrid(el);
      var scale = 1;
      var renderWidth = unit.width;
      var renderHeight = unit.height;
      if (grid) {
        // The outer card always keeps its 2/3 poster ratio. Keep the iframe at
        // the provider's native dimensions and scale the complete slot, rather
        // than shrinking only the iframe into a clipped 74px banner shell.
        var card = null;
        try { card = el.closest('.mx-grid-ad') || el.closest('.ad-grid-card'); } catch (_) {}
        var rect = card && card.getBoundingClientRect ? card.getBoundingClientRect() : null;
        var cardWidth = Number(card && card.clientWidth) || Number(rect && rect.width) || 0;
        var cardHeight = Number(card && card.clientHeight) || Number(rect && rect.height) || 0;
        if (!cardHeight && cardWidth) cardHeight = cardWidth * 1.5;
        if (cardWidth > 0 && cardHeight > 0) {
          scale = Math.min(1, cardWidth / unit.width, cardHeight / unit.height);
        }
        scale = Math.max(0.01, scale);
        renderWidth = Math.max(1, Math.round(unit.width * scale));
        renderHeight = Math.max(1, Math.round(unit.height * scale));
        el.style.setProperty('width', unit.width + 'px');
        el.style.setProperty('height', unit.height + 'px');
        el.style.setProperty('min-height', unit.height + 'px');
        el.style.setProperty('max-height', 'none');
        el.style.setProperty('max-width', 'none');
        el.style.setProperty('aspect-ratio', 'auto');
        ['margin-top', 'margin-right', 'margin-bottom', 'margin-left',
          'padding-top', 'padding-right', 'padding-bottom', 'padding-left'].forEach(function (property) {
          el.style.setProperty(property, '0');
        });
        el.style.setProperty('flex', 'none');
        el.style.setProperty('transform', 'scale(' + scale + ')');
        el.style.setProperty('transform-origin', 'center center');
        // The reveal animation also animates transform. Its fill-mode would
        // otherwise override the grid scale inline style after the animation.
        el.style.setProperty('animation', 'none');
        el.style.setProperty('--mx-ad-grid-scale', String(scale));
        el.setAttribute('data-ad-grid-scale', String(scale));
        frame.style.cssText = 'display:block;flex:none;border:0;margin:0;max-width:none;width:100%;height:100%;transform:none;';
      } else {
        // Regular banners retain their label strip. If a narrow container is
        // smaller than the selected creative, scale the whole native iframe;
        // max-width must not shrink its layout box a second time.
        scale = Math.max(0.01, Math.min(1, availableWidth(el) / unit.width));
        renderWidth = Math.max(1, Math.round(unit.width * scale));
        renderHeight = Math.max(1, Math.round(unit.height * scale));
        var computed = win.getComputedStyle(el);
        var padding = parseFloat(computed.paddingTop) || 0;
        var borders = (parseFloat(computed.borderTopWidth) || 0) + (parseFloat(computed.borderBottomWidth) || 0);
        var labelSpace = Math.max(16, padding + borders);
        var slotHeight = renderHeight + labelSpace;
        el.style.setProperty('height', slotHeight + 'px');
        el.style.setProperty('min-height', slotHeight + 'px');
        el.style.setProperty('max-height', slotHeight + 'px');
        el.style.setProperty('aspect-ratio', 'auto');
        el.style.removeProperty('--mx-ad-grid-scale');
        el.removeAttribute('data-ad-grid-scale');
        frame.style.cssText = 'display:block;flex:none;border:0;margin:0 auto;max-width:none;width:' +
          unit.width + 'px;height:' + unit.height + 'px;transform:scale(' + scale + ');transform-origin:center center;';
      }
      record.renderWidth = renderWidth;
      record.renderHeight = renderHeight;
      el.setAttribute('data-ad-render-width', String(renderWidth));
      el.setAttribute('data-ad-render-height', String(renderHeight));
      el.setAttribute('data-ad-selected-size', unit.size);
    },

    _updateConfigSignature() {
      var signature = JSON.stringify(this._config);
      if (signature === this._configSignature) return;
      this._configSignature = signature;
      // A real configuration edit is an explicit retry signal. Identical
      // snapshots must not revive a failed frame or create a retry loop.
      this._records.forEach(function (record) {
        record.retryBlocked = false;
        if (record.state === 'empty') record.state = 'idle';
      });
    },

    _watchConfig() {
      if (!this._db || typeof this._db.ref !== 'function') return;
      var paths = [
        ['app_config/adsterra', 'adsterra'],
        ['app_config/adToggles', 'toggles'],
        ['app_config/adDensity', 'density'],
        ['app_config/adPlacement', 'placement']
      ];
      paths.forEach((entry) => {
        try {
          this._db.ref(entry[0]).on('value', (snap) => {
            var value = snap && typeof snap.val === 'function' ? snap.val() : null;
            if (entry[1] === 'density') this._config.density = String(value || 'high').toLowerCase();
            else if (entry[1] === 'placement') this._config.placement = asObject(value);
            else this._config[entry[1]] = asObject(value);
            this._configLoaded = true;
            this._updateConfigSignature();
            this.refresh();
          }, (error) => this._logError('config-read', error));
        } catch (error) { this._logError('config-listener', error); }
      });
    },

    _observe() {
      if (this._observer || typeof win.MutationObserver !== 'function') return;
      this._observer = new win.MutationObserver((mutations) => {
        mutations.forEach((mutation) => {
          if (mutation.type !== 'attributes' || !mutation.target.classList ||
              !mutation.target.classList.contains('view') || !mutation.target.classList.contains('active')) return;
          mutation.target.querySelectorAll(SLOT_SELECTOR).forEach((el) => {
            var record = this._records.get(el);
            if (!record) return;
            // A newly visible view must get a real intersection measurement;
            // marking every descendant near-viewport would mount the whole
            // view at once. The observation probe gives the observer a box.
            if (typeof win.IntersectionObserver === 'function') record.nearViewport = false;
            else this._observeIntersectionFallback(record);
          });
        });
        var shouldScan = mutations.some(function (mutation) {
          if (mutation.type === 'childList' && mutation.addedNodes.length) return true;
          return mutation.type === 'attributes' && mutation.target && mutation.target.classList &&
            mutation.target.classList.contains('view');
        });
        if (!shouldScan) return;
        clearTimeout(this._scanTimer);
        this._scanTimer = setTimeout(() => { this.scan(doc); this.refresh(); }, 120);
      });
      this._observer.observe(doc.documentElement || doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    },

    scan(root) {
      var scope = root && root.querySelectorAll ? root : doc;
      var elements = [];
      if (scope.nodeType === 1 && scope.matches && scope.matches(SLOT_SELECTOR)) elements.push(scope);
      Array.prototype.forEach.call(scope.querySelectorAll(SLOT_SELECTOR), function (el) {
        if (elements.indexOf(el) < 0) elements.push(el);
      });
      elements.forEach((el) => this.register(el));
      this.refresh();
      return elements.length;
    },

    register(el) {
      if (!el || isRetired(el)) return null;
      var existing = this._records.get(el);
      if (existing) return existing;
      var record = {
        el: el,
        id: String(el.id || '') || 'slot-' + (++this._sequence),
        state: 'idle',
        frame: null,
        token: '',
        key: '',
        size: '',
        timer: null,
        lastDiagnostic: '',
        nearViewport: false,
        retryBlocked: false,
        duplicate: false,
        probeStyles: null,
        layoutStyles: null,
        gridScaleStyle: null,
        renderWidth: 0,
        renderHeight: 0,
        formatSignature: ''
      };
      this._records.set(el, record);
      this._captureLayoutStyles(record);
      el.setAttribute('data-mx-ad-controller', '1');
      el.setAttribute('data-ad-state', 'idle');
      if (this._intersection) this._intersection.observe(el);
      else if (typeof win.IntersectionObserver !== 'function') this._observeIntersectionFallback(record);
      return record;
    },

    unregister(el) {
      var record = this._records.get(el);
      if (!record) return;
      this._unmount(record);
      if (this._intersection) this._intersection.unobserve(el);
      this._restoreLayoutStyles(record);
      this._records.delete(el);
      el.removeAttribute('data-mx-ad-controller');
      el.removeAttribute('data-ad-render-width');
      el.removeAttribute('data-ad-render-height');
      el.removeAttribute('data-ad-selected-size');
    },

    _captureProbeStyles(record) {
      if (record.probeStyles) return record.probeStyles;
      var styles = {};
      PROBE_PROPERTIES.forEach((property) => {
        styles[property] = {
          value: record.el.style.getPropertyValue(property),
          priority: record.el.style.getPropertyPriority(property)
        };
      });
      record.probeStyles = styles;
      return styles;
    },

    _clearProbeStyles(record, forMount) {
      var styles = record.probeStyles;
      if (!styles) {
        if (forMount) record.el.style.removeProperty('display');
        return;
      }
      PROBE_PROPERTIES.forEach((property) => {
        var saved = styles[property];
        if (forMount && property === 'display') {
          // Fixed slots commonly start with inline display:none. That is an
          // enable signal, not a request to keep the mounted frame hidden.
          if (saved.value && saved.value !== 'none') {
            record.el.style.setProperty(property, saved.value, saved.priority);
          } else record.el.style.removeProperty(property);
        } else if (saved.value) record.el.style.setProperty(property, saved.value, saved.priority);
        else record.el.style.removeProperty(property);
      });
      record.probeStyles = null;
    },

    _prepareObservation(record) {
      if (!this._eligible(record) || record.frame || record.nearViewport || record.state === 'observing') return;
      this._captureProbeStyles(record);
      record.state = 'observing';
      record.el.setAttribute('data-ad-state', 'observing');
      record.el.classList.remove('ad-fill-failed', 'ad-banner-visible', 'mx-ad-capped', 'mx-ad-watch-capped');
      record.el.classList.add('ad-observing');
      record.el.removeAttribute('data-ad-error');
      // Inline important styles make the observation probe work on blog and
      // standalone pages too; not every page loads the shared ad stylesheet.
      record.el.style.setProperty('display', 'flex', 'important');
      record.el.style.setProperty('visibility', 'hidden', 'important');
      record.el.style.setProperty('pointer-events', 'none', 'important');
      record.el.style.setProperty('height', '1px', 'important');
      record.el.style.setProperty('min-height', '0', 'important');
      record.el.style.setProperty('max-height', '1px', 'important');
      record.el.style.setProperty('margin', '0', 'important');
      record.el.style.setProperty('padding', '0', 'important');
      record.el.style.setProperty('border', '0', 'important');
      record.el.style.setProperty('overflow', 'hidden', 'important');
    },

    _observeIntersectionFallback(record) {
      // Older browsers without IntersectionObserver get a one-time bounding
      // box check. jsdom reports a zero rectangle, which intentionally takes
      // the deterministic near-viewport path in unit tests.
      try {
        var rect = record.el.getBoundingClientRect();
        var viewport = Number(win.innerHeight) || 800;
        record.nearViewport = !rect || (rect.bottom >= -300 && rect.top <= viewport + 300);
      } catch (_) { record.nearViewport = true; }
    },

    _ensureIntersection() {
      if (this._intersection || typeof win.IntersectionObserver !== 'function') return;
      this._intersection = new win.IntersectionObserver((entries) => {
        var changed = false;
        entries.forEach((entry) => {
          var record = this._records.get(entry.target);
          if (!record) return;
          if (record.nearViewport !== entry.isIntersecting) changed = true;
          record.nearViewport = entry.isIntersecting;
          if (entry.isIntersecting) this._requestMount(record);
          else if (record.frame) {
            // Layout changes can briefly report a mounted slot as not
            // intersecting even though it is still beside the viewport. Only
            // recycle a frame after it is genuinely far away; immediately
            // unmounting on every false entry causes duplicate provider loads
            // when a creative or scrollbar changes the page height.
            var rect = entry.boundingClientRect;
            var viewport = Number(win.innerHeight) || 800;
            var far = rect && (rect.bottom < -600 || rect.top > viewport + 600);
            if (far) this._unmount(record);
          }
        });
        // Do not run a full sync for every intersection notification. Mounting
        // changes the slot's box, which can emit another notification; syncing
        // synchronously from that notification used to remount a hidden fixed
        // slot forever. A debounced sync is enough to reconcile density and
        // newly visible views after the browser has settled the layout.
        if (changed) this.refresh();
      }, { rootMargin: '300px 0px', threshold: 0.01 });
      this._records.forEach((record, el) => this._intersection.observe(el));
    },

    _units() {
      var source = this._config.adsterra || {};
      var units = {};
      SIZE_NAMES.forEach((size) => {
        var key = cleanKey(source[FORMATS[size].key]);
        if (key) units[size] = { key: key, width: FORMATS[size].width, height: FORMATS[size].height, size: size };
      });
      return units;
    },

    _keyUse() {
      var use = {};
      var units = this._units();
      Object.keys(units).forEach(function (size) {
        var key = units[size].key.toLowerCase();
        use[key] = (use[key] || 0) + 1;
      });
      return use;
    },

    _chooseUnit(el) {
      var units = this._units();
      var use = this._keyUse();
      var formats = formatsFor(el);
      var candidates = formats.map(function (size) { return units[size]; }).filter(Boolean);
      if (!candidates.length) return null;
      // Prefer a unit that is not shared by several sizes. This avoids the
      // old configuration accidentally spending every placement on one key.
      var unique = candidates.filter(function (unit) { return !use[unit.key.toLowerCase()] || use[unit.key.toLowerCase()] === 1; });
      var pool = unique.length ? unique : candidates;
      var width = availableWidth(el);
      var grid = inGrid(el);
      var fitting = pool.filter(function (unit) {
        return unit.width <= width || (grid && unit.width <= 160 && width >= 120);
      });
      if (fitting.length) return fitting[0];
      // A fixed-size slot (for example the desktop-only 728x90 leaderboard)
      // must stay collapsed when it cannot fit. In particular, never mount it
      // into the CSS display:none phone state: that creates an intersection
      // mount/unmount fork and repeated provider requests. Flexible slots may
      // use their smallest configured fallback instead.
      if (formats.length === 1 && !grid) return null;
      return pool.slice().sort(function (a, b) { return a.width - b.width; })[0];
    },

    _enabled() {
      var toggles = this._config.toggles || {};
      return !falsey(toggles.adsterraBanners) && Object.keys(this._units()).length > 0;
    },

    _placementEnabled(el) {
      // Horizontal rails are content tracks, not advertising inventory.
      try { if (el.closest('.ad-grid-rail-card, .h-scroll')) return false; } catch (_) {}
      var zones = this._config.placement && this._config.placement.zones;
      if (!zones || typeof zones !== 'object') return true;
      var node = el;
      try {
        while (node && node.nodeType === 1) {
          var zone = String(node.getAttribute('data-mx-azone') || '');
          if (!zone && node.classList && node.classList.contains('ad-grid-card')) zone = 'in-grid';
          if (zone && Object.prototype.hasOwnProperty.call(zones, zone) && falsey(zones[zone])) return false;
          node = node.parentElement;
        }
      } catch (_) { return true; }
      return true;
    },

    _cap() {
      var density = String(this._config.density || 'high').toLowerCase().replace(/[^a-z]/g, '');
      var cap = DENSITY[density] || DENSITY.high;
      var placementMax = Number(this._config.placement && this._config.placement.maxAdsPerViewport);
      if (Number.isFinite(placementMax) && placementMax > 0) cap = Math.min(cap, Math.max(1, Math.floor(placementMax)));
      return cap;
    },

    _activeRecords() {
      return Array.from(this._records.values()).filter(function (record) {
        return record.el.isConnected && activeView(record.el);
      });
    },

    _mountedRecords() {
      return Array.from(this._mounted).map((el) => this._records.get(el)).filter(Boolean);
    },

    _eligible(record) {
      if (!record || !record.el.isConnected || !activeView(record.el) ||
          record.retryBlocked || record.duplicate || !this._enabled() ||
          !this._placementEnabled(record.el)) return false;
      // Once mounted, keep the selected unit stable while the probe becomes a
      // full-size visible shell. Re-measuring that transition can otherwise
      // select a different key and start a mount/unmount loop.
      var unit = record.frame ? this._units()[record.size] : this._chooseUnit(record.el);
      return !!unit && (!record.frame || unit.key === record.key);
    },

    _boundaryHasMounted(record) {
      var boundary = null;
      try { boundary = record.el.closest(BOUNDARY_SELECTOR); } catch (_) {}
      if (!boundary) return false;
      return this._mountedRecords().some(function (other) {
        if (other.el === record.el) return false;
        try { return other.el.closest(BOUNDARY_SELECTOR) === boundary; } catch (_) { return false; }
      });
    },

    _watchHasMounted(record) {
      var player = null;
      try { player = record.el.closest('#viewPlayer, #viewLivePlayer'); } catch (_) {}
      if (!player) return false;
      return this._mountedRecords().some(function (other) {
        if (other.el === record.el) return false;
        try { return !!other.el.closest('#viewPlayer, #viewLivePlayer'); } catch (_) { return false; }
      });
    },

    _canMount(record) {
      if (!this._eligible(record)) return false;
      if (this._mounted.has(record.el)) return true;
      if (this._mountedRecords().length >= this._cap()) return false;
      var unit = this._chooseUnit(record.el);
      if (!unit) return false;
      var sameKey = this._mountedRecords().filter(function (other) {
        return other.key && other.key.toLowerCase() === unit.key.toLowerCase();
      }).length;
      if (sameKey >= 2 || this._boundaryHasMounted(record) || this._watchHasMounted(record)) return false;
      return true;
    },

    canMount(el) {
      var record = this._records.get(el) || this.register(el);
      return !!record && this._canMount(record);
    },

    _requestMount(record) {
      if (!record || !record.nearViewport && typeof win.IntersectionObserver === 'function') return;
      if (!this._canMount(record)) {
        if (!record.frame) this._setIdle(record, 'capped');
        return;
      }
      this._mount(record);
    },

    _mount(record) {
      if (!record || record.frame || !this._canMount(record)) return;
      var unit = this._chooseUnit(record.el);
      if (!unit) { this._setIdle(record, 'empty'); return; }
      var token = randomToken();
      var unitId = 'mx-ad-' + (++this._sequence);
      var frame = doc.createElement('iframe');
      var query = new URLSearchParams();
      query.set('key', unit.key);
      query.set('unit', unitId);
      query.set('token', token);
      query.set('width', String(unit.width));
      query.set('height', String(unit.height));
      frame.src = '/ad-frame.html?' + query.toString();
      frame.width = String(unit.width);
      frame.height = String(unit.height);
      frame.title = 'Advertisement';
      frame.setAttribute('data-ad-unit-id', unitId);
      frame.setAttribute('data-ad-controller-frame', '1');
      frame.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
      // This is a first-party bootstrap document, not an untrusted srcdoc
      // blob. allow-same-origin is required for the browser to send the
      // publisher referrer to Adsterra; without it sandboxed requests carry
      // no Referer and the provider cannot validate the website. Keep popups
      // and top navigation disabled so a banner cannot open a pop-under or
      // redirect the viewer away from the player. Banner rendering and the
      // admin's on/off settings are unchanged.
      frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms');
      frame.style.cssText = 'display:block;border:0;margin:0 auto;max-width:100%;width:100%;height:' + unit.height + 'px;';
      record.frame = frame;
      record.token = token;
      this._unitRecords.set(unitId, record);
      record.key = unit.key;
      record.size = unit.size;
      record.formatSignature = formatsFor(record.el).join(',');
      record.state = 'loading';
      record.retryBlocked = false;
      record.lastDiagnostic = '';
      record.el.setAttribute('data-ad-unit-id', unitId);
      record.el.setAttribute('data-ad-state', 'loading');
      record.el.setAttribute('data-ad-size', unit.size);
      record.el.setAttribute('data-ad-key', maskKey(unit.key));
      this._clearProbeStyles(record, true);
      record.el.classList.remove('ad-fill-failed', 'ad-observing', 'ad-pending', 'mx-ad-capped', 'mx-ad-watch-capped', 'mx-ad-duplicate');
      record.el.removeAttribute('data-ad-disabled');
      record.el.removeAttribute('data-ad-duplicate');
      record.el.removeAttribute('data-ad-error');
      // The old pending class is deliberately not used: existing CSS makes
      // pending slots 1px high. The real frame must be visible while it loads.
      record.el.classList.add('ad-banner-visible');
      record.el.style.removeProperty('display');
      record.el.appendChild(frame);
      this._applyRenderLayout(record, unit);
      this._mounted.add(record.el);
      record.timer = setTimeout(() => this._fail(record, 'timeout'), 10000);
      this._logLoad(record, false);
    },

    _confirm(record) {
      if (!record || !record.frame || record.state === 'filled') return;
      clearTimeout(record.timer);
      record.timer = null;
      record.state = 'filled';
      record.el.setAttribute('data-ad-state', 'filled');
      record.el.setAttribute('data-ad-confirmed', '1');
      this._clearProbeStyles(record, true);
      record.el.classList.remove('ad-fill-failed', 'ad-observing', 'ad-pending', 'mx-ad-capped', 'mx-ad-watch-capped');
      record.el.classList.add('ad-banner-visible');
      record.el.style.removeProperty('display');
      this._logLoad(record, true);
    },

    _fail(record, reason) {
      if (!record || !record.frame) return;
      clearTimeout(record.timer);
      record.timer = null;
      record.state = 'empty';
      record.retryBlocked = true;
      record.el.setAttribute('data-ad-state', 'empty');
      record.el.setAttribute('data-ad-error', String(reason || 'failed'));
      record.el.classList.remove('ad-banner-visible', 'ad-observing', 'ad-pending');
      record.el.classList.add('ad-fill-failed');
      record.el.style.display = 'none';
      this._unmount(record, true);
      this._logError('ad-frame', reason || 'creative confirmation timed out');
    },

    _unmount(record, preserveFailure) {
      if (!record) return;
      clearTimeout(record.timer);
      record.timer = null;
      if (record.frame) {
        var unitId = record.frame.getAttribute('data-ad-unit-id');
        if (unitId) this._unitRecords.delete(unitId);
        if (record.frame.parentNode) record.frame.parentNode.removeChild(record.frame);
      }
      record.frame = null;
      record.token = '';
      this._clearProbeStyles(record, false);
      this._restoreLayoutStyles(record);
      record.el.removeAttribute('data-ad-render-width');
      record.el.removeAttribute('data-ad-render-height');
      record.el.removeAttribute('data-ad-selected-size');
      record.el.classList.remove('ad-observing');
      record.state = preserveFailure ? 'empty' : 'idle';
      this._mounted.delete(record.el);
      record.el.removeAttribute('data-ad-unit-id');
      record.el.removeAttribute('data-ad-confirmed');
      record.el.removeAttribute('data-ad-diagnostic');
      if (!preserveFailure) {
        record.el.setAttribute('data-ad-state', 'idle');
        record.el.classList.remove('ad-banner-visible', 'ad-fill-failed', 'ad-observing', 'ad-pending');
        record.el.style.display = 'none';
      }
    },

    _setIdle(record, state) {
      if (!record || record.frame) return;
      this._clearProbeStyles(record, false);
      record.state = state || 'idle';
      record.el.setAttribute('data-ad-state', record.state);
      record.el.classList.remove('ad-banner-visible', 'ad-observing', 'ad-pending');
      if (record.state !== 'duplicate') {
        record.el.classList.remove('mx-ad-capped', 'mx-ad-watch-capped', 'mx-ad-duplicate');
      }
      record.el.style.setProperty('display', 'none', 'important');
    },

    _injectCardRibbons() {
      var placement = this._config.placement || {};
      var interval = Math.max(0, Math.floor(Number(placement.ribbonInterval) || 0));
      var zones = placement.zones || {};
      var ribbonZoneEnabled = Object.prototype.hasOwnProperty.call(zones, 'card-ribbon') && !falsey(zones['card-ribbon']);
      var enabled = interval > 0 && ribbonZoneEnabled;
      var grids = Array.from(doc.querySelectorAll('[data-mx-grid], .grid:not(.h-scroll), .channels-grid'));
      grids.forEach((grid) => {
        var existing = Array.from(grid.children).filter((el) => el.hasAttribute('data-mx-card-ribbon'));
        if (!enabled) {
          existing.forEach((el) => el.remove());
          grid._mxRibbonSignature = '';
          return;
        }
        var cards = Array.from(grid.children).filter((el) => el.matches('.card') && !el.closest('.ad-grid-card'));
        var signature = interval + ':' + cards.length + ':' + String(ribbonZoneEnabled);
        if (grid._mxRibbonSignature === signature) return;
        existing.forEach((el) => el.remove());
        // Work backwards so each insertion keeps the original card indexes.
        for (var i = cards.length - 1; i >= 0; i--) {
          if ((i + 1) % interval !== 0 || !cards[i + 1]) continue;
          var ribbon = doc.createElement('div');
          ribbon.className = 'mx-ad-ribbon mx-ad-boundary';
          ribbon.setAttribute('role', 'complementary');
          ribbon.setAttribute('aria-label', 'Advertisement');
          ribbon.setAttribute('data-mx-azone', 'card-ribbon');
          ribbon.setAttribute('data-ad-boundary', '1');
          ribbon.setAttribute('data-mx-card-ribbon', '1');
          var slot = doc.createElement('div');
          slot.className = 'ad-banner-slot ad-banner-slot-728x90';
          slot.setAttribute('data-ad-formats', '728x90,970x250,468x60,320x50');
          ribbon.appendChild(slot);
          grid.insertBefore(ribbon, cards[i].nextElementSibling);
          this.register(slot);
        }
        grid._mxRibbonSignature = signature;
      });
    },

    _applyZoneVisibility() {
      var zones = this._config.placement && this._config.placement.zones;
      doc.querySelectorAll('[data-mx-azone]').forEach((wrap) => {
        var zone = String(wrap.getAttribute('data-mx-azone') || '');
        var enabled = !zones || !Object.prototype.hasOwnProperty.call(zones, zone) || !falsey(zones[zone]);
        if (enabled) wrap.removeAttribute('data-ad-disabled');
        else wrap.setAttribute('data-ad-disabled', '1');
      });
      this._records.forEach((record) => {
        var disabled = !this._placementEnabled(record.el);
        if (disabled) {
          record.el.setAttribute('data-ad-disabled', '1');
          if (record.frame) this._unmount(record);
          this._setIdle(record, 'disabled');
        } else record.el.removeAttribute('data-ad-disabled');
      });
    },

    _dedupeBoundaries() {
      var duplicateEls = new Set();
      doc.querySelectorAll(BOUNDARY_SELECTOR).forEach((wrapper) => {
        var records = Array.from(this._records.values()).filter((record) => {
          if (!record.el.isConnected) return false;
          try { return record.el.closest(BOUNDARY_SELECTOR) === wrapper; } catch (_) { return false; }
        });
        if (records.length < 2) return;
        // Keep the first usable slot in DOM order. A disabled or unconfigured
        // sibling must not prevent the remaining banner from being used.
        var keeper = records.find((record) => record.el.isConnected && activeView(record.el) &&
          this._enabled() && this._placementEnabled(record.el) && !!this._chooseUnit(record.el)) || records[0];
        records.forEach((record) => { if (record !== keeper) duplicateEls.add(record.el); });
      });
      this._records.forEach((record) => {
        var duplicate = duplicateEls.has(record.el);
        if (duplicate) {
          record.duplicate = true;
          record.el.setAttribute('data-ad-duplicate', '1');
          record.el.classList.add('mx-ad-duplicate');
          if (record.frame) this._unmount(record);
          if (record.state !== 'duplicate') this._setIdle(record, 'duplicate');
        } else if (record.duplicate) {
          record.duplicate = false;
          record.el.removeAttribute('data-ad-duplicate');
          record.el.classList.remove('mx-ad-duplicate');
          if (record.state === 'duplicate') record.state = 'idle';
        }
      });
    },

    _sync() {
      this._injectCardRibbons();
      this._ensureIntersection();
      this._applyZoneVisibility();
      this._dedupeBoundaries();
      Array.from(this._records.values()).forEach((record) => {
        if (!record.el.isConnected) { this.unregister(record.el); return; }
        if (record.el.hasAttribute('data-mz-ads')) {
          // The Mizanora bridge claimed this slot after it was registered:
          // drop the frame and the record instead of mounting a second
          // network's creative into the same element.
          this.unregister(record.el);
          return;
        }
        if (!activeView(record.el)) {
          if (record.frame) this._unmount(record);
          if (!record.retryBlocked && !record.duplicate) this._setIdle(record, 'idle');
          return;
        }
        if (!this._enabled() || !this._placementEnabled(record.el)) {
          if (record.frame) this._unmount(record);
          this._setIdle(record, 'disabled');
          return;
        }
        if (record.duplicate) {
          if (record.frame) this._unmount(record);
          this._setIdle(record, 'duplicate');
          return;
        }
        if (record.retryBlocked && !record.frame) {
          record.el.setAttribute('data-ad-state', 'empty');
          return;
        }
        if (record.frame) {
          var mountedUnit = this._units()[record.size];
          if (!mountedUnit || mountedUnit.key !== record.key ||
              record.formatSignature !== formatsFor(record.el).join(',')) {
            this._unmount(record);
          } else {
            // Configuration changes are handled above; ordinary layout syncs
            // must not reinterpret a visible shell as a new hidden probe.
            this._applyRenderLayout(record, mountedUnit);
            return;
          }
        }
        var unit = this._chooseUnit(record.el);
        if (!unit) {
          if (record.frame) this._unmount(record);
          this._setIdle(record, 'empty');
          return;
        }
        // A real key/size edit replaces the old unit instead of leaving a
        // confirmed iframe pinned to stale configuration.
        if (record.frame && (record.key !== unit.key || record.size !== unit.size)) this._unmount(record);
        if (record.frame) return;
        if (!record.nearViewport) {
          if (this._canMount(record)) this._prepareObservation(record);
          else this._setIdle(record, 'capped');
          return;
        }
        if (this._canMount(record)) this._mount(record);
        else this._setIdle(record, 'capped');
      });
      // If a filled slot was unmounted off-screen, allow another near-viewport
      // slot to use its density place on the next sync.
      this._mountedRecords().forEach((record) => {
        if (!record.el.isConnected || !activeView(record.el)) this._unmount(record);
      });
      if (this._debugEnabled()) this.renderDebug();
    },

    refresh() {
      clearTimeout(this._syncTimer);
      this._syncTimer = setTimeout(() => this._sync(), 0);
      return this;
    },

    _logLoad(record, confirmed) {
      // Analytics are best-effort and never determine visibility. The frame
      // message, not this database write, is the confirmation source.
      if (!analyticsConsentGranted() || !this._db || typeof this._db.ref !== 'function' || !confirmed || this._logCount >= 10) return;
      this._logCount++;
      try {
        var ref = this._db.ref('adAnalytics/loads');
        if (ref && typeof ref.push === 'function') {
          var pending = ref.push({
            slot: record.id || record.el.id || 'banner',
            unitId: record.el.getAttribute('data-ad-unit-id') || '',
            size: record.size || '',
            key: maskKey(record.key),
            page: win.location.pathname,
            ts: Date.now()
          });
          if (pending && typeof pending.catch === 'function') pending.catch(() => {});
        }
      } catch (_) {}
    },

    _logError(kind, error) {
      if (!analyticsConsentGranted() || this._errorLogCount >= 10) return;
      this._errorLogCount++;
      var reason = String(error && error.message ? error.message : error || kind).slice(0, 240);
      try { console.warn('[MIZANFLIX ads]', kind, reason); } catch (_) {}
      if (!this._db || typeof this._db.ref !== 'function') return;
      try {
        var ref = this._db.ref('adAnalytics/errors');
        if (ref && typeof ref.push === 'function') {
          var pending = ref.push({
            context: String(kind).slice(0, 80),
            message: reason,
            page: win.location.pathname,
            ts: Date.now()
          });
          if (pending && typeof pending.catch === 'function') pending.catch(() => {});
        }
      } catch (_) {}
    },

    slotReport() {
      return Array.from(this._records.values()).map(function (record) {
        return {
          id: record.id,
          placement: placementFor(record.el),
          size: record.size || '',
          requestedSize: formatsFor(record.el).join(','),
          key: maskKey(record.key),
          state: record.state,
          live: !!record.frame && record.el.isConnected,
          diagnostic: record.lastDiagnostic || '',
          frame: record.frame ? record.frame.getAttribute('src') : ''
        };
      });
    },

    providerReport() {
      // Mizanora (js/mizanora-ads.js) owns every mount point it can fill and
      // only hands a slot back here; report the effective primary network.
      var mizanoraSlots = 0;
      try { mizanoraSlots = doc.querySelectorAll('[data-mz-ads]').length; } catch (_) {}
      return {
        primary: mizanoraSlots > 0 ? 'mizanora' : (this._enabled() ? 'adsterra' : 'none'),
        mizanoraSlots: mizanoraSlots,
        mizanoraFirst: true,
        adsterraBanners: this._enabled(),
        adsterraNative: false,
        adsterraSocialBar: false,
        monetag: false,
        customSlots: false,
        housePromos: false,
        allowMultiProvider: false,
        retired: ['native', 'socialBar', 'monetag', 'customHtml', 'srcdoc']
      };
    },

    adConfigReport() {
      var units = this._units();
      var use = this._keyUse();
      var duplicates = Object.keys(use).filter(function (key) { return use[key] > 1; });
      return {
        duplicateKeys: duplicates,
        keyOwners: Object.keys(units).map(function (size) { return { size: size, key: maskKey(units[size].key) }; }),
        droppedUnits: [],
        provider: this.providerReport()
      };
    },

    getPlacementConfig() {
      return this._config.placement || {};
    },

    configure(next) {
      next = next || {};
      this._config = {
        adsterra: Object.prototype.hasOwnProperty.call(next, 'adsterra') ? asObject(next.adsterra) : this._config.adsterra,
        toggles: Object.prototype.hasOwnProperty.call(next, 'toggles') ? asObject(next.toggles) : this._config.toggles,
        density: String(next.density || this._config.density || 'high').toLowerCase(),
        placement: Object.prototype.hasOwnProperty.call(next, 'placement') ? asObject(next.placement) : this._config.placement
      };
      this._configLoaded = true;
      this._updateConfigSignature();
      this.refresh();
      return this;
    },

    setDensity(density) {
      var value = String(density || '').toLowerCase().replace(/[^a-z]/g, '');
      if (!DENSITY[value]) return this._cap();
      this._config.density = value;
      try { win.localStorage.setItem('mx_ad_density', value); } catch (_) {}
      this.refresh();
      return this._cap();
    },

    testRotation() {
      this._rotation++;
      this._records.forEach((record) => {
        if (record.frame) this._unmount(record);
        record.retryBlocked = false;
        if (record.state === 'empty') record.state = 'idle';
        record.nearViewport = true;
      });
      this.refresh();
      return this._rotation;
    },

    _debugEnabled() {
      var queryDebug = false;
      try { queryDebug = new URLSearchParams(win.location.search).get('addebug') === '1'; } catch (_) {}
      // A saved admin preference is origin-specific and must never turn a
      // public web.app/Vercel page into a debug overlay. Public diagnostics
      // require an explicit query flag; the admin page can set the in-memory
      // flag itself for its own preview.
      return queryDebug || win.__MX_AD_DEBUG__ === true;
    },

    renderDebug() {
      var panel = doc.getElementById('mxAdControllerDebug');
      if (!this._debugEnabled()) {
        if (panel) panel.remove();
        return null;
      }
      if (!panel) {
        panel = doc.createElement('div');
        panel.id = 'mxAdControllerDebug';
        panel.className = 'mx-ad-debug-panel';
        panel.setAttribute('aria-label', 'Ad slot debug (explicit admin preview or ?addebug=1)');
        panel.style.cssText = 'position:fixed;right:8px;bottom:8px;z-index:99999;max-width:min(420px,92vw);max-height:46vh;overflow:auto;white-space:pre-wrap;background:#090b12;color:#cfd4e6;border:1px solid #333b4d;border-radius:10px;padding:10px;font:11px/1.5 monospace';
        doc.body.appendChild(panel);
      }
      var rows = this.slotReport();
      panel.textContent = 'MIZANFLIX ads · ' + rows.filter(function (r) { return r.state === 'filled'; }).length + ' filled\n' +
        rows.map(function (r) { return r.state + ' ' + (r.size || r.requestedSize) + ' ' + r.placement + (r.diagnostic ? ' · ' + r.diagnostic : ''); }).join('\n');
      return panel;
    }
  };

  // Public name is intentionally new. No legacy engine or manager global is
  // installed by this file.
  win.MizanflixAdController = controller;
})(window, document);
