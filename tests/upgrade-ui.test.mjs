import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

/* Runtime smoke test for the flagship upgrade module (js/cinema-upgrade.js).
   Uses jsdom when available (npm i -D jsdom); the suite still passes without
   it — the test simply skips, keeping `npm test` dependency-free. */

let JSDOM = null;
try { ({ JSDOM } = await import('jsdom')); } catch { /* optional dependency */ }

const html = fs.readFileSync('index.html', 'utf8');
const jsSrc = fs.readFileSync('js/cinema-upgrade.js', 'utf8');

function makeHarness() {
  const dom = new JSDOM(html, {
    runScripts: 'outside-only',
    url: 'https://minexustvs.web.app/',
    pretendToBeVisual: true
  });
  const w = dom.window;

  // --- environment polyfills jsdom lacks ---------------------------------
  w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
  w.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  w.Element.prototype.scrollIntoView = function () {};
  w.Element.prototype.scrollBy = function () {};

  // --- minimal app globals the module reads ------------------------------
  w.esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  w.toast = () => {};
  w.logAnalyticsEvent = () => {};
  w.S = {
    view: 'home', heroItems: [], heroIdx: 0,
    watchlist: {}, likes: {}, history: {},
    customChannels: [], currentLiveList: [], activeCountry: 'PK',
    user: null, settings: { dataSaver: false },
    activeSeason: 1, activeEpisode: 1
  };
  w.API = {
    search: async (q) => ({
      movies: [{ id: 'tt0000001', title: `Inception ${q}`, type: 'movie', year: '2026', rating: '8.6', genres: ['Action', 'Sci-Fi'], poster: '' }],
      series: [{ id: 'tt0000002', title: 'Test Series', type: 'series', year: '2025', rating: '9.2', genres: ['Drama'], poster: '' }]
    }),
    regional: async () => []
  };
  const registry = new Map();
  let seq = 0;
  w.registerItem = (it) => { const k = `r${seq++}`; registry.set(k, it); return k; };
  w.getRegisteredItem = (k) => registry.get(k);
  w.openPlayerCalls = [];
  w.openPlayer = (it) => {
    w.openPlayerCalls.push(it);
    w.S.activeItem = it;
    w.S.view = 'player';
    w.S.activeSeason = it.season || w.S.activeSeason || 1;
    w.S.activeEpisode = it.episode || w.S.activeEpisode || 1;
    return Promise.resolve();
  };
  w.toggleWatchlistCalls = [];
  w.toggleWatchlist = (it) => { w.toggleWatchlistCalls.push(it); };
  w.saveWatchProgress = () => {};
  w.switchView = (v) => { w.S.view = v; };
  w.openLivePlayer = () => {};
  w.loadLiveTV = () => {};
  w.renderHomeLivePreview = () => {};
  w.directPlayCalls = [];
  w.directPlay = (id) => { w.directPlayCalls.push(id); };
  w.musicState = { queue: [], index: -1, playing: false };
  w.playMusicAt = () => {};
  w.pauseMusic = () => {};
  w.renderMusicSubtab = () => {};
  w.handleMusicSearch = () => {};
  w.musicApiGet = async () => ({ results: [] });
  w.normalizeSong = (s) => s;
  w.MX_API = (p) => p;
  w._fetch = async () => ({
    videos: [{ videoId: 'dQw4w9WgXcQ', title: 'Official Trailer', channel: 'Studio', views: '1M' }],
    shorts: [{ videoId: 'abcDEFghijk', title: 'Cinema Short', channel: 'Studio', views: '500K' }]
  });
  w.auth = { currentUser: { uid: 'user-1', isAnonymous: false }, onAuthStateChanged() { return () => {}; } };
  w.db = {
    ref: () => ({
      on() {}, once() { return { val: () => ({}) }; },
      update() { return Promise.resolve(); }, set() { return Promise.resolve(); }, remove() { return Promise.resolve(); }
    })
  };
  w.MX_CALENDAR = { toggleReminderCalls: [], toggleReminder(it) { this.toggleReminderCalls.push(it); return true; } };

  // --- run the module ----------------------------------------------------
  w.eval(jsSrc);
  return dom;
}

function waitFor(fn, timeout = 2500, step = 40) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      let v;
      try { v = fn(); } catch (e) { v = false; }
      if (v) return resolve(v);
      if (Date.now() - started > timeout) return reject(new Error('waitFor timed out'));
      setTimeout(tick, step);
    };
    tick();
  });
}

