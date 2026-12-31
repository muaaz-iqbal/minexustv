#!/usr/bin/env node
/**
 * Builds `firebase-dist/` for deploying Mizanflix Cinema to https://minexustvs.web.app
 * while all serverless APIs (/api/music, /api/youtube, /api/stream, /api/sitemap, etc.)
 * stay blazing-fast on Vercel (https://mizanflix.vercel.app).
 *
 * Also fetches live sitemap.xml, feed.xml, robots.txt, and Google Search Console
 * HTML verification file from the Vercel backend so minexustvs.web.app serves them natively!
 */
import fs from 'node:fs';
import path from 'node:path';
import { buildCoreSitemapXmls } from '../api/sitemap.js';

const ROOT = process.cwd();
const OUT = path.join(ROOT, 'firebase-dist');
const BACKEND = process.env.MX_BACKEND_ORIGIN || 'https://mizanflix.vercel.app';
const PRIMARY = process.env.MX_PRIMARY_DOMAIN || 'https://minexustvs.web.app';
const RTDB = 'https://minexustvs-default-rtdb.asia-southeast1.firebasedatabase.app';

const STATIC_FILES = [
  'index.html',
  'login.html',
  'admin.html',
  'admin-recover.html',
  'about.html',
  'deals.html',
  'privacy-policy.html',
  'terms-of-service.html',
  'contact.html',
  'disclaimer.html',
  'dmca.html',
  'ad-frame.html',
  'mx-domain.js',
  'ads.txt',
  'manifest.json',
  'robots.txt',
  'sw.js'
];

const STATIC_DIRS = ['blog', 'icons', 'js', 'css', 'vendor'];

