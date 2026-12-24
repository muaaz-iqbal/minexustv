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
  var HOME_FEATURED = ['marvel', 'disney', 'pixar', 'netflix', 'warner', 'universal', 'a24', 'ghibli', 'indian', 'pakistani', 'anime', 'paramount'];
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
      if (!state.homeFeedLoaded) loadHomeFeedRows();
      if (++passes <= 2) { _logoWatchTimer = setTimeout(tick, 5000); return; }
      _logoWatching = false;
    };
    _logoWatchTimer = setTimeout(tick, 600);
  }

  /* ---------------- Home feed studio rows ---------------- */
  var HOME_FEED = ['marvel', 'pixar', 'netflix', 'indian'];
  async function fetchDiscoverItems(entry, media, page, limit) {
    var params = buildDiscoverParams(entry, media, page);
    if (!params) return [];
    var type = media === 'tv' ? 'tv' : 'movie';
    var qs = new URLSearchParams(Object.keys(params).map(function (k) { return [k, String(params[k])]; })).toString();
    var url = TMDB_BASE + '/discover/' + type + '?api_key=' + encodeURIComponent(TMDB_API_KEY) + '&' + qs;
    var d = await _fetch(url, 1, 600000);
    return ((d && d.results) || []).slice(0, limit || 12).map(function (m) {
      var it = (typeof mapTmdb === 'function') ? mapTmdb(m, media === 'tv' ? 'series' : 'movie') : null;
      if (!it) return null;
      it._pop = m.popularity || 0; it._votes = m.vote_count || 0;
      return it;
    }).filter(function (i) { return i && i.id; });
  }
  async function loadHomeFeedRows() {
    if (state.homeFeedLoaded || !tmdbReady()) return;
    state.homeFeedLoaded = true;
    var rows = document.querySelectorAll('#mxHomeStudiosRows .mx-feed-row');
    for (var i = 0; i < rows.length; i++) {
      var rowEl = rows[i];
      var entry = getBySlug(state.entries, rowEl.getAttribute('data-mxfeed'));
      var target = rowEl.querySelector('.mx-feed-posters');
      if (!entry || !target) continue;
      try {
        var items = await fetchDiscoverItems(entry, supportsMedia(entry, 'movie') ? 'movie' : 'tv', 1, 12);
        target.innerHTML = items.length
          ? (typeof buildRowWithAds === 'function' ? buildRowWithAds(items, 'standard', 6) : items.map(function (x) { return buildCard(x, 'standard'); }).join(''))
          : '<p class="mx-studio-empty-note">No titles available right now.</p>';
      } catch (e) {
        target.innerHTML = '<p class="mx-studio-empty-note">Couldn’t load this row — check connection.</p>';
      }
      hydrateLogos(target);
    }
  }
  function renderHomeFeed() {
    var wrap = $('mxHomeStudiosRows');
    if (!wrap || wrap.childElementCount) return;
    var skel = '<div class="mx-feed-skel"></div><div class="mx-feed-skel"></div><div class="mx-feed-skel"></div><div class="mx-feed-skel"></div><div class="mx-feed-skel"></div><div class="mx-feed-skel"></div>';
    wrap.innerHTML = HOME_FEED.map(function (slug) {
      var e = getBySlug(state.entries, slug);
      if (!e) return '';
      return '<div class="mx-feed-row" data-mxfeed="' + escHtml(e.slug) + '">' +
        '<div class="mx-feed-row-head">' +
        '<button type="button" class="mx-feed-row-title" data-mxstudio="' + escHtml(e.slug) + '" aria-label="Open ' + escHtml(e.name) + ' catalog">' +
        '<img class="mx-feed-logo" data-mxlogo="' + escHtml(e.slug) + '" alt="' + escHtml(e.name) + ' logo" loading="lazy" referrerpolicy="no-referrer">' +
        '<span class="mx-feed-emoji">' + escHtml(e.emoji || '🎬') + '</span><span>' + escHtml(e.name) + '</span></button>' +
        '<button type="button" class="see-all" data-mxstudio="' + escHtml(e.slug) + '">View all →</button>' +
        '</div><div class="h-scroll mx-feed-posters">' + skel + '</div></div>';
    }).join('');
    hydrateLogos(wrap);
    if (typeof IntersectionObserver === 'function') {
      var io = new IntersectionObserver(function (entries) {
        if (entries.some(function (en) { return en.isIntersecting; })) { io.disconnect(); loadHomeFeedRows(); }
      }, { rootMargin: '320px 0px' });
      io.observe(wrap);
      setTimeout(function () { if (!state.homeFeedLoaded) loadHomeFeedRows(); }, 4000);
    } else loadHomeFeedRows();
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
    var row = $('mxHomeStudiosRow');
    if (!row) return;
    var picks = HOME_FEATURED.map(function (s) { return getBySlug(state.entries, s); }).filter(Boolean);
    if (state.entries && state.entries.length && !picks.length) picks = state.entries.slice(0, 10);
    row.innerHTML = picks.map(function (e) { return brandCard(e, false); }).join('');
    hydrateLogos(row);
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
    if (typeof buildGridWithAds === 'function') html = buildGridWithAds(slice, 'big', 8);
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
      normalizeTitleForSort: normalizeTitleForSort
    }
  };
})();
