import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import sitemap from '../api/sitemap.js';
import download, { isMediaContentType } from '../api/download.js';

/* Sitemap family + safe-download endpoint + Stage 2/3 wiring.
   Network calls inside api/sitemap.js fail fast offline and degrade to empty
   dynamic lists — the assertions below only require valid structure and the
   canonical domain, so this suite runs without internet access. */

function fakeRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(o) { this.body = o; return this; },
    send(x) { this.body = x; return this; },
    end() { return this; }
  };
}

function fakeReq(query = {}, method = 'GET') {
  return { method, query, headers: { host: 'minexustvs.web.app' } };
}

const CANONICAL = 'https://minexustvs.web.app';

test('sitemap ?type=index emits a sitemapindex with all four children on the canonical domain', async () => {
  const res = fakeRes();
  await sitemap(fakeReq({ type: 'index', domain: CANONICAL }), res);
  assert.equal(res.statusCode, 200);
  assert.match(res.headers['Content-Type'], /application\/xml;\s*charset=utf-8/i);
  assert.match(String(res.body), /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.ok(String(res.body).includes('<sitemapindex'), 'root must be sitemapindex');
  for (const file of ['sitemap.xml', 'sitemap-movies.xml', 'sitemap-actors.xml', 'sitemap-blog.xml']) {
    assert.ok(String(res.body).includes(`${CANONICAL}/${file}`), `index must list ${file}`);
  }
  assert.ok(!String(res.body).includes('mizanflix.vercel.app'), 'mirror host must never appear');
});

test('sitemap ?type=blog returns a urlset containing every static blog slug', async () => {
  const res = fakeRes();
  await sitemap(fakeReq({ type: 'blog', domain: CANONICAL }), res);
  assert.equal(res.statusCode, 200);
  assert.match(res.headers['Content-Type'], /application\/xml/i);
  const body = String(res.body);
  assert.ok(body.includes('<urlset'), 'blog child must be a urlset');
  const expected = [
    '/blog',
    '/blog/best-pakistani-movies-2026',
    '/blog/best-web-series-2026',
    '/blog/how-to-watch-live-tv-free',
    '/blog/daily-quran-ayat',
    '/blog/muaaz-iqbal',
    '/blog/dune-part-two-review',
    '/blog/fawad-khan-actor-spotlight',
    '/blog/upcoming-movies-2026-guide'
  ];
  for (const p of expected) {
    assert.ok(body.includes(`${CANONICAL}${p}`), `missing ${p}`);
  }
});

test('sitemap ?type=movies returns a valid (possibly empty) urlset, never HTML', async () => {
  const res = fakeRes();
  await sitemap(fakeReq({ type: 'movies', domain: CANONICAL }), res);
  assert.equal(res.statusCode, 200);
  assert.match(res.headers['Content-Type'], /application\/xml/i);
  const body = String(res.body);
  assert.ok(body.startsWith('<?xml'));
  assert.ok(body.includes('<urlset'));
  assert.ok(body.trimEnd().endsWith('</urlset>'));
  assert.ok(!body.includes('<!doctype'), 'HTML must never leak into a sitemap');
});

test('sitemap default (full) urlset includes actors + blog static routes on the canonical domain', async () => {
  const res = fakeRes();
  await sitemap(fakeReq({ domain: CANONICAL }), res);
  assert.equal(res.statusCode, 200);
  const body = String(res.body);
  assert.ok(body.includes('<urlset'));
  assert.ok(body.includes(`${CANONICAL}/actors`), 'Actors Hub must be indexed');
  // /actor/{tmdbId} children appear when a TMDB key is configured (offline: [])
  assert.ok(body.includes(`${CANONICAL}/calendar`));
  assert.ok(body.includes(`${CANONICAL}/blog/dune-part-two-review`));
  assert.ok(!body.includes('mizanflix.vercel.app'));
  // XML escaping sanity: no raw ampersands outside entities
  const ampersands = body.match(/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;)/g);
  assert.equal(ampersands, null, 'unescaped "&" found in sitemap XML');
});

