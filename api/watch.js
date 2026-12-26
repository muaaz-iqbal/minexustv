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

function sanitizeId(raw) {
  const value = String(raw || '').trim();
  return /^[a-zA-Z0-9_-]{2,120}$/.test(value) ? value : '';
}

function sanitizeRef(raw) {
  const value = String(raw || '').trim();
  return /^[a-zA-Z0-9_-]{1,32}$/.test(value) ? value : '';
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

  const id = sanitizeId(queryValue(req.query.id));
  if (!id) {
    res.redirect(302, '/');
    return;
  }

  const rawType = String(queryValue(req.query.type) || '').toLowerCase();
  const requestedType = rawType === 'series' || rawType === 'episode' ? rawType : 'movie';
  const ref = sanitizeRef(queryValue(req.query.ref));
  const parsed = parseTitleIdentifier(id);
  const season = positiveQueryInt(req.query.season) || parsed.season;
  const episode = positiveQueryInt(req.query.episode) || parsed.episode;
  const suppliedTitle = cleanPreviewText(queryValue(req.query.title), 160);
  const suppliedDescription = cleanPreviewText(queryValue(req.query.description || req.query.synopsis), 300);
  const suppliedImage = safePreviewImage(queryValue(req.query.image), '');

  const [seoCfg, metadata] = await Promise.all([
    getSeoRuntimeConfig(),
    fetchTitleMetadata(id, requestedType, { season, episode })
  ]);
  const SITE_URL = resolvePerTargetCanonical(req, seoCfg);
  const meta = metadata || {};
  const kind = meta.kind || (requestedType === 'movie' ? 'movie' : 'series');
  const isSeries = kind === 'series';
  const baseTitle = meta.title || suppliedTitle || `Watch on MINEXUS CINEMA (${id})`;
  const coordinateLabel = isSeries && (season || episode)
    ? ` S${String(season || 1).padStart(2, '0')}:E${String(episode || 1).padStart(2, '0')}`
    : '';
  const title = coordinateLabel && !/S\d{1,2}\s*:?\s*E\d{1,4}/i.test(baseTitle)
    ? `${baseTitle}${coordinateLabel}`
    : baseTitle;
  const year = String(meta.year || '').slice(0, 4);
  const rating = meta.rating ? String(meta.rating) : '';
  const genres = Array.isArray(meta.genres) ? meta.genres.filter(Boolean).slice(0, 3) : [];
  const synopsis = cleanPreviewText(
    meta.description || suppliedDescription || `Explore & stream ${title} on MINEXUS CINEMA.`,
    280
  );

  const imdbFallback = parsed.imdbId
    ? `${METAHUB_IMAGE_BASE}/background/medium/${encodeURIComponent(parsed.imdbId)}/img`
    : DEFAULT_PREVIEW_IMAGE;
  const posterFallback = parsed.imdbId
    ? `${METAHUB_IMAGE_BASE}/poster/medium/${encodeURIComponent(parsed.imdbId)}/img`
    : imdbFallback;
  const backdrop = meta.backdrop || meta.image || suppliedImage || imdbFallback;
  const poster = meta.poster || suppliedImage || posterFallback;
  const image = backdrop || poster;

  const yearPart = year ? ` (${year})` : '';
  const ogTitle = `${title}${yearPart} — MINEXUS CINEMA`;
  const detailBits = [
    rating ? `⭐ ${rating}/10` : '',
    ...genres
  ].filter(Boolean).join(' • ');
  const ogDescription = detailBits ? `${detailBits} — ${synopsis}` : synopsis;

  // Keep the player's existing deep-link contract: the original id, type,
  // season/episode coordinates and referral code survive the preview bounce.
  const targetParams = new URLSearchParams();
  targetParams.set('watch', id);
  targetParams.set('type', isSeries ? 'series' : 'movie');
  if (season || episode) {
    targetParams.set('season', String(season || 1));
    targetParams.set('episode', String(episode || 1));
  }
  if (ref) targetParams.set('ref', ref);
  // Cross-domain bounce DISABLED (owner directive): the preview and player
  // stay on the same host; only the path/query change.
  const targetOrigin = '';
  const redirectTarget = `${targetOrigin}/?${targetParams.toString()}`;

  const shareUrlParams = new URLSearchParams();
  shareUrlParams.set('type', isSeries ? 'series' : 'movie');
  if (season || episode) {
    shareUrlParams.set('season', String(season || 1));
    shareUrlParams.set('episode', String(episode || 1));
  }
  if (ref) shareUrlParams.set('ref', ref);
  // These are fallbacks for TMDB-native items when a provider is unavailable;
  // normal IMDb share URLs remain unchanged.
  if (suppliedTitle) shareUrlParams.set('title', suppliedTitle);
  if (suppliedDescription) shareUrlParams.set('description', suppliedDescription);
  if (suppliedImage) shareUrlParams.set('image', suppliedImage);
  const canonicalUrl = `${SITE_URL}/watch/${encodeURIComponent(id)}?${shareUrlParams.toString()}`;

  const html = renderPreviewPage({
    title: ogTitle,
    description: ogDescription,
    image,
    secondaryImage: poster,
    url: canonicalUrl,
    type: isSeries ? 'video.tv_show' : 'video.movie',
    target: redirectTarget,
    targetLabel: 'Watch on MINEXUS TV',
    // Crawlers get the metadata page, while a normal visitor goes straight
    // to the same-host player deep link as before.
    autoRedirect: !isSocialCrawlerRequest(req)
  });

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=1800, stale-while-revalidate=86400');
  const priorVary = typeof res.getHeader === 'function' ? res.getHeader('Vary') : '';
  res.setHeader('Vary', [priorVary, 'User-Agent'].filter(Boolean).join(', '));
  res.status(200).send(html);
}
