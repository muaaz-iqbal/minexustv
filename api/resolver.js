/* Mizanflix Cinema — Edge Resolver
   ----------------------------------------------------------------------------
   POST /api/resolver   body: { cands: [{ key, server, url }, ...] }
   GET  /api/resolver?cands=<url-encoded JSON array>

   Probes admin-configured DIRECT source patterns (HLS/m3u8, MP4, DASH) behind
   the enabled Firebase streaming servers, in order, from the edge — so the
   browser gets a normalized playable source list for the MIZANFLIX Custom
   Player instead of an embed page. If nothing is playable the response asks
   the client to fall back to the existing embed flow (DRM/CORS-blocked
   sources land there automatically when the browser refuses them).

   Security posture (this endpoint accepts URLs from the public client):
   - candidates are capped (max 8, length-limited), http(s) only, no credentials
   - every hop (incl. redirects, max 3) must pass assertPublicHostname():
     DNS-resolved addresses may never be private/reserved (SSRF guard, blocks
     127.0.0.1, 169.254.169.254, RFC1918, …) and IP literals are refused
   - per-IP rate limit, per-candidate timeout, response bodies capped at 512 KB
   - only manifest/media content types are accepted (never HTML/JSON/SVG) so
     the resolver can never be abused as an open text proxy
---------------------------------------------------------------------------- */
import { checkRateLimit, getClientIp, assertPublicHostname } from '../lib/security.js';

const MAX_CANDIDATES = 8;
const MAX_URL_LEN = 600;
const MAX_SOURCES = 4;
const MAX_REDIRECTS = 3;
const PER_CANDIDATE_TIMEOUT_MS = 5500;
const TOTAL_BUDGET_MS = 15000;
const MAX_SNIFF_BYTES = 262144; // 256 KB — manifests are tiny; mp4 needs only the ftyp box

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const ALLOWED_CONTENT_TYPE_RE =
  /(mpegurl|application\/x-mpegurl|application\/vnd\.apple\.mpegurl|dash\+xml|video\/mp4|video\/webm|application\/octet-stream|text\/plain)/i;
const BLOCKED_CONTENT_TYPE_RE = /(text\/html|application\/json|application\/xml|text\/xml|image\/|text\/css|application\/javascript|text\/javascript)/i;

/** Classify an upstream response as a playable source type (or null). */
export function classifyMedia(contentType, headBuf) {
  const ct = String(contentType || '').toLowerCase();
  if (BLOCKED_CONTENT_TYPE_RE.test(ct)) return null;
  if (/mpegurl/i.test(ct)) return 'hls';
  if (/dash\+xml|mpd/i.test(ct)) return 'dash';
  if (/video\/webm/i.test(ct)) return 'webm';
  if (/video\/mp4/i.test(ct)) return 'mp4';

  // Sniff the body when the content type is generic/missing
  const head = headBuf ? Buffer.from(headBuf).toString('latin1', 0, Math.min(headBuf.length, 4096)) : '';
  if (head.startsWith('#EXTM3U')) return 'hls';
  if (head.includes('<MPD')) return 'dash';
  // WebM uses the EBML header; MP4 uses the ISO-BMFF ftyp box below.
  if (headBuf && headBuf.length >= 4) {
    const ebml = Buffer.from(headBuf).toString('hex', 0, 4);
    if (ebml === '1a45dfa3') return 'webm';
  }
  // ISO-BMFF: bytes 4..8 === 'ftyp'
  if (headBuf && headBuf.length >= 8) {
    const box = Buffer.from(headBuf).toString('latin1', 4, 8);
    if (box === 'ftyp') return 'mp4';
  }
  if (ALLOWED_CONTENT_TYPE_RE.test(ct) && head.startsWith('#EXTM3U')) return 'hls';
  return null;
}

/** Validate + normalize one candidate from the client. */
export function sanitizeCandidate(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const url = typeof raw.url === 'string' ? raw.url.trim() : '';
  if (!url || url.length > MAX_URL_LEN) return null;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (parsed.username || parsed.password) return null; // never fetch with embedded credentials
  const server = String(raw.server || '').slice(0, 60);
  const key = String(raw.key || '').slice(0, 40).replace(/[^a-zA-Z0-9_-]/g, '');
  const quality = String(raw.quality || 'auto').slice(0, 30).toLowerCase();
  const language = String(raw.language || raw.lang || 'auto').slice(0, 40).toLowerCase();
  return { url: parsed.toString(), server, key, quality, language };
}

/** Validate the whole candidate list (array or JSON string from GET). */
export function sanitizeCandidates(raw) {
  let list = raw;
  if (typeof list === 'string') {
    try {
      list = JSON.parse(list);
    } catch {
      return { ok: false, reason: 'cands_not_json' };
    }
  }
  if (!Array.isArray(list) || !list.length) return { ok: false, reason: 'cands_required' };
  if (list.length > MAX_CANDIDATES) return { ok: false, reason: 'too_many_candidates' };
  const out = [];
  for (const item of list) {
    const c = sanitizeCandidate(item);
    if (!c) return { ok: false, reason: 'invalid_candidate' };
    out.push(c);
  }
  return { ok: true, list: out };
}

