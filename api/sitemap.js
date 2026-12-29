import { getSeoRuntimeConfig, resolveSameHostSiteUrl, setCorsHeaders, RTDB_BASE } from '../lib/domain.js';
import { safePreviewImage } from '../lib/preview-page.js';

/* Mizanflix Cinema — Sitemap family (GSC "Couldn't fetch"-proof)
   ---------------------------------------------------------------------------
   ?type=full      (default) full urlset: static pages + movies + series + actors + blog
   ?type=index     sitemapindex listing sitemap.xml + the three child sitemaps
   ?type=movies    child sitemap: movie pages only
   ?type=actors    child sitemap: /actor/{tmdbId} pages (TMDB trending persons)
   ?type=blog      child sitemap: static /blog/{slug} pages
   ?format=json    Admin Control Room summary (full mode)

   Every branch answers 200 with `Content-Type: application/xml; charset=utf-8`,
   no auth, no redirects, no noindex — static hosts copy these at build time
   (build-firebase) and proxy them live (vercel.json / firebase.json rewrites).
--------------------------------------------------------------------------- */

/* The RSS feed shares this API function with the sitemap family so the
   deployment stays within Vercel's Hobby serverless-function limit. */
const FEED_POSTS = [
  { title: 'Best Pakistani Movies to Watch in 2026', path: '/blog/best-pakistani-movies-2026' },
  { title: 'Best Web Series to Binge in 2026', path: '/blog/best-web-series-2026' },
  { title: 'How to Watch Live TV Online for Free', path: '/blog/how-to-watch-live-tv-free' },
  { title: 'Daily Quran Ayat with Urdu and English Translation', path: '/blog/daily-quran-ayat' },
  { title: 'Muaaz Iqbal — Developer, Entrepreneur and Educator behind Mizanflix Cinema', path: '/blog/muaaz-iqbal' }
];

const STATIC_ROUTES = [
  { path: '/', changefreq: 'daily', priority: '1.0' },
  { path: '/movies', changefreq: 'daily', priority: '0.95' },
  { path: '/series', changefreq: 'daily', priority: '0.95' },
  { path: '/live', changefreq: 'daily', priority: '0.9' },
  { path: '/music', changefreq: 'daily', priority: '0.9' },
  { path: '/calendar', changefreq: 'daily', priority: '0.85' },
  { path: '/islamic', changefreq: 'daily', priority: '0.85' },
  { path: '/quran', changefreq: 'daily', priority: '0.8' },
  { path: '/leaderboard', changefreq: 'daily', priority: '0.75' },
  { path: '/search', changefreq: 'daily', priority: '0.75' },
  { path: '/actors', changefreq: 'daily', priority: '0.85' },
  { path: '/media', changefreq: 'daily', priority: '0.85' },
  { path: '/about', changefreq: 'weekly', priority: '0.85' },
  { path: '/blog', changefreq: 'weekly', priority: '0.85' },
  { path: '/blog/best-pakistani-movies-2026', changefreq: 'weekly', priority: '0.8' },
  { path: '/blog/best-web-series-2026', changefreq: 'weekly', priority: '0.8' },
  { path: '/blog/how-to-watch-live-tv-free', changefreq: 'weekly', priority: '0.8' },
  { path: '/blog/daily-quran-ayat', changefreq: 'weekly', priority: '0.75' },
  { path: '/blog/muaaz-iqbal', changefreq: 'weekly', priority: '0.85' },
  { path: '/blog/dune-part-two-review', changefreq: 'weekly', priority: '0.8' },
  { path: '/blog/fawad-khan-actor-spotlight', changefreq: 'weekly', priority: '0.8' },
  { path: '/blog/upcoming-movies-2026-guide', changefreq: 'weekly', priority: '0.8' },
  { path: '/privacy-policy', changefreq: 'yearly', priority: '0.4' },
  { path: '/terms-of-service', changefreq: 'yearly', priority: '0.4' },
  { path: '/contact', changefreq: 'yearly', priority: '0.5' },
  { path: '/disclaimer', changefreq: 'yearly', priority: '0.4' },
  { path: '/dmca', changefreq: 'yearly', priority: '0.4' },
  { path: '/studios', changefreq: 'weekly', priority: '0.8' },
  { path: '/blog/muaaz-iqbal-full-profile', changefreq: 'weekly', priority: '0.85' },
  { path: '/blog/mizanora-org-ecosystem-guide', changefreq: 'weekly', priority: '0.8' }
];

function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

async function fetchJson(url, timeoutMs = 3500) {
  try {
    const resp = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  }
}

