import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync('index.html', 'utf8');
const coreSource = fs.readFileSync('js/player-core.js', 'utf8');

function between(source, start, end) {
  const a = source.indexOf(start);
  const b = source.indexOf(end, a);
  assert.ok(a >= 0 && b > a, `missing source range ${start}`);
  return source.slice(a, b);
}

async function harness(t) {
  let JSDOM;
  try { ({ JSDOM } = await import('jsdom')); } catch { t.skip('jsdom not installed'); return null; }
  const dom = new JSDOM('<!doctype html><body><div id="nextEpBigBtn"></div><div id="prevEpBtn"></div><div id="nextEpBtn"></div></body>', {
    url: 'https://player.test/', runScripts: 'outside-only', pretendToBeVisual: true
  });
  const { window } = dom;
  window.eval(coreSource);
  window.S = {
    activeSeason: 1, activeEpisode: 2,
    activeItem: { id: 'tt1234567', title: 'Mannat', type: 'series', season: 1, episode: 2 },
    seriesMeta: { seasons: [
      { season: 1, name: 'Season 1', episodes: [{ episode: 1 }, { episode: 2 }] },
      { season: 2, name: 'Season 2', episodes: [] },
      { season: 3, name: 'Season 3', episodes: [{ episode: 1, name: 'Confirmed' }] }
    ] }
  };
  window.playStream = () => {};
  window.saveWatchProgress = (item) => { window.savedCoordinate = { season: item.season, episode: item.episode }; };
  window.mxMarkEpisodeWatchedLocal = () => {};
  window.mxPrefetchYtCandidates = () => {};
  window.buildEpisodes = () => {};
  window.updateShareableUrl = () => {};
  window.toast = () => {};
  window.eval(between(html, 'function mxEpisodeCatalog()', 'function mxUpdateNextEpBigBtn()'));
  window.eval(between(html, 'function selectEpisodeCoordinate(', 'function selectEp('));
  return dom;
}

test('browser episode helpers flatten provider seasons and cross empty seasons', async (t) => {
  const dom = await harness(t); if (!dom) return;
  const { window } = dom;
  try {
    assert.deepEqual(JSON.parse(JSON.stringify(window.mxFlatEpisodes().map(ep => [ep.season, ep.episode]))), [[1, 1], [1, 2], [3, 1]]);
    assert.deepEqual(JSON.parse(JSON.stringify(window.mxStepEpisode(1))), { season: 3, episode: 1 });
    assert.deepEqual(JSON.parse(JSON.stringify(window.mxStepEpisode(-1))), { season: 1, episode: 1 });
    window.S.activeSeason = 3; window.S.activeEpisode = 1;
    assert.equal(window.mxStepEpisode(1), null);
  } finally { window.close(); }
});

