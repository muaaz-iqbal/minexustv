#!/usr/bin/env node
/**
 * Builds `firebase-dist/` for deploying MINEXUS TV to https://minexustvs.web.app
 * while all serverless APIs (/api/music, /api/youtube, /api/stream, /api/sitemap, etc.)
 * stay blazing-fast on Vercel (https://minexustv.vercel.app).
 *
 * Also fetches live sitemap.xml, feed.xml, robots.txt, and Google Search Console
 * HTML verification file from the Vercel backend so minexustvs.web.app serves them natively!
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const OUT = path.join(ROOT, 'firebase-dist');
const BACKEND = process.env.MX_BACKEND_ORIGIN || 'https://minexustv.vercel.app';
const PRIMARY = process.env.MX_PRIMARY_DOMAIN || 'https://minexustvs.web.app';
const RTDB = 'https://minexustvs-default-rtdb.asia-southeast1.firebasedatabase.app';

const STATIC_FILES = [
  'index.html',
  'admin.html',
  'admin-recover.html',
  'about.html',
  'privacy-policy.html',
  'terms-of-service.html',
  'ads-engine.js',
  'mx-domain.js',
  'ads.txt',
  'manifest.json',
  'robots.txt',
  'sw.js'
];

const STATIC_DIRS = ['blog', 'icons', 'js', 'css'];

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
    fetchTextSafe(`${BACKEND}/api/feed?domain=${encodeURIComponent(PRIMARY)}`),
    fetchTextSafe(`${RTDB}/app_config/seo.json`)
  ]);

  const sitemapGate = (xml) =>
    !!xml && (xml.includes('<urlset') || xml.includes('<sitemapindex')) && xml.includes('<loc');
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
      console.warn(`[firebase-build] WARN: ${file} failed the XML gate — it will be MISSING from this deploy (Firebase serves sitemaps statically only)`);
    }
  }
  if (feedXml && feedXml.includes('<rss')) {
    fs.writeFileSync(path.join(OUT, 'feed.xml'), feedXml, 'utf8');
    fs.writeFileSync(path.join(OUT, 'rss.xml'), feedXml, 'utf8');
    console.log(`[firebase-build] Synced live feed.xml for ${PRIMARY}`);
  }

  // Write robots.txt pointing to PRIMARY domain sitemap (same-host only for GSC compliance)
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
    `Sitemap: ${PRIMARY}/sitemap-blog.xml`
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