async function fetchCinemetaCatalog(type, catalog = 'top', max = 70) {
  const data = await fetchJson(`https://v3-cinemeta.strem.io/catalog/${type}/${catalog}.json`, 3500);
  if (!Array.isArray(data?.metas)) return [];
  return data.metas.slice(0, max).map((m) => ({
    id: m.id,
    name: m.name || '',
    type,
    poster: safePreviewImage(m.poster, '')
  }));
}

async function fetchTmdbTrending(apiKey, tmdbType, path) {
  if (!apiKey) return [];
  const sep = path.includes('?') ? '&' : '?';
  const data = await fetchJson(`https://api.themoviedb.org/3/${path}${sep}api_key=${encodeURIComponent(apiKey)}`, 3000);
  const results = Array.isArray(data?.results) ? data.results.slice(0, 20) : [];
  const out = [];
  const settled = await Promise.all(
    results.map(async (item) => {
      const ext = await fetchJson(
        `https://api.themoviedb.org/3/${tmdbType}/${item.id}/external_ids?api_key=${encodeURIComponent(apiKey)}`,
        2200
      );
      if (!ext?.imdb_id || !/^tt\d+$/.test(ext.imdb_id)) return null;
      return {
        id: ext.imdb_id,
        name: item.title || item.name || '',
        type: tmdbType === 'tv' ? 'series' : 'movie',
        poster: item.poster_path
          ? safePreviewImage(`https://image.tmdb.org/t/p/w500${item.poster_path}`, '')
          : ''
      };
    })
  );
  for (const r of settled) if (r) out.push(r);
  return out;
}

/** TMDB trending persons → /actor/{tmdbId} entries (sitemap-actors.xml). */
async function fetchActorEntries(apiKey, siteUrl, today) {
  if (!apiKey) return [];
  const [day, popular] = await Promise.all([
    fetchJson(`https://api.themoviedb.org/3/trending/person/day?api_key=${encodeURIComponent(apiKey)}`, 3000),
    fetchJson(`https://api.themoviedb.org/3/person/popular?api_key=${encodeURIComponent(apiKey)}`, 3000)
  ]);
  const seen = new Set();
  const out = [];
  for (const source of [day, popular]) {
    for (const p of Array.isArray(source?.results) ? source.results : []) {
      if (!p?.id || seen.has(p.id)) continue;
      seen.add(p.id);
      if (out.length >= 40) break;
      out.push({
        loc: `${siteUrl}/actor/${p.id}`,
        lastmod: today,
        changefreq: 'weekly',
        priority: '0.7',
        image: p.profile_path ? `https://image.tmdb.org/t/p/w500${p.profile_path}` : '',
        title: p.name || ''
      });
    }
  }
  return out;
}

function entriesToUrlsetXml(entries) {
  const urlsXml = entries
    .map((e) => {
      const imgBlock = e.image
        ? `\n    <image:image>\n      <image:loc>${escapeXml(e.image)}</image:loc>${
            e.title ? `\n      <image:title>${escapeXml(e.title)}</image:title>` : ''
          }\n    </image:image>`
        : '';
      return (
        `  <url>\n` +
        `    <loc>${escapeXml(e.loc)}</loc>\n` +
        `    <lastmod>${e.lastmod}</lastmod>\n` +
        `    <changefreq>${e.changefreq}</changefreq>\n` +
        `    <priority>${e.priority}</priority>${imgBlock}\n` +
        `  </url>`
      );
    })
    .join('\n');
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"\n` +
    `        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n` +
    `${urlsXml}\n` +
    `</urlset>`
  );
}

function sitemapIndexXml(children) {
  const items = children
    .map(
      (c) =>
        `  <sitemap>\n` +
        `    <loc>${escapeXml(c.loc)}</loc>\n` +
        `    <lastmod>${c.lastmod}</lastmod>\n` +
        `  </sitemap>`
    )
    .join('\n');
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    `${items}\n` +
    `</sitemapindex>`
  );
}

/** Offline core sitemaps for static builds (scripts/build-firebase.mjs).
 *  Always-valid XML for the full/static/blog/index family + minimal
 *  movies/actors fallbacks, generated with ZERO network calls so the
 *  Firebase host (minexustvs.web.app) NEVER ships without fetchable
 *  sitemap files — even when the live backend is unreachable at build
 *  time (the previous download-or-nothing flow silently 404'd them). */