test('active coordinates and local episode history do not leak between shows or episodes', async (t) => {
  let JSDOM;
  try { ({ JSDOM } = await import('jsdom')); } catch { t.skip('jsdom not installed'); return; }
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://player.test/', runScripts: 'outside-only' });
  const { window } = dom;
  try {
    window.eval(coreSource);
    const show = { id: 'tt1234567', imdbId: 'tt1234567', title: 'Mannat', type: 'series', year: '2026' };
    window.S = {
      activeSeason: 1, activeEpisode: 195,
      activeItem: { ...show, season: 1, episode: 195, progress: 0.8 }
    };
    window.eval(between(html, 'function mxCurrentPlayerItem(item)', 'function mxFindHistoryEntry(item)'));
    window.eval(between(html, 'function mxYtContext(item)', 'function mxYtCandidateOptions(item)'));
    window.eval(between(html, 'function mxMarkEpisodeWatchedLocal(item)', 'function mxEpisodeCatalog()'));
    const other = window.mxCurrentPlayerItem({ id: 'tt9999999', title: 'Other Show', type: 'series' });
    assert.equal(other.season, 1);
    assert.equal(other.episode, 1, 'an explicit different show does not inherit active E195');
    const activeClone = window.mxCurrentPlayerItem({ ...show });
    assert.equal(activeClone.episode, 1, 'a distinct same-ID card cannot inherit the active E195');
    const activeSource = window.S.activeItem;
    window.S.activeItem = { ...show };
    assert.equal(window.mxCurrentPlayerItem().episode, 195, 'the actual active source can inherit its current coordinates');
    window.S.activeItem = activeSource;
    const codeOnly = window.mxCurrentPlayerItem({ id: 'tmdb-tv-123-S01E195', tmdbId: 123, title: 'Mannat', type: 'episode' });
    assert.equal(codeOnly.season, 1);
    assert.equal(codeOnly.episode, 195, 'an episodeCode-only item keeps its exact coordinates');
    const episodeCtx = window.mxYtContext({ id: 'tt9999999', title: 'Other Episode', type: 'episode', season: 2, episode: 7 });
    assert.equal(episodeCtx.type, 'series');
    assert.equal(episodeCtx.season, 2);
    assert.equal(episodeCtx.episode, 7, 'YouTube context preserves explicit non-active episode coordinates');
    const otherCtx = window.mxYtContext({ id: 'tt9999999', title: 'Other Show', type: 'series' });
    assert.equal(otherCtx.episode, 1, 'a different show does not inherit active E195 in YouTube cache context');
    const sameIdCtx = window.mxYtContext({ ...show });
    assert.equal(sameIdCtx.episode, 1, 'a same-ID non-active card cannot reuse the active YouTube episode cache');

    window.localStorage.setItem('mx_continue_watching_v1', JSON.stringify({
      tt1234567: { ...show, season: 1, episode: 1, progress: 0.4, watchedEps: { 1: [1] }, updatedAt: 100 },
      'tt1234567_s1e195': { ...show, season: 1, episode: 195, progress: 0.8, watchedEps: { 1: [1, 195] }, updatedAt: 200 }
    }));
    const next = { ...show, season: 1, episode: 2, progress: 0 };
    window.S.activeSeason = 1; window.S.activeEpisode = 2; window.S.activeItem = next;
    window.mxMarkEpisodeWatchedLocal(next);
    const map = JSON.parse(window.localStorage.getItem('mx_continue_watching_v1'));
    assert.ok(map.tt1234567, 'the raw E1 row is preserved while migrating E2');
    assert.ok(map.tt1234567_s1e195, 'the E195 row is preserved while migrating E2');
    assert.equal(map.tt1234567_s1e2.progress, 0, 'E2 does not inherit E195 progress');
  } finally { window.close(); }
});

test('calendar episode mapping preserves canonical ID and exact coordinates', () => {
  const marker = '  _mapCalendarServerItem(it) {';
  const start = html.indexOf(marker);
  assert.ok(start >= 0, 'calendar mapper exists');
  const bodyStart = start + marker.length;
  const nextMethod = html.indexOf('\n  async getReleases(', bodyStart);
  const methodEnd = html.lastIndexOf('  },', nextMethod);
  assert.ok(nextMethod > bodyStart && methodEnd > bodyStart, 'calendar mapper body can be isolated');
  const body = html.slice(bodyStart, methodEnd);
  // Build a normal function with the two display helpers supplied at call time.
  const mapper = new Function('mxNormalizeTitle', 'mxCleanRatingVal', `return function map(it) {${body}\n}`)(
    (value) => value, (value) => value
  );
  const mapped = mapper({
    id: 'tmdb-tv-123-S01E195', tmdbId: 123, type: 'episode', episodeCode: 'S01E195',
    title: 'Mannat', releaseDate: '2026-12-20', status: 'released'
  });
  assert.equal(mapped.id, 'tmdb-tv-123');
  assert.equal(mapped.type, 'episode');
  assert.equal(mapped.season, 1);
  assert.equal(mapped.episode, 195);
  assert.equal(mapped.episodeCode, 'S01E195');
});

