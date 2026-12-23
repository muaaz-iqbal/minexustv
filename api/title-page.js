import { getSeoRuntimeConfig, resolvePublicSiteUrl, setCorsHeaders } from '../lib/domain.js';

const IMGB = 'https://images.metahub.space';

function escHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

function truncate(text, max = 230) {
  const s = String(text || '').trim();
  if (s.length <= max) return s;
  return `${s.slice(0, max - 3)}...`;
}

function extractImdbId(raw) {
  const match = String(raw || '').match(/(tt\d{5,12})/i);
  return match ? match[1].toLowerCase() : '';
}

async function fetchMeta(type, id) {
  const order = type === 'series' ? ['series', 'movie'] : ['movie', 'series'];
  for (const kind of order) {
    try {
      const resp = await fetch(`https://v3-cinemeta.strem.io/meta/${kind}/${encodeURIComponent(id)}.json`, {
        signal: AbortSignal.timeout(4500)
      });
      if (!resp.ok) continue;
      const json = await resp.json();
      if (json?.meta?.name) {
        return { kind, meta: json.meta };
      }
    } catch {
      // try next type
    }
  }
  return { kind: type === 'series' ? 'series' : 'movie', meta: null };
}

export default async function handler(req, res) {
  setCorsHeaders(res, 'GET, OPTIONS');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const reqType = req.query.type === 'series' ? 'series' : 'movie';
  const rawId = Array.isArray(req.query.id) ? req.query.id[0] : req.query.id;
  const imdbId = extractImdbId(rawId);

  if (!imdbId) {
    res.redirect(302, '/');
    return;
  }

  const [seoCfg, metaRes] = await Promise.all([getSeoRuntimeConfig(), fetchMeta(reqType, imdbId)]);
  const SITE_URL = resolvePublicSiteUrl(req, seoCfg);
  const { kind, meta } = metaRes;
  const isSeries = kind === 'series';
  const label = isSeries ? 'Series' : 'Movie';

  const title = meta?.name || `IMDb Title (${imdbId})`;
  const year = String(meta?.year || meta?.releaseInfo || '').slice(0, 4);
  const rating = meta?.imdbRating ? String(meta.imdbRating) : '';
  const runtime = meta?.runtime ? String(meta.runtime) : '';
  const genres = Array.isArray(meta?.genres) ? meta.genres.filter(Boolean).slice(0, 5) : [];
  const synopsis = truncate(
    meta?.description || `Explore & stream ${title} on MINEXUS CINEMA.`,
    230
  );

  const backdrop = `${IMGB}/background/medium/${imdbId}/img`;
  const poster = `${IMGB}/poster/small/${imdbId}/img`;
  const slug = slugify(title);
  const canonicalPath = `/${kind}/${imdbId}${slug ? `-${slug}` : ''}`;
  const canonicalUrl = `${SITE_URL}${canonicalPath}`;
  // Cross-domain bounce DISABLED (owner directive): SEO entry pages
  // redirect within the SAME host only (relative /?watch=... target).
  const targetOrigin = '';
  const redirectTarget = isSeries
    ? `${targetOrigin}/?watch=${encodeURIComponent(imdbId)}&type=series`
    : `${targetOrigin}/?watch=${encodeURIComponent(imdbId)}`;

  const yearSuffix = year ? ` (${year})` : '';
  const pageTitle = `${title}${yearSuffix} — ${label} | MINEXUS CINEMA`;
  const ogTitle = `${title}${yearSuffix} — MINEXUS CINEMA`;
  const keywords = [
    title,
    `${title} release date`,
    isSeries ? `${title} series` : `${title} movie`,
    ...genres,
    'MINEXUS CINEMA',
    'MINEXUS TV'
  ].join(', ');

  const metaBits = [
    year,
    rating ? `⭐ ${rating}/10` : '',
    runtime,
    label
  ].filter(Boolean).join(' • ');

  const ldJson = {
    '@context': 'https://schema.org',
    '@type': isSeries ? 'TVSeries' : 'Movie',
    name: title,
    description: synopsis,
    image: poster,
    ...(year ? { datePublished: year } : {}),
    ...(genres.length ? { genre: genres } : {}),
    ...(rating
      ? {
          aggregateRating: {
            '@type': 'AggregateRating',
            ratingValue: rating,
            bestRating: '10',
            ratingCount: '500'
          }
        }
      : {}),
    potentialAction: {
      '@type': 'WatchAction',
      target: canonicalUrl
    }
  };

  const safeLdJson = JSON.stringify(ldJson).replace(/</g, '\\u003c');
  const genresHtml = genres
    .map((g) => `<span class="genre-pill">${escHtml(g)}</span>`)
    .join('');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="upgrade-insecure-requests">
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover">
<title>${escHtml(pageTitle)}</title>
<meta name="description" content="${escHtml(synopsis)}">
<meta name="keywords" content="${escHtml(keywords)}">
<link rel="canonical" href="${escHtml(canonicalUrl)}">
<meta name="theme-color" content="#07080c">

<meta property="og:type" content="${isSeries ? 'video.tv_show' : 'video.movie'}">
<meta property="og:url" content="${escHtml(canonicalUrl)}">
<meta property="og:title" content="${escHtml(ogTitle)}">
<meta property="og:description" content="${escHtml(synopsis)}">
<meta property="og:image" content="${escHtml(backdrop)}">
<meta property="og:site_name" content="MINEXUS TV">

<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escHtml(title)} — MINEXUS TV">
<meta name="twitter:description" content="${escHtml(synopsis)}">
<meta name="twitter:image" content="${escHtml(poster)}">