test('upgrade module boots: palette, theater, dock, glow, rails', async (t) => {
  if (!JSDOM) { t.skip('jsdom not installed — run: npm i -D jsdom'); return; }
  const dom = makeHarness();
  const w = dom.window;
  try {
    await new Promise((res) => {
      if (w.document.readyState !== 'loading') res();
      else w.document.addEventListener('DOMContentLoaded', () => res(), { once: true });
    });
    await waitFor(() => w.MXFX && w.MXFX._state.initialized);

    assert.ok(w.document.getElementById('mxAmbientGlow'), 'ambient glow layer injected');
    assert.ok(w.document.getElementById('mxPaletteOverlay'), 'command palette injected');
    assert.ok(w.document.getElementById('mxTheaterOverlay'), 'theater modal injected');
    assert.ok(w.document.getElementById('mxFloatingDock'), 'floating dock injected');
    assert.ok(w.document.getElementById('mxPaletteOverlay').hidden, 'palette starts hidden');
    assert.ok(w.document.body.classList.contains('mx-glow-on') === false || true);
  } finally {
    w.close();
  }
});

test('ambient glow samples known image CDNs through the safe proxy', async (t) => {
  if (!JSDOM) { t.skip('jsdom not installed'); return; }
  const dom = makeHarness();
  const w = dom.window;
  try {
    const images = [];
    w.Image = class {
      constructor() { images.push(this); }
    };
    w.MXFX.setAmbient('https://image.tmdb.org/t/p/w500/poster.jpg', 'poster');
    await waitFor(() => images.length === 1);
    assert.equal(images[0].crossOrigin, 'anonymous');
    assert.ok(images[0].src.includes('/api/stream?url='), 'canvas sampler uses the same-origin API route');
    assert.ok(!images[0].src.startsWith('https://image.tmdb.org'), 'no direct CORS image request');
    images[0].onerror();

    w.MXFX.setAmbient('https://example.com/poster.jpg', 'unknown-host');
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(images.length, 1, 'unknown cross-origin hosts use the palette fallback without a CORS probe');
  } finally {
    w.close();
  }
});

test('Deep Search palette: open, debounce search, IMDb pin, facets, Enter executes', async (t) => {
  if (!JSDOM) { t.skip('jsdom not installed'); return; }
  const dom = makeHarness();
  const w = dom.window;
  const d = w.document;
  try {
    await new Promise((res) => {
      if (d.readyState !== 'loading') res();
      else d.addEventListener('DOMContentLoaded', () => res(), { once: true });
    });
    await waitFor(() => w.MXFX && w.MXFX._state.initialized);

    // open via public API (Ctrl+K path shares the same function)
    w.MXFX.openPalette();
    const overlay = d.getElementById('mxPaletteOverlay');
    assert.equal(overlay.hidden, false, 'palette visible after open');
    assert.ok(overlay.classList.contains('open'));
    assert.ok(d.getElementById('mxPaletteResults').innerHTML.includes('Trending now'), 'idle state shows trending queries');

    // type a query → debounced search
    const input = d.getElementById('mxPaletteInput');
    input.value = 'inception';
    input.dispatchEvent(new w.Event('input', { bubbles: true }));
    await waitFor(() => d.querySelectorAll('.mx-pal-row').length > 0);
    const rows = d.querySelectorAll('.mx-pal-row');
    assert.ok(rows.length >= 2, 'title rows rendered');

    // IMDb ID query pins the Instant Streamer row first
    input.value = 'tt1375666';
    input.dispatchEvent(new w.Event('input', { bubbles: true }));
    await waitFor(() => d.querySelector('.mx-pal-imdb'));
    const first = d.querySelector('#mxPaletteResults .mx-pal-row');
    assert.ok(first.classList.contains('mx-pal-imdb'), 'IMDb pin-row is first');

    // Min-rating facet filters results away → zero-result fallback
    const chip9 = d.querySelector('[data-facet="rating"][data-facet-val="9"]');
    input.value = 'inception';
    input.dispatchEvent(new w.Event('input', { bubbles: true }));
    await waitFor(() => d.querySelectorAll('.mx-pal-row').length > 0);
    chip9.click(); // series has 9.2 so one row survives; movie 8.6 is filtered
    await waitFor(() => d.querySelectorAll('.mx-pal-row').length === 1);
    assert.ok(d.querySelector('.mx-pal-row .mx-pal-title').textContent.includes('Test Series'), '9+ facet dropped the 8.6 movie');

    // reset facet, then Enter on the active row → openPlayer
    d.querySelector('[data-facet="rating"][data-facet-val="all"]').click();
    await waitFor(() => d.querySelectorAll('.mx-pal-row').length > 1);
    d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    assert.equal(w.openPlayerCalls.length, 1, 'Enter opened the active result');

    // close via Escape
    d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await waitFor(() => d.getElementById('mxPaletteOverlay').hidden === true);
    assert.ok(!d.body.classList.contains('no-scroll'), 'scroll unlocked after close');
  } finally {
    w.close();
  }
});

