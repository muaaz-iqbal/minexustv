/**
 * Mizanflix Cinema — Universal Studio / Company / Industry Catalog (pure logic)
 * ---------------------------------------------------------------------------
 * Single source of truth for the Studios & Industries hub:
 *
 *   - STUDIO_CATALOG     built-in studios, networks and industries with their
 *                        TMDB company/network ids (or industry discover
 *                        params), brand color/emoji and supported media.
 *   - MARVEL_TIMELINE    the MCU in in-universe chronological order with
 *                        phase/saga tags and special (one-shot) markers.
 *   - buildDiscoverParams(entry, media, page)
 *                        TMDB /discover params for any catalog entry.
 *   - normalizeTitleForSort / compareTitles
 *                        deterministic A–Z collation, optionally ignoring a
 *                        leading "The" / "A" / "An" (localeCompare-based).
 *   - sortCatalog(items, mode, opts)
 *                        featured / trending / az / za / year / rating /
 *                        Marvel chronological + release orderings. Always
 *                        returns a NEW array — the loaded pool is never
 *                        mutated, so re-sorting never loses loaded items.
 *   - dedupeById(items)  merge duplicates by TMDB id (mediaType + tmdbId),
 *                        filling missing poster/rating from later copies.
 *   - mergeCustomStudios(base, customObj)
 *                        org-added companies from RTDB
 *                        (app_config/studios_custom), validated + merged.
 *
 * The browser UI (js/studios-ui.js) mirrors this exact data + logic; the
 * slug order is kept in sync by tests/studios.test.mjs (same established
 * lib <-> js mirror pattern as lib/calendar.js <-> js/calendar-ui.js).
 */

