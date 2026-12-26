import { RTDB_BASE } from './domain.js';
import { safePreviewImage } from './preview-page.js';

const TMDB_BASE = 'https://api.themoviedb.org/3';
const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p';
const CINEMETA_BASE = 'https://v3-cinemeta.strem.io/meta';
const METAHUB_IMAGE_BASE = 'https://images.metahub.space';

let keyCache = { key: '', loadedAt: 0 };

export async function fetchMetadataJson(url, timeoutMs = 3500) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

/** Resolve the server-side key without ever returning it to a browser. */
export async function resolveMetadataTmdbKey(force = false) {
  const envKey = String(process.env.TMDB_API_KEY || '').trim();
  if (envKey) return envKey;
  const now = Date.now();
  if (!force && keyCache.key && now - keyCache.loadedAt < 60000) return keyCache.key;
  const stored = await fetchMetadataJson(`${RTDB_BASE}/app_config/tmdb_api_key.json`, 2200);
  let key = typeof stored === 'string' ? stored.trim() : '';
  if (!key) {
    // Older deployments stored the same key inside app_config.json. Keep the
    // legacy fallback without ever exposing it in a response.
    const appConfig = await fetchMetadataJson(`${RTDB_BASE}/app_config.json`, 2200);
    key = typeof appConfig?.tmdb_api_key === 'string' ? appConfig.tmdb_api_key.trim() : '';
  }
  keyCache = { key, loadedAt: now };
  return key;
}

/**
 * Accept the IDs already used by the player: IMDb ids (including slugs),
 * tmdb-123, tmdb-tv-123, and tmdb-tv-123-S01E195.
 */
export function parseTitleIdentifier(raw) {
  const value = String(raw || '').trim();
  const imdbMatch = value.match(/tt\d{5,12}/i);
  const tmdbMatch = value.match(/^tmdb-(?:(tv|movie)-)?(\d+)(?:-S(\d{1,2})E(\d{1,4}))?(?:-|$)/i);
  const numericMatch = /^\d{1,10}$/.test(value) ? value : '';
  const episodeMatch = value.match(/-S(\d{1,2})E(\d{1,4})(?:-|$)/i);
  return {
    imdbId: imdbMatch ? imdbMatch[0].toLowerCase() : '',
    tmdbId: tmdbMatch ? tmdbMatch[2] : (numericMatch || ''),
    tmdbKind: tmdbMatch && tmdbMatch[1] ? (tmdbMatch[1].toLowerCase() === 'tv' ? 'series' : 'movie') : '',
    season: tmdbMatch && tmdbMatch[3] ? Number(tmdbMatch[3]) : (episodeMatch ? Number(episodeMatch[1]) : 0),
    episode: tmdbMatch && tmdbMatch[4] ? Number(tmdbMatch[4]) : (episodeMatch ? Number(episodeMatch[2]) : 0)
  };
}

function absoluteImage(value, fallback = '') {
  if (!value) return fallback;
  try {
    const url = new URL(String(value));
    return url.protocol === 'https:' ? url.toString() : fallback;
  } catch {
    return fallback;
  }
}

function tmdbImage(path, size) {
  return path ? `${TMDB_IMAGE_BASE}/${size}${path}` : '';
}

function normalizeCinemeta(meta, kind, imdbId) {
  if (!meta || !meta.name) return null;
  const poster = absoluteImage(meta.poster, `${METAHUB_IMAGE_BASE}/poster/medium/${encodeURIComponent(imdbId)}/img`);
  const backdrop = absoluteImage(meta.background, `${METAHUB_IMAGE_BASE}/background/medium/${encodeURIComponent(imdbId)}/img`);
  return {
    kind,
    imdbId,
    tmdbId: '',
    title: String(meta.name),
    year: String(meta.year || meta.releaseInfo || '').slice(0, 4),
    description: String(meta.description || ''),
    rating: meta.imdbRating ? String(meta.imdbRating) : '',
    genres: Array.isArray(meta.genres) ? meta.genres.filter(Boolean) : [],
    poster,
    backdrop,
    image: backdrop || poster
  };
}

function normalizeTmdbTitle(raw, kind, fallbackImdbId = '') {
  if (!raw || !raw.id || !(raw.title || raw.name)) return null;
  const imdbId = raw.external_ids?.imdb_id || fallbackImdbId || '';
  const poster = tmdbImage(raw.poster_path, 'w500');
  const backdrop = tmdbImage(raw.backdrop_path, 'w1280');
  return {
    kind,
    imdbId,
    tmdbId: String(raw.id),
    title: String(raw.title || raw.name),
    year: String(raw.release_date || raw.first_air_date || '').slice(0, 4),
    description: String(raw.overview || ''),
    rating: raw.vote_average ? Number(raw.vote_average).toFixed(1) : '',
    genres: Array.isArray(raw.genres) ? raw.genres.map((g) => g.name).filter(Boolean) : [],
    poster,
    backdrop,
    image: backdrop || poster
  };
}

async function fetchCinemetaTitle(imdbId, requestedKind) {
  const order = requestedKind === 'series' ? ['series', 'movie'] : ['movie', 'series'];
  for (const kind of order) {
    const data = await fetchMetadataJson(`${CINEMETA_BASE}/${kind}/${encodeURIComponent(imdbId)}.json`, 3500);
    const normalized = normalizeCinemeta(data?.meta, kind, imdbId);
    if (normalized) return normalized;
  }
  return null;
}