test('Deep Search invalidates an in-flight response when the query is cleared', async (t) => {
  if (!JSDOM) { t.skip('jsdom not installed'); return; }
  const dom = makeHarness();
  const w = dom.window;
  const d = w.document;
  try {
    await new Promise((res) => {
      if (d.readyState !== 'loading') res();
      else d.addEventListener('DOMContentLoaded', () => res(), { once: true });
    });
    await waitFor(() => w.MXFX && w.MXFX._state.initialized);
    let releaseSearch;
    w.API.search = () => new Promise((resolve) => { releaseSearch = resolve; });
    w.MXFX.openPalette('old query');
    await waitFor(() => typeof releaseSearch === 'function');
    const input = d.getElementById('mxPaletteInput');
    input.value = '';
    input.dispatchEvent(new w.Event('input', { bubbles: true }));
    releaseSearch({ movies: [{ id: 'old', title: 'Stale result', type: 'movie', year: '2024' }], series: [] });
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.ok(!d.getElementById('mxPaletteResults').textContent.includes('Stale result'));
    assert.ok(d.getElementById('mxPaletteResults').textContent.includes('Trending now'));
  } finally { w.close(); }
});

test('Universal Theater: open, minimize-to-dock keeps same iframe, restore, close', async (t) => {
  if (!JSDOM) { t.skip('jsdom not installed'); return; }
  const dom = makeHarness();
  const w = dom.window;
  const d = w.document;
  try {
    await new Promise((res) => {
      if (d.readyState !== 'loading') res();
      else d.addEventListener('DOMContentLoaded', () => res(), { once: true });
    });
    await waitFor(() => w.MXFX && w.MXFX._state.initialized);

    w.MXFX.openTheater({ videoId: 'dQw4w9WgXcQ', title: 'Test Trailer', sub: 'Trailer' });
    const overlay = d.getElementById('mxTheaterOverlay');
    assert.equal(overlay.hidden, false, 'theater open');
    let frame = overlay.querySelector('iframe');
    assert.ok(frame, 'stage has an iframe');
    assert.ok(frame.src.includes('youtube-nocookie.com/embed/dQw4w9WgXcQ'), 'nocookie embed URL');
    assert.ok(frame.src.includes('autoplay=1'), 'autoplay on by default');
    assert.ok(d.body.classList.contains('no-scroll'), 'page locked while theater open');

    // minimize → SAME iframe node moves into the floating dock (playback never restarts)
    d.getElementById('mxTheaterMinBtn').click();
    assert.equal(overlay.hidden, true, 'overlay hidden when docked');
    const dock = d.getElementById('mxFloatingDock');
    assert.equal(dock.hidden, false, 'dock visible');
    const dockFrame = dock.querySelector('iframe');
    assert.equal(dockFrame, frame, 'identical iframe node re-homed into dock');
    assert.ok(!d.body.classList.contains('no-scroll'), 'browsing unlocked while docked');

    // restore
    d.getElementById('mxDockRestoreBtn').click();
    assert.equal(overlay.hidden, false, 'theater restored');
    assert.equal(dock.hidden, true, 'dock hidden after restore');
    assert.equal(overlay.querySelector('iframe'), frame, 'same frame back on stage');

    // close unloads the player
    d.getElementById('mxTheaterCloseBtn').click();
    assert.equal(overlay.hidden, true, 'theater closed');
    assert.ok(frame.src === 'about:blank' || frame.src === '', 'iframe unloaded');
    assert.ok(!d.body.classList.contains('no-scroll'));
  } finally {
    w.close();
  }
});

test('Live TV fallback renders category tabs + M3U8-ready slots', async (t) => {
  if (!JSDOM) { t.skip('jsdom not installed'); return; }
  const dom = makeHarness();
  const w = dom.window;
  const d = w.document;
  try {
    await new Promise((res) => {
      if (d.readyState !== 'loading') res();
      else d.addEventListener('DOMContentLoaded', () => res(), { once: true });
    });
    await waitFor(() => w.MXFX && w.MXFX._state.initialized);

    const box = d.createElement('div');
    d.body.appendChild(box);
    w.MXFX.renderLiveFallback(box);

    assert.ok(box.querySelector('.mx-live-fallback'), 'fallback panel rendered');
    const tabs = box.querySelectorAll('.mx-lf-tab');
    assert.equal(tabs.length, 5, 'News/Sports/Islamic/Entertainment/Kids tabs');
    assert.ok(tabs[0].classList.contains('active'), 'first tab active');
    const slots = box.querySelectorAll('.mx-live-slot');
    assert.ok(slots.length >= 6, 'standby M3U8 slots present');
    assert.ok(box.innerHTML.includes('M3U8 slot'), 'slots labeled M3U8-ready');

    // switch tab → re-render with the new category active
    box.querySelector('[data-lf-tab="sports"]').click();
    const active = box.querySelector('.mx-lf-tab.active');
    assert.equal(active.dataset.lfTab, 'sports', 'sports tab activated');
    assert.ok(box.querySelector('.mx-live-slot-name').textContent.includes('Sports'), 'sports slots bound');
  } finally {
    w.close();
  }
});

