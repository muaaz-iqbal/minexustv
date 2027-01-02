/* ============================================================================
   Mizanflix Cinema — FLAGSHIP UPGRADE MODULE (js/cinema-upgrade.js)
   ----------------------------------------------------------------------------
   Classic (non-module) script loaded AFTER the main inline app script, so it
   can safely read the app's top-level globals (S, API, esc, toast, db, auth,
   registerItem, openPlayer, ...) and wrap a few of them for cross-cutting
   features without touching the legacy code paths.

   Subsystems (all self-contained, all guarded so the app keeps working even
   if any single one fails to boot):
     1.  AmbientGlow      — dominant-color radial glow behind navbar + hero
     2.  NavShrink        — scroll-triggered glass navbar shrink/solidify
     3.  Rails            — floating glass prev/next arrows on snap carousels
     4.  CardDrawer       — quick-preview drawer actions + keyboard cards
     5.  Palette          — Deep Search command palette (Ctrl/Cmd + K)
     6.  Theater          — universal YouTube-nocookie theater + floating dock
     7.  Shorts           — 9:16 Trending Trailers & Cinema Shorts rail
     8.  MusicPills       — category pills + media-bar mute / Expand-to-Video
     9.  LiveFallback     — smart Live TV category fallback (M3U8-ready slots)
     10. ContinueWatch     — local Continue Watching + local Watchlist + sync
     11. Reminders        — Release countdown ticker + Remind-Me bell wiring
     12. PwaPill          — non-intrusive install banner dismissal
   ========================================================================= */