// ---------------------------------------------------------------------------
// Built-in catalog. kind: 'company' (TMDB company id) | 'network' (TMDB
// network id for series + optional company id for movies) | 'industry'
// (discover params instead of an id). media: 'movie' | 'tv' | 'both'.
// ---------------------------------------------------------------------------
export const STUDIO_CATALOG = [
  // ---- Featured studios (companies) ----
  { slug: 'marvel', name: 'Marvel Studios', kind: 'company', tmdbId: 420, media: 'movie', group: 'studios', emoji: '🛡️', color: '#e62429', tagline: 'The Marvel Cinematic Universe — every phase, start to end.', minVotes: 0, timeline: true },
  { slug: 'disney', name: 'Walt Disney Pictures', kind: 'company', tmdbId: 2, media: 'both', group: 'studios', emoji: '🏰', color: '#4f9cf9', tagline: 'Disney classics, animation and live-action magic.', minVotes: 5 },
  { slug: 'pixar', name: 'Pixar', kind: 'company', tmdbId: 3, media: 'both', group: 'studios', emoji: '💡', color: '#f5c518', tagline: 'Pixar Animation Studios.', minVotes: 5 },
  { slug: 'fox', name: '20th Century Studios', kind: 'company', tmdbId: 127928, media: 'both', group: 'studios', emoji: '🦊', color: '#f59e0b', tagline: 'Formerly 20th Century Fox.', minVotes: 5 },
  { slug: 'warner', name: 'Warner Bros. Pictures', kind: 'company', tmdbId: 174, media: 'both', group: 'studios', emoji: '🐰', color: '#3b82f6', tagline: 'Warner Bros. — DC, Harry Potter and timeless classics.', minVotes: 5 },
  { slug: 'universal', name: 'Universal Pictures', kind: 'company', tmdbId: 33, media: 'both', group: 'studios', emoji: '🌐', color: '#22c55e', tagline: 'Universal Pictures.', minVotes: 5 },
  { slug: 'paramount', name: 'Paramount Pictures', kind: 'company', tmdbId: 4, media: 'both', group: 'studios', emoji: '⛰️', color: '#38bdf8', tagline: 'Paramount Pictures.', minVotes: 5 },
  { slug: 'sony', name: 'Sony Pictures (Columbia)', kind: 'company', tmdbId: 5, media: 'both', group: 'studios', emoji: '🕷️', color: '#a78bfa', tagline: 'Columbia Pictures / Sony — Spider-Verse and more.', minVotes: 5 },
  { slug: 'a24', name: 'A24', kind: 'company', tmdbId: 41077, media: 'both', group: 'studios', emoji: '🎞️', color: '#e2e8f0', tagline: 'A24 films and series.', minVotes: 5 },
  { slug: 'dreamworks', name: 'DreamWorks', kind: 'company', tmdbId: 521, media: 'both', group: 'studios', emoji: '🎣', color: '#34d399', tagline: 'DreamWorks Pictures & Animation.', minVotes: 5 },
  { slug: 'ghibli', name: 'Studio Ghibli', kind: 'company', tmdbId: 10342, media: 'movie', group: 'studios', emoji: '🌿', color: '#7dd3fc', tagline: 'Hayao Miyazaki and Studio Ghibli classics.', minVotes: 5 },
  // ---- Networks & streaming ----
  { slug: 'netflix', name: 'Netflix', kind: 'network', tmdbId: 213, companyId: 71362, media: 'both', group: 'networks', emoji: 'N', color: '#e50914', tagline: 'Netflix originals and global hits.', minVotes: 5 },
  { slug: 'hulu', name: 'Hulu', kind: 'network', tmdbId: 453, companyId: 330, media: 'both', group: 'networks', emoji: 'H', color: '#1ce783', tagline: 'Hulu originals and series.', minVotes: 5 },
  { slug: 'disneyplus', name: 'Disney+', kind: 'network', tmdbId: 2739, media: 'tv', group: 'networks', emoji: '✨', color: '#2f6fed', tagline: 'Disney+ series.', minVotes: 5 },
  { slug: 'hbo', name: 'HBO', kind: 'network', tmdbId: 49, media: 'tv', group: 'networks', emoji: '🐉', color: '#94a3b8', tagline: 'HBO series.', minVotes: 5 },
  { slug: 'primevideo', name: 'Prime Video', kind: 'network', tmdbId: 1024, companyId: 6538, media: 'both', group: 'networks', emoji: '📦', color: '#00a8e1', tagline: 'Prime Video originals.', minVotes: 5 },
  { slug: 'hbomax', name: 'HBO Max', kind: 'network', tmdbId: 3186, companyId: 3268, media: 'both', group: 'networks', emoji: '🟣', color: '#b39bff', tagline: 'HBO Max originals and blockbuster movies.', minVotes: 5, aliases: ['hbo max', 'max'] },
  { slug: 'appletv', name: 'Apple TV+', kind: 'network', tmdbId: 2552, companyId: 194232, media: 'both', group: 'networks', emoji: '🍎', color: '#cbd5e1', tagline: 'Apple TV+ originals and films.', minVotes: 5 },
  { slug: 'paramountplus', name: 'Paramount+', kind: 'network', tmdbId: 4330, companyId: 127845, media: 'both', group: 'networks', emoji: '⛰️', color: '#0064ff', tagline: 'Paramount+ series and films.', minVotes: 5 },
  { slug: 'peacock', name: 'Peacock', kind: 'network', tmdbId: 3353, companyId: 254409, media: 'both', group: 'networks', emoji: '🦚', color: '#f5c518', tagline: 'Peacock originals and NBC library.', minVotes: 5 },
  { slug: 'star', name: 'Star TV / Disney+ Hotstar', kind: 'network', tmdbId: 2555, media: 'tv', group: 'networks', emoji: '⭐', color: '#f97316', tagline: 'Star Plus dramas and Hotstar originals.', minVotes: 3, aliases: ['star plus', 'hotstar', 'disney hotstar'] },
  { slug: 'bbc', name: 'BBC', kind: 'network', tmdbId: 4, media: 'tv', group: 'networks', emoji: '🇬🇧', color: '#ef4444', tagline: 'BBC dramas, documentaries and comedy.', minVotes: 5 },
  { slug: 'itv', name: 'ITV', kind: 'network', tmdbId: 9, media: 'tv', group: 'networks', emoji: '📺', color: '#60a5fa', tagline: 'ITV dramas, soaps and entertainment.', minVotes: 5 },
  { slug: 'zee', name: 'Zee TV', kind: 'network', tmdbId: 526, media: 'tv', group: 'networks', emoji: '🟠', color: '#a855f7', tagline: 'Zee TV serials and Zee5 originals.', minVotes: 3 },
  { slug: 'sonyliv', name: 'Sony LIV / SET', kind: 'network', tmdbId: 3067, media: 'tv', group: 'networks', emoji: '▶️', color: '#0ea5e9', tagline: 'Sony Entertainment Television and Sony LIV originals.', minVotes: 3, aliases: ['set', 'sony', 'sony liv'] },
  { slug: 'geotv', name: 'Geo PK', kind: 'network', tmdbId: 751, media: 'tv', group: 'pakistan', emoji: '🌍', color: '#16a34a', tagline: 'Geo Entertainment dramas and Ramazan transmissions.', minVotes: 0, includeAdult: true, aliases: ['geo', 'geo tv', 'geo pk', 'geo entertainment', 'har pal geo'] },
  { slug: 'ary', name: 'ARY Digital', kind: 'network', tmdbId: 815, companyId: 83223, media: 'both', group: 'pakistan', emoji: '🇵🇰', color: '#dc2626', tagline: 'ARY Digital series and ARY Films movies.', minVotes: 0, includeAdult: true, aliases: ['ary', 'ary digital', 'ary digital network', 'ary films'] },
  { slug: 'humtv', name: 'Hum TV', kind: 'network', tmdbId: 1204, media: 'tv', group: 'pakistan', emoji: '🇵🇰', color: '#0ea5e9', tagline: 'Hum TV Pakistani dramas and entertainment.', minVotes: 0, includeAdult: true, aliases: ['hum', 'hum tv', 'hum network'] },
  { slug: 'greentv', name: 'Green PK', kind: 'network', tmdbId: 7134, media: 'tv', group: 'pakistan', emoji: '🟩', color: '#22c55e', tagline: 'Green TV Pakistani dramas and morning shows.', minVotes: 0, includeAdult: true, aliases: ['green', 'green tv', 'green pk', 'green entertainment'] },
  // ---- Industries & regions (discover params, no single company id) ----
  { slug: 'indian', name: 'Indian Cinema', kind: 'industry', media: 'both', group: 'industries', emoji: '🇮🇳', color: '#ff9933', tagline: 'Hindi, Tamil, Telugu, Malayalam, Kannada, Punjabi & Bengali cinema.', minVotes: 5, params: { with_original_language: 'hi|te|ta|ml|kn|pa|bn' } },
  { slug: 'pakistani', name: 'Pakistani Cinema', kind: 'industry', media: 'both', group: 'industries', emoji: '🇵🇰', color: '#0a9d58', tagline: 'Pakistani films, Urdu dramas and Punjabi cinema.', minVotes: 0, includeAdult: true, params: { with_original_language: 'ur|pa|hi|en' } },
  { slug: 'turkish', name: 'Turkish', kind: 'industry', media: 'both', group: 'industries', emoji: '🇹🇷', color: '#e30a17', tagline: 'Turkish films and series.', minVotes: 5, params: { with_original_language: 'tr' } },
  { slug: 'korean', name: 'Korean', kind: 'industry', media: 'both', group: 'industries', emoji: '🇰🇷', color: '#5b8def', tagline: 'Korean cinema and K-dramas.', minVotes: 5, params: { with_original_language: 'ko' } },
  { slug: 'anime', name: 'Anime', kind: 'industry', media: 'both', group: 'industries', emoji: '🎌', color: '#f472b6', tagline: 'Japanese animation — films and series.', minVotes: 10, params: { with_original_language: 'ja', with_genres: '16' } }
];