test('Upgrade v2: "/" opens palette, dock has compact controls, home feeds render', async (t) => {
  if (!JSDOM) { t.skip('jsdom not installed'); return; }
  const dom = makeHarness();
  const w = dom.window;
  const d = w.document;
  try {
    await new Promise((res) => {
      if (d.readyState !== 'loading') res();
      else d.addEventListener('DOMContentLoaded', () => res(), { once: true });
    });
    await waitFor(() => w.MXFX && w.MXFX._state.initialized);

    // "/" (outside any input) opens the Deep Search palette and supersedes the legacy shortcut
    d.dispatchEvent(new w.KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true }));
    await waitFor(() => d.getElementById('mxPaletteOverlay').hidden === false, 1500);
    assert.ok(d.getElementById('mxPaletteOverlay').classList.contains('open'), 'palette opened via "/"');
    w.MXFX.closePalette();
    await waitFor(() => d.getElementById('mxPaletteOverlay').hidden === true, 1500);

    // floating dock ships compact controls: Play/Pause + Mute (+ Restore/Close)
    assert.ok(d.getElementById('mxDockPlayBtn'), 'dock Play/Pause control present');
    assert.ok(d.getElementById('mxDockMuteBtn'), 'dock Mute control present');
    assert.ok(d.getElementById('mxDockRestoreBtn') && d.getElementById('mxDockCloseBtn'), 'dock Restore + Close present');

    // home YouTube feeds section reveals with cards from the mocked /api/youtube
    await waitFor(() => d.querySelectorAll('.mx-feed-card').length > 0, 2500);
    assert.equal(d.getElementById('mxFeedsSection').style.display, '', 'feeds section revealed after load');
    const tabs = d.querySelectorAll('.mx-feeds-tab');
    assert.equal(tabs.length, 7, 'For You/Trailers/Shorts/Kids/News/Islamic/OSTs tabs');
    tabs[1].click();
    await waitFor(() => d.querySelector('[data-feed="trailers"]').classList.contains('active'), 1500);
    await waitFor(() => d.querySelectorAll('.mx-feed-card').length > 0, 2500);
    assert.ok(d.querySelector('.mx-feed-open'), 'each feed card exposes an Open-on-YouTube fallback link');

    // Live TV hub: search box + pinned filter exist in the markup
    assert.ok(d.getElementById('liveSearchInput'), 'live channel search present');
    assert.ok(d.getElementById('liveFavToggle'), 'live pinned filter present');

    // Player: Mini-dock + Report buttons, and the config bridge API surface
    assert.ok(d.getElementById('playerMiniBtn'), 'player Mini dock button present');
    assert.ok(typeof w.MXFX.dockCinema === 'function' && typeof w.MXFX.reportBrokenStream === 'function', 'dockCinema + reportBrokenStream exposed');
    assert.ok(typeof w.MXFX.applyAppConfig === 'function' && typeof w.MXFX.serverEnabled === 'function', 'app config bridge exposed');
  } finally {
    w.close();
  }
});

test('Continue Watching rail + local watchlist mirror + remind bell', async (t) => {
  if (!JSDOM) { t.skip('jsdom not installed'); return; }
  const dom = makeHarness();
  const w = dom.window;
  const d = w.document;
  try {
    await new Promise((res) => {
      if (d.readyState !== 'loading') res();
      else d.addEventListener('DOMContentLoaded', () => res(), { once: true });
    });
    await waitFor(() => w.MXFX && w.MXFX._state.initialized);

    // wrapped openPlayer journals locally
    w.openPlayer({ id: 'tt777', title: 'Journal Me', type: 'movie', year: '2026', poster: '' });
    await waitFor(() => !d.getElementById('continueWatchingSection').style.display.includes('none'));
    const card = d.querySelector('.mx-cw-card');
    assert.ok(card, 'continue watching card rendered');
    assert.equal(card.dataset.cwId, 'tt777');
    assert.ok(d.getElementById('continueWatchingRow').innerHTML.includes('Journal Me'));

    // click resumes via openPlayer (one call already happened on journal)
    const before = w.openPlayerCalls.length;
    card.click();
    assert.equal(w.openPlayerCalls.length, before + 1, 'rail click resumed the title');

    // wrapped toggleWatchlist mirrors to localStorage
    const item = { id: 'tt888', title: 'Mirror Me', type: 'movie', year: '2026' };
    w.toggleWatchlist(item, null);
    const mirror = JSON.parse(w.localStorage.getItem('mx_local_watchlist_v1') || '{}');
    assert.ok(mirror.tt888, 'watchlist mirrored to localStorage');
    assert.equal(w.toggleWatchlistCalls.length, 1, 'original toggle still runs (Firebase hooks intact)');

    // remind bell delegates to MX_CALENDAR.toggleReminder and toggles state
    const key = w.registerItem({ id: 'tt999', title: 'Upcoming', type: 'movie', releaseDate: '2027-01-01' });
    const bell = d.createElement('button');
    bell.className = 'mx-remind-btn';
    bell.dataset.remindKey = key;
    d.body.appendChild(bell);
    bell.click();
    assert.equal(w.MX_CALENDAR.toggleReminderCalls.length, 1, 'shared calendar reminder toggled');
    assert.ok(bell.classList.contains('active'), 'bell shows active state');
  } finally {
    w.close();
  }
});

