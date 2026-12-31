/* Shared, side-effect-free helpers for authorized direct-media downloads.
   This file is intentionally browser + Node compatible and lives under js/ so
   the Firebase static build can serve it without exposing server-only lib/. */

export const MAX_DIRECT_DOWNLOAD_BYTES = 120 * 1024 * 1024;
export const DEFAULT_DOWNLOAD_SETTINGS = Object.freeze({
  enabled: true,
  deviceDownload: true,
  maxMb: 120,
  quality: 'auto',
  audio: 'auto',
  subtitles: 'off',
  format: 'auto'
});

const QUALITIES = new Set(['auto', '2160', '1080', '720', '480', '360', '2160p', '1080p', '720p', '480p', '360p']);
const FORMATS = new Set(['auto', 'mp4', 'webm']);

function boolValue(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  return value !== false && value !== 'false' && value !== 0 && value !== '0';
}

/** Normalize the small, public admin preference object without throwing. */
export function normalizeDownloadSettings(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const rawMaxMb = input.maxMb != null
    ? Number(input.maxMb)
    : input.maxBytes != null
      ? Number(input.maxBytes) / (1024 * 1024)
      : DEFAULT_DOWNLOAD_SETTINGS.maxMb;
  const maxMb = Number.isFinite(rawMaxMb)
    ? Math.min(120, Math.max(1, Math.round(rawMaxMb)))
    : DEFAULT_DOWNLOAD_SETTINGS.maxMb;
  const quality = String(input.quality || DEFAULT_DOWNLOAD_SETTINGS.quality).trim().toLowerCase();
  const format = String(input.format || DEFAULT_DOWNLOAD_SETTINGS.format).trim().toLowerCase();
  return {
    enabled: boolValue(input.enabled, DEFAULT_DOWNLOAD_SETTINGS.enabled),
    deviceDownload: boolValue(input.deviceDownload, DEFAULT_DOWNLOAD_SETTINGS.deviceDownload),
    maxMb,
    maxBytes: maxMb * 1024 * 1024,
    quality: QUALITIES.has(quality) ? quality : DEFAULT_DOWNLOAD_SETTINGS.quality,
    audio: normalizeLanguage(input.audio ?? input.lang, DEFAULT_DOWNLOAD_SETTINGS.audio),
    subtitles: normalizeLanguage(input.subtitles ?? input.sub, DEFAULT_DOWNLOAD_SETTINGS.subtitles),
    format: FORMATS.has(format) ? format : DEFAULT_DOWNLOAD_SETTINGS.format
  };
}

/** Return a safe BCP-47-ish language code, or the supplied fallback. */
export function normalizeLanguage(value, fallback = '') {
  const raw = String(value ?? '').trim().toLowerCase().replace(/_/g, '-');
  if (!raw) return fallback;
  if (raw === 'auto' || raw === 'off' || raw === 'none') return raw === 'none' ? 'off' : raw;
  return /^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/.test(raw) ? raw : fallback;
}

function isImdbId(value) {
  return /^tt\d{5,12}$/i.test(String(value || ''));
}

function imdbIdValue(value) {
  const text = String(value || '').trim();
  if (isImdbId(text)) return text;
  const match = text.match(/^imdb[-_:](tt\d{5,12})$/i);
  return match ? match[1] : '';
}

function tmdbIdValue(value) {
  const text = String(value || '').trim();
  if (/^\d+$/.test(text)) return text;
  const match = text.match(/^tmdb-(?:(?:movie|tv)-)?(\d+)(?:-|$)/i);
  return match ? match[1] : '';
}

function asItem(item) {
  if (item && typeof item === 'object') return item;
  return { id: item == null ? '' : String(item) };
}

/**
 * Expand an admin direct-media pattern. Only known placeholders are replaced;
 * an unresolved placeholder is rejected instead of producing a broken URL.
 * Supported: {id} {imdb} {tmdb} {s}/{season} {e}/{episode} {quality} {lang}
 * {format} {sub}. Values are URL-encoded and the result must be HTTP(S).
 */
