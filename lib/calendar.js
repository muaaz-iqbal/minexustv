/**
 * Mizanflix Cinema — Trustworthy Release Calendar Core Engine
 * Pure, deterministic module (zero side effects, zero DOM deps) shared by
 * server-side `/api/releases.js`, browser UI, and automated unit tests.
 */

import { isSafePublicHttpUrl } from './security.js';

export const DEFAULT_TIMEZONE = 'Asia/Karachi';

export const SUPPORTED_TIMEZONES = [
  { id: 'Asia/Karachi', label: 'Pakistan (PKT — Asia/Karachi)' },
  { id: 'Asia/Kolkata', label: 'India (IST — Asia/Kolkata)' },
  { id: 'Asia/Dubai', label: 'UAE (GST — Asia/Dubai)' },
  { id: 'Europe/London', label: 'UK (Europe/London)' },
  { id: 'America/New_York', label: 'US Eastern (America/New_York)' },
  { id: 'America/Los_Angeles', label: 'US Pacific (America/Los_Angeles)' },
  { id: 'UTC', label: 'UTC' }
];

export const TMDB_RELEASE_TYPE_LABELS = {
  1: 'Premiere',
  2: 'Theatrical (Limited)',
  3: 'Theatrical',
  4: 'Digital / Streaming',
  5: 'Physical',
  6: 'TV Broadcast'
};

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Validates and normalizes a date-only string `YYYY-MM-DD` (never parses through
 * local Date() constructor so timezone offsets can NEVER shift the calendar day).
 */
