import { RTDB_BASE, setCorsHeaders } from '../lib/domain.js';
import {
  DEFAULT_TIMEZONE,
  buildSeriesSchedule,
  computeReleaseStatus,
  deduplicateReleaseItems,
  extractMovieReleaseWindows,
  generateIcsEvent,
  getTodayDateOnly,
  mergeReleaseOverride,
  parseDateOnly,
  sanitizeTimezone
} from '../lib/calendar.js';
import { checkRateLimit, getClientIp } from '../lib/security.js';
import { STUDIO_CATALOG, TMDB_MAX_PAGE, supportsMedia } from '../lib/studios.js';

const TMDB_BASE = 'https://api.themoviedb.org/3';
const TMDB_IMG = 'https://image.tmdb.org/t/p';

let _keyCache = { key: '', source: 'none', loadedAt: 0 };

async function fetchJson(url, timeoutMs = 4500) {
  try {
    const resp = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  }
}

// Calendar pages and series details are immutable for a short period. Keep
// this cache opt-in at the page-fetch helper so the pure pagination tests and
// other callers retain their existing behavior. Failed requests are never
// cached, and identical in-flight requests share one upstream call.
const CALENDAR_TMDB_CACHE_TTL = 5 * 60 * 1000;
const calendarTmdbCache = new Map();
const calendarTmdbInflight = new Map();

async function fetchCalendarTmdbJson(url, timeoutMs = 4500) {
  const now = Date.now();
  const cached = calendarTmdbCache.get(url);
  if (cached && cached.expiresAt > now) return cached.data;
  if (cached) calendarTmdbCache.delete(url);
  const pending = calendarTmdbInflight.get(url);
  if (pending) return pending;
  const request = fetchJson(url, timeoutMs).then((data) => {
    if (data && data.success !== false) {
      calendarTmdbCache.set(url, { data, expiresAt: Date.now() + CALENDAR_TMDB_CACHE_TTL });
      // Bound warm-instance memory use during long-running deployments.
      if (calendarTmdbCache.size > 200) {
        const oldest = calendarTmdbCache.keys().next().value;
        if (oldest !== undefined) calendarTmdbCache.delete(oldest);
      }
    }
    return data;
  });
  calendarTmdbInflight.set(url, request);
  const clearPending = () => {
    if (calendarTmdbInflight.get(url) === request) calendarTmdbInflight.delete(url);
  };
  request.then(clearPending, clearPending);
  return request;
}

/**
 * Resolves TMDB API key preferring server-side `process.env.TMDB_API_KEY`
 * (never exposed to browser!) with a temporary migration fallback to RTDB
 * `app_config/tmdb_api_key`. Never returns the key itself in API responses.
 */
async function resolveTmdbKey(force = false) {
  const envKey = String(process.env.TMDB_API_KEY || '').trim();
  if (envKey) {
    return { key: envKey, source: 'env' };
  }
  const now = Date.now();
  if (!force && _keyCache.key && now - _keyCache.loadedAt < 60000) {
    return _keyCache;
  }
  const rtdbKey = await fetchJson(`${RTDB_BASE}/app_config/tmdb_api_key.json`, 2500);
  const clean = typeof rtdbKey === 'string' ? rtdbKey.trim() : '';
  _keyCache = { key: clean, source: clean ? 'rtdb_legacy' : 'none', loadedAt: now };
  return _keyCache;
}

async function fetchReleaseOverrides() {
  const raw = await fetchJson(`${RTDB_BASE}/release_overrides.json`, 2500);
  return raw && typeof raw === 'object' ? raw : {};
}

function mapTmdbItem(raw, type, timeZone, now, region = 'PK', releaseType = 'Primary Release') {
  const isSeries = type === 'series';
  const dateStr = isSeries ? raw.first_air_date : raw.release_date;
  const parsed = parseDateOnly(dateStr);
  const statusInfo = computeReleaseStatus({
    releaseDate: parsed ? parsed.iso : null,
    providerStatus: raw.status || '',
    timeZone,
    now
  });

  return {
    id: `tmdb-${isSeries ? 'tv-' : ''}${raw.id}`,
    tmdbId: Number(raw.id),
    imdbId: raw.imdb_id || '',
    type: isSeries ? 'series' : 'movie',
    title: isSeries ? (raw.name || raw.original_name || 'Untitled') : (raw.title || raw.original_title || 'Untitled'),
    overview: String(raw.overview || '').trim(),
    poster: raw.poster_path ? `${TMDB_IMG}/w342${raw.poster_path}` : '',
    backdrop: raw.backdrop_path ? `${TMDB_IMG}/w780${raw.backdrop_path}` : '',
    releaseDate: statusInfo.releaseDate,
    year: parsed ? String(parsed.year) : '',
    status: statusInfo.status,
    statusLabel: statusInfo.label,
    daysUntil: statusInfo.daysUntil,
    countdownText: statusInfo.countdownText || '',
    showCountdown: statusInfo.showCountdown,
    releaseType,
    region: String(region || 'GLOBAL').toUpperCase(),
    language: String(raw.original_language || '').toLowerCase(),
    rating: Number(raw.vote_count || 0) >= 5 && raw.vote_average ? Number(raw.vote_average).toFixed(1) : null,
    voteCount: Number(raw.vote_count || 0),
    popularity: Number(raw.popularity || 0),
    source: 'TMDB',
    isAdminOverride: false,
    notYetReleased: statusInfo.status === 'upcoming' || statusInfo.status === 'tba' || statusInfo.status === 'delayed'
  };
}