test('sitemap ?format=json summary reports the canonical primary domain', async () => {
  const res = fakeRes();
  await sitemap(fakeReq({ format: 'json', domain: CANONICAL }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.primaryDomain, CANONICAL);
  assert.ok(res.body.staticRoutes >= 20);
});

test('download proxy accepts only single-file media response types', () => {
  for (const type of ['video/mp4', 'video/webm; codecs="vp9"', 'application/octet-stream']) {
    assert.equal(isMediaContentType(type), true, type);
  }
  for (const type of ['', 'text/html', 'application/json', 'application/vnd.apple.mpegurl', 'application/dash+xml', 'image/png', 'audio/mpeg']) {
    assert.equal(isMediaContentType(type), false, type);
  }
});

test('download requires a url and rejects malformed input', async () => {
  let res = fakeRes();
  await download(fakeReq({}), res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, 'url_required');

  res = fakeRes();
  await download(fakeReq({ url: '::::not-a-url' }), res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, 'bad_url');
});

test('download rejects third-party download pages before any upstream request', async () => {
  for (const [index, url] of [
    'https://saavncdn.com/download/movie/123?quality=1080p',
    'https://saavncdn.com/download/movie.mp4',
    'https://saavncdn.com/watch/movie.webm'
  ].entries()) {
    const res = fakeRes();
    const req = fakeReq({ url });
    req.socket = { remoteAddress: `198.51.100.${index + 1}` };
    await download(req, res);
    assert.equal(res.statusCode, 415);
    assert.equal(res.body.error, 'not_media');
  }
});

test('download refuses non-http schemes and embedded credentials', async () => {
  let res = fakeRes();
  await download(fakeReq({ url: 'file:///etc/passwd' }), res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, 'bad_scheme');

  res = fakeRes();
  await download(fakeReq({ url: 'https://user:pass@cdn.example.com/x.mp4' }), res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, 'bad_url');
});

test('download blocks private/reserved hosts (SSRF guard) before any socket', async () => {
  const cases = [
    'https://127.0.0.1/secret.mp4',
    'https://10.0.0.5/secret.mp4',
    'https://169.254.169.254/latest/meta-data'
  ];
  for (const url of cases) {
    const res = fakeRes();
    await download(fakeReq({ url }), res);
    assert.equal(res.statusCode, 403, url);
    assert.ok(['blocked_host', 'host_not_allowed'].includes(res.body.error), `${url} → ${res.body.error}`);
  }
});

test('download refuses hosts outside the media allowlist / admin server origins', async () => {
  const res = fakeRes();
  await download(fakeReq({ url: 'https://evil-not-allowed.example/x.mp4' }), res);
  assert.equal(res.statusCode, 403);
  assert.ok(['blocked_host', 'host_not_allowed'].includes(res.body.error));
});

test('download handles OPTIONS + wrong method safely', async () => {
  let res = fakeRes();
  await download(fakeReq({}, 'OPTIONS'), res);
  assert.equal(res.statusCode, 204);
  res = fakeRes();
  await download(fakeReq({ url: 'https://x.example/y.mp4' }, 'POST'), res);
  assert.equal(res.statusCode, 405);
});

test('Actors Hub + full-screen search wiring is present in the SPA', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  assert.ok(html.includes('id="viewActors"'), 'Actors Hub view');
  assert.ok(html.includes('id="viewActor"'), 'Actor Detail view');
  assert.ok(html.includes('data-view="actors"'), 'nav/quick-pill entry points');
  assert.ok(html.includes("'/actors': 'actors'"), 'pathViewMap deep link');
  assert.ok(html.includes('openActor('), 'openActor dispatcher + /actor/:id boot');
  assert.ok(html.includes('mxSearchActors'), 'search Actors group');
  assert.ok(html.includes('data-sx-actor'), 'actor result cards');
  assert.ok(html.includes('id="actorsFilterRow"'), 'ranking filter pills');
  assert.ok(html.includes('id="actorsNewsGrid"'), 'actors news feed');
});

test('Player Download wiring + honest fallback are present', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  assert.ok(html.includes('id="playerDlBtn"'), 'pro-bar Download button');
  // Exactly ONE Download control: the pro-bar button. The duplicate
  // watch-drawer/action-row button was removed (two competing controls).
  assert.ok(!html.includes('id="playerDlActBtn"'), 'duplicate watch-drawer Download button removed');
  assert.equal((html.match(/getElementById\('playerDlBtn'\)\?\.addEventListener/g) || []).length, 1, 'single Download click listener');
  assert.ok(html.includes('function mxStartDownload'), 'download entry point');
  assert.ok(html.includes("type === 'mp4'"), 'mp4-only gate');
  assert.ok(html.includes('Playback is unaffected'), 'honest fallback copy');
  const api = fs.readFileSync('api/download.js', 'utf8');
  assert.ok(api.includes('assertPublicHostname'), 'SSRF guard');
  assert.ok(api.includes('120 * 1024 * 1024'), 'size cap');
  assert.ok(api.includes('Content-Disposition'), 'attachment header');
});