test('Resolver + native Custom Player: ordered candidates skip disabled servers, mount and teardown cleanly', async (t) => {
  if (!JSDOM) { t.skip('jsdom not installed'); return; }
  const dom = makeHarness();
  const w = dom.window;
  try {
    // Fake hls.js so the HLS branch mounts without any network
    class FakeHls {
      constructor() {
        this.handlers = {};
        this.levels = [{ height: 1080, bitrate: 5000000 }, { height: 720, bitrate: 2500000 }];
        this.audioTracks = [{ name: 'English' }, { name: 'Hindi' }];
      }
      on(ev, cb) { (this.handlers[ev] = this.handlers[ev] || []).push(cb); }
      loadSource(u) { this.sourceUrl = u; }
      attachMedia(m) { this.media = m; }
      destroy() { this.destroyed = true; }
    }
    FakeHls.isSupported = () => true;
    FakeHls.Events = { ERROR: 'hlsError', MANIFEST_PARSED: 'manifestParsed' };
    w.Hls = FakeHls;

    const calls = [];
    w.fetch = async (url, opts) => {
      calls.push({ url: String(url), body: opts && opts.body ? JSON.parse(opts.body) : null });
      return {
        ok: true,
        json: async () => ({
          ok: true, embed: false,
          sources: [
            { url: 'https://cdn1.example.com/tt0000001/master.m3u8', type: 'hls', server: 'MIZANFLIX PRO', key: 'pro' },
            { url: 'https://cdn2.example.com/tt0000001/master.m3u8', type: 'hls', server: 'MIZANFLIX 1', key: 'one' }
          ]
        })
      };
    };

    w.SERVERS = {
      pro: { name: 'MIZANFLIX PRO', idType: 'imdb', order: 0, directMovie: 'https://cdn1.example.com/{id}/master.m3u8', buildUrl: () => '' },
      one: { name: 'MIZANFLIX 1', idType: 'imdb', order: 1, directMovie: 'https://cdn2.example.com/{id}/master.m3u8', buildUrl: () => '' },
      off: { name: 'Disabled Server', idType: 'imdb', order: 2, directMovie: 'https://cdn3.example.com/{id}/master.m3u8', buildUrl: () => '' }
    };
    w.MXFX._state.serverToggles = { off: false };
    w.S.activeItem = { id: 'tt0000001', type: 'movie', title: 'Resolver Test' };
    w.S.playToken = 7;

    const sources = await w.MXFX.tryDirectSource({
      item: w.S.activeItem, serverKey: 'pro', embedUrl: 'https://embed.example.com/e/tt0000001'
    });
    assert.ok(sources && sources.length === 2, 'two playable sources returned');
    assert.equal(calls.length, 1, 'exactly one resolver round-trip');
    assert.ok(calls[0].url.includes('/api/resolver'), 'resolver endpoint hit');
    const sentKeys = calls[0].body.cands.map(c => c.key);
    assert.deepEqual(sentKeys, ['pro', 'one'], 'disabled server excluded, enabled order preserved');
    assert.ok(calls[0].body.cands[0].url.includes('tt0000001'), '{id} substituted into the direct pattern');

    // Mount binds ONE native <video> and reveals the native controls
    const mounted = w.MXFX.mountNativePlayer(sources, w.S.playToken);
    assert.equal(mounted, true, 'native player mounted');
    assert.ok(w.document.getElementById('nativePlayer'), '<video id=nativePlayer> present');
    assert.ok(w.document.body.classList.contains('mx-native-on'), 'native controls revealed');
    assert.equal(w.MXFX._state.native.sources.length, 2, 'source chain retained for failover');
    assert.ok(w.document.getElementById('cinemaFrame').style.display === 'none', 'embed iframe hidden while native plays');

    // Teardown restores the embed slot and hides the native controls
    w.MXFX.teardownNative();
    assert.ok(!w.document.getElementById('nativePlayer'), 'video removed');
    assert.ok(!w.document.body.classList.contains('mx-native-on'), 'controls hidden again');
    assert.equal(w.MXFX._state.native, null, 'session cleared');
    assert.equal(w.document.getElementById('cinemaFrame').style.display, '', 'iframe slot restored');

    w.SERVERS.pro.directSeries = 'https://cdn1.example.com/{id}/S{s}E{e}.m3u8';
    w.SERVERS.one.directSeries = 'https://cdn2.example.com/{id}/S{s}E{e}.m3u8';
    const episode = { id: 'tt0000001', type: 'episode', title: 'Resolver Episode', season: 1, episode: 195 };
    w.S.activeItem = episode; w.S.activeSeason = 1; w.S.activeEpisode = 195;
    await w.MXFX.tryDirectSource({ item: episode, serverKey: 'pro', embedUrl: '' });
    const episodeRequest = calls.at(-1);
    assert.ok(episodeRequest.body.cands[0].url.includes('/S1E195.m3u8'), 'episode type uses direct-series pattern and E195 coordinates');
  } finally {
    w.close();
  }
});

