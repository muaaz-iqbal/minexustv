import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const upgrade = readFileSync(new URL('../js/cinema-upgrade.js', import.meta.url), 'utf8');
const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');

test('Live TV loads its catalogue from the Nowire bridge API', () => {
  assert.ok(index.includes("const MX_NOWIRE_API = 'https://nowire-live-bridge.vercel.app/api/channels'"), 'bridge API endpoint is the primary source');
  assert.ok(index.includes('function fetchNowireChannels(force)'), 'bridge fetch helper exists');
  assert.ok(index.includes("cache: 'no-store'"), 'catalogue fetch bypasses stale HTTP cache');
  // Bridge-first: loadLiveTV tries the bridge and only falls back on failure.
  const at = index.indexOf('async function loadLiveTV()');
  const body = index.slice(at, at + 2600);
  assert.ok(body.includes('await fetchNowireChannels()'), 'loadLiveTV fetches the bridge catalogue');
  assert.ok(body.includes("S._liveSource = 'legacy'"), 'bridge failure flips to the legacy pipeline');
  assert.ok(body.includes('return _loadLiveTVLegacy();'), 'legacy pipeline remains the fallback');
});

test('bridge channels are normalized (playlist becomes the stream URL)', () => {
  assert.ok(index.includes('function _normalizeNowireChannel(c)'), 'normalizer exists');
  assert.ok(index.includes("source: 'nowire'"), 'normalized channels are tagged as nowire');
  assert.ok(index.includes('nowireId: c.id'), 'bridge id preserved for embed + deep links');
  assert.ok(index.includes('streamUrl: playlist'), 'm3u8 playlist wired as streamUrl for the direct player');
  assert.ok(index.includes('manifest: String(c.manifest'), 'DASH manifest kept on the record');
  assert.ok(index.includes("_loadLiveTVLegacy"), 'legacy loader retained');
  assert.ok(index.includes('function fetchM3UWithFallback'), 'iptv-org M3U fallback retained');
  assert.ok(index.includes('function parseM3U'), 'M3U parser retained');
});

test('embed player uses ?ch={id} and direct HLS stays one tap away', () => {
  assert.ok(index.includes("const MX_NOWIRE_EMBED = 'https://nowire-live-bridge.vercel.app/'"), 'embed base URL');
  assert.ok(index.includes("MX_NOWIRE_EMBED + '?ch='"), 'embed URL is built as ?ch={id}');
  assert.ok(index.includes('id="liveEmbedFrame"'), 'embed iframe is mounted in the live player');
  assert.ok(index.includes('id="liveModeEmbedBtn"'), 'embed mode toggle present');
  assert.ok(index.includes('id="liveModeDirectBtn"'), 'direct mode toggle present');
  assert.ok(index.includes('id="liveUseDirectBtn"'), 'blocked-embed fallback button present');
  assert.ok(index.includes('function setLivePlayerMode(mode, ch)'), 'mode switcher exists');
  assert.ok(index.includes('_playLiveDirectStream'), 'native HLS path extracted and kept');
  assert.ok(index.includes('live-embed-mode'), 'video-only pro controls hide in embed mode');
  assert.ok(index.includes('id="liveOpenExternalBtn"'), 'open-channel-page link present');
});

test('channel detail is rich: badges, actions, related rail', () => {
  assert.ok(index.includes('id="liveChannelDetail"'), 'detail mount exists');
  assert.ok(index.includes('function renderLiveChannelDetail(ch)'), 'detail renderer exists');
  assert.ok(index.includes('mx-live-detail-hero'), 'detail hero styling present');
  assert.ok(index.includes('LIVE NOW'), 'live badge in detail');
  assert.ok(index.includes('id="liveDetailWatchBtn"'), 'watch action in detail');
  assert.ok(index.includes('id="liveDetailShareBtn"'), 'share action in detail');
  assert.ok(index.includes('id="liveRelatedStrip"'), 'related channels rail exists');
  assert.ok(index.includes('function _renderLiveRelated(ch)'), 'related renderer exists');
});

test('categories, search and pagination cover the full 1,100+ catalogue', () => {
  assert.ok(index.includes('id="liveCatTabs"'), 'category tabs mount');
  assert.ok(index.includes('function mxLiveCategoryOf(ch)'), 'category classifier exists');
  for (const id of ['movies', 'kids', 'news', 'music', 'sports']) {
    assert.ok(index.includes(`id: '${id}'`), `category ${id} offered`);
  }
  assert.ok(index.includes('id="liveLoadMoreBtn"'), 'load-more pagination present');
  assert.ok(index.includes('function mxLiveFilteredChannels()'), 'full-catalogue filter exists');
  assert.ok(index.includes('S.currentLiveList = filtered'), 'zap/prev-next span the filtered set');
  assert.ok(index.includes('_renderLiveSkeletons'), 'skeleton loaders while the catalogue downloads');
});

