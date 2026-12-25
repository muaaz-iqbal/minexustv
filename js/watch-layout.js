/* MINEXUS CINEMA — watch-page layout safety
 *
 * The player is a fixed, independently scrolling view. Its bottom padding
 * must therefore be based on the actual floating install UI, not on the
 * home-page footer or on a hard-coded 64px tab bar. This module measures the
 * visible install banner/nudge and publishes the required clearance as a CSS
 * custom property. The CSS in cinema-grade.css consumes that value.
 */
(function (win, doc) {
  'use strict';

  var MIN_VISIBLE_CLEARANCE = 96;
  var initialized = false;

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
    if (bannerVisible) clearance = Math.max(clearance, requiredClearance(banner));
    if (nudgeVisible) clearance = Math.max(clearance, requiredClearance(nudge));
    if (clearance) clearance = Math.max(MIN_VISIBLE_CLEARANCE, clearance);

    doc.documentElement.style.setProperty('--mx-install-clearance', clearance + 'px');
    doc.body.classList.toggle('mx-install-bar-visible', clearance > 0);
    return clearance;
  }

  function init() {
    if (initialized || !doc.body) return;
    initialized = true;
    syncInstallClearance();

    // Attribute observers catch show/hide/collapse/dismiss operations performed
    // by either the inline PWA code or MXFX. childList catches remove()/append.
    [doc.getElementById('pwaBanner'), doc.getElementById('pwaInstallNudge')].forEach(function (el) {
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
    }
    win.addEventListener('resize', syncInstallClearance, { passive: true });
    win.addEventListener('orientationchange', syncInstallClearance, { passive: true });
    if (win.visualViewport) {
      win.visualViewport.addEventListener('resize', syncInstallClearance, { passive: true });
      win.visualViewport.addEventListener('scroll', syncInstallClearance, { passive: true });
    }
    win.addEventListener('appinstalled', syncInstallClearance);
    win.addEventListener('mx:pwa-changed', syncInstallClearance);
  }

  win.MXWatchLayout = {
    syncInstallClearance: syncInstallClearance,
    isInstallBarVisible: isVisible,
    minVisibleClearance: MIN_VISIBLE_CLEARANCE
  };

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})(window, document);
