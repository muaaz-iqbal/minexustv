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

function truncate(text, max = 230) {
  const s = String(text || '').trim();
  if (s.length <= max) return s;
  return `${s.slice(0, max - 3)}...`;
}

function sanitizeId(raw) {
  const s = String(raw || '').trim();
  const match = s.match(/^[a-zA-Z0-9_-]{2,40}$/);
  return match ? match[0] : '';
}

function sanitizeRef(raw) {
  const s = String(raw || '').trim();
  const match = s.match(/^[a-zA-Z0-9_-]{1,32}$/);
  return match ? match[0] : '';
}

function positiveQueryInt(raw) {
  const value = Array.isArray(raw) ? raw[0] : raw;
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : 0;
}

async function fetchMeta(type, id) {
  if (!/^tt\d+$/i.test(id)) return { kind: type, meta: null };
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
      // try next kind
    }
  }
  return { kind: type, meta: null };
}

export default async function handler(req, res) {
  setCorsHeaders(res, 'GET, OPTIONS');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const rawId = Array.isArray(req.query.id) ? req.query.id[0] : req.query.id;
  const id = sanitizeId(rawId);
  if (!id) {
    res.redirect(302, '/');
    return;
  }

  const reqType = req.query.type === 'series' || req.query.type === 'episode' ? 'series' : 'movie';
  const ref = sanitizeRef(Array.isArray(req.query.ref) ? req.query.ref[0] : req.query.ref);
  const season = positiveQueryInt(req.query.season);
  const episode = positiveQueryInt(req.query.episode);

  const [seoCfg, metaRes] = await Promise.all([getSeoRuntimeConfig(), fetchMeta(reqType, id)]);
  const SITE_URL = resolvePublicSiteUrl(req, seoCfg);
  const { kind, meta } = metaRes;
  const isSeries = kind === 'series';

  const title = meta?.name || `Watch on MINEXUS CINEMA (${id})`;
  const year = String(meta?.year || meta?.releaseInfo || '').slice(0, 4);
  const rating = meta?.imdbRating ? String(meta.imdbRating) : '';
  const genres = Array.isArray(meta?.genres) ? meta.genres.filter(Boolean).slice(0, 3) : [];
  const synopsis = truncate(
    meta?.description || `Explore & stream ${title} on MINEXUS CINEMA.`,
    220
  );

  const backdrop = `${IMGB}/background/medium/${encodeURIComponent(id)}/img`;
  const poster = `${IMGB}/poster/medium/${encodeURIComponent(id)}/img`;

  const yearPart = year ? ` (${year})` : '';
  const ogTitle = `${title}${yearPart} — MINEXUS CINEMA`;
  const detailBits = [
    rating ? `⭐ ${rating}/10` : '',
    ...genres
  ].filter(Boolean).join(' • ');
  const ogDescription = detailBits ? `${detailBits} — ${synopsis}` : synopsis;

  const targetParams = new URLSearchParams();
  targetParams.set('watch', id);
  targetParams.set('type', kind);
  if (season || episode) {
    targetParams.set('season', String(season || 1));
    targetParams.set('episode', String(episode || 1));
  }
  if (ref) targetParams.set('ref', ref);
  // Cross-domain bounce DISABLED (owner directive): SEO entry pages
  // redirect within the SAME host only (relative /?watch=... target).
  const targetOrigin = '';
  const redirectTarget = `${targetOrigin}/?${targetParams.toString()}`;

  const shareUrlParams = new URLSearchParams();
  shareUrlParams.set('type', kind);
  if (season || episode) {
    shareUrlParams.set('season', String(season || 1));
    shareUrlParams.set('episode', String(episode || 1));
  }
  if (ref) shareUrlParams.set('ref', ref);
  const canonicalUrl = `${SITE_URL}/watch/${encodeURIComponent(id)}?${shareUrlParams.toString()}`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
<title>${escHtml(ogTitle)}</title>
<meta name="description" content="${escHtml(ogDescription)}">
<meta name="theme-color" content="#07080c">

<meta property="og:type" content="${isSeries ? 'video.tv_show' : 'video.movie'}">
<meta property="og:url" content="${escHtml(canonicalUrl)}">
<meta property="og:title" content="${escHtml(ogTitle)}">
<meta property="og:description" content="${escHtml(ogDescription)}">
<meta property="og:image" content="${escHtml(backdrop)}">
<meta property="og:image:alt" content="${escHtml(title)}">
<meta property="og:site_name" content="MINEXUS TV">

<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escHtml(ogTitle)}">
<meta name="twitter:description" content="${escHtml(ogDescription)}">
<meta name="twitter:image" content="${escHtml(poster)}">

<link rel="manifest" href="/manifest.json">
<link rel="icon" type="image/png" sizes="192x192" href="/icons/icon-192.png">
<link rel="apple-touch-icon" href="/icons/icon-192.png">

<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{background:#07080c;color:#f0f2f8;font-family:-apple-system,Segoe UI,Roboto,Inter,sans-serif;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px}
  .card{max-width:480px;width:100%;background:#11141d;border:1px solid rgba(255,255,255,.08);border-radius:16px;overflow:hidden;text-align:center}
  .card img{width:100%;aspect-ratio:16/9;object-fit:cover;background:#151822;display:block}
  .body{padding:20px}
  h1{font-size:20px;font-weight:800;margin-bottom:8px}
  p{font-size:13px;line-height:1.5;color:#9aa0b4;margin-bottom:16px}
  .btn{display:inline-flex;align-items:center;gap:8px;background:#e50914;color:#fff;font-weight:700;padding:12px 22px;border-radius:10px;text-decoration:none;font-size:14px}
</style>
</head>
<body>
  <div class="card">
    <img src="${escHtml(backdrop)}" alt="${escHtml(title)}" onerror="this.src='${escHtml(poster)}'">
    <div class="body">
      <h1>${escHtml(title)}${escHtml(yearPart)}</h1>
      <p>${escHtml(ogDescription)}</p>
      <a class="btn" href="${escHtml(redirectTarget)}">▶ Watch on MINEXUS TV</a>
    </div>
  </div>
  <script>
    window.location.replace(${JSON.stringify(redirectTarget)});
  </script>
</body>
</html>`;

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=1800, stale-while-revalidate=86400');
  res.status(200).send(html);
}
