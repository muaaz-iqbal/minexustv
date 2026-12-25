/* ==================== MINEXUS CINEMA — STUDIOS & INDUSTRIES HUB ====================
   Universal Studio/Company/Industry catalog engine (browser UI).
   Data + pure logic mirror lib/studios.js exactly (catalog, Marvel
   timeline, collation, sorting, dedupe) — tests/studios.test.mjs guards
   the slug order so the two copies cannot drift.

   Loading model: cursor/page-based progressive loading over TMDB
   /discover with background prefetch of the next page, dedupe by
   (mediaType, tmdbId), and sort/filter applied to the loaded pool in
   memory — re-sorting NEVER refetches or drops loaded titles. Cards are
   the app's standard buildCard() output (honest ratings, CLS-safe ad
   interleaving via buildGridWithAds). */

(function () {
  'use strict';

  var DATA = {"catalog":[{"slug":"marvel","name":"Marvel Studios","kind":"company","tmdbId":420,"media":"movie","group":"studios","emoji":"🛡️","color":"#e62429","tagline":"The Marvel Cinematic Universe — every phase, start to end.","minVotes":0,"timeline":true},{"slug":"disney","name":"Walt Disney Pictures","kind":"company","tmdbId":2,"media":"both","group":"studios","emoji":"🏰","color":"#4f9cf9","tagline":"Disney classics, animation and live-action magic.","minVotes":5},{"slug":"pixar","name":"Pixar","kind":"company","tmdbId":3,"media":"both","group":"studios","emoji":"💡","color":"#f5c518","tagline":"Pixar Animation Studios.","minVotes":5},{"slug":"fox","name":"20th Century Studios","kind":"company","tmdbId":127928,"media":"both","group":"studios","emoji":"🦊","color":"#f59e0b","tagline":"Formerly 20th Century Fox.","minVotes":5},{"slug":"warner","name":"Warner Bros. Pictures","kind":"company","tmdbId":174,"media":"both","group":"studios","emoji":"🐰","color":"#3b82f6","tagline":"Warner Bros. — DC, Harry Potter and timeless classics.","minVotes":5},{"slug":"universal","name":"Universal Pictures","kind":"company","tmdbId":33,"media":"both","group":"studios","emoji":"🌐","color":"#22c55e","tagline":"Universal Pictures.","minVotes":5},{"slug":"paramount","name":"Paramount Pictures","kind":"company","tmdbId":4,"media":"both","group":"studios","emoji":"⛰️","color":"#38bdf8","tagline":"Paramount Pictures.","minVotes":5},{"slug":"sony","name":"Sony Pictures (Columbia)","kind":"company","tmdbId":5,"media":"both","group":"studios","emoji":"🕷️","color":"#a78bfa","tagline":"Columbia Pictures / Sony — Spider-Verse and more.","minVotes":5},{"slug":"a24","name":"A24","kind":"company","tmdbId":41090,"media":"both","group":"studios","emoji":"🎞️","color":"#e2e8f0","tagline":"A24 films and series.","minVotes":5},{"slug":"dreamworks","name":"DreamWorks","kind":"company","tmdbId":521,"media":"both","group":"studios","emoji":"🎣","color":"#34d399","tagline":"DreamWorks Pictures & Animation.","minVotes":5},{"slug":"ghibli","name":"Studio Ghibli","kind":"company","tmdbId":10342,"media":"movie","group":"studios","emoji":"🌿","color":"#7dd3fc","tagline":"Hayao Miyazaki and Studio Ghibli classics.","minVotes":5},{"slug":"netflix","name":"Netflix","kind":"network","tmdbId":213,"companyId":71362,"media":"both","group":"networks","emoji":"N","color":"#e50914","tagline":"Netflix originals and global hits.","minVotes":5},{"slug":"hulu","name":"Hulu","kind":"network","tmdbId":453,"companyId":330,"media":"both","group":"networks","emoji":"H","color":"#1ce783","tagline":"Hulu originals and series.","minVotes":5},{"slug":"disneyplus","name":"Disney+","kind":"network","tmdbId":2739,"media":"tv","group":"networks","emoji":"✨","color":"#2f6fed","tagline":"Disney+ series.","minVotes":5},{"slug":"hbo","name":"HBO","kind":"network","tmdbId":49,"media":"tv","group":"networks","emoji":"🐉","color":"#94a3b8","tagline":"HBO series.","minVotes":5},{"slug":"primevideo","name":"Prime Video","kind":"network","tmdbId":1024,"companyId":6538,"media":"both","group":"networks","emoji":"📦","color":"#00a8e1","tagline":"Prime Video originals.","minVotes":5},{"slug":"indian","name":"Indian Cinema","kind":"industry","media":"both","group":"industries","emoji":"🇮🇳","color":"#ff9933","tagline":"Hindi, Tamil, Telugu, Malayalam, Kannada, Punjabi & Bengali cinema.","minVotes":5,"params":{"with_original_language":"hi|te|ta|ml|kn|pa|bn"}},{"slug":"pakistani","name":"Pakistani Cinema","kind":"industry","media":"both","group":"industries","emoji":"🇵🇰","color":"#0a9d58","tagline":"Pakistani films and Urdu dramas.","minVotes":3,"params":{"with_original_language":"ur"}},{"slug":"turkish","name":"Turkish","kind":"industry","media":"both","group":"industries","emoji":"🇹🇷","color":"#e30a17","tagline":"Turkish films and series.","minVotes":5,"params":{"with_original_language":"tr"}},{"slug":"korean","name":"Korean","kind":"industry","media":"both","group":"industries","emoji":"🇰🇷","color":"#5b8def","tagline":"Korean cinema and K-dramas.","minVotes":5,"params":{"with_original_language":"ko"}},{"slug":"anime","name":"Anime","kind":"industry","media":"both","group":"industries","emoji":"🎌","color":"#f472b6","tagline":"Japanese animation — films and series.","minVotes":10,"params":{"with_original_language":"ja","with_genres":"16"}}],"timeline":[{"tmdbId":44,"phase":1},{"tmdbId":1726,"phase":1},{"tmdbId":10138,"phase":1},{"tmdbId":10195,"phase":1},{"tmdbId":24428,"phase":1},{"tmdbId":68721,"phase":2},{"tmdbId":76338,"phase":2},{"tmdbId":10042,"phase":2},{"tmdbId":118340,"phase":2},{"tmdbId":283995,"phase":2},{"tmdbId":99861,"phase":2},{"tmdbId":102899,"phase":2},{"tmdbId":271110,"phase":3},{"tmdbId":497698,"phase":4},{"tmdbId":284052,"phase":3},{"tmdbId":284054,"phase":3},{"tmdbId":315635,"phase":3},{"tmdbId":284053,"phase":3},{"tmdbId":363088,"phase":3},{"tmdbId":299536,"phase":3},{"tmdbId":299534,"phase":3},{"tmdbId":566525,"phase":4},{"tmdbId":524434,"phase":4},{"tmdbId":420818,"phase":3},{"tmdbId":508942,"phase":4},{"tmdbId":505642,"phase":4},{"tmdbId":616037,"phase":4},{"tmdbId":453395,"phase":4},{"tmdbId":640146,"phase":5},{"tmdbId":988300,"phase":5,"special":true},{"tmdbId":447365,"phase":5},{"tmdbId":609681,"phase":5},{"tmdbId":934604,"phase":5,"special":true},{"tmdbId":533535,"phase":5},{"tmdbId":822119,"phase":5},{"tmdbId":986056,"phase":6},{"tmdbId":617126,"phase":6}]};
  var CATALOG = (DATA && DATA.catalog) || [];
  var TIMELINE = (DATA && DATA.timeline) || [];

  var GROUPS = [
    { id: 'studios', label: 'Studios' },
    { id: 'networks', label: 'Networks & Streaming' },
    { id: 'industries', label: 'Industries & Regions' },
    { id: 'custom', label: 'Added by Mizanora Org' }
  ];
  var KIND_LABELS = { company: 'Studio', network: 'Network', industry: 'Industry', custom: 'Custom' };
  /* Home feed plan is derived from the full catalog via
     homeFeedEntries() — every studio/network/industry gets a feed shelf,
     so there is no separate featured shortlist to drift out of sync. */
  var PREFETCH_MAX_PAGE = 14;
  var CHUNK = 24;

  /* ---------------- pure helpers (mirror lib/studios.js) ---------------- */
  function marvelSagaForPhase(phase) {
    var p = Number(phase) || 0;
    if (p >= 1 && p <= 3) return 'Infinity Saga';
    if (p >= 4 && p <= 6) return 'Multiverse Saga';
    return '';
  }
  var TINDEX = new Map(TIMELINE.map(function (e, i) {
    return [e.tmdbId, { position: i + 1, phase: e.phase, saga: marvelSagaForPhase(e.phase), special: !!e.special }];
  }));

  function buildDiscoverParams(entry, media, page) {
    if (!entry) return null;
    var type = media === 'tv' ? 'tv' : 'movie';
    var params = {
      sort_by: 'popularity.desc',
      page: Math.max(1, Number(page) || 1),
      'vote_count.gte': entry.minVotes != null ? entry.minVotes : 5,
      include_adult: 'false'
    };
    if (entry.kind === 'company') {
      params.with_companies = entry.tmdbId;
    } else if (entry.kind === 'network') {
      if (type === 'tv') params.with_networks = entry.tmdbId;
      else if (entry.companyId) params.with_companies = entry.companyId;
      else return null;
    } else if (entry.kind === 'industry') {
      var src = entry.params || {};
      Object.keys(src).forEach(function (k) { params[k] = src[k]; });
    } else if (entry.custom) {
      if (type === 'tv' && entry.kind === 'network') params.with_networks = entry.tmdbId;
      else params.with_companies = entry.tmdbId;
    } else return null;
    return params;
  }
  function supportsMedia(entry, media) {
    if (!entry) return false;
    if (entry.media === 'both') return media === 'movie' || media === 'tv';
    return entry.media === media;
  }
  function normalizeTitleForSort(title, ignoreArticles) {
    var t = String(title == null ? '' : title).trim().toLowerCase();
    t = t.replace(/^["'“”‘’(\[]+/, '').trim();
    if (ignoreArticles !== false) t = t.replace(/^(the|a|an)\s+/, '');
    return t.replace(/\s+/g, ' ').trim();
  }
  function tmdbTieBreak(a, b) {
    return (Number(a && a.tmdbId) || 0) - (Number(b && b.tmdbId) || 0);
  }
  function compareTitles(a, b, ignoreArticles) {
    var na = normalizeTitleForSort(a && a.title, ignoreArticles);
    var nb = normalizeTitleForSort(b && b.title, ignoreArticles);
    var cmp = na.localeCompare(nb, 'en', { sensitivity: 'base', numeric: true });
    return cmp !== 0 ? cmp : tmdbTieBreak(a, b);
  }
  function ratingVal(item) { var n = parseFloat(item && item.rating); return Number.isFinite(n) ? n : -1; }
  function yearVal(item) { var n = parseInt(item && item.year, 10); return Number.isFinite(n) ? n : null; }
  function releaseVal(item) {
    var d = String((item && (item.releaseDate || item.release_date)) || '');
    return /^\d{4}-\d{2}-\d{2}/.test(d) ? d : '';
  }
  function sortCatalog(items, mode, opts) {
    var list = (Array.isArray(items) ? items : []).slice();
    var ignoreArticles = !opts || opts.ignoreArticles !== false;
    switch (mode) {
      case 'az': return list.sort(function (a, b) { return compareTitles(a, b, ignoreArticles); });
      case 'za': return list.sort(function (a, b) { return compareTitles(b, a, ignoreArticles); });
      case 'yearDesc': return list.sort(function (a, b) {
        var ya = yearVal(a), yb = yearVal(b);
        if (ya == null && yb == null) return compareTitles(a, b, ignoreArticles);
        if (ya == null) return 1; if (yb == null) return -1;
        return yb - ya || compareTitles(a, b, ignoreArticles);
      });
      case 'yearAsc': return list.sort(function (a, b) {
        var ya = yearVal(a), yb = yearVal(b);
        if (ya == null && yb == null) return compareTitles(a, b, ignoreArticles);
        if (ya == null) return 1; if (yb == null) return -1;
        return ya - yb || compareTitles(a, b, ignoreArticles);
      });
      case 'rating': return list.sort(function (a, b) {
        return (ratingVal(b) - ratingVal(a)) || ((Number(b._votes) || 0) - (Number(a._votes) || 0)) || compareTitles(a, b, ignoreArticles);
      });
      case 'trending': return list.sort(function (a, b) {
        return ((Number(b._pop) || 0) - (Number(a._pop) || 0)) || compareTitles(a, b, ignoreArticles);
      });
      case 'relAsc': return list.sort(function (a, b) {
        var da = releaseVal(a), db = releaseVal(b);
        if (!da && !db) return compareTitles(a, b, ignoreArticles);
        if (!da) return 1; if (!db) return -1;
        return da < db ? -1 : da > db ? 1 : compareTitles(a, b, ignoreArticles);
      });
      case 'relDesc': return list.sort(function (a, b) {
        var da = releaseVal(a), db = releaseVal(b);
        if (!da && !db) return compareTitles(a, b, ignoreArticles);
        if (!da) return 1; if (!db) return -1;
        return da > db ? -1 : da < db ? 1 : compareTitles(a, b, ignoreArticles);
      });
      case 'chrono': return list.sort(function (a, b) {
        var ta = TINDEX.get(Number(a && a.tmdbId));
        var tb = TINDEX.get(Number(b && b.tmdbId));
        if (ta && tb) return ta.position - tb.position || tmdbTieBreak(a, b);
        if (ta) return -1;
        if (tb) return 1;
        var da = releaseVal(a), db = releaseVal(b);
        if (da && db && da !== db) return da < db ? -1 : 1;
        return compareTitles(a, b, ignoreArticles);
      });
      case 'featured':
      default: return list;
    }
  }
  function itemKey(item) {
    if (!item) return '';
    var tmdbId = Number(item.tmdbId);
    if (Number.isFinite(tmdbId) && tmdbId > 0) {
      var type = item.tmdbType || (item.type === 'series' ? 'tv' : 'movie');
      return type + ':' + tmdbId;
    }
    return String(item.id || item.title || '');
  }
  function dedupeById(items) {
    var out = [], posByKey = new Map();
    (items || []).forEach(function (raw) {
      if (!raw) return;
      var key = itemKey(raw);
      if (!key) return;
      var pos = posByKey.get(key);
      if (pos == null) { posByKey.set(key, out.length); out.push(raw); return; }
      var existing = out[pos], merged = Object.assign({}, existing), changed = false;
      if (!merged.poster && raw.poster) { merged.poster = raw.poster; changed = true; }
      if (!merged.backdrop && raw.backdrop) { merged.backdrop = raw.backdrop; changed = true; }
      if ((merged.rating == null || merged.rating === '') && raw.rating) { merged.rating = raw.rating; changed = true; }
      if ((!merged.synopsis || merged.synopsis === 'Watch now in full HD on MINEXUS TV.') && raw.synopsis && raw.synopsis !== merged.synopsis) { merged.synopsis = raw.synopsis; changed = true; }
      if (changed) out[pos] = merged;
    });
    return out;
  }
  var SLUG_RE = /^[a-z0-9][a-z0-9-]{1,39}$/;
  function normalizeCustomStudio(slugRaw, raw) {
    var slug = String(slugRaw || '').trim().toLowerCase();
    if (!SLUG_RE.test(slug) || !raw || typeof raw !== 'object') return null;
    var name = String(raw.name || '').trim().slice(0, 60);
    if (!name) return null;
    var kind = raw.kind === 'network' ? 'network' : raw.kind === 'company' ? 'company' : null;
    if (!kind) return null;
    var tmdbId = Number(raw.tmdbId);
    if (!Number.isInteger(tmdbId) || tmdbId <= 0) return null;
    var media = (raw.media === 'tv' || raw.media === 'movie') ? raw.media : 'both';
    var entry = {
      slug: slug, name: name, kind: kind, tmdbId: tmdbId, media: media, group: 'custom',
      emoji: String(raw.emoji || '🎬').trim().slice(0, 4) || '🎬',
      color: /^#[0-9a-fA-F]{6}$/.test(String(raw.color || '')) ? raw.color : '#f5c518',
      tagline: String(raw.tagline || '').trim().slice(0, 140),
      minVotes: Number.isFinite(Number(raw.minVotes)) ? Math.max(0, Number(raw.minVotes)) : 5,
      custom: true
    };
    var companyId = Number(raw.companyId);
    if (kind === 'network' && Number.isInteger(companyId) && companyId > 0) entry.companyId = companyId;
    return entry;
  }
  function mergeCustomStudios(base, customObj) {
    var merged = (Array.isArray(base) ? base : []).slice();
    var bySlug = new Map(merged.map(function (e, i) { return [e.slug, i]; }));
    if (!customObj || typeof customObj !== 'object') return merged;
    Object.keys(customObj).forEach(function (slug) {
      var entry = normalizeCustomStudio(slug, customObj[slug]);
      if (!entry) return;
      if (bySlug.has(entry.slug)) merged[bySlug.get(entry.slug)] = entry;
      else { bySlug.set(entry.slug, merged.length); merged.push(entry); }
    });
    return merged;
  }
  function getBySlug(list, slug) {
    var s = String(slug || '').trim().toLowerCase();
    for (var i = 0; i < (list || []).length; i++) if (list[i].slug === s) return list[i];
    return null;
  }
  /* Home-feed plan (mirror lib/studios.js): every discoverable studio /
     network / industry exactly once, catalog order, first slug wins — a
     studio can never render two shelves or two "View all →" headers. */
  function dedupeStudioEntries(entries) {
    var seen = {}, out = [];
    (Array.isArray(entries) ? entries : []).forEach(function (entry) {
      if (!entry || !entry.slug) return;
      var slug = String(entry.slug).trim().toLowerCase();
      if (!slug || seen[slug]) return;
      seen[slug] = 1;
      out.push(entry);
    });
    return out;
  }
  function homeFeedEntries(entries) {
    return dedupeStudioEntries(entries).filter(function (entry) {
      if (supportsMedia(entry, 'movie') && buildDiscoverParams(entry, 'movie', 1)) return true;
      if (supportsMedia(entry, 'tv') && buildDiscoverParams(entry, 'tv', 1)) return true;
      return false;
    });
  }

  /* ---------------- state ---------------- */
  var state = {
    ready: false,
    entries: CATALOG.slice(),
    custom: {},
    entry: null,
    media: 'movie',
    items: [],
    nextPage: 1,
    totalPages: 0,
    totalResults: 0,
    loading: false,
    prefetched: null,
    prefetchTimer: null,
    sort: 'featured',
    timelineMode: null,
    ignoreArticles: true,
    query: '',
    visibleList: [],
    token: 0
  };

  function $(id) { return document.getElementById(id); }
  function escHtml(v) {
    if (typeof esc === 'function') return esc(v);
    return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function tmdbReady() {
    return typeof TMDB_API_KEY !== 'undefined' && !!TMDB_API_KEY && typeof TMDB_BASE === 'string' && typeof _fetch === 'function';
  }

  /* ---------------- real studio logos (TMDB company/network) ----------------
     Official TMDB company/network wordmark logos, fetched live and cached
     in localStorage. Industries have no single TMDB logo — they keep the
     styled flag-emoji fallback. Any failure leaves the emoji in place. */
  var LOGO_CACHE_KEY = 'mx_studio_logos_v1';
  var _logoCache = null;
  var _logoInflight = {};
  function logoCacheLoad() {
    if (_logoCache) return _logoCache;
    try { _logoCache = JSON.parse(localStorage.getItem(LOGO_CACHE_KEY) || '{}') || {}; }
    catch (e) { _logoCache = {}; }
    return _logoCache;
  }
  function logoCacheSave() {
    try { localStorage.setItem(LOGO_CACHE_KEY, JSON.stringify(_logoCache || {})); } catch (e) {}
  }
  function applyLogoToImgs(slug, url) {
    document.querySelectorAll('img[data-mxlogo="' + slug + '"]').forEach(function (img) {
      if (!url) return;
      img.src = url;
      img.classList.add('mx-logo-ok');
      var chip = img.closest('.mx-studio-chip'); if (chip) chip.classList.add('mx-has-logo');
      var head = img.closest('.mx-studio-cat-head'); if (head) head.classList.add('mx-logo-ok');
      var fc = img.closest('.mx-feed-row-title'); if (fc) fc.classList.add('mx-has-logo');
    });
  }
  async function fetchStudioLogo(entry) {
    var cache = logoCacheLoad();
    if (Object.prototype.hasOwnProperty.call(cache, entry.slug)) return cache[entry.slug] || '';
    if (_logoInflight[entry.slug]) return _logoInflight[entry.slug];
    if (!tmdbReady()) return null; // retry later once the key hydrates
    if (entry.kind === 'industry' || !entry.tmdbId) { cache[entry.slug] = ''; logoCacheSave(); return ''; }
    var endpoint = entry.kind === 'network' ? 'network' : 'company';
    _logoInflight[entry.slug] = (async function () {
      try {
        var url = TMDB_BASE + '/' + endpoint + '/' + entry.tmdbId + '?api_key=' + encodeURIComponent(TMDB_API_KEY);
        var d = await _fetch(url, 1, 2592000000);
        var logo = d && d.logo_path ? 'https://image.tmdb.org/t/p/w185' + d.logo_path : '';
        cache[entry.slug] = logo;
        logoCacheSave();
        return logo;
      } catch (e) { return null; }
      finally { delete _logoInflight[entry.slug]; }
    })();
    return _logoInflight[entry.slug];
  }
  async function hydrateLogos(root) {
    try {
      // TMDB key hydrates async from Firebase on a fresh origin — if it is
      // not here yet, arm the retry watcher instead of silently giving up.
      if (!tmdbReady()) scheduleLogoHydration();
      var scope = root && root.querySelectorAll ? root : document;
      var slugs = [];
      scope.querySelectorAll('img[data-mxlogo]').forEach(function (img) {
        var slug = img.getAttribute('data-mxlogo');
        if (slug && slugs.indexOf(slug) === -1 && !img.classList.contains('mx-logo-ok')) slugs.push(slug);
      });
      if (!slugs.length) return;
      var cache = logoCacheLoad();
      slugs.forEach(function (slug) {
        if (Object.prototype.hasOwnProperty.call(cache, slug) && cache[slug]) applyLogoToImgs(slug, cache[slug]);
      });
      var pending = slugs.filter(function (s) { return !cache[s]; });
      for (var i = 0; i < pending.length; i += 4) {
        await Promise.all(pending.slice(i, i + 4).map(async function (slug) {
          var entry = getBySlug(state.entries, slug);
          if (!entry) return;
          var url = await fetchStudioLogo(entry);
          if (url) applyLogoToImgs(slug, url);
        }));
      }
    } catch (e) { /* logos are progressive enhancement; emoji fallback stays */ }
  }

  /* Logo retry watcher: on a first visit to a fresh origin (e.g. Vercel,
     whose localStorage has no mx_boot_cfg yet) TMDB_API_KEY starts empty
     and only arrives when the Firebase app_config listener fires — which
     is AFTER boot()'s first hydrateLogos pass. Without this watcher those
     first passes return null and logos never retry (emoji forever).
     The watcher waits (bounded) for the key, hydrates all logos + any
     not-yet-loaded home feed rows, then re-passes twice to absorb
     transient TMDB/network failures. */
  var _logoWatchTimer = null, _logoWatching = false;
  function scheduleLogoHydration() {
    if (_logoWatching) return;
    _logoWatching = true;
    var waits = 0, passes = 0;
    var tick = function () {
      _logoWatchTimer = null;
      if (!tmdbReady()) {
        if (++waits <= 45) { _logoWatchTimer = setTimeout(tick, 700); return; }
        _logoWatching = false; return;
      }
      hydrateLogos(document);
      loadHomeFeedRows(); // idempotent: enqueues only not-yet-loaded rows
      if (++passes <= 2) { _logoWatchTimer = setTimeout(tick, 5000); return; }
      _logoWatching = false;
    };
    _logoWatchTimer = setTimeout(tick, 600);
  }

  /* ---------------- Home feed studio rows ----------------
     EVERY catalog studio/network/industry gets exactly one shelf, loaded
     lazily as it approaches the viewport (max 3 fetches in flight).
     Sponsored/ad cards are NEVER interleaved into these poster rails —
     ads live only in the dedicated Advertisement slot after the rows
     (see #mxHomeStudiosSection in index.html), so a "Sponsored" label can
     never attach itself to a studio logo/header. */
  function sanitizeFeedItem(it) {
    if (!it) return it;
    if (typeof mxNormalizeTitle === 'function' && it.title) it.title = mxNormalizeTitle(it.title);
    if (typeof mxCleanRatingVal === 'function') it.rating = mxCleanRatingVal(it.rating);
    // Release-status hygiene: a future releaseDate can never stay labelled
    // "Released" (stale provider statusLabel), whatever its source said.
    try {
      var rd = String(it.releaseDate || '').slice(0, 10);
      var today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date());
      if (/^\d{4}-\d{2}-\d{2}$/.test(rd) && rd > today) {
        it.notYetReleased = true;
        if (it.statusLabel && /released/i.test(it.statusLabel)) it.statusLabel = 'Coming Soon';
      }
    } catch (e) { /* date hygiene is best-effort; buildCard re-checks too */ }
    return it;
  }
  async function fetchDiscoverItems(entry, media, page, limit, opts) {
    var params = buildDiscoverParams(entry, media, page);
    if (!params) return [];
    if (opts && opts.minVotes != null) params['vote_count.gte'] = opts.minVotes;
    var type = media === 'tv' ? 'tv' : 'movie';
    var qs = new URLSearchParams(Object.keys(params).map(function (k) { return [k, String(params[k])]; })).toString();
    var url = TMDB_BASE + '/discover/' + type + '?api_key=' + encodeURIComponent(TMDB_API_KEY) + '&' + qs;
    var d = await _fetch(url, 1, 600000);
    var mapped = ((d && d.results) || []).slice(0, limit || 12).map(function (m) {
      var it = (typeof mapTmdb === 'function') ? mapTmdb(m, media === 'tv' ? 'series' : 'movie') : null;
      if (!it) return null;
      it._pop = m.popularity || 0; it._votes = m.vote_count || 0;
      return sanitizeFeedItem(it);
    }).filter(function (i) { return i && i.id; });
    return dedupeById(mapped);
  }
  /* Fallback chain so a shelf is never an empty dead end (the reported
     empty-Netflix-shelf bug): preferred media ->
     the other media type (networks: movies use the company mapping, TV
     uses with_networks) -> same media with the vote floor dropped to 0. */
  async function fetchHomeFeedItems(entry) {
    var preferred = supportsMedia(entry, 'movie') ? 'movie' : 'tv';
    var other = preferred === 'movie' ? 'tv' : 'movie';
    var attempts = [[preferred, null]];
    if (supportsMedia(entry, other)) attempts.push([other, null]);
    attempts.push([preferred, 0]);
    if (supportsMedia(entry, other)) attempts.push([other, 0]);
    var lastError = null, sawEmptySuccess = false;
    for (var i = 0; i < attempts.length; i++) {
      try {
        var items = await fetchDiscoverItems(entry, attempts[i][0], 1, 12,
          attempts[i][1] == null ? undefined : { minVotes: attempts[i][1] });
        if (items.length) return items;
        sawEmptySuccess = true; // this fallback answered, just with no titles
      } catch (e) { lastError = e; /* try the next fallback before giving up */ }
    }
    if (lastError && !sawEmptySuccess) throw lastError;
    return [];
  }
  var _feedQueue = [], _feedActive = 0, _feedIO = null;
  function feedRowHtml(entry) {
    var skel = '<div class="mx-feed-skel"></div><div class="mx-feed-skel"></div><div class="mx-feed-skel"></div><div class="mx-feed-skel"></div><div class="mx-feed-skel"></div><div class="mx-feed-skel"></div>';
    var slug = escHtml(entry.slug);
    return '<div class="mx-feed-row" data-mxfeed="' + slug + '" data-mxfeed-state="pending">' +
      '<div class="mx-feed-row-head">' +
      '<button type="button" class="mx-feed-row-title" data-mxstudio="' + slug + '" aria-label="Open ' + escHtml(entry.name) + ' catalog">' +
      '<img class="mx-feed-logo" data-mxlogo="' + slug + '" alt="' + escHtml(entry.name) + ' logo" loading="lazy" referrerpolicy="no-referrer">' +
      '<span class="mx-feed-emoji">' + escHtml(entry.emoji || '🎬') + '</span><span>' + escHtml(entry.name) + '</span></button>' +
      '<button type="button" class="see-all" data-mxstudio="' + slug + '">View all →</button>' +
      '</div><div class="mx-feed-rail-wrap">' +
      '<div class="h-scroll mx-feed-posters" data-mxfeed-rail="' + slug + '">' + skel + '</div>' +
      '<button type="button" class="mx-feed-nav mx-feed-prev" data-mxfeed-nav="-1" aria-label="Scroll ' + escHtml(entry.name) + ' titles left"><i class="fas fa-chevron-left"></i></button>' +
      '<button type="button" class="mx-feed-nav mx-feed-next" data-mxfeed-nav="1" aria-label="Scroll ' + escHtml(entry.name) + ' titles right"><i class="fas fa-chevron-right"></i></button>' +
      '</div></div>';
  }
  function syncFeedNav(rowEl) {
    if (!rowEl) return;
    var rail = rowEl.querySelector('.mx-feed-posters');
    if (!rail) return;
    var prev = rowEl.querySelector('[data-mxfeed-nav="-1"]');
    var next = rowEl.querySelector('[data-mxfeed-nav="1"]');
    var max = rail.scrollWidth - rail.clientWidth;
    var can = max > 12;
    rowEl.classList.toggle('mx-feed-can-scroll', can);
    if (prev) prev.disabled = !can || rail.scrollLeft <= 4;
    if (next) next.disabled = !can || rail.scrollLeft >= max - 4;
  }
  async function loadHomeFeedRow(rowEl) {
    var slug = rowEl.getAttribute('data-mxfeed');
    var entry = getBySlug(state.entries, slug);
    var target = rowEl.querySelector('.mx-feed-posters');
    if (!entry || !target) { rowEl.setAttribute('data-mxfeed-state', 'empty'); return; }
    rowEl.setAttribute('data-mxfeed-state', 'loading');
    try {
      var items = await fetchHomeFeedItems(entry);
      if (!rowEl.isConnected) return; // section rebuilt mid-flight
      if (items.length) {
        // Plain title cards only — no ad interleaving inside studio rails.
        target.innerHTML = (typeof buildCard === 'function')
          ? items.map(function (x) { return buildCard(x, 'standard'); }).join('')
          : '';
        rowEl.setAttribute('data-mxfeed-state', 'loaded');
        syncFeedNav(rowEl);
      } else {
        // Every fallback answered empty: collapse the shelf entirely
        // instead of rendering a dead "fetched nothing" header + note.
        rowEl.setAttribute('data-mxfeed-state', 'empty');
        rowEl.style.display = 'none';
      }
    } catch (e) {
      if (!rowEl.isConnected) return;
      rowEl.setAttribute('data-mxfeed-state', 'error');
      target.innerHTML = '<button type="button" class="mx-feed-retry" data-mxfeed-retry="' + escHtml(entry.slug) + '">' +
        '<i class="fas fa-rotate-right"></i> Couldn’t load ' + escHtml(entry.name) + ' — Retry</button>';
    }
    hydrateLogos(rowEl);
  }
  function pumpFeedQueue() {
    while (_feedActive < 3 && _feedQueue.length) {
      var rowEl = _feedQueue.shift();
      if (!rowEl.isConnected) continue;
      var st = rowEl.getAttribute('data-mxfeed-state');
      if (st === 'loaded' || st === 'loading' || st === 'empty') continue;
      _feedActive++;
      loadHomeFeedRow(rowEl).then(function () {
        _feedActive--; pumpFeedQueue();
      }, function () { _feedActive--; pumpFeedQueue(); });
    }
  }
  function enqueueFeedRow(rowEl) {
    if (!rowEl || !tmdbReady()) return;
    var st = rowEl.getAttribute('data-mxfeed-state');
    if (st === 'loaded' || st === 'loading' || st === 'queued' || st === 'empty') return;
    rowEl.setAttribute('data-mxfeed-state', 'queued');
    _feedQueue.push(rowEl);
    pumpFeedQueue();
  }
  function observeFeedRow(rowEl) {
    if (!rowEl) return;
    if (typeof IntersectionObserver !== 'function') { enqueueFeedRow(rowEl); return; }
    if (!_feedIO) {
      _feedIO = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (en.isIntersecting) { _feedIO.unobserve(en.target); enqueueFeedRow(en.target); }
        });
      }, { rootMargin: '320px 0px' });
    }
    _feedIO.observe(rowEl);
  }
  function loadHomeFeedRows() {
    if (!tmdbReady()) { scheduleLogoHydration(); return; }
    document.querySelectorAll('#mxHomeStudiosRows .mx-feed-row').forEach(function (rowEl) {
      var st = rowEl.getAttribute('data-mxfeed-state');
      if (st === 'error') return; // explicit Retry button owns those
      // Enqueue rows in/near the viewport now; the rest lazy-load via
      // their observers as the user scrolls the feed.
      var near = true;
      try {
        var r = rowEl.getBoundingClientRect();
        near = r.top < window.innerHeight * 2 && r.bottom > -window.innerHeight;
      } catch (e) { /* jsdom / detached: observer path still applies */ }
      if (near) enqueueFeedRow(rowEl);
      else observeFeedRow(rowEl);
    });
  }
  /* Idempotent sync: appends a shelf ONLY for planned studios that have
     none yet (boot, logo-retry watcher and custom-studio subscription can
     all call this — a second "View all →" for the same studio is
     impossible because existing data-mxfeed slugs are checked first). */
  function renderHomeFeed() {
    var wrap = $('mxHomeStudiosRows');
    if (!wrap) return;
    var existing = {};
    wrap.querySelectorAll('.mx-feed-row[data-mxfeed]').forEach(function (r) {
      existing[String(r.getAttribute('data-mxfeed')).toLowerCase()] = 1;
    });
    var missing = homeFeedEntries(state.entries).filter(function (e) {
      return !existing[String(e.slug).toLowerCase()];
    });
    if (!missing.length) return;
    wrap.insertAdjacentHTML('beforeend', missing.map(feedRowHtml).join(''));
    state.homeFeedLoaded = true;
    missing.forEach(function (e) {
      var rowEl = wrap.querySelector('.mx-feed-row[data-mxfeed="' + e.slug + '"]');
      observeFeedRow(rowEl);
    });
    hydrateLogos(wrap);
    // Safety net for rows the observer somehow never fires on (deep
    // links / restored scroll): enqueue whatever is actually in view.
    setTimeout(loadHomeFeedRows, 4000);
  }

  /* ---------------- hub rendering ---------------- */
  function brandCard(entry, big) {
    var label = KIND_LABELS[entry.kind] || (entry.custom ? 'Custom' : 'Studio');
    return '<button type="button" class="mx-brand-card' + (big ? ' mx-brand-big' : '') + '" data-mxstudio="' + escHtml(entry.slug) + '"' +
      ' style="--mx-brand:' + escHtml(entry.color || '#f5c518') + '" aria-label="Open ' + escHtml(entry.name) + ' catalog">' +
      '<span class="mx-brand-logo-slot"><img class="mx-brand-logo" data-mxlogo="' + escHtml(entry.slug) + '" alt="' + escHtml(entry.name) + ' logo" loading="lazy" referrerpolicy="no-referrer"><span class="mx-brand-emoji">' + escHtml(entry.emoji || '🎬') + '</span></span>' +
      '<span class="mx-brand-name">' + escHtml(entry.name) + '</span>' +
      '<span class="mx-brand-kind">' + escHtml(label) + '</span>' +
      '</button>';
  }
  function renderHub() {
    var shelvesEl = $('mxStudioShelves');
    var chipsEl = $('mxStudioChips');
    if (!shelvesEl || !chipsEl) return;
    var html = '';
    GROUPS.forEach(function (g) {
      var items = state.entries.filter(function (e) { return (e.group || 'custom') === g.id; });
      if (!items.length) return;
      html += '<div class="mx-shelf" data-mxgroup="' + g.id + '">' +
        '<div class="mx-shelf-title">' + escHtml(g.label) + '</div>' +
        '<div class="mx-shelf-row">' + items.map(function (e) { return brandCard(e, true); }).join('') + '</div></div>';
    });
    shelvesEl.innerHTML = html || '<p class="mx-studio-empty-note">No studios available yet.</p>';
    chipsEl.innerHTML = state.entries.map(function (e) {
      var active = state.entry && state.entry.slug === e.slug;
      return '<button type="button" class="mx-studio-chip' + (active ? ' active' : '') + '" data-mxstudio="' + escHtml(e.slug) + '">' +
        '<span class="mx-chip-emoji">' + escHtml(e.emoji || '🎬') + '</span><img class="mx-chip-logo" data-mxlogo="' + escHtml(e.slug) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' + escHtml(e.name) + '</button>';
    }).join('');
    applyHubSearch();
    hydrateLogos(document);
  }
  function applyHubSearch() {
    var input = $('mxStudioSearch');
    var q = input ? normalizeTitleForSort(input.value, false) : '';
    document.querySelectorAll('#mxStudioShelves .mx-brand-card, #mxStudioChips .mx-studio-chip').forEach(function (el) {
      var entry = getBySlug(state.entries, el.getAttribute('data-mxstudio'));
      var match = !q || normalizeTitleForSort(entry ? entry.name : '', false).indexOf(q) !== -1;
      el.classList.toggle('mx-hidden', !match);
    });
    document.querySelectorAll('#mxStudioShelves .mx-shelf').forEach(function (shelf) {
      var any = shelf.querySelector('.mx-brand-card:not(.mx-hidden)');
      shelf.style.display = any ? '' : 'none';
    });
    var empty = $('mxStudioHubEmpty');
    if (empty) empty.style.display = q && !document.querySelector('#mxStudioShelves .mx-brand-card:not(.mx-hidden)') ? 'block' : 'none';
  }
  function renderHomeShelf() {
    /* The logo brand strip used to sit directly above the feed rows, so
       every featured studio (Marvel, Pixar, …) rendered TWICE with two
       "View all →" entry points. The feed rows below are now the single
       canonical home shelf — one per studio, with its logo in the row
       header — so this legacy strip stays empty and hidden. The element
       itself remains in the markup for backwards compatibility. */
    var row = $('mxHomeStudiosRow');
    if (!row) return;
    row.innerHTML = '';
    row.hidden = true;
  }

  /* ---------------- catalog header / counts ---------------- */
  function updateHeader() {
    var entry = state.entry;
    var wrap = $('mxStudioCatalog');
    if (!wrap || !entry) return;
    wrap.hidden = false;
    var emojiEl = $('mxStudioEmoji'), nameEl = $('mxStudioName'), tagEl = $('mxStudioTagline'), badgeEl = $('mxStudioKindBadge');
    var catLogo = $('mxStudioCatLogo');
    if (catLogo) {
      catLogo.dataset.mxlogo = entry.slug;
      catLogo.classList.remove('mx-logo-ok');
      var catHead = catLogo.closest('.mx-studio-cat-head');
      if (catHead) catHead.classList.remove('mx-logo-ok');
    }
    if (emojiEl) emojiEl.textContent = entry.emoji || '🎬';
    if (nameEl) nameEl.textContent = entry.name;
    if (tagEl) tagEl.textContent = entry.tagline || '';
    if (badgeEl) badgeEl.textContent = (KIND_LABELS[entry.kind] || 'Studio') + (entry.custom ? ' · Mizanora Org' : '');
    var mediaBar = $('mxStudioMediaBar');
    if (mediaBar) {
      var both = supportsMedia(entry, 'movie') && supportsMedia(entry, 'tv');
      mediaBar.style.display = both ? '' : 'none';
      mediaBar.querySelectorAll('[data-mxmedia]').forEach(function (b) {
        b.classList.toggle('active', b.getAttribute('data-mxmedia') === state.media);
      });
    }
    var tlBar = $('mxStudioTimelineBar');
    if (tlBar) {
      tlBar.style.display = entry.timeline ? '' : 'none';
      tlBar.querySelectorAll('[data-mxtimeline]').forEach(function (b) {
        b.classList.toggle('active', b.getAttribute('data-mxtimeline') === state.timelineMode);
      });
      var sagaEl = $('mxStudioSagaLine');
      if (sagaEl) {
        sagaEl.textContent = entry.timeline
          ? (state.timelineMode === 'chrono' ? 'Infinity Saga → Multiverse Saga · in-universe order' : 'Sorted by theatrical release date')
          : '';
      }
    }
    document.querySelectorAll('#mxStudioSortBar [data-mxsort]').forEach(function (b) {
      var isTimelineSort = state.timelineMode && storeSortMode() === b.getAttribute('data-mxsort');
      b.classList.toggle('active', !state.timelineMode && b.getAttribute('data-mxsort') === state.sort || !!isTimelineSort);
    });
    hydrateLogos(document);
    updateCounts();
  }
  function storeSortMode() { return state.timelineMode || state.sort; }
  function updateCounts() {
    var el = $('mxStudioCount');
    if (!el) return;
    if (!state.entry) { el.textContent = ''; return; }
    var txt = 'Loaded ' + state.items.length + ' title' + (state.items.length === 1 ? '' : 's');
    if (state.totalResults) txt += ' · ~' + state.totalResults.toLocaleString('en-US') + ' total';
    if (state.query) txt += ' · ' + state.visibleList.length + ' shown';
    if (state.nextPage > state.totalPages && state.totalPages) txt += ' · complete catalog loaded';
    el.textContent = txt;
    var btn = $('mxStudioLoadMoreBtn');
    if (btn) {
      var hasMore = state.nextPage <= state.totalPages;
      btn.style.display = hasMore && state.items.length ? '' : 'none';
      btn.disabled = state.loading;
      btn.innerHTML = state.loading
        ? '<i class="fas fa-spinner fa-spin"></i> Loading…'
        : '<i class="fas fa-plus"></i> Load more titles';
    }
  }

  /* ---------------- fetching (progressive + prefetch) ---------------- */
  async function requestPage(page) {
    var entry = state.entry;
    var params = buildDiscoverParams(entry, state.media, page);
    if (!params) return { items: [], totalPages: 0, totalResults: 0 };
    var type = state.media === 'tv' ? 'tv' : 'movie';
    var qs = new URLSearchParams(Object.keys(params).map(function (k) { return [k, String(params[k])]; })).toString();
    var url = TMDB_BASE + '/discover/' + type + '?api_key=' + encodeURIComponent(TMDB_API_KEY) + '&' + qs;
    var d = await _fetch(url, 1, 600000);
    var mapped = ((d && d.results) || []).map(function (m) {
      var it = (typeof mapTmdb === 'function') ? mapTmdb(m, state.media === 'tv' ? 'series' : 'movie') : null;
      if (!it) return null;
      it._pop = m.popularity || 0;
      it._votes = m.vote_count || 0;
      return it;
    }).filter(Boolean);
    return { items: mapped, totalPages: (d && d.total_pages) || 0, totalResults: (d && d.total_results) || 0, page: page };
  }
  function schedulePrefetch(token) {
    clearTimeout(state.prefetchTimer);
    if (!state.entry || state.nextPage > state.totalPages || state.nextPage > PREFETCH_MAX_PAGE) return;
    state.prefetchTimer = setTimeout(async function () {
      if (token !== state.token || state.loading || state.prefetched) return;
      try { state.prefetched = await requestPage(state.nextPage); updateCounts(); } catch (e) { /* silent: Load More will retry */ }
    }, 1000);
  }
  async function loadNextPage() {
    if (state.loading || !state.entry) return;
    var token = state.token;
    state.loading = true;
    updateCounts();
    try {
      var pageData;
      if (state.prefetched && state.prefetched.page === state.nextPage) {
        pageData = state.prefetched;
        state.prefetched = null;
      } else {
        pageData = await requestPage(state.nextPage);
      }
      if (token !== state.token) return; // studio changed mid-flight
      state.items = dedupeById(state.items.concat(pageData.items.filter(function (i) { return i && i.id; })));
      if (pageData.totalPages) state.totalPages = pageData.totalPages;
      if (pageData.totalResults) state.totalResults = pageData.totalResults;
      state.nextPage += 1;
      state.loading = false;
      renderAll();
      schedulePrefetch(token);
    } catch (e) {
      state.loading = false;
      updateCounts();
      if (typeof toast === 'function') toast('❌ Could not load more titles — check your connection', 'error');
      if (!state.items.length) renderAll();
    }
  }

  /* ---------------- rendering (chunked, pool-preserving) ---------------- */
  function visibleItems() {
    var list = sortCatalog(state.items, storeSortMode(), { ignoreArticles: state.ignoreArticles });
    if (state.query) {
      var q = state.query;
      list = list.filter(function (i) { return normalizeTitleForSort(i.title, false).indexOf(q) !== -1; });
    }
    return list;
  }
  function badgeText(item, idx) {
    if (!state.entry || !state.entry.timeline) return '';
    if (!state.timelineMode) return '';
    var meta = TINDEX.get(Number(item.tmdbId));
    var txt = '#' + (idx + 1);
    if (meta) txt += ' · Phase ' + meta.phase + (meta.special ? ' · Special' : '');
    return txt;
  }
  function decorateBadges(grid) {
    var list = state.visibleList;
    var cards = grid.querySelectorAll('.card[data-key]');
    cards.forEach(function (card, i) {
      if (card.querySelector('.mx-pos-badge')) return;
      var item = list[i];
      if (!item) return;
      var txt = badgeText(item, i);
      if (!txt) return;
      var badge = document.createElement('div');
      badge.className = 'mx-pos-badge';
      badge.textContent = txt;
      card.appendChild(badge);
    });
  }
  function renderChunked(list, start) {
    var grid = $('mxStudioGrid');
    if (!grid || start >= list.length) { updateCounts(); return; }
    var slice = list.slice(start, start + CHUNK);
    var html;
    if (typeof buildGridWithAds === 'function') html = buildGridWithAds(slice, 'big', 4);
    else if (typeof buildCard === 'function') html = slice.map(function (i) { return buildCard(i, 'big'); }).join('');
    else html = '';
    grid.insertAdjacentHTML('beforeend', html);
    decorateBadges(grid);
    if (start + slice.length < list.length) {
      var raf = window.requestAnimationFrame || function (fn) { return setTimeout(fn, 16); };
      raf(function () { renderChunked(list, start + CHUNK); });
    } else {
      updateCounts();
    }
  }
  function renderAll() {
    var grid = $('mxStudioGrid');
    var emptyEl = $('mxStudioEmpty');
    if (!grid) return;
    state.visibleList = visibleItems();
    if (!state.visibleList.length) {
      grid.innerHTML = '';
      if (emptyEl) emptyEl.style.display = 'block';
      updateCounts();
      return;
    }
    if (emptyEl) emptyEl.style.display = 'none';
    grid.innerHTML = '';
    renderChunked(state.visibleList, 0);
  }

  /* ---------------- selection ---------------- */
  function resetPoolFor(entry, media) {
    state.token += 1;
    clearTimeout(state.prefetchTimer);
    state.entry = entry;
    state.media = media;
    state.items = [];
    state.nextPage = 1;
    state.totalPages = 0;
    state.totalResults = 0;
    state.loading = false;
    state.prefetched = null;
    state.query = '';
    state.visibleList = [];
    state.timelineMode = entry && entry.timeline ? 'chrono' : null;
    state.sort = 'featured';
    var q = $('mxStudioQuery'); if (q) q.value = '';
    var grid = $('mxStudioGrid');
    if (grid) grid.innerHTML = (typeof gridSkeleton === 'function') ? gridSkeleton(12) : '';
    var emptyEl = $('mxStudioEmpty'); if (emptyEl) emptyEl.style.display = 'none';
  }
  function selectStudio(slug, media) {
    var entry = getBySlug(state.entries, slug);
    if (!entry) return;
    var wantMedia = media === 'tv' && supportsMedia(entry, 'tv') ? 'tv' : supportsMedia(entry, 'movie') ? 'movie' : 'tv';
    resetPoolFor(entry, wantMedia);
    renderHubChipsActive();
    updateHeader();
    if (!tmdbReady()) {
      var grid = $('mxStudioGrid');
      if (grid) grid.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:36px 16px;color:var(--text3)"><p>Studio catalog API is not configured yet.</p></div>';
      updateCounts();
      return;
    }
    loadNextPage();
  }
  function renderHubChipsActive() {
    document.querySelectorAll('#mxStudioChips .mx-studio-chip').forEach(function (chip) {
      chip.classList.toggle('active', !!state.entry && chip.getAttribute('data-mxstudio') === state.entry.slug);
    });
  }

  /* ---------------- custom companies (RTDB) ---------------- */
  function subscribeCustom() {
    if (state.subscribed) return;
    state.subscribed = true;
    try {
      var ref = null;
      if (typeof db !== 'undefined' && db) ref = db.ref('app_config/studios_custom');
      else if (window.firebase && firebase.database) ref = firebase.database().ref('app_config/studios_custom');
      if (!ref || typeof ref.on !== 'function') return;
      ref.on('value', function (snap) {
        state.custom = snap.val() || {};
        state.entries = mergeCustomStudios(CATALOG, state.custom);
        renderHub();
        renderHomeShelf();
        renderHomeFeed(); // appends shelves for new custom studios only
        if (state.entry) {
          var fresh = getBySlug(state.entries, state.entry.slug);
          if (fresh) { state.entry = fresh; updateHeader(); }
        }
      }, function () { /* rules pending: built-ins still work */ });
    } catch (e) { /* built-ins still work */ }
  }

  /* ---------------- events ---------------- */
  function bindEvents() {
    if (state.eventsBound) return;
    state.eventsBound = true;
    document.addEventListener('click', function (e) {
      var feedNav = e.target.closest && e.target.closest('[data-mxfeed-nav]');
      if (feedNav) {
        var navRow = feedNav.closest && feedNav.closest('.mx-feed-row');
        var rail = navRow && navRow.querySelector('.mx-feed-posters');
        if (rail) {
          var dir = Number(feedNav.getAttribute('data-mxfeed-nav')) || 1;
          var step = Math.max(220, Math.round(rail.clientWidth * 0.82));
          var smooth = !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
          rail.scrollBy({ left: dir * step, behavior: smooth ? 'smooth' : 'auto' });
        }
        return;
      }
      var feedRetry = e.target.closest && e.target.closest('[data-mxfeed-retry]');
      if (feedRetry) {
        var retryRow = feedRetry.closest && feedRetry.closest('.mx-feed-row');
        if (retryRow) {
          retryRow.setAttribute('data-mxfeed-state', 'pending');
          var retryTarget = retryRow.querySelector('.mx-feed-posters');
          if (retryTarget) retryTarget.innerHTML = '<div class="mx-feed-skel"></div><div class="mx-feed-skel"></div><div class="mx-feed-skel"></div>';
          enqueueFeedRow(retryRow);
        }
        return;
      }
      var brand = e.target.closest && e.target.closest('[data-mxstudio]');
      if (brand) {
        var slug = brand.getAttribute('data-mxstudio');
        if (typeof switchView === 'function' && typeof S !== 'undefined' && S && S.view !== 'studios') switchView('studios');
        selectStudio(slug);
        var cat = $('mxStudioCatalog');
        if (cat && !brand.closest('#mxStudioCatalog')) window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      var mediaBtn = e.target.closest && e.target.closest('[data-mxmedia]');
      if (mediaBtn && state.entry) {
        var m = mediaBtn.getAttribute('data-mxmedia');
        if (m !== state.media && supportsMedia(state.entry, m)) selectStudio(state.entry.slug, m);
        return;
      }
      var tlBtn = e.target.closest && e.target.closest('[data-mxtimeline]');
      if (tlBtn) {
        state.timelineMode = tlBtn.getAttribute('data-mxtimeline');
        updateHeader();
        renderAll();
        return;
      }
      var sortBtn = e.target.closest && e.target.closest('[data-mxsort]');
      if (sortBtn) {
        state.sort = sortBtn.getAttribute('data-mxsort');
        state.timelineMode = null;
        updateHeader();
        renderAll();
        return;
      }
      if (e.target.closest && e.target.closest('#mxStudioLoadMoreBtn')) { loadNextPage(); return; }
      if (e.target.closest && e.target.closest('#mxStudioResetBtn')) {
        state.query = '';
        var q = $('mxStudioQuery'); if (q) q.value = '';
        state.sort = 'featured';
        state.timelineMode = state.entry && state.entry.timeline ? 'chrono' : null;
        state.ignoreArticles = true;
        var cb = $('mxStudioIgnoreArticles'); if (cb) cb.checked = true;
        updateHeader();
        if (!state.items.length && state.entry) { resetPoolFor(state.entry, state.media); updateHeader(); loadNextPage(); }
        else renderAll();
      }
    });
    // Keep each feed row's [<] [>] disabled state honest while scrolling
    // (capture phase: rail scroll events do not bubble).
    document.addEventListener('scroll', function (e) {
      var t = e.target;
      if (t && t.classList && t.classList.contains('mx-feed-posters')) {
        syncFeedNav(t.closest && t.closest('.mx-feed-row'));
      }
    }, true);
    var hubSearch = $('mxStudioSearch');
    if (hubSearch) hubSearch.addEventListener('input', applyHubSearch);
    var ignoreCb = $('mxStudioIgnoreArticles');
    if (ignoreCb) ignoreCb.addEventListener('change', function () { state.ignoreArticles = !!ignoreCb.checked; renderAll(); });
    var queryInput = $('mxStudioQuery');
    if (queryInput) {
      var debounce = null;
      queryInput.addEventListener('input', function () {
        clearTimeout(debounce);
        debounce = setTimeout(function () {
          state.query = normalizeTitleForSort(queryInput.value, false);
          renderAll();
        }, 180);
      });
    }
  }

  function init() {
    if (state.ready) {
      // Re-opening the view keeps the loaded pool; just refresh counts.
      updateHeader();
      return;
    }
    state.ready = true;
    renderHub();
    renderHomeShelf();
    bindEvents();
    subscribeCustom();
    try {
      var params = new URLSearchParams(window.location.search);
      var studio = params.get('studio');
      if (studio && getBySlug(state.entries, studio)) selectStudio(studio, params.get('media') || undefined);
    } catch (e) { /* deep-link is best-effort */ }
  }

  /* Boot early so the Home studios shelf + brand-card clicks work before
     the Studios tab is ever opened. init() later adds hub rendering,
     custom-company subscription and deep-link preselect. */
  function boot() {
    renderHomeShelf();
    renderHomeFeed();
    scheduleLogoHydration();
    bindEvents();
    subscribeCustom();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  window.MXStudios = {
    init: init,
    selectStudio: selectStudio,
    _state: state,
    _helpers: {
      buildDiscoverParams: buildDiscoverParams,
      sortCatalog: sortCatalog,
      dedupeById: dedupeById,
      mergeCustomStudios: mergeCustomStudios,
      compareTitles: compareTitles,
      normalizeTitleForSort: normalizeTitleForSort,
      dedupeStudioEntries: dedupeStudioEntries,
      homeFeedEntries: homeFeedEntries
    }
  };
})();
