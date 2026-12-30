/* Mizanflix Cinema — install-bar and watch-page layout safety
 *
 * On phones the optional install prompt is placed in the active non-player
 * view's normal flow. A fixed pill always covers whatever happens to be under
 * it while the page scrolls; bottom padding alone only protects the end of the
 * document. The in-flow prompt pushes content instead of covering it. Desktop
 * and the independently scrolling player retain the measured floating bar and
 * its bottom clearance.
 */
(function (win, doc) {
  'use strict';

  var MIN_VISIBLE_CLEARANCE = 96;
  var initialized = false;
  var placingInstall = false;
  var installOriginals = [];

  function installElements() {
    return [doc.getElementById('pwaBanner'), doc.getElementById('pwaInstallNudge')].filter(Boolean);
  }

  function rememberInstallOrigin(el) {
    if (!el) return;
    for (var i = 0; i < installOriginals.length; i += 1) {
      if (installOriginals[i].el === el) return;
    }
    installOriginals.push({ el: el, parent: el.parentNode, next: el.nextSibling });
  }

  function restoreInstallOrigin(entry) {
    if (!entry || !entry.parent || !entry.el) return;
    var next = entry.next && entry.next.parentNode === entry.parent ? entry.next : null;
    if (entry.el.parentNode !== entry.parent || entry.el.nextSibling !== next) {
      entry.parent.insertBefore(entry.el, next);
    }
  }

  function isPlayerView(view) {
    return !!view && (view.id === 'viewPlayer' || view.id === 'viewLivePlayer');
  }

  function isMobileLayout() {
    if (win.matchMedia) return !!win.matchMedia('(max-width: 768px)').matches;
    return (Number(win.innerWidth) || 1024) <= 768;
  }

  /* Move only on phones and only outside the player. The original body
     positions are retained so a resize back to desktop restores the fixed
     desktop pills without duplicating markup or event handlers. */
  function syncInstallPlacement() {
    if (placingInstall || !doc.body) return;
    placingInstall = true;
    try {
      var elements = installElements();
      elements.forEach(rememberInstallOrigin);
      var mobile = isMobileLayout();
      var view = doc.querySelector('.view.active');
      var inline = mobile && view && !isPlayerView(view);
      doc.body.classList.toggle('mx-install-inline', !!inline);
      elements.forEach(function (el) {
        var entry = null;
        for (var i = 0; i < installOriginals.length; i += 1) {
          if (installOriginals[i].el === el) { entry = installOriginals[i]; break; }
        }
        if (inline) {
          if (el.parentNode !== view) view.appendChild(el);
        } else {
          restoreInstallOrigin(entry);
        }
      });
    } catch (_) {
      // A missing view or a DOM implementation without layout must not break
      // the existing PWA event handlers or the player clearance calculation.
    } finally {
      placingInstall = false;
    }
  }

  function isInlineInstall(el) {
    return !!(el && doc.body.classList.contains('mx-install-inline') &&
      el.parentNode && el.parentNode.classList && el.parentNode.classList.contains('view'));
  }

  function isVisible(el) {
    if (!el || el.hidden || el.style.display === 'none') return false;
    // #pwaBanner is display:none until .show (or an explicit inline flex).
    // Checking the class as well as computed style keeps this correct before
    // the stylesheet has finished loading and in non-visual DOM test runners.
    if (el.id === 'pwaBanner' && !el.classList.contains('show') && el.style.display === '') return false;
    var style = null;
    try { style = win.getComputedStyle(el); } catch (_) {}
    if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
    var rect = null;
    try { rect = el.getBoundingClientRect(); } catch (_) {}
    if (rect && (rect.width > 0 || rect.height > 0)) {
      var viewportHeight = Number(win.innerHeight) || 800;
      return rect.bottom > 0 && rect.top < viewportHeight;
    }
    // jsdom and some embedded webviews do not perform layout. Inline state is
    // still authoritative there; a real browser always takes the rect path.
    return el.id === 'pwaBanner'
      ? el.classList.contains('show') || el.style.display === 'flex'
      : el.style.display !== 'none';
  }

  function requiredClearance(el) {
    var viewportHeight = Number(win.innerHeight) || 800;
    var viewportWidth = Number(win.innerWidth) || 1024;
    var rect = null;
    try { rect = el.getBoundingClientRect(); } catch (_) {}
    var hasLayout = rect && rect.height > 0;
    var height = hasLayout ? rect.height : (el.id === 'pwaBanner' ? 52 : 44);
    // In a real browser this includes the bar's bottom offset (including the
    // mobile tab-bar offset while the player hides that tab bar). The fallback
    // is only for non-layout DOM implementations.
    var bottomGap = hasLayout ? Math.max(0, viewportHeight - rect.bottom) : (viewportWidth <= 768 ? 72 : 16);
    return Math.ceil(bottomGap + height + 16); // 16px breathing room
  }

  function syncInstallClearance() {
    if (!doc.body || !doc.documentElement) return 0;
    // Keep placement in sync for callers that only know about the old
    // clearance API (including the existing resize and mutation listeners).
    syncInstallPlacement();
    var banner = doc.getElementById('pwaBanner');
    var nudge = doc.getElementById('pwaInstallNudge');
    var bannerVisible = isVisible(banner);
    var nudgeVisible = isVisible(nudge);

    // beforeinstallprompt replaces the generic nudge with the real install
    // prompt. If two code paths briefly race, keep one floating UI on top.
    if (bannerVisible && nudgeVisible && nudge) {
      nudge.style.display = 'none';
      doc.body.classList.remove('pwa-nudge-visible');
      nudgeVisible = false;
    }

    var clearance = 0;
    // An in-flow phone prompt already occupies document space. Only a fixed
    // desktop/player prompt needs a viewport clearance custom property.
    if (bannerVisible && !isInlineInstall(banner)) clearance = Math.max(clearance, requiredClearance(banner));
    if (nudgeVisible && !isInlineInstall(nudge)) clearance = Math.max(clearance, requiredClearance(nudge));
    if (clearance) clearance = Math.max(MIN_VISIBLE_CLEARANCE, clearance);

    doc.documentElement.style.setProperty('--mx-install-clearance', clearance + 'px');
    doc.body.classList.toggle('mx-install-bar-visible', clearance > 0);
    return clearance;
  }

  function init() {
    if (initialized || !doc.body) return;
    initialized = true;
    installElements().forEach(rememberInstallOrigin);
    syncInstallPlacement();
    syncInstallClearance();

    // Attribute observers catch show/hide/collapse/dismiss operations performed
    // by either the inline PWA code or MXFX. childList catches remove()/append.
    installElements().forEach(function (el) {
      if (!el || typeof win.MutationObserver !== 'function') return;
      try {
        new win.MutationObserver(syncInstallClearance).observe(el, {
          attributes: true, attributeFilter: ['class', 'style']
        });
      } catch (_) {}
    });
    if (typeof win.MutationObserver === 'function') {
      try {
        new win.MutationObserver(syncInstallClearance).observe(doc.body, { childList: true });
      } catch (_) {}
      // switchView() changes the active class without emitting a custom event.
      // Follow that class change so the in-flow prompt follows the visible tab.
      try {
        var viewObserver = new win.MutationObserver(function () {
          syncInstallPlacement();
          syncInstallClearance();
        });
        Array.prototype.forEach.call(doc.querySelectorAll('.view'), function (view) {
          viewObserver.observe(view, { attributes: true, attributeFilter: ['class'] });
        });
      } catch (_) {}
    }
    win.addEventListener('resize', syncInstallClearance, { passive: true });
    win.addEventListener('orientationchange', syncInstallClearance, { passive: true });
    if (win.matchMedia) {
      try {
        var mobileQuery = win.matchMedia('(max-width: 768px)');
        var onBreakpointChange = function () {
          syncInstallPlacement();
          syncInstallClearance();
        };
        if (mobileQuery.addEventListener) mobileQuery.addEventListener('change', onBreakpointChange);
        else if (mobileQuery.addListener) mobileQuery.addListener(onBreakpointChange);
      } catch (_) {}
    }
    if (win.visualViewport) {
      win.visualViewport.addEventListener('resize', syncInstallClearance, { passive: true });
      win.visualViewport.addEventListener('scroll', syncInstallClearance, { passive: true });
    }
    win.addEventListener('appinstalled', syncInstallClearance);
    win.addEventListener('mx:pwa-changed', syncInstallClearance);
  }

  win.MXWatchLayout = {
    syncInstallClearance: syncInstallClearance,
    syncInstallPlacement: syncInstallPlacement,
    isInstallBarVisible: isVisible,
    minVisibleClearance: MIN_VISIBLE_CLEARANCE
  };

  // MXWatchLayout is assigned above, so an interactive/deferred boot is safe.
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})(window, document);
