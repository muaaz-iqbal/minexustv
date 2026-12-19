import dns from 'node:dns/promises';
import net from 'node:net';

export const ALLOWED_STREAM_HOST_SUFFIXES = [
  'saavncdn.com',
  'jiosaavn.com',
  'saavn.com',
  'jio.com',
  'googlevideo.com',
  'ytimg.com',
  'ggpht.com',
  'kavin.rocks',
  'adminforge.de',
  'private.coffee',
  'nadeko.net',
  'yewtu.be',
  'images.metahub.space',
  'image.tmdb.org'
];

export const SAFE_MEDIA_CONTENT_TYPES = [
  'audio/',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
  'video/mp4',
  'video/webm',
  'application/vnd.apple.mpegurl',
  'application/x-mpegurl',
  'application/octet-stream'
];

export const MAX_REDIRECT_HOPS = 3;
export const MAX_MEDIA_BYTES = 32 * 1024 * 1024; // 32 MB safety cap

/**
 * Checks if an IPv4 or IPv6 address belongs to a private, loopback, link-local,
 * carrier-grade NAT, metadata, multicast, or unspecified range.
 */
export function isPrivateOrReservedIp(rawIp) {
  if (!rawIp || typeof rawIp !== 'string') return true;
  let ip = rawIp.trim().toLowerCase();

  // Strip IPv6 zone index if present
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx !== -1) ip = ip.slice(0, zoneIdx);

  // Handle IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
  if (ip.startsWith('::ffff:')) {
    const tail = ip.slice(7);
    if (net.isIPv4(tail)) {
      ip = tail;
    } else {
      const hexParts = tail.split(':');
      if (hexParts.length === 2) {
        const hi = parseInt(hexParts[0], 16);
        const lo = parseInt(hexParts[1], 16);
        if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
          ip = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
        }
      }
    }
  }

  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0) return true;                          // 0.0.0.0/8 (this network)
    if (a === 10) return true;                         // 10.0.0.0/8 (RFC1918)
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
    if (a === 127) return true;                        // 127.0.0.0/8 (loopback)
    if (a === 169 && b === 254) return true;           // 169.254.0.0/16 (link-local / cloud metadata)
    if (a === 172 && b >= 16 && b <= 31) return true;  // 172.16.0.0/12 (RFC1918)
    if (a === 192 && b === 0 && parts[2] === 0) return true;
    if (a === 192 && b === 0 && parts[2] === 2) return true; // TEST-NET-1
    if (a === 192 && b === 168) return true;           // 192.168.0.0/16 (RFC1918)
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
    if (a >= 224) return true;                         // multicast & reserved
    return false;
  }

  if (net.isIPv6(ip)) {
    if (ip === '::' || ip === '::1') return true;      // unspecified / loopback
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // Unique Local (fc00::/7)
    if (/^fe[89ab]/i.test(ip)) return true;            // Link-Local (fe80::/10)
    if (ip.startsWith('ff')) return true;              // Multicast (ff00::/8)
    if (ip.startsWith('2001:db8:')) return true;       // Documentation
    return false;
  }

  return true;
}

/**
 * Validates that a URL uses https/http, has no credentials or raw IP host,
 * and matches the strict allowed suffix list.
 */
export function parseAllowedStreamUrl(raw, allowedSuffixes = ALLOWED_STREAM_HOST_SUFFIXES) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length > 2048) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
    if (!host || net.isIP(host)) return null; // Never allow direct IP literals
    if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return null;
    const allowed = allowedSuffixes.some(
      (suffix) => host === suffix || host.endsWith(`.${suffix}`)
    );
    if (!allowed) return null;
    if (parsed.port && parsed.port !== '443' && parsed.port !== '80') return null;
    parsed.protocol = 'https:';
    if (parsed.port === '80') parsed.port = '';
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Resolves DNS records for `hostname` and rejects if ANY resolved IP is private/reserved.
 */
export async function assertPublicHostname(hostname, lookupFn = dns.lookup) {
  const host = String(hostname || '').trim().toLowerCase().replace(/\.$/, '');
  if (!host || net.isIP(host)) {
    throw new Error('Direct IP literals are not allowed');
  }
  const records = await lookupFn(host, { all: true, verbatim: true });
  if (!Array.isArray(records) || records.length === 0) {
    throw new Error('Hostname failed DNS resolution');
  }
  for (const rec of records) {
    if (!rec?.address || isPrivateOrReservedIp(rec.address)) {
      throw new Error(`Blocked non-public resolved IP for ${host}`);
    }
  }
  return records.map((r) => r.address);
}