export const STUDIO_GROUPS = [
  { id: 'studios', label: 'Studios' },
  { id: 'networks', label: 'Networks & Streaming' },
  { id: 'pakistan', label: 'Pakistani Channels' },
  { id: 'industries', label: 'Industries & Regions' },
  { id: 'custom', label: 'Added by Mizanora Org' }
];

// ---------------------------------------------------------------------------
// Marvel Cinematic Universe — in-universe chronological order (start to end).
// Best-effort mainstream continuity order (1940s → present). Black Widow is
// a Phase Four release set in 2016 (right after Civil War), so its
// chronological position sits in Phase Three territory while its phase tag
// stays honest. `special: true` marks one-shot presentations. Titles not
// yet released / not returned by the company discover are simply skipped
// by the UI; unknown Marvel films append by release date.
// ---------------------------------------------------------------------------
export const MARVEL_TIMELINE = [
  // Phase One — Infinity Saga
  { tmdbId: 44, phase: 1 },        // Captain America: The First Avenger (1943–45)
  { tmdbId: 1726, phase: 1 },      // Iron Man (2008)
  { tmdbId: 10138, phase: 1 },     // Iron Man 2 (2010)
  { tmdbId: 10195, phase: 1 },     // Thor (2011)
  { tmdbId: 24428, phase: 1 },     // Marvel's The Avengers (2012)
  // Phase Two — Infinity Saga
  { tmdbId: 68721, phase: 2 },     // Iron Man 3 (2012)
  { tmdbId: 76338, phase: 2 },     // Thor: The Dark World (2013)
  { tmdbId: 10042, phase: 2 },     // Captain America: The Winter Soldier (2014)
  { tmdbId: 118340, phase: 2 },    // Guardians of the Galaxy (2014)
  { tmdbId: 283995, phase: 2 },    // Guardians of the Galaxy Vol. 2 (2014)
  { tmdbId: 99861, phase: 2 },     // Avengers: Age of Ultron (2015)
  { tmdbId: 102899, phase: 2 },    // Ant-Man (2015)
  // Phase Three — Infinity Saga (Black Widow released Phase 4, set 2016)
  { tmdbId: 271110, phase: 3 },    // Captain America: Civil War (2016)
  { tmdbId: 497698, phase: 4 },    // Black Widow (2016, chronological)
  { tmdbId: 284052, phase: 3 },    // Doctor Strange (2016–17)
  { tmdbId: 284054, phase: 3 },    // Black Panther (2016–17)
  { tmdbId: 315635, phase: 3 },    // Spider-Man: Homecoming (2016)
  { tmdbId: 284053, phase: 3 },    // Thor: Ragnarok (2017)
  { tmdbId: 363088, phase: 3 },    // Ant-Man and the Wasp (2018)
  { tmdbId: 299536, phase: 3 },    // Avengers: Infinity War (2018)
  { tmdbId: 299534, phase: 3 },    // Avengers: Endgame (2023)
  // Phase Four — Multiverse Saga
  { tmdbId: 566525, phase: 4 },    // Shang-Chi and the Legend of the Ten Rings (2023/24)
  { tmdbId: 524434, phase: 4 },    // Eternals (2024/25)
  { tmdbId: 420818, phase: 3 },    // Spider-Man: Far From Home (2024) — Phase 3 epilogue
  { tmdbId: 508942, phase: 4 },    // Spider-Man: No Way Home (2024)
  { tmdbId: 505642, phase: 4 },    // Black Panther: Wakanda Forever (2024)
  { tmdbId: 616037, phase: 4 },    // Thor: Love and Thunder (2024)
  { tmdbId: 453395, phase: 4 },    // Doctor Strange in the Multiverse of Madness (2024)
  // Phase Five — Multiverse Saga
  { tmdbId: 640146, phase: 5 },    // Ant-Man and the Quantumania (2025)
  { tmdbId: 988300, phase: 5, special: true }, // The Guardians of the Galaxy Holiday Special (2025)
  { tmdbId: 447365, phase: 5 },    // Guardians of the Galaxy Vol. 3 (2025)
  { tmdbId: 609681, phase: 5 },    // The Marvels (2025)
  { tmdbId: 934604, phase: 5, special: true }, // Werewolf by Night (2025)
  { tmdbId: 533535, phase: 5 },    // Deadpool & Wolverine (2024/25)
  { tmdbId: 822119, phase: 5 },    // Captain America: Brave New World (2025)
  // Phase Six — Multiverse Saga
  { tmdbId: 986056, phase: 6 },    // Thunderbolts* (2025)
  { tmdbId: 617126, phase: 6 }     // The Fantastic Four: First Steps (2025)
];