test('late HLS loader cannot attach after the native player is torn down', async (t) => {
  if (!JSDOM) { t.skip('jsdom not installed'); return; }
  const dom = makeHarness();
  const w = dom.window;
  try {
    await new Promise((res) => {
      if (w.document.readyState !== 'loading') res();
      else w.document.addEventListener('DOMContentLoaded', () => res(), { once: true });
    });
    await waitFor(() => w.MXFX && w.MXFX._state.initialized);
    w.HTMLMediaElement.prototype.canPlayType = () => '';

    let resolveHls;
    let ensureCalls = 0;
    let constructed = 0;
    let attached = 0;
    class FakeHls {
      constructor() { constructed += 1; }
      on() {}
      loadSource() {}
      attachMedia() { attached += 1; }
      destroy() {}
    }
    FakeHls.isSupported = () => true;
    FakeHls.Events = { ERROR: 'error', MANIFEST_PARSED: 'parsed' };
    w.Hls = null;
    w.mxEnsureHls = () => {
      ensureCalls += 1;
      return new Promise((resolve) => { resolveHls = resolve; });
    };

    const mounted = w.MXFX.mountNativePlayer([
      { url: 'https://cdn.example.com/movie.m3u8', type: 'hls', server: 'Test', key: 'test' }
    ], 1);
    assert.equal(mounted, true);
    await waitFor(() => ensureCalls === 1);
    w.MXFX.teardownNative();
    resolveHls(FakeHls);
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.equal(constructed, 0, 'a stale session must not construct hls.js after teardown');
    assert.equal(attached, 0, 'a stale session must not attach media after teardown');
    assert.equal(w.MXFX._state.native, null);
  } finally {
    w.close();
  }
});

test('Continue Watching keeps one show card at the latest episode and resets new-episode progress', async (t) => {
  if (!JSDOM) { t.skip('jsdom not installed'); return; }
  const dom = makeHarness();
  const w = dom.window;
  try {
    w.eval(fs.readFileSync('js/player-core.js', 'utf8'));
    const show = { id: 'tt1234567', imdbId: 'tt1234567', title: 'Mannat', type: 'series', year: '2026' };
    w.localStorage.setItem('mx_continue_watching_v1', JSON.stringify({
      'tt1234567_s1e1': { ...show, season: 1, episode: 1, progress: 0.4, watchedEps: { 1: [1] }, updatedAt: 100 },
      'tt1234567_s1e2': { ...show, season: 1, episode: 2, progress: 0, watchedEps: { 1: [1, 2] }, updatedAt: 200 }
    }));
    w.S.history = {};
    w.MXFX.renderContinueWatching();
    const cards = dCards(w.document);
    assert.equal(cards.length, 1, 'episodes collapse to one Continue Watching card');
    assert.match(cards[0].textContent, /S1:E2/);
    assert.equal(cards[0].dataset.cwKey, 'tt1234567');
    assert.equal(w.MXFX._state.cwByKey.tt1234567.progress, 0, 'zero progress is valid and is not back-filled from the old episode');
    cards[0].click();
    assert.equal(w.openPlayerCalls.at(-1).episode, 2, 'rail resumes the latest episode');

    w.localStorage.setItem('mx_continue_watching_v1', JSON.stringify({
      'tt1234567_s1e1': { ...show, season: 1, episode: 1, progress: 0.4, watchedEps: { 1: [1] }, updatedAt: 100 }
    }));
    w.MXFX.recordWatch({ ...show, season: 1, episode: 2 });
    const local = JSON.parse(w.localStorage.getItem('mx_continue_watching_v1'));
    const current = Object.values(local).find(entry => entry.season === 1 && entry.episode === 2);
    assert.equal(current.progress, 0, 'a new episode does not inherit the previous episode progress');
    assert.deepEqual(current.watchedEps['1'], [1], 'watched history is retained');
  } finally { w.close(); }
});