<link rel="manifest" href="/manifest.json">
<link rel="icon" type="image/png" sizes="192x192" href="/icons/icon-192.png">
<link rel="apple-touch-icon" href="/icons/icon-192.png">

<script type="application/ld+json">${safeLdJson}</script>

<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{background:#07080c;color:#f0f2f8;font-family:-apple-system,Segoe UI,Roboto,Inter,sans-serif;min-height:100vh}
  .wrap{max-width:900px;margin:0 auto;padding:24px 16px}
  .backdrop{width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:14px;background:#151822}
  .content{display:flex;gap:20px;margin-top:-60px;position:relative;padding:0 16px;flex-wrap:wrap}
  .poster{width:140px;flex-shrink:0;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.5);background:#151822}
  h1{font-size:22px;font-weight:800;margin-bottom:6px}
  .meta-row{font-size:13px;color:#9aa0b4;margin-bottom:12px}
  .genres{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:14px}
  .genre-pill{font-size:11px;background:#161a26;border:1px solid rgba(255,255,255,.08);border-radius:20px;padding:4px 10px;color:#c5c9d6}
  .synopsis{font-size:14px;line-height:1.6;color:#c5c9d6;max-width:640px}
  .watch-btn{display:inline-flex;align-items:center;gap:8px;margin-top:18px;background:#e50914;color:#fff;font-weight:700;padding:12px 22px;border-radius:10px;text-decoration:none;font-size:14px}
  .loading-note{margin-top:20px;font-size:12px;color:#5d637a}
</style>
</head>
<body>
  <div class="wrap">
    <img class="backdrop" src="${escHtml(backdrop)}" alt="${escHtml(title)} backdrop" onerror="this.style.display='none'">
    <div class="content">
      <img class="poster" src="${escHtml(poster)}" alt="${escHtml(title)} poster" onerror="this.style.display='none'">
      <div>
        <h1>${escHtml(title)}</h1>
        <div class="meta-row">${escHtml(metaBits)}</div>
        ${genresHtml ? `<div class="genres">${genresHtml}</div>` : ''}
        <p class="synopsis">${escHtml(synopsis)}</p>
        <a class="watch-btn" href="${escHtml(redirectTarget)}"><span>▶</span> Watch Now on MINEXUS TV</a>
        <p class="loading-note">Loading player…</p>
      </div>
    </div>
  </div>

  <script>
    window.location.replace(${JSON.stringify(redirectTarget)});
  </script>
</body>
</html>`;

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
  res.status(200).send(html);
}
