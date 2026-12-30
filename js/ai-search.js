/* Mizanflix Cinema — AI Search & AI Explain (Google Gemini)
 * ---------------------------------------------------------------------------
 * A full-screen, conversational search surface plus a spoiler-free explainer.
 *
 * Flow: the visitor types a natural-language request -> /api/seo-verify?mode=ai
 * turns it into a structured search plan (type, genres, era, keywords and real
 * title suggestions) -> those suggestions are resolved against the live catalog
 * through the existing API.search() so every result is a real, playable title.
 *
 * Everything degrades gracefully: if the admin has not configured a Gemini key
 * the overlay still opens and explains exactly what to do, and the rest of the
 * app is untouched.
 * ---------------------------------------------------------------------------
 */
(function (win, doc) {
  'use strict';

  var ENDPOINT = '/api/seo-verify?mode=ai';
  var state = {
    open: false, busy: false, lastFocus: null, seq: 0, explainSeq: 0,
    status: null, statusSeq: 0, items: new Map()
  };

  function matcher() { return win.MXCatalogMatch || null; }

  function suggestionsFrom(ai) {
    var m = matcher();
    var raw = ai && Array.isArray(ai.suggestionDetails) && ai.suggestionDetails.length
      ? ai.suggestionDetails
      : (ai && Array.isArray(ai.suggestions) ? ai.suggestions : []);
    var fallback = ai && ai.intent && ai.intent.type === 'series' ? 'series' : 'movie';
    return raw.map(function (value) {
      return m ? m.suggestion(value, fallback) : (typeof value === 'string' ? { title: value, year: null, type: fallback } : value);
    }).filter(function (value) { return value && value.title; }).slice(0, 8);
  }

  function api() {
    try {
      if (win.MX_API) return win.MX_API(ENDPOINT);
    } catch (_) {}
    return ENDPOINT;
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function $(id) { return doc.getElementById(id); }

  function isSearchDisabled(status) {
    return !!(status && (status.enabled === false || status.allowSearch === false));
  }

  function isExplainDisabled(status) {
    return !!(status && (status.enabled === false || status.allowExplain === false));
  }

  function applyStatus(status) {
    state.status = status && typeof status === 'object' ? status : null;
    var searchOff = isSearchDisabled(state.status);
    var explainOff = isExplainDisabled(state.status);
    doc.documentElement.classList.toggle('mx-ai-search-disabled', searchOff);
    doc.documentElement.classList.toggle('mx-ai-explain-disabled', explainOff);
    var hint = $('mxAiInlineHint');
    if (hint) hint.hidden = searchOff;
    if (searchOff && state.open) close();
    if (explainOff && $('mxAiExplain') && !$('mxAiExplain').hidden) closeExplain();
    if (state.open && !state.busy) renderIdle();
  }

  /* ------------------------------------------------------------------ */
  /* Markup                                                              */
  /* ------------------------------------------------------------------ */

  var SUGGESTIONS = [
    'mind-bending sci-fi like Interstellar',
    'best Pakistani dramas on Netflix',
    'feel-good comedy under 2 hours',
    'dark crime thriller 2020 onwards',
    'aamir khan ki best movies',
    'animated movies for kids'
  ];

  function markup() {
    return '' +
    '<div class="mxai-overlay" id="mxAiOverlay" hidden>' +
      '<div class="mxai-aurora" aria-hidden="true"></div>' +
      '<div class="mxai-shell" role="dialog" aria-modal="true" aria-label="Mizanflix AI Search">' +
        '<header class="mxai-head">' +
          '<div class="mxai-brand">' +
            '<span class="mxai-orb" aria-hidden="true"><i class="fas fa-wand-magic-sparkles"></i></span>' +
            '<div class="mxai-brand-text">' +
              '<div class="mxai-title">Mizanflix AI</div>' +
              '<div class="mxai-sub" id="mxAiSub">Ask in your own words — Urdu, Roman Urdu or English</div>' +
            '</div>' +
          '</div>' +
          '<div class="mxai-head-actions">' +
            '<button type="button" class="mxai-icon-btn" id="mxAiFullBtn" title="Toggle full screen" aria-label="Toggle full screen"><i class="fas fa-expand"></i></button>' +
            '<button type="button" class="mxai-icon-btn" id="mxAiCloseBtn" title="Close (Esc)" aria-label="Close AI search"><i class="fas fa-xmark"></i></button>' +
          '</div>' +
        '</header>' +

        '<div class="mxai-searchbar">' +
          '<i class="fas fa-wand-magic-sparkles mxai-search-icon" aria-hidden="true"></i>' +
          '<input type="text" id="mxAiInput" autocomplete="off" spellcheck="false" ' +
            'placeholder="e.g. mind-bending sci-fi like Interstellar, or aamir khan ki best movies" ' +
            'aria-label="Ask Mizanflix AI">' +
          '<button type="button" class="mxai-go" id="mxAiGoBtn"><span>Ask AI</span><i class="fas fa-arrow-right"></i></button>' +
        '</div>' +

        '<div class="mxai-chips" id="mxAiChips" role="toolbar" aria-label="Example questions"></div>' +
        '<div class="mxai-body" id="mxAiBody"></div>' +

        '<footer class="mxai-foot">' +
          '<span class="mxai-powered"><i class="fas fa-bolt"></i> Powered by Google Gemini · answers are AI-generated</span>' +
          '<span class="mxai-foot-spacer"></span>' +
          '<span class="mxai-kbd"><kbd>Esc</kbd> close</span>' +
        '</footer>' +
      '</div>' +
    '</div>' +

    '<div class="mxai-explain" id="mxAiExplain" hidden>' +
      '<div class="mxai-explain-card" role="dialog" aria-modal="true" aria-labelledby="mxAiExplainTitle">' +
        '<header class="mxai-explain-head">' +
          '<div class="mxai-explain-ident">' +
            '<span class="mxai-orb sm" aria-hidden="true"><i class="fas fa-wand-magic-sparkles"></i></span>' +
            '<div>' +
              '<div class="mxai-explain-title" id="mxAiExplainTitle">AI Explain</div>' +
              '<div class="mxai-explain-sub" id="mxAiExplainSub"></div>' +
            '</div>' +
          '</div>' +
          '<button type="button" class="mxai-icon-btn" id="mxAiExplainClose" aria-label="Close"><i class="fas fa-xmark"></i></button>' +
        '</header>' +
        '<div class="mxai-explain-body" id="mxAiExplainBody"></div>' +
      '</div>' +
    '</div>' +

    '<button type="button" class="mxai-fab" id="mxAiFab" title="Mizanflix AI Search (Ctrl+Shift+K)" aria-label="Open Mizanflix AI Search">' +
      '<i class="fas fa-wand-magic-sparkles"></i><span>AI</span>' +
    '</button>';
  }

  /* ------------------------------------------------------------------ */
  /* Open / close                                                        */
  /* ------------------------------------------------------------------ */

  function open(seed) {
    if (isSearchDisabled(state.status)) {
      applyStatus(state.status);
      return;
    }
    if (state.open) {
      if (seed != null) { $('mxAiInput').value = seed; run(); }
      $('mxAiInput').focus();
      return;
    }
    state.open = true;
    state.lastFocus = doc.activeElement;
    var ov = $('mxAiOverlay');
    ov.hidden = false;
    void ov.offsetWidth;
    ov.classList.add('open');
    doc.body.classList.add('no-scroll');
    var input = $('mxAiInput');
    if (seed != null) input.value = seed;
    input.focus();
    if (seed) { input.select(); run(); }
    else { renderIdle(); input.select(); }
    if (!state.status) checkStatus();
    if (win.MX_SFX) win.MX_SFX.play('click');
  }

  function close() {
    if (!state.open) return;
    state.open = false;
    state.seq += 1;
    state.busy = false;
    var ov = $('mxAiOverlay');
    ov.classList.remove('open');
    doc.body.classList.remove('no-scroll');
    setTimeout(function () { if (!state.open) ov.hidden = true; }, 220);
    try {
      var p = state.lastFocus;
      if (p && p.focus) p.focus();
    } catch (_) {}
  }

  function openExplain(payload) {
    payload = payload || {};
    if (!payload.title) return Promise.resolve();
    var seq = ++state.explainSeq;
    /* Always refresh public settings before opening Explain. This covers an
       admin switching allowExplain off without requiring a page reload. */
    return checkStatus().then(function (status) {
      if (seq !== state.explainSeq) return;
      if (isExplainDisabled(status)) { applyStatus(status); return; }
      var el = $('mxAiExplain');
      $('mxAiExplainTitle').textContent = 'AI Explain';
      $('mxAiExplainSub').textContent = [payload.title, payload.year].filter(Boolean).join(' · ');
      $('mxAiExplainBody').innerHTML = loadingHtml('Reading the story…');
      el.hidden = false;
      void el.offsetWidth;
      el.classList.add('open');
      doc.body.classList.add('no-scroll');
      explain(payload, seq);
    });
  }

  function closeExplain() {
    state.explainSeq += 1;
    var el = $('mxAiExplain');
    el.classList.remove('open');
    doc.body.classList.remove('no-scroll');
    setTimeout(function () { if (!el.classList.contains('open')) el.hidden = true; }, 200);
  }

  /* ------------------------------------------------------------------ */
  /* Rendering                                                           */
  /* ------------------------------------------------------------------ */

  function loadingHtml(msg) {
    return '<div class="mxai-loading"><div class="mxai-dots"><span></span><span></span><span></span></div>' +
      '<p>' + esc(msg) + '</p></div>';
  }

  function renderIdle() {
    var body = $('mxAiBody');
    if (!body) return;
    if (isSearchDisabled(state.status)) {
      body.innerHTML = '<div class="mxai-notice"><div class="mxai-notice-icon"><i class="fas fa-eye-slash"></i></div>' +
        '<h3>AI Search is switched off</h3><p>Please use the normal catalog search instead.</p></div>';
      return;
    }
    if (state.status && state.status.configured === false) {
      body.innerHTML =
        '<div class="mxai-notice">' +
          '<div class="mxai-notice-icon"><i class="fas fa-key"></i></div>' +
          '<h3>AI is not connected yet</h3>' +
          '<p>Mizanflix AI needs a Google Gemini API key. The site owner can add one in the ' +
          '<strong>Admin Control Room &rarr; AI Studio</strong> — it is stored server-side and never exposed.</p>' +
        '</div>';
      return;
    }
    body.innerHTML =
      '<div class="mxai-idle">' +
        '<div class="mxai-idle-badge"><i class="fas fa-wand-magic-sparkles"></i> Ask anything about movies &amp; series</div>' +
        '<div class="mxai-idle-grid">' +
          '<div class="mxai-idle-card"><i class="fas fa-comments"></i><strong>Describe a vibe</strong><span>"something cosy and funny for a Sunday"</span></div>' +
          '<div class="mxai-idle-card"><i class="fas fa-language"></i><strong>Any language</strong><span>Urdu, Roman Urdu, Hindi or English</span></div>' +
          '<div class="mxai-idle-card"><i class="fas fa-clapperboard"></i><strong>Real titles only</strong><span>Every result is a playable movie or series</span></div>' +
          '<div class="mxai-idle-card"><i class="fas fa-circle-info"></i><strong>Spoiler-free explain</strong><span>Ask "explain" on any title for a clean summary</span></div>' +
        '</div>' +
      '</div>';
  }

  function renderChips() {
    var el = $('mxAiChips');
    if (!el) return;
    el.innerHTML = SUGGESTIONS.map(function (s) {
      return '<button type="button" class="mxai-chip" data-mxai-q="' + esc(s) + '">' + esc(s) + '</button>';
    }).join('');
  }

  function intentPills(intent) {
    if (!intent) return '';
    var pills = [];
    if (intent.type && intent.type !== 'mixed') pills.push(intent.type === 'series' ? 'Web Series' : 'Movies');
    (intent.genres || []).slice(0, 3).forEach(function (g) { pills.push(g); });
    if (intent.mood) pills.push(intent.mood);
    if (intent.yearMin || intent.yearMax) {
      pills.push((intent.yearMin || '…') + '–' + (intent.yearMax || '…'));
    }
    if (!pills.length) return '';
    return '<div class="mxai-pills">' + pills.map(function (p) {
      return '<span class="mxai-pill">' + esc(p) + '</span>';
    }).join('') + '</div>';
  }

  function resultCard(item) {
    var poster = item.poster || item.backdrop || '';
    var year = item.year || item.release_date || '';
    var type = item.type === 'series' ? 'Series' : 'Movie';
    var m = matcher();
    var key = m ? m.itemKey(item) : (item.id || item.title);
    state.items.set(key, item);
    return '<button type="button" class="mxai-result" data-mxai-key="' + esc(key) + '" ' +
      'data-mxai-title="' + esc(item.title) + '" data-mxai-year="' + esc(year) + '" ' +
      'data-mxai-type="' + esc(item.type || 'movie') + '">' +
      '<span class="mxai-result-poster">' + (poster ? '<img src="' + esc(poster) + '" alt="" loading="lazy">' : '<i class="fas fa-film"></i>') + '</span>' +
      '<span class="mxai-result-text"><strong>' + esc(item.title) + '</strong>' +
        '<span>' + esc(type) + (year ? ' · ' + esc(String(year).slice(0, 4)) : '') + '</span></span>' +
      '<span class="mxai-result-play"><i class="fas fa-play"></i></span>' +
    '</button>';
  }

  function errorHtml(err, query, detail) {
    var msg = 'Something went wrong reaching the AI.';
    var hint = 'Please try again in a moment.';
    if (err === 'no_key') {
      msg = 'AI is not connected yet.';
      hint = 'The site owner needs to add a Google Gemini key in Admin Control Room → AI Studio.';
    } else if (err === 'rate_limited') {
      msg = 'Too many questions at once.';
      hint = 'Give it a few seconds and ask again.';
    } else if (err === 'ai_disabled') {
      msg = 'AI search is switched off right now.';
      hint = 'Please try the normal search instead.';
    } else if (err === 'search_disabled') {
      msg = 'AI Search is switched off right now.';
      hint = 'Please use the normal catalog search instead.';
    } else if (err === 'explain_disabled') {
      msg = 'AI Explain is switched off right now.';
      hint = 'The site owner has disabled title explanations.';
    } else if (err === 'empty_query') {
      msg = 'Ask me something first.';
      hint = 'Try: "mind-bending sci-fi like Interstellar".';
    } else if (err === 'ai_auth') {
      msg = 'Google rejected the API key.';
      hint = 'The site owner needs to paste a fresh Gemini key in Admin Control Room → AI Studio, then press Test Connection.';
    } else if (err === 'ai_quota') {
      msg = 'The free Gemini quota is used up for now.';
      hint = 'Free tier resets daily — try again later, or switch to a lighter model in AI Studio.';
    } else if (err === 'ai_model') {
      msg = 'That Gemini model is not available.';
      hint = 'The site owner should pick another model in Admin Control Room → AI Studio.';
    } else if (err === 'ai_incomplete' || err === 'ai_empty') {
      msg = 'The AI response was incomplete.';
      hint = 'Please ask again in a moment, or use normal search.';
    } else if (err === 'ai_blocked') {
      msg = 'This request could not be answered safely.';
      hint = 'Please try a different movie or series request.';
    }
    /* Google's own wording is the fastest way to tell "invalid key" from
       "key restricted to other APIs" from "quota exhausted". */
    if (detail && (err === 'ai_auth' || err === 'ai_error' || err === 'ai_quota' || err === 'ai_model')) {
      hint += ' Google says: "' + String(detail).replace(/\s+/g, ' ').slice(0, 180) + '"';
    }
    return '<div class="mxai-notice error">' +
      '<div class="mxai-notice-icon"><i class="fas fa-triangle-exclamation"></i></div>' +
      '<h3>' + esc(msg) + '</h3><p>' + esc(hint) + '</p>' +
      (query ? '<button type="button" class="mxai-retry" data-mxai-retry="' + esc(query) + '"><i class="fas fa-rotate-right"></i> Try again</button>' : '') +
    '</div>';
  }

  /* ------------------------------------------------------------------ */
  /* API calls                                                           */
  /* ------------------------------------------------------------------ */

  function request(action, params) {
    var qs = Object.keys(params || {}).filter(function (k) { return params[k] != null && params[k] !== ''; })
      .map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]); }).join('&');
    var url = api() + '&action=' + encodeURIComponent(action) + (qs ? '&' + qs : '');
    return fetch(url, { headers: { Accept: 'application/json' }, credentials: 'omit' })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'bad_json' }; }); });
  }

  function checkStatus() {
    var seq = ++state.statusSeq;
    return request('status', {})
      .then(function (j) {
        if (seq !== state.statusSeq) return state.status;
        applyStatus(j && typeof j === 'object' ? j : null);
        return state.status;
      })
      .catch(function () {
        if (seq === state.statusSeq) applyStatus(null);
        return state.status;
      });
  }

  function run() {
    var input = $('mxAiInput');
    var body = $('mxAiBody');
    if (!input || !body) return;
    /* Invalidate before validating the query: clearing the input must also
       cancel the right to paint an older in-flight response. */
    var seq = ++state.seq;
    state.busy = false;
    var q = input.value.trim();
    if (!q) {
      var sub = $('mxAiSub');
      if (sub) sub.textContent = 'Ask in your own words — Urdu, Roman Urdu or English';
      renderIdle();
      return;
    }
    if (isSearchDisabled(state.status)) {
      applyStatus(state.status);
      return;
    }

    state.busy = true;
    body.innerHTML = loadingHtml('Thinking about "' + q + '"…');
    var sub = $('mxAiSub');
    if (sub) sub.textContent = 'Mizanflix AI is searching…';
    if (win.MX_SFX) win.MX_SFX.play('tap');

    request('search', { q: q })
      .then(function (ai) {
        if (seq !== state.seq) return;
        if (isSearchDisabled(state.status)) {
          state.busy = false;
          applyStatus(state.status);
          return;
        }
        if (!ai || !ai.ok) {
          state.busy = false;
          body.innerHTML = errorHtml(ai && ai.error, q, ai && (ai.detail || ai.message));
          if (sub) sub.textContent = 'Ask in your own words — Urdu, Roman Urdu or English';
          return;
        }
        return resolveCatalog(ai, q, seq);
      })
      .catch(function () {
        if (seq !== state.seq) return;
        state.busy = false;
        body.innerHTML = errorHtml('network', q);
        if (sub) sub.textContent = 'Ask in your own words — Urdu, Roman Urdu or English';
      });
  }

  /* Turn AI title suggestions into real catalog items. Never fall back to a
     fuzzy first result: a wrong movie is worse than no result. */
  function resolveCatalog(ai, q, seq) {
    var body = $('mxAiBody');
    var sub = $('mxAiSub');
    var m = matcher();
    var titles = suggestionsFrom(ai);

    if (!titles.length || !m || !win.API || typeof win.API.search !== 'function') {
      state.busy = false;
      body.innerHTML = answerHtml(ai, []);
      if (sub) sub.textContent = 'Ask in your own words — Urdu, Roman Urdu or English';
      return Promise.resolve();
    }

    var jobs = titles.map(function (s) {
      /* { ai: false } is essential: API.search's own fallback would call
         Gemini again while this overlay is verifying its suggestions. */
      return m.resolveSearch(win.API.search, s);
    });

    return Promise.all(jobs).then(function (groups) {
      if (seq !== state.seq) return;
      var items = m.unique(groups.filter(Boolean));
      state.busy = false;
      body.innerHTML = answerHtml(ai, items);
      if (sub) sub.textContent = 'Ask in your own words — Urdu, Roman Urdu or English';
      if (items.length && win.MX_SFX) win.MX_SFX.play('success');
    });
  }

  function answerHtml(ai, items) {
    var html = '<div class="mxai-answer">' +
      '<div class="mxai-answer-icon"><i class="fas fa-wand-magic-sparkles"></i></div>' +
      '<div class="mxai-answer-text">' +
        '<p>' + esc(ai.answer || 'Here is what I found.') + '</p>' +
        intentPills(ai.intent) +
      '</div>' +
    '</div>';

    if (items.length) {
      html += '<div class="mxai-results-head"><span>Found in the catalog</span>' +
        '<span class="mxai-results-count">' + items.length + '</span></div>' +
        '<div class="mxai-results">' + items.map(resultCard).join('') + '</div>';
    } else if (suggestionsFrom(ai).length) {
      html += '<div class="mxai-notice soft"><div class="mxai-notice-icon"><i class="fas fa-circle-info"></i></div>' +
        '<h3>Not in the catalog yet</h3><p>I checked ' +
        suggestionsFrom(ai).slice(0, 4).map(function (s) { return '<strong>' + esc(s.title) + '</strong>'; }).join(', ') +
        ' — no exact title/year/type match was found.</p></div>';
    }

    html += '<div class="mxai-follow">' +
      '<span>Ask a follow-up:</span>' +
      ['more like this', 'something lighter', 'only 2024 or newer', 'series instead of movies']
        .map(function (f) { return '<button type="button" class="mxai-chip sm" data-mxai-q="' + esc(f) + '">' + esc(f) + '</button>'; })
        .join('') +
    '</div>';

    return html;
  }

  /* ------------------------------------------------------------------ */
  /* AI Explain                                                          */
  /* ------------------------------------------------------------------ */

  function explain(payload, seq) {
    request('explain', { title: payload.title, year: payload.year, type: payload.type })
      .then(function (j) {
        if (seq !== state.explainSeq) return;
        var bodyEl = $('mxAiExplainBody');
        if (!j || !j.ok) {
          bodyEl.innerHTML = errorHtml(j && j.error, '', j && (j.detail || j.message));
          return;
        }
        bodyEl.innerHTML =
          '<div class="mxai-explain-answer"><i class="fas fa-quote-left"></i><p>' + esc(j.answer) + '</p></div>' +
          (j.vibe ? '<div class="mxai-explain-row"><span class="lbl">Vibe</span><span class="val">' + esc(j.vibe) + '</span></div>' : '') +
          (j.whyWatch ? '<div class="mxai-explain-row"><span class="lbl">Why watch</span><span class="val">' + esc(j.whyWatch) + '</span></div>' : '') +
          ((j.similar && j.similar.length)
            ? '<div class="mxai-explain-row"><span class="lbl">Similar</span><span class="val mxai-similar">' +
              j.similar.map(function (s) {
                return '<button type="button" class="mxai-chip sm" data-mxai-open="' + esc(s) + '">' + esc(s) + '</button>';
              }).join('') + '</span></div>'
            : '') +
          '<div class="mxai-explain-foot"><i class="fas fa-shield-halved"></i> Spoiler-free · AI-generated, so double-check details</div>';
        if (win.MX_SFX) win.MX_SFX.play('success');
      })
      .catch(function () {
        if (seq === state.explainSeq) $('mxAiExplainBody').innerHTML = errorHtml('network', '');
      });
  }

  /* ------------------------------------------------------------------ */
  /* Wiring                                                              */
  /* ------------------------------------------------------------------ */

  function bind() {
    doc.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;

      if (t.closest('#mxAiFab') || t.closest('[data-mxai-open-search]')) { e.preventDefault(); open(); return; }
      if (t.closest('#mxAiCloseBtn')) { e.preventDefault(); close(); return; }
      if (t.closest('#mxAiExplainClose')) { e.preventDefault(); closeExplain(); return; }
      if (t.closest('#mxAiGoBtn')) { e.preventDefault(); run(); return; }

      var full = t.closest('#mxAiFullBtn');
      if (full) {
        e.preventDefault();
        var shell = doc.querySelector('.mxai-shell');
        if (shell) {
          shell.classList.toggle('full');
          var icon = full.querySelector('i');
          if (icon) icon.className = shell.classList.contains('full') ? 'fas fa-compress' : 'fas fa-expand';
        }
        return;
      }

      var chip = t.closest('[data-mxai-q]');
      if (chip) {
        e.preventDefault();
        /* These chips also live on the home page (outside the overlay), so
           the overlay has to be opened first — open() fills the input and
           runs the search in one step, whether or not it is already open. */
        open(chip.getAttribute('data-mxai-q') || '');
        return;
      }

      var retry = t.closest('[data-mxai-retry]');
      if (retry) {
        e.preventDefault();
        var ri = $('mxAiInput');
        if (ri) { ri.value = retry.getAttribute('data-mxai-retry'); run(); }
        return;
      }

      var result = t.closest('.mxai-result[data-mxai-title]');
      if (result) {
        e.preventDefault();
        var key = result.getAttribute('data-mxai-key');
        var item = key ? state.items.get(key) : null;
        close();
        if (item && typeof win.openPlayer === 'function') {
          Promise.resolve(win.openPlayer(item)).catch(function () {
            if (win.MX_SFX) win.MX_SFX.play('error');
          });
        } else if (win.MX_SFX) win.MX_SFX.play('error');
        return;
      }

      var openTitle = t.closest('[data-mxai-open]');
      if (openTitle) {
        e.preventDefault();
        var oq = openTitle.getAttribute('data-mxai-open') || '';
        if ($('mxAiExplain') && !$('mxAiExplain').hidden) closeExplain();
        open(oq);
        return;
      }

      /* "AI Explain" buttons anywhere in the app */
      var ex = t.closest('[data-mxai-explain]');
      if (ex) {
        /* The attribute carries the title to explain. Buttons that wire their
           own handler (e.g. the hero spotlight) leave it empty and pass the
           real item themselves — using textContent there would explain the
           button label ("AI Explain") instead of the title. */
        var exTitle = ex.getAttribute('data-mxai-explain') || ex.getAttribute('data-mxai-title') || '';
        if (!exTitle) return;
        e.preventDefault();
        openExplain({
          title: exTitle,
          year: ex.getAttribute('data-mxai-year') || '',
          type: ex.getAttribute('data-mxai-type') || 'movie'
        });
        return;
      }

      /* click outside the shell closes the overlay */
      var ov = $('mxAiOverlay');
      if (ov && !ov.hidden && e.target === ov) { close(); return; }
      var exEl = $('mxAiExplain');
      if (exEl && !exEl.hidden && e.target === exEl) { closeExplain(); }
    });

    doc.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if ($('mxAiExplain') && !$('mxAiExplain').hidden) { closeExplain(); return; }
        if (state.open) { close(); return; }
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'K' || e.key === 'k')) {
        e.preventDefault();
        state.open ? close() : open();
        return;
      }
      if (!state.open) return;
      if (e.key === 'Enter' && doc.activeElement === $('mxAiInput')) {
        e.preventDefault();
        run();
      }
    });

    var input = $('mxAiInput');
    if (input) {
      input.addEventListener('input', function () {
        /* A newer edit owns the view. In particular, clearing the query must
           invalidate an in-flight response even if it is still loading. */
        state.seq += 1;
        state.busy = false;
        if (!input.value.trim()) renderIdle();
      });
    }
  }

  function boot() {
    if ($('mxAiOverlay')) return;
    doc.body.insertAdjacentHTML('beforeend', markup());
    renderChips();
    renderIdle();
    bind();
    applyStatus(null);
    checkStatus();
  }

  win.MX_AI = {
    open: open,
    close: close,
    explain: function (payload) { return openExplain(payload || {}); },
    status: checkStatus,
    run: run
  };

  // Publish MX_AI before booting; deferred scripts may execute at interactive.
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})(window, document);