test('sitemap + actors rewrites exist on both hosts and robots lists the family', () => {
  const vercel = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
  const vs = vercel.rewrites.map(r => `${r.source}→${r.destination}`);
  for (const want of ['/actors→/index.html', '/actor/:id→/index.html',
    '/sitemap-index.xml→/api/sitemap?type=index',
    '/sitemap-actors.xml→/api/sitemap?type=actors']) {
    assert.ok(vs.includes(want), `vercel missing ${want}`);
  }
  const firebase = JSON.parse(fs.readFileSync('firebase.json', 'utf8')).hosting;
  const fs2 = firebase.rewrites.map(r => `${r.source}→${r.destination}`);
  for (const want of ['/actors→/index.html', '/actor/**→/index.html',
    '/blog/dune-part-two-review→/blog/dune-part-two-review.html']) {
    assert.ok(fs2.includes(want), `firebase missing ${want}`);
  }
  // Firebase has no API route: sitemaps are served from build-gated static
  // files only — dead /api/* rewrites must NOT be registered there.
  assert.ok(!fs2.some(x => x.startsWith('/sitemap')), 'firebase must not rewrite sitemaps to the non-existent /api route');
  const xmlHeaderPaths = firebase.headers
    .filter(h => h.headers.some(x => x.key === 'Content-Type' && /xml/.test(x.value)))
    .map(h => h.source);
  for (const p of ['/sitemap.xml', '/sitemap-index.xml', '/sitemap-movies.xml', '/sitemap-actors.xml', '/sitemap-blog.xml']) {
    assert.ok(xmlHeaderPaths.includes(p), `firebase headers missing XML rule for ${p}`);
  }
  const robots = fs.readFileSync('robots.txt', 'utf8');
  // Dual-domain sitemap listing (Dec 2026 policy change): BOTH production
  // hosts declare the full family so Search Console can fetch sitemaps
  // perfectly from either domain — web.app via locally generated static
  // files (buildCoreSitemapXmls), vercel.app via the live API.
  for (const f of ['sitemap.xml', 'sitemap-index.xml', 'sitemap-movies.xml', 'sitemap-actors.xml', 'sitemap-blog.xml']) {
    assert.ok(robots.includes(`Sitemap: ${CANONICAL}/${f}`), `robots missing canonical ${f}`);
    assert.ok(robots.includes(`Sitemap: https://mizanflix.vercel.app/${f}`), `robots missing vercel ${f}`);
  }
});

test('blog expansion: three new posts exist, are carded, and cross-link internally', () => {
  const posts = ['dune-part-two-review', 'fawad-khan-actor-spotlight', 'upcoming-movies-2026-guide'];
  const index = fs.readFileSync('blog/index.html', 'utf8');
  for (const slug of posts) {
    const path = `blog/${slug}.html`;
    assert.ok(fs.existsSync(path), `${path} missing`);
    const post = fs.readFileSync(path, 'utf8');
    assert.ok(post.includes(`rel="canonical" href="${CANONICAL}/blog/${slug}"`), 'canonical must be canonical-domain');
    assert.ok(post.includes('"@type": "Article"'), 'JSON-LD article');
    assert.ok(/href="\/(search|actors|actor\/|movie\/|calendar|movies)/.test(post), 'internal links required');
    assert.ok(index.includes(`/blog/${slug}`), 'index card missing');
  }
  // existing feature set still intact
  const html = fs.readFileSync('index.html', 'utf8');
  assert.ok(html.includes('id="viewCalendar"'), 'calendar view preserved');
  assert.ok(html.includes('mxStartDownload'), 'download preserved');
  assert.ok(html.includes('openTheater'), 'theater preserved');
});

test('per-tab search (Movies/Series/Actors/Calendar) + Media (YouTube) tab wiring', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  for (const needle of [
    'id="viewMedia"',
    'id="moviesSearchInput"',
    'id="seriesSearchInput"',
    'id="actorsSearchInput"',
    'id="mediaSearchInput"',
    'function runTabSearch',
    'function runActorsSearch',
    'function renderMediaView',
    'function runMediaSearch',
    "'/media': 'media'",
    'bindTabSearch('
  ]) {
    assert.ok(html.includes(needle), `index missing ${needle}`);
  }
  assert.ok((html.match(/data-view="media"/g) || []).length >= 2, 'Media must have nav tab + home quick pill');
  assert.ok(html.includes('id="moviesSearchNote"') && html.includes('id="seriesSearchNote"'), 'search result notes');

  const releases = fs.readFileSync('api/releases.js', 'utf8');
  assert.ok(releases.includes("action === 'search'"), 'releases must expose the global search action');
  assert.ok(releases.includes('q_required'), 'search must validate q');

  const cal = fs.readFileSync('js/calendar-ui.js', 'utf8');
  assert.ok(cal.includes('searchHits'), 'calendar global-search state');
  assert.ok(cal.includes('fetchGlobalSearch'), 'calendar global-search fetch');
  assert.ok(cal.includes('all months & coming soon'), 'calendar global-search notice');

  const vercel = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
  assert.ok(vercel.rewrites.some(r => r.source === '/media' && r.destination === '/index.html'), 'vercel /media rewrite');
  const firebase = JSON.parse(fs.readFileSync('firebase.json', 'utf8')).hosting;
  assert.ok(firebase.rewrites.some(r => r.source === '/media' && r.destination === '/index.html'), 'firebase /media rewrite');
  const sitemapSrc = fs.readFileSync('api/sitemap.js', 'utf8');
  assert.ok(sitemapSrc.includes("path: '/media'"), 'sitemap must list /media');

  const css = fs.readFileSync('css/cinema-grade.css', 'utf8');
  for (const sel of ['.tab-search-input', '.mdv-card', '.media-wrap']) {
    assert.ok(css.includes(sel), `css missing ${sel}`);
  }
});