function copyRecursive(src, dest) {
  if (!fs.existsSync(src)) return;
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

async function fetchTextSafe(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

async function main() {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });

  for (const file of STATIC_FILES) {
    copyRecursive(path.join(ROOT, file), path.join(OUT, file));
  }
  for (const dir of STATIC_DIRS) {
    copyRecursive(path.join(ROOT, dir), path.join(OUT, dir));
  }
  // Preserve any committed Google Search Console HTML verification files (google*.html)
  for (const entry of fs.readdirSync(ROOT)) {
    if (/^google[a-zA-Z0-9_-]{8,64}\.html$/.test(entry)) {
      copyRecursive(path.join(ROOT, entry), path.join(OUT, entry));
    }
  }

  // Pull fresh dynamic sitemap family (full + index + movies/actors/blog children),
  // feed.xml & robots.txt scoped to PRIMARY domain. Each sitemap must be valid
  // XML containing <urlset or <sitemapindex plus <loc — GSC rejects anything else
  // with "Couldn't fetch". Missing/stale files fall back to the live rewrites
  // registered in firebase.json, so a gate failure never breaks the deploy.
  const [sitemapXml, sitemapIndexXml, sitemapMoviesXml, sitemapActorsXml, sitemapBlogXml, feedXml, seoJson] = await Promise.all([
    fetchTextSafe(`${BACKEND}/api/sitemap?domain=${encodeURIComponent(PRIMARY)}`),
    fetchTextSafe(`${BACKEND}/api/sitemap?type=index&domain=${encodeURIComponent(PRIMARY)}`),
    fetchTextSafe(`${BACKEND}/api/sitemap?type=movies&domain=${encodeURIComponent(PRIMARY)}`),
    fetchTextSafe(`${BACKEND}/api/sitemap?type=actors&domain=${encodeURIComponent(PRIMARY)}`),
    fetchTextSafe(`${BACKEND}/api/sitemap?type=blog&domain=${encodeURIComponent(PRIMARY)}`),
    fetchTextSafe(`${BACKEND}/api/sitemap?endpoint=feed&domain=${encodeURIComponent(PRIMARY)}`),
    fetchTextSafe(`${RTDB}/app_config/seo.json`)
  ]);

  const sitemapGate = (xml) =>
    !!xml && (xml.includes('<urlset') || xml.includes('<sitemapindex')) && xml.includes('<loc');

  // 1) ALWAYS generate valid core sitemaps locally first (zero network):
  //    minexustvs.web.app must never deploy without fetchable sitemap
  //    files. The old flow only wrote them when the live backend happened
  //    to be reachable at build time, so any offline/CI build silently
  //    shipped a domain whose sitemaps 404'd ("Couldn't fetch" in GSC).
  const localSitemaps = buildCoreSitemapXmls(PRIMARY);
  const localByFile = {
    'sitemap.xml': localSitemaps.full,
    'sitemap-index.xml': localSitemaps.index,
    'sitemap-movies.xml': localSitemaps.movies,
    'sitemap-actors.xml': localSitemaps.actors,
    'sitemap-blog.xml': localSitemaps.blog
  };
  for (const [file, xml] of Object.entries(localByFile)) {
    fs.writeFileSync(path.join(OUT, file), xml, 'utf8');
    console.log(`[firebase-build] Generated local ${file} for ${PRIMARY}`);
  }

  // 2) Overlay richer live versions (TMDB titles + trending actors) when
  //    the backend is reachable; any failure keeps the local files above.
  const sitemapFiles = [
    ['sitemap.xml', sitemapXml],
    ['sitemap-index.xml', sitemapIndexXml],
    ['sitemap-movies.xml', sitemapMoviesXml],
    ['sitemap-actors.xml', sitemapActorsXml],
    ['sitemap-blog.xml', sitemapBlogXml]
  ];
  for (const [file, xml] of sitemapFiles) {
    if (sitemapGate(xml)) {
      fs.writeFileSync(path.join(OUT, file), xml, 'utf8');
      console.log(`[firebase-build] Synced live ${file} for ${PRIMARY}`);
    } else {
      console.log(`[firebase-build] Live ${file} unavailable — keeping locally generated version`);
    }
  }
  if (feedXml && feedXml.includes('<rss')) {
    fs.writeFileSync(path.join(OUT, 'feed.xml'), feedXml, 'utf8');
    fs.writeFileSync(path.join(OUT, 'rss.xml'), feedXml, 'utf8');
    console.log(`[firebase-build] Synced live feed.xml for ${PRIMARY}`);
  } else {
    // Offline fallback: locally generated RSS from the blog catalog so
    // feed.xml/rss.xml also always exist on the Firebase host.
    const escXml = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const feedPosts = [
      ['Muaaz Iqbal — Complete Profile: Founder of Mizanflix Cinema & Mizanora Org', 'muaaz-iqbal-full-profile', 'Full profile of Muaaz Iqbal (born 27 November 2009, Kasur): GitHub, YouTube, social links, projects, timeline and contact channels.'],
      ['Mizanora Org Ecosystem Guide 2026: All Official Websites & Links', 'mizanora-org-ecosystem-guide', 'Every official Mizanora Org property in one place — Mizanflix Cinema, Mizanora, BarakatWave TV, Asaan Lang, SIRAVEX and all social profiles.'],
      ['Muaaz Iqbal — Developer, Entrepreneur and Educator', 'muaaz-iqbal', 'The story behind Mizanflix Cinema and the MiTV Network.'],
      ['Best Pakistani Movies to Watch in 2026', 'best-pakistani-movies-2026', 'Our picks for the top Pakistani films of the year.'],
      ['Best Web Series to Binge in 2026', 'best-web-series-2026', 'The most talked-about Hindi, Urdu, and international web series this year.'],
      ['Daily Quran Ayat with Urdu and English Translation', 'daily-quran-ayat', 'A new ayah every day with Arabic, Urdu and English.'],
      ['Dune: Part Two Review — Still the Best Blockbuster of the Decade?', 'dune-part-two-review', 'A spoiler-free review of the performances, scale, and sound design.'],
      ['Fawad Khan Actor Spotlight — From Humsafar to Maula Jatt', 'fawad-khan-actor-spotlight', "The roles that made Pakistan's biggest cross-border star."],
      ['Upcoming Movies 2026 — Release Dates, Reminders & Countdowns', 'upcoming-movies-2026-guide', 'How to use the Release Calendar filters, Remind Me alerts and countdown badges.'],
      ['How to Watch Live TV Online for Free', 'how-to-watch-live-tv-free', 'A simple guide to streaming live news, sports, and entertainment channels.']
    ];
    const pubDate = new Date().toUTCString();
    const rss = `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel>\n<title>Mizanflix Cinema Blog</title>\n<link>${PRIMARY}/blog</link>\n<description>Movies, series, live TV guides and Mizanora Org updates from Mizanflix Cinema.</description>\n${feedPosts.map(([t, slug, d]) => `<item><title>${escXml(t)}</title><link>${PRIMARY}/blog/${slug}</link><guid>${PRIMARY}/blog/${slug}</guid><pubDate>${pubDate}</pubDate><description>${escXml(d)}</description></item>`).join('\n')}\n</channel></rss>`;
    fs.writeFileSync(path.join(OUT, 'feed.xml'), rss, 'utf8');
    fs.writeFileSync(path.join(OUT, 'rss.xml'), rss, 'utf8');
    console.log(`[firebase-build] Generated local feed.xml for ${PRIMARY}`);
  }

  // Write robots.txt listing BOTH production domains' sitemaps so Search
  // Console can fetch the full family from either host (web.app serves the
  // locally generated static files; vercel.app serves the live API ones).
  const robotsTxt = [
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /admin.html',
    'Disallow: /admin-recover',
    'Disallow: /admin-recover.html',
    'Disallow: /api/stream',
    '',
    `Sitemap: ${PRIMARY}/sitemap.xml`,
    `Sitemap: ${PRIMARY}/sitemap-index.xml`,
    `Sitemap: ${PRIMARY}/sitemap-movies.xml`,
    `Sitemap: ${PRIMARY}/sitemap-actors.xml`,
    `Sitemap: ${PRIMARY}/sitemap-blog.xml`,
    `Sitemap: ${BACKEND}/sitemap.xml`,
    `Sitemap: ${BACKEND}/sitemap-index.xml`,
    `Sitemap: ${BACKEND}/sitemap-movies.xml`,
    `Sitemap: ${BACKEND}/sitemap-actors.xml`,
    `Sitemap: ${BACKEND}/sitemap-blog.xml`
  ].join('\n') + '\n';
  fs.writeFileSync(path.join(OUT, 'robots.txt'), robotsTxt, 'utf8');

  // Statically bake Admin-configured GSC / Bing / Yandex meta tags into index.html + emit google*.html
  if (seoJson) {
    try {
      const seo = JSON.parse(seoJson);
      const extractToken = (raw) => {
        const s = String(raw || '').trim();
        const m = s.match(/content\s*=\s*["']([^"']+)["']/i);
        return (m ? m[1] : s).replace(/["'<>]/g, '').trim();
      };
      const metaEntries = [
        ['google-site-verification', extractToken(seo?.gscMetaToken)],
        ['msvalidate.01', extractToken(seo?.bingMetaToken)],
        ['yandex-verification', extractToken(seo?.yandexMetaToken)]
      ].filter(([, val]) => Boolean(val));

      if (metaEntries.length) {
        const idxPath = path.join(OUT, 'index.html');
        let idxHtml = fs.readFileSync(idxPath, 'utf8');
        for (const [name, val] of metaEntries) {
          const tag = `<meta name="${name}" content="${val}">`;
          const rx = new RegExp(`<meta\\s+name=["']${name.replace('.', '\\.')}["'][^>]*>`, 'i');
          if (rx.test(idxHtml)) idxHtml = idxHtml.replace(rx, tag);
          else idxHtml = idxHtml.replace('<head>', `<head>\n${tag}`);
        }
        fs.writeFileSync(idxPath, idxHtml, 'utf8');
        console.log(`[firebase-build] Baked static verification meta tags into index.html: ${metaEntries.map((m) => m[0]).join(', ')}`);
      }

      let gscFile = String(seo?.gscHtmlFile || '').trim().replace(/^\/+/, '');
      if (gscFile && !gscFile.endsWith('.html')) gscFile += '.html';
      if (/^google[a-zA-Z0-9_-]{8,64}\.html$/.test(gscFile)) {
        fs.writeFileSync(path.join(OUT, gscFile), `google-site-verification: ${gscFile}`, 'utf8');
        console.log(`[firebase-build] Emitted GSC verification file: ${gscFile}`);
      }
    } catch {
      // ignore invalid JSON
    }
  }

  console.log(`[firebase-build] Ready in ${OUT} -> run: npx firebase-tools deploy --only hosting`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
