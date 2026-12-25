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

function applyOverridesToList(items, overrides, timeZone, now) {
  const merged = items.map((item) => {
    const key = `${item.type}_${item.tmdbId || item.imdbId || item.id}`;
    const ov = overrides[key] || overrides[String(item.tmdbId)] || overrides[item.id];
    return ov ? mergeReleaseOverride(item, ov, timeZone, now) : item;
  });

  // Also include standalone admin-supplied overrides not already in the provider list
  const existingIds = new Set(merged.map((m) => `${m.type}_${m.tmdbId || m.id}`));
  for (const [key, ov] of Object.entries(overrides || {})) {
    if (!ov || typeof ov !== 'object' || !ov.title) continue;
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
    res.setHeader('Content-Disposition', `attachment; filename="minexus-cinema-${safeFilename}.ics"`);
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
    else if (/^tmdb-(?:tv-)?(\d+)$/.test(rawId)) tmdbId = Number(rawId.match(/(\d+)$/)[1]);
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
    const searchRegion = String(req.query.region || 'ALL').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2) || 'ALL';
    const [mv, tv] = await Promise.all([
      searchType === 'series' || searchType === 'episode'
        ? Promise.resolve(null)
        : fetchJson(`${TMDB_BASE}/search/movie?api_key=${apiKey}&query=${encodeURIComponent(q)}&include_adult=false&page=1`),
      searchType === 'movie'
        ? Promise.resolve(null)
        : fetchJson(`${TMDB_BASE}/search/tv?api_key=${apiKey}&query=${encodeURIComponent(q)}&include_adult=false&page=1`)
    ]);
    const items = [
      ...(mv?.results || []).map((m) => mapTmdbItem(m, 'movie', timeZone, now, searchRegion === 'ALL' ? 'GLOBAL' : searchRegion, 'Search result')),
      ...(tv?.results || []).map((t) => mapTmdbItem(t, 'series', timeZone, now, searchRegion === 'ALL' ? 'GLOBAL' : searchRegion, 'Search result'))
    ]
      .filter((it) => it.releaseDate)
      .sort((a, b) => String(a.releaseDate).localeCompare(String(b.releaseDate)))
      .slice(0, 40);
    res.setHeader('Cache-Control', 'public, s-maxage=120, stale-while-revalidate=600');
    res.status(200).json({ ok: true, items, providerConfigured: true });
    return;
  }

  // 5. Full Monthly / Agenda Release Calendar (`?action=calendar`)
  const bounds = getMonthBounds(req.query.month, todayIso);
  const typeFilter = String(req.query.type || 'all').toLowerCase();
  const langFilter = String(req.query.lang || 'all').toLowerCase().replace(/[^a-z]/g, '');
  const regionParam = String(req.query.region || 'ALL').toUpperCase();
  const langQuery = langFilter && langFilter !== 'all' ? `&with_original_language=${encodeURIComponent(langFilter)}` : '';
  const regionQuery = regionParam !== 'ALL' && /^[A-Z]{2}$/.test(regionParam) ? `&region=${regionParam}` : '';

  const [moviesPage1, moviesPage2, tvPage1, overrides] = await Promise.all([
    typeFilter === 'series' || typeFilter === 'episode'
      ? Promise.resolve(null)
      : fetchJson(
          `${TMDB_BASE}/discover/movie?api_key=${apiKey}&primary_release_date.gte=${bounds.start}&primary_release_date.lte=${bounds.end}${langQuery}${regionQuery}&sort_by=popularity.desc&page=1`
        ),
    typeFilter === 'series' || typeFilter === 'episode'
      ? Promise.resolve(null)
      : fetchJson(
          `${TMDB_BASE}/discover/movie?api_key=${apiKey}&primary_release_date.gte=${bounds.start}&primary_release_date.lte=${bounds.end}${langQuery}${regionQuery}&sort_by=popularity.desc&page=2`
        ),
    typeFilter === 'movie'
      ? Promise.resolve(null)
      : fetchJson(
          `${TMDB_BASE}/discover/tv?api_key=${apiKey}&air_date.gte=${bounds.start}&air_date.lte=${bounds.end}${langQuery}${regionQuery}&sort_by=popularity.desc&page=1`
        ),
    fetchReleaseOverrides()
  ]);

  const rawMovies = [...(moviesPage1?.results || []), ...(moviesPage2?.results || [])];
  const movieItems = rawMovies.map((m) =>
    mapTmdbItem(m, 'movie', timeZone, now, regionParam === 'ALL' ? 'GLOBAL' : regionParam, 'Theatrical / Primary')
  );

  // Enrich top 8 airing TV series with real next_episode_to_air & season premiere info
  const tvRaw = (tvPage1?.results || []).slice(0, 14);
  const tvDetails = await Promise.all(
    tvRaw.slice(0, 8).map((tv) => fetchJson(`${TMDB_BASE}/tv/${tv.id}?api_key=${apiKey}`, 2800))
  );
  const tvItems = [];
  tvRaw.forEach((tv, idx) => {
    const det = tvDetails[idx] || null;
    const base = mapTmdbItem(tv, 'series', timeZone, now, regionParam === 'ALL' ? 'GLOBAL' : regionParam, 'Series Premiere');
    if (det) {
      const sched = buildSeriesSchedule(det, timeZone, now);
      base.providerStatus = sched.providerStatus;
      base.nextSeasonLabel = sched.nextSeasonState.label;
      base.seasonCount = sched.seasons.length;
      if (sched.nextEpisode && sched.nextEpisode.airDate >= bounds.start && sched.nextEpisode.airDate <= bounds.end) {
        const epStatus = sched.nextEpisode.statusInfo;
        tvItems.push({
          ...base,
          id: `tmdb-tv-${tv.id}-${sched.nextEpisode.code}`,
          type: 'episode',
          season: sched.nextEpisode.seasonNumber,
          episode: sched.nextEpisode.episodeNumber,
          episodeCode: sched.nextEpisode.code,
          episodeName: sched.nextEpisode.name,
          releaseDate: sched.nextEpisode.airDate,
          status: epStatus.status,
          statusLabel: `${sched.nextEpisode.code} — ${epStatus.label}`,
          notYetReleased: epStatus.status === 'upcoming' || epStatus.status === 'tba' || epStatus.status === 'delayed' || epStatus.status === 'cancelled',
          daysUntil: epStatus.daysUntil,
          countdownText: epStatus.countdownText || '',
          showCountdown: epStatus.showCountdown,
          releaseType: `Episode (${sched.nextEpisode.code})`
        });
      }
    }
    if (base.releaseDate && base.releaseDate >= bounds.start && base.releaseDate <= bounds.end) {
      tvItems.push(base);
    }
  });

  let combined = applyOverridesToList([...movieItems, ...tvItems], overrides, timeZone, now);

  // Filter strictly to selected month (unless TBA override explicitly marked for display)
  combined = combined.filter((item) => {
    if (typeFilter !== 'all' && item.type !== typeFilter) return false;
    if (langFilter && langFilter !== 'all' && item.language && item.language !== langFilter) return false;
    if (!item.releaseDate) return item.isAdminOverride;
    return item.releaseDate >= bounds.start && item.releaseDate <= bounds.end;
  });

  combined.sort((a, b) => (a.releaseDate || '9999-99-99').localeCompare(b.releaseDate || '9999-99-99') || (b.popularity || 0) - (a.popularity || 0));

  res.setHeader('Cache-Control', 'public, s-maxage=900, stale-while-revalidate=3600');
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
    fetchedAt: now.toISOString(),
    items: combined
  });
}