export function parseDateOnly(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const m = raw.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 1888 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  // Verify exact calendar date validity (e.g. rejects 2026-02-30)
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return {
    iso: `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    year,
    month,
    day
  };
}

/**
 * Returns today's calendar date `YYYY-MM-DD` in the requested IANA timezone
 * (defaults safely to Asia/Karachi).
 */
export function getTodayDateOnly(timeZone = DEFAULT_TIMEZONE, now = new Date()) {
  const tz = sanitizeTimezone(timeZone);
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(now);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // Fallback to UTC if Intl zone fails
  }
  return now.toISOString().slice(0, 10);
}

export function sanitizeTimezone(tz) {
  if (!tz || typeof tz !== 'string') return DEFAULT_TIMEZONE;
  const clean = tz.trim();
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: clean });
    return clean;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

/**
 * Formats `YYYY-MM-DD` as `DD MMM YYYY` (e.g. `25 Dec 2026`) with ZERO timezone shift.
 */
export function formatDateOnlyHuman(dateIso) {
  const p = parseDateOnly(dateIso);
  if (!p) return 'Date TBA';
  return `${String(p.day).padStart(2, '0')} ${MONTHS_SHORT[p.month - 1]} ${p.year}`;
}

/**
 * Returns integer whole days between two date-only strings (`targetIso - todayIso`).
 * Positive = future, 0 = today, negative = past.
 */
export function diffDaysDateOnly(targetIso, todayIso) {
  const t = parseDateOnly(targetIso);
  const b = parseDateOnly(todayIso);
  if (!t || !b) return null;
  const tUtc = Date.UTC(t.year, t.month - 1, t.day);
  const bUtc = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((tUtc - bUtc) / 86400000);
}

/**
 * Computes truthful release status & display label strictly from verified date/provider status.
 * NEVER invents a clock time when provider only gives a calendar date.
 */
export function computeReleaseStatus({
  releaseDate,
  providerStatus = '',
  overrideStatus = '',
  timeZone = DEFAULT_TIMEZONE,
  now = new Date()
}) {
  const todayIso = getTodayDateOnly(timeZone, now);
  const parsed = parseDateOnly(releaseDate);
  const normOverride = String(overrideStatus || '').trim().toLowerCase();
  const normProvider = String(providerStatus || '').trim().toLowerCase();

  // Explicit cancelled / delayed states take precedence when supported by source or admin
  if (normOverride === 'cancelled' || normProvider === 'canceled' || normProvider === 'cancelled') {
    return {
      status: 'cancelled',
      label: 'Cancelled',
      releaseDate: parsed ? parsed.iso : null,
      daysUntil: null,
      showCountdown: false,
      precision: 'none'
    };
  }

  if (normOverride === 'delayed') {
    return {
      status: 'delayed',
      label: parsed ? `Delayed — ${formatDateOnlyHuman(parsed.iso)}` : 'Delayed — Date TBA',
      releaseDate: parsed ? parsed.iso : null,
      daysUntil: parsed ? Math.max(0, diffDaysDateOnly(parsed.iso, todayIso)) : null,
      showCountdown: Boolean(parsed && diffDaysDateOnly(parsed.iso, todayIso) > 0),
      precision: parsed ? 'date-only' : 'none'
    };
  }

  // STRICT TRUTHFULNESS (Mizanora Org brief): TMDB pre-release provider
  // statuses ("Rumored", "Planned") must NEVER render as Released — their
  // tentative dates slip constantly (the "Dune: Part Three / Avengers:
  // Doomsday marked Released" class of bug). "In Production" / "Post
  // Production" with an already-past tentative date are likewise NOT
  // released until the date-based rule below can prove it after they leave
  // pre-release states; while still in those states a past date reads as
  // Coming Soon, never Released.
  const PRE_RELEASE = ['rumored', 'planned', 'in production', 'post production'];
  if (normOverride !== 'released' && PRE_RELEASE.includes(normProvider)) {
    if (normProvider === 'rumored' || normProvider === 'planned') {
      return {
        status: parsed && diffDaysDateOnly(parsed.iso, todayIso) > 0 ? 'upcoming' : 'tba',
        label: parsed && diffDaysDateOnly(parsed.iso, todayIso) > 0
          ? `Coming on ${formatDateOnlyHuman(parsed.iso)}`
          : 'Date TBA',
        releaseDate: parsed && diffDaysDateOnly(parsed.iso, todayIso) > 0 ? parsed.iso : null,
        daysUntil: parsed && diffDaysDateOnly(parsed.iso, todayIso) > 0 ? diffDaysDateOnly(parsed.iso, todayIso) : null,
        countdownText: parsed && diffDaysDateOnly(parsed.iso, todayIso) > 0 ? `In ${diffDaysDateOnly(parsed.iso, todayIso)} days` : '',
        showCountdown: Boolean(parsed && diffDaysDateOnly(parsed.iso, todayIso) > 0),
        precision: parsed ? 'date-only' : 'none'
      };
    }
    if (diffDaysDateOnly(parsed.iso, todayIso) <= 0) {
      return {
        status: 'upcoming',
        label: 'Coming Soon',
        releaseDate: parsed.iso,
        daysUntil: 0,
        showCountdown: false,
        precision: 'date-only'
      };
    }
    // future date + in/post production -> fall through to the date rule below
  }

  if (normOverride === 'tba' || !parsed) {
    return {
      status: 'tba',
      label: 'Date TBA',
      releaseDate: null,
      daysUntil: null,
      showCountdown: false,
      precision: 'none'
    };
  }

  const days = diffDaysDateOnly(parsed.iso, todayIso);
  if (days > 0) {
    return {
      status: 'upcoming',
      label: `Coming on ${formatDateOnlyHuman(parsed.iso)}`,
      releaseDate: parsed.iso,
      daysUntil: days,
      countdownText: days === 1 ? 'Releases tomorrow (date only)' : `In ${days} days`,
      showCountdown: true,
      precision: 'date-only'
    };
  }

  if (days === 0) {
    return {
      status: 'released',
      label: `Released Today (${formatDateOnlyHuman(parsed.iso)})`,
      releaseDate: parsed.iso,
      daysUntil: 0,
      showCountdown: false,
      precision: 'date-only'
    };
  }

  return {
    status: 'released',
    label: 'Released',
    releaseDate: parsed.iso,
    daysUntil: days,
    showCountdown: false,
    precision: 'date-only'
  };
}

/**
 * Extracts theatrical, digital/streaming, and regional dates from TMDB movie
 * `/release_dates` payload without confusing regional release windows.
 */
export function extractMovieReleaseWindows(releaseDatesPayload, preferredRegion = 'PK', fallbackPrimaryDate = null) {
  const results = Array.isArray(releaseDatesPayload?.results) ? releaseDatesPayload.results : [];
  const pref = String(preferredRegion || 'PK').toUpperCase();
  const windows = [];

  for (const countryBlock of results) {
    const region = String(countryBlock?.iso_3166_1 || '').toUpperCase();
    const list = Array.isArray(countryBlock?.release_dates) ? countryBlock.release_dates : [];
    for (const entry of list) {
      const parsed = parseDateOnly(String(entry?.release_date || ''));
      if (!parsed) continue;
      const typeCode = Number(entry?.type || 0);
      windows.push({
        region,
        date: parsed.iso,
        releaseTypeCode: typeCode,
        releaseType: TMDB_RELEASE_TYPE_LABELS[typeCode] || 'Release',
        note: String(entry?.note || '').trim(),
        certification: String(entry?.certification || '').trim(),
        source: 'TMDB'
      });
    }
  }

  windows.sort((a, b) => a.date.localeCompare(b.date));

  const pickByRegionAndType = (regionCode, typeCodes) =>
    windows.find((w) => w.region === regionCode && typeCodes.includes(w.releaseTypeCode)) || null;

  const regionalTheatrical = pickByRegionAndType(pref, [3, 2, 1]);
  const regionalDigital = pickByRegionAndType(pref, [4, 6]);
  const globalTheatrical = windows.find((w) => w.releaseTypeCode === 3) || windows.find((w) => w.releaseTypeCode === 2) || null;
  const globalDigital = windows.find((w) => w.releaseTypeCode === 4) || null;

  const primary = regionalTheatrical || regionalDigital || globalTheatrical || globalDigital || (
    parseDateOnly(fallbackPrimaryDate)
      ? {
          region: 'GLOBAL',
          date: parseDateOnly(fallbackPrimaryDate).iso,
          releaseTypeCode: 3,
          releaseType: 'Primary Release',
          note: '',
          certification: '',
          source: 'TMDB'
        }
      : null
  );

  return {
    primary,
    regionalTheatrical,
    regionalDigital,
    globalTheatrical,
    globalDigital,
    allWindows: windows.slice(0, 24)
  };
}

/**
 * Computes honest Series Season & Next-Episode schedule strictly from TMDB TV data.
 * NEVER assumes an unconfirmed future season exists.
 */
export function buildSeriesSchedule(tvDetail, timeZone = DEFAULT_TIMEZONE, now = new Date()) {
  const todayIso = getTodayDateOnly(timeZone, now);
  const rawSeasons = Array.isArray(tvDetail?.seasons) ? tvDetail.seasons : [];
  const seasons = rawSeasons
    .filter((s) => Number(s?.season_number) > 0)
    .map((s) => {
      const airParsed = parseDateOnly(s?.air_date);
      const statusInfo = computeReleaseStatus({
        releaseDate: airParsed ? airParsed.iso : null,
        timeZone,
        now
      });
      return {
        seasonNumber: Number(s.season_number),
        name: s.name || `Season ${s.season_number}`,
        episodeCount: Number(s.episode_count || 0),
        airDate: airParsed ? airParsed.iso : null,
        status: statusInfo.status,
        statusLabel: airParsed ? statusInfo.label : 'Upcoming season — date TBA',
        posterPath: s.poster_path || ''
      };
    })
    .sort((a, b) => a.seasonNumber - b.seasonNumber);

  const nextEpRaw = tvDetail?.next_episode_to_air || null;
  const nextEpDate = parseDateOnly(nextEpRaw?.air_date);
  const nextEpisode = nextEpRaw && nextEpDate
    ? {
        seasonNumber: Number(nextEpRaw.season_number || 0),
        episodeNumber: Number(nextEpRaw.episode_number || 0),
        code: `S${String(nextEpRaw.season_number || 0).padStart(2, '0')}E${String(nextEpRaw.episode_number || 0).padStart(2, '0')}`,
        name: nextEpRaw.name || 'TBA',
        airDate: nextEpDate.iso,
        statusInfo: computeReleaseStatus({ releaseDate: nextEpDate.iso, timeZone, now })
      }
    : null;

  const lastEpRaw = tvDetail?.last_episode_to_air || null;
  const lastEpDate = parseDateOnly(lastEpRaw?.air_date);
  const lastEpisode = lastEpRaw && lastEpDate
    ? {
        seasonNumber: Number(lastEpRaw.season_number || 0),
        episodeNumber: Number(lastEpRaw.episode_number || 0),
        code: `S${String(lastEpRaw.season_number || 0).padStart(2, '0')}E${String(lastEpRaw.episode_number || 0).padStart(2, '0')}`,
        name: lastEpRaw.name || '',
        airDate: lastEpDate.iso
      }
    : null;

  const seriesStatus = String(tvDetail?.status || '').trim();
  const normSeriesStatus = seriesStatus.toLowerCase();

  // Check for any confirmed future season
  const futureDatedSeason = seasons.find((s) => s.airDate && diffDaysDateOnly(s.airDate, todayIso) > 0) || null;
  const futureTbaSeason = seasons.find((s) => !s.airDate) || null;

  let nextSeasonState;
  if (normSeriesStatus === 'canceled' || normSeriesStatus === 'cancelled') {
    nextSeasonState = { state: 'cancelled', label: 'Cancelled — No confirmed next season' };
  } else if (normSeriesStatus === 'ended') {
    nextSeasonState = { state: 'none', label: 'Ended — No confirmed next season' };
  } else if (futureDatedSeason) {
    nextSeasonState = {
      state: 'confirmed',
      label: `${futureDatedSeason.name} premieres ${formatDateOnlyHuman(futureDatedSeason.airDate)}`,
      seasonNumber: futureDatedSeason.seasonNumber,
      airDate: futureDatedSeason.airDate
    };
  } else if (futureTbaSeason || normSeriesStatus === 'in production' || normSeriesStatus === 'planned') {
    nextSeasonState = {
      state: 'tba',
      label: 'Upcoming season — date TBA',
      seasonNumber: futureTbaSeason ? futureTbaSeason.seasonNumber : null,
      airDate: null
    };
  } else if (nextEpisode) {
    nextSeasonState = {
      state: 'airing',
      label: `Next episode ${nextEpisode.code} on ${formatDateOnlyHuman(nextEpisode.airDate)}`,
      airDate: nextEpisode.airDate
    };
  } else {
    nextSeasonState = {
      state: 'none',
      label: 'No confirmed next season'
    };
  }

  return {
    providerStatus: seriesStatus || 'Unknown',
    seasons,
    nextEpisode,
    lastEpisode,
    nextSeasonState
  };
}

/**
 * Merges an admin-supplied verified override onto a provider item without letting
 * subsequent provider syncs clobber manual edits. Marks `isAdminOverride: true`.
 */
export function mergeReleaseOverride(item, override, timeZone = DEFAULT_TIMEZONE, now = new Date()) {
  if (!override || typeof override !== 'object') return item;
  const effectiveDate = override.releaseDate !== undefined ? override.releaseDate : item.releaseDate;
  const computed = computeReleaseStatus({
    releaseDate: effectiveDate,
    providerStatus: item.providerStatus || '',
    overrideStatus: override.status || '',
    timeZone,
    now
  });
  return {
    ...item,
    title: override.title || item.title,
    releaseDate: computed.releaseDate,
    status: computed.status,
    statusLabel: computed.label,
    daysUntil: computed.daysUntil,
    countdownText: computed.countdownText || '',
    showCountdown: computed.showCountdown,
    releaseType: override.releaseType || item.releaseType || 'Release',
    region: override.region || item.region || 'PK',
    source: 'Admin Verified Override',
    sourceUrl: isSafePublicHttpUrl(override.sourceUrl) ? String(override.sourceUrl).trim() : '',
    confidence: override.confidence || 'verified',
    overrideReason: override.reason || '',
    overrideUpdatedBy: override.updatedBy || '',
    overrideUpdatedAt: override.updatedAt || null,
    isAdminOverride: true,
    providerSnapshot: {
      releaseDate: item.releaseDate || null,
      status: item.status || 'tba',
      source: item.source || 'TMDB'
    }
  };
}

function releaseEpisodeCode(item) {
  const explicit = String((item && (item.episodeCode || item.episode_code)) || '');
  const match = explicit.match(/\bS0*(\d{1,2})\s*[:\-_ ]?\s*E0*(\d{1,4})\b/i) ||
    String((item && item.id) || '').match(/\bS0*(\d{1,2})\s*[:\-_ ]?\s*E0*(\d{1,4})\b/i);
  if (match) {
    const season = Number(match[1]);
    const episode = Number(match[2]);
    if (season > 0 && episode > 0) return `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
  }
  const season = Number(item && (item.season || item.season_number));
  const episode = Number(item && (item.episode || item.episode_number));
  return Number.isInteger(season) && Number.isInteger(episode) && season > 0 && episode > 0
    ? `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}` : '';
}

