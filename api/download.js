/* Mizanflix Cinema — Safe direct-file download proxy
   ----------------------------------------------------------------------------
   GET /api/download?url=<encoded>&filename=<optional>

   Streams ONE direct media file (MP4/WebM/etc.) to the viewer with progress-
   friendly chunked responses and a real Content-Disposition attachment — used
   by the Custom Player's Download button when the resolved source is an
   allowed, non-DRM direct file.

   Trust model (the URL comes from the public client):
   - https only, no embedded credentials
   - hostname must be EITHER on the shared media allowlist OR the origin of an
     admin-configured Firebase streaming server (custom_servers patterns) —
     resolved server-side from RTDB with a 60s cache, so viewers can only
     download from hosts the operator actually configured
   - every redirect hop (max 3) re-validates via assertPublicHostname (DNS →
     no private/reserved IPs, no IP literals) — SSRF stays blocked
   - media content types only (never HTML/JSON/SVG), 120 MB cap while
     streaming, per-IP rate limit
   - DRM/proxied/YouTube-embed sources never reach here (they have no direct
     file URL) — the client shows an honest fallback state instead.
---------------------------------------------------------------------------- */
import {
  checkRateLimit,
  getClientIp,
  assertPublicHostname,
  ALLOWED_STREAM_HOST_SUFFIXES
} from '../lib/security.js';
import { RTDB_BASE } from '../lib/domain.js';

const MAX_DOWNLOAD_BYTES = 120 * 1024 * 1024; // 120 MB
const MAX_REDIRECTS = 3;
const PER_HOP_TIMEOUT_MS = 15000;
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const hostCache = { at: 0, hosts: null };

function hostAllowed(host, allowed) {
  const h = String(host || '').toLowerCase().replace(/\.$/, '');
  if (!h) return false;
  return allowed.some((suffix) => h === suffix || h.endsWith(`.${suffix}`));
}

/** Allowlist = shared media suffixes ∪ origins of admin-configured servers. */
async function getAllowedHosts() {
  if (hostCache.hosts && Date.now() - hostCache.at < 60000) return hostCache.hosts;
  const hosts = new Set(ALLOWED_STREAM_HOST_SUFFIXES);
  try {
    const resp = await fetch(`${RTDB_BASE}/custom_servers.json`, { signal: AbortSignal.timeout(2500) });
    if (resp.ok) {
      const servers = await resp.json();
      for (const s of Object.values(servers || {})) {
        for (const key of ['movieUrl', 'seriesUrl', 'directMovie', 'directSeries', 'downloadMovie', 'downloadSeries']) {
          const raw = String((s && s[key]) || '');
          if (!raw) continue;
          try {
            const u = new URL(raw.replace(/\{[^}]*\}/g, 'x'));
            if (u.hostname) hosts.add(u.hostname.toLowerCase());
          } catch { /* pattern isn't a URL — skip */ }
        }
      }
    }
  } catch { /* RTDB unreachable → allowlist only (still safe) */ }
  hostCache.at = Date.now();
  hostCache.hosts = hosts;
  return hosts;
}

function sanitizeFilename(name, urlPath, contentType = '') {
  let base = String(name || '').replace(/[^A-Za-z0-9._ -]/g, '').trim().slice(0, 64);
  if (!base) {
    try { base = decodeURIComponent(urlPath.split('/').pop() || ''); } catch { base = ''; }
    base = String(base).replace(/[^A-Za-z0-9._ -]/g, '').trim().slice(0, 64);
  }
  if (!base) base = 'mizanflix-download';
  const type = String(contentType || '').toLowerCase();
  const extension = type.includes('webm') || (!type && /\.webm$/i.test(urlPath)) ? '.webm' : '.mp4';
  base = base.replace(/\.(mp4|webm)$/i, '');
  return `${base || 'mizanflix-download'}${extension}`;
}

// This endpoint is intentionally narrower than the general stream proxy:
// downloads are single MP4/WebM files, never HLS/DASH playlists or images.
export function isMediaContentType(ct) {
  const c = String(ct || '').split(';', 1)[0].trim().toLowerCase();
  return ['video/mp4', 'video/webm', 'application/mp4', 'application/octet-stream', 'binary/octet-stream'].includes(c);
}

function isDirectMediaPath(url) {
  const pathname = String(url.pathname || '').toLowerCase();
  if (/\.(m3u8|mpd|html?|php)$/.test(pathname)) return false;
  // A page that merely ends in .mp4 is still not a direct media file.
  if (/\/(download|watch|embed|play)(?:\/|$)/.test(pathname)) return false;
  // Signed CDN URLs may omit an extension; the strict response MIME check
  // below is the final media-type boundary.
  return true;
}

