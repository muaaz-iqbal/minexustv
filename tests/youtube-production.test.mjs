import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  filterYouTubeCandidates,
  youtubeCacheKey
} from '../lib/player-core.mjs';

let JSDOM = null;
let jsdomImportError = null;
try {
  ({ JSDOM } = await import('jsdom'));
} catch (error) {
  jsdomImportError = error;
}
/* These suites drive real DOM behaviour. When the optional devDependency is
   absent (a bare checkout without `npm ci`), skip instead of failing the whole
   file at module-load time — the assertion-level suites still run. */
const requiresDom = (t) => {
  if (JSDOM) return true;
  t.skip(`jsdom unavailable (${jsdomImportError && jsdomImportError.code}) — run: npm ci`);
  return false;
};

const html = fs.readFileSync('index.html', 'utf8');
const coreSource = fs.readFileSync('js/player-core.js', 'utf8');
function between(source, start, end) {
  const a = source.indexOf(start);
  const b = source.indexOf(end, a);
  assert.ok(a >= 0 && b > a, `missing source range ${start}`);
  return source.slice(a, b);
}

test('YouTube ranking isolates exact episode coordinates and required channels', (t) => { if (!requiresDom(t)) return;
  const requested = {
    type: 'series', season: 2, episode: 3,
    networkId: 815, networkName: 'ARY Digital',
    requireExactEpisode: true, requireChannelMatch: true
  };
  const candidates = [
    { videoId: 'aaaaaaaaaaa', title: 'Mannat S02E03', channel: 'ARY Digital', durationSec: 1800 },
    { videoId: 'bbbbbbbbbbb', title: 'Mannat S01E01', channel: 'ARY Digital', durationSec: 1800 },
    { videoId: 'ccccccccccc', title: 'Mannat S02E03', channel: 'Another Channel', durationSec: 1800 },
    { videoId: 'ddddddddddd', title: 'Mannat S02E03', channel: '', durationSec: 1800 },
    { videoId: 'eeeeeeeeeee', title: 'Mannat S02E03', channel: 'ARY Digital', networkId: 999, durationSec: 1800 }
  ];
  assert.deepEqual(filterYouTubeCandidates(candidates, requested).map((v) => v.videoId), ['aaaaaaaaaaa']);
  const first = { ...candidates[0], type: 'series', season: 1, episode: 1 };
  const second = { ...candidates[0], type: 'series', season: 2, episode: 3 };
  assert.notEqual(youtubeCacheKey(first, 1, 1), youtubeCacheKey(second, 2, 3));
});

function cascadeHarness() {
  const dom = new JSDOM('<!doctype html><body><div id="playerLoader"></div></body>', {
    url: 'https://player.test/', runScripts: 'outside-only', pretendToBeVisual: true
  });
  const { window } = dom;
  window.eval(coreSource);
  const item = { id: 'tt1234567', title: 'Mannat', type: 'series', season: 2, episode: 3 };
  window.SERVERS = {
    pro: { name: 'MIZANFLIX PRO', order: 0 },
    one: { name: 'MIZANFLIX 1', order: 1 },
    other: { name: 'Other Admin Embed', order: 2 },
    mizanflix_yt: { name: 'MIZANFLIX YT', order: 9999, isYouTube: true }
  };
  window.S = { activeItem: item, activeServer: 'pro', _triedServers: new Set(), _autoCascadeActive: false };
  window.played = [];
  window.directFallback = null;
  window.mxServerStateForReason = () => 'timeout';
  window.mxServerHealthState = () => 'idle';
  window.mxServerSetState = () => {};
  window.mxClearServerTimeout = () => {};
  window.mxServerName = (key) => (window.SERVERS[key] && window.SERVERS[key].name) || key;
  window.mxReasonLabel = () => 'Timeout';
  window.mxShowYouTubeDirectFallback = (source, reason) => { window.directFallback = { source, reason }; };
  window.playStream = () => { window.played.push(window.S.activeServer); };
  window.eval(between(html, 'function mxPlaybackServerOrder()', 'async function playYouTubeAutoServer'));
  window.eval(between(html, 'function autoAdvanceServer(item, reason)', 'function mxYtTrailerFallback()'));
  return { dom, window, item };
}

test('automatic playback follows PRO, MIZANFLIX 1, MIZANFLIX YT, then direct YouTube', (t) => { if (!requiresDom(t)) return;
  const { dom, window, item } = cascadeHarness();
  try {
    window.autoAdvanceServer(item, 'timeout');
    assert.deepEqual(window.played, ['one']);
    window.S.activeServer = 'one';
    window.autoAdvanceServer(item, 'timeout');
    assert.deepEqual(window.played, ['one', 'mizanflix_yt']);
    window.S.activeServer = 'mizanflix_yt';
    window.autoAdvanceServer(item, 'embed-blocked');
    assert.equal(window.directFallback.source, item);
    assert.equal(window.directFallback.reason, 'embed-blocked');
    assert.deepEqual(window.played, ['one', 'mizanflix_yt']);
  } finally { dom.window.close(); }
});