export function marvelSagaForPhase(phase) {
  const p = Number(phase) || 0;
  if (p >= 1 && p <= 3) return 'Infinity Saga';
  if (p >= 4 && p <= 6) return 'Multiverse Saga';
  return '';
}

/** Map of tmdbId -> { position (1-based, chronological), phase, saga, special } */
export const MARVEL_TIMELINE_INDEX = (() => {
  const map = new Map();
  MARVEL_TIMELINE.forEach((entry, i) => {
    map.set(entry.tmdbId, {
      position: i + 1,
      phase: entry.phase,
      saga: marvelSagaForPhase(entry.phase),
      special: !!entry.special
    });
  });
  return map;
})();

// ---------------------------------------------------------------------------
// Discover params
// ---------------------------------------------------------------------------
// TMDB discover/search endpoints reject pages above 500. Keeping this boundary
// in one place prevents a bad `total_pages` response from creating an infinite
// Load More loop; it is not an application-level catalog truncation.
export const TMDB_MAX_PAGE = 500;

export function normalizeTmdbPage(page) {
  const value = Math.floor(Number(page));
  if (!Number.isFinite(value)) return 1;
  return Math.min(TMDB_MAX_PAGE, Math.max(1, value));
}

export function normalizeTmdbPageMeta(data, requestedPage = 1) {
  const page = normalizeTmdbPage(requestedPage);
  const totalResults = Number(data && data.total_results);
  const rawTotalPages = Number(data && data.total_pages);
  const totalPages = Number.isFinite(rawTotalPages) && rawTotalPages > 0
    ? Math.min(TMDB_MAX_PAGE, Math.floor(rawTotalPages))
    : 0;
  return {
    page,
    totalResults: Number.isFinite(totalResults) && totalResults >= 0 ? Math.floor(totalResults) : 0,
    totalPages,
    hasMore: page < totalPages
  };
}