/**
 * Deduplicates calendar/release items by canonical key `(type:tmdbId)` or `(type:imdbId)`.
 * Keeps Admin Overrides over raw provider duplicates. Episode codes are part
 * of the identity so two episodes of one show are never collapsed together.
 */
export function deduplicateReleaseItems(items) {
  const byKey = new Map();
  // Normalized title identity: case / hyphen / punctuation / whitespace
  // insensitive, so the SAME episode arriving from two providers as
  // "Eshref Tek", "ESHREF-TEK" and "Eshref  Tek" (the reported split-entry
  // bug) collapses to one row instead of three.
  const normTitle = (t) =>
    String(t || '')
      .toLowerCase()
      .replace(/['’"]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .replace(/\s+/g, ' ');
  for (const item of items || []) {
    if (!item) continue;
    const type = item.type === 'series' ? 'series' : item.type === 'episode' ? 'episode' : 'movie';
    const episodeCode = type === 'episode' ? releaseEpisodeCode(item) : '';
    const episodeIdentity = episodeCode || (type === 'episode'
      ? `id:${item.tmdbId || item.imdbId || item.id || normTitle(item.title)}` : '');
    const epSuffix = episodeIdentity ? `:${episodeIdentity}` : '';
    const canonicalId = item.tmdbId
      ? `${type}:tmdb:${item.tmdbId}${epSuffix}`
      : item.imdbId
        ? `${type}:imdb:${item.imdbId}${epSuffix}`
        : `${type}:title:${normTitle(item.title)}${epSuffix}:${item.releaseDate || 'tba'}`;
    // Cross-source merge: the same item may arrive once with only a TMDB id
    // and once with only an IMDb id. Their canonical keys differ, so also
    // index by normalized title + episode + date and merge into whichever
    // bucket already holds this title.
    const titleId = `${type}:title:${normTitle(item.title)}${epSuffix}:${item.releaseDate || 'tba'}`;
    let existingKey = canonicalId;
    let existing = byKey.get(canonicalId);
    if (!existing) {
      for (const [k, v] of byKey) {
        if (k.startsWith(`${type}:title:`) && k === titleId) { existing = v; existingKey = k; break; }
        const existingEpisodeCode = type === 'episode' ? releaseEpisodeCode(v) : '';
        if (normTitle(v.title) === normTitle(item.title) && episodeCode && existingEpisodeCode === episodeCode
          && (v.releaseDate || 'tba') === (item.releaseDate || 'tba')) { existing = v; existingKey = k; break; }
      }
    }
    if (!existing) {
      byKey.set(canonicalId, item);
    } else if (item.isAdminOverride && !existing.isAdminOverride) {
      byKey.set(existingKey, item);
    } else if (!existing.releaseDate && item.releaseDate) {
      byKey.set(existingKey, item);
    }
  }
  return Array.from(byKey.values());
}

/**
 * Escapes text fields per RFC 5545 Section 3.3.11 for `.ics` files.
 */
function escapeIcsText(raw) {
  return String(raw || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\n|\r/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

/**
 * Generates a standards-compliant RFC 5545 `.ics` file for a single release event.
 * Uses `VALUE=DATE` all-day semantics for date-only releases so the release date NEVER
 * shifts across timezones when imported into Google Calendar / Apple Calendar / Outlook.
 */
export function generateIcsEvent({
  id,
  title,
  releaseDate,
  type = 'movie',
  releaseType = 'Release',
  region = 'PK',
  source = 'TMDB',
  url = 'https://minexustvs.web.app/calendar',
  now = new Date()
}) {
  const parsed = parseDateOnly(releaseDate);
  if (!parsed) {
    throw new Error('Cannot export .ics for an event without a confirmed YYYY-MM-DD release date');
  }
  const startStr = `${String(parsed.year).padStart(4, '0')}${String(parsed.month).padStart(2, '0')}${String(parsed.day).padStart(2, '0')}`;
  const nextDay = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + 1));
  const endStr = `${String(nextDay.getUTCFullYear()).padStart(4, '0')}${String(nextDay.getUTCMonth() + 1).padStart(2, '0')}${String(nextDay.getUTCDate()).padStart(2, '0')}`;
  const dtStamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const uid = `${String(id || `${type}-${startStr}`).replace(/[^a-zA-Z0-9._-]/g, '')}@mizanflixcinema.app`;
  const kindLabel = type === 'episode' ? 'Episode' : type === 'series' ? 'Series' : 'Movie';

  const summary = `${title} (${kindLabel} — ${releaseType})`;
  const description = [
    `Title: ${title}`,
    `Release Date: ${formatDateOnlyHuman(parsed.iso)} (date-only release window)`,
    `Type: ${kindLabel} — ${releaseType}`,
    region ? `Region: ${region}` : '',
    `Source: ${source}`,
    url ? `Details: ${url}` : ''
  ]
    .filter(Boolean)
    .join('\n');

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Mizanflix Cinema//Release Calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART;VALUE=DATE:${startStr}`,
    `DTEND;VALUE=DATE:${endStr}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `DESCRIPTION:${escapeIcsText(description)}`,
    url ? `URL:${url}` : '',
    'TRANSP:TRANSPARENT',
    'END:VEVENT',
    'END:VCALENDAR',
    ''
  ]
    .filter(Boolean)
    .join('\r\n');
}