test('browser YouTube request sends exact episode and required channel identity', async (t) => { if (!requiresDom(t)) return;
  const dom = new JSDOM('<!doctype html><body></body>', {
    url: 'https://player.test/', runScripts: 'outside-only', pretendToBeVisual: true
  });
  const { window } = dom;
  try {
    window.eval(coreSource);
    window.eval(between(html, 'const MX_YT_VERIFIED_KEY', 'function mxYtContext(item)'));
    window.eval(between(html, 'function mxYtContext(item)', 'function mxYtCandidateOptions(item)'));
    window.eval(between(html, 'function mxYtCandidateOptions(item)', 'function mxYtKeyFor(item)'));
    window.eval(between(html, 'function mxYtKeyFor(item)', 'function mxYtGetOverride(item)'));
    window.eval(between(html, 'function mxYtCandKey(item)', 'function mxPrefetchYtCandidates(item)'));
    window.eval(between(html, 'async function mxFetchYtCandidates(item)', 'function mxToggleYtOverrideRow(show)'));
    window.mxYtCandCacheGet = () => null;
    window.mxYtCandCacheSet = () => {};
    const urls = [];
    window._fetch = async (url) => {
      urls.push(String(url));
      return { videos: [{ videoId: 'aaaaaaaaaaa', title: 'Mannat S02E03', channel: 'ARY Digital', durationSec: 1800 }] };
    };
    const item = { id: 'tt1234567', title: 'Mannat', type: 'series', season: 2, episode: 3, networkId: 815, networkName: 'ARY Digital' };
    const result = await window.mxFetchYtCandidates(item);
    const url = new URL(urls[0], 'https://player.test');
    assert.equal(url.searchParams.get('season'), '2');
    assert.equal(url.searchParams.get('episode'), '3');
    assert.equal(url.searchParams.get('network'), 'ARY Digital', 'channel-locked query still names the official network');
    // Channel identity is a RANKING signal by default; it becomes a hard
    // requirement only when an explicit Admin allowlist exists.
    assert.equal(url.searchParams.get('requireChannel'), '0');
    assert.match(url.searchParams.get('allowedChannels'), /ary digital/i);
    assert.equal(result.length, 1);

    // Explicit allowlist → hard channel requirement.
    window.localStorage.setItem('mx_yt_channel_allow_v1', JSON.stringify(['ARY Digital']));
    urls.length = 0;
    await window.mxFetchYtCandidates(item);
    assert.equal(new URL(urls[0], 'https://player.test').searchParams.get('requireChannel'), '1');
    window.localStorage.removeItem('mx_yt_channel_allow_v1');
  } finally { dom.window.close(); }
});

test('series YouTube overrides never fall back to another episode or a show-level link', (t) => { if (!requiresDom(t)) return;
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://player.test/', runScripts: 'outside-only' });
  const { window } = dom;
  try {
    window.eval(coreSource);
    window.eval(between(html, 'function mxYtContext(item)', 'function mxYtCandidateOptions(item)'));
    window.eval(between(html, 'function mxYtKeyFor(item)', 'function mxYtGetOverride(item)'));
    window.MX_YT_OVERRIDE_KEY = 'mx_yt_override_v1';
    window.eval(between(html, 'function mxYtGetOverride(item)', 'function mxYtSetOverride')
      .replaceAll('MX_YT_OVERRIDE_KEY', 'window.MX_YT_OVERRIDE_KEY'));
    window.mxContentKey = (item) => window.MXPlayerCore.contentKey(item);
    const show = { id: 'tt1234567', title: 'Mannat', type: 'series', networkId: 815, networkName: 'ARY Digital' };
    const first = { ...show, season: 1, episode: 1 };
    const third = { ...show, season: 2, episode: 3 };
    const fourth = { ...show, season: 2, episode: 4 };
    const values = {
      [window.mxYtKeyFor(first)]: 'aaaaaaaaaaa',
      [window.mxYtKeyFor(third)]: 'bbbbbbbbbbb',
      [window.MXPlayerCore.contentKey(show)]: 'ccccccccccc'
    };
    window.localStorage.setItem('mx_yt_override_v1', JSON.stringify(values));
    assert.equal(window.mxYtGetOverride(first), 'aaaaaaaaaaa');
    assert.equal(window.mxYtGetOverride(third), 'bbbbbbbbbbb');
    assert.equal(window.mxYtGetOverride(fourth), '');
  } finally { dom.window.close(); }
});

test('direct fallback URLs retain the exact episode and official channel', (t) => { if (!requiresDom(t)) return;
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://player.test/', runScripts: 'outside-only' });
  const { window } = dom;
  try {
    window.mxYtContext = (item) => item;
    window.eval(between(html, 'function mxYouTubeFallbackUrls(item)', 'function mxShowYouTubeDirectFallback'));
    const urls = window.mxYouTubeFallbackUrls({
      title: 'Mannat', type: 'series', season: 2, episode: 3,
      officialChannel: 'ARY Digital'
    });
    assert.match(decodeURIComponent(urls.searchUrl), /Season 2 Episode 3/);
    assert.match(decodeURIComponent(urls.channelUrl), /ARY Digital/);
  } finally { dom.window.close(); }
});