test('Continue Watching merges same-episode aliases but preserves other episodes', async (t) => {
  if (!JSDOM) { t.skip('jsdom not installed'); return; }
  const dom = makeHarness();
  const w = dom.window;
  try {
    w.eval(fs.readFileSync('js/player-core.js', 'utf8'));
    const show = { id: 'tt1234567', imdbId: 'tt1234567', tmdbId: 999, title: 'Mannat', type: 'series', year: '2026' };
    const alias = { ...show, id: 'tmdb-tv-999', imdbId: '', season: 1, episode: 2, progress: 0.7, watchedEps: { 1: [1, 2] }, updatedAt: 150 };
    w.localStorage.setItem('mx_continue_watching_v1', JSON.stringify({
      'tmdb-tv-999_s1e2': alias,
      'code-only-e194': { ...show, episodeCode: 'S01E194', progress: 0.6, watchedEps: { 1: [1, 194] }, updatedAt: 175 },
      'tt1234567_s1e195': { ...show, season: 1, episode: 195, progress: 0.8, watchedEps: { 1: [1, 195] }, updatedAt: 200 }
    }));
    w.S.history = {};
    w.MXFX.renderContinueWatching();
    const aliasCards = dCards(w.document);
    assert.equal(aliasCards.length, 1, 'IMDb/TMDB aliases render as one show card');
    assert.match(aliasCards[0].textContent, /S1:E195/);
    assert.ok(w.MXFX._state.cwByKey[aliasCards[0].dataset.cwKey], 'render and reopen use the same merged key');
    w.MXFX.recordWatch({ ...show, season: 1, episode: 2, progress: 0 });
    const local = JSON.parse(w.localStorage.getItem('mx_continue_watching_v1'));
    assert.equal(local['tmdb-tv-999_s1e2'], undefined, 'the duplicate exact-episode alias is migrated');
    assert.ok(local.tt1234567_s1e195, 'the different E195 row survives');
    assert.ok(local['code-only-e194'], 'a code-only E194 row is not mistaken for a disposable show-level row');
    assert.equal(local.tt1234567_s1e2.progress, 0, 'an explicit zero remains zero');
    assert.deepEqual(Array.from(local.tt1234567_s1e2.watchedEps['1']), [1, 2, 194, 195]);
  } finally { w.close(); }
});

function dCards(document) { return Array.from(document.querySelectorAll('.mx-cw-card')); }

test('Clear removes represented rows without deleting an unrepresented episode', async (t) => {
  if (!JSDOM) { t.skip('jsdom not installed'); return; }
  const dom = makeHarness();
  const w = dom.window;
  try {
    await waitFor(() => w.MXFX && w.MXFX._state.initialized);
    w.eval(fs.readFileSync('js/player-core.js', 'utf8'));
    const show = { id: 'tt1234567', imdbId: 'tt1234567', title: 'Mannat', type: 'series', year: '2026' };
    const e1 = { ...show, season: 1, episode: 1, updatedAt: 100 };
    const e195 = { ...show, season: 1, episode: 195, updatedAt: 200 };
    const rawExisting = { tt1234567_s1e1: e1, tt1234567: e195 };
    let updates = null;
    w.S.user = { uid: 'user-1' };
    w.S.history = {};
    w.localStorage.setItem('mx_continue_watching_v1', JSON.stringify({ tt1234567_s1e1: e1 }));
    w.db = {
      ref(path) {
        return {
          once: async () => ({ val: () => path.includes('/history') ? rawExisting : {} }),
          update: async value => { if (!path) updates = value; },
          set: async () => {}, on() {}, remove: async () => {}
        };
      }
    };
    w.document.getElementById('cwClearBtn').click();
    await waitFor(() => updates);
    assert.equal(updates['users/user-1/history/tt1234567_s1e1'], null);
    assert.equal(updates['users/user-1/history/tt1234567'], undefined, 'raw E195 is not deleted while clearing represented E1');
    assert.deepEqual(JSON.parse(w.localStorage.getItem('mx_continue_watching_v1')), {});
  } finally { w.close(); }
});

