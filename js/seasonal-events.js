/* Mizanflix Cinema — Admin-Configurable Seasonal Events & Smooth Accessible Animations
   - Scheduled strictly by admin-configured startDate / endDate / timezone (never assumes fixed religious dates)
   - Respects prefers-reduced-motion, Save-Data, low-memory devices, and user Off Switch
   - Pointer-events: none, transform/opacity GPU-composited only, conservative particle cap */
(function (win, doc) {
  'use strict';

  var FX_OFF_KEY = 'mx_seasonal_fx_off';
  var BANNER_DISMISSED_KEY = 'mx_seasonal_banner_dismissed';
  var _activeEvent = null;
  var _overlayEl = null;
  var _bannerEl = null;
  var _previewTimer = null;

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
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

  function isMotionConstrained() {
    try {
      if (win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches) return true;
      if (win.navigator && win.navigator.connection && win.navigator.connection.saveData) return true;
      if (win.navigator && typeof win.navigator.deviceMemory === 'number' && win.navigator.deviceMemory <= 2) return true;
    } catch (_) {}
    return false;
  }

  function isUserFxDisabled() {
    try {
      return win.localStorage && win.localStorage.getItem(FX_OFF_KEY) === '1';
    } catch (_) {
      return false;
    }
  }

  function setUserFxDisabled(disabled) {
    try {
      if (win.localStorage) win.localStorage.setItem(FX_OFF_KEY, disabled ? '1' : '0');
    } catch (_) {}
    if (disabled) clearOverlay();
    else if (_activeEvent) renderAnimation(_activeEvent);
    syncToggleLabel();
  }

  function isEventActiveNow(ev, nowDateStr) {
    if (!ev || !ev.enabled) return false;
    var tz = ev.timezone || 'Asia/Karachi';
    var today = nowDateStr || todayInTz(tz);
    var start = String(ev.startDate || '').slice(0, 10);
    var end = String(ev.endDate || '').slice(0, 10);
    if (start && today < start) return false;
    if (end && today > end) return false;
    return true;
  }

  function pickActiveEvent(eventsMap, nowDateStr) {
    if (!eventsMap || typeof eventsMap !== 'object') return null;
    var list = Object.entries(eventsMap)
      .map(function (entry) { return Object.assign({ id: entry[0] }, entry[1]); })
      .filter(function (ev) { return isEventActiveNow(ev, nowDateStr); })
      .sort(function (a, b) { return Number(b.priority || 0) - Number(a.priority || 0); });
    return list[0] || null;
  }

  function detectScheduleConflicts(eventsMap) {
    var enabled = Object.entries(eventsMap || {})
      .map(function (entry) { return Object.assign({ id: entry[0] }, entry[1]); })
      .filter(function (ev) { return ev && ev.enabled && ev.startDate && ev.endDate; });
    var conflicts = [];
    for (var i = 0; i < enabled.length; i++) {
      for (var j = i + 1; j < enabled.length; j++) {
        var a = enabled[i];
        var b = enabled[j];
        if (a.startDate <= b.endDate && b.startDate <= a.endDate) {
          conflicts.push({ first: a.name || a.id, second: b.name || b.id });
        }
      }
    }
    return conflicts;
  }

  function ensureStyles() {
    if (doc.getElementById('mxSeasonalStyles')) return;
    var style = doc.createElement('style');
    style.id = 'mxSeasonalStyles';
    style.textContent =
      '.mx-ev-overlay{position:fixed;inset:0;pointer-events:none;z-index:85;overflow:hidden;contain:layout style paint}' +
      '.mx-ev-particle{position:absolute;will-change:transform,opacity;pointer-events:none}' +
      '@keyframes mxEvFall{0%{transform:translate3d(0,-12vh,0) rotate(0deg);opacity:0}12%{opacity:.85}88%{opacity:.75}100%{transform:translate3d(var(--dx,18px),105vh,0) rotate(320deg);opacity:0}}' +
      '@keyframes mxEvBurst{0%{transform:scale(.25);opacity:0}25%{opacity:.9}70%{opacity:.55}100%{transform:scale(1.65);opacity:0}}' +
      '@keyframes mxEvFloat{0%,100%{transform:translate3d(0,0,0);opacity:.55}50%{transform:translate3d(0,-14px,0);opacity:.9}}' +
      '.mx-ev-banner{position:relative;margin:8px 14px 4px;padding:10px 14px;border-radius:12px;background:linear-gradient(135deg,rgba(212,175,55,.14),rgba(217,30,42,.1));border:1px solid rgba(212,175,55,.32);display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;z-index:20}' +
      '.mx-ev-banner-text{display:flex;align-items:center;gap:10px;font-size:12.5px;color:#f3f4f8;line-height:1.4}' +
      '.mx-ev-banner-actions{display:flex;align-items:center;gap:6px}' +
      '.mx-ev-btn{padding:5px 10px;border-radius:8px;border:1px solid rgba(255,255,255,.16);background:rgba(12,14,22,.72);color:#e5e7f0;font-size:11px;font-weight:700;cursor:pointer}' +
      '.mx-ev-btn:hover{border-color:#d4af37;color:#fff}' +
      '@media (prefers-reduced-motion:reduce){.mx-ev-overlay{display:none!important}}';
    doc.head.appendChild(style);
  }

  function clearOverlay() {
    if (_overlayEl && _overlayEl.parentNode) _overlayEl.parentNode.removeChild(_overlayEl);
    _overlayEl = null;
  }

  function clearBanner() {
    if (_bannerEl && _bannerEl.parentNode) _bannerEl.parentNode.removeChild(_bannerEl);
    _bannerEl = null;
  }

  function syncToggleLabel() {
    var btn = doc.getElementById('mxSeasonalFxToggle');
    if (!btn) return;
    var off = isUserFxDisabled() || isMotionConstrained();
    btn.textContent = off ? 'Effects: Off' : 'Effects: On';
    btn.setAttribute('aria-pressed', String(!off));
  }

  function renderAnimation(ev) {
    clearOverlay();
    if (!ev || !ev.animation || ev.animation === 'none') return;
    if (isMotionConstrained() || isUserFxDisabled()) return;

    ensureStyles();
    var overlay = doc.createElement('div');
    overlay.className = 'mx-ev-overlay';
    overlay.setAttribute('aria-hidden', 'true');

    var anim = String(ev.animation).toLowerCase();
    var palette =
      anim === 'ramadan' || anim === 'lanterns' ? ['#d4af37', '#f5d76e', '#fbbf24'] :
      anim === 'eid' || anim === 'crescent' ? ['#d4af37', '#38bdf8', '#fde68a'] :
      anim === 'independence' ? ['#16a34a', '#ffffff', '#22c55e'] :
      ['#d4af37', '#d91e2a', '#f8fafc', '#38bdf8', '#f59e0b'];

    var count = anim === 'fireworks' ? 10 : 20;
    for (var i = 0; i < count; i++) {
      var p = doc.createElement('span');
      p.className = 'mx-ev-particle';
      var color = palette[i % palette.length];
      var left = Math.round(((i + 0.5) / count) * 96 + (i % 3) * 1.2);
      if (anim === 'fireworks') {
        var top = 8 + (i % 4) * 14;
        var size = 44 + (i % 3) * 18;
        p.style.cssText =
          'left:' + left + '%;top:' + top + '%;width:' + size + 'px;height:' + size + 'px;border-radius:50%;' +
          'border:2px dashed ' + color + ';box-shadow:0 0 18px ' + color + '66;' +
          'animation:mxEvBurst ' + (3.2 + (i % 4) * 0.7) + 's ease-out ' + ((i * 0.45) % 4) + 's infinite;';
      } else if (anim === 'ramadan' || anim === 'lanterns' || anim === 'eid' || anim === 'crescent') {
        var sym = (anim === 'eid' || anim === 'crescent') ? (i % 2 === 0 ? '☪' : '✦') : (i % 2 === 0 ? '✦' : '✧');
        p.textContent = sym;
        p.style.cssText =
          'left:' + left + '%;top:' + (6 + (i % 5) * 14) + '%;color:' + color + ';font-size:' + (12 + (i % 3) * 5) + 'px;' +
          'text-shadow:0 0 10px ' + color + '88;' +
          'animation:mxEvFloat ' + (4 + (i % 4)) + 's ease-in-out ' + ((i * 0.35) % 3) + 's infinite;';
      } else {
        var w = 6 + (i % 4) * 2;
        var h = 10 + (i % 3) * 3;
        var dx = ((i % 2 === 0 ? 1 : -1) * (12 + (i % 4) * 8)) + 'px';
        p.style.cssText =
          'left:' + left + '%;top:-12px;width:' + w + 'px;height:' + h + 'px;border-radius:2px;background:' + color + ';' +
          '--dx:' + dx + ';animation:mxEvFall ' + (6.5 + (i % 5) * 1.1) + 's linear ' + ((i * 0.4) % 5) + 's infinite;';
      }
      overlay.appendChild(p);
    }

    doc.body.appendChild(overlay);
    _overlayEl = overlay;
  }

  function renderBanner(ev, mountTarget) {
    clearBanner();
    if (!ev || !ev.greeting) return;
    try {
      if (win.sessionStorage && win.sessionStorage.getItem(BANNER_DISMISSED_KEY) === ev.id) return;
    } catch (_) {}

    ensureStyles();
    var bar = doc.createElement('aside');
    bar.className = 'mx-ev-banner';
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', 'Seasonal event greeting');
    var icon = ev.icon || '✨';
    bar.innerHTML =
      '<div class="mx-ev-banner-text">' +
        '<span style="font-size:18px" aria-hidden="true">' + esc(icon) + '</span>' +
        '<div><strong>' + esc(ev.name || 'Special Event') + '</strong> — ' + esc(ev.greeting) + '</div>' +
      '</div>' +
      '<div class="mx-ev-banner-actions">' +
        '<button type="button" class="mx-ev-btn" id="mxSeasonalFxToggle"></button>' +
        '<button type="button" class="mx-ev-btn" id="mxSeasonalDismiss" aria-label="Dismiss seasonal greeting">Hide</button>' +
      '</div>';

    var host = mountTarget || doc.getElementById('seasonalBannerMount') || doc.querySelector('#viewHome') || doc.body;
    if (host.firstChild) host.insertBefore(bar, host.firstChild);
    else host.appendChild(bar);
    _bannerEl = bar;

    syncToggleLabel();
    var toggleBtn = doc.getElementById('mxSeasonalFxToggle');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', function () {
        setUserFxDisabled(!isUserFxDisabled());
      });
    }
    var dismissBtn = doc.getElementById('mxSeasonalDismiss');
    if (dismissBtn) {
      dismissBtn.addEventListener('click', function () {
        try {
          if (win.sessionStorage) win.sessionStorage.setItem(BANNER_DISMISSED_KEY, ev.id || 'dismissed');
        } catch (_) {}
        clearBanner();
        clearOverlay();
      });
    }
  }

  function applyEventsMap(eventsMap, mountTarget) {
    _activeEvent = pickActiveEvent(eventsMap);
    if (!_activeEvent) {
      clearOverlay();
      clearBanner();
      return null;
    }
    renderBanner(_activeEvent, mountTarget);
    renderAnimation(_activeEvent);
    return _activeEvent;
  }

  function previewEvent(ev, durationMs) {
    if (_previewTimer) clearTimeout(_previewTimer);
    _activeEvent = Object.assign({ id: 'preview', enabled: true }, ev);
    renderAnimation(_activeEvent);
    if (durationMs !== 0) {
      _previewTimer = setTimeout(function () {
        clearOverlay();
      }, durationMs || 7000);
    }
  }

  win.MX_SEASONAL = {
    applyEventsMap: applyEventsMap,
    previewEvent: previewEvent,
    clearOverlay: clearOverlay,
    isEventActiveNow: isEventActiveNow,
    pickActiveEvent: pickActiveEvent,
    detectScheduleConflicts: detectScheduleConflicts,
    isMotionConstrained: isMotionConstrained,
    isUserFxDisabled: isUserFxDisabled,
    setUserFxDisabled: setUserFxDisabled
  };
})(window, document);
