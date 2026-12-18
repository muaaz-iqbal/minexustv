import { getSeoRuntimeConfig, resolveSameHostSiteUrl, setCorsHeaders, RTDB_BASE } from '../lib/domain.js';

const IMGB = 'https://images.metahub.space';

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
  { path: '/about', changefreq: 'weekly', priority: '0.85' },
  { path: '/blog', changefreq: 'weekly', priority: '0.85' },
  { path: '/blog/best-pakistani-movies-2026', changefreq: 'weekly', priority: '0.8' },
  { path: '/blog/best-web-series-2026', changefreq: 'weekly', priority: '0.8' },
  { path: '/blog/how-to-watch-live-tv-free', changefreq: 'weekly', priority: '0.8' },
  { path: '/blog/daily-quran-ayat', changefreq: 'weekly', priority: '0.75' },
  { path: '/blog/muaaz-iqbal', changefreq: 'weekly', priority: '0.85' },
  { path: '/privacy-policy', changefreq: 'yearly', priority: '0.4' },
  { path: '/terms-of-service', changefreq: 'yearly', priority: '0.4' }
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
    poster: m.poster || `${IMGB}/poster/medium/${m.id}/img`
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
          ? `https://image.tmdb.org/t/p/w500${item.poster_path}`
          : `${IMGB}/poster/medium/${ext.imdb_id}/img`
      };
    })
  );
  for (const r of settled) if (r) out.push(r);
  return out;
}

export default async function handler(req, res) {
  setCorsHeaders(res, 'GET, OPTIONS');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const today = new Date().toISOString().slice(0, 10);

  const [seoCfg, appConfig, cmMovies, cmMoviesYear, cmSeries, cmSeriesYear] = await Promise.all([
    getSeoRuntimeConfig(),
    fetchJson(`${RTDB_BASE}/app_config.json`, 2500),
    fetchCinemetaCatalog('movie', 'top', 80),
    fetchCinemetaCatalog('movie', 'year', 40),
    fetchCinemetaCatalog('series', 'top', 70),
    fetchCinemetaCatalog('series', 'year', 35)
  ]);

  const SITE_URL = resolveSameHostSiteUrl(req, seoCfg);
  const tmdbKey = String(appConfig?.tmdb_api_key || '').trim();
  let tmdbItems = [];
  if (tmdbKey) {
    const [tMov, tTv, tBol, tPak] = await Promise.all([
      fetchTmdbTrending(tmdbKey, 'movie', 'trending/movie/day').catch(() => []),
      fetchTmdbTrending(tmdbKey, 'tv', 'trending/tv/day').catch(() => []),
      fetchTmdbTrending(tmdbKey, 'movie', 'discover/movie?with_original_language=hi&sort_by=popularity.desc').catch(() => []),
      fetchTmdbTrending(tmdbKey, 'movie', 'discover/movie?with_original_language=ur&sort_by=popularity.desc').catch(() => [])
    ]);
    tmdbItems = [...tMov, ...tTv, ...tBol, ...tPak];
  }

  const entries = STATIC_ROUTES.map((r) => ({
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
      if (loc && !entries.some((e) => e.loc === loc)) {
        entries.push({ loc, lastmod: today, changefreq: 'weekly', priority: '0.75' });
      }
    }
  }

  const seenIds = new Set();
  const allTitles = [...tmdbItems, ...cmMovies, ...cmMoviesYear, ...cmSeries, ...cmSeriesYear];

  for (const item of allTitles) {
    if (!item?.id || !/^tt\d+$/.test(item.id) || seenIds.has(item.id)) continue;
    seenIds.add(item.id);
    const kind = item.type === 'series' ? 'series' : 'movie';
    const slug = slugify(item.name);
    const loc = `${SITE_URL}/${kind}/${item.id}${slug ? `-${slug}` : ''}`;
    entries.push({
      loc,
      lastmod: today,
      changefreq: 'weekly',
      priority: seenIds.size <= 50 ? '0.85' : '0.7',
      image: item.poster || '',
      title: item.name || ''
    });
  }

  // Optional JSON summary mode for Admin Control Room Sitemap Inspector (?format=json)
  const format = String(Array.isArray(req.query.format) ? req.query.format[0] : req.query.format || '').toLowerCase();
  if (format === 'json') {
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600');
    res.status(200).json({
      success: true,
      primaryDomain: SITE_URL,
      totalUrls: entries.length,
      imageUrls: entries.filter((e) => e.image).length,
      staticRoutes: STATIC_ROUTES.length,
      dynamicTitles: seenIds.size,
      generatedAt: new Date().toISOString(),
      sampleUrls: entries.slice(0, 12).map((e) => e.loc)
    });
    return;
  }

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

  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"\n` +
    `        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n` +
    `${urlsXml}\n` +
    `</urlset>`;

  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=1800, stale-while-revalidate=43200');
  res.status(200).send(xml);
}