function calendarEpisodeCode(seasonNumber, episodeNumber) {
  const season = Number(seasonNumber);
  const episode = Number(episodeNumber);
  if (!Number.isInteger(season) || season < 1 || !Number.isInteger(episode) || episode < 1) return '';
  return `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
}

/**
 * TMDB search/tv returns series, not episodes. Turn the provider's confirmed
 * episode schedule into calendar rows without inventing dates or coordinates.
 * Season payloads may also contain an `episodes` array (useful for cached or
 * enriched details); next/last episode fields cover the normal TV detail API.
 */
export function calendarEpisodesFromTvDetail(tv, detail, timeZone, now, region = 'GLOBAL', releaseType = 'Search result') {
  if (!tv || !detail || typeof detail !== 'object') return [];
  const baseRaw = { ...tv, ...detail };
  const base = mapTmdbItem(baseRaw, 'series', timeZone, now, region, releaseType);
  const candidates = new Map();
  const addCandidate = (raw, seasonFallback) => {
    if (!raw || typeof raw !== 'object') return;
    const season = Number(raw.season_number || raw.season || seasonFallback || 0);
    const episode = Number(raw.episode_number || raw.episode || 0);
    const code = calendarEpisodeCode(season, episode);
    const parsed = parseDateOnly(raw.air_date || raw.release_date || raw.releaseDate);
    if (!code || !parsed) return;
    const candidate = { ...raw, season_number: season, episode_number: episode, air_date: parsed.iso };
    const previous = candidates.get(code);
    candidates.set(code, previous ? { ...previous, ...candidate } : candidate);
  };

  addCandidate(detail.next_episode_to_air);
  addCandidate(detail.last_episode_to_air);
  if (Array.isArray(detail.episodes)) detail.episodes.forEach((episode) => addCandidate(episode));
  if (Array.isArray(detail.seasons)) {
    detail.seasons.forEach((season) => {
      if (Array.isArray(season?.episodes)) season.episodes.forEach((episode) => addCandidate(episode, season.season_number));
    });
  }

  return Array.from(candidates.values()).map((raw) => {
    const code = calendarEpisodeCode(raw.season_number, raw.episode_number);
    const statusInfo = computeReleaseStatus({
      releaseDate: raw.air_date,
      providerStatus: detail.status || '',
      timeZone,
      now
    });
    const parsed = parseDateOnly(raw.air_date);
    return {
      ...base,
      id: `tmdb-tv-${base.tmdbId}-${code}`,
      type: 'episode',
      overview: String(raw.overview || base.overview || '').trim(),
      backdrop: raw.still_path ? `${TMDB_IMG}/w780${raw.still_path}` : base.backdrop,
      releaseDate: raw.air_date,
      year: parsed ? String(parsed.year) : base.year,
      status: statusInfo.status,
      statusLabel: `${code} — ${statusInfo.label}`,
      daysUntil: statusInfo.daysUntil,
      countdownText: statusInfo.countdownText || '',
      showCountdown: statusInfo.showCountdown,
      releaseType: releaseType === 'Search result' ? 'Episode search result' : `Episode (${code})`,
      notYetReleased: statusInfo.status === 'upcoming' || statusInfo.status === 'tba' || statusInfo.status === 'delayed' || statusInfo.status === 'cancelled',
      season: Number(raw.season_number),
      episode: Number(raw.episode_number),
      episodeCode: code,
      episodeName: raw.name || `Episode ${raw.episode_number}`,
      episodeOverview: String(raw.overview || ''),
      providerStatus: detail.status || base.providerStatus
    };
  });
}

async function fetchCalendarTvDetailMap(tvRaw, fetchDetail, limit = 20) {
  const ids = [...new Set((tvRaw || []).map((tv) => String(tv?.id || '')).filter(Boolean))];
  const selected = ids.slice(0, limit);
  const entries = await Promise.all(selected.map(async (id) => {
    try {
      return [id, await fetchDetail(id)];
    } catch {
      return [id, null];
    }
  }));
  return {
    details: new Map(entries),
    incomplete: ids.length > selected.length || entries.some(([, detail]) => !detail)
  };
}

function applyOverridesToList(items, overrides, timeZone, now, filter = null) {
  const merged = items.map((item) => {
    const key = `${item.type}_${item.tmdbId || item.imdbId || item.id}`;
    const ov = overrides[key] || overrides[String(item.tmdbId)] || overrides[item.id];
    return ov ? mergeReleaseOverride(item, ov, timeZone, now) : item;
  });

  // Also include standalone admin-supplied overrides not already in the provider list
  const existingIds = new Set(merged.map((m) => `${m.type}_${m.tmdbId || m.id}`));
  for (const [key, ov] of Object.entries(overrides || {})) {
    if (!ov || typeof ov !== 'object' || !ov.title) continue;
    if (filter && filter.active && !calendarOverrideMatchesFilter(ov, filter)) continue;
    const type = ov.type === 'series' ? 'series' : ov.type === 'episode' ? 'episode' : 'movie';
    const lookupKey = `${type}_${ov.tmdbId || key}`;
    if (existingIds.has(lookupKey)) continue;
    const baseItem = {
      id: ov.tmdbId ? `tmdb-${type === 'series' ? 'tv-' : ''}${ov.tmdbId}` : `override-${key}`,
      tmdbId: ov.tmdbId ? Number(ov.tmdbId) : null,
      imdbId: ov.imdbId || '',
      type,
      title: ov.title,
      overview: ov.overview || '',
      poster: ov.poster || '',
      backdrop: ov.backdrop || '',
      releaseDate: ov.releaseDate || null,
      year: parseDateOnly(ov.releaseDate)?.year ? String(parseDateOnly(ov.releaseDate).year) : '',
      language: String(ov.language || '').toLowerCase(),
      rating: null,
      voteCount: 0,
      popularity: 0,
      source: 'Admin Verified Override'
    };
    merged.push(mergeReleaseOverride(baseItem, ov, timeZone, now));
  }

  return deduplicateReleaseItems(merged);
}

function getMonthBounds(monthParam, todayIso) {
  const m = String(monthParam || '').match(/^(\d{4})-(\d{2})$/);
  const year = m ? Number(m[1]) : Number(todayIso.slice(0, 4));
  const month = m ? Number(m[2]) : Number(todayIso.slice(5, 7));
  if (year < 1900 || year > 2100 || month < 1 || month > 12) {
    const ty = Number(todayIso.slice(0, 4));
    const tm = Number(todayIso.slice(5, 7));
    const lastDay = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
    return {
      monthKey: `${ty}-${String(tm).padStart(2, '0')}`,
      start: `${ty}-${String(tm).padStart(2, '0')}-01`,
      end: `${ty}-${String(tm).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
    };
  }
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    monthKey: `${year}-${String(month).padStart(2, '0')}`,
    start: `${year}-${String(month).padStart(2, '0')}-01`,
    end: `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
  };
}

function shiftDateDays(iso, deltaDays) {
  const p = parseDateOnly(iso);
  if (!p) return iso;
  const d = new Date(Date.UTC(p.year, p.month - 1, p.day + deltaDays));
  return d.toISOString().slice(0, 10);
}

/* Calendar network/company filters use the same TMDB identities as the
   Studios catalog. Keep this parser pure so a bad/unsupported filter can never
   accidentally turn into an unfiltered discover request. */
function calendarQueryValue(value) {
  return String(Array.isArray(value) ? value[0] || '' : value || '').trim();
}
function calendarTokenKey(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
function findCalendarStudio(token, kind) {
  const raw = calendarQueryValue(token);
  if (!raw || /^(all|any)$/i.test(raw)) return null;
  const key = calendarTokenKey(raw);
  const numeric = /^\d+$/.test(raw) ? Number(raw) : null;
  return STUDIO_CATALOG.find((entry) => {
    if (!entry) return false;
    if (kind === 'network' && entry.kind !== 'network') return false;
    if (kind === 'company' && entry.kind === 'industry') return false;
    const names = [entry.name, entry.slug, ...(entry.aliases || [])].map(calendarTokenKey);
    if (names.includes(key)) return true;
    if (numeric && entry.tmdbId === numeric) return true;
    if (numeric && kind === 'company' && entry.companyId === numeric) return true;
    return false;
  }) || null;
}

export function calendarFilterFromQuery(query = {}) {
  const networkToken = calendarQueryValue(query.network || query.networkId);
  const companyToken = calendarQueryValue(query.company || query.companyId);
  const studioToken = calendarQueryValue(query.studio);
  let network = null, company = null, unsupported = false;

  if (networkToken && !/^(all|any)$/i.test(networkToken)) {
    network = findCalendarStudio(networkToken, 'network');
    if (!network && /^\d+$/.test(networkToken)) {
      network = { slug: `network-${networkToken}`, name: `Network ${networkToken}`, kind: 'network', tmdbId: Number(networkToken), media: 'tv' };
    }
    if (!network) unsupported = true;
  }
  if (companyToken && !/^(all|any)$/i.test(companyToken)) {
    company = findCalendarStudio(companyToken, 'company');
    if (company && company.kind === 'network') {
      if (!company.companyId) unsupported = true;
      else company = { ...company, kind: 'company', tmdbId: company.companyId, companyId: company.companyId };
    }
    if (!company && /^\d+$/.test(companyToken)) {
      company = { slug: `company-${companyToken}`, name: `Company ${companyToken}`, kind: 'company', tmdbId: Number(companyToken), media: 'both' };
    }
    if (!company) unsupported = true;
  }
  const networkInactive = !networkToken || /^(all|any)$/i.test(networkToken);
  const companyInactive = !companyToken || /^(all|any)$/i.test(companyToken);
  if (studioToken && !/^(all|any)$/i.test(studioToken) && networkInactive && companyInactive) {
    const entry = findCalendarStudio(studioToken, '');
    if (!entry || entry.kind === 'industry') unsupported = true;
    else if (entry.kind === 'network') network = entry;
    else company = { ...entry, kind: 'company' };
  }
  return {
    active: Boolean(network || company || unsupported),
    network,
    company,
    unsupported,
    label: [network && network.name, company && company.name].filter(Boolean).join(' / ')
  };
}

export function calendarTvDateParams(typeFilter, bounds) {
  return String(typeFilter || 'all').toLowerCase() === 'episode'
    ? { 'air_date.gte': bounds.start, 'air_date.lte': bounds.end }
    : { 'first_air_date.gte': bounds.start, 'first_air_date.lte': bounds.end };
}

export function calendarDiscoverParams(filter, media, page = 1, extra = {}) {
  if (filter && filter.unsupported) return null;
  const type = media === 'tv' ? 'tv' : 'movie';
  const params = { ...(extra || {}), page: Math.min(TMDB_MAX_PAGE, Math.max(1, Math.floor(Number(page) || 1))) };
  if (filter && filter.active) {
    const network = filter.network;
    const company = filter.company;
    if (network) {
      if (!supportsMedia(network, type)) return null;
      if (type === 'tv') params.with_networks = network.tmdbId;
      else {
        if (!network.companyId) return null;
        params.with_companies = network.companyId;
      }
    }
    if (company) {
      if (!supportsMedia(company, type) || !company.tmdbId) return null;
      if (params.with_companies && Number(params.with_companies) !== Number(company.tmdbId)) return null;
      params.with_companies = company.tmdbId;
    }
  }
  return params;
}

function calendarTmdbUrl(path, apiKey, params) {
  const query = Object.entries(params || {})
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join('&');
  return `${TMDB_BASE}/${path}?api_key=${apiKey}${query ? `&${query}` : ''}`;
}
function emptyCalendarCollection(skipped = false) {
  return {
    items: [], skipped,
    pagination: {
      page: 1, totalPages: 0, totalResults: 0, hasMore: false,
      complete: true, requestComplete: true, fetchedPages: 0, nextPage: null
    }
  };
}

/** Fetch a bounded, contiguous range of TMDB pages. The default remains the
    legacy “all pages” behavior for pure callers; calendar/search requests pass
    an explicit page and maxPages so one browser view cannot trigger hundreds
    of upstream requests. `complete` still means the whole provider result set
    was fetched without gaps; `requestComplete` describes only this response's
    requested range. `nextPage` lets the UI load more without hiding results. */
export async function fetchCalendarTmdbPages(path, apiKey, params = {}, options = {}) {
  const baseParams = { ...params };
  const requestedPage = Math.min(TMDB_MAX_PAGE, Math.max(1, Math.floor(Number(options.page || baseParams.page) || 1)));
  delete baseParams.page;
  const maxPages = options.maxPages === undefined
    ? TMDB_MAX_PAGE
    : Math.min(TMDB_MAX_PAGE, Math.max(1, Math.floor(Number(options.maxPages) || 1)));
  const fetchPage = options.cache ? fetchCalendarTmdbJson : fetchJson;
  const first = await fetchPage(calendarTmdbUrl(path, apiKey, { ...baseParams, page: requestedPage }));
  if (!first || first.success === false) {
    return {
      items: [], skipped: false,
      pagination: {
        page: requestedPage, totalPages: 0, totalResults: 0, hasMore: true,
        complete: false, requestComplete: false, fetchedPages: 0, nextPage: requestedPage
      }
    };
  }
  const rawTotalPages = Math.floor(Number(first.total_pages) || 0);
  const totalPages = Math.min(TMDB_MAX_PAGE, Math.max(0, rawTotalPages));
  const lastPage = Math.min(totalPages, requestedPage + maxPages - 1);
  const pages = [first];
  let failedPage = null;
  for (let start = requestedPage + 1; start <= lastPage; start += 4) {
    const numbers = Array.from({ length: Math.min(4, lastPage - start + 1) }, (_, i) => start + i);
    const batch = await Promise.all(numbers.map((page) => fetchPage(calendarTmdbUrl(path, apiKey, { ...baseParams, page }))));
    // Keep every successful page before the first failure. Later pages in the
    // same batch are intentionally left for the retry so the returned range
    // remains contiguous and no successful result is silently discarded.
    for (let i = 0; i < batch.length; i++) {
      if (!batch[i] || batch[i].success === false) { failedPage = numbers[i]; break; }
      pages.push(batch[i]);
    }
    if (failedPage) break;
  }
  const totalResults = Math.max(0, Math.floor(Number(first.total_results) || 0));
  const nextPage = failedPage || (lastPage < totalPages ? lastPage + 1 : null);
  return {
    items: pages.flatMap((data) => Array.isArray(data.results) ? data.results : []),
    skipped: false,
    pagination: {
      page: requestedPage,
      totalPages,
      totalResults,
      hasMore: nextPage !== null,
      complete: requestedPage === 1 && !failedPage && lastPage >= totalPages,
      requestComplete: !failedPage,
      fetchedPages: pages.length,
      nextPage
    }
  };
}

function combineCalendarPagination(collections) {
  const list = collections.filter(Boolean);
  const active = list.filter((collection) => !collection.skipped);
  const complete = list.every((collection) => collection.pagination.complete !== false);
  const requestComplete = list.every((collection) => collection.pagination.requestComplete !== false);
  const totalPages = list.reduce((max, collection) => Math.max(max, collection.pagination.totalPages || 0), 0);
  const fetchedPages = list.reduce((sum, collection) => sum + (collection.pagination.fetchedPages || 0), 0);
  const pages = active.map((collection) => Number(collection.pagination.page)).filter((page) => Number.isFinite(page) && page > 0);
  const nextPages = active.map((collection) => Number(collection.pagination.nextPage)).filter((page) => Number.isInteger(page) && page > 0);
  const nextPage = nextPages.length ? Math.min(...nextPages) : null;
  return {
    page: pages.length ? Math.min(...pages) : 1,
    totalPages,
    totalResults: list.reduce((sum, collection) => sum + (collection.pagination.totalResults || 0), 0),
    fetchedPages,
    complete,
    requestComplete,
    hasMore: nextPage !== null,
    nextPage
  };
}

function calendarOverrideMatchesFilter(override, filter) {
  if (!filter || !filter.active) return true;
  if (filter.unsupported || !override || typeof override !== 'object') return false;
  const overrideMedia = override.type === 'series' || override.type === 'episode' ? 'tv' : 'movie';
  if (filter.network && (!supportsMedia(filter.network, overrideMedia) ||
      (overrideMedia === 'movie' && !filter.network.companyId))) return false;
  if (filter.company && (!supportsMedia(filter.company, overrideMedia) || !filter.company.tmdbId)) return false;
  if (filter.network && filter.company && overrideMedia === 'movie' &&
      Number(filter.network.companyId) !== Number(filter.company.tmdbId)) return false;
  const ids = [override.networkId, override.network_id, override.tmdbNetworkId, override.companyId]
    .map(Number).filter((n) => Number.isFinite(n) && n > 0);
  const names = [override.networkName, override.network, override.officialChannel, override.channel, override.company]
    .map(calendarTokenKey).filter(Boolean);
  const matchesEntry = (entry, companyOnly = false) => {
    if (!entry) return true;
    const id = companyOnly ? entry.companyId || entry.tmdbId : entry.tmdbId;
    const alternate = companyOnly ? entry.tmdbId : entry.companyId;
    const entryNames = [entry.name, entry.slug, ...(entry.aliases || [])].map(calendarTokenKey);
    return ids.includes(Number(id)) || (alternate && ids.includes(Number(alternate))) || entryNames.some((name) => names.includes(name));
  };
  return matchesEntry(filter.network, false) && matchesEntry(filter.company, true);
}

export default async function handler(req, res) {
  setCorsHeaders(res, 'GET, OPTIONS');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  if (req.method !== 'GET') {
    res.status(405).json({ ok: false, error: 'Method not allowed' });
    return;
  }

  const rl = checkRateLimit(getClientIp(req), 'releases', 90, 60000);
  if (!rl.allowed) {
    res.status(429).json({ ok: false, error: 'Too many requests' });
    return;
  }

  const action = String(req.query.action || 'calendar').toLowerCase();
  const timeZone = sanitizeTimezone(String(req.query.tz || DEFAULT_TIMEZONE));
  const region = String(req.query.region || 'PK').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2) || 'PK';
  const now = new Date();
  const todayIso = getTodayDateOnly(timeZone, now);

  // 1. `.ics` Calendar File Export (single event, strict all-day VALUE=DATE)
  if (action === 'ics') {
    const title = String(req.query.title || '').trim().slice(0, 160);
    const date = String(req.query.date || '').trim();
    if (!title || !parseDateOnly(date)) {
      res.status(400).json({ ok: false, error: 'Missing valid title or YYYY-MM-DD date' });
      return;
    }
    const ics = generateIcsEvent({
      id: String(req.query.id || ''),
      title,
      releaseDate: date,
      type: String(req.query.type || 'movie'),
      releaseType: String(req.query.releaseType || 'Release').slice(0, 60),
      region,
      source: String(req.query.source || 'TMDB').slice(0, 60),
      url: String(req.query.url || 'https://minexustvs.web.app/calendar').slice(0, 300),
      now
    });
    const safeFilename = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'release';
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="mizanflix-cinema-${safeFilename}.ics"`);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.status(200).send(ics);
    return;
  }

  const keyInfo = await resolveTmdbKey(action === 'health');

  // 2. Honest Provider & System Health Probe (never fakes green)
  if (action === 'health') {
    const t0 = Date.now();
    let tmdbReachable = false;
    let tmdbLatencyMs = null;
    if (keyInfo.key) {
      const probe = await fetchJson(`${TMDB_BASE}/configuration?api_key=${encodeURIComponent(keyInfo.key)}`, 3500);
      tmdbLatencyMs = Date.now() - t0;
      tmdbReachable = Boolean(probe && probe.images);
    }
    const t1 = Date.now();
    const rtdbProbe = await fetchJson(`${RTDB_BASE}/app_config/version.json`, 2500);
    const rtdbLatencyMs = Date.now() - t1;
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      ok: tmdbReachable,
      provider: 'TMDB',
      providerConfigured: Boolean(keyInfo.key),
      credentialStorage: keyInfo.source, // 'env' (recommended) | 'rtdb_legacy' (warning) | 'none'
      tmdbReachable,
      tmdbLatencyMs,
      rtdbReachable: rtdbProbe !== null,
      rtdbLatencyMs,
      serverTimezone: timeZone,
      todayInTimezone: todayIso,
      checkedAt: now.toISOString()
    });
    return;
  }

  if (!keyInfo.key) {
    res.setHeader('Cache-Control', 'public, s-maxage=60');
    res.status(200).json({
      ok: false,
      providerConfigured: false,
      provider: 'TMDB',
      attribution: 'This product uses the TMDB API but is not endorsed or certified by TMDB.',
      message: 'TMDB metadata provider is not configured. Add TMDB_API_KEY in Vercel environment variables.',
      items: [],
      sections: {}
    });
    return;
  }

  const apiKey = encodeURIComponent(keyInfo.key);
  const refreshCalendar = String(req.query.refresh || '') === '1';
  const fetchCalendarPage = (path, params, options = {}) => fetchCalendarTmdbPages(
    path, apiKey, params, { ...options, cache: !refreshCalendar }
  );
  const fetchCalendarDetail = (url, timeoutMs) => refreshCalendar
    ? fetchJson(url, timeoutMs)
    : fetchCalendarTmdbJson(url, timeoutMs);

  // 3. Truthful Homepage Sections (NO misleading trending or romance fallbacks!)
  if (action === 'home') {
    const past60 = shiftDateDays(todayIso, -60);
    const tomorrow = shiftDateDays(todayIso, 1);
    const plus180 = shiftDateDays(todayIso, 180);

    const [
      newMoviesRes,
      upcomingMoviesRes,
      upcomingTvRes,
      pakistaniRes,
      indianRes,
      punjabiRes,
      overrides
    ] = await Promise.all([
      fetchJson(`${TMDB_BASE}/discover/movie?api_key=${apiKey}&primary_release_date.gte=${past60}&primary_release_date.lte=${todayIso}&sort_by=popularity.desc&vote_count.gte=5`),
      fetchJson(`${TMDB_BASE}/discover/movie?api_key=${apiKey}&primary_release_date.gte=${tomorrow}&primary_release_date.lte=${plus180}&sort_by=popularity.desc`),
      fetchJson(`${TMDB_BASE}/discover/tv?api_key=${apiKey}&air_date.gte=${tomorrow}&air_date.lte=${plus180}&sort_by=popularity.desc`),
      fetchJson(`${TMDB_BASE}/discover/movie?api_key=${apiKey}&with_original_language=ur&sort_by=popularity.desc`),
      fetchJson(`${TMDB_BASE}/discover/movie?api_key=${apiKey}&with_original_language=hi&sort_by=popularity.desc`),
      fetchJson(`${TMDB_BASE}/discover/movie?api_key=${apiKey}&with_original_language=pa&sort_by=popularity.desc`),
      fetchReleaseOverrides()
    ]);

    const newReleases = applyOverridesToList(
      (newMoviesRes?.results || []).slice(0, 14).map((m) => mapTmdbItem(m, 'movie', timeZone, now, region, 'Released')),
      overrides,
      timeZone,
      now
    ).filter((i) => i.status === 'released').slice(0, 12);

    const upcomingMovies = applyOverridesToList(
      (upcomingMoviesRes?.results || []).slice(0, 16).map((m) => mapTmdbItem(m, 'movie', timeZone, now, region, 'Upcoming Movie')),
      overrides,
      timeZone,
      now
    )
      .filter((i) => i.type === 'movie' && (i.status === 'upcoming' || i.status === 'delayed'))
      .sort((a, b) => (a.releaseDate || '9999').localeCompare(b.releaseDate || '9999'))
      .slice(0, 12);

    const upcomingSeries = applyOverridesToList(
      (upcomingTvRes?.results || []).slice(0, 16).map((tv) => mapTmdbItem(tv, 'series', timeZone, now, region, 'Season / Episode')),
      overrides,
      timeZone,
      now
    )
      .filter((i) => i.type === 'series' && (i.status === 'upcoming' || i.status === 'delayed'))
      .sort((a, b) => (a.releaseDate || '9999').localeCompare(b.releaseDate || '9999'))
      .slice(0, 12);

    const pakistani = (pakistaniRes?.results || []).slice(0, 12).map((m) => mapTmdbItem(m, 'movie', timeZone, now, 'PK', 'Pakistani / Urdu'));
    const indian = (indianRes?.results || []).slice(0, 12).map((m) => mapTmdbItem(m, 'movie', timeZone, now, 'IN', 'Indian / Hindi'));
    const punjabi = (punjabiRes?.results || []).slice(0, 12).map((m) => mapTmdbItem(m, 'movie', timeZone, now, 'PK', 'Punjabi'));

    res.setHeader('Cache-Control', 'public, s-maxage=900, stale-while-revalidate=3600');
    res.status(200).json({
      ok: true,
      providerConfigured: true,
      provider: 'TMDB',
      attribution: 'This product uses the TMDB API but is not endorsed or certified by TMDB.',
      timezone: timeZone,
      today: todayIso,
      fetchedAt: now.toISOString(),
      sections: {
        newReleases,
        upcomingMovies,
        upcomingSeries,
        pakistani,
        indian,
        punjabi
      }
    });
    return;
  }

  // 4. Detailed Release Breakdown for a Single Movie or Series
  if (action === 'detail') {
    const type = req.query.type === 'series' ? 'series' : 'movie';
    const rawId = String(req.query.id || '').trim();
    let tmdbId = null;

    if (/^\d+$/.test(rawId)) tmdbId = Number(rawId);
    else if (/^tmdb-(?:(?:tv|movie)-)?(\d+)$/.test(rawId)) tmdbId = Number(rawId.match(/(\d+)$/)[1]);
    else if (/^tt\d+$/.test(rawId)) {
      const find = await fetchJson(`${TMDB_BASE}/find/${encodeURIComponent(rawId)}?api_key=${apiKey}&external_source=imdb_id`, 3500);
      const list = type === 'series' ? find?.tv_results : find?.movie_results;
      if (list && list[0]?.id) tmdbId = Number(list[0].id);
    }

    if (!tmdbId) {
      res.status(404).json({ ok: false, error: 'Title could not be matched to a TMDB identifier' });
      return;
    }

    const overrides = await fetchReleaseOverrides();
    if (type === 'movie') {
      const detail = await fetchJson(
        `${TMDB_BASE}/movie/${tmdbId}?api_key=${apiKey}&append_to_response=release_dates,videos,credits,watch/providers,external_ids`,
        5000
      );
      if (!detail || detail.success === false) {
        res.status(404).json({ ok: false, error: 'Movie metadata unavailable from TMDB' });
        return;
      }
      const windows = extractMovieReleaseWindows(detail.release_dates, region, detail.release_date);
      const primaryDate = windows.primary?.date || detail.release_date || null;
      const statusInfo = computeReleaseStatus({
        releaseDate: primaryDate,
        providerStatus: detail.status || '',
        timeZone,
        now
      });
      const trailers = (detail.videos?.results || [])
        .filter((v) => v.site === 'YouTube' && (v.type === 'Trailer' || v.type === 'Teaser'))
        .slice(0, 3)
        .map((v) => ({ key: v.key, name: v.name, type: v.type, official: Boolean(v.official) }));
      const providers = detail['watch/providers']?.results?.[region] || detail['watch/providers']?.results?.US || null;

      let item = {
        id: detail.external_ids?.imdb_id || `tmdb-${tmdbId}`,
        tmdbId,
        imdbId: detail.external_ids?.imdb_id || '',
        type: 'movie',
        title: detail.title || detail.original_title || 'Untitled',
        overview: detail.overview || '',
        genres: (detail.genres || []).map((g) => g.name),
        originalLanguage: detail.original_language || '',
        runtime: detail.runtime || null,
        poster: detail.poster_path ? `${TMDB_IMG}/w500${detail.poster_path}` : '',
        backdrop: detail.backdrop_path ? `${TMDB_IMG}/w1280${detail.backdrop_path}` : '',
        rating: Number(detail.vote_count || 0) >= 5 && detail.vote_average ? Number(detail.vote_average).toFixed(1) : null,
        voteCount: Number(detail.vote_count || 0),
        providerStatus: detail.status || '',
        releaseDate: statusInfo.releaseDate,
        status: statusInfo.status,
        statusLabel: statusInfo.label,
        daysUntil: statusInfo.daysUntil,
        countdownText: statusInfo.countdownText || '',
        showCountdown: statusInfo.showCountdown,
        releaseType: windows.primary?.releaseType || 'Primary Release',
        region: windows.primary?.region || region,
        windows,
        trailers,
        cast: (detail.credits?.cast || []).slice(0, 12).map((c) => ({
          id: c.id,
          name: c.name,
          character: c.character || '',
          profile: c.profile_path ? `${TMDB_IMG}/w185${c.profile_path}` : ''
        })),
        watchProviders: providers
          ? {
              link: providers.link || '',
              flatrate: (providers.flatrate || []).map((p) => p.provider_name),
              rent: (providers.rent || []).map((p) => p.provider_name),
              buy: (providers.buy || []).map((p) => p.provider_name),
              attribution: 'Watch availability data provided by JustWatch via TMDB'
            }
          : null,
        source: 'TMDB'
      };
      const ov = overrides[`movie_${tmdbId}`] || overrides[String(tmdbId)];
      if (ov) item = mergeReleaseOverride(item, ov, timeZone, now);

      res.setHeader('Cache-Control', 'public, s-maxage=900, stale-while-revalidate=3600');
      res.status(200).json({
        ok: true,
        provider: 'TMDB',
        attribution: 'This product uses the TMDB API but is not endorsed or certified by TMDB.',
        timezone: timeZone,
        item
      });
      return;
    }

    // TV Series detail with seasons + next episode + honest future-season state
    const detail = await fetchJson(
      `${TMDB_BASE}/tv/${tmdbId}?api_key=${apiKey}&append_to_response=videos,credits,watch/providers,external_ids`,
      5000
    );
    if (!detail || detail.success === false) {
      res.status(404).json({ ok: false, error: 'Series metadata unavailable from TMDB' });
      return;
    }
    const schedule = buildSeriesSchedule(detail, timeZone, now);
    const effectiveDate = schedule.nextEpisode?.airDate || detail.first_air_date || null;
    const statusInfo = computeReleaseStatus({
      releaseDate: effectiveDate,
      providerStatus: detail.status || '',
      timeZone,
      now
    });
    const trailers = (detail.videos?.results || [])
      .filter((v) => v.site === 'YouTube' && (v.type === 'Trailer' || v.type === 'Teaser'))
      .slice(0, 3)
      .map((v) => ({ key: v.key, name: v.name, type: v.type, official: Boolean(v.official) }));
    const providers = detail['watch/providers']?.results?.[region] || detail['watch/providers']?.results?.US || null;

    let item = {
      id: detail.external_ids?.imdb_id || `tmdb-tv-${tmdbId}`,
      tmdbId,
      imdbId: detail.external_ids?.imdb_id || '',
      type: 'series',
      title: detail.name || detail.original_name || 'Untitled',
      overview: detail.overview || '',
      genres: (detail.genres || []).map((g) => g.name),
      originalLanguage: detail.original_language || '',
      poster: detail.poster_path ? `${TMDB_IMG}/w500${detail.poster_path}` : '',
      backdrop: detail.backdrop_path ? `${TMDB_IMG}/w1280${detail.backdrop_path}` : '',
      rating: Number(detail.vote_count || 0) >= 5 && detail.vote_average ? Number(detail.vote_average).toFixed(1) : null,
      voteCount: Number(detail.vote_count || 0),
      providerStatus: detail.status || '',
      firstAirDate: parseDateOnly(detail.first_air_date)?.iso || null,
      releaseDate: statusInfo.releaseDate,
      status: statusInfo.status,
      statusLabel: statusInfo.label,
      daysUntil: statusInfo.daysUntil,
      countdownText: statusInfo.countdownText || '',
      showCountdown: statusInfo.showCountdown,
      schedule,
      trailers,
      cast: (detail.credits?.cast || []).slice(0, 12).map((c) => ({
        id: c.id,
        name: c.name,
        character: c.character || '',
        profile: c.profile_path ? `${TMDB_IMG}/w185${c.profile_path}` : ''
      })),
      watchProviders: providers
        ? {
            link: providers.link || '',
            flatrate: (providers.flatrate || []).map((p) => p.provider_name),
            rent: (providers.rent || []).map((p) => p.provider_name),
            buy: (providers.buy || []).map((p) => p.provider_name),
            attribution: 'Watch availability data provided by JustWatch via TMDB'
          }
        : null,
      source: 'TMDB'
    };
    const ov = overrides[`series_${tmdbId}`] || overrides[String(tmdbId)];
    if (ov) item = mergeReleaseOverride(item, ov, timeZone, now);

    res.setHeader('Cache-Control', 'public, s-maxage=900, stale-while-revalidate=3600');
    res.status(200).json({
      ok: true,
      provider: 'TMDB',
      attribution: 'This product uses the TMDB API but is not endorsed or certified by TMDB.',
      timezone: timeZone,
      item
    });
    return;
  }

  // 4.5 Global Release Search (`?action=search&q=`) — powers the Calendar's
  // cross-month "coming soon" search. Returns the same calendar item shape
  // (countdown / status / Remind / .ics all keep working), date-sorted.
  if (action === 'search') {
    const q = String(Array.isArray(req.query.q) ? req.query.q[0] : req.query.q || '').trim().slice(0, 80);
    if (!q) {
      res.status(400).json({ ok: false, error: 'q_required', items: [] });
      return;
    }
    if (!apiKey) {
      res.status(403).json({ ok: false, error: 'tmdb_not_configured', items: [] });
      return;
    }
    const searchType = String(req.query.type || 'all').toLowerCase();
    const episodeSearch = searchType === 'episode';
    const searchRegionToken = calendarQueryValue(req.query.region).toUpperCase().replace(/[^A-Z]/g, '') || 'ALL';
    const searchRegion = searchRegionToken === 'ALL' || /^[A-Z]{2}$/.test(searchRegionToken) ? searchRegionToken : 'ALL';
    const searchLang = String(req.query.lang || 'all').toLowerCase().replace(/[^a-z]/g, '');
    const searchFilter = calendarFilterFromQuery(req.query);
    const discoverSearch = searchFilter.active;
    const searchPage = Math.min(TMDB_MAX_PAGE, Math.max(1, Math.floor(Number(calendarQueryValue(req.query.page)) || 1)));
    const searchPageOptions = { page: searchPage, maxPages: 1 };
    const searchParams = (media) => {
      const extra = { include_adult: 'false', sort_by: 'popularity.desc' };
      if (searchLang && searchLang !== 'all') extra.with_original_language = searchLang;
      if (searchRegion !== 'ALL') extra.region = searchRegion;
      return calendarDiscoverParams(searchFilter, media, searchPage, extra);
    };
    const movieParams = searchType === 'series' || episodeSearch ? null : searchParams('movie');
    const tvParams = searchType === 'movie' ? null : searchParams('tv');
    const [mv, tv] = await Promise.all([
      searchType === 'series' || episodeSearch
        ? Promise.resolve(emptyCalendarCollection(true))
        : discoverSearch
          ? (movieParams ? fetchCalendarPage('discover/movie', movieParams, searchPageOptions) : Promise.resolve(emptyCalendarCollection(true)))
          : fetchCalendarPage('search/movie', { query: q, include_adult: 'false' }, searchPageOptions),
      searchType === 'movie'
        ? Promise.resolve(emptyCalendarCollection(true))
        : discoverSearch
          ? (tvParams ? fetchCalendarPage('discover/tv', tvParams, searchPageOptions) : Promise.resolve(emptyCalendarCollection(true)))
          : fetchCalendarPage('search/tv', { query: q, include_adult: 'false' }, searchPageOptions)
    ]);
    const queryKey = calendarTokenKey(q);
    const regionLabel = searchRegion === 'ALL' ? 'GLOBAL' : searchRegion;
    let episodeDetailsIncomplete = false;
    let episodeItems = [];
    if (episodeSearch) {
      // A TV search result is a series shell. Fetch its detail once per result
      // on this bounded page, then emit only real episodes with air dates.
      const tvCandidates = tv.items.filter((raw) =>
        !discoverSearch || calendarTokenKey(raw.name || raw.original_name || '').includes(queryKey)
      );
      const detailState = await fetchCalendarTvDetailMap(tvCandidates, (id) =>
        fetchCalendarDetail(`${TMDB_BASE}/tv/${id}?api_key=${apiKey}`, 2800)
      );
      episodeDetailsIncomplete = detailState.incomplete;
      tvCandidates.forEach((raw) => {
        const detail = detailState.details.get(String(raw.id));
        if (detail) episodeItems.push(...calendarEpisodesFromTvDetail(raw, detail, timeZone, now, regionLabel, 'Search result'));
      });
    }
    const sourceItems = episodeSearch ? episodeItems : [
      ...mv.items.map((m) => mapTmdbItem(m, 'movie', timeZone, now, regionLabel, 'Search result')),
      ...tv.items.map((t) => mapTmdbItem(t, 'series', timeZone, now, regionLabel, 'Search result'))
    ];
    const items = sourceItems
      // Discover is used for filtered searches because TMDB search does not
      // accept with_networks/with_companies. Apply the title predicate locally
      // so the network/company constraint is never silently discarded.
      .filter((it) => it.releaseDate &&
        (!discoverSearch || episodeSearch || calendarTokenKey(it.title).includes(queryKey)) &&
        (!searchLang || searchLang === 'all' || it.language === searchLang))
      .sort((a, b) => String(a.releaseDate).localeCompare(String(b.releaseDate)));
    let pagination = combineCalendarPagination([mv, tv]);
    if (episodeSearch && episodeDetailsIncomplete && tv.pagination.requestComplete !== false) {
      // Keep successful episode rows, but do not pretend the whole requested
      // series page was enriched. Retrying the same page retries failed details.
      pagination = {
        ...pagination,
        complete: false,
        requestComplete: false,
        hasMore: true,
        nextPage: searchPage
      };
    }
    res.setHeader('Cache-Control', pagination.requestComplete === false ? 'no-store' : 'public, s-maxage=120, stale-while-revalidate=600');
    res.status(200).json({
      ok: true,
      items,
      providerConfigured: true,
      filters: { network: searchFilter.network, company: searchFilter.company },
      pagination,
      ...(episodeSearch ? { episodeScope: 'scheduled', episodeDetailsIncomplete } : {})
    });
    return;
  }

  // 5. Full Monthly / Agenda Release Calendar (`?action=calendar`)
  const bounds = getMonthBounds(req.query.month, todayIso);
  const typeFilter = String(req.query.type || 'all').toLowerCase();
  const langFilter = String(req.query.lang || 'all').toLowerCase().replace(/[^a-z]/g, '');
  const regionParam = String(req.query.region || 'ALL').toUpperCase();
  const calendarPage = Math.min(TMDB_MAX_PAGE, Math.max(1, Math.floor(Number(calendarQueryValue(req.query.page)) || 1)));
  const calendarPageOptions = { page: calendarPage, maxPages: 1 };
  const calendarFilter = calendarFilterFromQuery(req.query);
  const commonParams = { sort_by: 'popularity.desc' };
  if (langFilter && langFilter !== 'all') commonParams.with_original_language = langFilter;
  if (regionParam !== 'ALL' && /^[A-Z]{2}$/.test(regionParam)) commonParams.region = regionParam;
  const movieParams = typeFilter === 'series' || typeFilter === 'episode'
    ? null
    : calendarDiscoverParams(calendarFilter, 'movie', calendarPage, {
        ...commonParams,
        'primary_release_date.gte': bounds.start,
        'primary_release_date.lte': bounds.end
      });
  // discover/tv's air_date filter matches episode dates, while mapTmdbItem
  // below displays the series premiere (first_air_date). Use the matching
  // premiere range for series/all, and retain episode dates for episode view.
  // Otherwise thousands of episode matches are fetched and then discarded.
  const tvDateParams = calendarTvDateParams(typeFilter, bounds);
  const tvParams = typeFilter === 'movie'
    ? null
    : calendarDiscoverParams(calendarFilter, 'tv', calendarPage, {
        ...commonParams,
        ...tvDateParams
      });

  const [movieCollection, tvCollection, overrides] = await Promise.all([
    movieParams
      ? fetchCalendarPage('discover/movie', movieParams, calendarPageOptions)
      : Promise.resolve(emptyCalendarCollection(true)),
    tvParams
      ? fetchCalendarPage('discover/tv', tvParams, calendarPageOptions)
      : Promise.resolve(emptyCalendarCollection(true)),
    fetchReleaseOverrides()
  ]);

  const rawMovies = movieCollection.items;
  const movieItems = rawMovies.map((m) =>
    mapTmdbItem(m, 'movie', timeZone, now, regionParam === 'ALL' ? 'GLOBAL' : regionParam, 'Theatrical / Primary')
  );

  // Enrich every TV result on this bounded page, not just the first eight.
  // One detail request per unique series keeps the upstream work bounded by
  // the requested TMDB page while preserving all episode coordinates.
  const tvRaw = tvCollection.items;
  const calendarRegionLabel = regionParam === 'ALL' ? 'GLOBAL' : regionParam;
  const tvDetailState = await fetchCalendarTvDetailMap(typeFilter === 'series' ? tvRaw.slice(0, 8) : tvRaw, (id) =>
    fetchCalendarDetail(`${TMDB_BASE}/tv/${id}?api_key=${apiKey}`, 2800)
  );
  const tvItems = [];
  tvRaw.forEach((tv) => {
    const det = tvDetailState.details.get(String(tv.id)) || null;
    const base = mapTmdbItem(tv, 'series', timeZone, now, calendarRegionLabel, 'Series Premiere');
    if (det) {
      const sched = buildSeriesSchedule(det, timeZone, now);
      base.providerStatus = sched.providerStatus;
      base.nextSeasonLabel = sched.nextSeasonState.label;
      base.seasonCount = sched.seasons.length;
      if (typeFilter !== 'series') {
        calendarEpisodesFromTvDetail(tv, det, timeZone, now, calendarRegionLabel, 'Calendar')
          .forEach((episode) => {
            episode.providerStatus = sched.providerStatus;
            episode.nextSeasonLabel = sched.nextSeasonState.label;
            episode.seasonCount = sched.seasons.length;
            if (episode.releaseDate >= bounds.start && episode.releaseDate <= bounds.end) tvItems.push(episode);
          });
      }
    }
    if (base.releaseDate && base.releaseDate >= bounds.start && base.releaseDate <= bounds.end) {
      tvItems.push(base);
    }
  });
  if (typeFilter !== 'series' && tvDetailState.incomplete && tvCollection.pagination.requestComplete !== false) {
    // A missing detail must not silently turn into an incomplete episode list.
    // Keep successful rows and ask the UI to retry this same provider page.
    tvCollection.pagination = {
      ...tvCollection.pagination,
      complete: false,
      requestComplete: false,
      hasMore: true,
      nextPage: calendarPage
    };
  }

  let combined = applyOverridesToList([...movieItems, ...tvItems], overrides, timeZone, now, calendarFilter);

  // Filter strictly to selected month (unless TBA override explicitly marked for display)
  combined = combined.filter((item) => {
    if (typeFilter !== 'all' && item.type !== typeFilter) return false;
    if (langFilter && langFilter !== 'all' && item.language && item.language !== langFilter) return false;
    if (!item.releaseDate) return item.isAdminOverride;
    return item.releaseDate >= bounds.start && item.releaseDate <= bounds.end;
  });

  combined.sort((a, b) => (a.releaseDate || '9999-99-99').localeCompare(b.releaseDate || '9999-99-99') || (b.popularity || 0) - (a.popularity || 0));

  const responsePagination = combineCalendarPagination([movieCollection, tvCollection]);
  res.setHeader('Cache-Control', responsePagination.requestComplete === false ? 'no-store' : 'public, s-maxage=900, stale-while-revalidate=3600');
  res.status(200).json({
    ok: true,
    providerConfigured: true,
    provider: 'TMDB',
    attribution: 'This product uses the TMDB API but is not endorsed or certified by TMDB.',
    month: bounds.monthKey,
    range: { start: bounds.start, end: bounds.end },
    timezone: timeZone,
    today: todayIso,
    total: combined.length,
    filters: { network: calendarFilter.network, company: calendarFilter.company },
    pagination: responsePagination,
    fetchedAt: now.toISOString(),
    items: combined
  });
}
