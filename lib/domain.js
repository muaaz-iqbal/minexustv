const DEFAULT_PRIMARY_DOMAIN = 'https://minexustvs.web.app';
const DEFAULT_BACKEND_ORIGIN = 'https://mizanflix.vercel.app';
// The Vercel project was renamed minexustv -> mizanflix (2026-12). Any stale
// app_config/seo.backendOrigin still pointing at the retired host is rewritten
// to the current backend, so a saved RTDB value can never break /api/* calls.
const LEGACY_BACKEND_ORIGINS = ['https://minexustv.vercel.app'];
const RTDB_BASE = 'https://minexustvs-default-rtdb.asia-southeast1.firebasedatabase.app';

/**
 * BOTH production deployments are intentional and permanently valid
 * (owner directive 2026-12, reaffirmed in the Mizanora Org upgrade brief):
 *   - https://minexustvs.web.app    Firebase Hosting (frontend CDN)
 *   - https://mizanflix.vercel.app  Vercel (frontend + /api/* edge backend)
 * Neither host may redirect to the other. Canonical resolution is therefore
 * PER-TARGET: a page served from the Vercel host canonicalizes to itself,
 * a page served from Firebase canonicalizes to itself. These two origins
 * (and only these) must also be present in Firebase Console -> Authentication
 * -> Authorized domains and in the CORS allow-list below. See
 * docs/MULTI_DOMAIN.md for the console checklist (code cannot set Firebase
 * Authorized Domains — that toggle lives in the Firebase Console only).
 */
export const PRODUCTION_HOSTS = ['minexustvs.web.app', 'mizanflix.vercel.app'];
export const PRODUCTION_ORIGINS = PRODUCTION_HOSTS.map((h) => `https://${h}`);

export function isProductionHost(host) {
  const h = String(host || '').toLowerCase().split(':')[0].trim();
  return PRODUCTION_HOSTS.includes(h);
}

/**
 * Per-target canonical origin for the CURRENT request host:
 *  - explicit ?domain= wins (build scripts / sitemap generation)
 *  - a recognized production host canonicalizes to ITSELF (both valid)
 *  - preview/localhost/unknown hosts fall back to the configured primary
 */
export function resolvePerTargetCanonical(req, seoCfg) {
  const qDomain = Array.isArray(req?.query?.domain) ? req.query.domain[0] : req?.query?.domain;
  if (qDomain) return normalizeOrigin(qDomain, seoCfg?.primaryDomain || DEFAULT_PRIMARY_DOMAIN);
  const rawHost = String(req?.headers?.['x-forwarded-host'] || req?.headers?.host || '').split(',')[0].trim();
  if (isProductionHost(rawHost)) return `https://${rawHost.split(':')[0].toLowerCase()}`;
  return normalizeOrigin(seoCfg?.primaryDomain, DEFAULT_PRIMARY_DOMAIN);
}

/** True when Origin (exact origin string) is one of the two production
 *  deployments or a localhost dev origin. Used by the CORS allow-list. */
export function isAllowedCorsOrigin(origin) {
  const o = String(origin || '').trim().replace(/\/+$/, '');
  if (!o) return true; // non-browser clients send no Origin; allow (no ACAO needed)
  if (PRODUCTION_ORIGINS.includes(o)) return true;
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(o);
}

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

export function setCorsHeaders(reqOrRes, resOrMethods, maybeMethods) {
  // Back-compat: setCorsHeaders(res, methods) AND the hardened
  // setCorsHeaders(req, res, methods) both work. The public JSON APIs carry
  // no credentials, so '*' remains acceptable for anonymous fetch() — but
  // when an explicit allowed production Origin is present we echo that
  // exact origin (and Vary: Origin), which is the configuration Firebase
  // Auth's Authorized Domains + these APIs are meant to share. Unknown
  // cross-site origins still receive the public '*' response because every
  // endpoint here serves public, non-credentialed data; the allow-list is
  // exported (isAllowedCorsOrigin) for any future credentialed endpoint.
  const hasReq = reqOrRes && typeof reqOrRes === 'object' && ('headers' in reqOrRes || 'query' in reqOrRes);
  const res = hasReq ? resOrMethods : reqOrRes;
  const methods = hasReq ? (maybeMethods || 'GET, OPTIONS') : (resOrMethods || 'GET, OPTIONS');
  if (!res || typeof res.setHeader !== 'function') return;
  const origin = hasReq ? String(reqOrRes.headers?.origin || reqOrRes.headers?.Origin || '') : '';
  if (origin && isAllowedCorsOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Methods', methods);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range, Authorization');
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
        backendOrigin: normalizeBackendOrigin(data.backendOrigin),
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
    return normalizeOrigin(`https://${rawHost}`, normalizeBackendOrigin(seoCfg?.backendOrigin));
  }
  return normalizeOrigin(seoCfg?.primaryDomain, DEFAULT_PRIMARY_DOMAIN);
}

export function normalizeBackendOrigin(raw) {
  const origin = normalizeOrigin(raw, DEFAULT_BACKEND_ORIGIN);
  return LEGACY_BACKEND_ORIGINS.includes(origin) ? DEFAULT_BACKEND_ORIGIN : origin;
}

export { DEFAULT_PRIMARY_DOMAIN, DEFAULT_BACKEND_ORIGIN, RTDB_BASE };
