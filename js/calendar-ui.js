/* Mizanflix Cinema — Trustworthy Release Calendar UI
   - Month Grid & Agenda views, Prev / Next / Today navigation
   - Filters: Type, Region, Language, Status, Search, Sort, Timezone (default Asia/Karachi)
   - Honest badges: Released, Coming on DD MMM YYYY, Date TBA, Delayed, Cancelled, Admin Verified
   - Series season premiere + next episode schedule + "Upcoming season — date TBA" / "No confirmed next season"
   - Single-event .ics download + honest local browser reminders + TMDB attribution */
(function (win, doc) {
  'use strict';

  var TZ_STORAGE_KEY = 'mx_calendar_tz';
  var REMINDER_STORAGE_KEY = 'mx_cinema_reminders_v1';

  function safePosterUrl(value) {
    // The main document owns the provider-host guard. Keep this renderer safe
    // when it is used standalone too, without emitting a known-dead URL.
    return typeof win.mxSafePosterUrl === 'function' ? win.mxSafePosterUrl(value) : (value || '');
  }

  var TIMEZONES = [
    { id: 'Asia/Karachi', label: 'Pakistan (Asia/Karachi)' },
    { id: 'Asia/Kolkata', label: 'India (Asia/Kolkata)' },
    { id: 'Asia/Dubai', label: 'UAE (Asia/Dubai)' },
    { id: 'Europe/London', label: 'UK (Europe/London)' },
    { id: 'America/New_York', label: 'US East (America/New_York)' },
    { id: 'America/Los_Angeles', label: 'US West (America/Los_Angeles)' },
    { id: 'UTC', label: 'UTC' }
  ];

  // Standalone fallback; the full catalog is supplied by js/studios-ui.js as
  // window.MX_STUDIO_CATALOG in the production page.
  var CALENDAR_FALLBACK_CATALOG = [
    { name: 'Netflix', kind: 'network', tmdbId: 213, companyId: 71362 },
    { name: 'HBO', kind: 'network', tmdbId: 49 },
    { name: 'Disney+', kind: 'network', tmdbId: 2739 },
    { name: 'Geo PK', kind: 'network', tmdbId: 751 },
    { name: 'ARY Digital', kind: 'network', tmdbId: 815, companyId: 83223 },
    { name: 'Hum TV', kind: 'network', tmdbId: 1204 },
    { name: 'Green PK', kind: 'network', tmdbId: 7134 },
    { name: 'Marvel Studios', kind: 'company', tmdbId: 420 },
    { name: 'Warner Bros. Pictures', kind: 'company', tmdbId: 174 }
  ];

  var MONTH_NAMES = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];

  var state = {
    view: 'agenda', // 'month' | 'agenda'
    month: '',      // 'YYYY-MM'
    type: 'all',
    network: 'all',
    company: 'all',
    region: 'PK',
    lang: 'all',
    status: 'all',
    search: '',
    searchHits: null, // non-null = global action=search results (cross-month)
    searchPagination: null,
    searchPage: 1,
    searchQuery: '',
    _searchTimer: null,
    sort: 'soonest',
    timezone: getSavedTz(),
    loading: false,
    loadingMore: false,
    error: '',
    providerConfigured: true,
    items: [],
    page: 1,
    pagination: null,
    today: '',
    attribution: 'This product uses the TMDB API but is not endorsed or certified by TMDB.',
    seq: 0
  };

  function getSavedTz() {
    try {
      var saved = win.localStorage && win.localStorage.getItem(TZ_STORAGE_KEY);
      if (saved) return saved;
    } catch (_) {}
    return 'Asia/Karachi';
  }

  function todayInTz(tz) {
    try {
      var parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: tz || 'Asia/Karachi',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).formatToParts(new Date());
      var y = parts.find(function (p) { return p.type === 'year'; }).value;
      var m = parts.find(function (p) { return p.type === 'month'; }).value;
      var d = parts.find(function (p) { return p.type === 'day'; }).value;
      return y + '-' + m + '-' + d;
    } catch (_) {
      return new Date().toISOString().slice(0, 10);
    }
  }

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function api(path) {
    return typeof win.MX_API === 'function' ? win.MX_API(path) : path;
  }

  function calendarCatalog() {
    return Array.isArray(win.MX_STUDIO_CATALOG) && win.MX_STUDIO_CATALOG.length
      ? win.MX_STUDIO_CATALOG : CALENDAR_FALLBACK_CATALOG;
  }
  function calendarOptions(kind) {
    var seen = {};
    return calendarCatalog().filter(function (entry) {
      if (!entry) return false;
      if (kind === 'network') return entry.kind === 'network';
      return entry.kind === 'company' || (entry.kind === 'network' && entry.companyId);
    }).map(function (entry) {
      var value = kind === 'network' ? entry.tmdbId : (entry.companyId || entry.tmdbId);
      var key = kind + ':' + value;
      if (!value || seen[key]) return null;
      seen[key] = true;
      var label = entry.name + (kind === 'company' && entry.kind === 'network' ? ' (movies)' : '');
      return '<option value="' + esc(value) + '"' + (String(state[kind]) === String(value) ? ' selected' : '') + '>' + esc(label) + '</option>';
    }).filter(Boolean).join('');
  }
  function calendarFilterQuery() {
    var query = {};
    if (state.network !== 'all') query.network = state.network;
    if (state.company !== 'all') query.company = state.company;
    return query;
  }

  function formatMonthLabel(ym) {
    var m = String(ym || '').match(/^(\d{4})-(\d{2})$/);
    if (!m) return ym;
    return MONTH_NAMES[Number(m[2]) - 1] + ' ' + m[1];
  }

  function formatDateHeading(iso) {
    var m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return iso === 'TBA' ? 'Date TBA' : String(iso || '');
    var shortMonths = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    var weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    return weekdays[dt.getUTCDay()] + ', ' + m[3] + ' ' + shortMonths[Number(m[2]) - 1] + ' ' + m[1];
  }

  function shiftMonth(ym, delta) {
    var m = String(ym || '').match(/^(\d{4})-(\d{2})$/);
    if (!m) return todayInTz(state.timezone).slice(0, 7);
    var dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1 + delta, 1));
    return dt.getUTCFullYear() + '-' + String(dt.getUTCMonth() + 1).padStart(2, '0');
  }

  function loadReminders() {
    try {
      var raw = win.localStorage && win.localStorage.getItem(REMINDER_STORAGE_KEY);
      var parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function saveReminders(map) {
    try {
      if (win.localStorage) win.localStorage.setItem(REMINDER_STORAGE_KEY, JSON.stringify(map));
    } catch (_) {}
  }

  function toggleReminder(item) {
    if (!item || !item.id) return false;
    var map = loadReminders();
    var added = false;
    if (map[item.id]) {
      delete map[item.id];
      added = false;
    } else {
      map[item.id] = {
        id: item.id,
        title: item.title,
        type: item.type,
        releaseDate: item.releaseDate || '',
        timezone: state.timezone,
        savedAt: Date.now()
      };
      added = true;
    }
    saveReminders(map);
    // Sync to signed-in account's own reminders node if available
    try {
      if (win.S && win.S.user && win.db) {
        win.db.ref('users/' + win.S.user.uid + '/reminders/' + String(item.id).replace(/[.#$/[\]]/g, '_'))
          .set(added ? map[item.id] : null)
          .catch(function () {});
      }
    } catch (_) {}

    if (typeof win.toast === 'function') {
      win.toast(
        added
          ? 'Reminder saved locally for "' + item.title + '". For calendar notifications, also use "Export .ics" (push notifications require a backend scheduler).'
          : 'Removed reminder for "' + item.title + '".',
        'info'
      );
    }
    return added;
  }

  function buildIcsDownloadUrl(item) {
    var qs = new URLSearchParams({
      action: 'ics',
      id: item.id || '',
      title: item.title || '',
      date: item.releaseDate || '',
      type: item.type || 'movie',
      releaseType: item.releaseType || 'Release',
      region: item.region || state.region,
      source: item.source || 'TMDB',
      url: (win.MX_DOMAIN ? win.MX_DOMAIN.shareOrigin() : win.location.origin) + '/calendar'
    });
    return api('/api/releases?' + qs.toString());
  }

  function statusBadgeClass(status) {
    if (status === 'upcoming') return 'mc-badge-upcoming';
    if (status === 'released') return 'mc-badge-released';
    if (status === 'delayed') return 'mc-badge-delayed';
    if (status === 'cancelled') return 'mc-badge-cancelled';
    return 'mc-badge-tba';
  }

  function calTitleKey(raw) {
    return String(raw == null ? '' : raw).toLowerCase().replace(/['’"]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
  }

  function calEpisodeCoordinates(item) {
    item = item || {};
    var raw = String(item.episodeCode || item.episode_code || item.id || '');
    var match = raw.match(/\bS0*(\d{1,2})\s*[:\-_ ]?\s*E0*(\d{1,4})\b/i);
    var season = Number(item.season || item.season_number) || (match ? Number(match[1]) : 0);
    var episode = Number(item.episode || item.episode_number) || (match ? Number(match[2]) : 0);
    if (!Number.isInteger(season) || season < 1) season = 0;
    if (!Number.isInteger(episode) || episode < 1) episode = 0;
    return {
      season: season,
      episode: episode,
      code: season && episode ? 'S' + String(season).padStart(2, '0') + 'E' + String(episode).padStart(2, '0') : ''
    };
  }

  function calEpisodeIdentity(item) {
    var coordinates = calEpisodeCoordinates(item);
    if (coordinates.code) return coordinates.code;
    return String(item.tmdbId || item.imdbId || item.id || 'unknown');
  }

  function calDedupeKey(item) {
    var type = item.type || 'movie';
    var title = calTitleKey(item.title);
    if (type === 'episode') return type + ':' + title + ':' + (item.releaseDate || '') + ':' + calEpisodeIdentity(item);
    return type + ':' + title + ':' + (item.releaseDate || '');
  }

  function calTitleGroupKey(item) {
    var type = item.type || 'movie';
    var title = calTitleKey(item.title);
    return type + ':' + title + (type === 'episode' ? ':' + calEpisodeIdentity(item) : '');
  }

  // Defense-in-depth dedupe (the server already merges cross-source): collapse
  // same title+date repeats caused by casing/id variants, and drop TBA
  // split-duplicates (e.g. "Eshref Tek" appearing once with a date and once
  // as a dateless card) when a dated twin exists. Genuinely different dated
  // items that merely share a title are all kept.
  function dedupeCalendarItems(items) {
    var byKey = new Map();
    var score = function (x) { return (x.poster ? 2 : 0) + (x.rating ? 1 : 0); };
    items.forEach(function (item) {
      var tk = calTitleKey(item.title);
      if (!tk) return;
      var key = calDedupeKey(item);
      var prev = byKey.get(key);
      if (!prev || score(item) > score(prev)) byKey.set(key, item);
    });
    var datedByTitle = new Map();
    byKey.forEach(function (item) {
      if (item.releaseDate && item.releaseDate !== '9999-99-99') {
        datedByTitle.set(calTitleGroupKey(item), item);
      }
    });
    var out = [];
    byKey.forEach(function (item) {
      var dated = !!(item.releaseDate && item.releaseDate !== '9999-99-99');
      if (!dated && datedByTitle.has(calTitleGroupKey(item))) return; // TBA split duplicate
      out.push(item);
    });
    items.forEach(function (item) { if (!calTitleKey(item.title)) out.push(item); });
    return out;
  }

  function getFilteredItems() {
    var q = state.search.trim().toLowerCase();
    var source = state.searchHits || state.items;
    var list = source.filter(function (item) {
      if (state.type !== 'all' && item.type !== state.type) return false;
      if (state.status !== 'all' && item.status !== state.status) return false;
      if (q && !(String(item.title || '').toLowerCase().includes(q) || String(item.overview || '').toLowerCase().includes(q))) {
        return false;
      }
      return true;
    });

    list = dedupeCalendarItems(list);

    list.sort(function (a, b) {
      if (state.sort === 'latest') return (b.releaseDate || '').localeCompare(a.releaseDate || '');
      if (state.sort === 'title') return String(a.title || '').localeCompare(String(b.title || ''));
      if (state.sort === 'rating') return Number(b.rating || 0) - Number(a.rating || 0);
      return (a.releaseDate || '9999-99-99').localeCompare(b.releaseDate || '9999-99-99');
    });
    return list;
  }

  // A month response is immutable for a short interval. Keep both a fresh
  // response cache and an in-flight promise cache: returning to a previously
  // visited month is free, and two views opened together share one request.
  // The key includes every server-side filter, but not local view/status/sort.
  var MONTH_CACHE_TTL = 5 * 60 * 1000;
  var monthCache = new Map();
  var monthRequests = new Map();

  function freshMonthCache(qs, force) {
    if (force) return null;
    var key = qs.toString();
    var entry = monthCache.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      monthCache.delete(key);
      return null;
    }
    return entry.data;
  }

  function requestMonthData(qs, force) {
    var key = qs.toString();
    var cached = freshMonthCache(qs, force);
    if (cached) return Promise.resolve(cached);
    var requestKey = key + (force ? '&refresh=1' : '');
    var pending = monthRequests.get(requestKey);
    if (pending) return pending;
    var request = (async function () {
      var resp = await fetch(api('/api/releases?' + requestKey));
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      var data = await resp.json();
      // A bounded page can be complete for this request while the provider
      // still has more pages. Cache that valid page, but never cache a failed
      // upstream page (requestComplete=false).
      if (data && data.ok && (!data.pagination || data.pagination.requestComplete !== false)) {
        monthCache.set(key, { data: data, expiresAt: Date.now() + MONTH_CACHE_TTL });
      }
      return data;
    })();
    monthRequests.set(requestKey, request);
    var clearPending = function () {
      if (monthRequests.get(requestKey) === request) monthRequests.delete(requestKey);
    };
    request.then(clearPending, clearPending);
    return request;
  }

  function applyMonthData(data, append) {
    state.providerConfigured = data.providerConfigured !== false;
    state.today = data.today || todayInTz(state.timezone);
    state.attribution = data.attribution || state.attribution;
    var incoming = Array.isArray(data.items) ? data.items : [];
    state.items = append && state.items.length
      ? dedupeCalendarItems(state.items.concat(incoming))
      : incoming;
    state.pagination = data.pagination || null;
    if (state.pagination && Number(state.pagination.page)) state.page = Number(state.pagination.page);
    if (data.pagination && data.pagination.requestComplete === false) {
      state.error = 'Some release pages could not be loaded. Retry to load them again.';
    }
    if (!data.ok && !state.providerConfigured) {
      state.error = data.message || 'Release calendar provider (TMDB) is not configured.';
    }
  }

  async function fetchMonthData(force, options) {
    options = options || {};
    if (!state.month) state.month = todayInTz(state.timezone).slice(0, 7);
    var append = options.append === true;
    var page = Math.max(1, Math.floor(Number(options.page || (append ? state.page : 1)) || 1));
    var qs = new URLSearchParams({
      action: 'calendar',
      month: state.month,
      type: state.type,
      region: state.region,
      lang: state.lang,
      tz: state.timezone,
      ...calendarFilterQuery()
    });
    if (page > 1) qs.set('page', String(page));
    var cached = freshMonthCache(qs, force);
    var mySeq = ++state.seq;
    state.error = '';
    state.searchHits = null; // month/type/region refetch exits global-search mode
    state.searchQuery = '';
    state.searchPagination = null;
    state.searchPage = 1;
    state.page = page;
    if (!append && !cached) {
      state.items = [];
      state.pagination = null;
    }
    state.loading = !cached && !append;
    state.loadingMore = !cached && append;
    if (cached) {
      applyMonthData(cached, append);
      state.loading = false;
      state.loadingMore = false;
      renderCalendarShell();
      return cached;
    }
    renderCalendarShell();

    try {
      var data = await requestMonthData(qs, force);
      if (mySeq !== state.seq) return data;
      applyMonthData(data, append);
      return data;
    } catch (err) {
      if (mySeq !== state.seq) return;
      state.error = 'Could not load release calendar data right now. Please retry.';
      if (!append) {
        state.items = [];
        state.pagination = null;
      }
    } finally {
      if (mySeq === state.seq) {
        state.loading = false;
        state.loadingMore = false;
        renderCalendarShell();
      }
    }
  }

  function fetchGlobalSearch(q, options) {
    options = options || {};
    var append = options.append === true;
    var page = Math.max(1, Math.floor(Number(options.page || (append ? state.searchPage : 1)) || 1));
    if (!append) {
      state.searchQuery = q;
      state.searchHits = [];
      state.searchPagination = null;
      state.searchPage = 1;
    } else if (!Array.isArray(state.searchHits)) {
      state.searchHits = [];
    }
    var mySeq = ++state.seq;
    state.loading = !append;
    state.loadingMore = append;
    state.error = '';
    var qs = new URLSearchParams({ action: 'search', q: q, type: state.type, region: state.region, lang: state.lang, tz: state.timezone, ...calendarFilterQuery() });
    if (page > 1) qs.set('page', String(page));
    if (options.refresh) qs.set('refresh', '1');
    renderCalendarShell();
    fetch(api('/api/releases?' + qs.toString()))
      .then(function (resp) { if (!resp.ok) throw new Error('HTTP ' + resp.status); return resp.json(); })
      .then(function (data) {
        if (mySeq !== state.seq) return;
        var incoming = Array.isArray(data.items) ? data.items : [];
        var previous = Array.isArray(state.searchHits) ? state.searchHits : [];
        state.searchHits = append && previous.length
          ? dedupeCalendarItems(previous.concat(incoming))
          : incoming;
        state.searchPagination = data.pagination || null;
        if (state.searchPagination && Number(state.searchPagination.page)) state.searchPage = Number(state.searchPagination.page);
        if (data.pagination && data.pagination.requestComplete === false) {
          state.error = 'Some search pages could not be loaded. Retry to load them again.';
        }
      })
      .catch(function () {
        if (mySeq !== state.seq) return;
        if (!append) {
          // Keep the existing month-scoped local filtering fallback.
          state.searchHits = null;
          state.searchPagination = null;
        } else {
          // Preserve loaded hits and make the failed page explicitly retryable.
          state.searchPagination = state.searchPagination || {};
          state.searchPagination.page = page;
          state.searchPagination.hasMore = true;
          state.searchPagination.nextPage = page;
          state.searchPagination.requestComplete = false;
        }
        state.error = 'Could not search releases right now. Please retry.';
      })
      .then(function () {
        if (mySeq !== state.seq) return;
        state.loading = false;
        state.loadingMore = false;
        renderCalendarShell();
        var el = doc.getElementById('calSearchInput');
        if (el && state.search) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
      });
  }

  function renderAgendaHtml(items, reminders) {
    if (!items.length) {
      return '<div class="mc-cal-empty"><i class="fas fa-calendar-xmark"></i><p>No verified releases match your filters for ' + esc(formatMonthLabel(state.month)) + '.</p><span class="mc-cal-sub">Try switching month, clearing filters, or selecting International (all regions).</span></div>';
    }

    var groups = [];
    var byDate = {};
    items.forEach(function (item) {
      var key = item.releaseDate || 'TBA';
      if (!byDate[key]) { byDate[key] = []; groups.push(key); }
      byDate[key].push(item);
    });

    return groups.map(function (dateKey) {
      var isToday = dateKey === state.today;
      var heading = formatDateHeading(dateKey);
      var count = byDate[dateKey].length;
      return (
        '<div class="mc-cal-day-group">' +
          '<h3 class="mc-cal-day-heading">' +
            '<span class="mc-cal-day-label"><i class="far fa-calendar"></i> ' + esc(heading) + (isToday ? ' <span class="mc-today-chip">TODAY</span>' : '') + '</span>' +
            '<span class="mc-cal-count">' + count + (count === 1 ? ' title' : ' titles') + '</span>' +
          '</h3>' +
          '<div class="mc-cal-cards">' +
            byDate[dateKey].map(function (item) {
              var hasRem = Boolean(reminders[item.id]);
              var posterUrl = safePosterUrl(item.poster);
              var posterHtml = posterUrl
                ? '<div class="mc-cal-poster-wrap"><img class="mc-cal-poster" src="' + esc(posterUrl) + '" alt="' + esc(item.title) + ' poster" width="300" height="450" loading="lazy" decoding="async" onerror="this.parentNode.classList.add(\'no-img\');this.remove()"></div>'
                : '<div class="mc-cal-poster-wrap no-img"><i class="fas fa-film"></i></div>';
              return (
                '<article class="mc-cal-item" data-cal-id="' + esc(item.id) + '" tabindex="0" role="button" aria-label="' + esc(item.title + ' — ' + item.statusLabel) + '">' +
                  posterHtml +
                  '<div class="mc-cal-body">' +
                    '<div class="mc-cal-badges">' +
                      '<span class="mc-badge ' + statusBadgeClass(item.status) + '">' + esc(item.statusLabel) + '</span>' +
                      '<span class="mc-badge mc-badge-kind">' + esc(item.type === 'episode' ? (item.episodeCode || 'EPISODE') : item.type.toUpperCase()) + '</span>' +
                      (item.isAdminOverride ? '<span class="mc-badge mc-badge-admin">Admin Verified</span>' : '') +
                      (item.rating ? '<span class="mc-badge mc-badge-rating">★ ' + esc(item.rating) + '</span>' : '') +
                    '</div>' +
                    '<h4 class="mc-cal-item-title">' + esc(item.title) + '</h4>' +
                    '<div class="mc-cal-meta">' +
                      esc(item.releaseType || 'Release') +
                      (item.region ? ' • ' + esc(item.region) : '') +
                      (item.language ? ' • ' + esc(item.language.toUpperCase()) : '') +
                      (item.showCountdown && item.countdownText ? ' • <strong class="mc-countdown-hi">' + esc(item.countdownText) + '</strong>' : '') +
                    '</div>' +
                    (item.overview ? '<p class="mc-cal-excerpt">' + esc(item.overview) + '</p>' : '') +
                    (item.nextSeasonLabel ? '<div class="mc-cal-season-note"><i class="fas fa-tv"></i> ' + esc(item.nextSeasonLabel) + '</div>' : '') +
                    '<div class="mc-cal-actions">' +
                      '<button type="button" class="mc-cal-btn mc-cal-btn-primary" data-cal-detail="' + esc(item.id) + '"><i class="fas fa-circle-info"></i> Details</button>' +
                      '<button type="button" class="mc-cal-btn' + (hasRem ? ' active' : '') + '" data-cal-remind="' + esc(item.id) + '"><i class="far fa-bell"></i> ' + (hasRem ? 'Saved' : 'Remind') + '</button>' +
                      (item.releaseDate ? '<a class="mc-cal-btn" href="' + esc(buildIcsDownloadUrl(item)) + '" download><i class="fas fa-calendar-plus"></i> .ics</a>' : '') +
                    '</div>' +
                  '</div>' +
                '</article>'
              );
            }).join('') +
          '</div>' +
        '</div>'
      );
    }).join('');
  }

  function renderMonthGridHtml(items) {
    var m = String(state.month || '').match(/^(\d{4})-(\d{2})$/);
    if (!m) return '';
    var year = Number(m[1]);
    var month = Number(m[2]);
    var firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
    var daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    var byDay = {};
    items.forEach(function (it) {
      if (!it.releaseDate) return;
      if (!byDay[it.releaseDate]) byDay[it.releaseDate] = [];
      byDay[it.releaseDate].push(it);
    });

    var weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    var cells = weekdays.map(function (w) {
      return '<div class="mc-grid-dow">' + w + '</div>';
    });
    for (var pad = 0; pad < firstDow; pad++) {
      cells.push('<div class="mc-grid-cell empty"></div>');
    }
    for (var day = 1; day <= daysInMonth; day++) {
      var iso = year + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
      var dayItems = byDay[iso] || [];
      var isToday = iso === state.today;
      cells.push(
        '<div class="mc-grid-cell' + (isToday ? ' today' : '') + '">' +
          '<div class="mc-grid-daynum">' + day + (isToday ? ' <span>Today</span>' : '') + '</div>' +
          '<div class="mc-grid-events">' +
            dayItems.slice(0, 3).map(function (it) {
              return '<button type="button" class="mc-grid-pill ' + statusBadgeClass(it.status) + '" data-cal-detail="' + esc(it.id) + '" title="' + esc(it.title + ' — ' + it.statusLabel) + '">' + esc(it.title) + '</button>';
            }).join('') +
            (dayItems.length > 3 ? '<div class="mc-grid-more">+' + (dayItems.length - 3) + ' more</div>' : '') +
          '</div>' +
        '</div>'
      );
    }
    return '<div class="mc-month-grid">' + cells.join('') + '</div>';
  }

  function renderCalendarShell() {
    var root = doc.getElementById('calendarContent');
    if (!root) return;
    if (!state.month) state.month = todayInTz(state.timezone).slice(0, 7);

    var filtered = getFilteredItems();
    var reminders = loadReminders();

    var controlsHtml =
      '<div class="mc-cal-toolbar" role="region" aria-label="Release calendar controls">' +
        '<div class="mc-cal-nav">' +
          '<button type="button" class="mc-cal-btn" id="calPrevMonth" aria-label="Previous month"><i class="fas fa-chevron-left"></i></button>' +
          '<strong class="mc-cal-month-title">' + esc(formatMonthLabel(state.month)) + '</strong>' +
          '<button type="button" class="mc-cal-btn" id="calNextMonth" aria-label="Next month"><i class="fas fa-chevron-right"></i></button>' +
          '<button type="button" class="mc-cal-btn" id="calTodayBtn">Today</button>' +
        '</div>' +
        '<div class="mc-cal-views" role="group" aria-label="Calendar layout">' +
          '<button type="button" class="mc-cal-btn' + (state.view === 'agenda' ? ' active' : '') + '" data-cal-view="agenda"><i class="fas fa-list"></i> Agenda</button>' +
          '<button type="button" class="mc-cal-btn' + (state.view === 'month' ? ' active' : '') + '" data-cal-view="month"><i class="fas fa-table-cells"></i> Month</button>' +
        '</div>' +
      '</div>' +
      '<div class="mc-cal-filters">' +
        '<input type="search" id="calSearchInput" class="mc-cal-input" placeholder="Search any release — all months & coming soon..." value="' + esc(state.search) + '" aria-label="Search calendar titles">' +
        '<select id="calTypeFilter" class="mc-cal-select" aria-label="Filter by content type">' +
          '<option value="all"' + (state.type === 'all' ? ' selected' : '') + '>All Types</option>' +
          '<option value="movie"' + (state.type === 'movie' ? ' selected' : '') + '>Movies</option>' +
          '<option value="series"' + (state.type === 'series' ? ' selected' : '') + '>Series</option>' +
          '<option value="episode"' + (state.type === 'episode' ? ' selected' : '') + '>Episodes</option>' +
        '</select>' +
        '<select id="calNetworkFilter" class="mc-cal-select" aria-label="Filter by network">' +
          '<option value="all"' + (state.network === 'all' ? ' selected' : '') + '>All Networks</option>' +
          calendarOptions('network') +
        '</select>' +
        '<select id="calCompanyFilter" class="mc-cal-select" aria-label="Filter by company">' +
          '<option value="all"' + (state.company === 'all' ? ' selected' : '') + '>All Companies</option>' +
          calendarOptions('company') +
        '</select>' +
        '<select id="calRegionFilter" class="mc-cal-select" aria-label="Filter by region">' +
          '<option value="ALL"' + (state.region === 'ALL' ? ' selected' : '') + '>International (all regions)</option>' +
          '<option value="PK"' + (state.region === 'PK' ? ' selected' : '') + '>Pakistan (PK)</option>' +
          '<option value="IN"' + (state.region === 'IN' ? ' selected' : '') + '>India (IN)</option>' +
          '<option value="US"' + (state.region === 'US' ? ' selected' : '') + '>United States (US)</option>' +
          '<option value="GB"' + (state.region === 'GB' ? ' selected' : '') + '>United Kingdom (GB)</option>' +
        '</select>' +
        '<select id="calLangFilter" class="mc-cal-select" aria-label="Filter by original language">' +
          '<option value="all"' + (state.lang === 'all' ? ' selected' : '') + '>All Languages</option>' +
          '<option value="ur"' + (state.lang === 'ur' ? ' selected' : '') + '>Urdu</option>' +
          '<option value="hi"' + (state.lang === 'hi' ? ' selected' : '') + '>Hindi</option>' +
          '<option value="pa"' + (state.lang === 'pa' ? ' selected' : '') + '>Punjabi</option>' +
          '<option value="en"' + (state.lang === 'en' ? ' selected' : '') + '>English</option>' +
          '<option value="ko"' + (state.lang === 'ko' ? ' selected' : '') + '>Korean</option>' +
          '<option value="tr"' + (state.lang === 'tr' ? ' selected' : '') + '>Turkish</option>' +
        '</select>' +
        '<select id="calStatusFilter" class="mc-cal-select" aria-label="Filter by release status">' +
          '<option value="all"' + (state.status === 'all' ? ' selected' : '') + '>All Statuses</option>' +
          '<option value="upcoming"' + (state.status === 'upcoming' ? ' selected' : '') + '>Upcoming Only</option>' +
          '<option value="released"' + (state.status === 'released' ? ' selected' : '') + '>Released</option>' +
          '<option value="tba"' + (state.status === 'tba' ? ' selected' : '') + '>Date TBA</option>' +
          '<option value="delayed"' + (state.status === 'delayed' ? ' selected' : '') + '>Delayed</option>' +
        '</select>' +
        '<select id="calSortFilter" class="mc-cal-select" aria-label="Sort releases">' +
          '<option value="soonest"' + (state.sort === 'soonest' ? ' selected' : '') + '>Date: Soonest</option>' +
          '<option value="latest"' + (state.sort === 'latest' ? ' selected' : '') + '>Date: Latest</option>' +
          '<option value="rating"' + (state.sort === 'rating' ? ' selected' : '') + '>Highest Rated</option>' +
          '<option value="title"' + (state.sort === 'title' ? ' selected' : '') + '>Title (A–Z)</option>' +
        '</select>' +
        '<select id="calTzFilter" class="mc-cal-select" aria-label="Select timezone">' +
          TIMEZONES.map(function (t) {
            return '<option value="' + esc(t.id) + '"' + (state.timezone === t.id ? ' selected' : '') + '>' + esc(t.label) + '</option>';
          }).join('') +
        '</select>' +
      '</div>' +
      '<div class="mc-cal-notice">' +
        '<i class="fas fa-circle-info"></i> Showing verified date-only release windows in <strong>' + esc(state.timezone) + '</strong> (release times are never invented when the provider supplies a date only). ' + esc(state.attribution) +
      '</div>';
    if (state.searchHits) {
      controlsHtml = controlsHtml.replace(
        /<div class="mc-cal-notice">[\s\S]*?<\/div>/,
        '<div class="mc-cal-notice"><i class="fas fa-magnifying-glass"></i> Global release search for <strong>' +
          esc(state.search.trim()) + '</strong> — ' + state.searchHits.length +
          ' matching titles across all months &amp; coming soon. Clear the box to return to <strong>' +
          esc(formatMonthLabel(state.month)) + '</strong>.</div>'
      );
    }

    var bodyHtml = '';
    var searchMode = Boolean(state.searchQuery);
    var visibleItems = searchMode && state.searchHits ? state.searchHits : state.items;
    var hasItems = visibleItems.length > 0;
    var activePagination = searchMode ? state.searchPagination : state.pagination;
    if (state.loading && !hasItems) {
      bodyHtml = '<div class="mc-cal-loading"><i class="fas fa-spinner fa-spin"></i> Loading verified release schedule...</div>';
    } else if (state.error && !hasItems) {
      bodyHtml = '<div class="mc-cal-empty"><i class="fas fa-triangle-exclamation"></i><p>' + esc(state.error) + '</p><button type="button" class="mc-cal-btn active" id="calRetryBtn">' + (searchMode ? 'Retry search' : 'Retry') + '</button></div>';
    } else {
      if (state.error) {
        bodyHtml += '<div class="mc-cal-notice"><i class="fas fa-triangle-exclamation"></i> ' + esc(state.error) + ' <button type="button" class="mc-cal-btn active" id="calRetryBtn">' + (searchMode ? 'Retry search' : 'Retry') + '</button></div>';
      }
      bodyHtml += state.view === 'month' ? renderMonthGridHtml(filtered) : renderAgendaHtml(filtered, reminders);
      if (activePagination && activePagination.hasMore) {
        bodyHtml += '<div style="text-align:center;padding:16px"><button type="button" class="mc-cal-btn active" id="calLoadMoreBtn"' + (state.loadingMore ? ' disabled aria-busy="true"' : '') + '>' +
          (state.loadingMore ? 'Loading more releases…' : 'Load more releases') + '</button></div>';
      }
    }

    root.innerHTML = controlsHtml + '<div class="mc-cal-results">' + bodyHtml + '</div>';
    bindCalendarEvents(filtered);
  }

  function bindCalendarEvents(filtered) {
    var byId = {};
    filtered.forEach(function (it) { byId[it.id] = it; });

    var prev = doc.getElementById('calPrevMonth');
    var next = doc.getElementById('calNextMonth');
    var todayBtn = doc.getElementById('calTodayBtn');
    var retryBtn = doc.getElementById('calRetryBtn');
    var loadMoreBtn = doc.getElementById('calLoadMoreBtn');

    if (prev) prev.onclick = function () { state.month = shiftMonth(state.month, -1); fetchMonthData(); };
    if (next) next.onclick = function () { state.month = shiftMonth(state.month, 1); fetchMonthData(); };
    if (todayBtn) todayBtn.onclick = function () { state.month = todayInTz(state.timezone).slice(0, 7); fetchMonthData(); };
    if (retryBtn) retryBtn.onclick = function () {
      if (state.searchQuery) {
        var searchRetryPage = state.searchPage || 1;
        fetchGlobalSearch(state.searchQuery, {
          page: searchRetryPage,
          append: (state.searchHits || []).length > 0 && searchRetryPage > 1,
          refresh: true
        });
      } else {
        var monthRetryPage = state.page || 1;
        fetchMonthData(true, { page: monthRetryPage, append: state.items.length > 0 && monthRetryPage > 1 });
      }
    };
    if (loadMoreBtn) loadMoreBtn.onclick = function () {
      if (state.searchQuery) {
        var searchNextPage = state.searchPagination && state.searchPagination.nextPage;
        if (searchNextPage) fetchGlobalSearch(state.searchQuery, { page: searchNextPage, append: true });
        else fetchGlobalSearch(state.searchQuery, { page: state.searchPage || 1, append: (state.searchHits || []).length > 0 && (state.searchPage || 1) > 1, refresh: true });
      } else {
        var nextPage = state.pagination && state.pagination.nextPage;
        if (nextPage) fetchMonthData(false, { page: nextPage, append: true });
        else {
          var retryPage = state.page || 1;
          fetchMonthData(true, { page: retryPage, append: state.items.length > 0 && retryPage > 1 });
        }
      }
    };

    doc.querySelectorAll('[data-cal-view]').forEach(function (btn) {
      btn.onclick = function () { state.view = btn.dataset.calView; renderCalendarShell(); };
    });

    var searchEl = doc.getElementById('calSearchInput');
    if (searchEl) {
      searchEl.oninput = function () {
        state.search = searchEl.value;
        var q = state.search.trim();
        if (state._searchTimer) clearTimeout(state._searchTimer);
        if (q.length >= 2) {
          state._searchTimer = setTimeout(function () { fetchGlobalSearch(q); }, 450);
        } else {
          state.searchHits = null;
          state.searchQuery = '';
          state.searchPagination = null;
          state.searchPage = 1;
          state.loadingMore = false;
        }
        renderCalendarShell();
        var refocused = doc.getElementById('calSearchInput');
        if (refocused) { refocused.focus(); refocused.setSelectionRange(refocused.value.length, refocused.value.length); }
      };
    }

    var bindSelect = function (id, key, refetch) {
      var el = doc.getElementById(id);
      if (!el) return;
      el.onchange = function () {
        state[key] = el.value;
        if (key === 'timezone') {
          try { if (win.localStorage) win.localStorage.setItem(TZ_STORAGE_KEY, el.value); } catch (_) {}
        }
        if (refetch) fetchMonthData();
        else renderCalendarShell();
      };
    };
    bindSelect('calTypeFilter', 'type', true);
    bindSelect('calNetworkFilter', 'network', true);
    bindSelect('calCompanyFilter', 'company', true);
    bindSelect('calRegionFilter', 'region', true);
    bindSelect('calLangFilter', 'lang', true);
    bindSelect('calTzFilter', 'timezone', true);
    bindSelect('calStatusFilter', 'status', false);
    bindSelect('calSortFilter', 'sort', false);

    doc.querySelectorAll('[data-cal-remind]').forEach(function (btn) {
      btn.onclick = function (ev) {
        ev.stopPropagation();
        var item = byId[btn.dataset.calRemind];
        if (item) { toggleReminder(item); renderCalendarShell(); }
      };
    });

    doc.querySelectorAll('[data-cal-detail]').forEach(function (btn) {
      btn.onclick = function (ev) {
        ev.stopPropagation();
        var item = byId[btn.dataset.calDetail];
        if (item) openReleaseDetailModal(item);
      };
    });

    doc.querySelectorAll('.mc-cal-item[data-cal-id]').forEach(function (card) {
      var open = function () {
        var item = byId[card.dataset.calId];
        if (item) openReleaseDetailModal(item);
      };
      card.onclick = open;
      card.onkeydown = function (ev) {
        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); open(); }
      };
    });
  }

  async function openReleaseDetailModal(summaryItem) {
    var modal = doc.getElementById('mcReleaseDetailModal');
    if (!modal) {
      modal = doc.createElement('div');
      modal.id = 'mcReleaseDetailModal';
      modal.className = 'mc-modal-backdrop';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-label', 'Release details');
      doc.body.appendChild(modal);
    }
    modal.style.display = 'flex';
    modal.innerHTML =
      '<div class="mc-modal-sheet">' +
        '<button type="button" class="mc-modal-close" id="mcCloseRelModal" aria-label="Close release details"><i class="fas fa-times"></i></button>' +
        '<div class="mc-cal-loading"><i class="fas fa-spinner fa-spin"></i> Loading verified release &amp; season details...</div>' +
      '</div>';

    var closeModal = function () { modal.style.display = 'none'; modal.innerHTML = ''; };
    modal.onclick = function (e) { if (e.target === modal) closeModal(); };
    var closeBtn = doc.getElementById('mcCloseRelModal');
    if (closeBtn) closeBtn.onclick = closeModal;

    var episodeSummary = null;
    if (summaryItem && summaryItem.type === 'episode') {
      episodeSummary = Object.assign({}, summaryItem);
      var summaryCoordinates = calEpisodeCoordinates(episodeSummary);
      episodeSummary.season = summaryCoordinates.season || episodeSummary.season || 1;
      episodeSummary.episode = summaryCoordinates.episode || episodeSummary.episode || 1;
      episodeSummary.episodeCode = summaryCoordinates.code || episodeSummary.episodeCode || '';
    }
    var item = episodeSummary || summaryItem;
    if (summaryItem.tmdbId || summaryItem.imdbId) {
      try {
        var qs = new URLSearchParams({
          action: 'detail',
          type: summaryItem.type === 'series' || summaryItem.type === 'episode' ? 'series' : 'movie',
          id: String(summaryItem.tmdbId || summaryItem.imdbId),
          region: state.region === 'ALL' ? 'PK' : state.region,
          tz: state.timezone
        });
        var resp = await fetch(api('/api/releases?' + qs.toString()));
        if (resp.ok) {
          var data = await resp.json();
          if (data.ok && data.item) {
            if (episodeSummary) {
              var detailItem = data.item;
              item = Object.assign({}, detailItem, episodeSummary, {
                schedule: episodeSummary.schedule || detailItem.schedule,
                windows: episodeSummary.windows || detailItem.windows,
                watchProviders: episodeSummary.watchProviders || detailItem.watchProviders,
                trailers: episodeSummary.trailers || detailItem.trailers
              });
            } else {
              item = data.item;
            }
          }
        }
      } catch (_) {}
    }
    if (item && item.type === 'episode') {
      var playerCoordinates = calEpisodeCoordinates(item);
      item.season = playerCoordinates.season || item.season || 1;
      item.episode = playerCoordinates.episode || item.episode || 1;
      item.episodeCode = playerCoordinates.code || item.episodeCode || '';
    }

    var windowsHtml = '';
    if (item.windows) {
      var wRows = [];
      if (item.windows.regionalTheatrical) wRows.push('<li><strong>Theatrical (' + esc(item.windows.regionalTheatrical.region) + '):</strong> ' + esc(item.windows.regionalTheatrical.date) + '</li>');
      if (item.windows.regionalDigital) wRows.push('<li><strong>Digital / Streaming (' + esc(item.windows.regionalDigital.region) + '):</strong> ' + esc(item.windows.regionalDigital.date) + '</li>');
      if (item.windows.globalTheatrical) wRows.push('<li><strong>Global Theatrical (' + esc(item.windows.globalTheatrical.region) + '):</strong> ' + esc(item.windows.globalTheatrical.date) + '</li>');
      if (item.windows.globalDigital) wRows.push('<li><strong>Global Digital (' + esc(item.windows.globalDigital.region) + '):</strong> ' + esc(item.windows.globalDigital.date) + '</li>');
      if (wRows.length) {
        windowsHtml = '<div class="mc-rel-block"><h4>Release Windows</h4><ul class="mc-rel-list">' + wRows.join('') + '</ul></div>';
      }
    }

    var seasonsHtml = '';
    if (item.schedule) {
      var sch = item.schedule;
      seasonsHtml =
        '<div class="mc-rel-block">' +
          '<h4>Seasons &amp; Episode Schedule</h4>' +
          '<p class="mc-rel-next-season"><strong>Status:</strong> ' + esc(sch.providerStatus) + ' • ' + esc(sch.nextSeasonState.label) + '</p>' +
          (sch.nextEpisode ? '<p class="mc-rel-next-ep"><strong>Next Confirmed Episode:</strong> ' + esc(sch.nextEpisode.code + ' — ' + sch.nextEpisode.name + ' (' + sch.nextEpisode.airDate + ')') + '</p>' : '') +
          (sch.seasons && sch.seasons.length
            ? '<ul class="mc-rel-list">' + sch.seasons.map(function (s) {
                return '<li><strong>' + esc(s.name) + '</strong> (' + s.episodeCount + ' eps) — ' + esc(s.statusLabel) + '</li>';
              }).join('') + '</ul>'
            : '<p class="mc-cal-sub">No season schedule listed by provider.</p>') +
        '</div>';
    }

    var providersHtml = '';
    if (item.watchProviders && (item.watchProviders.flatrate.length || item.watchProviders.rent.length || item.watchProviders.buy.length)) {
      providersHtml =
        '<div class="mc-rel-block">' +
          '<h4>Official Watch Availability</h4>' +
          (item.watchProviders.flatrate.length ? '<p><strong>Stream:</strong> ' + esc(item.watchProviders.flatrate.join(', ')) + '</p>' : '') +
          (item.watchProviders.rent.length ? '<p><strong>Rent:</strong> ' + esc(item.watchProviders.rent.join(', ')) + '</p>' : '') +
          (item.watchProviders.buy.length ? '<p><strong>Buy:</strong> ' + esc(item.watchProviders.buy.join(', ')) + '</p>' : '') +
          '<p class="mc-cal-sub">' + esc(item.watchProviders.attribution) + '</p>' +
        '</div>';
    }

    var trailerHtml = '';
    if (item.trailers && item.trailers.length) {
      var tr = item.trailers[0];
      trailerHtml =
        '<div class="mc-rel-block">' +
          '<h4>Official Trailer (' + esc(tr.name) + ')</h4>' +
          '<div class="mc-trailer-frame"><iframe src="https://www.youtube-nocookie.com/embed/' + esc(tr.key) + '?rel=0" title="' + esc(tr.name) + '" allow="fullscreen" loading="lazy"></iframe></div>' +
        '</div>';
    }

    var canPlay = item.status === 'released' && (item.imdbId || item.tmdbId);
    var reminders = loadReminders();
    var hasRem = Boolean(reminders[item.id]);
    var posterUrl = safePosterUrl(item.poster);

    modal.innerHTML =
      '<div class="mc-modal-sheet">' +
        '<button type="button" class="mc-modal-close" id="mcCloseRelModal" aria-label="Close release details"><i class="fas fa-times"></i></button>' +
        '<div class="mc-rel-hero">' +
          (posterUrl ? '<img class="mc-rel-poster" src="' + esc(posterUrl) + '" alt="' + esc(item.title) + ' poster">' : '') +
          '<div class="mc-rel-head">' +
            '<div class="mc-cal-badges">' +
              '<span class="mc-badge ' + statusBadgeClass(item.status) + '">' + esc(item.statusLabel) + '</span>' +
              (item.isAdminOverride ? '<span class="mc-badge mc-badge-admin">Admin Verified Override</span>' : '<span class="mc-badge mc-badge-kind">Source: ' + esc(item.source || 'TMDB') + '</span>') +
              (item.rating ? '<span class="mc-badge mc-badge-rating">★ ' + esc(item.rating) + '</span>' : '') +
            '</div>' +
            '<h3>' + esc(item.title) + '</h3>' +
            (item.showCountdown && item.countdownText ? '<p class="mc-rel-countdown"><i class="far fa-clock"></i> ' + esc(item.countdownText) + ' (' + esc(state.timezone) + ', date-only)</p>' : '') +
            '<p class="mc-rel-overview">' + esc(item.overview || 'No overview provided by metadata source.') + '</p>' +
            '<div class="mc-cal-meta">' +
              (item.genres && item.genres.length ? esc(item.genres.join(' • ')) + ' • ' : '') +
              (item.originalLanguage ? 'Language: ' + esc(item.originalLanguage.toUpperCase()) : '') +
            '</div>' +
            '<div class="mc-cal-actions" style="margin-top:12px">' +
              (canPlay ? '<button type="button" class="mc-cal-btn active" id="mcRelOpenPlayer"><i class="fas fa-play"></i> Open Player</button>' : '') +
              '<button type="button" class="mc-cal-btn" id="mcRelRemindBtn"><i class="far fa-bell"></i> ' + (hasRem ? 'Remove Reminder' : 'Save Local Reminder') + '</button>' +
              (item.releaseDate ? '<a class="mc-cal-btn" href="' + esc(buildIcsDownloadUrl(item)) + '" download><i class="fas fa-calendar-plus"></i> Export .ics</a>' : '') +
            '</div>' +
            (item.isAdminOverride && item.sourceUrl ? '<p class="mc-cal-sub" style="margin-top:8px">Admin verification source: <a href="' + esc(item.sourceUrl) + '" target="_blank" rel="noopener noreferrer" style="color:#d4af37">' + esc(item.sourceUrl) + '</a></p>' : '') +
          '</div>' +
        '</div>' +
        windowsHtml +
        seasonsHtml +
        providersHtml +
        trailerHtml +
        '<p class="mc-cal-sub" style="margin-top:14px">Reminder note: Browser reminders are saved to this device/account only; background push notifications require a configured push backend. Use Export .ics for calendar alerts. ' + esc(state.attribution) + '</p>' +
      '</div>';

    var cBtn = doc.getElementById('mcCloseRelModal');
    if (cBtn) cBtn.onclick = closeModal;
    var rBtn = doc.getElementById('mcRelRemindBtn');
    if (rBtn) {
      rBtn.onclick = function () {
        var added = toggleReminder(item);
        rBtn.innerHTML = '<i class="far fa-bell"></i> ' + (added ? 'Remove Reminder' : 'Save Local Reminder');
      };
    }
    var pBtn = doc.getElementById('mcRelOpenPlayer');
    if (pBtn && typeof win.openPlayer === 'function') {
      pBtn.onclick = function () {
        closeModal();
        win.openPlayer(Object.assign({}, item, {
          id: item.imdbId || item.id || ('tmdb-' + item.tmdbId),
          tmdbId: item.tmdbId,
          type: item.type === 'episode' ? 'episode' : item.type === 'series' ? 'series' : 'movie'
        }));
      };
    }
  }

  win.MX_CALENDAR = {
    init: function (opts) {
      if (opts && typeof opts === 'object') {
        if (opts.statusFilter) state.status = opts.statusFilter;
        if (opts.view) state.view = opts.view;
      }
      if (!state.month) state.month = todayInTz(state.timezone).slice(0, 7);
      // init() is called whenever the calendar view opens. Let the month
      // request cache handle reuse instead of refetching on every navigation;
      // callers can explicitly request fresh data with { refresh: true }.
      // Reopening an already paginated month resets to page one; it must not
      // silently replace the visible list with only the newest TMDB page.
      // The user can explicitly request more pages with Load more.
      return fetchMonthData(Boolean(opts && opts.refresh));
    },
    setStatusFilter: function (st) {
      state.status = st || 'all';
      if (!state.items.length) fetchMonthData();
      else renderCalendarShell();
    },
    openDetail: openReleaseDetailModal,
    toggleReminder: toggleReminder,
    getTimezone: function () { return state.timezone; },
    buildIcsDownloadUrl: buildIcsDownloadUrl
  };
})(window, document);
