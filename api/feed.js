import { getSeoRuntimeConfig, resolveSameHostSiteUrl, setCorsHeaders } from '../lib/domain.js';

const POSTS = [
  { title: 'Best Pakistani Movies to Watch in 2026', path: '/blog/best-pakistani-movies-2026' },
  { title: 'Best Web Series to Binge in 2026', path: '/blog/best-web-series-2026' },
  { title: 'How to Watch Live TV Online for Free', path: '/blog/how-to-watch-live-tv-free' },
  { title: 'Daily Quran Ayat with Urdu and English Translation', path: '/blog/daily-quran-ayat' },
  { title: 'Muaaz Iqbal — Developer, Entrepreneur and Educator behind MINEXUS TV', path: '/blog/muaaz-iqbal' }
];

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export default async function handler(req, res) {
  setCorsHeaders(res, 'GET, OPTIONS');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const seo = await getSeoRuntimeConfig();
  const SITE_URL = resolveSameHostSiteUrl(req, seo);
  const pubDate = new Date().toUTCString();
  const items = POSTS.map((post) => {
    const link = `${SITE_URL}${post.path}`;
    return `<item><title>${escapeXml(post.title)}</title><link>${link}</link><guid>${link}</guid><pubDate>${pubDate}</pubDate></item>`;
  }).join('');

  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<rss version="2.0"><channel>` +
    `<title>MINEXUS CINEMA</title>` +
    `<link>${SITE_URL}</link>` +
    `<description>Movies, series, live TV, YouTube Music and daily Quran ayat</description>` +
    `<language>en</language>` +
    items +
    `</channel></rss>`;

  res.setHeader('Content-Type', 'application/rss+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
  res.status(200).send(xml);
}
