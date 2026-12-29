import { getSeoRuntimeConfig, resolvePerTargetCanonical, setCorsHeaders } from '../lib/domain.js';
import {
  DEFAULT_PREVIEW_IMAGE,
  cleanPreviewText,
  isSocialCrawlerRequest,
  renderPreviewPage,
  safePreviewImage
} from '../lib/preview-page.js';

const KINDS = new Set(['live', 'music', 'video', 'ayat', 'watchlist']);
const TARGET_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'saavn.com',
  'www.saavn.com',
  'jiosaavn.com',
  'www.jiosaavn.com'
]);

function queryValue(raw) {
  return Array.isArray(raw) ? raw[0] : raw;
}

function safeTarget(raw, fallback = '/') {
  const value = String(queryValue(raw) || '').trim();
  if (!value) return fallback;
  // Relative targets stay on the current host and can never become an
  // open-redirect endpoint. External targets are only explicit media-provider
  // links; app destinations remain relative to avoid cross-host bounces.
  if (value.startsWith('/') && !value.startsWith('//') && !value.includes('\\') && !/[\u0000-\u001f]/.test(value)) {
    return value.slice(0, 1200);
  }
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && TARGET_HOSTS.has(url.hostname.toLowerCase())) return url.toString().slice(0, 1200);
  } catch {
    // use the safe fallback
  }
  return fallback;
}

export default async function handler(req, res) {
  setCorsHeaders(res, 'GET, OPTIONS');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const kind = String(queryValue(req.query.kind) || '').toLowerCase();
  const id = String(queryValue(req.query.id) || '').trim();
  if (!KINDS.has(kind) || !/^[a-zA-Z0-9_.:-]{1,120}$/.test(id)) {
    res.redirect(302, '/');
    return;
  }

  const suppliedTitle = cleanPreviewText(queryValue(req.query.title), 160);
  const suppliedDescription = cleanPreviewText(queryValue(req.query.description), 300);
  const suppliedImage = safePreviewImage(queryValue(req.query.image), '');
  const target = safeTarget(req.query.target, kind === 'music' ? '/music' : kind === 'video' ? '/media' : '/');
  const [seoCfg] = await Promise.all([getSeoRuntimeConfig()]);
  const SITE_URL = resolvePerTargetCanonical(req, seoCfg);

  const labels = {
    live: 'Live TV',
    music: 'Mizanflix Music',
    video: 'Mizanflix Theater',
    ayat: 'Quran ayat',
    watchlist: 'My Mizanflix Watchlist'
  };
  const title = suppliedTitle || `${labels[kind]} • ${id}`;
  const description = suppliedDescription || `${title} — watch, listen and explore on Mizanflix Cinema.`;
  const videoImage = kind === 'video' && !suppliedImage ? `https://i.ytimg.com/vi/${encodeURIComponent(id)}/hqdefault.jpg` : '';
  const image = suppliedImage || videoImage || DEFAULT_PREVIEW_IMAGE;
  const canonicalParams = new URLSearchParams();
  canonicalParams.set('title', title);
  canonicalParams.set('description', description);
  canonicalParams.set('image', image);
  canonicalParams.set('target', target);
  const canonicalUrl = `${SITE_URL}/share/${encodeURIComponent(kind)}/${encodeURIComponent(id)}?${canonicalParams.toString()}`;

  // Crawlers receive the metadata page; normal visitors retain the original
  // destination behavior. Every external target is allow-listed above.
  const html = renderPreviewPage({
    title: `${title} — Mizanflix Cinema`,
    description,
    image,
    secondaryImage: image,
    url: canonicalUrl,
    type: kind === 'video' ? 'video.other' : 'website',
    target,
    targetLabel: kind === 'music' ? 'Listen now' : kind === 'video' ? 'Open video' : 'Open on Mizanflix Cinema',
    autoRedirect: !isSocialCrawlerRequest(req)
  });

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=1800, stale-while-revalidate=86400');
  const priorVary = typeof res.getHeader === 'function' ? res.getHeader('Vary') : '';
  res.setHeader('Vary', [priorVary, 'User-Agent'].filter(Boolean).join(', '));
  res.status(200).send(html);
}
