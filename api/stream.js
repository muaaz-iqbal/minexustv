import { Readable, Transform } from 'node:stream';
import {
  MAX_MEDIA_BYTES,
  checkRateLimit,
  fetchWithSafeRedirects,
  getClientIp,
  isSafeMediaContentType,
  parseAllowedStreamUrl
} from '../lib/security.js';

const SAFE_RANGE_REGEX = /^bytes=\d*-\d*(?:,\s*\d*-\d*){0,2}$/;

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Accept-Ranges, Content-Length, Content-Type');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  // Per-IP burst rate limit (120 media requests / minute)
  const ip = getClientIp(req);
  const rl = checkRateLimit(ip, 'stream', 120, 60000);
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(Math.ceil((rl.resetAt - Date.now()) / 1000)));
    res.status(429).json({ error: 'Rate limit exceeded' });
    return;
  }

  const rawUrl = Array.isArray(req.query.url) ? req.query.url[0] : req.query.url;
  const targetUrl = parseAllowedStreamUrl(rawUrl);
  if (!targetUrl) {
    res.status(400).json({ error: 'Invalid or disallowed upstream URL' });
    return;
  }

  const parsedHost = new URL(targetUrl).hostname.toLowerCase();
  const isYtHost =
    parsedHost.endsWith('googlevideo.com') ||
    parsedHost.endsWith('ytimg.com') ||
    parsedHost.endsWith('ggpht.com');
  const isTmdbHost = parsedHost === 'image.tmdb.org' || parsedHost.endsWith('.image.tmdb.org');
  const referer = isYtHost
    ? 'https://www.youtube.com/'
    : isTmdbHost
      ? 'https://www.themoviedb.org/'
      : 'https://www.jiosaavn.com/';

  const upstreamHeaders = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    Accept: 'audio/*,image/*,video/mp4,*/*;q=0.5',
    Referer: referer
  };

  if (typeof req.headers.range === 'string' && SAFE_RANGE_REGEX.test(req.headers.range.trim())) {
    upstreamHeaders.Range = req.headers.range.trim();
  }

  try {
    const { response: upstream } = await fetchWithSafeRedirects(targetUrl, {
      method: req.method,
      headers: upstreamHeaders,
      signal: AbortSignal.timeout(20000)
    });

    if (!upstream.ok && upstream.status !== 206) {
      res.status(upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502).end();
      return;
    }

    const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
    if (!isSafeMediaContentType(contentType)) {
      res.status(415).json({ error: 'Disallowed upstream media content type' });
      return;
    }

    const contentLengthHeader = upstream.headers.get('content-length');
    if (contentLengthHeader) {
      const parsedLen = Number(contentLengthHeader);
      if (Number.isFinite(parsedLen) && parsedLen > MAX_MEDIA_BYTES) {
        res.status(413).json({ error: 'Media exceeds proxy size limit' });
        return;
      }
    }

    const contentRange = upstream.headers.get('content-range');
    const acceptRanges = upstream.headers.get('accept-ranges') || 'bytes';
    const isImage = contentType.toLowerCase().startsWith('image/');

    res.status(upstream.status);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Accept-Ranges', acceptRanges);
    res.setHeader('Cache-Control', isImage ? 'public, max-age=86400, s-maxage=86400' : 'public, max-age=3600');
    if (contentLengthHeader) res.setHeader('Content-Length', contentLengthHeader);
    if (contentRange) res.setHeader('Content-Range', contentRange);

    if (req.method === 'HEAD' || !upstream.body) {
      res.end();
      return;
    }

    let transferred = 0;
    const sizeLimiter = new Transform({
      transform(chunk, _enc, cb) {
        transferred += chunk.length;
        if (transferred > MAX_MEDIA_BYTES) {
          cb(new Error('Stream exceeded MAX_MEDIA_BYTES'));
          return;
        }
        cb(null, chunk);
      }
    });

    const nodeStream = Readable.fromWeb(upstream.body);
    const cleanup = () => {
      nodeStream.destroy();
      sizeLimiter.destroy();
      if (!res.writableEnded) res.end();
    };
    nodeStream.on('error', cleanup);
    sizeLimiter.on('error', cleanup);
    nodeStream.pipe(sizeLimiter).pipe(res);
  } catch (err) {
    const msg = String(err?.message || '');
    const isBlocked = /allowlist|non-public|redirect|IP/i.test(msg);
    if (!res.headersSent) {
      res.status(isBlocked ? 403 : 502).json({
        error: isBlocked ? 'Upstream media target blocked by security policy' : 'Upstream media stream failed'
      });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
}