export function expandMediaPattern(pattern, item, options = {}) {
  if (typeof pattern !== 'string' || !pattern.trim()) throw new Error('pattern_required');
  const data = asItem(item);
  const opts = options && typeof options === 'object' ? options : {};
  const settings = normalizeDownloadSettings(opts.settings);
  const rawId = data.id || data.imdbId || data.tmdbId || '';
  const imdb = String(opts.imdb || data.imdbId || imdbIdValue(rawId) || '');
  const tmdb = String(opts.tmdb || tmdbIdValue(data.tmdbId) || tmdbIdValue(rawId) || '');
  const requestedType = String(opts.idType || data.idType || '').toLowerCase();
  const idType = requestedType || (imdb ? 'imdb' : tmdb ? 'tmdb' : 'imdb');
  const chosenId = opts.id || (idType === 'tmdb' ? (tmdb || rawId) : (imdb || tmdb || rawId));
  const season = opts.season ?? opts.s ?? data.season ?? 1;
  const episode = opts.episode ?? opts.e ?? data.episode ?? 1;
  const values = {
    id: chosenId,
    imdb,
    tmdb,
    s: season,
    season,
    e: episode,
    episode,
    quality: opts.quality ?? settings.quality,
    lang: opts.lang ?? opts.audio ?? settings.audio,
    audio: opts.lang ?? opts.audio ?? settings.audio,
    format: opts.format ?? settings.format,
    sub: opts.sub ?? opts.subtitles ?? settings.subtitles,
    subtitles: opts.sub ?? opts.subtitles ?? settings.subtitles
  };
  const expanded = pattern.replace(/\{(id|imdb|tmdb|s|season|e|episode|quality|lang|audio|format|sub|subtitles)\}/gi,
    (_match, key) => encodeURIComponent(String(values[key.toLowerCase()] ?? '')));
  if (/\{[^}]+\}/.test(expanded)) throw new Error('unresolved_placeholder');
  let parsed;
  try { parsed = new URL(expanded); } catch { throw new Error('invalid_url'); }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('invalid_scheme');
  if (parsed.username || parsed.password || !parsed.hostname) throw new Error('invalid_url');
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) throw new Error('invalid_host');
  return parsed.toString();
}

function hashString(value) {
  let hash = 2166136261;
  const text = String(value || '');
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function keyPart(value, fallback = 'unknown') {
  const text = String(value ?? fallback).replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return (text || fallback).slice(0, 60);
}

/** Stable local-library key; different sources/qualities do not overwrite. */
export function makeDownloadId(item, source = {}) {
  const data = asItem(item);
  const series = data.type === 'series' || data.type === 'episode' || data._kind === 'series';
  const base = keyPart(data.id || data.imdbId || data.tmdbId);
  const season = series ? Number(data.season) || 1 : 0;
  const episode = series ? Number(data.episode) || 1 : 0;
  const quality = keyPart(source.quality || 'auto', 'auto').toLowerCase();
  const language = keyPart(source.language || source.lang || 'auto', 'auto').toLowerCase();
  const fingerprint = hashString(source.url || source.key || '');
  return `${base}__${series ? 'series' : 'movie'}__S${season}E${episode}__${quality}__${language}__${fingerprint}`.slice(0, 240);
}

/** The resolver has already verified mp4/webm content; never accept embeds/DRM. */
export function isDirectFileSource(source) {
  if (!source || !['mp4', 'webm'].includes(String(source.type || '').toLowerCase())) return false;
  if (typeof source.url !== 'string' || !source.url) return false;
  try {
    const url = new URL(source.url);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
    if (url.username || url.password || !url.hostname) return false;
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false;
    const pathname = url.pathname.toLowerCase();
    if (/\.(m3u8|mpd|html?|php)$/.test(pathname)) return false;
    // A download/watch page is not a direct media file, even when a caller
    // labels it as mp4 or gives the page a media-looking extension. Signed
    // CDN URLs without an extension remain supported after resolver checks.
    if (/\/(download|watch|embed|play)(?:\/|$)/.test(pathname)) return false;
    return true;
  } catch {
    return false;
  }
}

export function sanitizeDownloadFilename(value, source = {}) {
  let name = String(value || 'mizanflix-video')
    .replace(/[^a-zA-Z0-9._ ()-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  name = name.replace(/^\.+/, '').replace(/\.(mp4|webm)$/i, '');
  if (!name) name = 'mizanflix-video';
  const extension = String(source.type || '').toLowerCase() === 'webm' ? '.webm' : '.mp4';
  return `${name}${extension}`;
}

/** Same-origin safe proxy path used by both device and IndexedDB downloads. */
export function buildDownloadPath(source, filename) {
  if (!isDirectFileSource(source)) return null;
  const params = new URLSearchParams({
    url: source.url,
    filename: sanitizeDownloadFilename(filename, source)
  });
  return `/api/download?${params.toString()}`;
}

export function formatBytes(value) {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
