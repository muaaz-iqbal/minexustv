import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import sitemap from '../api/sitemap.js';
import download from '../api/download.js';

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
  assert.ok(!String(res.body).includes('minexustv.vercel.app'), 'mirror host must never appear');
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
  assert.ok(!body.includes('minexustv.vercel.app'));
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
  assert.ok(html.includes('id="playerDlActBtn"'), 'watch-drawer Download button');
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
  for (const f of ['sitemap.xml', 'sitemap-index.xml', 'sitemap-movies.xml', 'sitemap-actors.xml', 'sitemap-blog.xml']) {
    assert.ok(robots.includes(`Sitemap: ${CANONICAL}/${f}`), `robots missing ${f}`);
    assert.ok(!robots.includes('minexustv.vercel.app'), 'robots must be canonical-only');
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