export function buildCoreSitemapXmls(siteUrl, today = new Date().toISOString().slice(0, 10)) {
  const base = String(siteUrl || '').replace(/\/+$/, '');
  const toEntries = (routes) => routes.map((r) => ({
    loc: `${base}${r.path}`,
    lastmod: today,
    changefreq: r.changefreq,
    priority: r.priority
  }));
  const staticEntries = toEntries(STATIC_ROUTES.filter((r) => !r.path.startsWith('/blog')));
  const blogEntries = toEntries(STATIC_ROUTES.filter((r) => r.path.startsWith('/blog')));
  const pick = (...paths) => toEntries(STATIC_ROUTES.filter((r) => paths.includes(r.path)));
  return {
    full: entriesToUrlsetXml([...staticEntries, ...blogEntries]),
    index: sitemapIndexXml([
      { loc: `${base}/sitemap.xml`, lastmod: today },
      { loc: `${base}/sitemap-movies.xml`, lastmod: today },
      { loc: `${base}/sitemap-actors.xml`, lastmod: today },
      { loc: `${base}/sitemap-blog.xml`, lastmod: today }
    ]),
    blog: entriesToUrlsetXml(blogEntries),
    movies: entriesToUrlsetXml(pick('/movies', '/series', '/calendar', '/live', '/media', '/search')),
    actors: entriesToUrlsetXml(pick('/actors'))
  };
}

function sendXml(res, xml) {
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=1800, stale-while-revalidate=43200');
  res.status(200).send(xml);
}