test('openPlayer restores only exact resume progress and resets new episodes', async () => {
  const { default: core } = await import('../lib/player-core.mjs');
  const start = html.indexOf('async function openPlayer(item, forceRestart) {');
  const end = html.indexOf('  if (window.MXFX && MXFX.onMainPlayerOpen)', start);
  assert.ok(start >= 0 && end > start, 'openPlayer inline source is available');
  const source = html.slice(start, end) + `  return { item, season: S.activeSeason, episode: S.activeEpisode, resumed: S.resumedFromHistory };\n}`;
  const factory = new Function('window', 'S', 'mxRequireAccount', 'mxFindSavedProgress', `
    let _lastOpenedPlayerKey = '';
    let _lastOpenedPlayerAt = 0;
    ${source}
    return openPlayer;
  `);
  const show = { id: 'tt1234567', imdbId: 'tt1234567', title: 'Mannat', type: 'series' };
  const history = {
    e195: { ...show, season: 1, episode: 195, progress: 0.8, position: 42, watchedAt: 200 },
    e196: { ...show, season: 1, episode: 196, progress: 0.3, position: 12, watchedAt: 100 }
  };
  const makeOpen = () => {
    const S = { streamFixes: {}, activeItem: null, defaultServer: '', view: 'home' };
    const openPlayer = factory(
      { MXPlayerCore: core }, S, () => false,
      (item) => core.findHistoryEntry(history, item)
    );
    return { openPlayer, S };
  };

  const resumed = makeOpen();
  const resumedResult = await resumed.openPlayer({ ...show, season: 1, episode: 195, progress: 0.1, position: 99 });
  assert.equal(resumedResult.episode, 195);
  assert.equal(resumedResult.item.progress, 0.8);
  assert.equal(resumedResult.item.position, 42);
  assert.equal(resumedResult.resumed, true);

  const fresh = makeOpen();
  const freshResult = await fresh.openPlayer({ ...show, season: 1, episode: 197, progress: 0.9, position: 99 });
  assert.equal(freshResult.episode, 197);
  assert.equal(freshResult.item.progress, 0, 'a new episode cannot inherit stale card progress');
  assert.equal(freshResult.item.position, 0);
  assert.equal(freshResult.resumed, false);

  const legacy = makeOpen();
  const legacyResult = await legacy.openPlayer({ ...show, progress: 0.7 });
  assert.equal(legacyResult.episode, 195, 'show-level opening can resume the latest saved episode');
  assert.equal(legacyResult.item.progress, 0.8);

  const restart = makeOpen();
  const restartResult = await restart.openPlayer({ ...show, season: 1, episode: 195, progress: 0.9, position: 99 }, true);
  assert.equal(restartResult.episode, 195);
  assert.equal(restartResult.item.progress, 0);
  assert.equal(restartResult.item.position, 0);
  assert.equal(restartResult.resumed, false, 'forceRestart bypasses saved history');
});

test('deep links preserve suffixed and query-string episode coordinates', async (t) => {
  let JSDOM;
  try { ({ JSDOM } = await import('jsdom')); } catch { t.skip('jsdom not installed'); return; }
  const routeMarker = '  // ---- DEEP LINK: supports BOTH';
  const markerAt = html.indexOf(routeMarker);
  const start = html.indexOf('  const params = new URLSearchParams(window.location.search);', markerAt);
  const end = html.indexOf("  } else if (params.get('q')) {", start);
  assert.ok(markerAt >= 0 && start > markerAt && end > start, 'deep-link router source is available');
  const source = html.slice(start, end) + '\n  }\n';
  const route = async (url) => {
    const dom = new JSDOM('<!doctype html><body></body>', { url, runScripts: 'outside-only' });
    const { window } = dom;
    try {
      window.API = {
        getMeta: async (id) => ({ id, tmdbId: 123, type: 'series', title: 'Mannat' }),
        detect: async (id) => ({ id, type: 'movie', title: 'Movie' })
      };
      window.openPlayer = (item) => { window.routedItem = item; };
      window.toast = () => {};
      window.isRealImdbId = () => false;
      window.IMGB = '';
      window.openSearchPage = () => {};
      window.eval(source);
      await new Promise(resolve => setTimeout(resolve, 0));
      return window.routedItem ? { ...window.routedItem } : null;
    } finally { window.close(); }
  };
  const suffixed = await route('https://player.test/watch/tmdb-tv-123-S01E195?type=series');
  assert.equal(suffixed.type, 'episode');
  assert.equal(suffixed.season, 1);
  assert.equal(suffixed.episode, 195);
  const query = await route('https://player.test/?watch=tt1234567&type=series&season=2&episode=7');
  assert.equal(query.type, 'episode');
  assert.equal(query.season, 2);
  assert.equal(query.episode, 7);
  const movie = await route('https://player.test/?watch=tt7654321&type=movie');
  assert.equal(movie.type, 'movie');
  assert.equal(movie.season, undefined);
});

test('share and invite links retain exact episode coordinates', async (t) => {
  let JSDOM;
  try { ({ JSDOM } = await import('jsdom')); } catch { t.skip('jsdom not installed'); return; }
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://player.test/', runScripts: 'outside-only' });
  const { window } = dom;
  try {
    window.eval(between(html, 'function mxLiveAccountUser()', 'function logAnalyticsEvent'));
    window.auth = { currentUser: { uid: '12345678901234', isAnonymous: false } };
    window.eval(coreSource);
    window.eval(between(html, 'function mxIsSeriesItem(item)', 'function updateShareableUrl(item)'));
    window.eval(between(html, 'function buildShareUrl(item)', 'async function copyShareLink(item)'));
    window.eval(between(html, 'function buildMoviePosterInviteLink(code)', 'async function ensureInviteCodeRegistered(user)'));
    const episode = { id: 'tmdb-tv-123-S01E195', tmdbId: 123, type: 'episode', title: 'Mannat' };
    window.S = { activeItem: episode, history: {}, user: { uid: '12345678901234' } };
    const shared = new URL(window.buildShareUrl(episode));
    assert.equal(shared.searchParams.get('type'), 'series');
    assert.equal(shared.searchParams.get('season'), '1');
    assert.equal(shared.searchParams.get('episode'), '195');
    const invited = new URL(window.buildMoviePosterInviteLink('abcdefgh').url);
    assert.equal(invited.searchParams.get('type'), 'series', 'episodes are not mislabeled as movies');
    assert.equal(invited.searchParams.get('episode'), '195');
    assert.equal(invited.searchParams.get('ref'), 'abcdefgh');
    const movie = new URL(window.buildShareUrl({ id: 'tt7654321', type: 'movie', title: 'Movie' }));
    assert.equal(movie.searchParams.get('type'), 'movie');
    assert.equal(movie.searchParams.has('season'), false, 'movie links stay unchanged');
    assert.equal(movie.searchParams.has('episode'), false);
  } finally { window.close(); }
});