test('UI polish: glass command bars, sort/dedupe/suggestions, PWA pill, Actors completion', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  const css = fs.readFileSync('css/cinema-grade.css', 'utf8');

  // 1) Glass command bars on Movies/Series/Actors (+ Media), with Ctrl+K hint,
  //    instant clear, sort selector, and suggestion slots
  for (const tab of ['movies', 'series', 'actors', 'media']) {
    assert.ok(html.includes(`id="${tab}SearchInput"`), `${tab} cmd input`);
    assert.ok(html.includes(`id="${tab}SearchClear"`), `${tab} clear button`);
    assert.ok(html.includes(`id="${tab}SearchSuggest"`), `${tab} suggest slot`);
    assert.ok(html.includes('data-open-palette'), `${tab} Ctrl+K hint`);
  }
  for (const tab of ['movies', 'series', 'actors']) {
    assert.ok(html.includes(`id="${tab}SearchSort"`), `${tab} sort selector`);
    assert.ok(html.includes('value="relevance"') && html.includes('value="rating"') && html.includes('value="year"'),
      'sort options Relevance/Rating/Year');
  }
  assert.ok(css.includes('.cmdbar:focus-within'), 'glass focus ring');
  assert.ok(css.includes('.cmdbar-suggest'), 'suggestion dropdown styling');

  // 2) Dedupe + sort + recents + AI typo suggestions in tab results
  assert.ok(html.includes('function mxDedupeTitles'), 'title dedupe');
  assert.ok(html.includes('function mxSortTabItems'), 'tab sort');
  assert.ok(html.includes('function mxTabPushRecent'), 'recent searches');
  assert.ok(html.includes('function mxRenderSuggest'), 'suggest renderer');
  assert.ok(html.includes('Did you mean'), 'AI typo suggestion row');
  assert.ok(html.includes('mxDedupeTitles(raw)'), 'dedupe wired into runTabSearch');

  // 3) PWA: compact dismissible/collapsible pill + reserved safe space + one prompt at a time
  assert.ok(html.includes('id="pwaNudgeCollapseBtn"'), 'collapsible nudge');
  assert.ok(html.includes('pwa-nudge-visible'), 'nudge reserves bottom space');
  assert.ok(html.includes('window.__MIZANFLIX_PWA_NATIVE__ = true'), 'native banner replaces the custom nudge (no double overlap)');
  assert.ok(css.includes('body.pwa-nudge-visible'), 'css reserves space for nudge');
  assert.ok(css.includes('border-radius: 999px'), 'pill shape');
  assert.ok(!css.includes('padding-bottom: 112px'), 'old bulky reservation removed');

  // 4) Actors completion: Region/Origin filters incl. Turkish + Global, news groups, direct tt-ID launch
  for (const f of ['pk', 'in', 'tr', 'global']) {
    assert.ok(html.includes(`data-afilter="${f}"`), `actor filter ${f}`);
  }
  assert.ok(html.includes('MX_TR_ACTOR_SEEDS') && html.includes('MX_GLOBAL_ACTOR_SEEDS'), 'seed lists');
  for (const label of ['Cast News', 'Interviews', 'Trailers']) {
    assert.ok(html.includes(`label: '${label}'`), `news group ${label}`);
  }
  assert.ok(html.includes('function axWatch'), 'axWatch');
  assert.ok(/axWatch[\s\S]{0,800}external_ids/.test(html), 'direct IMDb tt-ID launch via external_ids');
  assert.ok(html.includes('function axTitle'), 'TV credits use .name fallback');

  // 4b) Mobile bottom bar exposes the Actors tab (niche nav on phones)
  assert.ok(/data-view="actors"[^>]*>\s*<i[^>]*>/.test(html), 'Actors tab in mobile bottom bar');
  const bar = html.slice(html.indexOf('id="bottomBar"'), html.indexOf('</nav>', html.indexOf('id="bottomBar"')));
  assert.ok(bar.includes('data-view="actors"'), 'bottomBar contains Actors');
  assert.ok(bar.includes('data-view="home"') && bar.includes('data-view="account"'), 'existing tabs kept');

  // 5) Core intact — Custom Player, resolver servers, Shorts fallback, Live TV
  // (advertising is retired site-wide, so no ad class is a core feature now)
  for (const keep of ['openPlayer', 'extractYouTubeId', 'openLivePlayer', 'tryDirectSource']) {
    assert.ok(html.includes(keep), `core feature ${keep} preserved`);
  }
  const upgrade = fs.readFileSync('js/cinema-upgrade.js', 'utf8');
  assert.ok(upgrade.includes('serverToggles'), 'admin per-server On/Off toggles preserved');
  assert.ok(html.includes('applyAppConfig'), 'server config bridge preserved');
});

