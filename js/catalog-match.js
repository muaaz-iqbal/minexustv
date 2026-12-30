/* Shared, side-effect-free catalog matching for AI suggestions.
 * The model proposes a title; this module decides whether a real catalog
 * item is the same title. It deliberately never accepts the first fuzzy
 * search result, because that can open a different movie or series. */
(function (root) {
  'use strict';

  function normalizeTitle(value) {
    return String(value == null ? '' : value)
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLocaleLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()
      .replace(/\s+/g, ' ');
  }

  function suggestion(value, fallbackType) {
    if (typeof value === 'string') value = { title: value };
    if (!value || typeof value !== 'object') return null;
    const title = String(value.title || '').trim().slice(0, 180);
    if (!title) return null;
    const type = value.type === 'series' || (!value.type && fallbackType === 'series') ? 'series' : 'movie';
    const rawYear = value.year == null || value.year === '' ? null : Number(value.year);
    const year = Number.isInteger(rawYear) && rawYear >= 1888 && rawYear <= 2100 ? rawYear : null;
    return { title, year, type };
  }

  function itemType(item) {
    const type = String(item && (item.type || item._kind || item.media_type) || '').toLowerCase();
    if (type === 'series' || type === 'tv' || type === 'episode' || type === 'show') return 'series';
    return type === 'movie' ? 'movie' : '';
  }

  function itemYear(item) {
    const raw = item && (item.year || item.releaseDate || item.release_date || item.first_air_date);
    const match = String(raw == null ? '' : raw).match(/(?:^|\D)(\d{4})(?:\D|$)/);
    return match ? match[1] : '';
  }

  function hasIdentity(item) {
    return Boolean(item && (item.id || item.imdbId || item.tmdbId || item.tmdb_id));
  }

  /* Exact normalized title + exact media type. A supplied AI year is a hard
     constraint: a same-named remake from another year is not a match. */
  function chooseMatch(items, wanted) {
    const s = suggestion(wanted);
    if (!s) return null;
    const wantedTitle = normalizeTitle(s.title);
    if (!wantedTitle) return null;
    const candidates = (Array.isArray(items) ? items : []).filter(function (item) {
      return hasIdentity(item) && itemType(item) === s.type && normalizeTitle(item.title || item.name) === wantedTitle;
    });
    const matches = s.year
      ? candidates.filter(function (item) { return itemYear(item) === String(s.year); })
      : candidates;
    return matches.length ? matches[0] : null;
  }

  function itemKey(item) {
    if (!item) return '';
    const id = String(item.id || item.imdbId || item.tmdbId || item.tmdb_id || '').toLowerCase();
    if (id) return id + ':' + itemType(item);
    return normalizeTitle(item.title || item.name) + ':' + itemYear(item) + ':' + itemType(item);
  }

  function unique(items) {
    const seen = Object.create(null);
    return (Array.isArray(items) ? items : []).filter(function (item) {
      const key = itemKey(item);
      if (!key) return false;
      /* TMDB and Cinemeta can use different IDs for the same title/year. */
      const titleKey = normalizeTitle(item.title || item.name) + ':' + itemYear(item) + ':' + itemType(item);
      if (seen[key] || seen[titleKey]) return false;
      seen[key] = true;
      seen[titleKey] = true;
      return true;
    });
  }

  /* Used by the overlay. The second argument disables API.search's AI
     fallback, preventing one overlay query from recursively spending more
     Gemini quota while it is trying to verify a suggestion. */
  function resolveSearch(search, wanted) {
    const s = suggestion(wanted);
    if (!s || typeof search !== 'function') return Promise.resolve(null);
    return Promise.resolve(search(s.title, { ai: false })).then(function (res) {
      return chooseMatch([].concat(res && res.movies ? res.movies : [], res && res.series ? res.series : []), s);
    }).catch(function () { return null; });
  }

  root.MXCatalogMatch = {
    normalizeTitle: normalizeTitle,
    suggestion: suggestion,
    itemType: itemType,
    itemYear: itemYear,
    chooseMatch: chooseMatch,
    itemKey: itemKey,
    unique: unique,
    resolveSearch: resolveSearch
  };
})(typeof window !== 'undefined' ? window : globalThis);