test('deep links and sharing use the bridge channel id (?ch=)', () => {
  assert.ok(index.includes("params.get('ch')"), 'boot reads ?ch= deep links');
  assert.ok(index.includes("`/?ch=${encodeURIComponent(nid)}`"), 'share links carry the bridge id');
  assert.ok(index.includes("liveHistory/${ch.id"), 'watch history still recorded per channel');
  assert.ok(index.includes('nowireId: ch.nowireId != null ? Number(ch.nowireId) : null'), 'history stores the bridge id for replay');
});

test('service worker never caches the bridge catalogue or streams', () => {
  assert.ok(sw.includes("'nowire-live-bridge'"), 'bridge host bypassed by the SW');
  assert.ok(sw.includes("'.mpd'"), 'DASH manifests bypassed by the SW');
});

test('upgrade search pools include the bridge catalogue', () => {
  assert.ok(upgrade.includes('S.nowireChannels'), 'cinema-upgrade live pools read bridge channels');
});

test('live gate still runs before the player view switches', () => {
  const at = index.indexOf('async function openLivePlayer(ch)');
  assert.ok(at > -1, 'openLivePlayer(ch) signature preserved');
  const head = index.slice(at, at + 700);
  assert.ok(head.indexOf("mxRequireAccount('live'") < head.indexOf("switchView('livePlayer')"), 'account gate before view switch');
});

/* ---- EXECUTED verification: run the real engine slice from index.html in a
   vm with a jsdom document and a stubbed fetch, so "har bar sahi data fetch
   hota hai" is proven by execution, not just by string matching. ---- */

const ENGINE_SLICE = (() => {
  const a = index.indexOf('/* ---- LIVE TV ENGINE v2');
  const b = index.indexOf('/* ---- LIVE TV MULTI-SOURCE FALLBACK ----');
  assert.ok(a > -1 && b > a, 'engine slice markers present');
  return index.slice(a, b);
})();

// Shape-identical sample of the live bridge payload ({ok,total,count,channels:[{id,name,slug,logo,manifest,playlist}]})
const SAMPLE_PAYLOAD = {
  ok: true, total: 3, count: 3,
  channels: [
    { id: 1391, name: 'Hungama', slug: 'hungama', logo: 'https://nowiretv.com/x/hungama.webp', manifest: 'https://nowire-live-bridge.vercel.app/api/ch/1391/render.mpd', playlist: 'https://nowire-live-bridge.vercel.app/api/ch/1391/master.m3u8' },
    { id: 154, name: 'Sony SAB', slug: 'sony-sab', logo: 'https://nowiretv.com/x/sony.webp', manifest: 'https://nowire-live-bridge.vercel.app/api/ch/154/render.mpd', playlist: 'https://nowire-live-bridge.vercel.app/api/ch/154/master.m3u8' },
    { id: 156, name: 'Star Gold HD', slug: 'star-gold-hd', logo: 'https://nowiretv.com/x/gold.webp', manifest: 'https://nowire-live-bridge.vercel.app/api/ch/156/render.mpd', playlist: 'https://nowire-live-bridge.vercel.app/api/ch/156/master.m3u8' }
  ]
};

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