test('Media resilience: embed detector + next-clip, offline vs API errors, chips, theater chrome', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  const css = fs.readFileSync('css/cinema-grade.css', 'utf8');
  const fx = fs.readFileSync('js/cinema-upgrade.js', 'utf8');

  // 1) Theater: real iframe load/error/timeout detector + full fallback flow
  assert.ok(fx.includes('_theaterLoadTimer'), 'iframe load detector timer');
  assert.ok(/addEventListener\('load'/.test(fx), 'iframe load listener');
  assert.ok(fx.includes('Next Available Clip / Trailer'), 'next clip action label');
  assert.ok(fx.includes('function nextAltClip'), 'nextAltClip implementation');
  assert.ok(fx.includes('T.altQuery'), 'altQuery carried for alternates');
  assert.ok(fx.includes('mx-tfb-next'), 'next button in fallback');
  assert.ok(fx.includes('Open on YouTube') && fx.includes('mx-tfb-retry'), 'open + retry kept');
  assert.ok(fx.includes('i.ytimg.com'), 'poster preview kept');
  assert.ok(/f\.allow\s*=\s*'[^']*fullscreen/.test(fx), 'native YouTube fullscreen permission kept in allow');
  assert.ok(!fx.includes('allowFullscreen = true'), 'legacy fullscreen attribute does not conflict with allow');
  assert.ok(fx.includes('armTheaterGuard'), 'timeout guard kept');

  // 2) Media search: real offline vs API/quota/CORS + cached fallback
  assert.ok(html.includes('function mxMediaOffline'), 'offline helper');
  assert.ok(html.includes('navigator.onLine === false'), 'real navigator.onLine check');
  assert.ok(html.includes('function mxMediaCacheGet') && html.includes('function mxMediaCachePut'), 'search result cache');
  assert.ok(html.includes("You\'re offline"), 'offline-only message');
  assert.ok(html.includes('rate limit or network'), 'honest online-failure message');
  assert.ok(!html.includes("feed.innerHTML = '<div class=\"mc-cal-loading\">Search failed"), 'blanket connection error removed from media search');

  // 3) Instant category chips + clear/reset state
  for (const c of ['all', 'vod', 'trailers', 'shorts', 'interviews', 'live']) {
    assert.ok(html.includes(`data-mcat="${c}"`), `chip ${c}`);
  }
  assert.ok(html.includes('function mxCatOf'), 'category classifier');
  assert.ok(html.includes('function bindMediaChips'), 'chip wiring');
  assert.ok(html.includes('function mxRenderMediaGrid'), 'filtered grid renderer');
  assert.ok(css.includes('.mdv-chip'), 'chip styling');

  // 4) Theater chrome never wraps + responsive/safe-viewport audit
  assert.ok(/\.mx-theater-tools \{[^}]*flex-wrap: nowrap/.test(css), 'tools nowrap');
  assert.ok(/\.mx-theater-head \{[^}]*flex-wrap: nowrap/.test(css), 'head nowrap');
  assert.ok(css.includes('.mx-theater-tool span { display: none; }'), 'icon-only tools on phones');
  assert.ok(css.includes('aspect-ratio: 16 / 9') && css.includes('aspect-ratio: 9 / 16'), '16:9 theater + 9:16 Shorts locks');
  assert.ok(css.includes('overflow-x: clip') && html.includes('overflow-x:clip'), 'zero horizontal overflow');
  assert.ok(css.includes('safe-area-inset-left'), 'safe viewport padding');
  assert.ok(css.includes('@media (max-width: 400px)'), '360-420px breakpoint covered');
  assert.ok(css.includes('orientation: landscape'), 'landscape short-viewport theater fit');
});

