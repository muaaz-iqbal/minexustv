/* Mizanflix Cinema — feed advertisement card markup.
   This file deliberately does NOT observe the document, fetch the ad API or
   render a creative: js/mizanora-ads.js (the only ad engine) owns those jobs.
   A grid emits one marked ad slot after every four content cards. The slot is
   an aspect-matched 2/3 cell, and the Mizanora creative fills it. */
(function (win, doc) {
  'use strict';

  var BANNER_FORMATS = ['320x50', '468x60', '160x300', '300x250', '728x90', '970x250', '300x600', '336x280'];
  // Poster-grid cards: only portrait/square units belong in a 2/3 poster
  // column. A 320x50 or 468x60 strip inside a grid cell changes the row
  // height and was one of the reasons the grids broke.
  var GRID_FORMATS = ['160x300', '300x250', '336x280'];
  // Horizontal-scroll rails never mount an ad: carousel math and the arrow
  // buttons depend on a uniform card list. Kept for API compatibility and for
  // explicit callers that still ask for a rail creative.
  var FEED_FORMATS = ['300x250', '336x280', '320x50', '468x60', '160x300'];
  var seq = 0;

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch];
    });
  }

  function sizeOf(format) {
    var match = String(format || '').match(/^(\d+)x(\d+)$/);
    return match ? { width: Number(match[1]), height: Number(match[2]) } : null;
  }

  function formatsFor(placement, rail) {
    var name = String(placement || '').toUpperCase();
    if (name.indexOf('PLAYER') >= 0 || name.indexOf('WATCH') >= 0) {
      return ['320x50', '468x60', '300x250', '336x280', '160x300'];
    }
    if (name.indexOf('STUDIO') >= 0 || name.indexOf('POLICY') >= 0) {
      return ['728x90', '468x60', '320x50', '300x250', '336x280'];
    }
    return (rail ? FEED_FORMATS : GRID_FORMATS).slice();
  }

  function fits(format, width) {
    var size = sizeOf(format);
    if (!size) return false;
    var available = Number(width) > 0 ? Number(width) : (Number(win.innerWidth) || 300);
    // Do not crop a creative to make it fit. The frame layout can still scale the
    // completed iframe down, but never selects a format wider than its box.
    return available >= size.width || size.width <= 160 && available >= 120;
  }

  function chooseFormat(placement, width, offset, formats) {
    var list = (formats && formats.length ? formats : formatsFor(placement)).filter(function (format) {
      return BANNER_FORMATS.indexOf(format) >= 0 && fits(format, width);
    });
    if (!list.length) return null;
    var index = Number.isFinite(Number(offset)) ? Math.abs(Math.floor(Number(offset))) : seq++;
    return list[index % list.length];
  }

  function cardHtml(placement, format, options) {
    options = options || {};
    placement = String(placement || 'HOME FEED MID').toUpperCase();
    var rail = !!options.rail;
    var allowed = (options.formats && options.formats.length ? options.formats : formatsFor(placement, rail))
      .filter(function (item) { return BANNER_FORMATS.indexOf(item) >= 0; });
    if (!allowed.length) allowed = (rail ? FEED_FORMATS : GRID_FORMATS).slice();
    format = format || chooseFormat(placement, options.width || win.innerWidth || 300, options.rotation, allowed);
    if (BANNER_FORMATS.indexOf(format) < 0) format = allowed[0];
    var size = sizeOf(format) || { width: 300, height: 250 };
    var rotation = Number.isFinite(Number(options.rotation)) ? Number(options.rotation) : seq++;
    var id = options.id || ('ad-banner-slot-grid-' + (seq++));
    var wrap = options.wrapClass ? ' ' + String(options.wrapClass).replace(/[<>"']/g, '') : '';
    var ratio = size.width + '/' + size.height;
    // A 2D grid slot lives inside an aspect-matched (.mx-grid-ad) frame: the
    // frame always keeps the poster card's 2/3 ratio, the creative is centred
    // and scaled to fit inside it, so row heights never change when an ad
    // loads, collapses or rotates.
    var frame = rail ? '' : ' mx-grid-ad';
    return '<div class="ad-grid-card' + (rail ? ' ad-grid-rail-card' : '') + frame + wrap + '" data-ad-grid-card="1" data-mx-azone="in-grid" data-ad-placement="' + esc(placement) + '"' +
      ' data-ad-ratio="' + ratio + '" data-ad-fit="2/3" role="complementary" aria-label="Advertisement">' +
      '<span class="ad-grid-badge" aria-hidden="true">AD</span>' +
      '<div class="ad-grid-frame">' +
      '<div class="ad-banner-slot ad-banner-slot-' + esc(format) + ' ' + esc(id) + '"' +
      ' data-mz-ads="product" data-ad-grid-slot="1" data-ad-formats="' + esc(allowed.join(',')) +
      '" data-ad-rotation="' + rotation + '"></div>' +
      '</div></div>';
  }

  function interleaveHtml(pieces, options) {
    options = options || {};
    if (options.rail) {
      // A rail can carry ONE explicit ad card in its own position (the card is
      // sized like its neighbours), which is what the feeds rows asked for.
      var every = Math.max(1, Math.floor(Number(options.every) || 3));
      var out = [];
      (pieces || []).forEach(function (piece, i) {
        out.push(piece);
        if ((i + 1) % every === 0) out.push(cardHtml(options.placement || 'RAIL INLINE', '', { rail: true, rotation: i }));
      });
      return out.join('');
    }
    var configuredEvery = 0;
    try { configuredEvery = Number(win.MizanoraAds && win.MizanoraAds.placement().gridInterval) || 0; } catch (_) {}
    var every = Math.max(1, Math.floor(Number(options.every) || configuredEvery || 4)); // default policy: four content cards
    var maxAds = Number.isFinite(Number(options.maxAds)) ? Math.max(0, Math.floor(Number(options.maxAds))) : 0;
    var ads = 0;
    var html = '';
    (pieces || []).forEach(function (piece, index) {
      html += piece;
      if ((index + 1) % every !== 0 || index >= pieces.length - 1 || (maxAds && ads >= maxAds)) return;
      var rotation = Number.isFinite(Number(options.rotation)) ? Number(options.rotation) + ads : seq++;
      ads++;
      html += cardHtml(options.placement || 'HOME FEED MID', '', {
        rotation: rotation,
        rail: options.rail,
        wrapClass: options.wrapClass,
        formats: options.formats,
        width: options.width
      });
    });
    return html;
  }

  /* Explicit DOM integration for callers that already have a container. Do
     not call this automatically: the string helpers above are the normal
     path, and this avoids a second document-wide MutationObserver. */
  // Rails are filled after load (feeds, shorts, continue watching). Insert one
  // ad card after the third tile the first time the rail has content.
  function ensureRailAd(rail, placement) {
    if (!rail || !rail.children || rail.children.length < 3) return 0;
    if (rail.querySelector('[data-ad-grid-card="1"]')) return 0;
    if (rail.getAttribute('data-ad-rail-off') === '1') return 0;
    var tpl = doc.createElement('div');
    tpl.innerHTML = cardHtml(placement || 'RAIL INLINE', '', { rail: true });
    var node = tpl.firstElementChild;
    if (!node) return 0;
    var cards = Array.prototype.slice.call(rail.children);
    rail.insertBefore(node, cards[Math.min(3, cards.length - 1)]);
    try { if (win.MizanoraAds && win.MizanoraAds.scan) win.MizanoraAds.scan(rail); } catch (_) {}
    return 1;
  }

  function watchRails(map) {
    if (typeof win.MutationObserver !== 'function') return;
    var rails = map || {
      mxFeedsRail: 'YOUTUBE FEEDS',
      mxShortsRail: 'CINEMA SHORTS',
      continueWatchingRow: 'CONTINUE WATCHING'
    };
    Object.keys(rails).forEach(function (id) {
      var rail = doc.getElementById(id);
      if (!rail) return;
      ensureRailAd(rail, rails[id]);
      var pending = null;
      var obs = new win.MutationObserver(function () {
        if (pending) return;
        pending = setTimeout(function () { pending = null; ensureRailAd(rail, rails[id]); }, 400);
      });
      try { obs.observe(rail, { childList: true }); } catch (_) {}
    });
  }

  function inject(root, options) {
    options = options || {};
    var scope = root && root.nodeType === 1 ? root : doc;
    if (!scope || !scope.querySelectorAll) return 0;
    var selector = options.selector || '.card[data-key]';
    var cards = Array.from(scope.querySelectorAll(selector)).filter(function (card) {
      return card.parentElement && !card.closest('.ad-grid-card, .h-scroll');
    });
    var inserted = 0;
    var parents = new Map();
    cards.forEach(function (card) {
      card.setAttribute('data-ad-grid-content', '1');
      if (!parents.has(card.parentElement)) parents.set(card.parentElement, []);
      parents.get(card.parentElement).push(card);
    });
    var configuredEvery = 0;
    try { configuredEvery = Number(win.MizanoraAds && win.MizanoraAds.placement().gridInterval) || 0; } catch (_) {}
    var every = Math.max(1, Math.floor(Number(options.every) || configuredEvery || 4));
    parents.forEach(function (group, parent) {
      // Never turn a horizontal content rail into an ad track.
      if (options.rail || parent.classList.contains('h-scroll')) return;
      // Recalculate the complete sequence on every pass. Existing ad cards
      // are skipped by the next-sibling guard, so this is idempotent while
      // still allowing newly appended content to participate in the cadence.
      var content = Array.from(parent.children).filter(function (el) {
        return el.matches(selector) && !el.closest('.ad-grid-card');
      });
      content.forEach(function (card, index) {
        if ((index + 1) % every !== 0 || !content[index + 1]) return;
        if (card.nextElementSibling && card.nextElementSibling.hasAttribute('data-ad-grid-card')) return;
        var template = doc.createElement('template');
        template.innerHTML = cardHtml(options.placement || 'HOME FEED MID', '', {
          rail: options.rail != null ? options.rail : parent.classList.contains('h-scroll'),
          wrapClass: options.wrapClass,
          formats: options.formats,
          width: card.clientWidth || parent.clientWidth || win.innerWidth
        }).trim();
        var node = template.content.firstElementChild;
        if (!node) return;
        parent.insertBefore(node, content[index + 1]);
        inserted++;
      });
    });
    // Only the ad engine scans; if it is absent the document observer
    // discovers the inserted nodes. Never invoke both discovery paths here.
    if (inserted && win.MizanoraAds && typeof win.MizanoraAds.scan === 'function') {
      try { win.MizanoraAds.scan(scope); } catch (_) {}
    }
    return inserted;
  }

  win.AdGrid = {
    ensureRailAd: ensureRailAd,
    watchRails: watchRails,
    formats: BANNER_FORMATS.slice(),
    rotation: FEED_FORMATS.slice(),
    cardHtml: cardHtml,
    buildAdGridCard: cardHtml,
    interleaveHtml: interleaveHtml,
    chooseFormat: chooseFormat,
    inject: inject,
    useInjectedAds: inject
  };
  win.AdGridCard = { html: cardHtml };
  win.useInjectedAds = inject;

  // Feeds / shorts rows are rendered after load, so watch them from here.
  function boot() {
    try { watchRails(); } catch (_) {}
    setTimeout(function () { try { watchRails(); } catch (_) {} }, 2500);
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})(window, document);