export function buildDiscoverParams(entry, media, page = 1, opts = null) {
  if (!entry) return null;
  const type = media === 'tv' ? 'tv' : 'movie';
  if (!supportsMedia(entry, type)) return null;
  const sortBy = (opts && opts.sortBy) || 'popularity.desc';
  const minVotes = opts && opts.minVotes != null
    ? Math.max(0, Number(opts.minVotes) || 0)
    : (entry.minVotes != null ? Math.max(0, Number(entry.minVotes) || 0) : 0);
  // Company/network queries deliberately do not inherit language, region or
  // genre filters from an industry. Regional/custom catalogs make the adult
  // choice explicit instead of silently losing low-vote regional titles.
  const includeAdult = opts && opts.includeAdult != null
    ? opts.includeAdult === true
    : entry.includeAdult === true;
  const params = {
    sort_by: sortBy,
    page: normalizeTmdbPage(page),
    'vote_count.gte': minVotes,
    include_adult: includeAdult ? 'true' : 'false'
  };
  if (opts && opts.minRating != null) params['vote_average.gte'] = opts.minRating;
  if (entry.kind === 'company') {
    params.with_companies = entry.tmdbId;
  } else if (entry.kind === 'network') {
    if (type === 'tv') params.with_networks = entry.tmdbId;
    else if (entry.companyId) params.with_companies = entry.companyId;
    else return null; // a network without a movie company mapping
  } else if (entry.kind === 'industry') {
    Object.assign(params, entry.params || {});
    // Catalog params are filters, never pagination controls.
    params.page = normalizeTmdbPage(page);
    params.include_adult = includeAdult ? 'true' : 'false';
  } else {
    return null;
  }
  return params;
}

export function supportsMedia(entry, media) {
  if (!entry || (media !== 'movie' && media !== 'tv')) return false;
  if (entry.kind === 'network' && media === 'movie' && !entry.companyId) return false;
  if (entry.media === 'both') return true;
  return entry.media === media;
}

