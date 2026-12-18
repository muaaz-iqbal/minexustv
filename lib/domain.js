const DEFAULT_PRIMARY_DOMAIN = 'https://minexustvs.web.app';
const DEFAULT_BACKEND_ORIGIN = 'https://minexustv.vercel.app';
const RTDB_BASE = 'https://minexustvs-default-rtdb.asia-southeast1.firebasedatabase.app';

let _cachedConfig = null;
let _cachedAt = 0;
const CACHE_TTL_MS = 60 * 1000;

export function normalizeOrigin(raw, fallback = DEFAULT_PRIMARY_DOMAIN) {
  if (!raw || typeof raw !== 'string') return fallback;
  let val = raw.trim().replace(/\/+$/, '');
  if (!val) return fallback;
  if (!/^https?:\/\//i.test(val)) val = `https://${val}`;
  try {
    const u = new URL(val);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return fallback;
    return `https://${u.host}`;
  } catch {
    return fallback;
  }
}

export function setCorsHeaders(res, methods = 'GET, OPTIONS') {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', methods);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Accept-Ranges, Content-Length, Content-Type');
}

export async function getSeoRuntimeConfig(force = false) {
  const now = Date.now();
  if (!force && _cachedConfig && now - _cachedAt < CACHE_TTL_MS) {
    return _cachedConfig;
  }
  try {
    const resp = await fetch(`${RTDB_BASE}/app_config/seo.json`, {
      signal: AbortSignal.timeout(2200)
    });
    if (resp.ok) {
      const data = (await resp.json()) || {};
      _cachedConfig = {
        primaryDomain: normalizeOrigin(data.primaryDomain, DEFAULT_PRIMARY_DOMAIN),
        backendOrigin: normalizeOrigin(data.backendOrigin, DEFAULT_BACKEND_ORIGIN),
        redirectToPrimaryDomain: Boolean(data.redirectToPrimaryDomain),
        gscHtmlFile: String(data.gscHtmlFile || '').trim(),
        extraUrls: String(data.extraUrls || '')
      };
      _cachedAt = now;
      return _cachedConfig;
    }
  } catch {
    // use safe defaults
  }
  return (
    _cachedConfig || {
      primaryDomain: DEFAULT_PRIMARY_DOMAIN,
      backendOrigin: DEFAULT_BACKEND_ORIGIN,
      redirectToPrimaryDomain: false,
      gscHtmlFile: '',
      extraUrls: ''
    }
  );
}

export function resolvePublicSiteUrl(req, seoCfg) {
  const qDomain = Array.isArray(req?.query?.domain) ? req.query.domain[0] : req?.query?.domain;
  if (qDomain) return normalizeOrigin(qDomain, seoCfg?.primaryDomain || DEFAULT_PRIMARY_DOMAIN);
  return normalizeOrigin(seoCfg?.primaryDomain, DEFAULT_PRIMARY_DOMAIN);
}

/**
 * Resolves the exact origin that Google/crawlers MUST see inside host-scoped
 * files like sitemap.xml, robots.txt, and feed.xml (Google Search Console
 * rejects every <loc> whose host does not match the sitemap's own host!).
 * Uses explicit `?domain=` when supplied (e.g. Firebase Hosting build script),
 * otherwise matches the incoming request Host header.
 */
export function resolveSameHostSiteUrl(req, seoCfg) {
  const qDomain = Array.isArray(req?.query?.domain) ? req.query.domain[0] : req?.query?.domain;
  if (qDomain) return normalizeOrigin(qDomain, seoCfg?.primaryDomain || DEFAULT_PRIMARY_DOMAIN);
  const rawHost = String(req?.headers?.['x-forwarded-host'] || req?.headers?.host || '').split(',')[0].trim();
  if (rawHost && !/^localhost(?::\d+)?$/i.test(rawHost) && !/^127\.0\.0\.1(?::\d+)?$/.test(rawHost)) {
    return normalizeOrigin(`https://${rawHost}`, seoCfg?.backendOrigin || DEFAULT_BACKEND_ORIGIN);
  }
  return normalizeOrigin(seoCfg?.primaryDomain, DEFAULT_PRIMARY_DOMAIN);
}

export { DEFAULT_PRIMARY_DOMAIN, DEFAULT_BACKEND_ORIGIN, RTDB_BASE };