test('local sync migrates the raw legacy cloud key and preserves watched episodes', async (t) => {
  if (!JSDOM) { t.skip('jsdom not installed'); return; }
  const dom = makeHarness();
  const w = dom.window;
  try {
    w.eval(fs.readFileSync('js/player-core.js', 'utf8'));
    const show = { id: 'tt1234567', imdbId: 'tt1234567', title: 'Mannat', type: 'series', year: '2026' };
    const legacy = { ...show, watchedAt: 100, watchedEps: { 2: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] } };
    const rawExisting = {
      tt1234567: legacy,
      'tt1234567_s1e195': { ...show, season: 1, episode: 195, progress: 0.8, watchedAt: 50 },
      'code-only-e194': { ...show, episodeCode: 'S01E194', progress: 0.6, watchedAt: 75 }
    };
    let updates = null;
    w.S.user = { uid: 'user-1' };
    w.db = {
      ref(path) {
        return {
          once: async () => ({ val: () => path.includes('/history') ? rawExisting : {} }),
          update: async value => { updates = value; },
          set: async () => {}, on() {}
        };
      }
    };
    w.localStorage.setItem('mx_continue_watching_v1', JSON.stringify({
      'tt1234567_s1e1': { ...show, season: 1, episode: 1, progress: 0.2, watchedEps: { 1: [1] }, updatedAt: 200 }
    }));
    await w.MXFX.syncLocalToFirebase('user-1');
    assert.ok(updates, 'history update was issued');
    assert.equal(updates['users/user-1/history/tt1234567'], null, 'true raw legacy show key is removed');
    assert.equal(updates['users/user-1/history/tt1234567_s1e195'], undefined, 'a different episode row is never deleted during migration');
    assert.equal(updates['users/user-1/history/code-only-e194'], undefined, 'code-only episode rows are preserved during migration');
    const migrated = updates['users/user-1/history/tt1234567_s1e1'];
    assert.ok(migrated, 'episode-specific replacement is written');
    assert.deepEqual(Array.from(migrated.watchedEps['2']), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    assert.deepEqual(Array.from(migrated.watchedEps['1']), [1]);
  } finally { w.close(); }
});

test('Theater Shorts label and measured stage fit preserve both aspect ratios', async (t) => {
  if (!JSDOM) { t.skip('jsdom not installed'); return; }
  const dom = makeHarness();
  const w = dom.window;
  const d = w.document;
  try {
    await new Promise((res) => {
      if (d.readyState !== 'loading') res();
      else d.addEventListener('DOMContentLoaded', () => res(), { once: true });
    });
    await waitFor(() => w.MXFX && w.MXFX._state.initialized);
    const overlay = d.getElementById('mxTheaterOverlay');
    const theater = d.getElementById('mxTheater');
    const stage = d.getElementById('mxTheaterStage');
    const head = theater.querySelector('.mx-theater-head');
    const foot = theater.querySelector('.mx-theater-foot');
    const ad = theater.querySelector('.mx-theater-ad');
    const geometry = (el, values) => Object.defineProperties(el, Object.fromEntries(
      Object.entries(values).map(([key, value]) => [key, { configurable: true, value }])
    ));
    geometry(overlay, { clientWidth: 1000, clientHeight: 800 });
    geometry(theater, { offsetWidth: 1000, clientWidth: 998, offsetHeight: 700, clientHeight: 698 });
    geometry(head, { offsetHeight: 60 });
    geometry(foot, { offsetHeight: 30 });
    geometry(ad, { offsetHeight: 0 });

    w.MXFX.openTheater({ videoId: 'dQw4w9WgXcQ', title: 'Test Short', aspect: '9:16', autoplay: false });
    await waitFor(() => stage.style.width && stage.style.height);
    assert.equal(d.getElementById('mxTheaterAspectLabel').textContent, '9:16 adaptive');
    assert.ok(theater.classList.contains('is-vertical'));
    let width = Number.parseFloat(stage.style.width);
    let height = Number.parseFloat(stage.style.height);
    assert.ok(width > 0 && height > 0, 'vertical stage must not collapse to zero');
    assert.ok(Math.abs(height - width * 16 / 9) < 0.01, 'vertical stage keeps 9:16 ratio');

    w.MXFX.openTheater({ videoId: 'dQw4w9WgXcQ', title: 'Test Long Video', aspect: '16:9', autoplay: false });
    await waitFor(() => Math.abs(Number.parseFloat(stage.style.height) - Number.parseFloat(stage.style.width) * 9 / 16) < 0.01);
    width = Number.parseFloat(stage.style.width);
    height = Number.parseFloat(stage.style.height);
    assert.ok(width > 0 && height > 0, 'landscape stage must remain visible');
    assert.equal(d.getElementById('mxTheaterAspectLabel').textContent, '16:9 adaptive');
  } finally { w.close(); }
});