test('calendar keeps episodes distinct and opens exact E195 through detail metadata', async (t) => {
  let JSDOM;
  try { ({ JSDOM } = await import('jsdom')); } catch { t.skip('jsdom not installed'); return; }
  const dom = new JSDOM('<!doctype html><body><div id="calendarContent"></div></body>', {
    url: 'https://player.test/calendar', runScripts: 'outside-only', pretendToBeVisual: true
  });
  const { window } = dom;
  const episode = (code, title = 'Mannat') => ({
    id: `tmdb-tv-123-${code}`, tmdbId: 123, type: 'episode', episodeCode: code,
    season: Number(code.slice(1, 3)), episode: Number(code.split('E')[1]),
    title, releaseDate: '2026-12-20', status: 'released', statusLabel: 'Released',
    poster: '', overview: ''
  });
  const waitFor = async (predicate) => {
    for (let i = 0; i < 60; i++) {
      if (predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error('calendar UI did not reach the expected state');
  };
  try {
    window.MX_API = (path) => path;
    window.toast = () => {};
    window.openPlayer = (item) => { window.openedPlayerItem = item; };
    window.fetch = async (url) => {
      if (String(url).includes('action=detail')) {
        return { ok: true, json: async () => ({ ok: true, item: {
          id: 'tmdb-tv-123', tmdbId: 123, type: 'series', title: 'Mannat',
          status: 'released', statusLabel: 'Released', releaseDate: '2026-12-20'
        } }) };
      }
      return { ok: true, json: async () => ({ ok: true, providerConfigured: true, today: '2026-12-20', items: [
        episode('S01E195'), episode('S01E194'), episode('S01E195', 'MANNAT')
      ] }) };
    };
    window.eval(fs.readFileSync('js/calendar-ui.js', 'utf8'));
    window.MX_CALENDAR.init({ view: 'agenda' });
    await waitFor(() => window.document.querySelectorAll('.mc-cal-item').length === 2);
    const cards = Array.from(window.document.querySelectorAll('.mc-cal-item'));
    assert.equal(cards.length, 2, 'same-title episodes with different codes are not deduped');
    const target = cards.find(card => card.dataset.calId.includes('S01E195'));
    assert.ok(target, 'E195 remains navigable');
    target.click();
    await waitFor(() => window.document.getElementById('mcRelOpenPlayer'));
    window.document.getElementById('mcRelOpenPlayer').click();
    assert.equal(window.openedPlayerItem.type, 'episode');
    assert.equal(window.openedPlayerItem.season, 1);
    assert.equal(window.openedPlayerItem.episode, 195, 'series detail metadata cannot replace E195 coordinates');
    assert.equal(window.openedPlayerItem.episodeCode, 'S01E195');
  } finally { window.close(); }
});

test('episode selection writes the newly selected coordinates, not stale catalog coordinates', async (t) => {
  const dom = await harness(t); if (!dom) return;
  const { window } = dom;
  try {
    window.S.activeItem.progress = 0.8;
    window.S.activeItem.position = 120;
    assert.equal(window.selectEpisodeCoordinate(3, 1), true);
    assert.equal(window.S.activeItem.progress, 0, 'switching episodes resets stale progress');
    assert.equal(window.S.activeItem.position, 0, 'switching episodes resets stale position');
    assert.equal(window.S.activeSeason, 3);
    assert.equal(window.S.activeEpisode, 1);
    assert.equal(window.S.activeItem.season, 3);
    assert.equal(window.S.activeItem.episode, 1);
    assert.deepEqual(window.savedCoordinate, { season: 3, episode: 1 });
    assert.equal(window.selectEpisodeCoordinate(2, 1), false, 'empty seasons are not playable');
  } finally { window.close(); }
});
