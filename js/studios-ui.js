/* ==================== Mizanflix Cinema — STUDIOS & INDUSTRIES HUB ====================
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

  var DATA = {"catalog":[{"slug":"marvel","name":"Marvel Studios","kind":"company","tmdbId":420,"media":"movie","group":"studios","emoji":"🛡️","color":"#e62429","tagline":"The Marvel Cinematic Universe — every phase, start to end.","minVotes":0,"timeline":true},{"slug":"disney","name":"Walt Disney Pictures","kind":"company","tmdbId":2,"media":"both","group":"studios","emoji":"🏰","color":"#4f9cf9","tagline":"Disney classics, animation and live-action magic.","minVotes":5},{"slug":"pixar","name":"Pixar","kind":"company","tmdbId":3,"media":"both","group":"studios","emoji":"💡","color":"#f5c518","tagline":"Pixar Animation Studios.","minVotes":5},{"slug":"fox","name":"20th Century Studios","kind":"company","tmdbId":127928,"media":"both","group":"studios","emoji":"🦊","color":"#f59e0b","tagline":"Formerly 20th Century Fox.","minVotes":5},{"slug":"warner","name":"Warner Bros. Pictures","kind":"company","tmdbId":174,"media":"both","group":"studios","emoji":"🐰","color":"#3b82f6","tagline":"Warner Bros. — DC, Harry Potter and timeless classics.","minVotes":5},{"slug":"universal","name":"Universal Pictures","kind":"company","tmdbId":33,"media":"both","group":"studios","emoji":"🌐","color":"#22c55e","tagline":"Universal Pictures.","minVotes":5},{"slug":"paramount","name":"Paramount Pictures","kind":"company","tmdbId":4,"media":"both","group":"studios","emoji":"⛰️","color":"#38bdf8","tagline":"Paramount Pictures.","minVotes":5},{"slug":"sony","name":"Sony Pictures (Columbia)","kind":"company","tmdbId":5,"media":"both","group":"studios","emoji":"🕷️","color":"#a78bfa","tagline":"Columbia Pictures / Sony — Spider-Verse and more.","minVotes":5},{"slug":"a24","name":"A24","kind":"company","tmdbId":41077,"media":"both","group":"studios","emoji":"🎞️","color":"#e2e8f0","tagline":"A24 films and series.","minVotes":5},{"slug":"dreamworks","name":"DreamWorks","kind":"company","tmdbId":521,"media":"both","group":"studios","emoji":"🎣","color":"#34d399","tagline":"DreamWorks Pictures & Animation.","minVotes":5},{"slug":"ghibli","name":"Studio Ghibli","kind":"company","tmdbId":10342,"media":"movie","group":"studios","emoji":"🌿","color":"#7dd3fc","tagline":"Hayao Miyazaki and Studio Ghibli classics.","minVotes":5},{"slug":"netflix","name":"Netflix","kind":"network","tmdbId":213,"companyId":71362,"media":"both","group":"networks","emoji":"N","color":"#e50914","tagline":"Netflix originals and global hits.","minVotes":5},{"slug":"hulu","name":"Hulu","kind":"network","tmdbId":453,"companyId":330,"media":"both","group":"networks","emoji":"H","color":"#1ce783","tagline":"Hulu originals and series.","minVotes":5},{"slug":"disneyplus","name":"Disney+","kind":"network","tmdbId":2739,"media":"tv","group":"networks","emoji":"✨","color":"#2f6fed","tagline":"Disney+ series.","minVotes":5},{"slug":"hbo","name":"HBO","kind":"network","tmdbId":49,"media":"tv","group":"networks","emoji":"🐉","color":"#94a3b8","tagline":"HBO series.","minVotes":5},{"slug":"primevideo","name":"Prime Video","kind":"network","tmdbId":1024,"companyId":6538,"media":"both","group":"networks","emoji":"📦","color":"#00a8e1","tagline":"Prime Video originals.","minVotes":5},{"slug":"hbomax","name":"HBO Max","kind":"network","tmdbId":3186,"companyId":3268,"media":"both","group":"networks","emoji":"🟣","color":"#b39bff","tagline":"HBO Max originals and blockbuster movies.","minVotes":5,"aliases":["hbo max","max"]},{"slug":"appletv","name":"Apple TV+","kind":"network","tmdbId":2552,"companyId":194232,"media":"both","group":"networks","emoji":"🍎","color":"#cbd5e1","tagline":"Apple TV+ originals and films.","minVotes":5},{"slug":"paramountplus","name":"Paramount+","kind":"network","tmdbId":4330,"companyId":127845,"media":"both","group":"networks","emoji":"⛰️","color":"#0064ff","tagline":"Paramount+ series and films.","minVotes":5},{"slug":"peacock","name":"Peacock","kind":"network","tmdbId":3353,"companyId":254409,"media":"both","group":"networks","emoji":"🦚","color":"#f5c518","tagline":"Peacock originals and NBC library.","minVotes":5},{"slug":"star","name":"Star TV / Disney+ Hotstar","kind":"network","tmdbId":2555,"media":"tv","group":"networks","emoji":"⭐","color":"#f97316","tagline":"Star Plus dramas and Hotstar originals.","minVotes":3,"aliases":["star plus","hotstar","disney hotstar"]},{"slug":"bbc","name":"BBC","kind":"network","tmdbId":4,"media":"tv","group":"networks","emoji":"🇬🇧","color":"#ef4444","tagline":"BBC dramas, documentaries and comedy.","minVotes":5},{"slug":"itv","name":"ITV","kind":"network","tmdbId":9,"media":"tv","group":"networks","emoji":"📺","color":"#60a5fa","tagline":"ITV dramas, soaps and entertainment.","minVotes":5},{"slug":"zee","name":"Zee TV","kind":"network","tmdbId":526,"media":"tv","group":"networks","emoji":"🟠","color":"#a855f7","tagline":"Zee TV serials and Zee5 originals.","minVotes":3},{"slug":"sonyliv","name":"Sony LIV / SET","kind":"network","tmdbId":3067,"media":"tv","group":"networks","emoji":"▶️","color":"#0ea5e9","tagline":"Sony Entertainment Television and Sony LIV originals.","minVotes":3,"aliases":["set","sony","sony liv"]},{"slug":"geotv","name":"Geo PK","kind":"network","tmdbId":751,"media":"tv","group":"pakistan","emoji":"🌍","color":"#16a34a","tagline":"Geo Entertainment dramas and Ramazan transmissions.","minVotes":0,"includeAdult":true,"aliases":["geo","geo tv","geo pk","geo entertainment","har pal geo"]},{"slug":"ary","name":"ARY Digital","kind":"network","tmdbId":815,"companyId":83223,"media":"both","group":"pakistan","emoji":"🇵🇰","color":"#dc2626","tagline":"ARY Digital series and ARY Films movies.","minVotes":0,"includeAdult":true,"aliases":["ary","ary digital","ary digital network","ary films"]},{"slug":"humtv","name":"Hum TV","kind":"network","tmdbId":1204,"media":"tv","group":"pakistan","emoji":"🇵🇰","color":"#0ea5e9","tagline":"Hum TV Pakistani dramas and entertainment.","minVotes":0,"includeAdult":true,"aliases":["hum","hum tv","hum network"]},{"slug":"greentv","name":"Green PK","kind":"network","tmdbId":7134,"media":"tv","group":"pakistan","emoji":"🟩","color":"#22c55e","tagline":"Green TV Pakistani dramas and morning shows.","minVotes":0,"includeAdult":true,"aliases":["green","green tv","green pk","green entertainment"]},{"slug":"indian","name":"Indian Cinema","kind":"industry","media":"both","group":"industries","emoji":"🇮🇳","color":"#ff9933","tagline":"Hindi, Tamil, Telugu, Malayalam, Kannada, Punjabi & Bengali cinema.","minVotes":5,"params":{"with_original_language":"hi|te|ta|ml|kn|pa|bn"}},{"slug":"pakistani","name":"Pakistani Cinema","kind":"industry","media":"both","group":"industries","emoji":"🇵🇰","color":"#0a9d58","tagline":"Pakistani films, Urdu dramas and Punjabi cinema.","minVotes":0,"includeAdult":true,"params":{"with_original_language":"ur|pa|hi|en"}},{"slug":"turkish","name":"Turkish","kind":"industry","media":"both","group":"industries","emoji":"🇹🇷","color":"#e30a17","tagline":"Turkish films and series.","minVotes":5,"params":{"with_original_language":"tr"}},{"slug":"korean","name":"Korean","kind":"industry","media":"both","group":"industries","emoji":"🇰🇷","color":"#5b8def","tagline":"Korean cinema and K-dramas.","minVotes":5,"params":{"with_original_language":"ko"}},{"slug":"anime","name":"Anime","kind":"industry","media":"both","group":"industries","emoji":"🎌","color":"#f472b6","tagline":"Japanese animation — films and series.","minVotes":10,"params":{"with_original_language":"ja","with_genres":"16"}}],"timeline":[{"tmdbId":44,"phase":1},{"tmdbId":1726,"phase":1},{"tmdbId":10138,"phase":1},{"tmdbId":10195,"phase":1},{"tmdbId":24428,"phase":1},{"tmdbId":68721,"phase":2},{"tmdbId":76338,"phase":2},{"tmdbId":10042,"phase":2},{"tmdbId":118340,"phase":2},{"tmdbId":283995,"phase":2},{"tmdbId":99861,"phase":2},{"tmdbId":102899,"phase":2},{"tmdbId":271110,"phase":3},{"tmdbId":497698,"phase":4},{"tmdbId":284052,"phase":3},{"tmdbId":284054,"phase":3},{"tmdbId":315635,"phase":3},{"tmdbId":284053,"phase":3},{"tmdbId":363088,"phase":3},{"tmdbId":299536,"phase":3},{"tmdbId":299534,"phase":3},{"tmdbId":566525,"phase":4},{"tmdbId":524434,"phase":4},{"tmdbId":420818,"phase":3},{"tmdbId":508942,"phase":4},{"tmdbId":505642,"phase":4},{"tmdbId":616037,"phase":4},{"tmdbId":453395,"phase":4},{"tmdbId":640146,"phase":5},{"tmdbId":988300,"phase":5,"special":true},{"tmdbId":447365,"phase":5},{"tmdbId":609681,"phase":5},{"tmdbId":934604,"phase":5,"special":true},{"tmdbId":533535,"phase":5},{"tmdbId":822119,"phase":5},{"tmdbId":986056,"phase":6},{"tmdbId":617126,"phase":6}]};
  var CATALOG = (DATA && DATA.catalog) || [];
  var TIMELINE = (DATA && DATA.timeline) || [];
  // Calendar selectors consume the same catalog identities; no second set of
  // network/company IDs is maintained in the calendar UI.
  if (typeof window !== 'undefined') window.MX_STUDIO_CATALOG = CATALOG;

  var GROUPS = [
    { id: 'studios', label: 'Studios' },
    { id: 'networks', label: 'Networks & Streaming' },
    { id: 'pakistan', label: 'Pakistani Channels' },
    { id: 'industries', label: 'Industries & Regions' },
    { id: 'custom', label: 'Added by Mizanora Org' }
  ];
  var KIND_LABELS = { company: 'Studio', network: 'Network', industry: 'Industry', custom: 'Custom' };
  /* Home feed plan is derived from the full catalog via
     buildHomeFeedPlan() — MIZANFLIX-style Trending + Top Rated rows for
     every network (movies AND series), then a featured shelf for each
     remaining studio/industry. There is no separate featured shortlist
     to drift out of sync. */
  // TMDB itself limits discovery to 500 pages. There is deliberately no
  // application-level page-14 (or any other) prefetch/catalog ceiling.
  var TMDB_MAX_PAGE = 500;
  var CHUNK = 24;
  var FEED_LIMIT = 14;
  // Minimum cards for a home-feed shelf to stay visible. A 0- or 1-result
  // network shelf (Sony LIV / SET, niche regional channels) is collapsed
  // instead of rendering an empty or single-card rail.
  var FEED_MIN_ITEMS = 2;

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

  var FEED_SORTS = {
    trending: { sortBy: 'popularity.desc' },
    topRated: { sortBy: 'vote_average.desc', minRating: 6 }
  };
  function normalizeTmdbPage(page) {
    var value = Math.floor(Number(page));
    if (!Number.isFinite(value)) return 1;
    return Math.min(TMDB_MAX_PAGE, Math.max(1, value));
  }
  function normalizeTmdbPageMeta(data, requestedPage) {
    var page = normalizeTmdbPage(requestedPage);
    var totalResults = Number(data && data.total_results);
    var rawTotalPages = Number(data && data.total_pages);
    var totalPages = Number.isFinite(rawTotalPages) && rawTotalPages > 0
      ? Math.min(TMDB_MAX_PAGE, Math.floor(rawTotalPages)) : 0;
    return {
      page: page,
      totalResults: Number.isFinite(totalResults) && totalResults >= 0 ? Math.floor(totalResults) : 0,
      totalPages: totalPages,
      hasMore: page < totalPages
    };
  }
  function buildDiscoverParams(entry, media, page, opts) {
    if (!entry) return null;
    var type = media === 'tv' ? 'tv' : 'movie';
    if (!supportsMedia(entry, type)) return null;
    var sortBy = (opts && opts.sortBy) || 'popularity.desc';
    var minVotes = (opts && opts.minVotes != null)
      ? Math.max(0, Number(opts.minVotes) || 0)
      : (entry.minVotes != null ? Math.max(0, Number(entry.minVotes) || 0) : 0);
    var includeAdult = (opts && opts.includeAdult != null)
      ? opts.includeAdult === true : entry.includeAdult === true;
    var params = {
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
      else return null;
    } else if (entry.kind === 'industry') {
      var src = entry.params || {};
      Object.keys(src).forEach(function (k) { params[k] = src[k]; });
      params.page = normalizeTmdbPage(page);
      params.include_adult = includeAdult ? 'true' : 'false';
    } else return null;
    return params;
  }
  function supportsMedia(entry, media) {
    if (!entry || (media !== 'movie' && media !== 'tv')) return false;
    if (entry.kind === 'network' && media === 'movie' && !entry.companyId) return false;
    if (entry.media === 'both') return true;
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
      if ((!merged.synopsis || merged.synopsis === 'Watch now in full HD on Mizanflix Cinema.') && raw.synopsis && raw.synopsis !== merged.synopsis) { merged.synopsis = raw.synopsis; changed = true; }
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
    var companyId = Number(raw.companyId);
    var hasMovieCompany = kind === 'network' && Number.isInteger(companyId) && companyId > 0;
    var media = (raw.media === 'tv' || raw.media === 'movie') ? raw.media : 'both';
    if (kind === 'network' && !hasMovieCompany && media === 'movie') return null;
    if (kind === 'network' && !hasMovieCompany) media = 'tv';
    var entry = {
      slug: slug, name: name, kind: kind, tmdbId: tmdbId, media: media, group: 'custom',
      emoji: String(raw.emoji || '🎬').trim().slice(0, 4) || '🎬',
      color: /^#[0-9a-fA-F]{6}$/.test(String(raw.color || '')) ? raw.color : '#f5c518',
      tagline: String(raw.tagline || '').trim().slice(0, 140),
      minVotes: Number.isFinite(Number(raw.minVotes)) ? Math.max(0, Number(raw.minVotes)) : 0,
      includeAdult: raw.includeAdult !== false,
      custom: true
    };
    if (hasMovieCompany) entry.companyId = companyId;
    if (Array.isArray(raw.aliases)) {
      var aliases = raw.aliases.map(function (a) { return String(a || '').trim().toLowerCase(); })
        .filter(Boolean).slice(0, 12);
      if (aliases.length) entry.aliases = aliases;
    }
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
  /* MIZANFLIX-style feed plan (mirror lib/studios.js): Trending + Top Rated
     rows for EVERY network across movies AND series, aggregated rows for
     all networks, then a featured shelf per remaining studio/industry. */
  function feedMediaPlan(entry) {
    if (!entry) return [];
    var canMovie = supportsMedia(entry, 'movie') && buildDiscoverParams(entry, 'movie', 1);
    var canTv = supportsMedia(entry, 'tv') && buildDiscoverParams(entry, 'tv', 1);
    if (canTv && canMovie) return ['tv', 'movie'];
    if (canTv) return ['tv'];
    if (canMovie) return ['movie'];
    return [];
  }
  function buildHomeFeedPlan(entries) {
    var list = dedupeStudioEntries(entries);
    var networks = list.filter(function (e) { return e && e.kind === 'network'; });
    var rows = [];
    if (networks.length) {
      rows.push({ key: 'all:trending', kind: 'agg', scope: 'all', media: 'both', sort: 'trending', label: '🔥 Trending — All Networks' });
      rows.push({ key: 'all:topRated', kind: 'agg', scope: 'all', media: 'both', sort: 'topRated', label: '⭐ Top Rated — All Networks' });
    }
    networks.forEach(function (net) {
      feedMediaPlan(net).forEach(function (media) {
        ['trending', 'topRated'].forEach(function (sort) {
          var sortLabel = sort === 'trending' ? 'Trending' : 'Top Rated';
          var mediaLabel = media === 'tv' ? 'Series' : 'Movies';
          rows.push({
            key: net.slug + ':' + media + ':' + sort,
            kind: 'studio', scope: net.slug, slug: net.slug, name: net.name,
            media: media, sort: sort,
            label: net.name + ' — ' + sortLabel + ' ' + mediaLabel
          });
        });
      });
    });
    var covered = {};
    networks.forEach(function (n) { covered[String(n.slug).toLowerCase()] = 1; });
    list.forEach(function (entry) {
      if (!entry || !entry.slug) return;
      if (covered[String(entry.slug).toLowerCase()]) return;
      var media = feedMediaPlan(entry)[0];
      if (!media) return;
      rows.push({
        key: entry.slug + ':featured:' + media,
        kind: 'studio', scope: entry.slug, slug: entry.slug, name: entry.name,
        media: media, sort: 'featured', label: entry.name
      });
    });
    return rows;
  }
  function networkMatchesQuery(entry, query) {
    if (!entry) return false;
    var q = String(query || '').trim().toLowerCase();
    if (!q) return true;
    var hay = [entry.name, entry.slug, entry.group, entry.kind]
      .concat(Array.isArray(entry.aliases) ? entry.aliases : [])
      .filter(Boolean).join(' ').toLowerCase();
    return hay.indexOf(q) !== -1;
  }
  function searchNetworks(entries, query, limit) {
    var q = String(query || '').trim().toLowerCase();
    if (!q) return [];
    var list = dedupeStudioEntries(entries).filter(function (e) { return e && e.kind === 'network'; });
    var scored = list.map(function (e) {
      var name = String(e.name || '').toLowerCase();
      var slug = String(e.slug || '').toLowerCase();
      var aliases = (Array.isArray(e.aliases) ? e.aliases : []).map(function (a) { return String(a).toLowerCase(); });
      var score = 0;
      if (name === q || slug === q) score = 100;
      else if (name.indexOf(q) === 0 || slug.indexOf(q) === 0) score = 80;
      else if (aliases.some(function (a) { return a === q; })) score = 70;
      else if (name.indexOf(q) !== -1 || aliases.some(function (a) { return a.indexOf(q) !== -1; })) score = 50;
      else if (networkMatchesQuery(e, q)) score = 20;
      return { entry: e, score: score };
    }).filter(function (r) { return r.score > 0; });
    scored.sort(function (a, b) { return (b.score - a.score) || String(a.entry.name).localeCompare(String(b.entry.name)); });
    return scored.slice(0, Math.max(1, limit || 24)).map(function (r) { return r.entry; });
  }

  /* ---------------- state ---------------- */
  var state = {
    ready: false,
    entries: CATALOG.slice(),
    custom: {},
    entry: null,
    media: 'movie',
    items: [],
    pageCache: {},
    activePage: 0,       // 0 = accumulated Load More pool; n = one TMDB page
    currentPage: 1,
    nextPage: 1,
    totalPages: 0,
    totalResults: 0,
    metaLoaded: false,
    loading: false,
    loadingAll: false,
    prefetched: null,
    prefetchTimer: null,
    prefetchRequest: 0,
    sort: 'featured',
    timelineMode: null,
    ignoreArticles: true,
    query: '',
    visibleList: [],
    token: 0,
    feedRows: [],          // planned MIZANFLIX-style rows (data only)
    homeFeedLoaded: false,
    searchToken: 0,
    titleSearchTimer: null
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
  var LOGO_CACHE_VERSION = 3; // invalidates wordmarks cached under old TMDB IDs
  var _logoCache = null;
  var _logoInflight = {};
  var _logoGeneration = 0;
  window.addEventListener('mx:catalog-cache-invalidated', function () {
    _logoGeneration += 1;
    _logoCache = {};
    _logoInflight = {};
    try { localStorage.removeItem(LOGO_CACHE_KEY); } catch (e) {}
    resetLogoVisualState();
  });
  function logoCacheLoad() {
    if (_logoCache) return _logoCache;
    try {
      var raw = JSON.parse(localStorage.getItem(LOGO_CACHE_KEY) || 'null');
      _logoCache = raw && raw.__mxVersion === LOGO_CACHE_VERSION && raw.entries && typeof raw.entries === 'object'
        ? raw.entries : {};
    } catch (e) { _logoCache = {}; }
    return _logoCache;
  }
  function logoCacheSave() {
    try {
      localStorage.setItem(LOGO_CACHE_KEY, JSON.stringify({
        __mxVersion: LOGO_CACHE_VERSION,
        entries: _logoCache || {}
      }));
    } catch (e) {}
  }
  function invalidateCatalogCaches() {
    // Logo URLs are keyed only by slug, so an ID edit must not reuse an old
    // wordmark. Clear the in-memory/in-flight entries as well as persistent
    // cache; the next render fetches the current TMDB company/network record.
    _logoGeneration += 1;
    _logoCache = {};
    _logoInflight = {};
    try { localStorage.removeItem(LOGO_CACHE_KEY); } catch (e) {}
    resetLogoVisualState();
    if (typeof window !== 'undefined' && typeof window.MXInvalidateCatalogCache === 'function') {
      try { window.MXInvalidateCatalogCache(); } catch (e) {}
      return;
    }
    // Fallback for pages that load this module without the main cache API.
    try {
      if (typeof _cache !== 'undefined' && _cache && _cache.clear) _cache.clear();
      Object.keys(localStorage).filter(function (key) {
        return key.indexOf('mxc:') === 0 && /themoviedb\.org\/3\/(discover|network|company)/.test(key);
      }).forEach(function (key) { localStorage.removeItem(key); });
    } catch (e) {}
  }
  function markLogoLoaded(img) {
    img.classList.remove('mx-logo-failed');
    img.classList.add('mx-logo-ok');
    var chip = img.closest('.mx-studio-chip'); if (chip) chip.classList.add('mx-has-logo');
    var head = img.closest('.mx-studio-cat-head'); if (head) head.classList.add('mx-logo-ok');
    var fc = img.closest('.mx-feed-row-title'); if (fc) fc.classList.add('mx-has-logo');
    var net = img.closest('.mx-net-result'); if (net) net.classList.add('mx-logo-ok');
  }
  function markLogoFailed(img) {
    // A logo_path can exist even when its CDN image is unavailable. Do not
    // leave the emoji hidden behind a broken image in that case.
    img.classList.remove('mx-logo-ok');
    img.classList.add('mx-logo-failed');
    var chip = img.closest('.mx-studio-chip'); if (chip) chip.classList.remove('mx-has-logo');
    var head = img.closest('.mx-studio-cat-head'); if (head) head.classList.remove('mx-logo-ok');
    var fc = img.closest('.mx-feed-row-title'); if (fc) fc.classList.remove('mx-has-logo');
    var net = img.closest('.mx-net-result'); if (net) net.classList.remove('mx-logo-ok');
  }
  function resetLogoVisualState() {
    document.querySelectorAll('img[data-mxlogo]').forEach(function (img) {
      img.classList.remove('mx-logo-ok', 'mx-logo-failed');
      delete img.dataset.mxLogoRequested;
    });
    document.querySelectorAll('.mx-studio-chip.mx-has-logo, .mx-feed-row-title.mx-has-logo, .mx-net-result.mx-logo-ok, .mx-studio-cat-head.mx-logo-ok').forEach(function (el) {
      el.classList.remove('mx-has-logo', 'mx-logo-ok');
    });
  }
  function applyLogoToImgs(slug, url) {
    document.querySelectorAll('img[data-mxlogo="' + slug + '"]').forEach(function (img) {
      if (!url || img.classList.contains('mx-logo-failed')) return;
      img.dataset.mxLogoRequested = url;
      img.src = url;
      markLogoLoaded(img);
    });
  }
  // Image load/error events do not bubble, so use the capture phase. Ignore
  // stale events from a previous URL after an ID edit or cache invalidation.
  function logoEvent(event, failed) {
    var img = event && event.target;
    if (!img || img.tagName !== 'IMG' || !img.hasAttribute('data-mxlogo') || !img.getAttribute('src')) return;
    if (!img.dataset.mxLogoRequested || img.getAttribute('src') !== img.dataset.mxLogoRequested) return;
    if (failed) markLogoFailed(img); else markLogoLoaded(img);
  }
  document.addEventListener('error', function (event) { logoEvent(event, true); }, true);
  document.addEventListener('load', function (event) { logoEvent(event, false); }, true);
  async function fetchStudioLogo(entry) {
    var cache = logoCacheLoad();
    if (Object.prototype.hasOwnProperty.call(cache, entry.slug)) return cache[entry.slug] || '';
    if (_logoInflight[entry.slug]) return _logoInflight[entry.slug];
    if (!tmdbReady()) return null; // retry later once the key hydrates
    if (entry.kind === 'industry' || !entry.tmdbId) { cache[entry.slug] = ''; logoCacheSave(); return ''; }
    var endpoint = entry.kind === 'network' ? 'network' : 'company';
    var generation = _logoGeneration;
    var request;
    request = (async function () {
      try {
        var url = TMDB_BASE + '/' + endpoint + '/' + entry.tmdbId + '?api_key=' + encodeURIComponent(TMDB_API_KEY);
        var d = await _fetch(url, 1, 2592000000);
        var current = getBySlug(state.entries, entry.slug);
        // An ID edit, removal, or TMDB key change invalidates both the cache
        // and any request already in flight. Never write the old wordmark back.
        if (generation !== _logoGeneration || !current || current.tmdbId !== entry.tmdbId || current.kind !== entry.kind) return null;
        var logo = d && d.logo_path ? 'https://image.tmdb.org/t/p/w185' + d.logo_path : '';
        cache[entry.slug] = logo;
        logoCacheSave();
        return logo;
      } catch (e) { return null; }
      finally {
        if (_logoInflight[entry.slug] === request) delete _logoInflight[entry.slug];
      }
    })();
    _logoInflight[entry.slug] = request;
    return request;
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
        if (slug && !img.classList.contains('mx-logo-failed') && slugs.indexOf(slug) === -1 && !img.classList.contains('mx-logo-ok')) slugs.push(slug);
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

  /* ---------------- Home feed (MIZANFLIX-style) ----------------
     The feed mirrors the MIZANFLIX home feed: a Trending row and a Top Rated
     row aggregated across ALL networks, then a Trending + a Top Rated shelf
     PER network for BOTH series and movies (networks used to render only a
     single popularity shelf, and several collapsed to nothing, so their
     titles never appeared at all), then a featured shelf for every
     remaining studio/industry. Rows load lazily as they approach the
     viewport (max 3 fetches in flight). Sponsored/ad cards are NEVER
     interleaved into these poster rails — ads live only in the dedicated
     Advertisement slot after the rows (see #mxHomeStudiosSection in
     index.html), so a "Sponsored" label can never attach itself to a
     studio logo/header. */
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
  function feedMapResults(results, media, limit) {
    return ((results) || []).slice(0, limit || FEED_LIMIT).map(function (m) {
      var it = (typeof mapTmdb === 'function') ? mapTmdb(m, media === 'tv' ? 'series' : 'movie') : null;
      if (!it) return null;
      it._pop = m.popularity || 0; it._votes = m.vote_count || 0;
      // TMDB exposes network identity differently per endpoint: `networks`
      // on tv lists, `network_ids` on some discover payloads. Capture both
      // so the aggregate rows can prefer titles actually airing on a network
      // the catalog carries, without ever emptying the row if the field is
      // absent.
      var nets = m.networks || m.network_ids || null;
      if (Array.isArray(nets) && nets.length) {
        it._networks = nets.map(function (n) {
          return (n && typeof n === 'object') ? Number(n.id) : Number(n);
        }).filter(function (n) { return Number.isFinite(n) && n > 0; });
      }
      return sanitizeFeedItem(it);
    }).filter(function (i) { return i && i.id; });
  }
  async function fetchTmdbDiscoverPage(params, media, limit) {
    if (!params) return { items: [], totalPages: 0, totalResults: 0, page: normalizeTmdbPage(params && params.page) };
    var type = media === 'tv' ? 'tv' : 'movie';
    var qs = new URLSearchParams(Object.keys(params).map(function (k) { return [k, String(params[k])]; })).toString();
    var url = TMDB_BASE + '/discover/' + type + '?api_key=' + encodeURIComponent(TMDB_API_KEY) + '&' + qs;
    var d = await _fetch(url, 1, 600000);
    return Object.assign({
      items: dedupeById(feedMapResults((d && d.results) || [], media, limit || FEED_LIMIT))
    }, normalizeTmdbPageMeta(d, params.page));
  }
  async function fetchDiscoverItems(entry, media, page, limit, opts) {
    if (!supportsMedia(entry, media)) return [];
    var params = buildDiscoverParams(entry, media, page, opts);
    if (!params) return [];
    var data = await fetchTmdbDiscoverPage(params, media, limit);
    return data.items;
  }
  /* MIZANFLIX home feed sources a Trending row from /trending/{type}/day and a
     Top Rated row from /{type}/top_rated. The studio feed now uses exactly
     the same two TMDB endpoints for its aggregate rows. */
  async function fetchGlobalFeed(sort, media, limit) {
    var medias = media === 'both' ? ['movie', 'tv'] : [media === 'tv' ? 'tv' : 'movie'];
    var out = [];
    for (var i = 0; i < medias.length; i++) {
      var t = medias[i];
      var path = sort === 'topRated' ? 'top_rated' : 'trending/' + t + '/day';
      var url = TMDB_BASE + '/' + (sort === 'topRated' ? t + '/' + path : path) +
        '?api_key=' + encodeURIComponent(TMDB_API_KEY);
      try {
        var d = await _fetch(url, 1, 900000);
        out = out.concat(feedMapResults((d && d.results) || [], t, limit || FEED_LIMIT));
      } catch (e) { /* one media failing must not kill the whole row */ }
    }
    var merged = dedupeById(out);
    if (sort === 'topRated') merged = sortCatalog(merged, 'rating');
    return merged.slice(0, limit || FEED_LIMIT);
  }
  /* Aggregate "all networks" rows use real TMDB discovery, never an
     unlabelled global trending fallback. TMDB accepts pipe-separated OR
     values for with_networks/with_companies, so a custom channel is included
     in the same query as the built-in channels. Two pages are enough for a
     14-card shelf; detail/View all catalogs use the full paginator above. */
  async function fetchAllNetworkFeed(sort, limit) {
    // A single include_adult flag cannot represent a catalog containing both
    // safe and regional/adult-enabled networks. Keep separate OR groups so
    // each network retains its own policy and no valid regional title is
    // filtered out merely because another network uses the safer setting.
    var groups = {};
    function groupFor(media, includeAdult) {
      var key = media + ':' + (includeAdult ? 'regional' : 'safe');
      if (!groups[key]) groups[key] = { media: media, includeAdult: includeAdult, ids: [] };
      return groups[key];
    }
    state.entries.forEach(function (e) {
      if (!e || e.kind !== 'network') return;
      var id = Number(e.tmdbId);
      var company = Number(e.companyId);
      var includeAdult = e.includeAdult === true;
      if (Number.isInteger(id) && id > 0 && supportsMedia(e, 'tv')) {
        var tvGroup = groupFor('tv', includeAdult);
        if (tvGroup.ids.indexOf(id) === -1) tvGroup.ids.push(id);
      }
      if (Number.isInteger(company) && company > 0 && supportsMedia(e, 'movie')) {
        var movieGroup = groupFor('movie', includeAdult);
        if (movieGroup.ids.indexOf(company) === -1) movieGroup.ids.push(company);
      }
    });
    var out = [], succeeded = false, lastError = null;
    var sortBy = sort === 'topRated' ? 'vote_average.desc' : 'popularity.desc';
    var groupKeys = Object.keys(groups);
    for (var g = 0; g < groupKeys.length; g++) {
      var group = groups[groupKeys[g]];
      for (var page = 1; page <= 2; page++) {
        var params = {
          sort_by: sortBy,
          page: page,
          'vote_count.gte': 0,
          include_adult: group.includeAdult ? 'true' : 'false'
        };
        if (group.media === 'tv') params.with_networks = group.ids.join('|');
        else params.with_companies = group.ids.join('|');
        try {
          var data = await fetchTmdbDiscoverPage(params, group.media, (limit || FEED_LIMIT) * 2);
          succeeded = true;
          out = out.concat(data.items);
        } catch (e) { lastError = e; }
      }
    }
    if (!succeeded && lastError) throw lastError;
    var merged = dedupeById(out);
    merged = sortCatalog(merged, sort === 'topRated' ? 'rating' : 'trending');
    return merged.slice(0, limit || FEED_LIMIT);
  }
  /* Fallback chain so a shelf is never an empty dead end (the reported
     empty-Netflix-shelf bug): the requested media/sort -> the other media
     type (networks: movies use the company mapping, TV uses with_networks)
     -> the same media with the vote floor dropped to 0 -> a plain
     popularity shelf for the same media. */
  async function fetchHomeFeedItems(entry, media, sort) {
    var want = media || (supportsMedia(entry, 'movie') ? 'movie' : 'tv');
    var other = want === 'movie' ? 'tv' : 'movie';
    var sortOpts = FEED_SORTS[sort] || null;
    var plainOpts = { sortBy: 'popularity.desc' };
    var attempts = [
      [want, sortOpts],
      [want, sortOpts ? { sortBy: sortOpts.sortBy, minVotes: 0, minRating: sortOpts.minRating } : { minVotes: 0 }]
    ];
    if (supportsMedia(entry, other)) {
      attempts.push([other, sortOpts]);
      attempts.push([other, sortOpts ? { sortBy: sortOpts.sortBy, minVotes: 0, minRating: sortOpts.minRating } : { minVotes: 0 }]);
    }
    if (sortOpts) attempts.push([want, plainOpts]);
    var lastError = null, sawEmptySuccess = false;
    for (var i = 0; i < attempts.length; i++) {
      try {
        var items = await fetchDiscoverItems(entry, attempts[i][0], 1, FEED_LIMIT, attempts[i][1]);
        if (items.length) return items;
        sawEmptySuccess = true; // this fallback answered, just with no titles
      } catch (e) { lastError = e; /* try the next fallback before giving up */ }
    }
    if (lastError && !sawEmptySuccess) throw lastError;
    return [];
  }
  var _feedQueue = [], _feedActive = 0, _feedIO = null;
  function feedRowHtml(row) {
    var skel = '<div class="mx-feed-skel"></div><div class="mx-feed-skel"></div><div class="mx-feed-skel"></div><div class="mx-feed-skel"></div><div class="mx-feed-skel"></div><div class="mx-feed-skel"></div>';
    var key = escHtml(row.key);
    var slug = row.slug ? escHtml(row.slug) : '';
    var isAgg = row.kind === 'agg';
    var title = isAgg
      ? '<span class="mx-feed-agg-title">' + escHtml(row.label) + '</span>'
      : '<button type="button" class="mx-feed-row-title" data-mxstudio="' + slug + '" data-mxstudio-media="' + escHtml(row.media) + '" aria-label="Open ' + escHtml(row.name) + ' catalog">' +
        '<img class="mx-feed-logo" data-mxlogo="' + slug + '" alt="' + escHtml(row.name) + ' logo" width="118" height="20" loading="lazy" referrerpolicy="no-referrer">' +
        '<span class="mx-feed-emoji">' + escHtml((row.emoji) || '🎬') + '</span><span>' + escHtml(row.label) + '</span></button>';
    var seeAll = isAgg
      ? '<button type="button" class="see-all" data-mxfeed-all="' + escHtml(row.sort) + '" data-mxfeed-allmedia="' + escHtml(row.media) + '">View all →</button>'
      : '<button type="button" class="see-all" data-mxstudio="' + slug + '" data-mxstudio-media="' + escHtml(row.media) + '" data-mxstudio-all="1">View all →</button>';
    return '<div class="mx-feed-row' + (isAgg ? ' mx-feed-row-agg' : '') + '" data-mxfeedkey="' + key + '"' +
      (slug ? ' data-mxfeed="' + slug + '"' : '') +
      ' data-mxfeed-media="' + escHtml(row.media) + '" data-mxfeed-sort="' + escHtml(row.sort) + '" data-mxfeed-state="pending">' +
      '<div class="mx-feed-row-head">' + title + seeAll +
      '</div><div class="mx-feed-rail-wrap">' +
      '<div class="h-scroll mx-feed-posters" data-mxfeed-rail="' + key + '">' + skel + '</div>' +
      '<button type="button" class="mx-feed-nav mx-feed-prev" data-mxfeed-nav="-1" aria-label="Scroll ' + escHtml(row.label) + ' titles left"><i class="fas fa-chevron-left"></i></button>' +
      '<button type="button" class="mx-feed-nav mx-feed-next" data-mxfeed-nav="1" aria-label="Scroll ' + escHtml(row.label) + ' titles right"><i class="fas fa-chevron-right"></i></button>' +
      '</div></div>';
  }
  function feedRowMeta(rowEl) {
    if (!rowEl) return null;
    var key = rowEl.getAttribute('data-mxfeedkey') || '';
    for (var i = 0; i < state.feedRows.length; i++) {
      if (state.feedRows[i].key === key) return state.feedRows[i];
    }
    // Fallback: rebuild the row descriptor from the element's own attributes
    // (and, failing that, from the key's "<slug>:<media>:<sort>" shape). A
    // row that cannot be resolved must never die silently as 'empty' — that
    // was exactly how whole network shelves disappeared.
    var slug = rowEl.getAttribute('data-mxfeed') || '';
    var media = rowEl.getAttribute('data-mxfeed-media') || '';
    var sort = rowEl.getAttribute('data-mxfeed-sort') || '';
    if (!slug && key && key !== 'all:trending' && key !== 'all:topRated') {
      var parts = key.split(':');
      if (parts.length >= 3) { slug = parts[0]; media = media || parts[1]; sort = sort || parts[2]; }
    }
    if (!media && key) { var p2 = key.split(':'); media = p2.length >= 2 ? p2[1] : ''; }
    if (!sort && key) { var p3 = key.split(':'); sort = p3.length >= 3 ? p3[2] : ''; }
    if (key === 'all:trending' || key === 'all:topRated') {
      return { key: key, kind: 'agg', scope: 'all', media: 'both',
        sort: key === 'all:topRated' ? 'topRated' : 'trending',
        label: key === 'all:topRated' ? '⭐ Top Rated — All Networks' : '🔥 Trending — All Networks' };
    }
    if (!slug) return null;
    var entry = getBySlug(state.entries, slug);
    if (!entry) return null;
    return { key: key || (slug + ':' + media + ':' + sort), kind: 'studio', scope: slug,
      slug: slug, name: entry.name, media: media || 'tv', sort: sort || 'featured', label: entry.name };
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
    if (!rowEl) return;
    var meta = feedRowMeta(rowEl);
    if (!meta) {
      // Unresolvable row: retry rather than silently vanishing.
      rowEl.setAttribute('data-mxfeed-state', 'error');
      return;
    }
    var target = rowEl.querySelector && rowEl.querySelector('.mx-feed-posters');
    var entry = meta.slug ? getBySlug(state.entries, meta.slug) : null;
    if (meta.slug && !entry) {
      rowEl.setAttribute('data-mxfeed-state', 'error');
      return;
    }
    rowEl.setAttribute('data-mxfeed-state', 'loading');
    try {
      var items;
      if (meta.kind === 'agg') items = await fetchAllNetworkFeed(meta.sort, FEED_LIMIT);
      else if (meta.sort === 'featured') items = await fetchHomeFeedItems(entry, meta.media, 'featured');
      else items = await fetchHomeFeedItems(entry, meta.media, meta.sort);
      if (!rowEl.isConnected) return; // section rebuilt mid-flight
      // A shelf with a single card looks broken (one lonely poster under a
      // network logo, arrows disabled). Sony LIV / SET was the reported case.
      // Two titles is the minimum a horizontal shelf can look intentional, so
      // a 0- or 1-result response collapses the whole row instead.
      if (items.length >= FEED_MIN_ITEMS) {
        if (!target) target = ensureFeedRail(rowEl);
        if (target) {
          // Plain title cards only — no ad interleaving inside studio rails.
          // The dedicated Studios sponsored slot remains the rail policy.
          target.innerHTML = (typeof buildCard === 'function')
            ? items.map(function (x) { return buildCard(x, 'standard'); }).join('')
            : '';
        }
        rowEl.setAttribute('data-mxfeed-state', 'loaded');
        rowEl.setAttribute('data-mxfeed-count', String(items.length));
        rowEl.style.display = '';
        syncFeedNav(rowEl);
      } else {
        // Every fallback genuinely answered empty (or single): collapse the
        // shelf instead of rendering a dead header + note or a one-card row.
        rowEl.setAttribute('data-mxfeed-state', 'empty');
        rowEl.setAttribute('data-mxfeed-count', String(items.length || 0));
        if (target) target.innerHTML = '';
        rowEl.style.display = 'none';
      }
    } catch (e) {
      if (!rowEl.isConnected) return;
      rowEl.setAttribute('data-mxfeed-state', 'error');
      if (!target) target = ensureFeedRail(rowEl);
      if (target) {
        target.innerHTML = '<button type="button" class="mx-feed-retry" data-mxfeed-retry="' + escHtml(meta.key) + '">' +
          '<i class="fas fa-rotate-right"></i> Couldn’t load ' + escHtml(meta.label) + ' — Retry</button>';
      }
    }
    hydrateLogos(rowEl);
  }
  /* The poster rail can be missing when a row element was rebuilt or
     partially rendered. Recreate it in place rather than dropping the whole
     network shelf (the silent-disappearing-shelf bug). */
  function ensureFeedRail(rowEl) {
    if (!rowEl || typeof document === 'undefined' || !document.createElement) return null;
    try {
      var rail = document.createElement('div');
      rail.className = 'h-scroll mx-feed-posters';
      rail.setAttribute('data-mxfeed-rail', rowEl.getAttribute('data-mxfeedkey') || '');
      var wrap = rowEl.querySelector && rowEl.querySelector('.mx-feed-rail-wrap');
      if (wrap && wrap.insertBefore) wrap.insertBefore(rail, wrap.firstChild);
      else if (rowEl.appendChild) rowEl.appendChild(rail);
      else return null;
      return rail;
    } catch (e) { return null; }
  }
  function pumpFeedQueue() {
    while (_feedActive < 3 && _feedQueue.length) {
      var rowEl = _feedQueue.shift();
      if (!rowEl.isConnected) continue;
      var st = rowEl.getAttribute('data-mxfeed-state');
      // 'loaded' rows may hold a single card from an older render; re-check
      // them once against the two-item minimum instead of skipping forever.
      if (st === 'loading' || st === 'empty') continue;
      if (st === 'loaded' && Number(rowEl.getAttribute('data-mxfeed-count') || 0) >= FEED_MIN_ITEMS) continue;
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
      if (st === 'error' || st === 'loaded' || st === 'loading' || st === 'empty') return;
      // Enqueue rows in/near the viewport now; the rest lazy-load via
      // their observers as the user scrolls the feed.
      if (isNearViewport(rowEl)) enqueueFeedRow(rowEl);
      else observeFeedRow(rowEl);
    });
  }
  /* Idempotent sync: appends a row ONLY for planned rows that have none yet
     (boot, logo-retry watcher and custom-studio subscription can all call
     this — a second "View all →" for the same row is impossible because
     existing data-mxfeedkey values are checked first). */
  function renderHomeFeed() {
    var force = arguments[0] === true;
    var wrap = $('mxHomeStudiosRows');
    if (!wrap) return;
    var plan = buildHomeFeedPlan(state.entries);
    state.feedRows = plan;
    if (force) {
      // A Firebase custom-studio snapshot is a revision, not an append
      // operation. Detach old rows so their in-flight loads cannot repopulate
      // a deleted/edited shelf, and start with a clean, deduplicated plan.
      _feedQueue.length = 0;
      clearTimeout(_feedSafetyTimer);
      _feedSafetyPasses = 0;
      wrap.innerHTML = '';
    } else {
      var plannedKeys = {};
      plan.forEach(function (row) { plannedKeys[String(row.key).toLowerCase()] = 1; });
      wrap.querySelectorAll('.mx-feed-row[data-mxfeedkey]').forEach(function (rowEl) {
        if (!plannedKeys[String(rowEl.getAttribute('data-mxfeedkey')).toLowerCase()]) rowEl.remove();
      });
    }
    var existing = {};
    wrap.querySelectorAll('.mx-feed-row[data-mxfeedkey]').forEach(function (r) {
      existing[String(r.getAttribute('data-mxfeedkey')).toLowerCase()] = 1;
    });
    var missing = plan.filter(function (row) {
      return !existing[String(row.key).toLowerCase()];
    });
    if (!missing.length) return;
    missing.forEach(function (row) {
      if (!row.slug) return;
      var entry = getBySlug(state.entries, row.slug);
      row.emoji = entry && entry.emoji;
    });
    wrap.insertAdjacentHTML('beforeend', missing.map(feedRowHtml).join(''));
    state.homeFeedLoaded = true;
    missing.forEach(function (row) {
      var rowEl = wrap.querySelector('.mx-feed-row[data-mxfeedkey="' + row.key + '"]');
      if (!rowEl) return;
      if (isNearViewport(rowEl)) enqueueFeedRow(rowEl);
      else observeFeedRow(rowEl);
    });
    hydrateLogos(wrap);
    armFeedSafetyNet();
  }
  function isNearViewport(rowEl) {
    if (!rowEl) return false;
    try {
      var r = rowEl.getBoundingClientRect();
      var h = (typeof window !== 'undefined' && window.innerHeight) ? window.innerHeight : 800;
      return r.top < h * 2 && r.bottom > -h;
    } catch (e) { return true; } // detached/jsdom: assume visible, enqueue
  }
  /* Bounded safety net: keeps trying (max 6 passes) until the planned rows
     have actually left the pending/queued state. Without this, a page whose
     IntersectionObserver never fires — or whose TMDB key hydrates after the
     single 4s timer — kept every shelf as a skeleton forever. */
  var _feedSafetyTimer = null, _feedSafetyPasses = 0;
  function armFeedSafetyNet() {
    if (_feedSafetyPasses >= 6) return;
    clearTimeout(_feedSafetyTimer);
    _feedSafetyTimer = setTimeout(function () {
      _feedSafetyTimer = null;
      var pending = document.querySelectorAll('#mxHomeStudiosRows .mx-feed-row[data-mxfeed-state="pending"],' +
        '#mxHomeStudiosRows .mx-feed-row[data-mxfeed-state="queued"]').length;
      if (!pending) { _feedSafetyPasses = 0; return; }
      _feedSafetyPasses++;
      if (!tmdbReady()) { scheduleLogoHydration(); armFeedSafetyNet(); return; }
      loadHomeFeedRows();
      armFeedSafetyNet();
    }, 1200);
  }

  /* ---------------- hub rendering ---------------- */
  function brandCard(entry, big) {
    var label = KIND_LABELS[entry.kind] || (entry.custom ? 'Custom' : 'Studio');
    return '<button type="button" class="mx-brand-card' + (big ? ' mx-brand-big' : '') + '" data-mxstudio="' + escHtml(entry.slug) + '"' +
      ' style="--mx-brand:' + escHtml(entry.color || '#f5c518') + '" aria-label="Open ' + escHtml(entry.name) + ' catalog">' +
      '<span class="mx-brand-logo-slot"><img class="mx-brand-logo" data-mxlogo="' + escHtml(entry.slug) + '" alt="' + escHtml(entry.name) + ' logo" width="142" height="30" loading="lazy" referrerpolicy="no-referrer"><span class="mx-brand-emoji">' + escHtml(entry.emoji || '🎬') + '</span></span>' +
      '<span class="mx-brand-name">' + escHtml(entry.name) + '</span>' +
      '<span class="mx-brand-kind">' + escHtml(label) + '</span>' +
      '</button>';
  }
  function renderNetworkStrip() {
    /* Every network/channel in one tappable strip, so no network is hidden
       behind a collapsed shelf any more — Geo TV, ARY Digital and Green TV
       Entertainment are reachable in one tap just like Netflix and HBO. */
    var strip = $('mxNetworkStrip');
    if (!strip) return;
    var nets = state.entries.filter(function (e) { return e && e.kind === 'network'; });
    strip.innerHTML = nets.length
      ? nets.map(networkResultChip).join('')
      : '<p class="mx-studio-empty-note">No networks available yet.</p>';
    hydrateLogos(strip);
  }
  function renderHub() {
    var shelvesEl = $('mxStudioShelves');
    var chipsEl = $('mxStudioChips');
    if (!shelvesEl || !chipsEl) return;
    renderNetworkStrip();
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
        '<span class="mx-chip-emoji">' + escHtml(e.emoji || '🎬') + '</span><img class="mx-chip-logo" data-mxlogo="' + escHtml(e.slug) + '" alt="" width="66" height="15" loading="lazy" referrerpolicy="no-referrer">' + escHtml(e.name) + '</button>';
    }).join('');
    applyHubSearch();
    hydrateLogos(document);
  }
  /* ---------------- hub search (networks + titles) ----------------
     The search box used to match studio NAMES only, so searching a network
     ("geo", "ary digital", "hbo max") or any of its titles returned
     nothing. It now:
       1. matches name + slug + group + kind + aliases (networkMatchesQuery)
          and ranks networks first via searchNetworks(),
       2. runs a live TMDB title search across ALL networks and renders the
          hits as real poster cards under "Titles on Networks",
       3. still filters the studio brand shelves + chips as before. */
  var SEARCH_DEBOUNCE_MS = 320;
  var NETWORK_SEARCH_LIMIT = 18;
  function networkResultChip(entry) {
    return '<button type="button" class="mx-net-result" data-mxstudio="' + escHtml(entry.slug) + '">' +
      '<span class="mx-net-result-emoji">' + escHtml(entry.emoji || '📺') + '</span>' +
      '<img class="mx-net-result-logo" data-mxlogo="' + escHtml(entry.slug) + '" alt="" width="92" height="20" loading="lazy" referrerpolicy="no-referrer">' +
      '<span class="mx-net-result-name">' + escHtml(entry.name) + '</span>' +
      '<span class="mx-net-result-kind">' + escHtml(KIND_LABELS[entry.kind] || 'Network') + '</span></button>';
  }
  function renderNetworkSearchResults(q) {
    var box = $('mxNetworkSearchResults');
    if (!box) return;
    if (!q) { box.innerHTML = ''; box.hidden = true; return; }
    var hits = searchNetworks(state.entries, q, NETWORK_SEARCH_LIMIT);
    if (!hits.length) { box.innerHTML = ''; box.hidden = true; return; }
    box.hidden = false;
    box.innerHTML = '<div class="mx-shelf-title"><i class="fas fa-tv"></i> Networks matching “' + escHtml(q) + '”</div>' +
      '<div class="mx-net-results">' + hits.map(networkResultChip).join('') + '</div>';
    hydrateLogos(box);
  }
  async function searchTitlesAcrossNetworks(q, token) {
    var box = $('mxNetworkTitleResults');
    if (!box) return;
    if (!q || !tmdbReady()) { box.innerHTML = ''; box.hidden = true; return; }
    box.hidden = false;
    box.innerHTML = '<div class="mx-shelf-title"><i class="fas fa-film"></i> Titles on Networks — “' + escHtml(q) + '”</div>' +
      '<div class="mx-net-titles-grid">' + new Array(6).join('<div class="mx-feed-skel"></div>') + '</div>';
    try {
      var enc = encodeURIComponent(q);
      var res = await Promise.all([
        _fetch(TMDB_BASE + '/search/tv?api_key=' + encodeURIComponent(TMDB_API_KEY) + '&query=' + enc + '&include_adult=false', 1, 60000).catch(function () { return { results: [] }; }),
        _fetch(TMDB_BASE + '/search/movie?api_key=' + encodeURIComponent(TMDB_API_KEY) + '&query=' + enc + '&include_adult=false', 1, 60000).catch(function () { return { results: [] }; })
      ]);
      if (token !== state.searchToken) return; // superseded by a newer keystroke
      var tv = feedMapResults((res[0] && res[0].results) || [], 'tv', 12);
      var mv = feedMapResults((res[1] && res[1].results) || [], 'movie', 12);
      var items = dedupeById(tv.concat(mv));
      if (!items.length) {
        box.innerHTML = '<div class="mx-shelf-title"><i class="fas fa-film"></i> Titles on Networks — “' + escHtml(q) + '”</div>' +
          '<p class="mx-studio-empty-note">No titles found for “' + escHtml(q) + '”. Try another spelling, or search a network above.</p>';
        return;
      }
      box.innerHTML = '<div class="mx-shelf-title"><i class="fas fa-film"></i> Titles on Networks — “' + escHtml(q) + '”</div>' +
        '<div class="mx-net-titles-grid">' +
        ((typeof buildGridWithAds === 'function')
          ? buildGridWithAds(items, 'standard')
          : (typeof buildCard === 'function') ? items.map(function (x) { return buildCard(x, 'standard'); }).join('') : '') +
        '</div>';
    } catch (e) {
      if (token !== state.searchToken) return;
      box.innerHTML = '<div class="mx-shelf-title"><i class="fas fa-film"></i> Titles on Networks — “' + escHtml(q) + '”</div>' +
        '<p class="mx-studio-empty-note">Title search is unavailable right now.</p>';
    }
  }
  function applyHubSearch() {
    var input = $('mxStudioSearch');
    var raw = input ? String(input.value || '').trim() : '';
    var q = normalizeTitleForSort(raw, false);
    // 1) Network-aware filtering of the existing shelves + chips.
    document.querySelectorAll('#mxStudioShelves .mx-brand-card, #mxStudioChips .mx-studio-chip').forEach(function (el) {
      var entry = getBySlug(state.entries, el.getAttribute('data-mxstudio'));
      var match = !q || networkMatchesQuery(entry, q) ||
        normalizeTitleForSort(entry ? entry.name : '', false).indexOf(q) !== -1;
      el.classList.toggle('mx-hidden', !match);
    });
    document.querySelectorAll('#mxStudioShelves .mx-shelf').forEach(function (shelf) {
      var any = shelf.querySelector('.mx-brand-card:not(.mx-hidden)');
      shelf.style.display = any ? '' : 'none';
    });
    var empty = $('mxStudioHubEmpty');
    if (empty) empty.style.display = q && !document.querySelector('#mxStudioShelves .mx-brand-card:not(.mx-hidden)') ? 'block' : 'none';
    // 2) Ranked network results + 3) debounced live title search.
    renderNetworkSearchResults(raw);
    var box = $('mxNetworkTitleResults');
    if (!raw) { if (box) { box.innerHTML = ''; box.hidden = true; } return; }
    clearTimeout(state.titleSearchTimer);
    var token = ++state.searchToken;
    state.titleSearchTimer = setTimeout(function () { searchTitlesAcrossNetworks(raw, token); }, SEARCH_DEBOUNCE_MS);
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
      catLogo.classList.remove('mx-logo-ok', 'mx-logo-failed');
      delete catLogo.dataset.mxLogoRequested;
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
    var page = state.activePage || state.currentPage || 1;
    var pageItems = state.activePage && state.pageCache[state.activePage]
      ? state.pageCache[state.activePage].items || [] : null;
    var shownCount = pageItems ? pageItems.length : state.items.length;
    var txt = state.activePage
      ? 'Page ' + page + ' · ' + shownCount + ' title' + (shownCount === 1 ? '' : 's') + ' on this page'
      : 'Loaded ' + state.items.length + ' title' + (state.items.length === 1 ? '' : 's');
    if (state.metaLoaded) txt += ' · ~' + state.totalResults.toLocaleString('en-US') + ' total';
    if (state.query) txt += ' · ' + state.visibleList.length + ' shown';
    if (state.loadingAll) txt += ' · loading all pages…';
    var complete = state.totalPages > 0 && Object.keys(state.pageCache).length >= state.totalPages;
    if (complete && !state.loadingAll) txt += ' · complete catalog loaded';
    el.textContent = txt;

    var hasMore = state.totalPages > 0 && state.nextPage <= state.totalPages;
    var btn = $('mxStudioLoadMoreBtn');
    if (btn) {
      btn.style.display = hasMore && !state.loadingAll ? '' : 'none';
      btn.disabled = state.loading || state.loadingAll;
      btn.innerHTML = state.loading
        ? '<i class="fas fa-spinner fa-spin"></i> Loading…'
        : '<i class="fas fa-plus"></i> Load more titles';
    }
    var allBtn = $('mxStudioLoadAllBtn');
    if (allBtn) {
      allBtn.style.display = state.totalPages > 1 && !state.loadingAll && !complete ? '' : 'none';
      allBtn.disabled = state.loading || state.loadingAll;
      allBtn.innerHTML = state.loadingAll
        ? '<i class="fas fa-spinner fa-spin"></i> Loading full catalog…'
        : '<i class="fas fa-layer-group"></i> Load all ' + state.totalPages + ' pages';
    }
    var pagination = $('mxStudioPagination');
    if (pagination) pagination.style.display = state.totalPages > 1 ? 'flex' : 'none';
    var status = $('mxStudioPageStatus');
    if (status) status.textContent = 'Page ' + page + ' of ' + (state.totalPages || 1) +
      (state.activePage ? '' : ' · showing loaded pool');
    var prev = $('mxStudioPrevPage'), next = $('mxStudioNextPage');
    if (prev) prev.disabled = state.loading || state.loadingAll || page <= 1;
    if (next) next.disabled = state.loading || state.loadingAll || !state.totalPages || page >= state.totalPages;
  }

  /* ---------------- fetching (progressive + direct pagination) ---------------- */
  async function requestPage(page, entryOverride, mediaOverride, opts) {
    var entry = entryOverride || state.entry;
    var media = mediaOverride || state.media;
    var params = buildDiscoverParams(entry, media, page, opts || null);
    var requested = normalizeTmdbPage(page);
    if (!params) return Object.assign({ items: [] }, normalizeTmdbPageMeta(null, requested));
    var type = media === 'tv' ? 'tv' : 'movie';
    var qs = new URLSearchParams(Object.keys(params).map(function (k) { return [k, String(params[k])]; })).toString();
    var url = TMDB_BASE + '/discover/' + type + '?api_key=' + encodeURIComponent(TMDB_API_KEY) + '&' + qs;
    // Catalog pages are never served from the 12-hour persistent SWR cache.
    // This keeps total_results truthful after an admin edit as well as on a
    // normal page turn; unrelated home-feed caches remain intact.
    var d = await _fetch(url, 1, 0);
    var mapped = ((d && d.results) || []).map(function (m) {
      var it = (typeof mapTmdb === 'function') ? mapTmdb(m, media === 'tv' ? 'series' : 'movie') : null;
      if (!it) return null;
      it._pop = m.popularity || 0;
      it._votes = m.vote_count || 0;
      return it;
    }).filter(Boolean);
    return Object.assign({ items: mapped }, normalizeTmdbPageMeta(d, requested));
  }
  function firstMissingPage() {
    if (!state.totalPages) return state.nextPage || 1;
    for (var p = 1; p <= state.totalPages; p++) {
      if (!state.pageCache[p]) return p;
    }
    return state.totalPages + 1;
  }
  function rebuildLoadedPool() {
    var pages = Object.keys(state.pageCache).map(Number).sort(function (a, b) { return a - b; });
    var pooled = [];
    pages.forEach(function (p) { pooled = pooled.concat(state.pageCache[p].items || []); });
    state.items = dedupeById(pooled);
    state.nextPage = firstMissingPage();
  }
  function applyPageData(pageData) {
    var page = normalizeTmdbPage(pageData.page);
    state.pageCache[page] = {
      page: page,
      items: dedupeById((pageData.items || []).filter(function (i) { return i && i.id; })),
      totalPages: pageData.totalPages || 0,
      totalResults: pageData.totalResults || 0
    };
    state.totalPages = pageData.totalPages || 0;
    // Do not use truthiness here: zero is a valid TMDB total_results value.
    state.totalResults = pageData.totalResults || 0;
    state.metaLoaded = true;
    if (state.totalPages) {
      Object.keys(state.pageCache).forEach(function (key) {
        if (Number(key) > state.totalPages) delete state.pageCache[key];
      });
    }
    rebuildLoadedPool();
  }
  function prefetchMatches(data, page, slug, media) {
    return !!(data && data.page === page && data.entrySlug === slug && data.media === media);
  }
  function cancelPrefetch() {
    // Invalidate both the timer and any request already in flight. The
    // request id prevents an old response from repopulating a newer pool.
    state.prefetchRequest += 1;
    clearTimeout(state.prefetchTimer);
    state.prefetchTimer = null;
    state.prefetched = null;
  }
  function schedulePrefetch(token) {
    clearTimeout(state.prefetchTimer);
    state.prefetchTimer = null;
    if (!state.entry || state.loadingAll || !state.totalPages || state.nextPage > state.totalPages) return;
    var page = state.nextPage;
    var slug = state.entry.slug, media = state.media;
    if (!prefetchMatches(state.prefetched, page, slug, media)) state.prefetched = null;
    if (state.prefetched) return;
    var requestId = ++state.prefetchRequest;
    state.prefetchTimer = setTimeout(async function () {
      if (requestId !== state.prefetchRequest || token !== state.token || state.loading || state.loadingAll) return;
      state.prefetchTimer = null;
      try {
        var data = await requestPage(page);
        if (requestId !== state.prefetchRequest || token !== state.token ||
            !state.entry || slug !== state.entry.slug || media !== state.media) return;
        data.entrySlug = slug;
        data.media = media;
        state.prefetched = data;
        updateCounts();
      } catch (e) { /* Load More / page controls will retry explicitly. */ }
    }, 700);
  }
  async function loadNextPage() {
    if (state.loading || state.loadingAll || !state.entry) return null;
    if (state.totalPages && state.nextPage > state.totalPages) return null;
    var token = state.token;
    var page = state.nextPage;
    var prefetched = state.prefetched;
    var slug = state.entry.slug, media = state.media;
    cancelPrefetch();
    state.loading = true;
    updateCounts();
    try {
      var pageData;
      if (prefetchMatches(prefetched, page, slug, media)) {
        pageData = prefetched;
      } else {
        pageData = await requestPage(page);
      }
      if (token !== state.token) return null;
      applyPageData(pageData);
      state.activePage = 0;
      state.currentPage = pageData.page;
      state.loading = false;
      renderAll();
      schedulePrefetch(token);
      return pageData;
    } catch (e) {
      if (token === state.token) {
        state.loading = false;
        updateCounts();
        if (typeof toast === 'function') toast('❌ Could not load more titles — check your connection', 'error');
        if (!state.items.length) renderAll();
      }
      return null;
    }
  }
  async function goToPage(page) {
    if (!state.entry || state.loading || state.loadingAll) return null;
    var requested = normalizeTmdbPage(page);
    if (state.totalPages && requested > state.totalPages) return null;
    if (state.activePage === requested && state.pageCache[requested]) {
      renderAll();
      return state.pageCache[requested];
    }
    var token = state.token;
    var prefetched = state.prefetched;
    var slug = state.entry.slug, media = state.media;
    cancelPrefetch();
    state.loading = true;
    updateCounts();
    try {
      var data = state.pageCache[requested];
      if (!data && prefetchMatches(prefetched, requested, slug, media)) data = prefetched;
      if (!data) data = await requestPage(requested);
      if (token !== state.token) return null;
      if (!state.pageCache[requested]) applyPageData(data);
      state.activePage = requested;
      state.currentPage = requested;
      state.loading = false;
      renderAll();
      schedulePrefetch(token);
      return data;
    } catch (e) {
      if (token === state.token) {
        state.loading = false;
        updateCounts();
        if (typeof toast === 'function') toast('❌ Could not load that page — try again', 'error');
      }
      return null;
    }
  }
  async function loadAllPages() {
    if (!state.entry || state.loadingAll || state.loading) return false;
    cancelPrefetch();
    if (!state.totalPages) {
      var first = await loadNextPage();
      if (!first || !state.totalPages) return false;
    }
    // The initial load may have armed a prefetch; full-catalog loading owns
    // the page queue from this point onward.
    cancelPrefetch();
    var token = state.token;
    state.loadingAll = true;
    state.loading = true;
    updateCounts();
    try {
      var guard = 0;
      while (token === state.token) {
        var page = firstMissingPage();
        if (page > state.totalPages) break;
        if (++guard > TMDB_MAX_PAGE) throw new Error('TMDB page guard exceeded');
        var data = await requestPage(page);
        if (token !== state.token) return false;
        applyPageData(data);
        state.currentPage = data.page;
        state.activePage = 0;
        renderAll();
      }
      if (token !== state.token) return false;
      state.activePage = 0;
      state.currentPage = state.totalPages || 1;
      state.loadingAll = false;
      state.loading = false;
      renderAll();
      return true;
    } catch (e) {
      if (token === state.token && typeof toast === 'function') {
        toast('❌ Full catalog loading stopped — Load more can retry', 'error');
      }
      return false;
    } finally {
      if (token === state.token) {
        cancelPrefetch();
        state.loadingAll = false;
        state.loading = false;
        updateCounts();
      }
    }
  }

  /* ---------------- rendering (chunked, pool-preserving) ---------------- */
  function visibleItems() {
    var source = state.activePage && state.pageCache[state.activePage]
      ? state.pageCache[state.activePage].items || [] : state.items;
    var list = sortCatalog(source, storeSortMode(), { ignoreArticles: state.ignoreArticles });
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
    if (typeof buildGridWithAds === 'function') html = buildGridWithAds(slice, 'big');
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
    cancelPrefetch();
    state.entry = entry;
    state.media = media;
    state.items = [];
    state.pageCache = {};
    state.activePage = 0;
    state.currentPage = 1;
    state.nextPage = 1;
    state.totalPages = 0;
    state.totalResults = 0;
    state.metaLoaded = false;
    state.loading = false;
    state.loadingAll = false;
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
  function selectStudio(slug, media, loadAll) {
    var entry = getBySlug(state.entries, slug);
    if (!entry) return Promise.resolve(null);
    var wantMedia = media === 'tv' && supportsMedia(entry, 'tv') ? 'tv'
      : supportsMedia(entry, 'movie') ? 'movie' : 'tv';
    resetPoolFor(entry, wantMedia);
    renderHubChipsActive();
    updateHeader();
    if (!tmdbReady()) {
      var grid = $('mxStudioGrid');
      if (grid) grid.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:36px 16px;color:var(--text3)"><p>Studio catalog API is not configured yet.</p></div>';
      updateCounts();
      return Promise.resolve(null);
    }
    var first = loadNextPage();
    if (loadAll) {
      return Promise.resolve(first).then(function (data) {
        return data ? loadAllPages() : false;
      });
    }
    return first;
  }
  function renderHubChipsActive() {
    document.querySelectorAll('#mxStudioChips .mx-studio-chip').forEach(function (chip) {
      chip.classList.toggle('active', !!state.entry && chip.getAttribute('data-mxstudio') === state.entry.slug);
    });
  }

  /* ---------------- custom companies (RTDB) ---------------- */
  function refreshCatalog() {
    invalidateCatalogCaches();
    renderHub();
    renderHomeShelf();
    renderHomeFeed(true);
    if (!state.entry) return;
    var previous = state.entry;
    var fresh = getBySlug(state.entries, previous.slug);
    if (!fresh) {
      state.token += 1;
      state.entry = null;
      state.items = [];
      state.pageCache = {};
      state.visibleList = [];
      state.totalPages = 0;
      state.totalResults = 0;
      state.metaLoaded = false;
      var catalog = $('mxStudioCatalog');
      if (catalog) catalog.hidden = true;
      var grid = $('mxStudioGrid');
      if (grid) grid.innerHTML = '';
      renderHubChipsActive();
      return;
    }
    // A revision is a catalog-wide invalidation, not only an edit to the
    // currently open entry. Reload the open pool even when another custom
    // studio changed: its aggregate Home feeds and counts may also have changed.
    // selectStudio resets pageCache/counts and invalidates in-flight responses.
    selectStudio(fresh.slug, state.media);
  }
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
        refreshCatalog();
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
        var retryKey = feedRetry.getAttribute('data-mxfeed-retry');
        var retryRow = feedRetry.closest && feedRetry.closest('.mx-feed-row');
        if (!retryRow && retryKey) retryRow = document.querySelector('.mx-feed-row[data-mxfeedkey="' + retryKey + '"]');
        if (retryRow) {
          retryRow.style.display = '';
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
        var wantMedia = brand.getAttribute('data-mxstudio-media') || undefined;
        var loadAll = brand.getAttribute('data-mxstudio-all') === '1';
        if (typeof switchView === 'function' && typeof S !== 'undefined' && S && S.view !== 'studios') switchView('studios');
        selectStudio(slug, wantMedia, loadAll);
        var cat = $('mxStudioCatalog');
        if (cat && !brand.closest('#mxStudioCatalog')) window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      var feedAll = e.target.closest && e.target.closest('[data-mxfeed-all]');
      if (feedAll) {
        // Aggregate "View all →": mirror the MIZANFLIX home feed's own See All
        // buttons, which navigate to the Movies/Series view and apply the
        // matching Trending / Top Rated filter pill there.
        var allMedia = feedAll.getAttribute('data-mxfeed-allmedia') === 'tv' ? 'series' : 'movies';
        var allSort = feedAll.getAttribute('data-mxfeed-all') === 'topRated' ? 'top' : 'trending';
        try {
          if (typeof switchView === 'function') switchView(allMedia);
          var pill = document.querySelector('#view' + (allMedia === 'series' ? 'Series' : 'Movies') +
            ' .filter-pill[data-filter="' + allSort + '"]');
          if (pill && !pill.classList.contains('active')) pill.click();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } catch (err) { /* see-all is a progressive enhancement */ }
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
      if (e.target.closest && e.target.closest('#mxStudioPrevPage')) {
        goToPage((state.activePage || state.currentPage || 1) - 1);
        return;
      }
      if (e.target.closest && e.target.closest('#mxStudioNextPage')) {
        goToPage((state.activePage || state.currentPage || 1) + 1);
        return;
      }
      if (e.target.closest && e.target.closest('#mxStudioLoadAllBtn')) { loadAllPages(); return; }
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
    var hubSearchForm = hubSearch && hubSearch.closest('form');
    if (hubSearchForm) hubSearchForm.addEventListener('submit', function (ev) { ev.preventDefault(); applyHubSearch(); });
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
  window.MXStudios = {
    init: init,
    selectStudio: selectStudio,
    refresh: refreshCatalog,
    loadNextPage: loadNextPage,
    goToPage: goToPage,
    loadAllPages: loadAllPages,
    invalidateCache: invalidateCatalogCaches,
    _state: state,
    _helpers: {
      buildDiscoverParams: buildDiscoverParams,
      normalizeTmdbPage: normalizeTmdbPage,
      normalizeTmdbPageMeta: normalizeTmdbPageMeta,
      requestPage: requestPage,
      loadAllPages: loadAllPages,
      sortCatalog: sortCatalog,
      dedupeById: dedupeById,
      mergeCustomStudios: mergeCustomStudios,
      compareTitles: compareTitles,
      normalizeTitleForSort: normalizeTitleForSort,
      dedupeStudioEntries: dedupeStudioEntries,
      homeFeedEntries: homeFeedEntries,
      feedMediaPlan: feedMediaPlan,
      buildHomeFeedPlan: buildHomeFeedPlan,
      networkMatchesQuery: networkMatchesQuery,
      searchNetworks: searchNetworks,
      applyLogoToImgs: applyLogoToImgs,
      renderNetworkStrip: renderNetworkStrip,
      renderNetworkSearchResults: renderNetworkSearchResults,
      searchTitlesAcrossNetworks: searchTitlesAcrossNetworks,
      fetchAllNetworkFeed: fetchAllNetworkFeed,
      fetchGlobalFeed: fetchGlobalFeed
    }
  };

  // Boot only after MXStudios has been published. Deferred scripts can see
  // readyState=interactive, so this also protects the inline app's ordering.
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