function runEngine(fetchImpl) {
  const dom = new JSDOM(`<!DOCTYPE html><body>
    <div id="liveCatTabs"></div><div id="countryTabs"></div>
    <p id="liveSubText"></p><div id="liveResultsCount"></div>
    <input id="liveSearchInput">
    <div id="channelsGrid"></div>
    <div id="liveLoadMoreWrap"><button id="liveLoadMoreBtn"></button></div>
  </body>`, { url: 'http://localhost/' });
  const calls = [];
  const sandbox = {
    console, setTimeout, clearTimeout, AbortController, Date, JSON, Promise, Array, Object, String, Number, Map, Set,
    document: dom.window.document,
    location: { protocol: 'http:' },
    sessionStorage: memoryStorage(), localStorage: memoryStorage(),
    fetch: async (url, opts) => { calls.push(String(url)); return fetchImpl(String(url), opts); },
    S: {
      view: 'live', nowireChannels: [], _nowirePromise: null, _liveSource: 'bridge',
      liveCategory: 'all', liveQuery: '', liveShown: 72,
      customChannels: [], activeCountry: 'PK', currentLiveList: []
    },
    registerItem: (item) => 'live:' + (item.nowireId != null ? item.nowireId : item.name),
    esc: (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    // legacy pipeline stubs (only reached when every bridge attempt fails)
    fetchM3UWithFallback: async () => '',
    parseM3U: () => []
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(ENGINE_SLICE, sandbox, { filename: 'live-engine.js' });
  return { sandbox, calls, document: dom.window.document };
}

const okResponse = (payload) => ({ ok: true, status: 200, json: async () => payload });

test('tasdeeq: fresh visit fetches the bridge API and renders normalized channels', async () => {
  const { sandbox, calls, document } = runEngine(async () => okResponse(SAMPLE_PAYLOAD));
  await vm.runInContext('loadLiveTV()', sandbox);

  assert.equal(calls.length, 1, 'exactly one network fetch on a fresh visit');
  assert.equal(calls[0], 'https://nowire-live-bridge.vercel.app/api/channels', 'fetches the Nowire API URL');
  assert.equal(sandbox.S.nowireChannels.length, 3, 'all channels parsed from the payload');
  const hungama = sandbox.S.nowireChannels[0];
  assert.equal(hungama.source, 'nowire');
  assert.equal(hungama.nowireId, 1391);
  assert.equal(hungama.streamUrl, 'https://nowire-live-bridge.vercel.app/api/ch/1391/master.m3u8', 'playlist becomes streamUrl');
  assert.equal(hungama.category, 'kids', 'Hungama categorized as Kids');
  assert.equal(sandbox.S.nowireChannels[1].category, 'entertainment', 'Sony SAB categorized as Entertainment');
  assert.equal(sandbox.S.nowireChannels[2].category, 'movies', 'Star Gold HD categorized as Movies');

  const grid = document.getElementById('channelsGrid').innerHTML;
  assert.ok(grid.includes('Hungama') && grid.includes('Sony SAB') && grid.includes('Star Gold HD'), 'channel cards rendered in the grid');
  assert.ok(grid.includes('data-key="live:1391"'), 'cards carry registry keys for the click handler');
  assert.ok(document.getElementById('liveCatTabs').innerHTML.includes('data-livecat="movies"'), 'category tabs rendered from real counts');
  assert.ok(document.getElementById('liveSubText').textContent.includes('3 live channels'), 'header count updated from the payload');
  assert.ok(document.getElementById('liveResultsCount').textContent.includes('of 3 channels'), 'results count shown');
});

test('tasdeeq: same session reuses cache (no wasteful refetch), force refetches fresh', async () => {
  const { sandbox, calls } = runEngine(async () => okResponse(SAMPLE_PAYLOAD));
  await vm.runInContext('loadLiveTV()', sandbox);
  await vm.runInContext('loadLiveTV()', sandbox);
  assert.equal(calls.length, 1, 'second Live TV open in the same session does not refetch');
  await vm.runInContext('fetchNowireChannels(true)', sandbox);
  assert.equal(calls.length, 2, 'force=true always fetches fresh data');
  assert.equal(calls[1], 'https://nowire-live-bridge.vercel.app/api/channels');
});

test('tasdeeq: direct fetch blocked (CORS/network) automatically falls back to same-origin proxy', async () => {
  const { sandbox, calls, document } = runEngine(async (url) => {
    if (url.includes('nowire-live-bridge.vercel.app')) throw new TypeError('Failed to fetch');
    return okResponse(SAMPLE_PAYLOAD);
  });
  await vm.runInContext('loadLiveTV()', sandbox);
  assert.deepEqual(calls, [
    'https://nowire-live-bridge.vercel.app/api/channels',
    '/api/live-channels'
  ], 'direct first, then same-origin proxy');
  assert.equal(sandbox.S.nowireChannels.length, 3, 'channels still arrive via proxy');
  assert.ok(document.getElementById('channelsGrid').innerHTML.includes('Hungama'), 'grid renders from proxy data');
  assert.equal(sandbox.S._liveSource, 'bridge', 'still bridge mode (not legacy)');
});

test('tasdeeq: bridge fully down falls back to legacy pipeline instead of a dead page', async () => {
  const { sandbox, calls, document } = runEngine(async () => { throw new TypeError('Failed to fetch'); });
  await vm.runInContext('loadLiveTV()', sandbox);
  assert.equal(calls.length, 2, 'both bridge attempts made before giving up');
  assert.equal(sandbox.S._liveSource, 'legacy', 'legacy source engaged');
  assert.equal(document.getElementById('countryTabs').style.display, '', 'country tabs shown again in legacy mode');
  assert.equal(document.getElementById('liveCatTabs').style.display, 'none', 'category tabs hidden in legacy mode');
});

test('tasdeeq: malformed/empty bridge payload is rejected, not rendered blank', async () => {
  const { sandbox } = runEngine(async () => okResponse({ ok: false, channels: [] }));
  await assert.rejects(vm.runInContext('fetchNowireChannels()', sandbox), /Empty channel list|unreachable/, 'empty catalogue throws so legacy can take over');
  assert.equal(sandbox.S.nowireChannels.length, 0, 'nothing cached from a bad payload');
});

test('vercel.json proxies /api/live-channels to the bridge (no new serverless function)', () => {
  const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  const route = vercel.rewrites.find((r) => r.source === '/api/live-channels');
  assert.ok(route, 'rewrite exists');
  assert.equal(route.destination, 'https://nowire-live-bridge.vercel.app/api/channels');
  assert.ok(index.includes("const MX_LIVE_PROXY = '/api/live-channels'"), 'client falls back to the proxy');
});