test('Theater deep-check liveness + no vercel.app domain bounce', () => {
  const fx = fs.readFileSync('js/cinema-upgrade.js', 'utf8');
  const dom = fs.readFileSync('mx-domain.js', 'utf8');
  const watch = fs.readFileSync('api/watch.js', 'utf8');
  const titlePage = fs.readFileSync('api/title-page.js', 'utf8');

  // 1) Deep liveness: listening handshake + source-scoped messages + verify step
  assert.ok(fx.includes('function ytHandshake'), 'ytHandshake defined');
  assert.ok(fx.includes("event: 'listening'"), 'listening handshake posted');
  assert.ok(fx.includes('function requestTheaterFallback'), 'verify-before-fallback step');
  assert.ok(fx.includes('ev.source !== f.contentWindow'), 'messages scoped to theater frame');
  assert.ok(fx.includes('ANY other event from our frame'), 'any player event counts as alive');
  assert.ok(fx.includes('_theaterVerifyTimer'), 'verify timer exists');
  // false-positive guard: healthy players are never covered
  assert.ok(/requestTheaterFallback\(id, 'no response'\)|requestTheaterFallback\(videoId/.test(fx), 'timeouts deep-check instead of direct fallback');
  assert.ok(!/showTheaterFallback\(id, 'no response'\);\s*\n\s*\}/.test(fx) || fx.includes('requestTheaterFallback'), 'guard routed via verify');

  // 2) Domain: vercel.app must NOT redirect; both hosts serve independently
  assert.ok(dom.includes('DISABLED: never bounce visitors off mizanflix.vercel.app'), 'client bridge disabled');
  assert.ok(/function shouldBridgeToPrimary\(\) \{\s*\/\/ DISABLED/.test(dom), 'hard return false first');
  assert.ok(dom.includes('redirectToPrimaryDomain: typeof cached.redirectToPrimaryDomain === \'boolean\' ? cached.redirectToPrimaryDomain : false'), 'default flag false');
  assert.ok(watch.includes("const targetOrigin = '';"), 'watch SEO page same-host redirect');
  assert.ok(titlePage.includes("const targetOrigin = '';"), 'title SEO page same-host redirect');
  // /api bridging must stay intact (web.app -> Vercel edge)
  const fb = fs.readFileSync('firebase.json', 'utf8');
  assert.ok(fb.includes('"destination": "https://mizanflix.vercel.app/api/:1"'), 'API bridge kept');
});

test('Autoplay-next-episode system fully removed; manual Next button kept', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  // auto-advance watcher, settings toggle, init field — all gone
  assert.ok(!html.includes('setAutoplayNext'), 'settings toggle removed');
  assert.ok(!html.includes('autoplayNext'), 'autoplayNext state removed');
  assert.ok(!html.includes('Autoplaying next episode'), 'auto-advance toast removed');
  assert.ok(!html.includes('_autoplayDebounce'), 'debounce watcher removed');
  assert.ok(!html.includes('mizanflix_autoplaynext'), 'localStorage plumbing removed');
  assert.ok(!html.includes('AUTOPLAY NEXT EPISODE (best-effort)'), 'watcher block removed');
  // manual controls intact
  assert.ok(html.includes('id="nextEpBtn"'), 'manual Next Episode button kept');
  assert.ok(html.includes("getElementById('nextEpBtn')"), 'manual button wiring kept');
});
