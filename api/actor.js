import { getSeoRuntimeConfig, resolvePerTargetCanonical, setCorsHeaders } from '../lib/domain.js';
import { fetchPersonMetadata } from '../lib/metadata.js';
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

export default async function handler(req, res) {
  setCorsHeaders(res, 'GET, OPTIONS');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const id = String(queryValue(req.query.id) || '').trim();
  if (!/^\d{1,10}$/.test(id)) {
    res.redirect(302, '/actors');
    return;
  }

  const suppliedName = cleanPreviewText(queryValue(req.query.name), 160);
  const suppliedDescription = cleanPreviewText(queryValue(req.query.description || req.query.bio), 300);
  const suppliedImage = safePreviewImage(queryValue(req.query.image), '');
  const [seoCfg, person] = await Promise.all([
    getSeoRuntimeConfig(),
    fetchPersonMetadata(id)
  ]);
  const SITE_URL = resolvePerTargetCanonical(req, seoCfg);
  const name = person?.name || suppliedName || `Actor ${id}`;
  const image = person?.image || suppliedImage || DEFAULT_PREVIEW_IMAGE;
  const description = cleanPreviewText(
    person?.description || suppliedDescription || `${name} — cast, crew and filmography on Mizanflix Cinema.`,
    300
  );
  const title = `${name} — Actor & Filmography | Mizanflix Cinema`;
  const target = `/?actor=${encodeURIComponent(id)}`;
  const canonicalParams = new URLSearchParams();
  if (suppliedName) canonicalParams.set('name', suppliedName);
  if (suppliedDescription) canonicalParams.set('description', suppliedDescription);
  if (suppliedImage) canonicalParams.set('image', suppliedImage);
  const canonicalQuery = canonicalParams.toString();
  const canonicalUrl = `${SITE_URL}/actor/${encodeURIComponent(id)}${canonicalQuery ? `?${canonicalQuery}` : ''}`;

  const html = renderPreviewPage({
    title,
    description,
    image,
    secondaryImage: image,
    url: canonicalUrl,
    type: 'profile',
    target,
    targetLabel: 'View profile on Mizanflix Cinema',
    autoRedirect: !isSocialCrawlerRequest(req)
  });

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=1800, stale-while-revalidate=86400');
  const priorVary = typeof res.getHeader === 'function' ? res.getHeader('Vary') : '';
  res.setHeader('Vary', [priorVary, 'User-Agent'].filter(Boolean).join(', '));
  res.status(200).send(html);
}