/**
 * Checks whether an upstream Content-Type is safe to stream through the media proxy.
 * Explicitly blocks HTML, SVG, JS, XML, etc. to prevent reflected XSS / open-proxy abuse.
 */
export function isSafeMediaContentType(rawContentType) {
  if (!rawContentType || typeof rawContentType !== 'string') return false;
  const ct = rawContentType.split(';')[0].trim().toLowerCase();
  if (!ct) return false;
  if (ct.includes('html') || ct.includes('svg') || ct.includes('javascript') || ct.includes('xml')) {
    return false;
  }
  return SAFE_MEDIA_CONTENT_TYPES.some((prefix) =>
    prefix.endsWith('/') ? ct.startsWith(prefix) : ct === prefix
  );
}

/**
 * Follows up to MAX_REDIRECT_HOPS manually, re-validating EVERY redirect target
 * against the allowlist AND DNS public-IP rules before issuing the next fetch.
 */
export async function fetchWithSafeRedirects(initialUrl, options = {}, deps = {}) {
  const fetchFn = deps.fetch || globalThis.fetch;
  const lookupFn = deps.lookup || dns.lookup;
  const allowedSuffixes = deps.allowedSuffixes || ALLOWED_STREAM_HOST_SUFFIXES;
  const maxHops = Number.isInteger(deps.maxHops) ? deps.maxHops : MAX_REDIRECT_HOPS;

  let currentUrl = parseAllowedStreamUrl(initialUrl, allowedSuffixes);
  if (!currentUrl) {
    throw new Error('Initial URL is not on the media allowlist');
  }

  for (let hop = 0; hop <= maxHops; hop++) {
    const parsed = new URL(currentUrl);
    await assertPublicHostname(parsed.hostname, lookupFn);

    const resp = await fetchFn(currentUrl, {
      ...options,
      redirect: 'manual'
    });

    if (resp.status >= 300 && resp.status < 400) {
      const location = resp.headers?.get?.('location');
      if (!location) {
        throw new Error(`Redirect response (${resp.status}) missing Location header`);
      }
      if (hop === maxHops) {
        throw new Error('Too many redirect hops');
      }
      const resolvedNext = new URL(location, currentUrl).toString();
      const validatedNext = parseAllowedStreamUrl(resolvedNext, allowedSuffixes);
      if (!validatedNext) {
        throw new Error('Redirect target blocked by allowlist');
      }
      currentUrl = validatedNext;
      continue;
    }

    return { response: resp, finalUrl: currentUrl, hops: hop };
  }

  throw new Error('Too many redirect hops');
}

/**
 * Lightweight sliding-window per-IP rate limiter for serverless warm instances.
 */
const _rateBuckets = new Map();

export function checkRateLimit(clientKey, bucket = 'default', maxRequests = 60, windowMs = 60000) {
  const now = Date.now();
  const key = `${bucket}:${String(clientKey || 'unknown').slice(0, 64)}`;
  let entry = _rateBuckets.get(key);
  if (!entry || now >= entry.resetAt) {
    entry = { count: 0, resetAt: now + windowMs };
    _rateBuckets.set(key, entry);
  }
  entry.count += 1;

  // Periodic map cap to prevent unbounded memory growth
  if (_rateBuckets.size > 2000) {
    for (const [k, v] of _rateBuckets.entries()) {
      if (now >= v.resetAt) _rateBuckets.delete(k);
    }
  }

  return {
    allowed: entry.count <= maxRequests,
    remaining: Math.max(0, maxRequests - entry.count),
    resetAt: entry.resetAt
  };
}

export function getClientIp(req) {
  const xff = req?.headers?.['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return req?.socket?.remoteAddress || 'unknown';
}

/**
 * Strict safe HTTP(S) URL validator for user/admin-entered URLs (channels, banners,
 * release source links) — blocks javascript:, data:, vbscript:, file:, and internal hosts.
 */
export function isSafePublicHttpUrl(raw) {
  if (!raw || typeof raw !== 'string') return false;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    if (u.username || u.password) return false;
    const h = u.hostname.toLowerCase();
    if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return false;
    if (net.isIP(h) && isPrivateOrReservedIp(h)) return false;
    return true;
  } catch {
    return false;
  }
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
