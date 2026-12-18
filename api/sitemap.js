const SITE_URL = 'https://minexustv.vercel.app';

const STATIC_ROUTES = [
  { path: '/', changefreq: 'daily', priority: '1.0' },
  { path: '/movies', changefreq: 'daily', priority: '0.9' },
  { path: '/series', changefreq: 'daily', priority: '0.9' },
  { path: '/live', changefreq: 'daily', priority: '0.9' },
  { path: '/music', changefreq: 'daily', priority: '0.8' },
  { path: '/calendar', changefreq: 'daily', priority: '0.8' },
  { path: '/islamic', changefreq: 'daily', priority: '0.8' },
  { path: '/leaderboard', changefreq: 'daily', priority: '0.7' },
  { path: '/about', changefreq: 'monthly', priority: '0.6' },
  { path: '/blog', changefreq: 'weekly', priority: '0.7' },
  { path: '/blog/best-pakistani-movies-2026', changefreq: 'monthly', priority: '0.7' },
  { path: '/blog/best-web-series-2026', changefreq: 'monthly', priority: '0.7' },
  { path: '/blog/how-to-watch-live-tv-free', changefreq: 'monthly', priority: '0.7' },
  { path: '/blog/daily-quran-ayat', changefreq: 'monthly', priority: '0.7' },
  { path: '/blog/muaaz-iqbal', changefreq: 'monthly', priority: '0.7' },
  { path: '/privacy-policy', changefreq: 'yearly', priority: '0.4' },
  { path: '/terms-of-service', changefreq: 'yearly', priority: '0.4' }
];

function escapeXml(str) {
  return String(str)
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

async function fetchCatalogSample(type) {
  try {
    const resp = await fetch(`https://v3-cinemeta.strem.io/catalog/${type}/top.json`, {
      signal: AbortSignal.timeout(3000)
    });
    if (!resp.ok) return [];
    const data = await resp.json();
    return Array.isArray(data?.metas) ? data.metas.slice(0, 25) : [];
  } catch {
    return [];
  }
}

export default async function handler(req, res) {
  const today = new Date().toISOString().slice(0, 10);

  const [movies, series] = await Promise.all([
    fetchCatalogSample('movie'),
    fetchCatalogSample('series')
  ]);

  const entries = STATIC_ROUTES.map((r) => ({
    loc: `${SITE_URL}${r.path}`,
    lastmod: today,
    changefreq: r.changefreq,
    priority: r.priority
  }));

  for (const m of movies) {
    if (!m?.id || !/^tt\d+$/.test(m.id)) continue;
    const slug = slugify(m.name);
    const path = slug ? `/movie/${m.id}-${slug}` : `/movie/${m.id}`;
    entries.push({ loc: `${SITE_URL}${path}`, lastmod: today, changefreq: 'weekly', priority: '0.7' });
  }

  for (const s of series) {
    if (!s?.id || !/^tt\d+$/.test(s.id)) continue;
    const slug = slugify(s.name);
    const path = slug ? `/series/${s.id}-${slug}` : `/series/${s.id}`;
    entries.push({ loc: `${SITE_URL}${path}`, lastmod: today, changefreq: 'weekly', priority: '0.7' });
  }

  const urlsXml = entries
    .map(
      (e) =>
        `  <url>\n` +
        `    <loc>${escapeXml(e.loc)}</loc>\n` +
        `    <lastmod>${e.lastmod}</lastmod>\n` +
        `    <changefreq>${e.changefreq}</changefreq>\n` +
        `    <priority>${e.priority}</priority>\n` +
        `  </url>`
    )
    .join('\n');

  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    `${urlsXml}\n` +
    `</urlset>`;

  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
  res.status(200).send(xml);
}