// ---------------------------------------------------------------------------
// Title collation + sorting (never mutates the input array)
// ---------------------------------------------------------------------------
export function normalizeTitleForSort(title, ignoreArticles = true) {
  let t = String(title == null ? '' : title).trim().toLowerCase();
  t = t.replace(/^["'“”‘’(\[]+/, '').trim();
  if (ignoreArticles) t = t.replace(/^(the|a|an)\s+/, '');
  return t.replace(/\s+/g, ' ').trim();
}

function tmdbTieBreak(a, b) {
  const ai = Number(a && a.tmdbId) || 0;
  const bi = Number(b && b.tmdbId) || 0;
  return ai - bi;
}

export function compareTitles(a, b, ignoreArticles = true) {
  const na = normalizeTitleForSort(a && a.title, ignoreArticles);
  const nb = normalizeTitleForSort(b && b.title, ignoreArticles);
  const cmp = na.localeCompare(nb, 'en', { sensitivity: 'base', numeric: true });
  return cmp !== 0 ? cmp : tmdbTieBreak(a, b);
}

function ratingVal(item) {
  const n = parseFloat(item && item.rating);
  return Number.isFinite(n) ? n : -1;
}
function yearVal(item) {
  const n = parseInt(item && item.year, 10);
  return Number.isFinite(n) ? n : null;
}
function releaseVal(item) {
  const d = String((item && (item.releaseDate || item.release_date)) || '');
  return /^\d{4}-\d{2}-\d{2}/.test(d) ? d : '';
}

export function sortCatalog(items, mode = 'featured', opts = {}) {
  const list = Array.isArray(items) ? items.slice() : [];
  const ignoreArticles = opts.ignoreArticles !== false;
  switch (mode) {
    case 'az':
      return list.sort((a, b) => compareTitles(a, b, ignoreArticles));
    case 'za':
      return list.sort((a, b) => compareTitles(b, a, ignoreArticles));
    case 'yearDesc':
      return list.sort((a, b) => {
        const ya = yearVal(a), yb = yearVal(b);
        if (ya == null && yb == null) return compareTitles(a, b, ignoreArticles);
        if (ya == null) return 1;
        if (yb == null) return -1;
        return yb - ya || compareTitles(a, b, ignoreArticles);
      });
    case 'yearAsc':
      return list.sort((a, b) => {
        const ya = yearVal(a), yb = yearVal(b);
        if (ya == null && yb == null) return compareTitles(a, b, ignoreArticles);
        if (ya == null) return 1;
        if (yb == null) return -1;
        return ya - yb || compareTitles(a, b, ignoreArticles);
      });
    case 'rating':
      return list.sort((a, b) =>
        (ratingVal(b) - ratingVal(a)) ||
        (Number(b._votes) || 0) - (Number(a._votes) || 0) ||
        compareTitles(a, b, ignoreArticles));
    case 'trending':
      return list.sort((a, b) =>
        (Number(b._pop) || 0) - (Number(a._pop) || 0) ||
        compareTitles(a, b, ignoreArticles));
    case 'relAsc':
      return list.sort((a, b) => {
        const da = releaseVal(a), db = releaseVal(b);
        if (!da && !db) return compareTitles(a, b, ignoreArticles);
        if (!da) return 1;
        if (!db) return -1;
        return da < db ? -1 : da > db ? 1 : compareTitles(a, b, ignoreArticles);
      });
    case 'relDesc':
      return list.sort((a, b) => {
        const da = releaseVal(a), db = releaseVal(b);
        if (!da && !db) return compareTitles(a, b, ignoreArticles);
        if (!da) return 1;
        if (!db) return -1;
        return da > db ? -1 : da < db ? 1 : compareTitles(a, b, ignoreArticles);
      });
    case 'chrono': {
      const index = opts.timelineIndex || MARVEL_TIMELINE_INDEX;
      return list.sort((a, b) => {
        const ta = index.get(Number(a && a.tmdbId));
        const tb = index.get(Number(b && b.tmdbId));
        if (ta && tb) return ta.position - tb.position || tmdbTieBreak(a, b);
        if (ta) return -1;
        if (tb) return 1;
        const da = releaseVal(a), db = releaseVal(b);
        if (da && db && da !== db) return da < db ? -1 : 1;
        return compareTitles(a, b, ignoreArticles);
      });
    }
    case 'featured':
    default:
      return list;
  }
}

// ---------------------------------------------------------------------------
// Dedupe by unique TMDB id, merging missing poster/rating from later copies
// (input items are not mutated; merged entries are shallow copies).
// ---------------------------------------------------------------------------
export function itemKey(item) {
  if (!item) return '';
  const tmdbId = Number(item.tmdbId);
  if (Number.isFinite(tmdbId) && tmdbId > 0) {
    const type = item.tmdbType || (item.type === 'series' ? 'tv' : 'movie');
    return `${type}:${tmdbId}`;
  }
  return String(item.id || item.title || '');
}

export function dedupeById(items) {
  const out = [];
  const posByKey = new Map();
  for (const raw of items || []) {
    if (!raw) continue;
    const key = itemKey(raw);
    if (!key) continue;
    const pos = posByKey.get(key);
    if (pos == null) {
      posByKey.set(key, out.length);
      out.push(raw);
      continue;
    }
    const existing = out[pos];
    const merged = { ...existing };
    let changed = false;
    if (!merged.poster && raw.poster) { merged.poster = raw.poster; changed = true; }
    if (!merged.backdrop && raw.backdrop) { merged.backdrop = raw.backdrop; changed = true; }
    if ((merged.rating == null || merged.rating === '') && raw.rating) { merged.rating = raw.rating; changed = true; }
    if (!merged.synopsis || merged.synopsis === 'Watch now in full HD on Mizanflix Cinema.') {
      if (raw.synopsis && raw.synopsis !== merged.synopsis) { merged.synopsis = raw.synopsis; changed = true; }
    }
    if (changed) out[pos] = merged;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Org-added custom companies (RTDB app_config/studios_custom). A custom
// entry with the same slug as a built-in replaces it; new slugs append to
// the 'custom' group. Invalid rows are dropped, never thrown.
// ---------------------------------------------------------------------------
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,39}$/;

export function normalizeCustomStudio(slugRaw, raw) {
  const slug = String(slugRaw || '').trim().toLowerCase();
  if (!SLUG_RE.test(slug) || !raw || typeof raw !== 'object') return null;
  const name = String(raw.name || '').trim().slice(0, 60);
  if (!name) return null;
  const kind = raw.kind === 'network' ? 'network' : raw.kind === 'company' ? 'company' : null;
  if (!kind) return null;
  const tmdbId = Number(raw.tmdbId);
  if (!Number.isInteger(tmdbId) || tmdbId <= 0) return null;
  const companyId = Number(raw.companyId);
  const hasMovieCompany = kind === 'network' && Number.isInteger(companyId) && companyId > 0;
  let media = raw.media === 'tv' || raw.media === 'movie' ? raw.media : 'both';
  // A network with no linked movie company is a TV-only catalog. This keeps
  // the admin from creating a Movies shelf that can never return results.
  if (kind === 'network' && !hasMovieCompany && media === 'movie') return null;
  if (kind === 'network' && !hasMovieCompany) media = 'tv';
  const entry = {
    slug,
    name,
    kind,
    tmdbId,
    media,
    group: 'custom',
    emoji: String(raw.emoji || '🎬').trim().slice(0, 4) || '🎬',
    color: /^#[0-9a-fA-F]{6}$/.test(String(raw.color || '')) ? raw.color : '#f5c518',
    tagline: String(raw.tagline || '').trim().slice(0, 140),
    minVotes: Number.isFinite(Number(raw.minVotes)) ? Math.max(0, Number(raw.minVotes)) : 0,
    // Custom/regional catalogs default to including TMDB adult-flagged rows;
    // admins can explicitly opt out in the form. No hidden language/region
    // filter is applied to company or network discovery.
    includeAdult: raw.includeAdult !== false,
    custom: true
  };
  if (hasMovieCompany) entry.companyId = companyId;
  if (Array.isArray(raw.aliases)) {
    const aliases = raw.aliases.map(a => String(a || '').trim().toLowerCase()).filter(Boolean).slice(0, 12);
    if (aliases.length) entry.aliases = aliases;
  }
  return entry;
}

export function mergeCustomStudios(base, customObj) {
  const merged = (Array.isArray(base) ? base : []).slice();
  const bySlug = new Map(merged.map((e, i) => [e.slug, i]));
  if (!customObj || typeof customObj !== 'object') return merged;
  for (const [slug, raw] of Object.entries(customObj)) {
    const entry = normalizeCustomStudio(slug, raw);
    if (!entry) continue;
    if (bySlug.has(entry.slug)) {
      merged[bySlug.get(entry.slug)] = entry; // org override replaces built-in
    } else {
      bySlug.set(entry.slug, merged.length);
      merged.push(entry);
    }
  }
  return merged;
}

export function getStudioBySlug(list, slug) {
  const s = String(slug || '').trim().toLowerCase();
  return (Array.isArray(list) ? list : []).find(e => e.slug === s) || null;
}

// ---------------------------------------------------------------------------
// Home-feed plan (pure). The home feed shows ONE poster shelf per studio /
// network / industry — every catalog entry, never the same studio twice.
// Custom (org-added) entries whose slug collides with a built-in are
// duplicates by slug and drop out here (mergeCustomStudios already replaces
// by slug, this is the belt-and-braces guard for the feed renderer).
// ---------------------------------------------------------------------------
export function dedupeStudioEntries(entries) {
  const seen = new Set();
  const out = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!entry || !entry.slug) continue;
    const slug = String(entry.slug).trim().toLowerCase();
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    out.push(entry);
  }
  return out;
}

/** Every studio that can actually be discovered, exactly once, catalog
 *  order preserved. An entry qualifies when at least one media type it
 *  supports yields discover params (so a TV-only network still feeds). */
export function homeFeedEntries(entries) {
  return dedupeStudioEntries(entries).filter((entry) => {
    if (supportsMedia(entry, 'movie') && buildDiscoverParams(entry, 'movie', 1)) return true;
    if (supportsMedia(entry, 'tv') && buildDiscoverParams(entry, 'tv', 1)) return true;
    return false;
  });
}

// ---------------------------------------------------------------------------
// MIZANFLIX-style home feed plan (pure).
//
// The Studios home feed used to render one popularity-sorted poster shelf per
// catalog entry, so networks whose TMDB popularity is thin (BBC, Geo TV, ARY,
// Green TV…) collapsed to nothing and the feed never surfaced a single
// Trending or Top Rated title the way the MIZANFLIX home feed does.
//
// The plan now mirrors the MIZANFLIX home feed:
//   1. a Trending row (all networks merged, trending/day),
//   2. a Top Rated row (all networks merged, top_rated),
//   3. one Trending + one Top Rated shelf PER network (movies AND series),
//   4. then the per-studio/industry shelves as before.
// Rows are declared as data so the browser UI and the tests share one truth.
// ---------------------------------------------------------------------------
export const FEED_SORTS = {
  trending: { sortBy: 'popularity.desc' },
  topRated: { sortBy: 'vote_average.desc', minRating: 6 }
};

export function feedMediaPlan(entry) {
  if (!entry) return [];
  const canMovie = supportsMedia(entry, 'movie') && buildDiscoverParams(entry, 'movie', 1);
  const canTv = supportsMedia(entry, 'tv') && buildDiscoverParams(entry, 'tv', 1);
  // Networks lead with SERIES (a network's identity is its shows) but still
  // get a movies shelf when a company mapping exists, so network MOVIES are
  // visible too — the exact gap that was reported.
  if (canTv && canMovie) return ['tv', 'movie'];
  if (canTv) return ['tv'];
  if (canMovie) return ['movie'];
  return [];
}

/**
 * Build the ordered MIZANFLIX-style feed rows.
 * @param {Array} entries full catalog (built-ins + custom)
 * @returns {Array<{key,kind,slug,name,media,sort,label,scope}>}
 */
export function buildHomeFeedPlan(entries) {
  const list = dedupeStudioEntries(entries);
  const networks = list.filter((e) => e.kind === 'network');
  const rows = [];
  if (networks.length) {
    rows.push({ key: 'all:trending', kind: 'agg', scope: 'all', media: 'both', sort: 'trending', label: '🔥 Trending — All Networks' });
    rows.push({ key: 'all:topRated', kind: 'agg', scope: 'all', media: 'both', sort: 'topRated', label: '⭐ Top Rated — All Networks' });
  }
  for (const net of networks) {
    for (const media of feedMediaPlan(net)) {
      for (const sort of ['trending', 'topRated']) {
        const sortLabel = sort === 'trending' ? 'Trending' : 'Top Rated';
        const mediaLabel = media === 'tv' ? 'Series' : 'Movies';
        rows.push({
          key: `${net.slug}:${media}:${sort}`,
          kind: 'studio',
          scope: net.slug,
          slug: net.slug,
          name: net.name,
          media,
          sort,
          label: `${net.name} — ${sortLabel} ${mediaLabel}`
        });
      }
    }
  }
  // Every remaining catalog entry keeps its single featured shelf, so the
  // studios/industries coverage of the old feed is preserved.
  const covered = new Set(networks.map((n) => n.slug));
  for (const entry of list) {
    if (covered.has(String(entry.slug).toLowerCase())) continue;
    const media = feedMediaPlan(entry)[0];
    if (!media) continue;
    rows.push({
      key: `${entry.slug}:featured:${media}`,
      kind: 'studio',
      scope: entry.slug,
      slug: entry.slug,
      name: entry.name,
      media,
      sort: 'featured',
      label: entry.name
    });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Network search — the hub search box used to match studio NAMES only, so
// typing a network ("geo", "ary digital") or a channel alias found nothing.
// Now name + slug + group + kind + aliases + tagline all match, and a query
// can also be answered by the network's titles via TMDB /search.
// ---------------------------------------------------------------------------
export function networkMatchesQuery(entry, query) {
  if (!entry) return false;
  const q = String(query || '').trim().toLowerCase();
  if (!q) return true;
  // Deliberately NOT the tagline: "library"/"primary" would make "ary" match
  // Peacock. Names, slugs, groups and explicit aliases only.
  const hay = [
    entry.name,
    entry.slug,
    entry.group,
    entry.kind,
    ...(Array.isArray(entry.aliases) ? entry.aliases : [])
  ].filter(Boolean).join(' ').toLowerCase();
  return hay.includes(q);
}

export function searchNetworks(entries, query, limit = 24) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const list = dedupeStudioEntries(entries).filter((e) => e.kind === 'network');
  const scored = list.map((e) => {
    const name = String(e.name || '').toLowerCase();
    const slug = String(e.slug || '').toLowerCase();
    const aliases = (Array.isArray(e.aliases) ? e.aliases : []).map((a) => String(a).toLowerCase());
    let score = 0;
    if (name === q || slug === q) score = 100;
    else if (name.startsWith(q) || slug.startsWith(q)) score = 80;
    else if (aliases.some((a) => a === q)) score = 70;
    else if (name.includes(q) || aliases.some((a) => a.includes(q))) score = 50;
    else if (networkMatchesQuery(e, q)) score = 20;
    return { entry: e, score };
  }).filter((r) => r.score > 0);
  scored.sort((a, b) => b.score - a.score || String(a.entry.name).localeCompare(String(b.entry.name)));
  return scored.slice(0, Math.max(1, limit)).map((r) => r.entry);
}
