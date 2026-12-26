import { getSeoRuntimeConfig, resolvePerTargetCanonical, setCorsHeaders } from '../lib/domain.js';
import { fetchTitleMetadata, parseTitleIdentifier, METAHUB_IMAGE_BASE } from '../lib/metadata.js';
import {
  DEFAULT_PREVIEW_IMAGE,
  cleanPreviewText,
  isSocialCrawlerRequest,
  renderPreviewPage,
  safePreviewImage
} from '../lib/preview-page.js';

function queryValue(raw) {
  return Array.isArray(raw) ? raw[0] : raw;
}

function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

function positiveQueryInt(raw) {
  const number = Number(queryValue(raw));
  return Number.isInteger(number) && number > 0 ? number : 0;
}

export default async function handler(req, res) {
  setCorsHeaders(res, 'GET, OPTIONS');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const rawId = String(queryValue(req.query.id) || '').trim();
  if (!/^[a-zA-Z0-9_-]{2,120}$/.test(rawId)) {
    res.redirect(302, '/');
    return;
  }
  const parsed = parseTitleIdentifier(rawId);
  if (!parsed.imdbId && !parsed.tmdbId) {
    res.redirect(302, '/');
    return;
  }

  const requestedType = queryValue(req.query.type) === 'series' ? 'series' : 'movie';
  const ref = String(queryValue(req.query.ref) || '').trim();
  const safeRef = /^[a-zA-Z0-9_-]{1,32}$/.test(ref) ? ref : '';
  const season = positiveQueryInt(req.query.season) || parsed.season;
  const episode = positiveQueryInt(req.query.episode) || parsed.episode;
  const suppliedTitle = cleanPreviewText(queryValue(req.query.title), 160);
  const suppliedDescription = cleanPreviewText(queryValue(req.query.description || req.query.synopsis), 300);
  const suppliedImage = safePreviewImage(queryValue(req.query.image), '');

  const [seoCfg, metadata] = await Promise.all([
    getSeoRuntimeConfig(),
    fetchTitleMetadata(rawId, requestedType, { season, episode })
  ]);
  const SITE_URL = resolvePerTargetCanonical(req, seoCfg);
  const meta = metadata || {};
  const kind = meta.kind || requestedType;
  const isSeries = kind === 'series';
  const baseTitle = meta.title || suppliedTitle || `Title (${rawId})`;
  const coordinateLabel = isSeries && (season || episode)
    ? ` S${String(season || 1).padStart(2, '0')}:E${String(episode || 1).padStart(2, '0')}`
    : '';
  const title = coordinateLabel && !/S\d{1,2}\s*:?\s*E\d{1,4}/i.test(baseTitle)
    ? `${baseTitle}${coordinateLabel}`
    : baseTitle;
  const year = String(meta.year || '').slice(0, 4);
  const rating = meta.rating ? String(meta.rating) : '';
  const genres = Array.isArray(meta.genres) ? meta.genres.filter(Boolean).slice(0, 5) : [];
  const synopsis = cleanPreviewText(
    meta.description || suppliedDescription || `Explore & stream ${title} on MINEXUS CINEMA.`,
    280
  );

  const canonicalId = parsed.imdbId || parsed.tmdbId || rawId;
  const backdrop = meta.backdrop || meta.image || suppliedImage || (parsed.imdbId
    ? `${METAHUB_IMAGE_BASE}/background/medium/${encodeURIComponent(parsed.imdbId)}/img`
    : DEFAULT_PREVIEW_IMAGE);
  const poster = meta.poster || suppliedImage || (parsed.imdbId
    ? `${METAHUB_IMAGE_BASE}/poster/small/${encodeURIComponent(parsed.imdbId)}/img`
    : backdrop);
  const slug = slugify(title);
  const canonicalPath = `/${kind}/${encodeURIComponent(canonicalId)}${slug ? `-${slug}` : ''}`;
  const canonicalUrl = `${SITE_URL}${canonicalPath}`;

  const targetParams = new URLSearchParams();
  targetParams.set('watch', rawId);
  targetParams.set('type', isSeries ? 'series' : 'movie');
  if (season || episode) {
    targetParams.set('season', String(season || 1));
    targetParams.set('episode', String(episode || 1));
  }
  if (safeRef) targetParams.set('ref', safeRef);
  // Cross-domain bounce DISABLED (owner directive): keep the player on the
  // same host as the server-rendered preview.
  const targetOrigin = '';
  const redirectTarget = `${targetOrigin}/?${targetParams.toString()}`;

  const yearSuffix = year ? ` (${year})` : '';
  const ogTitle = `${title}${yearSuffix} — MINEXUS CINEMA`;
  const ldJson = {
    '@context': 'https://schema.org',
    '@type': isSeries ? 'TVSeries' : 'Movie',
    name: title,
    description: synopsis,
    image: poster,
    ...(year ? { datePublished: year } : {}),
    ...(genres.length ? { genre: genres } : {}),
    ...(rating ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: rating, bestRating: '10' } } : {}),
    potentialAction: { '@type': 'WatchAction', target: canonicalUrl }
  };
  const safeLdJson = JSON.stringify(ldJson).replace(/</g, '\\u003c');
  const html = renderPreviewPage({
    title: ogTitle,
    description: synopsis,
    image: backdrop,
    secondaryImage: poster,
    url: canonicalUrl,
    type: isSeries ? 'video.tv_show' : 'video.movie',
    target: redirectTarget,
    targetLabel: 'Watch Now on MINEXUS TV',
    autoRedirect: !isSocialCrawlerRequest(req)
  }).replace('</head>', `<script type="application/ld+json">${safeLdJson}</script>\n</head>`);

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
  const priorVary = typeof res.getHeader === 'function' ? res.getHeader('Vary') : '';
  res.setHeader('Vary', [priorVary, 'User-Agent'].filter(Boolean).join(', '));
  res.status(200).send(html);
}
