import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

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