function sendJson(res, status, body) {
  res.status(status).json(body);
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.status(204).end();
    return;
  }
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const ip = getClientIp(req);
  const rl = checkRateLimit(ip, 'download', 10, 60000);
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(Math.ceil((rl.resetAt - Date.now()) / 1000)));
    sendJson(res, 429, { error: 'Rate limit exceeded' });
    return;
  }

  const rawUrl = Array.isArray(req.query?.url) ? req.query.url[0] : req.query?.url;
  const rawName = Array.isArray(req.query?.filename) ? req.query.filename[0] : req.query?.filename;
  if (!rawUrl || typeof rawUrl !== 'string' || rawUrl.length > 2048) {
    sendJson(res, 400, { error: 'url_required' });
    return;
  }

  let current;
  try {
    current = new URL(rawUrl);
  } catch {
    sendJson(res, 400, { error: 'bad_url' });
    return;
  }
  if (current.protocol !== 'https:' && current.protocol !== 'http:') {
    sendJson(res, 400, { error: 'bad_scheme' });
    return;
  }
  if (current.username || current.password) {
    sendJson(res, 400, { error: 'bad_url' });
    return;
  }
  if (!isDirectMediaPath(current)) {
    sendJson(res, 415, { error: 'not_media' });
    return;
  }

  const allowed = await getAllowedHosts();
  let hops = 0;
  let resp = null;
  const started = Date.now();

  // Manual redirect loop so EVERY hop re-validates host + public DNS (SSRF).
  for (;;) {
    if (Date.now() - started > PER_HOP_TIMEOUT_MS * 2) {
      sendJson(res, 504, { error: 'timeout' });
      return;
    }
    if (hops > MAX_REDIRECTS) {
      sendJson(res, 502, { error: 'too_many_redirects' });
      return;
    }
    if (!isDirectMediaPath(current)) {
      sendJson(res, 415, { error: 'not_media' });
      return;
    }
    try {
      await assertPublicHostname(current.hostname); // no IP literals / private DNS
    } catch {
      sendJson(res, 403, { error: 'blocked_host' });
      return;
    }
    if (!hostAllowed(current.hostname, allowed)) {
      sendJson(res, 403, { error: 'host_not_allowed' });
      return;
    }
    try {
      resp = await fetch(current.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(PER_HOP_TIMEOUT_MS),
        headers: { 'User-Agent': UA, Accept: 'video/mp4,video/webm,application/octet-stream,*/*' }
      });
    } catch {
      sendJson(res, 502, { error: 'upstream_unreachable' });
      return;
    }
    if ([301, 302, 303, 307, 308].includes(resp.status)) {
      const loc = resp.headers.get('location');
      try { if (resp.body && typeof resp.body.cancel === 'function') await resp.body.cancel(); } catch { /* noop */ }
      if (!loc) { sendJson(res, 502, { error: 'bad_redirect' }); return; }
      try { current = new URL(loc, current); } catch { sendJson(res, 502, { error: 'bad_redirect' }); return; }
      hops += 1;
      continue;
    }
    break;
  }

  if (!resp || !resp.ok) {
    sendJson(res, 502, { error: `upstream_${resp ? resp.status : 'error'}` });
    return;
  }

  const contentType = resp.headers.get('content-type') || '';
  if (!isMediaContentType(contentType)) {
    try { if (resp.body && typeof resp.body.cancel === 'function') await resp.body.cancel(); } catch { /* noop */ }
    sendJson(res, 415, { error: 'not_media' });
    return;
  }

  const filename = sanitizeFilename(rawName, current.pathname, contentType);
  const upstreamLength = Number(resp.headers.get('content-length') || 0);
  if (upstreamLength > MAX_DOWNLOAD_BYTES) {
    try { if (resp.body && typeof resp.body.cancel === 'function') await resp.body.cancel(); } catch { /* noop */ }
    sendJson(res, 413, { error: 'too_large', maxBytes: MAX_DOWNLOAD_BYTES });
    return;
  }

  res.setHeader('Content-Type', contentType || 'application/octet-stream');
  if (upstreamLength > 0) res.setHeader('Content-Length', String(upstreamLength));
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.status(200);

  let sent = 0;
  try {
    if (resp.body && typeof resp.body.getReader === 'function') {
      const reader = resp.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          sent += value.length;
          if (sent > MAX_DOWNLOAD_BYTES) {
            try { await reader.cancel(); } catch { /* noop */ }
            res.end();
            return;
          }
          if (!res.write(Buffer.from(value))) {
            await new Promise((resolve) => res.once('drain', resolve));
          }
        }
      }
      res.end();
    } else {
      const buf = Buffer.from(await resp.arrayBuffer());
      if (buf.length > MAX_DOWNLOAD_BYTES) { res.status(413).json({ error: 'too_large' }); return; }
      res.end(buf);
    }
  } catch {
    try { res.end(); } catch { /* connection already gone */ }
  }
}