async function readCapped(body, maxBytes) {
  if (!body) return Buffer.alloc(0);
  const chunks = [];
  let total = 0;
  const reader = typeof body.getReader === 'function' ? body.getReader() : null;
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.length;
        chunks.push(Buffer.from(value));
        if (total >= maxBytes) {
          try { await reader.cancel(); } catch { /* already closed */ }
          break;
        }
      }
    }
  } else {
    // Node <18 fallback (not expected on Vercel, kept for safety)
    const buf = await body;
    total = buf.length;
    chunks.push(Buffer.from(buf).subarray(0, maxBytes));
  }
  return Buffer.concat(chunks).subarray(0, maxBytes);
}

/** GET one candidate with manual, per-hop public-hostname validation. */
export async function probeCandidate(rawUrl) {
  let current;
  try {
    current = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'bad_url' };
  }
  const startedAt = Date.now();
  let hops = 0;

  for (;;) {
    if (Date.now() - startedAt > PER_CANDIDATE_TIMEOUT_MS) return { ok: false, reason: 'timeout' };
    if (current.protocol !== 'https:' && current.protocol !== 'http:') return { ok: false, reason: 'bad_scheme' };
    try {
      await assertPublicHostname(current.hostname); // throws on IP literals / private DNS answers
    } catch (err) {
      return { ok: false, reason: 'blocked_host', detail: String(err && err.message || err) };
    }

    let resp;
    try {
      resp = await fetch(current.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(Math.max(1000, PER_CANDIDATE_TIMEOUT_MS - (Date.now() - startedAt))),
        headers: {
          'User-Agent': UA,
          Accept: 'application/vnd.apple.mpegurl,application/x-mpegurl,application/dash+xml,video/mp4,video/webm,*/*;q=0.5'
        }
      });
    } catch (err) {
      return { ok: false, reason: 'fetch_failed', detail: String(err && err.message || err) };
    }

    if ([301, 302, 303, 307, 308].includes(resp.status)) {
      const loc = resp.headers.get('location');
      try { if (resp.body && typeof resp.body.cancel === 'function') await resp.body.cancel(); } catch { /* noop */ }
      if (!loc || ++hops > MAX_REDIRECTS) return { ok: false, reason: 'too_many_redirects' };
      try {
        current = new URL(loc, current);
      } catch {
        return { ok: false, reason: 'bad_redirect' };
      }
      continue;
    }

    if (!resp.ok && resp.status !== 206) {
      return { ok: false, reason: `http_${resp.status}` };
    }

    const contentType = resp.headers.get('content-type') || '';
    let head;
    try {
      head = await readCapped(resp.body, MAX_SNIFF_BYTES);
    } catch (err) {
      return { ok: false, reason: 'body_read_failed', detail: String(err && err.message || err) };
    }
    const type = classifyMedia(contentType, head);
    if (!type) return { ok: false, reason: 'not_playable_media' };
    return { ok: true, type, finalUrl: current.toString() };
  }
}

function sendJson(res, status, body) {
  res.status(status).json(body);
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  if (req.method !== 'GET' && req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const ip = getClientIp(req);
  const rl = checkRateLimit(ip, 'resolver', 30, 60000);
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(Math.ceil((rl.resetAt - Date.now()) / 1000)));
    sendJson(res, 429, { error: 'Rate limit exceeded' });
    return;
  }

  let rawCands = null;
  if (req.method === 'POST') {
    const body = req.body;
    rawCands = body && typeof body === 'object' ? body.cands : null;
  } else {
    const q = Array.isArray(req.query?.cands) ? req.query.cands[0] : req.query?.cands;
    rawCands = q || null;
  }

  const v = sanitizeCandidates(rawCands);
  if (!v.ok) {
    sendJson(res, 400, { error: v.reason });
    return;
  }

  const sources = [];
  let tried = 0;
  const deadline = Date.now() + TOTAL_BUDGET_MS;
  for (const c of v.list) {
    if (Date.now() > deadline) break;
    tried += 1;
    const r = await probeCandidate(c.url);
    if (r.ok) {
      sources.push({ url: r.finalUrl, type: r.type, server: c.server, key: c.key, quality: c.quality || 'auto', language: c.language || 'auto' });
    }
    if (sources.length >= MAX_SOURCES) break;
  }

  if (!sources.length) {
    // Honest empty result: the client keeps its embed failover chain.
    sendJson(res, 200, { ok: false, embed: true, reason: 'no_playable_source', tried });
    return;
  }
  sendJson(res, 200, { ok: true, embed: false, sources, tried });
}