export async function feedHandler(req, res) {
  setCorsHeaders(res, 'GET, OPTIONS');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const seo = await getSeoRuntimeConfig();
  const SITE_URL = resolveSameHostSiteUrl(req, seo);
  const pubDate = new Date().toUTCString();
  const items = FEED_POSTS.map((post) => {
    const link = `${SITE_URL}${post.path}`;
    return `<item><title>${escapeXml(post.title)}</title><link>${link}</link><guid>${link}</guid><pubDate>${pubDate}</pubDate></item>`;
  }).join('');

  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<rss version="2.0"><channel>` +
    `<title>Mizanflix Cinema</title>` +
    `<link>${SITE_URL}</link>` +
    `<description>Movies, series, live TV, YouTube Music and daily Quran ayat</description>` +
    `<language>en</language>` +
    items +
    `</channel></rss>`;

  res.setHeader('Content-Type', 'application/rss+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
  res.status(200).send(xml);
}

export default async function handler(req, res) {
  const endpoint = String(
    Array.isArray(req.query?.endpoint) ? req.query.endpoint[0] : req.query?.endpoint || ''
  ).toLowerCase();
  const isFeedRequest = endpoint === 'feed' || /(?:^|\/)api\/feed(?:\?|$)/.test(String(req.url || ''));
  if (isFeedRequest) {
    await feedHandler(req, res);
    return;
  }

  setCorsHeaders(res, 'GET, OPTIONS');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const today = new Date().toISOString().slice(0, 10);
  const type = String(Array.isArray(req.query.type) ? req.query.type[0] : req.query.type || 'full')
    .toLowerCase()
    .replace(/[^a-z]/g, '');
  const format = String(Array.isArray(req.query.format) ? req.query.format[0] : req.query.format || '').toLowerCase();

  const wantActors = type === 'full' || type === 'actors' || type === 'index';
  const wantTitles = type === 'full' || type === 'movies' || type === 'index' || format === 'json';

  const [seoCfg, appConfig, cmMovies, cmMoviesYear, cmSeries, cmSeriesYear] = await Promise.all([
    getSeoRuntimeConfig(),
    fetchJson(`${RTDB_BASE}/app_config.json`, 2500),
    wantTitles ? fetchCinemetaCatalog('movie', 'top', 80) : [],
    wantTitles ? fetchCinemetaCatalog('movie', 'year', 40) : [],
    wantTitles ? fetchCinemetaCatalog('series', 'top', 70) : [],
    wantTitles ? fetchCinemetaCatalog('series', 'year', 35) : []
  ]);

  const SITE_URL = resolveSameHostSiteUrl(req, seoCfg);
  const tmdbKey = String(appConfig?.tmdb_api_key || '').trim();

  let tmdbItems = [];
  let actorEntries = [];
  if (wantTitles && tmdbKey) {
    const [tMov, tTv, tBol, tPak] = await Promise.all([
      fetchTmdbTrending(tmdbKey, 'movie', 'trending/movie/day').catch(() => []),
      fetchTmdbTrending(tmdbKey, 'tv', 'trending/tv/day').catch(() => []),
      fetchTmdbTrending(tmdbKey, 'movie', 'discover/movie?with_original_language=hi&sort_by=popularity.desc').catch(() => []),
      fetchTmdbTrending(tmdbKey, 'movie', 'discover/movie?with_original_language=ur&sort_by=popularity.desc').catch(() => [])
    ]);
    tmdbItems = [...tMov, ...tTv, ...tBol, ...tPak];
  }
  if (wantActors && tmdbKey) {
    actorEntries = await fetchActorEntries(tmdbKey, SITE_URL, today).catch(() => []);
  }

  /* ---------- static / blog / extra entries ---------- */
  const staticEntries = STATIC_ROUTES.filter((r) => !r.path.startsWith('/blog')).map((r) => ({
    loc: `${SITE_URL}${r.path}`,
    lastmod: today,
    changefreq: r.changefreq,
    priority: r.priority
  }));
  const blogEntries = STATIC_ROUTES.filter((r) => r.path.startsWith('/blog')).map((r) => ({
    loc: `${SITE_URL}${r.path}`,
    lastmod: today,
    changefreq: r.changefreq,
    priority: r.priority
  }));

  const extraRaw = String(appConfig?.seo?.extraUrls || seoCfg?.extraUrls || '');
  if (extraRaw.trim()) {
    for (const line of extraRaw.split(/\r?\n/)) {
      const clean = line.trim();
      if (!clean) continue;
      let loc = '';
      if (clean.startsWith('/')) loc = `${SITE_URL}${clean}`;
      else if (/^https?:\/\//i.test(clean) && clean.startsWith(`${SITE_URL}/`)) loc = clean;
      if (loc && !staticEntries.some((e) => e.loc === loc)) {
        staticEntries.push({ loc, lastmod: today, changefreq: 'weekly', priority: '0.75' });
      }
    }
  }

  /* ---------- title entries (movies + series, deduped) ---------- */
  const seenIds = new Set();
  const movieEntries = [];
  const seriesEntries = [];
  const allTitles = [...tmdbItems, ...cmMovies, ...cmMoviesYear, ...cmSeries, ...cmSeriesYear];
  for (const item of allTitles) {
    if (!item?.id || !/^tt\d+$/.test(item.id) || seenIds.has(item.id)) continue;
    seenIds.add(item.id);
    const kind = item.type === 'series' ? 'series' : 'movie';
    const slug = slugify(item.name);
    const loc = `${SITE_URL}/${kind}/${item.id}${slug ? `-${slug}` : ''}`;
    const entry = {
      loc,
      lastmod: today,
      changefreq: 'weekly',
      priority: seenIds.size <= 50 ? '0.85' : '0.7',
      image: safePreviewImage(item.poster, ''),
      title: item.name || ''
    };
    (kind === 'series' ? seriesEntries : movieEntries).push(entry);
  }

  /* ---------- ?format=json (Admin Control Room inspector, full summary) ---------- */
  if (format === 'json') {
    const allEntries = [...staticEntries, ...blogEntries, ...movieEntries, ...seriesEntries, ...actorEntries];
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600');
    res.status(200).json({
      success: true,
      primaryDomain: SITE_URL,
      totalUrls: allEntries.length,
      imageUrls: allEntries.filter((e) => e.image).length,
      staticRoutes: STATIC_ROUTES.length,
      dynamicTitles: seenIds.size,
      actorUrls: actorEntries.length,
      generatedAt: new Date().toISOString(),
      sampleUrls: allEntries.slice(0, 12).map((e) => e.loc)
    });
    return;
  }

  /* ---------- type branches ---------- */
  if (type === 'index') {
    sendXml(
      res,
      sitemapIndexXml([
        { loc: `${SITE_URL}/sitemap.xml`, lastmod: today },
        { loc: `${SITE_URL}/sitemap-movies.xml`, lastmod: today },
        { loc: `${SITE_URL}/sitemap-actors.xml`, lastmod: today },
        { loc: `${SITE_URL}/sitemap-blog.xml`, lastmod: today }
      ])
    );
    return;
  }
  if (type === 'movies') {
    sendXml(res, entriesToUrlsetXml(movieEntries));
    return;
  }
  if (type === 'actors') {
    sendXml(res, entriesToUrlsetXml(actorEntries));
    return;
  }
  if (type === 'blog') {
    sendXml(res, entriesToUrlsetXml(blogEntries));
    return;
  }

  /* ---------- full (default) ---------- */
  const fullEntries = [
    ...staticEntries,
    ...blogEntries,
    ...movieEntries,
    ...seriesEntries,
    ...actorEntries
  ];
  sendXml(res, entriesToUrlsetXml(fullEntries));
}