async function fetchTmdbTitle(parsed, requestedKind) {
  const apiKey = await resolveMetadataTmdbKey();
  if (!apiKey) return null;
  let tmdbId = parsed.tmdbId;
  let kind = parsed.tmdbKind || (requestedKind === 'series' ? 'series' : 'movie');

  if (!tmdbId && parsed.imdbId) {
    const found = await fetchMetadataJson(
      `${TMDB_BASE}/find/${encodeURIComponent(parsed.imdbId)}?api_key=${encodeURIComponent(apiKey)}&external_source=imdb_id`,
      3000
    );
    const list = kind === 'series' ? found?.tv_results : found?.movie_results;
    tmdbId = list?.[0]?.id ? String(list[0].id) : '';
    if (!tmdbId) {
      const other = kind === 'series' ? found?.movie_results : found?.tv_results;
      if (other?.[0]?.id) {
        tmdbId = String(other[0].id);
        kind = kind === 'series' ? 'movie' : 'series';
      }
    }
  }
  if (!tmdbId) return null;

  const order = parsed.tmdbKind ? [parsed.tmdbKind] : (kind === 'series' ? ['series', 'movie'] : ['movie', 'series']);
  for (const candidate of order) {
    const path = candidate === 'series' ? 'tv' : 'movie';
    const detail = await fetchMetadataJson(
      `${TMDB_BASE}/${path}/${encodeURIComponent(tmdbId)}?api_key=${encodeURIComponent(apiKey)}&append_to_response=external_ids`,
      3500
    );
    const normalized = normalizeTmdbTitle(detail, candidate, parsed.imdbId);
    if (normalized) return normalized;
  }
  return null;
}

async function fetchTmdbEpisode(titleMeta) {
  if (!titleMeta?.tmdbId || titleMeta.kind !== 'series') return null;
  const apiKey = await resolveMetadataTmdbKey();
  if (!apiKey) return null;
  const season = Number(titleMeta.season || 1);
  const episode = Number(titleMeta.episode || 1);
  const data = await fetchMetadataJson(
    `${TMDB_BASE}/tv/${encodeURIComponent(titleMeta.tmdbId)}/season/${season}/episode/${episode}?api_key=${encodeURIComponent(apiKey)}`,
    3000
  );
  if (!data || !(data.name || data.overview)) return null;
  const still = tmdbImage(data.still_path, 'w780');
  return {
    title: String(data.name || titleMeta.title),
    description: String(data.overview || titleMeta.description || ''),
    year: String(data.air_date || '').slice(0, 4) || titleMeta.year,
    image: still || titleMeta.image,
    poster: still || titleMeta.poster,
    backdrop: titleMeta.backdrop || still || titleMeta.image
  };
}

/**
 * Resolve a title for a crawler. Cinemeta covers IMDb ids without requiring a
 * TMDB key; TMDB covers TMDB-native cards and exact episode stills when the
 * server key is configured. Both are optional, so a provider outage still
 * produces a safe page using the explicit share fallback fields.
 */
export async function fetchTitleMetadata(rawId, requestedType = 'movie', coordinates = {}) {
  const parsed = parseTitleIdentifier(rawId);
  if (coordinates.season) parsed.season = Number(coordinates.season) || parsed.season;
  if (coordinates.episode) parsed.episode = Number(coordinates.episode) || parsed.episode;
  const requestedKind = requestedType === 'series' || requestedType === 'episode' ? 'series' : 'movie';
  if (!parsed.imdbId && !parsed.tmdbId) return null;

  const [cinemeta, tmdb] = await Promise.all([
    parsed.imdbId ? fetchCinemetaTitle(parsed.imdbId, requestedKind) : Promise.resolve(null),
    parsed.imdbId || parsed.tmdbId ? fetchTmdbTitle(parsed, requestedKind) : Promise.resolve(null)
  ]);
  const base = tmdb || cinemeta;
  if (!base) return null;
  const withCoordinates = {
    ...base,
    season: parsed.season || 0,
    episode: parsed.episode || 0
  };
  if (base.kind === 'series' && (parsed.season || requestedType === 'episode')) {
    const episode = await fetchTmdbEpisode(withCoordinates);
    if (episode) Object.assign(withCoordinates, episode);
  }
  return withCoordinates;
}

export async function fetchPersonMetadata(rawId) {
  const id = String(rawId || '').trim();
  if (!/^\d{1,10}$/.test(id)) return null;
  const apiKey = await resolveMetadataTmdbKey();
  if (!apiKey) return null;
  const person = await fetchMetadataJson(
    `${TMDB_BASE}/person/${encodeURIComponent(id)}?api_key=${encodeURIComponent(apiKey)}`,
    3500
  );
  if (!person?.name) return null;
  const image = tmdbImage(person.profile_path, 'w500');
  return {
    id,
    name: String(person.name),
    image,
    description: String(person.biography || person.known_for_department || ''),
    knownFor: String(person.known_for_department || '')
  };
}

export { METAHUB_IMAGE_BASE, safePreviewImage };