(function () {
  'use strict';

  /* ---------- tiny helpers (all app globals are verified before use) ------- */
  const $ = (id) => document.getElementById(id);
  const esc = (s) => (window.esc ? window.esc(s) : String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;'));
  const safeArtwork = (value) => (typeof window.mxSafePosterUrl === 'function'
    ? window.mxSafePosterUrl(value) : String(value || ''));
  const logEv = (name, data) => { try { if (typeof logAnalyticsEvent === 'function') logAnalyticsEvent(name, data); } catch (_) {} };
  const api = (p) => (window.MX_API ? window.MX_API(p) : p);
  const reducedMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const LS = {
    recent: 'mx_palette_recent_v1',
    cw: 'mx_continue_watching_v1',
    wl: 'mx_local_watchlist_v1',
    remind: 'mx_cinema_reminders_v1',   // same key js/calendar-ui.js uses
    theaterAutoplay: 'mx_theater_autoplay',
    pwaDismissed: 'mx_pwa_dismissed',
    shorts: 'mx_shorts_cache_v1',
    requests: 'mx_search_requests_v1',
    liveFavs: 'mx_live_favs_v1',
    reports: 'mx_stream_reports_v1'
  };

  function lsGet(key, fallback) {
    try { const raw = localStorage.getItem(key); return raw == null ? fallback : JSON.parse(raw); }
    catch (_) { return fallback; }
  }
  function lsSet(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (_) {}
  }

  const MXFX = {
    _state: {
      heroAmbientUrl: null,
      previewAmbientUrl: null,
      paletteOpen: false,
      prevFocus: null,
      palSeq: 0,
      palActive: -1,
      palRows: [],
      palQuery: '',
      facets: { type: 'all', region: 'all', genre: 'all', year: 'all', rating: 'all' },
      serverToggles: null,
      langMatrix: null,
      downloadSettings: null,
      cinemaDocked: false,
      native: null,
      resolverCache: null,
      dashLoading: null,
      dockNode: null,
      dockSnap: 'br',
      dockOffsets: { x: 0, y: 0 },
      spotlightTimer: null,
      feedsCat: 'foryou',
      ytPaused: false,
      ytMuted: false,
      theater: { open: false, docked: false, videoId: '', title: '', aspect: '16:9', autoplay: true, prevFocus: null },
      trailerCache: new Map(),
      syncedUid: null,
      histBoundUid: null,
      histBoundRef: null,
      histBoundCallback: null,
      lfCat: 'news',
      initialized: false
    }
  };
  window.MXFX = MXFX;

  /* ==========================================================================
     1. AMBIENT GLOW — extract the spotlight poster's dominant color
     ======================================================================== */
  const GLOW_FALLBACKS = [
    [229, 9, 20], [0, 210, 255], [245, 197, 24], [157, 78, 221],
    [0, 230, 118], [255, 90, 120], [56, 120, 255], [255, 126, 40]
  ];
  const glowCache = new Map();
  let glowTimer = null;

  function hashStr(s) {
    let h = 0;
    s = String(s || '');
    for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
    return Math.abs(h);
  }

  function fallbackRgb(seed) {
    return GLOW_FALLBACKS[hashStr(seed) % GLOW_FALLBACKS.length];
  }

  /* Resolve a safe source for the tiny canvas sampler. A normal poster <img>
     does not need CORS, but setting crossOrigin='anonymous' on a direct CDN
     request does: TMDB/Metahub then emit a console CORS error even though the
     poster itself is fine. Use our existing, allowlisted media proxy for the
     known image CDNs; unknown cross-origin images simply use the palette
     fallback without making a doomed CORS request. */
  function ambientImageSource(url) {
    try {
      const parsed = new URL(String(url), window.location.href);
      if (parsed.origin === window.location.origin || /^(data|blob):/i.test(String(url))) {
        return { src: String(url), cors: false, sample: true };
      }
      const host = parsed.hostname.toLowerCase();
      const proxyable = ['image.tmdb.org', 'images.metahub.space', 'i.ytimg.com', 'img.youtube.com', 'ytimg.com']
        .some((suffix) => host === suffix || host.endsWith('.' + suffix));
      if (proxyable && typeof window.MX_API === 'function') {
        return {
          src: api('/api/stream?url=' + encodeURIComponent(parsed.href)),
          cors: true,
          sample: true
        };
      }
    } catch (_) {}
    return { src: '', cors: false, sample: false };
  }

  /* Samples the image on a tiny offscreen canvas. Cross-origin images only
     work when the CDN sends CORS headers — on any failure we fall back to a
     stable hash-derived palette color so the glow NEVER breaks rendering. */
  function extractDominant(url) {
    if (!url) return Promise.resolve(fallbackRgb('default'));
    if (glowCache.has(url)) return Promise.resolve(glowCache.get(url));
    const source = ambientImageSource(url);
    if (!source.sample || !source.src) return Promise.resolve(fallbackRgb(url));
    return new Promise((resolve) => {
      const img = new Image();
      let settled = false;
      const done = (rgb) => {
        if (settled) return;
        settled = true;
        glowCache.set(url, rgb);
        resolve(rgb);
      };
      const t = setTimeout(() => done(fallbackRgb(url)), 4000);
      if (source.cors) img.crossOrigin = 'anonymous';
      img.onload = () => {
        clearTimeout(t);
        try {
          const n = 28;
          const cv = document.createElement('canvas');
          cv.width = n; cv.height = n;
          const ctx = cv.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(img, 0, 0, n, n);
          const data = ctx.getImageData(0, 0, n, n).data;
          const buckets = new Map();
          for (let i = 0; i < data.length; i += 4) {
            const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
            if (a < 200) continue;
            const max = Math.max(r, g, b), min = Math.min(r, g, b);
            // Skip near-black, near-white and grey pixels — they make a dull glow
            if (max < 45 || min > 235 || (max - min) < 22) continue;
            const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
            const sat = (max - min) / 255;
            const cur = buckets.get(key) || { n: 0, r: 0, g: 0, b: 0, w: 0 };
            cur.n++; cur.r += r; cur.g += g; cur.b += b;
            cur.w += 1 + sat * 1.6 + (max / 255) * .4; // prefer vivid, lit pixels
            buckets.set(key, cur);
          }
          let best = null;
          buckets.forEach((c) => { if (!best || c.w > best.w) best = c; });
          if (!best || best.n < 6) { done(fallbackRgb(url)); return; }
          // Soften toward a cinema-grade tint (cap channel extremes)
          const avg = [best.r / best.n, best.g / best.n, best.b / best.n];
          const rgb = avg.map((v) => Math.max(38, Math.min(235, Math.round(v))));
          done(rgb);
        } catch (_) {
          done(fallbackRgb(url)); // canvas tainted by CORS — palette fallback
        }
      };
      img.onerror = () => { clearTimeout(t); done(fallbackRgb(url)); };
      img.src = source.src;
    });
  }

  function applyGlow(rgb) {
    document.documentElement.style.setProperty('--mx-glow-rgb', rgb.join(','));
    document.body.classList.add('mx-glow-on');
  }

  MXFX.setAmbient = function (url, seed) {
    if (!url) return;
    clearTimeout(glowTimer);
    glowTimer = setTimeout(() => {
      extractDominant(url).then(applyGlow).catch(() => applyGlow(fallbackRgb(seed || url)));
    }, 90);
  };

  /* Called by renderHero() — remembers the hero's own tint so card-hover
     previews can restore it when the pointer leaves a card. */
  MXFX.setHeroAmbient = function (item) {
    if (!item) return;
    const url = item.poster || item.backdrop || '';
    MXFX._state.heroAmbientUrl = url;
    if (!MXFX._state.previewAmbientUrl) MXFX.setAmbient(url, item.id);
  };
  MXFX.previewAmbient = function (url) {
    if (!url) return;
    MXFX._state.previewAmbientUrl = url;
    MXFX.setAmbient(url, url);
  };
  MXFX.restoreAmbient = function () {
    MXFX._state.previewAmbientUrl = null;
    const heroUrl = MXFX._state.heroAmbientUrl;
    if (heroUrl) MXFX.setAmbient(heroUrl, heroUrl);
  };

  /* ==========================================================================
     2. NAV SHRINK — scroll-triggered glass solidification (GPU transform only)
     ======================================================================== */
  function initNavShrink() {
    const body = document.body;
    const setScrolled = (scrolled) => {
      // Do not touch the DOM on every scroll event. Besides avoiding needless
      // style recalculation, this keeps the navbar transition out of the
      // browser's scroll/rAF critical path.
      if (body.classList.contains('mx-scrolled') === scrolled) return;
      body.classList.toggle('mx-scrolled', scrolled);
    };
    const onScroll = () => setScrolled(window.scrollY > 18);

    if (typeof IntersectionObserver === 'function') {
      // A tiny absolutely-positioned probe replaces scrollY reads and the
      // requestAnimationFrame handler. At scrollY=18 the probe is still in
      // the viewport; once it crosses the top edge, mx-scrolled is enabled.
      const sentinel = document.createElement('div');
      sentinel.id = 'mxNavScrollSentinel';
      sentinel.setAttribute('aria-hidden', 'true');
      sentinel.style.cssText = 'position:absolute;top:18px;left:0;width:1px;height:1px;opacity:0;pointer-events:none;';
      body.appendChild(sentinel);
      const observer = new IntersectionObserver((entries) => {
        const entry = entries[entries.length - 1];
        if (entry && entry.target === sentinel) setScrolled(entry.boundingClientRect.top < 0);
      }, { threshold: [0.01, 1] });
      observer.observe(sentinel);
      setScrolled(window.scrollY > 18); // also handles restored scroll positions
      return;
    }

    // Older browsers keep the original behaviour, but without a rAF callback
    // that can be reported as a long forced-reflow task by Chrome.
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  /* ==========================================================================
     3. RAILS — floating glass arrows for every horizontal snap carousel
     ======================================================================== */
  function railArrow(dir) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'mx-rail-btn ' + (dir < 0 ? 'mx-rail-prev' : 'mx-rail-next');
    b.setAttribute('aria-label', dir < 0 ? 'Scroll carousel left' : 'Scroll carousel right');
    b.innerHTML = `<i class="fas fa-chevron-${dir < 0 ? 'left' : 'right'}"></i>`;
    return b;
  }

  function initRails() {
    const rails = document.querySelectorAll('.section-inner > .h-scroll, .section-inner > .mx-shorts-rail');
    rails.forEach((rail) => {
      const parent = rail.parentElement;
      if (!parent || parent.querySelector(`.mx-rail-btn[data-rail-for="${rail.id || 'x'}"]`)) return;
      const prev = railArrow(-1);
      const next = railArrow(1);
      prev.dataset.railFor = rail.id || 'x';
      next.dataset.railFor = rail.id || 'x';

      // Layout dimensions change only when the rail is resized or its cards
      // are re-rendered. Cache them instead of reading scrollWidth/clientWidth
      // from every scroll event (which can force a synchronous reflow).
      let measureFrame = 0;
      let viewportWidth = 0;
      let maxScroll = 0;
      let paintedCanScroll = null;
      let paintedPrevDisabled = null;
      let paintedNextDisabled = null;
      const paint = (scrollLeft) => {
        const canScroll = maxScroll > 12;
        const prevDisabled = !canScroll || scrollLeft <= 4;
        const nextDisabled = !canScroll || scrollLeft >= maxScroll - 4;
        if (paintedCanScroll !== canScroll) {
          prev.style.display = next.style.display = canScroll ? '' : 'none';
          paintedCanScroll = canScroll;
        }
        if (paintedPrevDisabled !== prevDisabled) {
          prev.disabled = prevDisabled;
          paintedPrevDisabled = prevDisabled;
        }
        if (paintedNextDisabled !== nextDisabled) {
          next.disabled = nextDisabled;
          paintedNextDisabled = nextDisabled;
        }
      };
      const measure = () => {
        measureFrame = 0;
        viewportWidth = rail.clientWidth;
        maxScroll = Math.max(0, rail.scrollWidth - viewportWidth);
        paint(rail.scrollLeft);
      };
      const scheduleMeasure = () => {
        if (measureFrame) return;
        if (typeof requestAnimationFrame === 'function') measureFrame = requestAnimationFrame(measure);
        else measure();
      };
      const step = () => Math.max(220, Math.round((viewportWidth || rail.clientWidth) * 0.82));
      prev.addEventListener('click', () => rail.scrollBy({ left: -step(), behavior: reducedMotion() ? 'auto' : 'smooth' }));
      next.addEventListener('click', () => rail.scrollBy({ left: step(), behavior: reducedMotion() ? 'auto' : 'smooth' }));
      rail.addEventListener('scroll', () => paint(rail.scrollLeft), { passive: true });
      window.addEventListener('resize', scheduleMeasure, { passive: true });

      parent.appendChild(prev);
      parent.appendChild(next);
      // Rows re-render their children constantly. Observe both the rail box
      // and its children, then measure once in the next frame.
      if (typeof ResizeObserver === 'function') {
        const ro = new ResizeObserver(scheduleMeasure);
        ro.observe(rail);
      }
      if (typeof MutationObserver === 'function') {
        const mo = new MutationObserver(scheduleMeasure);
        mo.observe(rail, { childList: true });
      }
      scheduleMeasure();
      setTimeout(scheduleMeasure, 350);
      setTimeout(scheduleMeasure, 1500);
    });
  }

  /* ==========================================================================
     4. CARD DRAWER — quick-preview actions + keyboard-operable cards
     ======================================================================== */
  function drawerSaveLabel(saved) {
    return `<i class="${saved ? 'fas' : 'far'} fa-bookmark"></i><span>${saved ? 'Saved' : 'Save'}</span>`;
  }

  function initCardDrawer() {
    document.addEventListener('click', (e) => {
      const wlBtn = e.target.closest('[data-drawer-wl]');
      if (wlBtn) {
        e.stopPropagation();
        e.preventDefault();
        try {
          const item = getRegisteredItem(wlBtn.dataset.drawerWl);
          if (!item || typeof toggleWatchlist !== 'function') return;
          toggleWatchlist(item, wlBtn);
          const saved = MXFX.isLocallySaved(item.id);
          wlBtn.classList.toggle('on', saved);
          wlBtn.innerHTML = drawerSaveLabel(saved);
          wlBtn.setAttribute('aria-label', (saved ? 'Remove ' : 'Add ') + item.title + (saved ? ' from' : ' to') + ' watchlist');
        } catch (_) {}
        return;
      }
      const trBtn = e.target.closest('[data-drawer-trailer]');
      if (trBtn) {
        e.stopPropagation();
        e.preventDefault();
        try {
          const item = getRegisteredItem(trBtn.dataset.drawerTrailer);
          if (item) MXFX.playTrailer(item);
        } catch (_) {}
        return;
      }
      const remindBtn = e.target.closest('[data-remind-key]');
      if (remindBtn) {
        e.stopPropagation();
        e.preventDefault();
        MXFX.toggleRemindFromCard(remindBtn);
        return;
      }
      // Keyboard-accessible cards (Enter/Space on a focused card)
      const cwCard = e.target.closest('.mx-cw-card[data-cw-key], .mx-cw-card[data-cw-id]');
      if (cwCard && !e.target.closest('button')) {
        MXFX.openContinueItem(cwCard.dataset.cwKey || cwCard.dataset.cwId);
      }
    }, true); // capture: drawer buttons must win over the document card handler

    // Card hover retints the ambient glow to that card's poster
    document.addEventListener('mouseover', (e) => {
      const card = e.target.closest && e.target.closest('.card[data-key]');
      if (!card || card.contains(e.relatedTarget)) return;
      try {
        const item = getRegisteredItem(card.dataset.key);
        if (item && (item.poster || item.backdrop)) MXFX.previewAmbient(item.poster || item.backdrop);
      } catch (_) {}
    }, true);
    document.addEventListener('mouseout', (e) => {
      const card = e.target.closest && e.target.closest('.card[data-key]');
      if (!card) return;
      const to = e.relatedTarget;
      if (to && card.contains(to)) return;
      MXFX.restoreAmbient();
    }, true);

    // Enter / Space activates focused cards
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const t = e.target;
      if (!t || !t.classList) return;
      if (t.classList.contains('card') && t.dataset.key) {
        e.preventDefault();
        try { const item = getRegisteredItem(t.dataset.key); if (item) openPlayer(item); } catch (_) {}
      } else if (t.classList.contains('mx-cw-card')) {
        e.preventDefault();
        MXFX.openContinueItem(t.dataset.cwKey || t.dataset.cwId);
      }
    });
  }

  /* ==========================================================================
     5. DEEP SEARCH COMMAND PALETTE (Ctrl/Cmd + K)
     ======================================================================== */
  const TRENDING_QUERIES = [
    'Maula Jatt', 'Oppenheimer', 'Dune', 'Mirzapur', 'Breaking Bad',
    'Stranger Things', 'Jawan', 'Interstellar', 'Parizaad', 'Inception'
  ];

  const FACET_CHIPS = [
    { group: 'Type', key: 'type', opts: [['all', 'All'], ['movie', 'Movies'], ['series', 'Series'], ['live', 'Live TV'], ['music', 'Music']] },
    { group: 'Region', key: 'region', opts: [['all', 'All'], ['pk', 'Pakistani'], ['in', 'Indian'], ['intl', 'International']] },
    { group: 'Genre', key: 'genre', opts: [['all', 'All'], ['Action', 'Action'], ['Comedy', 'Comedy'], ['Drama', 'Drama'], ['Thriller', 'Thriller'], ['Horror', 'Horror'], ['Sci-Fi', 'Sci-Fi'], ['Crime', 'Crime']] },
    { group: 'Year', key: 'year', opts: [['all', 'All'], ['2026', '2026'], ['2025', '2025'], ['2024', '2024'], ['2023', '2023'], ['2022', '2022']] },
    { group: 'Min', key: 'rating', opts: [['all', 'Any'], ['7', '7+'], ['8', '8+'], ['9', '9+']] }
  ];

  function paletteMarkup() {
    const chipGroups = FACET_CHIPS.map((g) => `
      <div class="mx-chip-group" role="group" aria-label="${g.group} filter">
        <span class="mx-chip-label">${g.group}</span>
        ${g.opts.map(([val, label]) => `
          <button type="button" class="mx-fchip${MXFX._state.facets[g.key] === val ? ' active' : ''}"
            data-facet="${g.key}" data-facet-val="${esc(val)}" aria-pressed="${MXFX._state.facets[g.key] === val}">${esc(label)}</button>`).join('')}
      </div>`).join('');

    return `
    <div class="mx-palette-overlay" id="mxPaletteOverlay" hidden>
      <div class="mx-palette" role="dialog" aria-modal="true" aria-label="Deep Search — Mizanflix Cinema">
        <div class="mx-palette-head">
          <i class="fas fa-magnifying-glass" aria-hidden="true"></i>
          <input type="text" id="mxPaletteInput" role="combobox" aria-expanded="true"
            aria-controls="mxPaletteResults" aria-autocomplete="list" autocomplete="off" spellcheck="false"
            placeholder="Search movies, series, Live TV, music or paste an IMDb ID (tt1375666)…"
            aria-label="Deep search query">
          <kbd>ESC</kbd>
        </div>
        <div class="mx-palette-chips" id="mxPaletteChips" role="toolbar" aria-label="Search filters">${chipGroups}</div>
        <div class="mx-palette-results" id="mxPaletteResults" role="listbox" aria-label="Search results"></div>
        <div class="mx-palette-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> navigate</span>
          <span><kbd>↵</kbd> open</span>
          <span><kbd>Ctrl</kbd><kbd>K</kbd> / <kbd>/</kbd> toggle</span>
          <span class="mx-pal-foot-spacer"></span>
          <span id="mxPaletteStatus" aria-live="polite">Type to search everything</span>
        </div>
      </div>
    </div>`;
  }

  let palDebounce = null;

  function initPalette() {
    document.body.insertAdjacentHTML('beforeend', paletteMarkup());
    const overlay = $('mxPaletteOverlay');
    const input = $('mxPaletteInput');
    const results = $('mxPaletteResults');
    const status = $('mxPaletteStatus');

    /* --- open / close ---------------------------------------------------- */
    MXFX.openPalette = function (seedQuery) {
      if (MXFX._state.paletteOpen) {
        if (seedQuery != null) { input.value = seedQuery; runPaletteSearch(true); }
        input.focus();
        input.select();
        return;
      }
      MXFX._state.paletteOpen = true;
      MXFX._state.prevFocus = document.activeElement;
      overlay.hidden = false;
      // force reflow so the entrance transition plays
      void overlay.offsetWidth;
      overlay.classList.add('open');
      document.body.classList.add('no-scroll');
      if (seedQuery != null) input.value = seedQuery;
      input.focus();
      input.select();
      renderPaletteResults(seedQuery != null ? 'seed' : 'idle');
      if (seedQuery != null) runPaletteSearch(true);
      logEv('palette_open', {});
    };
    MXFX.closePalette = function () {
      if (!MXFX._state.paletteOpen) return;
      clearTimeout(palDebounce);
      MXFX._state.palSeq += 1;
      MXFX._state.paletteOpen = false;
      overlay.classList.remove('open');
      // Never unlock scrolling if the theater modal still needs it
      if (!MXFX._state.theater.open && !MXFX._state.theater.docked) {
        document.body.classList.remove('no-scroll');
      }
      setTimeout(() => { if (!MXFX._state.paletteOpen) overlay.hidden = true; }, 230);
      try {
        const prev = MXFX._state.prevFocus;
        // Restoring focus to the home search box would immediately re-open the
        // palette (it opens on focus) — skip it to avoid a close/open loop.
        const homeIn = $('homeSearchInput');
        if (prev && prev !== homeIn && prev.focus) prev.focus();
      } catch (_) {}
    };

    /* --- keyboard: Ctrl/Cmd+K anywhere, Esc, arrows, Enter --------------- */
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        MXFX._state.paletteOpen ? MXFX.closePalette() : MXFX.openPalette();
        return;
      }
      if (e.key === '/' && !MXFX._state.paletteOpen) {
        const _t = e.target; const _tag = ((_t && _t.tagName) || '').toLowerCase();
        const _typing = _tag === 'input' || _tag === 'textarea' || _tag === 'select' || (_t && _t.isContentEditable);
        if (!_typing) {
          e.preventDefault();
          e.stopImmediatePropagation(); // supersede the legacy openSearchPage('/') shortcut
          MXFX.openPalette();
          return;
        }
      }
      if (!MXFX._state.paletteOpen) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); MXFX.closePalette(); return; }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        movePaletteActive(1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        movePaletteActive(-1);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        executePaletteRow(MXFX._state.palActive);
      }
    }, true); // capture so Esc/Ctrl+K win over other app shortcuts

    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) MXFX.closePalette(); });
    input.addEventListener('input', () => runPaletteSearch());

    /* --- facet chips ----------------------------------------------------- */
    $('mxPaletteChips').addEventListener('click', (e) => {
      const chip = e.target.closest('.mx-fchip');
      if (!chip) return;
      const key = chip.dataset.facet;
      MXFX._state.facets[key] = chip.dataset.facetVal;
      $( 'mxPaletteChips').querySelectorAll(`[data-facet="${key}"]`).forEach((c) => {
        const on = c.dataset.facetVal === MXFX._state.facets[key];
        c.classList.toggle('active', on);
        c.setAttribute('aria-pressed', String(on));
      });
      runPaletteSearch(true);
    });

    /* --- clicks inside results ------------------------------------------- */
    results.addEventListener('click', (e) => {
      const row = e.target.closest('.mx-pal-row');
      if (row) { executePaletteRow(+row.dataset.rowIdx); return; }
      // The ✕ inside a recent chip must win over the chip's own query action
      const drop = e.target.closest('[data-pal-drop]');
      if (drop) {
        const rec = lsGet(LS.recent, []).filter((q) => q !== drop.dataset.palDrop);
        lsSet(LS.recent, rec);
        renderPaletteResults('idle');
        return;
      }
      const quick = e.target.closest('[data-pal-quick]');
      if (quick) {
        if (quick.dataset.palClear === 'recents') { lsSet(LS.recent, []); renderPaletteResults('idle'); return; }
        input.value = quick.dataset.palQuick;
        input.focus();
        runPaletteSearch(true);
        return;
      }
      const cta = e.target.closest('[data-pal-cta]');
      if (cta) {
        const kind = cta.dataset.palCta;
        if (kind === 'imdb') {
          const q = (input.value || '').trim();
          MXFX.closePalette();
          if (/^tt\d{5,12}$/i.test(q)) { if (typeof directPlay === 'function') directPlay(q); return; }
          MXFX.streamViaImdbBar(q);
        } else if (kind === 'request') {
          const rq = (input.value || '').trim();
          if (rq) {
            const list = lsGet(LS.requests, []).filter((x) => x.q !== rq);
            list.unshift({ q: rq, ts: Date.now() });
            lsSet(LS.requests, list.slice(0, 40));
            try { if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(rq); } catch (_) {}
            logEv('search_request', { query: rq.slice(0, 80) });
            toast(`Request saved for \u201c${rq}\u201d — copied to your clipboard`, 'success');
          }
        } else if (kind === 'allregions') {
          MXFX._state.facets.region = 'all';
          refreshFacetChips();
          runPaletteSearch(true);
        } else if (kind === 'retry') {
          runPaletteSearch(true);
        }
      }
    });

    /* --- the home search box opens the palette on click ------------------ */
    const homeIn = $('homeSearchInput');
    if (homeIn) {
      const openFromBox = (e) => {
        if (MXFX._state.paletteOpen) return;
        if (e) e.preventDefault();
        MXFX.openPalette();
      };
      homeIn.addEventListener('click', openFromBox);
      homeIn.addEventListener('focus', openFromBox);
      // If anything still types into the legacy box, mirror it into the palette
      homeIn.addEventListener('input', () => {
        if (!MXFX._state.paletteOpen) return;
        input.value = homeIn.value;
        homeIn.value = '';
        runPaletteSearch();
      });
    }

    function refreshFacetChips() {
      $('mxPaletteChips').querySelectorAll('.mx-fchip').forEach((c) => {
        const on = MXFX._state.facets[c.dataset.facet] === c.dataset.facetVal;
        c.classList.toggle('active', on);
        c.setAttribute('aria-pressed', String(on));
      });
    }

    /* --- debounced instant search ---------------------------------------- */
    function runPaletteSearch(immediate) {
      clearTimeout(palDebounce);
      /* Invalidate immediately, not only when the debounced request starts.
         This closes the window where an old response can paint during the
         debounce or after the input has been cleared. */
      const scheduledSeq = ++MXFX._state.palSeq;
      const q = input.value.trim();
      MXFX._state.palQuery = q;
      if (!q) { renderPaletteResults('idle'); return; }
      if (status) status.textContent = 'Searching…';
      palDebounce = setTimeout(() => {
        if (scheduledSeq !== MXFX._state.palSeq || q !== input.value.trim()) return;
        executePaletteSearch(q);
      }, immediate ? 60 : 210);
    }

    async function executePaletteSearch(q) {
      if (!q.trim()) { renderPaletteResults('idle'); return; }
      const seq = ++MXFX._state.palSeq;
      const F = { ...MXFX._state.facets };
      const resultsEl = $('mxPaletteResults');
      resultsEl.innerHTML = `<div class="mx-pal-loading"><div class="spinner"></div><span>Deep searching catalogs, Live TV &amp; music…</span></div>`;

      try {
        /* IMDb ID → Instant Streamer pin-row (always first, zero latency) */
        const imdbMatch = q.match(/^tt\d{5,12}$/i);
        const imdbRow = imdbMatch ? [{
          kind: 'imdb', id: imdbMatch[0],
          title: `Instant Streamer — ${imdbMatch[0]}`,
          meta: 'Firebase multi-server direct play'
        }] : [];

        let titles = [];
        let liveRows = [];
        let musicRows = [];

        const needTitles = F.type === 'all' || F.type === 'movie' || F.type === 'series';
        const needLive = F.type === 'all' || F.type === 'live';
        const needMusic = F.type === 'all' || F.type === 'music';

        const jobs = [];
        if (needTitles) {
          if (F.region === 'pk' || F.region === 'in') {
            jobs.push((async () => {
              const lang = F.region === 'pk' ? 'ur' : 'hi';
              const [mv, sv] = await Promise.allSettled([
                API.regional('movie', lang, 0, 24),
                API.regional('series', lang, 0, 24)
              ]);
              let merged = [...(mv.status === 'fulfilled' ? mv.value : []), ...(sv.status === 'fulfilled' ? sv.value : [])];
              if (F.type === 'movie') merged = merged.filter((i) => i.type !== 'series');
              else if (F.type === 'series') merged = merged.filter((i) => i.type === 'series');
              const needle = q.toLowerCase();
              return needle ? merged.filter((i) => (i.title || '').toLowerCase().includes(needle)) : merged;
            })());
          } else {
            jobs.push((async () => {
              const { movies, series } = await API.search(q);
              let list = [...(series || []), ...(movies || [])];
              if (F.type === 'movie') list = (movies || []);
              else if (F.type === 'series') list = (series || []);
              return list;
            })());
          }
        }
        if (needLive && q) {
          jobs.push((async () => {
            const pool = [...(S.nowireChannels || []), ...(S.currentLiveList || []), ...(S.customChannels || [])];
            const seen = new Set();
            const needle = q.toLowerCase();
            return pool.filter((c) => {
              const k = (c.name || '').toLowerCase();
              if (seen.has(k) || !k.includes(needle)) return false;
              seen.add(k);
              return true;
            }).slice(0, 6);
          })());
        }
        if (needMusic && q.length >= 2) {
          jobs.push((async () => {
            try {
              const data = await musicApiGet(`/search/songs?query=${encodeURIComponent(q)}&limit=8`);
              const raw = data?.data?.results || data?.results || [];
              return raw.map(normalizeSong).filter((s) => (s.audioUrl || s.videoId)).slice(0, 6);
            } catch (_) { return []; }
          })());
        }
        /* YouTube VOD & Shorts (skipped when unrateable facets are active so
           min-rating / year / genre filters stay honest) */
        let ytRows = [];
        const needYt = q.length >= 2 && (F.type === 'all' || F.type === 'movie' || F.type === 'series') &&
          F.rating === 'all' && F.year === 'all' && F.genre === 'all';
        if (needYt) {
          jobs.push((async () => {
            try {
              const data = await _fetch(api(`/api/youtube?q=${encodeURIComponent(q)}&tab=all&limit=8`), 1, 600000);
              const vids = [...((data && data.videos) || []), ...(((data && data.shorts) || []).map((v) => Object.assign({}, v, { _short: true })))];
              return vids.filter((v) => v && v.videoId).slice(0, 5);
            } catch (_) { return []; }
          })());
        }

        const settled = await Promise.allSettled(jobs);
        if (seq !== MXFX._state.palSeq) return; // superseded by a newer keystroke

        let idx = 0;
        if (needTitles) {
          const r = settled[idx++];
          titles = r.status === 'fulfilled' ? (r.value || []) : [];
        }
        if (needLive && q) {
          const r = settled[idx++];
          liveRows = r.status === 'fulfilled' ? (r.value || []) : [];
        }
        if (needMusic && q.length >= 2) {
          const r = settled[idx++];
          musicRows = r.status === 'fulfilled' ? (r.value || []) : [];
        }
        if (needYt) {
          const r = settled[idx++];
          ytRows = r.status === 'fulfilled' ? (r.value || []) : [];
        }

        /* --- facet post-filters ------------------------------------------- */
        const genreNeedle = F.genre !== 'all' ? F.genre.toLowerCase().replace(/[^a-z]/g, '') : '';
        titles = titles.filter((i) => {
          if (!i || !i.id) return false;
          if (F.rating !== 'all') {
            const r = parseFloat(i.rating);
            if (!Number.isFinite(r) || r < parseFloat(F.rating)) return false;
          }
          if (F.year !== 'all' && String(i.year || '').slice(0, 4) !== F.year) return false;
          if (genreNeedle) {
            const hit = (i.genres || []).some((g) => {
              const n = String(g).toLowerCase().replace(/[^a-z]/g, '');
              return n.includes(genreNeedle) || genreNeedle.includes(n) ||
                (genreNeedle === 'scifi' && n.includes('sciencefiction'));
            });
            if (!hit) return false;
          }
          return true;
        });
        // stable de-dupe (same title can arrive from TMDB + Cinemeta)
        const seenIds = new Set();
        titles = titles.filter((i) => {
          const k = i.id || `${i.title}:${i.year}`;
          if (seenIds.has(k)) return false;
          seenIds.add(k);
          return true;
        });

        MXFX._state.palRows = [];
        renderPaletteResults('results', { imdbRow, titles: titles.slice(0, 14), liveRows, musicRows, ytRows, q });
        if (status) {
          const n = imdbRow.length + Math.min(titles.length, 14) + liveRows.length + musicRows.length + ytRows.length;
          status.textContent = n ? `${n} result${n === 1 ? '' : 's'}` : 'No matches';
        }
        if (q.length > 2) logEv('deep_search', { query: q.slice(0, 80), resultCount: titles.length + liveRows.length + musicRows.length, type: F.type, region: F.region });
      } catch (err) {
        if (seq !== MXFX._state.palSeq) return;
        resultsEl.innerHTML = `
          <div class="mx-pal-zero">
            <div class="mx-pal-zero-icon"><i class="fas fa-wifi"></i></div>
            <h4>Search hit a snag</h4>
            <p>Check your connection and try again — or jump straight to the Instant Streamer with an IMDb ID.</p>
            <button type="button" class="mx-pal-quick" data-pal-cta="retry">Retry search</button>
          </div>`;
      }
    }

    /* --- result painting -------------------------------------------------- */
    function renderPaletteResults(mode, data) {
      const resultsEl = $('mxPaletteResults');
      MXFX._state.palRows = [];
      MXFX._state.palActive = -1;

      if (mode === 'idle' || mode === 'seed') {
        clearTimeout(palDebounce);
        MXFX._state.palSeq += 1;
        const recents = lsGet(LS.recent, []);
        let html = '';
        if (recents.length) {
          html += `<div class="mx-pal-section"><span>Recent searches</span>
            <button type="button" data-pal-clear="recents">Clear all</button></div>
            <div class="mx-pal-chip-row">${recents.map((q) => `
              <button type="button" class="mx-pal-quick" data-pal-quick="${esc(q)}">${esc(q)}
                <span class="x" data-pal-drop="${esc(q)}" title="Remove from recents">✕</span>
              </button>`).join('')}</div>`;
        }
        html += `<div class="mx-pal-section"><span>Trending now</span></div>
          <div class="mx-pal-chip-row">${TRENDING_QUERIES.map((q) => `
            <button type="button" class="mx-pal-quick" data-pal-quick="${esc(q)}"><i class="fas fa-fire" style="color:var(--accent);margin-right:5px;font-size:9px"></i>${esc(q)}</button>`).join('')}</div>
          <div class="mx-pal-zero" style="padding-top:14px">
            <p style="margin-bottom:0">Search across <strong style="color:var(--text)">Movies, Web Series, Live TV &amp; Music</strong> — or paste an IMDb ID like <strong style="color:var(--gold)">tt1375666</strong> to stream instantly.</p>
          </div>`;
        resultsEl.innerHTML = html;
        const inputEl = $('mxPaletteInput');
        if (inputEl) inputEl.removeAttribute('aria-activedescendant');
        if (mode === 'idle' && status) status.textContent = 'Type to search everything';
        return;
      }

      const { imdbRow = [], titles = [], liveRows = [], musicRows = [], ytRows = [], q = '' } = data || {};
      const rows = [];

      imdbRow.forEach((r) => rows.push(r));
      titles.forEach((t) => rows.push({ kind: 'title', item: t }));
      liveRows.forEach((c) => rows.push({ kind: 'live', item: c }));
      musicRows.forEach((s) => rows.push({ kind: 'music', item: s }));
      ytRows.forEach((v) => rows.push({ kind: 'yt', item: v }));

      if (!rows.length) {
        const zeroQ = esc(q);
        resultsEl.innerHTML = `
          <div class="mx-pal-zero">
            <div class="mx-pal-zero-icon"><i class="fas fa-clapperboard"></i></div>
            <h4>No matches for “${zeroQ}”</h4>
            <p>Nothing in this filter matched. Try a different spelling, switch the region, or stream it directly with an IMDb ID.</p>
            <div class="mx-pal-chip-row">
              ${TRENDING_QUERIES.slice(0, 5).map((t) => `<button type="button" class="mx-pal-quick" data-pal-quick="${esc(t)}">${esc(t)}</button>`).join('')}
            </div>
            ${MXFX._state.facets.region !== 'all' ? `<button type="button" class="mx-pal-quick" data-pal-cta="allregions" style="margin-top:6px"><i class="fas fa-earth-asia" style="margin-right:5px"></i> Search all regions instead</button>` : ''}
            <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center">
              <button type="button" class="mx-pal-cta" data-pal-cta="imdb"><i class="fas fa-bolt"></i> Try streaming via IMDb ID</button>
              <button type="button" class="mx-pal-cta" data-pal-cta="request" style="background:linear-gradient(135deg,var(--cyan),#0091b3)"><i class="fas fa-paper-plane"></i> Request &ldquo;${zeroQ}&rdquo;</button>
            </div>
          </div>`;
        return;
      }

      let html = '';
      if (imdbRow.length) {
        html += `<div class="mx-pal-section"><span>Instant IMDb Streamer</span></div>`;
        imdbRow.forEach((r) => {
          const idx = rows.indexOf(r);
          html += `
          <div class="mx-pal-row mx-pal-imdb" id="mxPalRow-${idx}" role="option" aria-selected="false" tabindex="-1" data-row-idx="${idx}">
            <div class="mx-pal-poster"><i class="fas fa-bolt"></i></div>
            <div class="mx-pal-info">
              <div class="mx-pal-title">${esc(r.title)}</div>
              <div class="mx-pal-meta">${esc(r.meta)}</div>
            </div>
            <span class="mx-pal-tag gold">STREAM</span>
            <span class="mx-pal-go">↵</span>
          </div>`;
        });
      }

      const titleSlice = titles.slice(0, 14);
      if (titleSlice.length) {
        html += `<div class="mx-pal-section"><span>Movies &amp; Series</span></div>`;
        titleSlice.forEach((t) => {
          const idx = rows.indexOf(rows.find((r) => r.kind === 'title' && r.item === t));
          const poster = safeArtwork(t.poster);
          html += `
          <div class="mx-pal-row" id="mxPalRow-${idx}" role="option" aria-selected="false" tabindex="-1" data-row-idx="${idx}">
            ${poster ? `<img class="mx-pal-poster" src="${esc(poster)}" alt="" width="40" height="56" loading="lazy" decoding="async" onerror="this.style.display='none'">`
                    : `<div class="mx-pal-poster"></div>`}
            <div class="mx-pal-info">
              <div class="mx-pal-title">${esc(t.title)}
                ${t.aiSuggested ? '<span class="mx-pal-tag">AI</span>' : ''}
                ${t.type === 'series' ? '<span class="mx-pal-tag red">SERIES</span>' : ''}
              </div>
              <div class="mx-pal-meta">${esc(t.year || '')}${(t.genres || []).length ? ' • ' + esc(t.genres.slice(0, 2).join(', ')) : ''}</div>
              <div class="mx-pal-tags">
                ${(t.genres || []).slice(0, 2).map((g) => `<span class="mx-pal-tag">${esc(g)}</span>`).join('')}
                ${t.notYetReleased ? '<span class="mx-pal-tag gold">UPCOMING</span>' : ''}
              </div>
            </div>
            ${t.rating ? `<span class="mx-pal-rating"><i class="fas fa-star"></i>${esc(t.rating)}</span>` : ''}
            <span class="mx-pal-go">↵</span>
          </div>`;
        });
      }

      if (liveRows.length) {
        html += `<div class="mx-pal-section"><span>Live TV</span></div>`;
        liveRows.forEach((c) => {
          const idx = rows.indexOf(rows.find((r) => r.kind === 'live' && r.item === c));
          html += `
          <div class="mx-pal-row" id="mxPalRow-${idx}" role="option" aria-selected="false" tabindex="-1" data-row-idx="${idx}">
            <div class="mx-pal-poster round" style="display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,rgba(229,9,20,.75),rgba(140,5,14,.9));color:#fff;font-size:15px"><i class="fas fa-tower-broadcast"></i></div>
            <div class="mx-pal-info">
              <div class="mx-pal-title">${esc(c.name)}</div>
              <div class="mx-pal-meta">${esc(c.country || '')} • Live stream</div>
            </div>
            <span class="mx-pal-tag red">LIVE</span>
            <span class="mx-pal-go">↵</span>
          </div>`;
        });
      }

      if (musicRows.length) {
        html += `<div class="mx-pal-section"><span>Music</span></div>`;
        musicRows.forEach((s) => {
          const idx = rows.indexOf(rows.find((r) => r.kind === 'music' && r.item === s));
          const image = safeArtwork(s.image);
          html += `
          <div class="mx-pal-row" id="mxPalRow-${idx}" role="option" aria-selected="false" tabindex="-1" data-row-idx="${idx}">
            ${image ? `<img class="mx-pal-poster round" src="${esc(image)}" alt="" width="44" height="44" loading="lazy" onerror="this.style.display='none'">`
                     : `<div class="mx-pal-poster round" style="display:flex;align-items:center;justify-content:center;background:rgba(0,210,255,.14);color:var(--cyan)"><i class="fas fa-music"></i></div>`}
            <div class="mx-pal-info">
              <div class="mx-pal-title">${esc(s.title)}</div>
              <div class="mx-pal-meta">${esc(s.artist || '')}</div>
            </div>
            <span class="mx-pal-tag">PLAY</span>
            <span class="mx-pal-go">↵</span>
          </div>`;
        });
      }

      if (ytRows.length) {
        html += `<div class="mx-pal-section"><span>YouTube — trailers, scenes &amp; shorts</span></div>`;
        ytRows.forEach((v) => {
          const idx = rows.indexOf(rows.find((r) => r.kind === 'yt' && r.item === v));
          const thumb = safeArtwork(v.thumbHq || v.thumb);
          html += `
          <div class="mx-pal-row" id="mxPalRow-${idx}" role="option" aria-selected="false" tabindex="-1" data-row-idx="${idx}">
            ${thumb ? `<img class="mx-pal-poster" src="${esc(thumb)}" alt="" width="40" height="56" loading="lazy" onerror="this.style.display='none'">`
              : `<div class="mx-pal-poster" style="display:flex;align-items:center;justify-content:center;background:rgba(255,0,51,.16);color:#ff3b5c"><i class="fab fa-youtube"></i></div>`}
            <div class="mx-pal-info">
              <div class="mx-pal-title">${esc(v.title || 'YouTube video')}</div>
              <div class="mx-pal-meta">${esc(v.channel || '')}${v.views ? ' • ' + esc(v.views) : ''}</div>
            </div>
            <span class="mx-pal-tag ${v._short ? '' : 'gold'}">${v._short ? 'SHORT' : 'VIDEO'}</span>
            <span class="mx-pal-go">↵</span>
          </div>`;
        });
      }

      resultsEl.innerHTML = html;
      MXFX._state.palRows = rows;
      movePaletteActive(1); // preselect the first row
    }

    function movePaletteActive(delta) {
      const nodes = Array.from($('mxPaletteResults').querySelectorAll('.mx-pal-row'));
      if (!nodes.length) { MXFX._state.palActive = -1; return; }
      let next = MXFX._state.palActive + delta;
      if (next < 0) next = 0;
      if (next >= nodes.length) next = nodes.length - 1;
      MXFX._state.palActive = next;
      const input = $('mxPaletteInput');
      nodes.forEach((n, i) => {
        const on = i === next;
        n.classList.toggle('active', on);
        n.setAttribute('aria-selected', String(on));
        if (on) {
          if (input && n.id) input.setAttribute('aria-activedescendant', n.id);
          n.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
        }
      });
    }

    function executePaletteRow(rowIdx) {
      const rows = MXFX._state.palRows;
      const row = rows[rowIdx];
      if (!row) return;
      const q = MXFX._state.palQuery;

      const remember = (text) => {
        if (!text || text.length < 2) return;
        const rec = lsGet(LS.recent, []).filter((x) => x !== text);
        rec.unshift(text);
        lsSet(LS.recent, rec.slice(0, 8));
      };

      if (row.kind === 'imdb') {
        remember(q);
        MXFX.closePalette();
        if (typeof directPlay === 'function') directPlay(row.id);
        return;
      }
      if (row.kind === 'title') {
        remember(q);
        MXFX.closePalette();
        openPlayer(row.item);
        return;
      }
      if (row.kind === 'live') {
        remember(q);
        MXFX.closePalette();
        switchView('live');
        setTimeout(() => openLivePlayer(row.item), 60);
        return;
      }
      if (row.kind === 'yt') {
        remember(q);
        MXFX.closePalette();
        MXFX.openTheater({
          videoId: row.item.videoId,
          title: row.item.title || 'YouTube Video',
          sub: [row.item.channel, row.item.views].filter(Boolean).join(' \u2022 '),
          aspect: row.item._short ? '9:16' : '16:9'
        });
        return;
      }
      if (row.kind === 'music') {
        remember(q);
        MXFX.closePalette();
        switchView('music');
        setTimeout(() => {
          try {
            musicState.queue = [row.item];
            playMusicAt(0);
          } catch (_) {}
        }, 80);
      }
    }

    MXFX.streamViaImdbBar = function (prefill) {
      switchView('home');
      setTimeout(() => {
        const di = $('directInput');
        if (di) {
          di.value = /^tt\d{5,12}$/i.test(prefill || '') ? prefill : '';
          di.focus();
          di.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
        }
        toast('⚡ Paste an IMDb ID (e.g. tt1375666) to stream instantly', 'info');
      }, 140);
    };
  }

  /* ==========================================================================
     6. UNIVERSAL THEATER — youtube-nocookie embeds + floating mini dock
     ======================================================================== */
  function theaterMarkup() {
    return `
    <div class="mx-theater-overlay" id="mxTheaterOverlay" hidden>
      <div class="mx-theater" id="mxTheater" role="dialog" aria-modal="true" aria-label="Cinema Theater Player">
        <div class="mx-theater-head">
          <div class="mx-theater-titles">
            <span class="mx-theater-pill"><span class="mx-theater-dot"></span> Now Playing</span>
            <div class="mx-theater-title" id="mxTheaterTitle">—</div>
            <div class="mx-theater-sub" id="mxTheaterSub"></div>
          </div>
          <div class="mx-theater-tools">
            <button type="button" class="mx-theater-tool" id="mxTheaterLightsBtn" aria-pressed="false" aria-label="Toggle Lights Out theater dimmer" data-tip="Lights Out">
              <i class="fas fa-lightbulb"></i><span>Lights Out</span>
            </button>
            <button type="button" class="mx-theater-tool" id="mxTheaterAutoplayBtn" aria-pressed="true" aria-label="Toggle autoplay on open" data-tip="Autoplay on open">
              <i class="fas fa-forward"></i><span>Autoplay</span>
            </button>
            <button type="button" class="mx-theater-tool" id="mxTheaterMinBtn" aria-label="Minimize to floating corner player" data-tip="Minimize to corner">
              <i class="fas fa-down-left-and-up-right-to-center"></i><span>Minimize</span>
            </button>
            <a class="mx-theater-tool" id="mxTheaterYtLink" href="#" target="_blank" rel="noopener noreferrer" aria-label="Open on YouTube" data-tip="Open on YouTube">
              <i class="fab fa-youtube" style="color:#ff3b5c"></i>
            </a>
            <button type="button" class="mx-theater-tool mx-theater-x" id="mxTheaterCloseBtn" aria-label="Close theater player" data-tip="Close">
              <i class="fas fa-xmark"></i>
            </button>
          </div>
        </div>
        <div class="mx-theater-stage" id="mxTheaterStage"></div>
        <div class="ad-banner-slot mx-theater-ad"></div>
        <div class="mx-theater-foot">
          <span><i class="fas fa-shield-halved" style="color:var(--cyan);margin-right:5px"></i> Private youtube-nocookie.com embed • <span id="mxTheaterAspectLabel">16:9 adaptive</span></span>
          <span><kbd>Esc</kbd> close <kbd>M</kbd> minimize</span>
        </div>
      </div>
    </div>
    <div class="mx-dock" id="mxFloatingDock" hidden aria-label="Floating mini player">
      <div class="mx-dock-head">
        <span class="mx-theater-dot"></span>
        <span id="mxDockTitle">Playing</span>
        <i class="fas fa-grip-horizontal" style="opacity:.4;font-size:10px"></i>
      </div>
      <div class="mx-dock-frame" id="mxDockFrame"></div>
      <div class="mx-dock-actions">
        <span class="mx-dock-controls">
          <button type="button" class="mx-dock-play" id="mxDockPlayBtn" aria-label="Pause"><i class="fas fa-pause"></i></button>
          <button type="button" class="mx-dock-mute" id="mxDockMuteBtn" aria-label="Mute"><i class="fas fa-volume-high"></i></button>
        </span>
        <button type="button" id="mxDockRestoreBtn" aria-label="Restore full theater"><i class="fas fa-up-right-and-down-left-from-center"></i> Restore</button>
        <button type="button" class="mx-dock-close" id="mxDockCloseBtn" aria-label="Stop and close player"><i class="fas fa-xmark"></i> Close</button>
      </div>
    </div>`;
  }

  function initTheater() {
    document.body.insertAdjacentHTML('beforeend', theaterMarkup());
    const overlay = $('mxTheaterOverlay');
    const theater = $('mxTheater');
    const stage = $('mxTheaterStage');
    const dock = $('mxFloatingDock');
    const dockFrame = $('mxDockFrame');
    const theaterHead = theater.querySelector('.mx-theater-head');
    const theaterFoot = theater.querySelector('.mx-theater-foot');
    const theaterAd = theater.querySelector('.mx-theater-ad');
    const T = MXFX._state.theater;

    T.autoplay = lsGet(LS.theaterAutoplay, true) !== false;

    /* A column flex item with width:auto and a max-height can resolve to a
       zero-width stage (and then a 0×0 iframe), especially in landscape.
       Measure the chrome instead of guessing a viewport-only height. The
       stage gets an explicit aspect-ratio box; header, footer, borders and
       any confirmed/house ad retain their own space. */
    let theaterFitFrame = 0;
    function fitTheaterStage() {
      theaterFitFrame = 0;
      if (!T.open || T.docked || overlay.hidden || !overlay.clientWidth || !overlay.clientHeight) return;
      const overlayStyle = window.getComputedStyle(overlay);
      const px = value => Number.parseFloat(value) || 0;
      const availableWidth = Math.max(0, overlay.clientWidth - px(overlayStyle.paddingLeft) - px(overlayStyle.paddingRight));
      const availableHeight = Math.max(0, overlay.clientHeight - px(overlayStyle.paddingTop) - px(overlayStyle.paddingBottom));
      const cssMaxHeight = px(window.getComputedStyle(theater).maxHeight);
      const heightBudget = Math.max(0, Math.min(availableHeight, cssMaxHeight || availableHeight));
      const vertical = T.aspect === '9:16';
      const ratio = vertical ? 9 / 16 : 16 / 9;
      const shortLandscape = window.matchMedia && window.matchMedia('(max-height: 520px) and (orientation: landscape)').matches;
      let theaterWidth = Math.min(vertical ? 460 : 1120, availableWidth);
      // In a short landscape the compact header/footer need only ~82px.
      // Let the whole dialog shrink to the video instead of leaving a wide,
      // mostly empty card around a small stage.
      if (shortLandscape && !vertical) {
        theaterWidth = Math.min(theaterWidth, Math.max(280, (heightBudget - 82) * ratio + 2));
      }
      theater.style.width = `${theaterWidth}px`;
      theater.style.maxWidth = 'none';
      // Reading these after setting the width is intentional: narrow headers
      // and footers can wrap, and their real height belongs in the budget.
      const borderX = Math.max(0, theater.offsetWidth - theater.clientWidth);
      const borderY = Math.max(0, theater.offsetHeight - theater.clientHeight);
      let adHeight = 0;
      if (theaterAd) {
        const adStyle = window.getComputedStyle(theaterAd);
        if (adStyle.display !== 'none' && theaterAd.offsetHeight > 0) {
          adHeight = theaterAd.offsetHeight + px(adStyle.marginTop) + px(adStyle.marginBottom);
        }
      }
      const chromeHeight = theaterHead.offsetHeight + theaterFoot.offsetHeight + borderY + adHeight;
      const stageHeight = Math.max(0, heightBudget - chromeHeight);
      const stageWidth = Math.max(0, Math.min(theaterWidth - borderX, stageHeight * ratio));
      stage.style.width = `${stageWidth}px`;
      stage.style.height = `${stageWidth / ratio}px`;
      stage.style.maxHeight = 'none';
    }
    function scheduleTheaterFit() {
      if (theaterFitFrame || typeof window.requestAnimationFrame !== 'function') return;
      theaterFitFrame = window.requestAnimationFrame(fitTheaterStage);
    }
    window.addEventListener('resize', scheduleTheaterFit, { passive: true });
    window.addEventListener('orientationchange', scheduleTheaterFit, { passive: true });
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', scheduleTheaterFit, { passive: true });
    }
    if (typeof window.ResizeObserver === 'function') {
      const theaterResizeObserver = new window.ResizeObserver(scheduleTheaterFit);
      [theaterHead, theaterFoot, theaterAd].forEach(el => { if (el) theaterResizeObserver.observe(el); });
    }
    if (typeof window.MutationObserver === 'function' && theaterAd) {
      const theaterAdObserver = new window.MutationObserver(scheduleTheaterFit);
      theaterAdObserver.observe(theaterAd, {
        attributes: true, attributeFilter: ['class', 'style', 'hidden'], childList: true, subtree: true
      });
    }

    function embedUrl(videoId) {
      const auto = T.autoplay ? 1 : 0;
      return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=${auto}&rel=0&modestbranding=1&playsinline=1&enablejsapi=1&origin=${encodeURIComponent(window.location.origin)}`;
    }

    function buildFrame(videoId) {
      const f = document.createElement('iframe');
      f.src = embedUrl(videoId);
      f.title = T.title ? `${T.title} — MIZANFLIX Theater` : 'MIZANFLIX Theater Player';
      f.loading = 'lazy';
      f.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen';
      f.referrerPolicy = 'strict-origin-when-cross-origin';
      // Deep-check detector: raw enablejsapi iframes stay SILENT until the
      // parent sends the `listening` handshake — without it a healthy,
      // playing video looks dead and gets covered by a false fallback.
      // On load: handshake first, then only after 5s of TOTAL silence from
      // THIS frame do we even consider the fallback (and re-verify then).
      f.addEventListener('load', () => {
        ytHandshake();
        clearTimeout(_theaterLoadTimer);
        _theaterLoadTimer = setTimeout(() => {
          if (T.open && T.videoId === videoId && !_theaterReady) requestTheaterFallback(videoId, 'no response');
        }, 5000);
      });
      return f;
    }

    function syncAutopress() {
      const b = $('mxTheaterAutoplayBtn');
      if (b) b.setAttribute('aria-pressed', String(T.autoplay));
    }
    syncAutopress();

    /* --- iframe command channel (enablejsapi=1) for dock Play/Pause/Mute -- */
    function ytCmd(func, args) {
      const f = dockFrame.querySelector('iframe') || stage.querySelector('iframe');
      try {
        if (f && f.contentWindow) f.contentWindow.postMessage(JSON.stringify({ event: 'command', func, args: args || [] }), '*');
      } catch (_) {}
    }
    function syncDockControls() {
      const pb = $('mxDockPlayBtn');
      if (pb) {
        pb.setAttribute('aria-label', MXFX._state.ytPaused ? 'Play' : 'Pause');
        pb.innerHTML = `<i class="fas ${MXFX._state.ytPaused ? 'fa-play' : 'fa-pause'}"></i>`;
      }
      const mb = $('mxDockMuteBtn');
      if (mb) {
        mb.setAttribute('aria-label', MXFX._state.ytMuted ? 'Unmute' : 'Mute');
        mb.innerHTML = `<i class="fas ${MXFX._state.ytMuted ? 'fa-volume-xmark' : 'fa-volume-high'}"></i>`;
      }
    }
    function applyDockTransform() {
      const off = MXFX._state.dockOffsets || { x: 0, y: 0 };
      // The fixed footer and tab bar are already reserved by --fixed-bottom-
      // clearance in CSS. A second footer IntersectionObserver lift would
      // fire permanently because the footer is always in the viewport.
      dock.style.transform = `translate(${off.x}px, ${off.y}px)`;
    }

    /* --- public open ------------------------------------------------------ */
    /* Extract a bare 11-char YouTube ID from raw IDs, /shorts/ID, watch?v=ID,
       youtu.be/ID, /embed/ID or /live/ID. Shorts cards sometimes carry a
       watchUrl instead of a clean videoId, and feeding a full URL into the
       theater used to build a broken /embed/https%3A%2F... frame. */
    function extractYouTubeId(raw) {
      const s = String(raw || '').trim();
      if (!s) return '';
      if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
      const m = s.match(/(?:youtu\.be\/|youtube\.com\/(?:shorts\/|embed\/|live\/|v\/)|youtube-nocookie\.com\/embed\/)([A-Za-z0-9_-]{11})/);
      if (m) return m[1];
      const q = s.match(/[?&]v=([A-Za-z0-9_-]{11})/);
      return q ? q[1] : '';
    }
    MXFX.extractYouTubeId = extractYouTubeId;

    /* --- embed-refusal guard ----------------------------------------------
       YouTube refuses some embeds (error 150 = embedding disabled by the
       owner, 153 = video invalid, 100/101 = not found/private). Instead of a
       blank/broken frame, swap the stage for a real fallback card: thumbnail,
       title, an "Open on YouTube" link and Retry. A silent no-ready timeout
       catches cases where the player never answers at all. */
    let _theaterGuardTimer = null;
    let _theaterLoadTimer = null;
    let _theaterVerifyTimer = null;
    let _theaterReady = false;
    let _theaterFallbackShown = false;
    let _altQuery = '';
    const _altTried = new Set();

    function clearTheaterTimers() {
      clearTimeout(_theaterGuardTimer);
      clearTimeout(_theaterLoadTimer);
      clearTimeout(_theaterVerifyTimer);
      _theaterGuardTimer = null;
      _theaterLoadTimer = null;
      _theaterVerifyTimer = null;
    }

    function markTheaterReady() {
      _theaterReady = true;
      clearTheaterTimers(); // any event from our frame cancels every fallback path
    }

    /* Wake an enablejsapi embed: YouTube only starts reporting (onReady /
       onStateChange …) after the parent posts `listening`; also ping current
       state so a live-but-quiet player answers immediately. */
    function ytHandshake() {
      const f = (stage && stage.querySelector('iframe')) || (dockFrame && dockFrame.querySelector('iframe'));
      if (!f || !f.contentWindow) return null;
      try {
        f.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 'mizanflix-theater' }), '*');
        f.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'getPlayerState', args: [], id: 'mizanflix-theater' }), '*');
      } catch (_) {}
      return f;
    }

    /* Timeout fired → DEEP CHECK before covering anything: re-handshake and
       wait 2.5s for ANY message from THEATER's own frame. Only total silence
       (truly dead / embedding-blocked embed) shows the fallback card — a
       video that is actually playing never gets interrupted. */
    function requestTheaterFallback(id, reason) {
      if (!T.open || T.videoId !== id || _theaterReady || _theaterFallbackShown) return;
      clearTimeout(_theaterGuardTimer);
      clearTimeout(_theaterLoadTimer);
      clearTimeout(_theaterVerifyTimer);
      const f = ytHandshake();
      if (!f) { showTheaterFallback(id, reason); return; }
      _theaterVerifyTimer = setTimeout(() => {
        if (T.open && T.videoId === id && !_theaterReady && !_theaterFallbackShown) showTheaterFallback(id, reason);
      }, 2500);
    }

    function armTheaterGuard(id) {
      clearTheaterTimers();
      _theaterReady = false;
      _theaterFallbackShown = false;
      _theaterGuardTimer = setTimeout(() => {
        if (T.open && T.videoId === id && !_theaterReady) requestTheaterFallback(id, 'no response');
      }, 9000);
    }

    function showTheaterFallback(id, reason) {
      if (!T.open || !stage || _theaterFallbackShown) return;
      _theaterFallbackShown = true;
      clearTheaterTimers();
      const wrap = document.createElement('div');
      wrap.className = 'mx-theater-fallback';
      wrap.setAttribute('role', 'alert');
      wrap.innerHTML = `
        <img src="https://i.ytimg.com/vi/${encodeURIComponent(id)}/hqdefault.jpg" alt="" width="320" height="180" loading="lazy" onerror="this.style.display='none'">
        <div class="mx-tfb-body">
          <div class="mx-tfb-badge"><i class="fas fa-circle-exclamation"></i> Embed unavailable${reason ? ` — ${esc(String(reason))}` : ''}</div>
          <div class="mx-tfb-title">${esc(T.title || 'YouTube video')}</div>
          <div class="mx-tfb-sub">This video can't play inside MIZANFLIX right now (creator embedding restriction). Everything else keeps playing normally.</div>
          <div class="mx-tfb-actions">
            <a class="mx-tfb-open" href="https://www.youtube.com/watch?v=${encodeURIComponent(id)}" target="_blank" rel="noopener"><i class="fab fa-youtube"></i> Open on YouTube</a>
            <button type="button" class="mx-tfb-next" title="Play the next available clip or trailer for this title"><i class="fas fa-forward-step"></i> Next Available Clip / Trailer</button>
            <button type="button" class="mx-tfb-retry"><i class="fas fa-rotate-right"></i> Retry</button>
          </div>
        </div>`;
      wrap.querySelector('.mx-tfb-retry').addEventListener('click', () => {
        stage.innerHTML = '';
        stage.appendChild(buildFrame(id));
        armTheaterGuard(id);
      });
      const nextBtn = wrap.querySelector('.mx-tfb-next');
      if (nextBtn) nextBtn.addEventListener('click', () => { nextBtn.disabled = true; nextAltClip(); });
      stage.innerHTML = '';
      stage.appendChild(wrap);
      logEv('theater_embed_fallback', { videoId: id, reason: String(reason || '') });
    }

    /* One-click fallback: pull the next UNTRIED result for this title from
       /api/youtube and mount it (its own guard handles a second refusal).
       _altTried cycles within a title so the button keeps finding fresh
       clips instead of looping the same blocked video. */
    async function nextAltClip() {
      const q = T.altQuery || T.title || '';
      if (!q) { toast('No alternate clip available', 'info'); return; }
      if (q !== _altQuery) { _altQuery = q; _altTried.clear(); if (T.videoId) _altTried.add(T.videoId); }
      toast('Finding the next available clip…', 'info');
      try {
        const data = await _fetch(api(`/api/youtube?q=${encodeURIComponent(q)}&tab=all&limit=10`), 1, 120000);
        const vids = (data && Array.isArray(data.videos)) ? data.videos : [];
        const shorts = (data && Array.isArray(data.shorts)) ? data.shorts : [];
        const next = [...vids, ...shorts].find(v => v && v.videoId && !_altTried.has(v.videoId));
        if (!next) { toast('No more clips for this title — open on YouTube for the full list', 'info'); return; }
        _altTried.add(next.videoId);
        MXFX.openTheater({
          videoId: next.videoId,
          title: next.title || T.title,
          sub: [next.channel, 'Next clip'].filter(Boolean).join(' • '),
          aspect: (T.aspect === '9:16' || next.isShort) ? '9:16' : '16:9',
          altQuery: q
        });
      } catch (_) {
        toast('Could not load alternates right now — try Retry or Open on YouTube', 'error');
      }
    }

    // ONE global listener for the life of the page (postMessage from the
    // youtube-nocookie iframe — enablejsapi=1 is already on every embed).
    if (!window.__mxTheaterMsgGuard) {
      window.__mxTheaterMsgGuard = true;
      window.addEventListener('message', (ev) => {
        try {
          const origin = String(ev.origin || '');
          if (origin !== 'https://www.youtube-nocookie.com' && origin !== 'https://www.youtube.com') return;
          // Only trust messages from THEATER's own frame — home/shorts/music
          // embeds elsewhere on the page must never mask (or fake) liveness.
          const f = (stage && stage.querySelector('iframe')) || (dockFrame && dockFrame.querySelector('iframe'));
          if (!f || ev.source !== f.contentWindow) return;
          const data = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data;
          if (!data || typeof data !== 'object' || typeof data.event !== 'string') return;
          if (data.event === 'onError' && T.open) {
            const code = Number(data.info);
            markTheaterReady(); // a definite answer — stop the timers
            showTheaterFallback(T.videoId, `error ${code}`);
            return;
          }
          // ANY other event from our frame (onReady, onStateChange,
          // onAutoplayBlocked, …) proves the player is alive → never cover it.
          markTheaterReady();
        } catch (_) {}
      });
    }

    MXFX.openTheater = function (opts) {
      opts = opts || {};
      const vid = extractYouTubeId(opts.videoId);
      if (!vid) { toast('Could not read that YouTube link', 'error'); return; }
      opts.videoId = vid;
      // Account-required gate (same admin setting as the movie player):
      // trailers/shorts/music-videos are media too — guests must log in or
      // create an account, then the clip auto-resumes. Centralised here so
      // every theater caller (drawer trailers, shorts rail, home feeds,
      // palette, music-video expand) is covered with no bypass.
      if (typeof mxRequireAccount === 'function' && mxRequireAccount('theater', { kind: 'theater', opts })) return;
      // A docked main-player iframe must return home first — otherwise the
      // dock content wipe below would orphan #cinemaFrame entirely.
      if (MXFX._state.cinemaDocked) MXFX.undockCinema();
      const sameVideo = T.videoId === vid;

      T.videoId = vid;
      T.title = opts.title || 'YouTube Video';
      T.altQuery = opts.altQuery || opts.title || '';
      T.aspect = opts.aspect === '9:16' ? '9:16' : '16:9';
      if (opts.autoplay === false) T.autoplay = false;
      T.prevFocus = document.activeElement;

      $('mxTheaterTitle').textContent = T.title;
      $('mxTheaterSub').textContent = opts.sub || (T.aspect === '9:16' ? 'Vertical • YouTube Shorts' : 'YouTube • Cinema Theater');
      const aspectLabel = $('mxTheaterAspectLabel');
      if (aspectLabel) aspectLabel.textContent = `${T.aspect} adaptive`;
      const yt = $('mxTheaterYtLink');
      if (yt) yt.href = `https://www.youtube.com/watch?v=${encodeURIComponent(vid)}`;

      theater.classList.toggle('is-vertical', T.aspect === '9:16');

      // If a DIFFERENT video is docked in the mini player, stop it first so
      // two embeds never play at once. (The same video is kept so it can be
      // re-homed below without restarting playback.)
      const dockedOld = dockFrame.querySelector('iframe');
      if (dockedOld && !sameVideo) {
        dockedOld.src = 'about:blank';
        dockFrame.innerHTML = '';
      }

      // Coming back from the dock → re-home the SAME iframe (keeps playing)
      let guardNeeded = false;
      const dockedFrame = dockFrame.querySelector('iframe');
      if (dockedFrame && sameVideo && dock.contains(dockedFrame)) {
        stage.appendChild(dockedFrame);
        markTheaterReady(); // already playing — never guard a live frame
      } else {
        // Mount a fresh frame into the stage (unless it's already there)
        const existing = stage.querySelector('iframe');
        if (!sameVideo || !existing) {
          stage.innerHTML = '';
          stage.appendChild(buildFrame(T.videoId));
          guardNeeded = true;
        } else {
          markTheaterReady();
        }
      }

      dock.hidden = true;
      T.docked = false;
      overlay.hidden = false;
      void overlay.offsetWidth;
      T.open = true;
      scheduleTheaterFit();
      _theaterFallbackShown = false;
      document.body.classList.add('no-scroll');
      document.body.classList.remove('mx-lights-out');
      const lb = $('mxTheaterLightsBtn');
      if (lb) lb.setAttribute('aria-pressed', 'false');
      setTimeout(() => $('mxTheaterCloseBtn') && $('mxTheaterCloseBtn').focus(), 60);
      if (guardNeeded) armTheaterGuard(T.videoId); else markTheaterReady();
      logEv('theater_open', { videoId: T.videoId, aspect: T.aspect });
    };
    MXFX.closeTheater = function () {
      clearTheaterTimers();
      if (MXFX._state.cinemaDocked) { MXFX.undockCinema(); return; } // never blank the docked cinema iframe via the YT close path
      const f = stage.querySelector('iframe') || dockFrame.querySelector('iframe');
      if (f) f.src = 'about:blank';
      stage.innerHTML = '';
      dockFrame.innerHTML = '';
      MXFX._state.dockOffsets = { x: 0, y: 0 };
      applyDockTransform();
      overlay.hidden = true;
      dock.hidden = true;
      T.open = false;
      T.docked = false;
      T.videoId = '';
      document.body.classList.remove('no-scroll', 'mx-lights-out');
      try { if (T.prevFocus && T.prevFocus.focus) T.prevFocus.focus(); } catch (_) {}
    };

    /* --- minimize → floating dock (iframe node is REUSED, playback never
           restarts — this is the "keeps playing while you browse" behavior) - */
    function dockTheater() {
      if (!T.open) return;
      const f = stage.querySelector('iframe');
      if (!f) return;
      dockFrame.appendChild(f);
      $('mxDockTitle').textContent = T.title;
      overlay.hidden = true;
      dock.hidden = false;
      T.docked = true;
      MXFX._state.cinemaDocked = false;
      dock.classList.remove('mx-dock-cinema');
      MXFX._state.ytPaused = false;
      MXFX._state.ytMuted = false;
      MXFX._state.dockOffsets = { x: 0, y: 0 };
      applyDockTransform();
      syncDockControls();
      document.body.classList.remove('no-scroll', 'mx-lights-out');
      const rb = $('mxDockRestoreBtn');
      if (rb) rb.focus();
      logEv('theater_minimize', { videoId: T.videoId });
    }
    function restoreDock() {
      if (!T.docked) return;
      const f = dockFrame.querySelector('iframe');
      if (f) stage.appendChild(f);
      dock.hidden = true;
      overlay.hidden = false;
      T.docked = false;
      T.open = true;
      scheduleTheaterFit();
      document.body.classList.add('no-scroll');
      setTimeout(() => $('mxTheaterCloseBtn') && $('mxTheaterCloseBtn').focus(), 40);
    }

    /* --- controls --------------------------------------------------------- */
    $('mxTheaterCloseBtn').addEventListener('click', MXFX.closeTheater);
    $('mxTheaterMinBtn').addEventListener('click', dockTheater);
    $('mxDockRestoreBtn').addEventListener('click', () => {
      if (MXFX._state.cinemaDocked) { MXFX.undockCinema(); return; }
      restoreDock();
    });
    $('mxDockCloseBtn').addEventListener('click', () => {
      if (MXFX._state.cinemaDocked) {
        const node = MXFX._state.dockNode;
        if (node && node.tagName === 'VIDEO') {
          MXFX.teardownNative(); // undocks + tears down the native player session
          return;
        }
        const cf = $('cinemaFrame');
        if (cf) cf.src = 'about:blank';
        MXFX.undockCinema();
        return;
      }
      MXFX.closeTheater();
    });
    const dockPlayBtn = $('mxDockPlayBtn');
    if (dockPlayBtn) dockPlayBtn.addEventListener('click', () => {
      MXFX._state.ytPaused = !MXFX._state.ytPaused;
      ytCmd(MXFX._state.ytPaused ? 'pauseVideo' : 'playVideo');
      syncDockControls();
    });
    const dockMuteBtn = $('mxDockMuteBtn');
    if (dockMuteBtn) dockMuteBtn.addEventListener('click', () => {
      MXFX._state.ytMuted = !MXFX._state.ytMuted;
      ytCmd(MXFX._state.ytMuted ? 'mute' : 'unMute');
      syncDockControls();
    });
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) MXFX.closeTheater(); });

    $('mxTheaterLightsBtn').addEventListener('click', () => {
      const on = document.body.classList.toggle('mx-lights-out');
      $('mxTheaterLightsBtn').setAttribute('aria-pressed', String(on));
      logEv('theater_lights', { on });
    });
    $('mxTheaterAutoplayBtn').addEventListener('click', () => {
      T.autoplay = !T.autoplay;
      lsSet(LS.theaterAutoplay, T.autoplay);
      syncAutopress();
      toast(T.autoplay ? '▶ Autoplay ON for new videos' : '⏸ Autoplay OFF — tap play to start', 'info');
    });

    /* --- snap-to-corner dragging (pointer events, transform-only) -------- */
    (function initDockDrag() {
      const head = dock.querySelector('.mx-dock-head');
      if (!head) return;
      let dragging = false, sx = 0, sy = 0, ox = 0, oy = 0;
      head.addEventListener('pointerdown', (e) => {
        if (e.target.closest('button') || T.open) return;
        dragging = true;
        sx = e.clientX; sy = e.clientY;
        const off = MXFX._state.dockOffsets || { x: 0, y: 0 };
        ox = off.x; oy = off.y;
        dock.classList.add('mx-dock-dragging');
        try { head.setPointerCapture(e.pointerId); } catch (_) {}
        e.preventDefault();
      });
      head.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        MXFX._state.dockOffsets = { x: ox + (e.clientX - sx), y: oy + (e.clientY - sy) };
        applyDockTransform();
      });
      const endDrag = () => {
        if (!dragging) return;
        dragging = false;
        dock.classList.remove('mx-dock-dragging');
        // snap to the nearest viewport corner keeping a 20px safe margin
        try {
          const r = dock.getBoundingClientRect();
          const margin = 20;
          const vw = window.innerWidth, vh = window.innerHeight;
          const deltas = [
            { snap: 'tl', x: margin - r.left, y: margin - r.top },
            { snap: 'tr', x: (vw - margin - r.width) - r.left, y: margin - r.top },
            { snap: 'bl', x: margin - r.left, y: (vh - margin - r.height) - r.top },
            { snap: 'br', x: (vw - margin - r.width) - r.left, y: (vh - margin - r.height) - r.top }
          ];
          let best = deltas[0], bestD = Infinity;
          deltas.forEach((c) => {
            const d = Math.hypot(c.x, c.y);
            if (d < bestD) { bestD = d; best = c; }
          });
          const cur = MXFX._state.dockOffsets || { x: 0, y: 0 };
          MXFX._state.dockOffsets = { x: cur.x + best.x, y: cur.y + best.y };
          MXFX._state.dockSnap = best.snap;
          applyDockTransform();
        } catch (_) {}
      };
      head.addEventListener('pointerup', endDrag);
      head.addEventListener('pointercancel', endDrag);
    })();

    /* --- keyboard --------------------------------------------------------- */
    document.addEventListener('keydown', (e) => {
      if (T.docked && (e.key === 'm' || e.key === 'M')) { restoreDock(); return; }
      if (!T.open) return;
      if (e.key === 'Escape') {
        // Never fight the palette or the legacy YouTube lightbox
        if (MXFX._state.paletteOpen) return;
        if ($('ytRelModal') && $('ytRelModal').classList.contains('open')) return;
        e.preventDefault();
        e.stopPropagation();
        MXFX.closeTheater();
      } else if ((e.key === 'm' || e.key === 'M') && !isTypingTarget(e.target)) {
        e.preventDefault();
        dockTheater();
      }
    }, true);

    function isTypingTarget(t) {
      if (!t) return false;
      const tag = (t.tagName || '').toLowerCase();
      return tag === 'input' || tag === 'textarea' || tag === 'select' || t.isContentEditable;
    }

    /* --- convenient entry points ------------------------------------------ */
    MXFX.playTrailer = function (item) {
      if (!item || !item.title) return;
      const cached = MXFX._state.trailerCache.get(item.id || item.title);
      if (cached) { MXFX.openTheater({ videoId: cached, title: `${item.title} — Official Trailer`, sub: 'Trailer • Cinema Theater' }); return; }
      toast('🎬 Finding official trailer…', 'info');
      const q = encodeURIComponent(item.title);
      const year = encodeURIComponent(String(item.year || '').slice(0, 4));
      const type = encodeURIComponent((item.type === 'series' || item.type === 'episode' || item._kind === 'series') ? 'series' : 'movie');
      const url = api(`/api/youtube?q=${q}&year=${year}&type=${type}&tab=trailers&limit=5`);
      _fetch(url, 1, 900000).then((data) => {
        const vids = (data && data.videos) || [];
        const pick = vids[0] || (Array.isArray(item.videos) && item.videos[0]) || null;
        const videoId = pick && (pick.videoId || pick.id);
        if (!videoId) { toast('No official trailer found for this title', 'info'); return; }
        MXFX._state.trailerCache.set(item.id || item.title, videoId);
        MXFX.openTheater({ videoId, title: `${item.title} — Official Trailer`, sub: pick.channel || 'Trailer • Cinema Theater' });
      }).catch(() => toast('Trailer lookup failed — check your connection', 'error'));
    };

    MXFX.openShort = function (video, list, idx) {
      if (!video) return;
      // Accept raw IDs AND full links (/shorts/ID, watch?v=ID, youtu.be/ID)
      const id = extractYouTubeId(video.videoId || video.watchUrl || video.embedUrl || '');
      if (!id) {
        toast('This Short has no readable YouTube link', 'error');
        logEv('short_play_failed', { idx: idx || 0 });
        return;
      }
      MXFX.openTheater({
        videoId: id,
        title: video.title || 'Cinema Short',
        sub: [video.channel, video.views].filter(Boolean).join(' • '),
        aspect: '9:16'
      });
      logEv('short_play', { videoId: id, idx: idx || 0 });
    };

    /* --- main Movie/Series/Live player opening → dock safety ------------- */
    MXFX.onMainPlayerOpen = function () {
      if (T.docked) { ytCmd('pauseVideo'); MXFX.closeTheater(); }
      if (MXFX._state.cinemaDocked) MXFX.undockCinema();
    };
    MXFX.onLivePlayerOpen = MXFX.onMainPlayerOpen;

    /* --- dock the main cinema iframe (same node — playback never restarts) */
    MXFX.dockCinema = function () {
      if (T.open) MXFX.closeTheater(); // never overlap YT-theater state with the cinema dock
      // Dock whichever node is playing: the native <video> (direct resolver
      // source) or the embed iframe.
      const frame = (MXFX._state.native && MXFX._state.native.video) || $('cinemaFrame');
      const wrap = $('playerFrameWrap');
      if (!frame || !wrap || !frame.parentElement) return;
      if (frame.parentElement === dockFrame) {
        // Already docked (possibly with a freshly-switched server node):
        // just re-point the dock at the live node and stay docked.
        MXFX._state.dockNode = frame;
        dock.hidden = false;
        return;
      }
      const title = ($('playerTopTitle') && $('playerTopTitle').textContent) ||
        ($('playerTitleBig') && $('playerTitleBig').textContent) || 'Now Playing';
      MXFX._state.dockNode = frame;
      dockFrame.appendChild(frame);
      $('mxDockTitle').textContent = title;
      dock.classList.add('mx-dock-cinema');
      dock.hidden = false;
      T.open = false; T.docked = false;
      MXFX._state.cinemaDocked = true;
      MXFX._state.dockOffsets = { x: 0, y: 0 };
      applyDockTransform();
      syncDockControls();
      logEv('cinema_dock', {});
      toast('Mini player docked bottom-right — tap Restore to come back', 'info');
    };
    MXFX.undockCinema = function () {
      // A server switch replaces the iframe node IN PLACE (even inside the
      // dock), so _state.dockNode can be a detached stale node. Prefer
      // whichever live node is actually inside the dock right now.
      const nativeVid = MXFX._state.native && MXFX._state.native.video;
      const liveFrame = $('cinemaFrame');
      let frame = MXFX._state.dockNode;
      if (nativeVid && nativeVid.parentElement === dockFrame) frame = nativeVid;
      else if (liveFrame && liveFrame.parentElement === dockFrame) frame = liveFrame;
      else if (!frame || !frame.isConnected || frame.parentElement !== dockFrame) frame = liveFrame || frame;
      const wrap = $('playerFrameWrap');
      if (frame && wrap && frame.parentElement === dockFrame) {
        wrap.insertBefore(frame, wrap.firstChild);
      }
      MXFX._state.dockNode = null;
      dock.classList.remove('mx-dock-cinema');
      if (MXFX._state.cinemaDocked) dock.hidden = true;
      MXFX._state.cinemaDocked = false;
      MXFX._state.dockOffsets = { x: 0, y: 0 };
      applyDockTransform();
    };

    /* --- Report Broken Link modal + report queue ------------------------ */
    function mxQueueStreamReport(patch) {
      const activeItem = (typeof S !== 'undefined' && S.activeItem) || {};
      patch = { ...activeItem, ...(patch || {}) };
      const payload = {
        kind: 'stream',
        id: String((patch && patch.id) || ''),
        imdbId: String((patch && patch.imdbId) || ''),
        tmdbId: (patch && patch.tmdbId) || null,
        networkId: (patch && patch.networkId) || 0,
        networkName: String((patch && patch.networkName) || ''),
        type: String((patch && patch.type) || 'movie'),
        contentKey: (patch && patch.contentKey) || (typeof window.mxServerHealthKey === 'function' ? window.mxServerHealthKey(activeItem) : ''),
        title: String((patch && patch.title) || 'Unknown title').slice(0, 160),
        server: String((patch && patch.server) || ''),
        reason: String((patch && patch.reason) || 'other'),
        details: String((patch && patch.details) || '').slice(0, 500),
        season: (patch && patch.season) || null,
        episode: (patch && patch.episode) || null,
        ua: String(navigator.userAgent || '').slice(0, 160),
        ts: Date.now(),
        status: 'open'
      };
      const q = lsGet(LS.reports, []);
      q.unshift(payload);
      lsSet(LS.reports, q.slice(0, 50));
      try {
        if (typeof db !== 'undefined' && db.ref) {
          db.ref('stream_reports').push(payload).catch((e) => console.warn('[MXFX] stream report kept locally (deploy database.rules.json to sync):', e && e.message));
        }
      } catch (_) {}
      toast('Report sent — thanks! We’ll rotate this stream if it’s broken', 'success');
      logEv('stream_report', { id: payload.id, server: payload.server, reason: payload.reason });
    }
    function mxCloseReportModal() {
      const o = document.getElementById('mxReportOverlay');
      if (o) o.classList.remove('open');
    }
    MXFX.reportBrokenStream = function () {
      const item = (typeof S !== 'undefined' && S.activeItem) || null;
      const overlay = document.getElementById('mxReportOverlay');
      if (!overlay) { // modal markup missing — queue a minimal report directly
        mxQueueStreamReport({ id: (item && item.id) || '', title: (item && item.title) || 'Unknown title', server: (typeof S !== 'undefined' && S.activeServer) || '' });
        return;
      }
      // Lazy one-time wiring (buttons live in index.html).
      if (!overlay.dataset.wired) {
        overlay.dataset.wired = '1';
        const cancelBtn = document.getElementById('mxReportCancelBtn');
        if (cancelBtn) cancelBtn.addEventListener('click', mxCloseReportModal);
        overlay.addEventListener('click', (e) => { if (e.target === overlay) mxCloseReportModal(); });
        const submitBtn = document.getElementById('mxReportSubmitBtn');
        if (submitBtn) submitBtn.addEventListener('click', () => {
          const cur = (typeof S !== 'undefined' && S.activeItem) || null;
          const val = (id) => { const el = document.getElementById(id); return el ? el.value : ''; };
          mxQueueStreamReport({
            id: val('mxReportId') || (cur && cur.id) || '',
            title: (cur && cur.title) || 'Unknown title',
            server: val('mxReportServer'),
            reason: val('mxReportReason') || 'other',
            details: val('mxReportDetails'),
            season: (typeof S !== 'undefined' && S.activeSeason) || null,
            episode: (typeof S !== 'undefined' && S.activeEpisode) || null
          });
          mxCloseReportModal();
        });
      }
      // Server dropdown from the player's live registry (incl. MIZANFLIX YT).
      let servers = {};
      try { servers = (typeof SERVERS !== 'undefined' && SERVERS) || {}; } catch (_) {}
      const active = String((typeof S !== 'undefined' && S.activeServer) || '');
      const sel = document.getElementById('mxReportServer');
      const keys = Object.keys(servers);
      if (sel) {
        sel.innerHTML = keys.length
          ? keys.map((k) => `<option value="${esc(k)}"${k === active ? ' selected' : ''}>${esc((servers[k] && (servers[k].label || servers[k].name)) || k)}</option>`).join('')
          : `<option value="${esc(active)}">${esc(active || 'Current server')}</option>`;
      }
      const idInput = document.getElementById('mxReportId');
      if (idInput) idInput.value = String((item && item.id) || '');
      const isSeries = !!(item && (item.type === 'series' || item.type === 'episode' || item._kind === 'series'));
      const seWrap = document.getElementById('mxReportSeWrap');
      if (seWrap) seWrap.style.display = isSeries ? '' : 'none';
      const seInput = document.getElementById('mxReportSe');
      if (seInput) seInput.value = isSeries
        ? `S${Number((typeof S !== 'undefined' && S.activeSeason) || 1)}E${Number((typeof S !== 'undefined' && S.activeEpisode) || 1)}`
        : '';
      const reasonSel = document.getElementById('mxReportReason');
      if (reasonSel) reasonSel.selectedIndex = 0;
      const det = document.getElementById('mxReportDetails');
      if (det) det.value = '';
      overlay.classList.add('open');
      try { if (reasonSel) reasonSel.focus(); } catch (_) {}
    };
  }

  /* ==========================================================================
     7. SHORTS RAIL — "Trending Trailers & Cinema Shorts" (9:16)
     ======================================================================== */
  function initShorts() {
    const section = $('mxShortsSection');
    const rail = $('mxShortsRail');
    const refreshBtn = $('mxShortsRefreshBtn');
    if (!section || !rail) return;

    let loading = false;

    function sourceQueries() {
      const qs = [];
      try {
        document.querySelectorAll('#trendingRow .card[data-key]').forEach((el, i) => {
          if (qs.length >= 3) return;
          const item = getRegisteredItem(el.dataset.key);
          if (item && item.title) qs.push(item.title);
        });
      } catch (_) {}
      if (!qs.length && S.heroItems && S.heroItems.length) {
        S.heroItems.slice(0, 3).forEach((h) => { if (h.title) qs.push(h.title); });
      }
      if (!qs.length) qs.push('Maula Jatt', 'Inception');
      return qs.slice(0, 3);
    }

    function renderShorts(items) {
      if (!items.length) { section.style.display = 'none'; return; }
      section.style.display = '';
      rail.innerHTML = items.map((s, i) => `
        <div class="mx-short-card" role="listitem" tabindex="0" data-short-idx="${i}"
          aria-label="Play short: ${esc(s.title)}">
          ${safeArtwork(s.thumbHq || s.thumb) ? `<img src="${esc(safeArtwork(s.thumbHq || s.thumb))}" alt="${esc(s.title)}" width="180" height="320" loading="lazy" decoding="async" onerror="this.style.display='none'">` : ''}
          <div class="mx-short-grad"></div>
          <span class="mx-short-badge"><i class="fas fa-bolt"></i> SHORT</span>
          <span class="mx-short-play"><i class="fas fa-play"></i></span>
          <div class="mx-short-meta">
            <div class="mx-short-title">${esc(s.title)}</div>
            ${s.views ? `<div class="mx-short-views"><i class="fas fa-eye" style="margin-right:4px"></i>${esc(s.views)}</div>` : ''}
          </div>
        </div>`).join('');

      rail.querySelectorAll('[data-short-idx]').forEach((el) => {
        const open = () => MXFX.openShort(items[+el.dataset.shortIdx], items, +el.dataset.shortIdx);
        el.addEventListener('click', open);
        el.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
        });
      });
      initRails(); // attach glass arrows to the freshly revealed rail
    }

    async function loadShorts(force) {
      if (loading) return;
      loading = true;
      try {
        if (!force) {
          const cache = lsGet(LS.shorts, null);
          if (cache && Array.isArray(cache.items) && cache.items.length && (Date.now() - cache.at) < 30 * 60 * 1000) {
            renderShorts(cache.items);
            loading = false;
            return;
          }
        }
        const queries = sourceQueries();
        const settled = await Promise.allSettled(queries.map((q) => {
          const url = api(`/api/youtube?q=${encodeURIComponent(q)}&tab=shorts&limit=8`);
          return _fetch(url, 1, 900000);
        }));
        const seen = new Set();
        const items = [];
        settled.forEach((r) => {
          if (r.status !== 'fulfilled' || !r.value) return;
          const shorts = Array.isArray(r.value.shorts) ? r.value.shorts : [];
          shorts.forEach((s) => {
            if (!s || !s.videoId || seen.has(s.videoId) || items.length >= 12) return;
            seen.add(s.videoId);
            items.push(s);
          });
        });
        if (items.length) lsSet(LS.shorts, { at: Date.now(), items });
        renderShorts(items);
      } catch (_) {
        section.style.display = 'none';
      } finally {
        loading = false;
      }
    }
    MXFX.reloadShorts = () => loadShorts(true);
    if (refreshBtn) refreshBtn.addEventListener('click', () => loadShorts(true));

    // Load when the section approaches the viewport (and home data is ready)
    const tryLoad = () => loadShorts(false);
    if (typeof IntersectionObserver === 'function') {
      const io = new IntersectionObserver((entries) => {
        entries.forEach((en) => { if (en.isIntersecting) { io.disconnect(); tryLoad(); } });
      }, { rootMargin: '500px 0px' });
      io.observe(section);
    } else {
      setTimeout(tryLoad, 2500);
    }
    // Safety net: if the observer never fires (e.g. deep-linked views), load anyway
    setTimeout(() => { if (section.style.display !== '' && !rail.children.length) tryLoad(); }, 6000);
  }

  /* ==========================================================================
     8. MUSIC CATEGORY PILLS + MEDIA BAR (mute / Expand-to-Video)
     ======================================================================== */
  const MUSIC_CATEGORIES = {
    pk: 'Pakistani hit songs 2026',
    bolly: 'Bollywood movie songs 2026',
    lofi: 'Lofi phonk mix 2026',
    trending: 'Trending songs 2026'
  };

  function initMusicPills() {
    const pills = $('mxMusicPills');
    if (pills) {
      pills.addEventListener('click', (e) => {
        const pill = e.target.closest('.mx-music-pill');
        if (!pill) return;
        pills.querySelectorAll('.mx-music-pill').forEach((p) => {
          const on = p === pill;
          p.classList.toggle('active', on);
          p.setAttribute('aria-selected', String(on));
        });
        const cat = pill.dataset.mxcat;
        const input = $('musicSearchInput');
        const clearBtn = $('musicSearchClear');
        if (cat === 'all') {
          if (input) input.value = '';
          if (clearBtn) clearBtn.style.display = 'none';
          renderMusicSubtab('trending');
        } else {
          const q = MUSIC_CATEGORIES[cat] || cat;
          if (input) input.value = q;
          if (clearBtn) clearBtn.style.display = 'flex';
          handleMusicSearch(q);
        }
        logEv('music_category', { category: cat });
      });
    }

    /* --- media bar: mute toggle ------------------------------------------- */
    const muteBtn = $('miniMuteBtn');
    const audio = $('musicAudio');
    if (muteBtn && audio) {
      muteBtn.addEventListener('click', () => {
        audio.muted = !audio.muted;
        muteBtn.classList.toggle('muted', audio.muted);
        muteBtn.innerHTML = `<i class="fas ${audio.muted ? 'fa-volume-xmark' : 'fa-volume-high'}"></i>`;
        muteBtn.setAttribute('aria-label', audio.muted ? 'Unmute' : 'Mute');
      });
    }

    /* --- media bar: Expand to Video (YouTube embed theater) --------------- */
    const expandBtn = $('miniExpandBtn');
    if (expandBtn) {
      expandBtn.addEventListener('click', () => {
        const song = musicState.queue[musicState.index];
        if (!song) { toast('Play a track first, then expand it to video', 'info'); return; }
        if (!song.videoId) { toast('No YouTube video is available for this track', 'info'); return; }
        pauseMusic(); // the embed carries its own audio — never double-play
        MXFX.openTheater({
          videoId: song.videoId,
          title: song.title,
          sub: `${song.artist} • Music Video`,
          aspect: '16:9'
        });
      });
    }
  }

  /* ==========================================================================
     9. SMART LIVE TV FALLBACK — category tabs + M3U8-ready slots
     ======================================================================== */
  const LIVE_CATS = [
    { id: 'news', label: 'News', icon: 'fa-newspaper', re: /news|geo|ary\s*news|dawn|samaa|express\s*news|bbc|cnn|al\s*jazeera|ptv\s*news|khyber|roohi|sindh|ninety|baagh|current\s*affairs|business/i },
    { id: 'sports', label: 'Sports', icon: 'fa-futbol', re: /sport|cricket|ptv\s*sports|ten\s*sports|willow|star\s*sports|eurosport|bein|ufc|wrestling|football|geo\s*sports/i },
    { id: 'islamic', label: 'Islamic', icon: 'fa-moon', re: /quran|islamic|madinah|makkah|mecca|noor|deen|naat|sunnah|haram|zamzam|ahlul|qawwali|religion/i },
    { id: 'entertainment', label: 'Entertainment', icon: 'fa-masks-theater', re: /entertainment|drama|hum|ary\s*digital|geet|watan|filmy|cinema|music|ptv\s*home|geeo|playhouse|tvone|urdu/i },
    { id: 'kids', label: 'Kids', icon: 'fa-child', re: /cartoon|kids?|nick\s*jr|nickelodeon|pogo|disney|ginger|rhyme|nursery|kindergarten|jeevdayal|paktoon|animated|taarakha/i }
  ];

  const LIVE_SLOT_NAMES = {
    news: ['News HD 1', 'News HD 2', 'Breaking News', 'World News', 'Business News', 'Current Affairs'],
    sports: ['Sports HD 1', 'Sports HD 2', 'Cricket Live', 'Football Live', 'Sports Arena', 'Match Center'],
    islamic: ['Quran TV', 'Islamic HD', 'Madainah Live', 'Makkah Live', 'Naat Channel', 'Deen TV'],
    entertainment: ['Entertainment HD', 'Drama Channel', 'Movies Channel', 'Music TV', 'Prime Show', 'Movie Classics'],
    kids: ['Cartoon Network PK', 'Kids Zone', 'Kids Live HD', 'Cartoon World', 'Rhymes TV', 'Stories & Learning']
  };

  function catOf(name) {
    const n = String(name || '');
    for (const c of LIVE_CATS) if (c.re.test(n)) return c.id;
    return 'entertainment';
  }

  function livePool() {
    const active = S.activeCountry;
    const pool = [...(S.nowireChannels || []), ...(S.customChannels || []), ...(S.currentLiveList || [])];
    const seen = new Set();
    return pool.filter((c) => {
      const k = (c.name || '').toLowerCase();
      if (!k || seen.has(k)) return false;
      // Never leak channels from a previously-viewed country tab into the
      // fallback for the currently selected region.
      if (active && active !== 'WORLD' && c.country && c.country !== active) return false;
      seen.add(k);
      return true;
    });
  }

  function liveFallbackMarkup(compact) {
    const pool = livePool();
    const counts = {};
    LIVE_CATS.forEach((c) => { counts[c.id] = pool.filter((ch) => catOf(ch.name) === c.id).length; });
    const activeId = MXFX._state.lfCat;
    const activeCat = LIVE_CATS.find((c) => c.id === activeId) || LIVE_CATS[0];
    const bound = pool.filter((ch) => catOf(ch.name) === activeCat.id).slice(0, compact ? 3 : 12);
    const slotCount = Math.max(0, (compact ? 4 : 6) - bound.length);
    const slots = LIVE_SLOT_NAMES[activeCat.id].slice(0, slotCount).map((name) => `
      <div class="mx-live-slot" aria-label="${esc(name)} — stream slot ready">
        <div class="mx-live-slot-icon"><i class="fas ${activeCat.icon}"></i></div>
        <div>
          <div class="mx-live-slot-name">${esc(name)}</div>
          <div class="mx-live-slot-meta" style="margin-top:5px">
            <span>M3U8 slot</span>
            <span class="mx-live-slot-ready">Ready</span>
          </div>
        </div>
      </div>`).join('');

    const boundCards = bound.map((ch) => {
      const key = registerItem(ch);
      const logo = safeArtwork(ch.logo);
      ch._key = key;
      return `
      <div class="mx-live-slot bound" role="button" tabindex="0" data-lf-open="${key}"
        aria-label="Play ${esc(ch.name)} live">
        <div class="mx-live-slot-icon">${logo
          ? `<img src="${esc(logo)}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:10px" onerror="this.style.display='none'">`
          : '<i class="fas fa-tv"></i>'}</div>
        <div>
          <div class="mx-live-slot-name">${esc(ch.name)}</div>
          <div class="mx-live-slot-meta" style="margin-top:5px">
            <span>${esc(ch.country || 'LIVE')}</span>
            <span class="mx-live-slot-live">Live</span>
          </div>
        </div>
      </div>`;
    }).join('');

    return `
      <div class="mx-live-fallback" data-compact="${compact ? '1' : ''}">
        <div class="mx-lf-head">
          <div class="mx-lf-icon"><i class="fas fa-satellite-dish"></i></div>
          <div>
            <h3>${pool.length ? 'Browse Live TV by category' : 'Live TV slots are warming up'}</h3>
            <p>${pool.length
              ? 'Channels sync live from Firebase custom_channels — tap any bound channel to start low-latency HLS playback.'
              : 'No channels are bound for this region yet. Category-ready M3U8 slots below go live the instant an admin binds a stream in Firebase — nothing else needs to change.'}</p>
          </div>
        </div>
        <div class="mx-lf-tabs" role="tablist" aria-label="Live TV categories">
          ${LIVE_CATS.map((c) => `
            <button type="button" class="mx-lf-tab${c.id === activeCat.id ? ' active' : ''}" role="tab"
              aria-selected="${c.id === activeCat.id}" data-lf-tab="${c.id}">
              <i class="fas ${c.icon}"></i> ${c.label}
              ${counts[c.id] ? `<span class="mx-lf-count">${counts[c.id]}</span>` : ''}
            </button>`).join('')}
        </div>
        <div class="mx-lf-grid">${boundCards}${slots}</div>
        <div class="mx-lf-foot">
          <button type="button" class="filter-pill" data-lf-retry><i class="fas fa-rotate-right"></i> Retry scan</button>
          <span class="mx-lf-note"><i class="fas fa-circle-check" style="color:#7ee8b5"></i> HLS / M3U8 ready • category tabs bind automatically when channels arrive</span>
          ${compact ? `<button type="button" class="filter-pill" data-lf-goto style="margin-left:auto"><i class="fas fa-arrow-right"></i> Open Live TV</button>` : ''}
        </div>
      </div>`;
  }

  function wireLiveFallback(root) {
    root.addEventListener('click', (e) => {
      const tab = e.target.closest('[data-lf-tab]');
      if (tab) {
        // innerHTML swap only — the delegated listener lives on `root` itself,
        // so re-wiring here would stack duplicate listeners on every tab tap.
        MXFX._state.lfCat = tab.dataset.lfTab;
        root.innerHTML = liveFallbackMarkup(root.querySelector('.mx-live-fallback')?.dataset.compact === '1');
        return;
      }
      const open = e.target.closest('[data-lf-open]');
      if (open) {
        try {
          const ch = getRegisteredItem(open.dataset.lfOpen);
          if (ch) { switchView('live'); setTimeout(() => openLivePlayer(ch), 60); }
        } catch (_) {}
        return;
      }
      if (e.target.closest('[data-lf-retry]')) {
        root.innerHTML = `<div class="mx-live-fallback"><div class="mx-lf-head"><div class="mx-lf-icon"><i class="fas fa-spinner fa-spin"></i></div><div><h3>Scanning for channels…</h3><p>Re-checking Firebase custom_channels and public M3U sources for this region.</p></div></div></div>`;
        setTimeout(() => {
          try { if (S.view === 'live') loadLiveTV(); else renderHomeLivePreview(); } catch (_) {}
        }, 500);
        return;
      }
      if (e.target.closest('[data-lf-goto]')) {
        switchView('live');
      }
    });
    root.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const open = e.target.closest && e.target.closest('[data-lf-open]');
      if (open) { e.preventDefault(); open.click(); }
    });
  }

  MXFX.renderLiveFallback = function (container, compact) {
    if (!container) return;
    container.innerHTML = liveFallbackMarkup(!!compact);
    wireLiveFallback(container);
  };
  MXFX.renderHomeLiveFallback = function (row) {
    MXFX.renderLiveFallback(row, true);
  };

  /* ==========================================================================
     9b. LIVE TV HUB — searchable directory + favorite pinning + live sync
     ======================================================================== */
  function initLiveHub() {
    const getFavs = () => lsGet(LS.liveFavs, []);

    function applyState() {
      const grid = $('channelsGrid');
      if (!grid) return;
      const favs = getFavs();
      const searchIn = $('liveSearchInput');
      const q = ((searchIn && searchIn.value) || '').trim().toLowerCase();
      const favBtn = $('liveFavToggle');
      const favOnly = !!(favBtn && favBtn.getAttribute('aria-pressed') === 'true');
      let shown = 0;
      grid.querySelectorAll('.channel-card').forEach((card) => {
        const pin = card.querySelector('.ch-pin');
        const nameEl = card.querySelector('.channel-name');
        const name = (pin && pin.dataset.pinName) || (nameEl && nameEl.textContent) || '';
        const fav = favs.includes(name);
        if (pin) pin.setAttribute('aria-pressed', String(fav));
        const matchQ = !q || name.toLowerCase().includes(q);
        const matchFav = !favOnly || fav;
        const show = matchQ && matchFav;
        card.style.display = show ? '' : 'none';
        if (show) shown++;
      });
      const cnt = $('liveFavCount');
      if (cnt) cnt.textContent = String(favs.length);
      let empty = grid.querySelector('.mx-live-empty');
      if (!shown && (q || favOnly)) {
        if (!empty) {
          empty = document.createElement('div');
          empty.className = 'mx-live-empty mx-feeds-empty';
          empty.style.gridColumn = '1/-1';
          empty.textContent = 'No channels match your search / pins.';
          grid.appendChild(empty);
        }
      } else if (empty) { empty.remove(); }
    }

    const searchIn = $('liveSearchInput');
    if (searchIn) searchIn.addEventListener('input', applyState);
    const favBtn = $('liveFavToggle');
    if (favBtn) favBtn.addEventListener('click', () => {
      const on = favBtn.getAttribute('aria-pressed') !== 'true';
      favBtn.setAttribute('aria-pressed', String(on));
      applyState();
    });

    document.addEventListener('click', (e) => {
      const pin = e.target && e.target.closest && e.target.closest('.ch-pin');
      if (!pin) return;
      const name = pin.dataset.pinName || '';
      if (!name) return;
      let favs = getFavs();
      if (favs.includes(name)) favs = favs.filter((n) => n !== name);
      else favs = favs.concat([name]);
      lsSet(LS.liveFavs, favs);
      applyState();
      toast(favs.includes(name) ? `\u2605 Pinned ${name}` : `\u2606 Unpinned ${name}`, 'info');
    });

    // Re-apply pins/search after every grid repaint (country switch, M3U merge)
    try {
      const grid = $('channelsGrid');
      if (grid && 'MutationObserver' in window) {
        let t = null;
        new MutationObserver(() => { clearTimeout(t); t = setTimeout(applyState, 30); })
          .observe(grid, { childList: true, subtree: true });
      }
    } catch (_) {}
    applyState();
  }

  /* ==========================================================================
     9c. HOME YOUTUBE FEEDS — For You / Trailers / Shorts / Kids / News /
         Islamic / OSTs — youtube-nocookie theater + Open-on-YouTube fallback
     ======================================================================== */
  const FEEDS = {
    foryou:   { q: 'trending movie trailers scenes', tab: 'all' },
    trailers: { q: 'official movie trailer 2026',    tab: 'trailers' },
    shorts:   { q: 'movie moments shorts',           tab: 'shorts' },
    kids:     { q: 'kids live tv cartoons nursery rhymes', tab: 'all' },
    news:     { q: 'pakistan news live tv',          tab: 'all' },
    islamic:  { q: 'quran recitation live',          tab: 'all' },
    osts:     { q: 'pakistani ost lofi phonk',       tab: 'ost' }
  };

  function feedCardHtml(v, i) {
    const short = !!v._short;
    const badge = v._live
      ? '<span class="mx-feed-badge live">Live</span>'
      : (short ? '<span class="mx-feed-badge short">Short</span>' : '<span class="mx-feed-badge trailer">Trailer</span>');
    const thumb = safeArtwork(v.thumbHq || v.thumb);
    const watch = `https://www.youtube.com/watch?v=${encodeURIComponent(v.videoId)}`;
    return `
      <div class="mx-feed-card" role="listitem" tabindex="0" data-feed-idx="${i}" aria-label="Play ${esc(v.title || 'video')}">
        <div class="mx-feed-thumb">
          ${badge}
          <a class="mx-feed-open" href="${watch}" target="_blank" rel="noopener noreferrer" aria-label="Open on YouTube" title="Open on YouTube (safe fallback)"><i class="fas fa-arrow-up-right-from-square"></i></a>
          ${thumb ? `<img src="${esc(thumb)}" alt="" width="320" height="180" loading="lazy" decoding="async" onerror="this.style.display='none'">` : ''}
          <div class="mx-feed-play"><span><i class="fas fa-play"></i></span></div>
        </div>
        <div class="mx-feed-meta">
          <div class="mx-feed-title">${esc(v.title || 'YouTube video')}</div>
          <div class="mx-feed-sub">${esc(v.channel || '')}${v.views ? ' \u2022 ' + esc(v.views) : ''}</div>
        </div>
      </div>`;
  }

  function initHomeFeeds() {
    const section = $('mxFeedsSection');
    const rail = $('mxFeedsRail');
    const tabs = $('mxFeedsTabs');
    if (!section || !rail || !tabs) return;
    let seq = 0;
    let current = [];

    async function loadFeed(cat, force) {
      const cfg = FEEDS[cat] || FEEDS.foryou;
      MXFX._state.feedsCat = cat;
      tabs.querySelectorAll('.mx-feeds-tab').forEach((t) => {
        const on = t.dataset.feed === cat;
        t.classList.toggle('active', on);
        t.setAttribute('aria-selected', String(on));
      });
      rail.setAttribute('aria-busy', 'true');
      rail.innerHTML = `<div class="mx-feeds-empty"><div class="spinner" style="margin:0 auto 8px"></div>Loading feed\u2026</div>`;
      const mySeq = ++seq;
      try {
        const url = api(`/api/youtube?q=${encodeURIComponent(cfg.q)}&tab=${cfg.tab}&limit=12`);
        const data = await _fetch(url, force ? 0 : 1, force ? 0 : 600000);
        if (mySeq !== seq) return;
        let vids;
        if (cat === 'foryou') {
          const a = (data && data.videos) || [];
          const b = ((data && data.shorts) || []).map((v) => Object.assign({}, v, { _short: true }));
          vids = [];
          for (let i = 0; i < Math.max(a.length, b.length); i++) {
            if (a[i]) vids.push(a[i]);
            if (b[i]) vids.push(b[i]);
          }
        } else {
          vids = [...((data && data.videos) || []), ...(((data && data.shorts) || []).map((v) => Object.assign({}, v, { _short: true })))];
        }
        vids = vids.filter((v) => v && v.videoId).slice(0, 12);
        current = vids;
        if (!vids.length) {
          rail.innerHTML = `<div class="mx-feeds-empty">No videos found for this feed right now \u2014 try Refresh.</div>`;
        } else {
          rail.innerHTML = vids.map(feedCardHtml).join('');
        }
        rail.setAttribute('aria-busy', 'false');
        section.style.display = '';
        logEv('home_feed', { cat, count: vids.length });
      } catch (_) {
        if (mySeq !== seq) return;
        rail.innerHTML = `<div class="mx-feeds-empty">Feed couldn\u2019t load \u2014 check your connection. <button type="button" class="mx-pal-quick" data-feed-retry>Retry</button></div>`;
        rail.setAttribute('aria-busy', 'false');
        section.style.display = '';
      }
    }

    tabs.addEventListener('click', (e) => {
      const t = e.target.closest('.mx-feeds-tab');
      if (t) loadFeed(t.dataset.feed);
    });
    rail.addEventListener('click', (e) => {
      if (e.target.closest('[data-feed-retry]')) { loadFeed(MXFX._state.feedsCat, true); return; }
      if (e.target.closest('.mx-feed-open')) return; // "Open on YouTube" link wins
      const card = e.target.closest('.mx-feed-card');
      if (!card) return;
      const v = current[+card.dataset.feedIdx];
      if (v) MXFX.openTheater({ videoId: v.videoId, title: v.title || 'YouTube Video', sub: [v.channel, v.views].filter(Boolean).join(' \u2022 '), aspect: v._short ? '9:16' : '16:9' });
    });
    rail.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const card = e.target.closest && e.target.closest('.mx-feed-card');
      if (card) { e.preventDefault(); card.click(); }
    });
    const refresh = $('mxFeedsRefreshBtn');
    if (refresh) refresh.addEventListener('click', () => loadFeed(MXFX._state.feedsCat, true));

    loadFeed('foryou');
  }

  /* ==========================================================================
     10. CONTINUE WATCHING + LOCAL WATCHLIST (+ Firebase sync hooks)
     ======================================================================== */
  function capMap(map, max) {
    const entries = Object.entries(map).sort((a, b) => (b[1].updatedAt || b[1].watchedAt || 0) - (a[1].updatedAt || a[1].watchedAt || 0));
    return Object.fromEntries(entries.slice(0, max));
  }

  function relTime(ts) {
    if (!ts) return '';
    const s = Math.max(1, Math.round((Date.now() - ts) / 1000));
    if (s < 60) return 'just now';
    const m = Math.round(s / 60);
    if (m < 60) return `${m}m ago`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h}h ago`;
    const d = Math.round(h / 24);
    if (d < 30) return `${d}d ago`;
    return new Date(ts).toLocaleDateString();
  }

  MXFX.isLocallySaved = function (id) {
    if (!id) return false;
    try { if (S.watchlist && S.watchlist[id]) return true; } catch (_) {}
    const m = lsGet(LS.wl, {});
    return !!m[id];
  };

  function cwAccountUser() {
    try {
      if (typeof auth === 'undefined' || !auth || !auth.currentUser || auth.currentUser.isAnonymous) return null;
      if (typeof S === 'undefined' || !S.user || S.user.uid !== auth.currentUser.uid) return null;
      return S.user;
    } catch (_) { return null; }
  }

  function cwCurrentItem(item) {
    if (typeof window.mxCurrentPlayerItem === 'function') return window.mxCurrentPlayerItem(item);
    return item;
  }
  function cwStorageKey(item) {
    return window.MXPlayerCore ? window.MXPlayerCore.historyKey(cwCurrentItem(item)) : String((item && item.id) || '');
  }
  function cwSameContent(a, b) {
    if (window.MXPlayerCore) return window.MXPlayerCore.sameContent(a, b);
    const aid = String((a && (a.imdbId || a.id)) || '');
    const bid = String((b && (b.imdbId || b.id)) || '');
    return !!(aid && bid && aid === bid);
  }
  function cwLatest(map, item) {
    if (window.MXPlayerCore) return window.MXPlayerCore.findLatestHistoryEntry(map || {}, item);
    const values = Object.values(map || {}).filter((entry) => entry && cwSameContent(entry, item));
    values.sort((a, b) => Number(b.updatedAt || b.watchedAt || 0) - Number(a.updatedAt || a.watchedAt || 0));
    return values[0] || null;
  }
  function cwWatchedEps(...sources) {
    const out = {};
    sources.forEach((entry) => {
      Object.entries((entry && entry.watchedEps) || {}).forEach(([season, episodes]) => {
        out[season] = Array.from(new Set([...(out[season] || []), ...(Array.isArray(episodes) ? episodes : [])])).sort((a, b) => a - b);
      });
    });
    return out;
  }

  MXFX.recordWatch = function (item) {
    const current = cwCurrentItem(item);
    if (!current || !current.id || !current.title) return;
    try {
      const map = lsGet(LS.cw, {});
      const key = cwStorageKey(current);
      if (!key) return;
      const isSeries = current.type === 'series' || current.type === 'episode' || current._kind === 'series';
      const currentCoordinates = window.MXPlayerCore ? window.MXPlayerCore.episodeCoordinates(current) : { season: 0, episode: 0 };
      const exact = window.MXPlayerCore ? window.MXPlayerCore.findHistoryEntry(map, current) : map[key];
      const cloudExact = window.MXPlayerCore && typeof S !== 'undefined' ? window.MXPlayerCore.findHistoryEntry(S.history || {}, current) : null;
      const previous = exact || (!isSeries ? cwLatest(map, current) : null);
      const cloudPrevious = cloudExact || (!isSeries ? cwLatest(S.history || {}, current) : null);
      // Metadata/watched episodes may come from another episode of the same
      // show, but progress must come from the exact episode or movie only.
      const metadata = previous || cwLatest(map, current) || cloudPrevious || cwLatest(S.history || {}, current) || {};
      const progress = current.progress != null ? current.progress : (exact && exact.progress != null ? exact.progress : (cloudExact && cloudExact.progress != null ? cloudExact.progress : 0));
      const matchingLocal = Object.values(map).filter((entry) => entry && cwSameContent(entry, current));
      const matchingCloud = Object.values(S.history || {}).filter((entry) => entry && cwSameContent(entry, current));
      map[key] = {
        ...metadata,
        ...current,
        id: current.id,
        imdbId: current.imdbId || metadata.imdbId || '',
        tmdbId: current.tmdbId || metadata.tmdbId || null,
        title: current.title,
        poster: current.poster || current.backdrop || metadata.poster || metadata.backdrop || '',
        type: current.type || metadata.type || 'movie',
        year: current.year || metadata.year || '',
        season: isSeries ? (current.season || 1) : undefined,
        episode: isSeries ? (current.episode || 1) : undefined,
        watchedEps: isSeries ? cwWatchedEps(...matchingLocal, ...matchingCloud, current) : undefined,
        progress: Math.max(0, Math.min(1, Number(progress) || 0)),
        updatedAt: Date.now()
      };
      Object.keys(map[key]).forEach((field) => { if (map[key][field] === undefined) delete map[key][field]; });
      // Remove only a true show-level row or the same episode's raw key.
      // Other episodes of this show are separate history and must survive.
      Object.entries(map).forEach(([oldKey, entry]) => {
        if (!entry || oldKey === key || !cwSameContent(entry, current)) return;
        const entryCoordinates = window.MXPlayerCore ? window.MXPlayerCore.episodeCoordinates(entry) : { season: 0, episode: 0 };
        const showLevel = !entryCoordinates.season && !entryCoordinates.episode;
        const sameEpisode = (entryCoordinates.season || 1) === (currentCoordinates.season || 1) &&
          (entryCoordinates.episode || 1) === (currentCoordinates.episode || 1);
        if (showLevel || sameEpisode) delete map[oldKey];
      });
      lsSet(LS.cw, capMap(map, 40));
      renderContinueWatching();
    } catch (_) {}
  };

  MXFX.openContinueItem = function (keyOrId) {
    let item = null;
    try { item = MXFX._state.cwByKey && MXFX._state.cwByKey[keyOrId]; } catch (_) {}
    if (!item) {
      try {
        const localMap = lsGet(LS.cw, {});
        item = (window.MXPlayerCore && window.MXPlayerCore.findHistoryEntry(localMap, { id: keyOrId })) || localMap[keyOrId] || null;
        if (!item && window.MXPlayerCore) {
          item = Object.values(localMap).find((entry) => entry && (cwContentKey(entry) === keyOrId || cwMergeKey(entry) === keyOrId)) || null;
        }
        const hist = (window.MXPlayerCore && window.MXPlayerCore.findHistoryEntry(S.history || {}, item || { id: keyOrId })) ||
          (S.history && S.history[keyOrId]) || Object.values(S.history || {}).find((entry) => entry && (cwContentKey(entry) === keyOrId || cwMergeKey(entry) === keyOrId));
        item = hist || item;
      } catch (_) {}
    }
    if (item && item.id) openPlayer(item);
  };

  /* Continue Watching identity (mirrors index.html mxContentKey/mxTitleKey):
     one card per content (+season/episode), latest timestamp wins — the same
     title journaled from Firebase history AND the local journal must never
     render as two cards. */
  function cwTitleKey(raw) {
    return window.MXPlayerCore ? window.MXPlayerCore.titleKey(raw) : String(raw == null ? '' : raw)
      .toLowerCase().replace(/['’"]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
  }
  function cwContentKey(item) {
    if (window.MXPlayerCore) return window.MXPlayerCore.contentKey(item);
    if (!item || typeof item !== 'object') return '';
    const id = String(item.imdbId || item.id || '').trim() ||
      (item.tmdbId ? `tmdb-${item.tmdbId}` : `t:${cwTitleKey(item.title)}:${item.year || ''}`);
    const isSeries = item.type === 'series' || item.type === 'episode' || item._kind === 'series';
    return isSeries ? `${id}#s${Number(item.season) || 1}e${Number(item.episode) || 1}` : id;
  }
  function cwMergeKey(item) {
    const isSeries = item && (item.type === 'series' || item.type === 'episode' || item._kind === 'series');
    // Continue Watching is a show-level rail: the latest episode replaces the
    // previous one instead of filling the rail with one card per episode.
    if (isSeries && window.MXPlayerCore) return window.MXPlayerCore.contentBaseKey(item) || cwContentKey(item);
    return cwContentKey(item);
  }
  function cwMergeInto(map, raw) {
    if (!raw || typeof raw !== 'object') return;
    let key = cwMergeKey(raw);
    if (!key) return;
    const ts = Math.max(Number(raw.updatedAt) || 0, Number(raw.watchedAt) || 0);
    let prev = map.get(key);
    if (!prev) {
      // Storage keys can differ when one provider row has an IMDb alias and
      // another has only TMDB. Merge those identity matches into one card.
      for (const [existingKey, value] of map) {
        if (value && value.item && cwSameContent(value.item, raw)) {
          key = existingKey;
          prev = value;
          break;
        }
      }
    }
    if (!prev) { map.set(key, { item: { ...raw, updatedAt: ts }, ts }); return; }
    const [newer, older] = ts >= prev.ts ? [{ ...raw, updatedAt: ts }, prev.item] : [prev.item, { ...raw, updatedAt: ts }];
    const merged = { ...older, ...newer };
    for (const f of ['id', 'imdbId', 'tmdbId', 'networkId', 'networkName', 'title', 'poster', 'backdrop', 'year', 'type', 'rating', 'progress', 'season', 'episode']) {
      const v = merged[f];
      if (v == null || v === '' || (f !== 'progress' && typeof v === 'number' && !v)) {
        if (older[f] != null && older[f] !== '' && older[f] !== 0) merged[f] = older[f];
        else if (newer[f] != null && newer[f] !== '' && newer[f] !== 0) merged[f] = newer[f];
      }
    }
    const watchedEps = cwWatchedEps(older, newer);
    if (Object.keys(watchedEps).length) merged.watchedEps = watchedEps;
    merged.updatedAt = Math.max(ts, prev.ts);
    map.set(key, { item: merged, ts: merged.updatedAt });
  }

  function renderContinueWatching() {
    const section = $('continueWatchingSection');
    const row = $('continueWatchingRow');
    if (!section || !row) return;

    const merged = new Map(); // show/content key -> latest item (no duplicate episode cards)
    try {
      Object.values(S.history || {}).forEach((h) => { if (h && h.title) cwMergeInto(merged, h); });
    } catch (_) {}
    const local = lsGet(LS.cw, {});
    Object.values(local).forEach((l) => { if (l && l.title) cwMergeInto(merged, l); });

    MXFX._state.cwByKey = {};
    merged.forEach((v, key) => { MXFX._state.cwByKey[key] = v.item; });

    const items = Array.from(merged.entries())
      .map(([key, value]) => ({ key, item: value.item }))
      .sort((a, b) => (b.item.updatedAt || 0) - (a.item.updatedAt || 0))
      .slice(0, 12);

    if (!items.length) { section.style.display = 'none'; row.innerHTML = ''; return; }
    section.style.display = '';

    row.innerHTML = items.map(({ key, item: it }) => {
      const isSeries = (it.type === 'series' || it.type === 'episode' || it._kind === 'series');
      const resume = isSeries
        ? `S${it.season || 1}:E${it.episode || 1}`
        : 'Resume';
      const poster = safeArtwork(it.poster);
      const pct = Math.round(Math.min(1, Math.max(0, Number(it.progress) || 0)) * 100);
      return `
      <div class="mx-cw-card" role="button" tabindex="0" data-cw-key="${esc(key)}" data-cw-id="${esc(it.id)}"
        aria-label="Continue watching ${esc(it.title)}">
        ${poster ? `<img src="${esc(poster)}" alt="" width="300" height="450" loading="lazy" decoding="async" onerror="this.style.display='none'">` : ''}
        <div class="mx-cw-grad"></div>
        <span class="mx-cw-play"><i class="fas fa-play"></i></span>
        <div class="mx-cw-info">
          <div class="mx-cw-title">${esc(it.title)}</div>
          <div class="mx-cw-sub">
            <span class="mx-cw-resume"><i class="fas fa-play" style="margin-right:4px;font-size:7px"></i>${esc(resume)}</span>
            <span>${esc(relTime(it.updatedAt))}</span>
          </div>
        </div>
        <div class="mx-cw-bar" aria-hidden="true"><span style="width:${pct}%"></span></div>
      </div>`;
    }).join('');
    initRails();
  }
  MXFX.renderContinueWatching = renderContinueWatching;

  function initContinueWatching() {
    // Wrap openPlayer → always journal locally (works signed-in AND guest)
    if (typeof window.openPlayer === 'function') {
      const origOpen = window.openPlayer;
      window.openPlayer = function (item) {
        const result = origOpen.apply(this, arguments);
        // openPlayer resolves its coordinates before its first network wait.
        // Journal only after that attempt finishes, using the active item and
        // coordinates; never let a pre-open S1:E1 write hide a saved resume.
        Promise.resolve(result).then(() => {
          try {
            const active = S.activeItem;
            if (!item || !item.id || item.notYetReleased || !active || S.view !== 'player') return;
            const sameItem = active === item || active.id === item.id ||
              (window.MXPlayerCore && window.MXPlayerCore.sameContent(active, item)) || active.streamFixed;
            if (!sameItem) return;
            const current = { ...cwCurrentItem(active) };
            if (current.type === 'series' || current.type === 'episode' || current._kind === 'series') {
              current.season = current.season || S.activeSeason || 1;
              current.episode = current.episode || S.activeEpisode || 1;
            }
            MXFX.recordWatch(current);
          } catch (_) {}
        }).catch(() => {});
        return result;
      };
    }
    // Wrap saveWatchProgress → keep season/episode fresh on every jump
    if (typeof window.saveWatchProgress === 'function') {
      const origSave = window.saveWatchProgress;
      window.saveWatchProgress = function (item) {
        const result = origSave.apply(this, arguments);
        try {
          if (item && item.id) MXFX.recordWatch(cwCurrentItem(item));
        } catch (_) {}
        return result;
      };
    }
    // Wrap toggleWatchlist → mirror every save/remove into localStorage so the
    // watchlist survives sign-out, private mode resets, and works for guests.
    if (typeof window.toggleWatchlist === 'function') {
      const origToggle = window.toggleWatchlist;
      window.toggleWatchlist = function (item, btn) {
        try {
          if (item && item.id) {
            const map = lsGet(LS.wl, {});
            if (map[item.id]) delete map[item.id];
            else map[item.id] = { id: item.id, title: item.title, poster: item.poster || '', type: item.type || 'movie', year: item.year || '', updatedAt: Date.now() };
            lsSet(LS.wl, capMap(map, 60));
          }
        } catch (_) {}
        return origToggle.apply(this, arguments);
      };
    }

    // Clear button on the rail
    const clearBtn = $('cwClearBtn');
    if (clearBtn) {
      clearBtn.addEventListener('click', async () => {
        const local = lsGet(LS.cw, {});
        const accountUser = cwAccountUser();
        const cloud = accountUser ? S.history || {} : {};
        const keys = new Set(Object.keys(local));
        Object.values(local).forEach((entry) => { const key = cwStorageKey(entry); if (key) keys.add(key); });
        Object.values(cloud).forEach((entry) => { const key = cwStorageKey(entry); if (key) keys.add(key); });
        lsSet(LS.cw, {});
        if (accountUser && typeof db !== 'undefined' && db.ref) {
          try {
            // Firebase's legacy keys are not necessarily the normalized
            // content keys. Read once and delete the raw rows that correspond
            // to the items represented by this rail.
            const beforeRead = cwAccountUser();
            if (!beforeRead || beforeRead.uid !== accountUser.uid) return;
            const snap = await db.ref(`users/${accountUser.uid}/history`).once('value');
            const afterRead = cwAccountUser();
            if (!afterRead || afterRead.uid !== accountUser.uid) return;
            const raw = (snap && snap.val && snap.val()) || {};
            const representedItems = [...Object.values(local), ...Object.values(cloud)].filter(Boolean);
            const representedKeys = new Set(representedItems.map((item) => cwStorageKey(item)).filter(Boolean));
            Object.entries(raw).forEach(([rawKey, entry]) => {
              if (!entry) return;
              const normalizedKey = window.MXPlayerCore ? window.MXPlayerCore.historyKey(entry) : cwStorageKey(entry);
              const entryCoordinates = window.MXPlayerCore ? window.MXPlayerCore.episodeCoordinates(entry) : { season: 0, episode: 0 };
              const showLevel = !entryCoordinates.season && !entryCoordinates.episode;
              const rawMatch = representedItems.some((item) => {
                if (!cwSameContent(entry, item)) return false;
                const itemCoordinates = window.MXPlayerCore ? window.MXPlayerCore.episodeCoordinates(item) : { season: 0, episode: 0 };
                const sameEpisode = (entryCoordinates.season || 1) === (itemCoordinates.season || 1) &&
                  (entryCoordinates.episode || 1) === (itemCoordinates.episode || 1);
                return showLevel || sameEpisode;
              });
              // Do not delete a different episode merely because it shares
              // the show's IMDb/TMDB identity with a represented card.
              if ((normalizedKey && representedKeys.has(normalizedKey)) || rawMatch) keys.add(rawKey);
            });
            const currentAccount = cwAccountUser();
            if (!currentAccount || currentAccount.uid !== accountUser.uid) return;
            const updates = {};
            keys.forEach((key) => { updates[`users/${accountUser.uid}/history/${key}`] = null; });
            if (Object.keys(updates).length) await db.ref().update(updates);
          } catch (_) {
            // The local clear above remains authoritative offline.
          }
        }
        renderContinueWatching();
        toast(accountUser ? 'Cleared Continue Watching on this device and account' : 'Cleared Continue Watching on this device', 'info');
      });
    }

    // Firebase history changes re-render the rail live
    try {
      auth.onAuthStateChanged((user) => {
        const liveAccount = cwAccountUser();
        const accountUid = liveAccount ? liveAccount.uid : '';
        // Detach the previous account's listener before rendering or binding a
        // new one. Otherwise sign-out can leave cloud history in memory and an
        // account switch can leave two listeners active.
        if (MXFX._state.histBoundUid && MXFX._state.histBoundUid !== accountUid) {
          try {
            if (MXFX._state.histBoundRef && MXFX._state.histBoundCallback) {
              MXFX._state.histBoundRef.off('value', MXFX._state.histBoundCallback);
            }
          } catch (_) {}
          MXFX._state.histBoundUid = null;
          MXFX._state.histBoundRef = null;
          MXFX._state.histBoundCallback = null;
        }
        renderContinueWatching();
        // Anonymous Auth is only an optional analytics identity. Never bind or
        // sync browser watch history into that identity's cloud user node.
        if (!accountUid) return;
        if (MXFX._state.histBoundUid !== accountUid) {
          try {
            const ref = db.ref(`users/${accountUid}/history`);
            const callback = () => renderContinueWatching();
            ref.on('value', callback);
            MXFX._state.histBoundUid = accountUid;
            MXFX._state.histBoundRef = ref;
            MXFX._state.histBoundCallback = callback;
          } catch (_) {}
        }
        if (MXFX._state.syncedUid !== accountUid) {
          MXFX._state.syncedUid = accountUid;
          MXFX.syncLocalToFirebase(accountUid);
        }
      });
    } catch (_) {}

    renderContinueWatching();
  }

  /* Push locally-saved watchlist + continue-watching into Firebase ONCE per
     sign-in, only for items the account doesn't already have — this is the
     "Firebase sync hook" that turns browser-local state into cloud state. */
  MXFX.syncLocalToFirebase = async function (uid) {
    if (!uid) return;
    // A cloud sync is an account operation, never an analytics/Anonymous Auth
    // operation. Require a live, matching, non-anonymous Auth identity and the
    // same cached account; missing/restoring/mismatched Auth must fail closed.
    const accountUser = cwAccountUser();
    if (!accountUser || accountUser.uid !== uid) return;
    const isCurrentAccount = () => {
      const current = cwAccountUser();
      return !!current && current.uid === uid;
    };
    try {
      const wl = lsGet(LS.wl, {});
      const wlIds = Object.keys(wl).slice(0, 30);
      if (wlIds.length) {
        if (!isCurrentAccount()) return;
        const snap = await db.ref(`users/${uid}/watchlist`).once('value');
        if (!isCurrentAccount()) return;
        const existing = snap.val() || {};
        const updates = {};
        wlIds.forEach((id) => {
          if (!existing[id]) updates[`users/${uid}/watchlist/${id}`] = { ...wl[id], savedAt: Date.now() };
        });
        if (Object.keys(updates).length && isCurrentAccount()) await db.ref().update(updates);
      }
      if (!isCurrentAccount()) return;
      const cw = lsGet(LS.cw, {});
      const cwEntries = Object.entries(cw).slice(0, 40);
      if (cwEntries.length) {
        if (!isCurrentAccount()) return;
        const snap = await db.ref(`users/${uid}/history`).once('value');
        if (!isCurrentAccount()) return;
        const rawExisting = snap.val() || {};
        const existing = window.MXPlayerCore ? window.MXPlayerCore.normalizeHistoryMap(rawExisting) : rawExisting;
        const updates = {};
        cwEntries.forEach(([localKey, it]) => {
          if (!it || !it.id) return;
          const key = cwStorageKey(it) || (window.MXPlayerCore ? window.MXPlayerCore.safeStorageKey(localKey) : String(localKey));
          if (!key) return;
          const isSeries = it.type === 'series' || it.type === 'episode' || it._kind === 'series';
          const itemCoordinates = window.MXPlayerCore ? window.MXPlayerCore.episodeCoordinates(it) : { season: 0, episode: 0 };
          const cloudExact = window.MXPlayerCore ? window.MXPlayerCore.findHistoryEntry(existing, it) : existing[key];
          const cloudLatest = window.MXPlayerCore ? window.MXPlayerCore.findLatestHistoryEntry(existing, it) : cwLatest(rawExisting, it);
          const cloudEntry = cloudExact || cloudLatest;
          const localTime = Number(it.updatedAt || it.watchedAt || 0);
          const cloudTime = Number(cloudEntry && (cloudEntry.updatedAt || cloudEntry.watchedAt) || 0);
          if (cloudEntry && cloudTime >= localTime) return;
          const matchingCloudEntries = Object.values(rawExisting).filter((entry) => entry && cwSameContent(entry, it));
          const payload = {
            id: it.id, imdbId: it.imdbId || '', tmdbId: it.tmdbId || null,
            networkId: it.networkId || 0, networkName: it.networkName || '',
            title: it.title, poster: it.poster || '', backdrop: it.backdrop || '',
            type: it.type || 'movie', year: it.year || '', rating: it.rating || '',
            season: isSeries ? (it.season || 1) : undefined,
            episode: isSeries ? (it.episode || 1) : undefined,
            watchedEps: isSeries ? cwWatchedEps(...matchingCloudEntries, it) : undefined,
            progress: Number(it.progress) || 0,
            watchedAt: localTime || Date.now()
          };
          Object.keys(payload).forEach((field) => { if (payload[field] === undefined) delete payload[field]; });
          updates[`users/${uid}/history/${key}`] = payload;
          // Delete the actual legacy raw key (normalization intentionally
          // changes lookup keys and must never become a deletion path).
          Object.entries(rawExisting).forEach(([oldKey, entry]) => {
            if (!entry || oldKey === key || !cwSameContent(entry, it)) return;
            const entryCoordinates = window.MXPlayerCore ? window.MXPlayerCore.episodeCoordinates(entry) : { season: 0, episode: 0 };
            const showLevel = !entryCoordinates.season && !entryCoordinates.episode;
            const sameEpisode = (entryCoordinates.season || 1) === (itemCoordinates.season || 1) &&
              (entryCoordinates.episode || 1) === (itemCoordinates.episode || 1);
            // A raw key with different coordinates is another episode, not a
            // disposable legacy show row. Leave it untouched. Same-episode
            // aliases are safe to remove after their watched sets were merged.
            if (showLevel || sameEpisode) {
              updates[`users/${uid}/history/${oldKey}`] = null;
            }
          });
        });
        if (Object.keys(updates).length && isCurrentAccount()) await db.ref().update(updates);
      }
      logEv('local_sync', { watchlist: wlIds.length, continueWatching: cwEntries.length });
    } catch (_) { /* offline / rules denial — local copy remains authoritative */ }
  };

  /* ==========================================================================
     11. RELEASE COUNTDOWNS + REMIND-ME BELL (uses MX_CALENDAR.toggleReminder)
     ======================================================================== */
  function remindMap() { return lsGet(LS.remind, {}); }
  MXFX.isReminded = function (id) { return !!remindMap()[id]; };

  MXFX.toggleRemindFromCard = function (btn) {
    const key = btn.dataset.remindKey;
    let added = false;
    try {
      const item = getRegisteredItem(key);
      if (!item) return;
      if (window.MX_CALENDAR && typeof MX_CALENDAR.toggleReminder === 'function') {
        added = MX_CALENDAR.toggleReminder(item); // shared storage + toast + Firebase sync
      } else {
        const map = remindMap();
        if (map[item.id]) delete map[item.id];
        else map[item.id] = { id: item.id, title: item.title, type: item.type, releaseDate: item.releaseDate || '', savedAt: Date.now() };
        added = !!map[item.id];
        lsSet(LS.remind, map);
        toast(added ? `🔔 Reminder set for “${item.title}”` : 'Reminder removed', 'info');
      }
    } catch (_) { return; }
    btn.classList.toggle('active', added);
    btn.classList.remove('ringing');
    void btn.offsetWidth;
    btn.classList.add('ringing');
    setTimeout(() => btn.classList.remove('ringing'), 1000);
    btn.setAttribute('aria-pressed', String(added));
  };

  /* Hourly tick: refresh any countdown badge whose date rolled over. */
  function initCountdownTicker() {
    const compute = (dateStr) => {
      try {
        const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
        if (!dateStr) return null;
        if (dateStr === today) return { label: 'Released Today', cls: 'today' };
        const diff = Math.round((Date.parse(dateStr + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000);
        if (diff < 0) return null;
        if (diff === 0) return { label: 'Released Today', cls: 'today' };
        if (diff === 1) return { label: 'Tomorrow', cls: 'soon' };
        if (diff <= 60) return { label: `In ${diff} days`, cls: 'soon' };
        return { label: 'Coming Soon', cls: 'soon' };
      } catch (_) { return null; };
    };
    setInterval(() => {
      document.querySelectorAll('.mx-count-badge[data-count-date]').forEach((el) => {
        const next = compute(el.dataset.countDate);
        if (next && el.textContent.trim() !== next.label) el.textContent = next.label;
      });
    }, 60 * 60 * 1000);
  }

  /* ==========================================================================
     11b. ACCOUNT BACKUP — JSON export/import + shareable watchlist links
     ======================================================================== */
  function initAccountBackup() {
    const buildPayload = () => {
      const accountUser = cwAccountUser();
      return {
      v: 1,
      app: 'Mizanflix Cinema',
      exportedAt: new Date().toISOString(),
      // Cloud account fields are never exported from a cached/stale identity.
      watchlist: accountUser ? S.watchlist || {} : {},
      history: accountUser ? S.history || {} : {},
      likes: accountUser ? S.likes || {} : {},
      searches: accountUser ? S.searches || [] : [],
      localWatchlist: lsGet(LS.wl, []),
      continueWatching: lsGet(LS.cw, []),
      paletteRecent: lsGet(LS.recent, []),
      pinnedLiveChannels: lsGet(LS.liveFavs, [])
      };
    };

    document.addEventListener('click', async (e) => {
      const t = e.target;
      if (!t || !t.closest) return;

      if (t.closest('#accExportBtn')) {
        try {
          const blob = new Blob([JSON.stringify(buildPayload(), null, 2)], { type: 'application/json' });
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = `mizanflix-backup-${new Date().toISOString().slice(0, 10)}.json`;
          document.body.appendChild(a);
          a.click();
          setTimeout(() => { try { URL.revokeObjectURL(a.href); } catch (_) {} a.remove(); }, 1500);
          toast('Backup exported as JSON', 'success');
          logEv('account_export', {});
        } catch (_) { toast('Export failed on this browser', 'error'); }
        return;
      }

      if (t.closest('#accImportBtn')) {
        const fi = $('accImportFile');
        if (fi) fi.click();
        return;
      }

      if (t.closest('#accShareWlBtn')) {
        try {
          const ids = Object.keys((typeof S !== 'undefined' && S.watchlist) || {});
          if (!ids.length) { toast('Your watchlist is empty \u2014 add some titles first', 'info'); return; }
          const b64 = btoa(unescape(encodeURIComponent(JSON.stringify(ids))));
          const targetPath = `${location.pathname}#wl=${b64}`;
          const target = targetPath;
          const first = S.watchlist && S.watchlist[ids[0]];
          const title = ids.length === 1 && first && first.title ? first.title : `My MIZANFLIX Watchlist (${ids.length} titles)`;
          const url = typeof buildGenericShareUrl === 'function' && target.length <= 900
            ? buildGenericShareUrl('watchlist', 'list', {
                title,
                image: first && (first.backdrop || first.poster || first.image) || '',
                description: ids.length === 1 ? `Watch ${title} on Mizanflix Cinema.` : `A shared MIZANFLIX watchlist with ${ids.length} titles.`,
                target
              })
            : `${location.origin}${targetPath}`;
          try { if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(url); } catch (_) {}
          history.replaceState(null, '', `#wl=${b64}`);
          toast(`Watchlist link copied \u2014 ${ids.length} title${ids.length === 1 ? '' : 's'} shared`, 'success');
          logEv('watchlist_share', { count: ids.length });
        } catch (_) { toast('Could not build a share link', 'error'); }
        return;
      }
    });

    const fileIn = $('accImportFile');
    if (fileIn) fileIn.addEventListener('change', () => {
      const f = fileIn.files && fileIn.files[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const importUser = cwAccountUser();
          if (!importUser) {
            toast('Sign in to import account backup data.', 'info');
            fileIn.value = '';
            return;
          }
          const data = JSON.parse(String(reader.result || ''));
          let wl = 0, hist = 0, likes = 0, local = 0;
          const mergeInto = (target, src) => {
            if (!src || typeof src !== 'object') return 0;
            let n = 0;
            Object.keys(src).forEach((k) => { if (!target[k]) { target[k] = src[k]; n++; } });
            return n;
          };
          if (S.watchlist && data.watchlist) wl = mergeInto(S.watchlist, data.watchlist);
          if (S.history && data.history) hist = mergeInto(S.history, data.history);
          if (S.likes && data.likes) likes = mergeInto(S.likes, data.likes);
          const ll = lsGet(LS.wl, []);
          (Array.isArray(data.localWatchlist) ? data.localWatchlist : []).forEach((it) => {
            if (it && it.id && !ll.some((x) => x && x.id === it.id)) { ll.push(it); local++; }
          });
          lsSet(LS.wl, ll);
          try { if (typeof refreshAccountCounts === 'function') refreshAccountCounts(); } catch (_) {}
          if (data.watchlist) {
            try {
              const upd = {};
              Object.keys(data.watchlist).forEach((k) => { if (!S.watchlist[k]) upd[`watchlist/${k}`] = data.watchlist[k]; });
              if (Object.keys(upd).length) db.ref(`users/${importUser.uid}`).update(upd);
            } catch (_) {}
          }
          toast(`Imported \u2014 ${wl + local} watchlist, ${hist} history, ${likes} likes added`, 'success');
          logEv('account_import', { wl, hist, likes });
        } catch (_) { toast('That file isn\u2019t a valid MIZANFLIX backup', 'error'); }
        fileIn.value = '';
      };
      reader.readAsText(f);
    });

    // Sync chip: reflects Firebase sign-in state (localStorage always works)
    const chipTick = () => {
      const chip = $('mxSyncChip');
      const txt = $('mxSyncChipText');
      if (!chip || !txt) return;
      const signedIn = !!(typeof S !== 'undefined' && S.user);
      chip.classList.toggle('synced', signedIn);
      txt.textContent = signedIn ? 'Firebase sync on' : 'Local only \u2014 sign in to sync';
    };
    chipTick();
    setInterval(chipTick, 4000);

    // Shared watchlist link: #wl=<base64 ids> → merge into local watchlist
    try {
      const m = location.hash.match(/^#wl=(.+)$/);
      if (m) {
        const ids = JSON.parse(decodeURIComponent(escape(atob(m[1]))));
        if (Array.isArray(ids) && ids.length) {
          const ll = lsGet(LS.wl, []);
          let added = 0;
          ids.forEach((id) => {
            if (id && !ll.some((x) => x && x.id === id)) { ll.push({ id, shared: true, at: Date.now() }); added++; }
          });
          lsSet(LS.wl, ll);
          if (added) toast(`${added} shared title${added === 1 ? '' : 's'} added to your watchlist`, 'success');
          history.replaceState(null, '', location.pathname + location.search);
        }
      }
    } catch (_) {}
  }

  /* ==========================================================================
     12. PWA PILL — dismissal persisted so it never nags twice
     ======================================================================== */
  const PWA_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000; // dismissed install bar returns after a week
  function mxPwaDismissalState() {
    const d = lsGet(LS.pwaDismissed, null);
    if (!d) return null;
    if (d === true || d === 'true') {
      // Legacy permanent dismissal (pre-cooldown build): migrate to a fresh
      // timestamp so the bar stays hidden for one cooldown window instead
      // of never showing again.
      const migrated = { v: 1, ts: Date.now() };
      lsSet(LS.pwaDismissed, migrated);
      return migrated;
    }
    return d;
  }
  function mxPwaCoolingDown() {
    const d = mxPwaDismissalState();
    if (!d || typeof d !== 'object') return false;
    if (d.installed) return true; // actually installed — never nag again
    const ts = Number(d.ts) || 0;
    return ts > 0 && (Date.now() - ts) < PWA_COOLDOWN_MS;
  }
  function initPwaPill() {
    const banner = $('pwaBanner');
    if (!banner) return;
    if (mxPwaCoolingDown()) {
      banner.remove();
      document.body.classList.remove('pwa-visible'); // never reserve space for a banner that's gone
      return;
    }
    const closeBtn = $('pwaBannerCloseBtn');
    if (closeBtn) {
      closeBtn.addEventListener('click', () => {
        banner.classList.remove('show');
        banner.style.display = 'none';
        document.body.classList.remove('pwa-visible');
        lsSet(LS.pwaDismissed, { v: 1, ts: Date.now() }); // 7-day cooldown, not forever
      });
    }
    const installBtn = $('btnPwaInstall');
    if (installBtn) {
      installBtn.addEventListener('click', () => {
        // Actual prompting stays with the existing deferredPrompt flow; this
        // only records intent if the banner is dismissed afterward.
      }, { once: true });
    }
    try {
      window.addEventListener('appinstalled', () => lsSet(LS.pwaDismissed, { v: 2, installed: true, ts: Date.now() }), { once: true });
    } catch (_) {}

    // Track the REAL banner state for the floating desktop/player clearance.
    // On phones watch-layout.js places the prompt in normal flow instead;
    // this class is removed automatically when the banner is dismissed.
    const syncPwaBarClass = () => {
      try {
        const b = $('pwaBanner');
        const visible = !!(b && b.classList.contains('show') && b.style.display !== 'none');
        document.body.classList.toggle('mx-pwa-bar-visible', visible);
      } catch (_) {}
    };
    syncPwaBarClass();
    try { new MutationObserver(syncPwaBarClass).observe(document.body, { childList: true }); } catch (_) {}
    try { new MutationObserver(syncPwaBarClass).observe(banner, { attributes: true, attributeFilter: ['class', 'style'] }); } catch (_) {}
  }
  MXFX.isPwaDismissed = function () { return mxPwaCoolingDown(); };

  /* ==========================================================================
     13. APP CONFIG BRIDGE — server toggles, language matrix, spotlight
     ======================================================================== */
  const LANG_LABELS = { ur: 'Urdu', hi: 'Hindi', en: 'English', bn: 'Bengali', ta: 'Tamil', te: 'Telugu', pa: 'Punjabi', ks: 'Kashmiri', ar: 'Arabic' };

  MXFX.serverEnabled = function (key) {
    const t = MXFX._state.serverToggles;
    if (!t) return true;
    return t[key] !== false;
  };

  MXFX.populateDubs = function () {
    const row = $('playerDubRow');
    if (!row) return;
    const m = MXFX._state.langMatrix;
    if (!m || !Array.isArray(m.order) || !m.order.length) { row.hidden = true; row.innerHTML = ''; return; }
    const item = (typeof S !== 'undefined' && S.activeItem) || null;
    let codes = m.order.slice();
    const per = m.perTitle && item && (m.perTitle[item.id] || m.perTitle[String(item.id || '').replace(/^tt/, '')]);
    if (Array.isArray(per) && per.length) codes = per.slice();
    const vis = m.visible || {};
    codes = codes.filter((c) => vis[c] !== false);
    if (!codes.length) { row.hidden = true; row.innerHTML = ''; return; }
    row.hidden = false;
    row.innerHTML = `<span class="mx-dub-label"><i class="fas fa-language"></i> Audio &amp; Dubs</span>` +
      codes.map((c) => `<span class="mx-dub-chip" title="Configured audio language">${esc(LANG_LABELS[c] || String(c).toUpperCase())}</span>`).join('');
  };

  MXFX.applySpotlightSchedule = function (sch) {
    let el = $('mxSpotlightChip');
    if (!el) {
      el = document.createElement('div');
      el.id = 'mxSpotlightChip';
      el.className = 'mx-spotlight-chip';
      el.hidden = true;
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
    }
    const tick = () => {
      try {
        if (!sch || !sch.enabled || !sch.itemId || !sch.chipText) { el.hidden = true; return; }
        const now = Date.now();
        const start = sch.startsAt ? Date.parse(sch.startsAt) : 0;
        const end = sch.endsAt ? Date.parse(sch.endsAt) : 0;
        const active = (!start || now >= start) && (!end || now <= end);
        if (!active) { el.hidden = true; return; }
        if (el.hidden || el.dataset.itemId !== String(sch.itemId)) {
          el.dataset.itemId = String(sch.itemId);
          el.innerHTML = `<i class="fas fa-bolt" aria-hidden="true"></i> <strong>${esc(sch.chipText)}</strong>
            <button type="button" class="mx-spotlight-play">Play now</button>
            <button type="button" class="mx-spotlight-x" aria-label="Dismiss spotlight">×</button>`;
          el.hidden = false;
          el.querySelector('.mx-spotlight-play').addEventListener('click', () => {
            const id = String(sch.itemId || '');
            el.hidden = true;
            try {
              if (/^tt\d{5,12}$/.test(id) && typeof API !== 'undefined' && API.detect) {
                API.detect(id).then((m) => openPlayer(m)).catch(() => { if (typeof directPlay === 'function') directPlay(id); });
              } else if (typeof directPlay === 'function' && /^tt/.test(id)) {
                directPlay(id);
              } else {
                toast(`Spotlight title ${id} \u2014 open it from search`, 'info');
              }
            } catch (_) {}
            logEv('spotlight_play', { id });
          });
          el.querySelector('.mx-spotlight-x').addEventListener('click', () => { el.hidden = true; });
          logEv('spotlight_shown', { id: String(sch.itemId) });
        }
      } catch (_) {}
    };
    tick();
    if (!MXFX._state.spotlightTimer) MXFX._state.spotlightTimer = setInterval(tick, 60000);
  };

  MXFX.applyAppConfig = function (cfg) {
    cfg = cfg || {};
    MXFX._state.serverToggles = cfg.server_toggles || null;
    MXFX._state.downloadSettings = cfg.cinema_downloads || null;
    try { if (window.MXCinemaDownloads) window.MXCinemaDownloads.setSettings(cfg.cinema_downloads); } catch (_) {}
    try {
      if (typeof mergeCustomServers === 'function' && window._mxCustomServersRaw) {
        mergeCustomServers(window._mxCustomServersRaw, false);
      }
    } catch (_) {}
    MXFX._state.langMatrix = cfg.language_matrix || null;
    try { MXFX.populateDubs(); } catch (_) {}
    try { MXFX.applySpotlightSchedule(cfg.spotlight_schedule); } catch (_) {}
  };

  /* Ad density and watch/boundary caps belong to js/ad-controller.js.
     A second MutationObserver here could hide a frame after the controller
     has confirmed it, so this module deliberately does not cap ad slots. */


  /* ==========================================================================
     14. EDGE RESOLVER + NATIVE CUSTOM PLAYER
     tryDirectSource() asks /api/resolver to probe the ENABLED servers' direct
     HLS/MP4/DASH patterns in failover order (server-side probing, so CORS
     never blocks discovery). mountNativePlayer() binds the first playable
     source into ONE native <video> inside the MIZANFLIX player frame — no
     external tabs, no embed page. When the browser refuses a source
     (DRM/CORS/unsupported), the chain advances through the remaining
     resolver sources and finally hands control back to the existing embed
     flow (the required fallback).
     ======================================================================== */

  function buildDirectCandidates(item, serverKey, embedUrl, forDownload = false) {
    // SERVERS lives in index.html's main script scope (global lexical binding)
    if (typeof SERVERS === 'undefined' || !item) return [];
    const keys = Object.keys(SERVERS);
    if (!keys.length) return [];
    const startIdx = keys.indexOf(serverKey);
    const ordered = startIdx >= 0 ? keys.slice(startIdx).concat(keys.slice(0, startIdx)) : keys;
    const current = typeof window.mxCurrentPlayerItem === 'function' ? window.mxCurrentPlayerItem(item) : item;
    const isSeries = current && (current.type === 'series' || current.type === 'episode' || current._kind === 'series');
    const rawId = String((current && current.id) || item.id || '').trim();
    const explicitImdb = (current && current.imdbId) || item.imdbId || '';
    const tmdbCandidate = (current && current.tmdbId) || item.tmdbId || '';
    const imdbFrom = (value) => {
      const text = String(value || '').trim();
      const match = text.match(/(?:^|[-_:])(tt\d{5,12})(?:$|[-_:])/i);
      return match ? match[1] : (/^tt\d{5,12}$/i.test(text) ? text : '');
    };
    const tmdbFrom = (value) => {
      const text = String(value || '').trim();
      if (/^\d+$/.test(text)) return text;
      const match = text.match(/^tmdb-(?:(?:tv|movie)-)?(\d+)(?:-|$)/i);
      return match ? match[1] : '';
    };
    const ids = {
      imdb: imdbFrom(explicitImdb) || imdbFrom(rawId) || null,
      tmdb: tmdbFrom(tmdbCandidate) || tmdbFrom(rawId) || null,
      raw: rawId
    };
    const season = Number((current && current.season) || (typeof S !== 'undefined' && S.activeSeason) || 1);
    const episode = Number((current && current.episode) || (typeof S !== 'undefined' && S.activeEpisode) || 1);
    const cands = [];
    const downloadSettings = (window.MXCinemaDownloads && typeof window.MXCinemaDownloads.getSettings === 'function'
      ? window.MXCinemaDownloads.getSettings()
      : (MXFX._state.downloadSettings || {}));
    const replacePattern = (pattern, finalId, ids) => {
      const values = {
        id: finalId,
        imdb: ids.imdb || '',
        tmdb: ids.tmdb || '',
        s: season,
        season,
        e: episode,
        episode,
        quality: downloadSettings.quality || 'auto',
        lang: downloadSettings.audio || 'auto',
        audio: downloadSettings.audio || 'auto',
        format: downloadSettings.format || 'auto',
        sub: downloadSettings.subtitles || 'off',
        subtitles: downloadSettings.subtitles || 'off'
      };
      const replaced = String(pattern).replace(/\{(id|imdb|tmdb|s|season|e|episode|quality|lang|audio|format|sub|subtitles)\}/gi,
        (match, key) => values[key.toLowerCase()] == null || values[key.toLowerCase()] === ''
          ? match : encodeURIComponent(String(values[key.toLowerCase()])));
      return /\{[^}]+\}/.test(replaced) ? '' : replaced;
    };
    for (const k of ordered) {
      const srv = SERVERS[k];
      if (!srv) continue;
      // Belt & suspenders: SERVERS is already filtered, but never probe a key
      // the admin has switched Off (stale cache / race during re-merge).
      if (typeof MXFX.serverEnabled === 'function' && !MXFX.serverEnabled(k)) continue;
      const pat = isSeries
        ? (forDownload && srv.downloadSeries ? srv.downloadSeries : srv.directSeries)
        : (forDownload && srv.downloadMovie ? srv.downloadMovie : srv.directMovie);
      if (!pat || typeof pat !== 'string' || !/^https?:\/\//i.test(pat)) continue;
      const chosen = srv.idType === 'tmdb' ? ids.tmdb : ids.imdb;
      const finalId = chosen || ids.imdb || ids.tmdb || ids.raw;
      if (!finalId) continue;
      const directUrl = replacePattern(pat, finalId, ids);
      if (!directUrl) continue;
      cands.push({
        key: k,
        server: String(srv.name || k).slice(0, 60),
        url: directUrl,
        quality: downloadSettings.quality || 'auto',
        language: downloadSettings.audio || 'auto'
      });
    }
    if (!cands.length && embedUrl && /\.(m3u8|mp4|mpd)(\?|#|$)/i.test(embedUrl)) {
      // Admin stored a direct manifest/file URL as the embed pattern itself
      const srv = SERVERS[serverKey] || {};
      cands.push({ key: serverKey, server: String(srv.name || serverKey).slice(0, 60), url: embedUrl });
    }
    return cands.slice(0, 8);
  }

  MXFX.tryDirectSource = async function (opts) {
    try {
      if (typeof fetch !== 'function') return null;
      const cands = buildDirectCandidates(opts && opts.item, opts && opts.serverKey, opts && opts.embedUrl, Boolean(opts && opts.forDownload));
      if (!cands.length) return null;
      const cache = MXFX._state.resolverCache || (MXFX._state.resolverCache = new Map());
      const cacheKey = cands.map(c => c.url).join('|');
      const hit = cache.get(cacheKey);
      let data = null;
      if (hit && Date.now() - hit.t < 60000) {
        data = hit.data;
      } else {
        const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), 8000) : null;
        const resp = await fetch(api('/api/resolver'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ cands }),
          signal: ctrl ? ctrl.signal : undefined
        });
        if (timer) clearTimeout(timer);
        if (!resp || !resp.ok) return null;
        data = await resp.json();
        cache.set(cacheKey, { t: Date.now(), data });
      }
      if (!data || data.ok !== true || !Array.isArray(data.sources) || !data.sources.length) return null;
      const sources = data.sources.filter(s => s && typeof s.url === 'string' && /^(hls|mp4|dash)$/.test(String(s.type || '')));
      return sources.length ? sources : null;
    } catch (_) {
      return null; // resolver unreachable → the embed flow stays untouched
    }
  };

  MXFX.mountNativePlayer = function (sources, token) {
    try {
      const wrap = $('playerFrameWrap');
      if (!wrap || !sources || !sources.length) return false;
      MXFX.teardownNative();
      const video = document.createElement('video');
      video.id = 'nativePlayer';
      video.controls = true; // timeline + volume + mute (browser-native, single player)
      video.autoplay = true;
      video.playsInline = true;
      video.setAttribute('playsinline', '');
      video.setAttribute('webkit-playsinline', '');
      video.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;background:#000;object-fit:contain;z-index:1';
      const iframe = $('cinemaFrame');
      if (iframe) iframe.style.display = 'none';
      wrap.insertBefore(video, wrap.firstChild);
      MXFX._state.native = { video, sources, idx: -1, token, hls: null, dash: null, ready: false, watchdog: null };
      document.body.classList.add('mx-native-on');
      wireNativeControls(video);
      attachNativeSource(0);
      logEv('native_mount', { type: sources[0].type, server: sources[0].server });
      return true;
    } catch (_) {
      MXFX.teardownNative();
      return false;
    }
  };

  MXFX.teardownNative = function () {
    const st = MXFX._state.native;
    try {
      if (st) {
        if (st.watchdog) clearTimeout(st.watchdog);
        if (st.video) {
          if (st._onErr) st.video.removeEventListener('error', st._onErr);
          if (st._onReady) st.video.removeEventListener('canplay', st._onReady);
        }
        if (st.hls) { try { st.hls.destroy(); } catch (_) {} }
        if (st.dash) { try { st.dash.reset(); } catch (_) {} }
      }
    } catch (_) {}
    // If the native video is docked, put the layout back before removing it
    try {
      if (MXFX._state.cinemaDocked && MXFX._state.dockNode && MXFX._state.dockNode.id === 'nativePlayer') {
        MXFX.undockCinema();
      }
    } catch (_) {}
    try {
      if (st && st.video) {
        st.video.pause();
        st.video.removeAttribute('src');
        try { st.video.load(); } catch (_) {}
        st.video.remove();
      }
    } catch (_) {}
    const iframe = $('cinemaFrame');
    if (iframe) iframe.style.display = '';
    if (MXFX._state.dockNode && MXFX._state.dockNode.id === 'nativePlayer') MXFX._state.dockNode = null;
    MXFX._state.native = null;
    document.body.classList.remove('mx-native-on');
  };

  /* Every direct source gets one attempt; on failure the NEXT resolver source
     plays (ordered failover), and only when all are exhausted do we hand back
     to the embed flow via nativeFailed() → playStream(false, noResolver). */
  async function attachNativeSource(idx) {
    const st = MXFX._state.native;
    if (!st || !st.video) return;
    if (st._onErr) { st.video.removeEventListener('error', st._onErr); st._onErr = null; }
    if (st._onReady) { st.video.removeEventListener('canplay', st._onReady); st._onReady = null; }
    if (st.hls) { try { st.hls.destroy(); } catch (_) {} st.hls = null; }
    if (st.dash) { try { st.dash.reset(); } catch (_) {} st.dash = null; }

    const src = st.sources[idx];
    if (!src) { MXFX.nativeFailed(); return; }
    st.idx = idx;
    const video = st.video;
    let failed = false;

    const fail = (why) => {
      if (failed) return;
      failed = true;
      if (MXFX._state.native !== st) return; // session was torn down meanwhile
      // Structured health update (no stack in UI): a silent source is a
      // timeout, a refused/unsupported one is source-offline (CORS/DRM).
      try {
        if (typeof window.mxServerSetState === 'function') {
          window.mxServerSetState(src.key || (typeof S !== 'undefined' && S.activeServer), why === 'timeout' ? 'timeout' : 'error', why || 'source-offline');
        }
      } catch (_) {}
      if (idx + 1 < st.sources.length) attachNativeSource(idx + 1);
      else MXFX.nativeFailed();
    };
    const ready = () => {
      if (failed) return;
      markNativeReady(src);
      // Watch funnel: native playback confirmed (index dedupes per item).
      try { if (window.mxWatchFunnel) window.mxWatchFunnel('play_ok'); } catch (_) {}
    };
    st._onErr = fail;
    st._onReady = ready;
    video.addEventListener('error', fail);
    video.addEventListener('canplay', ready);
    // Watch funnel quartiles for the native Custom Player (25/50/90% +
    // complete). Bound once per native session; index-side mxWatchFunnel
    // dedupes every stage per item+server+episode.
    if (!st._funnelBound) {
      st._funnelBound = true;
      video.addEventListener('timeupdate', () => {
        try {
          if (MXFX._state.native !== st || !window.mxWatchFunnel) return;
          const d = video.duration;
          if (!d || !isFinite(d) || d <= 0) return;
          const r = video.currentTime / d;
          if (r >= 0.25) window.mxWatchFunnel('p25');
          if (r >= 0.5) window.mxWatchFunnel('p50');
          if (r >= 0.9) window.mxWatchFunnel('p90');
        } catch (_) {}
      });
      video.addEventListener('ended', () => {
        try { if (window.mxWatchFunnel) window.mxWatchFunnel('complete'); } catch (_) {}
      });
    }

    if (st.watchdog) clearTimeout(st.watchdog);
    st.watchdog = setTimeout(() => {
      if (MXFX._state.native === st && !st.ready) fail('timeout');
    }, 10000);

    try {
      if (src.type === 'hls') {
        const nativeHls = Boolean(video.canPlayType('application/vnd.apple.mpegurl'));
        let hlsLibrary = window.Hls || null;
        if (!hlsLibrary && !nativeHls && typeof window.mxEnsureHls === 'function') {
          hlsLibrary = await window.mxEnsureHls().catch(() => null);
          // The viewer may have closed the player or selected another source
          // while the library was downloading. Never attach a stale session.
          if (MXFX._state.native !== st || failed) return;
        }
        if (hlsLibrary && typeof hlsLibrary.isSupported === 'function' && hlsLibrary.isSupported()) {
          const hls = new hlsLibrary({ enableWorker: true, lowLatencyMode: false, backBufferLength: 60 });
          st.hls = hls;
          hls.on(hlsLibrary.Events.ERROR, (_e, d) => { if (d && d.fatal) fail(); });
          hls.on(hlsLibrary.Events.MANIFEST_PARSED, () => { updateNativeQualityOptions(); updateNativeAudioOptions(); updateNativeSubtitleOptions(); });
          hls.loadSource(src.url);
          hls.attachMedia(video);
          return;
        }
        if (nativeHls) {
          video.src = src.url; // Safari: native HLS
          return;
        }
        fail(); // hls.js unavailable → next source / embed fallback
        return;
      }
      if (src.type === 'dash') {
        const ok = await ensureDashJs();
        if (!ok || !window.dashjs) { fail(); return; }
        try {
          const player = window.dashjs.MediaPlayer().create();
          st.dash = player;
          player.initialize(video, src.url, true);
          return;
        } catch (_) { fail(); return; }
      }
      video.src = src.url; // mp4/webm and other browser-native containers
    } catch (_) {
      fail();
    }
  }

  function markNativeReady(src) {
    const st = MXFX._state.native;
    if (!st || st.ready) return;
    st.ready = true;
    if (st.watchdog) { clearTimeout(st.watchdog); st.watchdog = null; }
    if (typeof S !== 'undefined') {
      if (S._failoverTimer) { clearTimeout(S._failoverTimer); S._failoverTimer = null; }
      S._autoCascadeActive = false;
    }
    try {
      if (typeof window.mxMarkServerPlaying === 'function') window.mxMarkServerPlaying(src.key);
      else if (typeof window.mxServerSetState === 'function') window.mxServerSetState(src.key, 'playing');
    } catch (_) {}
    if (typeof setPlayerStatus === 'function') {
      setPlayerStatus(true, `Direct ${String(src.type).toUpperCase()} • ${src.server}`);
    }
    updateNativeQualityOptions();
    updateNativeAudioOptions();
    updateNativeSubtitleOptions();
    if (typeof S !== 'undefined' && S.activeItem && src.key && typeof recordServerSuccess === 'function') {
      try { recordServerSuccess(S.activeItem, src.key); } catch (_) {}
    }
    toast(`Direct ${String(src.type).toUpperCase()} via ${src.server} — no embed needed`, 'success');
    logEv('native_ready', { type: src.type, server: src.server });
  }

  MXFX.nativeFailed = function () {
    const st = MXFX._state.native;
    const token = st ? st.token : null;
    MXFX.teardownNative(); // per-source failures already logged via mxServerSetState in attachNativeSource
    if (token != null && typeof S !== 'undefined' && S.playToken !== token) return; // superseded
    logEv('native_fallback_embed', {});
    if (typeof playStream === 'function' && typeof S !== 'undefined' && S.activeItem) {
      playStream(false, true); // same server, resolver skipped → embed fallback
    }
  };

  function ensureDashJs() {
    if (window.dashjs) return Promise.resolve(true);
    if (MXFX._state.dashLoading) return MXFX._state.dashLoading;
    MXFX._state.dashLoading = new Promise(resolve => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/dashjs@4.7.4/dist/dash.all.min.js';
      s.async = true;
      s.onload = () => resolve(true);
      s.onerror = () => resolve(false);
      document.head.appendChild(s);
    });
    return MXFX._state.dashLoading;
  }

  function updateNativeQualityOptions() {
    const sel = $('nativeQualitySel');
    const st = MXFX._state.native;
    if (!sel || !st || !st.hls) return;
    try {
      const levels = st.hls.levels || [];
      if (!levels.length) return;
      const keep = sel.value;
      sel.innerHTML = '<option value="-1">Quality: Auto</option>' + levels.map((lv, i) => {
        const label = lv.height ? lv.height + 'p' : (lv.bitrate ? Math.round(lv.bitrate / 1000) + ' kbps' : 'Level ' + (i + 1));
        return '<option value="' + i + '">' + label + '</option>';
      }).join('');
      sel.value = keep;
    } catch (_) {}
  }

  function updateNativeAudioOptions() {
    const sel = $('nativeAudioSel');
    const st = MXFX._state.native;
    if (!sel || !st || !st.hls) return;
    try {
      const tracks = st.hls.audioTracks || [];
      if (tracks.length < 2) return;
      sel.innerHTML = '<option value="-1">Audio: Auto</option>' + tracks.map((t, i) =>
        '<option value="' + i + '">' + esc(t.name || t.lang || ('Track ' + (i + 1))) + '</option>').join('');
    } catch (_) {}
  }

  function updateNativeSubtitleOptions() {
    const sel = $('nativeSubtitleSel');
    const st = MXFX._state.native;
    if (!sel || !st || !st.video) return;
    try {
      const hlsTracks = st.hls && Array.isArray(st.hls.subtitleTracks) ? st.hls.subtitleTracks : [];
      const tracks = hlsTracks.length ? hlsTracks : Array.from(st.video.textTracks || []);
      const previous = sel.value;
      sel.innerHTML = '<option value="-1">Subtitles: Off</option>' + tracks.map((track, i) =>
        '<option value="' + i + '">' + esc(track.name || track.lang || track.label || ('Subtitle ' + (i + 1))) + '</option>').join('');
      if (previous && Array.from(sel.options).some(option => option.value === previous)) sel.value = previous;
    } catch (_) {}
  }

  /* Speed / quality / audio / PiP / CC controls for the native player — all
     live in the existing player pro bar and only appear while a direct
     source is mounted (body.mx-native-on). */
  function wireNativeControls(video) {
    if (!video) return;
    const refreshSubtitles = () => updateNativeSubtitleOptions();
    video.addEventListener('loadedmetadata', refreshSubtitles);
    try {
      if (video.textTracks && video.textTracks.addEventListener) {
        video.textTracks.addEventListener('addtrack', refreshSubtitles);
        video.textTracks.addEventListener('removetrack', refreshSubtitles);
      }
    } catch (_) {}
    const speed = $('nativeSpeedSel');
    if (speed && !speed._mxWired) {
      speed._mxWired = true;
      speed.addEventListener('change', () => {
        const v = parseFloat(speed.value);
        const vid = MXFX._state.native && MXFX._state.native.video;
        if (vid && isFinite(v)) vid.playbackRate = v;
      });
    }
    const q = $('nativeQualitySel');
    if (q && !q._mxWired) {
      q._mxWired = true;
      q.addEventListener('change', () => {
        const st = MXFX._state.native;
        if (st && st.hls) { try { st.hls.currentLevel = parseInt(q.value, 10) || -1; } catch (_) {} }
      });
    }
    const a = $('nativeAudioSel');
    if (a && !a._mxWired) {
      a._mxWired = true;
      a.addEventListener('change', () => {
        const st = MXFX._state.native;
        if (st && st.hls) {
          try {
            const idx = parseInt(a.value, 10);
            const tracks = st.hls.audioTracks || [];
            tracks.forEach((t, i) => { t.enabled = idx < 0 ? i === 0 : i === idx; });
          } catch (_) {}
        }
      });
    }
    const subtitles = $('nativeSubtitleSel');
    if (subtitles && !subtitles._mxWired) {
      subtitles._mxWired = true;
      subtitles.addEventListener('change', () => {
        const st = MXFX._state.native;
        if (!st || !st.video) return;
        const idx = parseInt(subtitles.value, 10);
        try {
          if (st.hls && Array.isArray(st.hls.subtitleTracks) && st.hls.subtitleTracks.length) {
            st.hls.subtitleTrack = idx;
            st.hls.subtitleDisplay = idx >= 0;
          } else {
            Array.from(st.video.textTracks || []).forEach((track, i) => { track.mode = i === idx ? 'showing' : 'hidden'; });
          }
        } catch (_) {}
      });
    }
    const pip = $('nativePipBtn');
    if (pip && !pip._mxWired) {
      pip._mxWired = true;
      pip.addEventListener('click', async () => {
        try {
          const vid = MXFX._state.native && MXFX._state.native.video;
          if (!vid) return;
          if (document.pictureInPictureElement) await document.exitPictureInPicture();
          else if (vid.requestPictureInPicture) await vid.requestPictureInPicture();
        } catch (_) { toast('Picture-in-Picture unavailable here', 'error'); }
      });
    }
    const cc = $('nativeCcBtn');
    if (cc && !cc._mxWired) {
      cc._mxWired = true;
      cc.addEventListener('click', () => {
        const vid = MXFX._state.native && MXFX._state.native.video;
        if (!vid) return;
        const tracks = Array.from(vid.textTracks || []);
        if (!tracks.length) { toast('No subtitles in this source', 'info'); return; }
        const showing = tracks.some(t => t.mode === 'showing');
        tracks.forEach(t => { t.mode = showing ? 'hidden' : 'showing'; });
        const subtitleSel = $('nativeSubtitleSel');
        if (subtitleSel) subtitleSel.value = showing ? '-1' : '0';
        cc.classList.toggle('active', !showing);
      });
    }
  }

  /* ==========================================================================
     BOOT
     ======================================================================== */
  function boot() {
    if (MXFX._state.initialized) return;
    MXFX._state.initialized = true;

    // Ambient glow layer (behind everything)
    const glow = document.createElement('div');
    glow.id = 'mxAmbientGlow';
    glow.setAttribute('aria-hidden', 'true');
    document.body.appendChild(glow);

    try { initNavShrink(); } catch (e) { console.warn('[MXFX] nav shrink failed', e); }
    try { initRails(); } catch (e) { console.warn('[MXFX] rails failed', e); }
    try { initCardDrawer(); } catch (e) { console.warn('[MXFX] card drawer failed', e); }
    try { initPalette(); } catch (e) { console.warn('[MXFX] palette failed', e); }
    try { initTheater(); } catch (e) { console.warn('[MXFX] theater failed', e); }
    try { initShorts(); } catch (e) { console.warn('[MXFX] shorts failed', e); }
    try { initMusicPills(); } catch (e) { console.warn('[MXFX] music pills failed', e); }
    try { initContinueWatching(); } catch (e) { console.warn('[MXFX] continue watching failed', e); }
    try { initCountdownTicker(); } catch (e) { console.warn('[MXFX] countdown ticker failed', e); }
    try { initPwaPill(); } catch (e) { console.warn('[MXFX] pwa pill failed', e); }
    try { initLiveHub(); } catch (e) { console.warn('[MXFX] live hub failed', e); }
    try { initHomeFeeds(); } catch (e) { console.warn('[MXFX] home feeds failed', e); }
    try { initAccountBackup(); } catch (e) { console.warn('[MXFX] account backup failed', e); }

    // Ambient glow follows hero slides even if renderHero ran before this
    // module booted (it can't — but belt-and-braces costs nothing).
    try {
      if (S.heroItems && S.heroItems[S.heroIdx]) MXFX.setHeroAmbient(S.heroItems[S.heroIdx]);
    } catch (_) {}

    // Rails also need to attach to sections painted after boot (CW row etc.)
    setTimeout(initRails, 800);
    setTimeout(initRails, 2500);
  }

  // MXFX is assigned at the top of this module, so interactive/deferred boot
  // can run immediately without racing the inline app's global initialization.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
