/* Mizanflix Cinema — feed advertisement card markup.
   This file deliberately does NOT observe the document, fetch Firebase, or
   mount an iframe. The MizanflixAdController owns those jobs. A grid emits one
   marked slot after every four content cards and supplies the allowed formats;
   the controller chooses a configured format that fits the
   actual container when it hydrates the slot. */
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
      ' data-ad-grid-slot="1" data-ad-formats="' + esc(allowed.join(',')) + '" data-ad-rotation="' + rotation + '"></div>' +
      '</div></div>';
  }

  function interleaveHtml(pieces, options) {
    options = options || {};
    if (options.rail) return (pieces || []).join('');
    var configuredEvery = 0;
    try { configuredEvery = Number(win.MizanflixAdController && win.MizanflixAdController.getPlacementConfig().gridInterval) || 0; } catch (_) {}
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
    try { configuredEvery = Number(win.MizanflixAdController && win.MizanflixAdController.getPlacementConfig().gridInterval) || 0; } catch (_) {}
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
    // Only the controller scans; if it is absent the document observer
    // discovers the inserted nodes. Never invoke both discovery paths here.
    if (inserted && win.MizanflixAdController && typeof win.MizanflixAdController.scan === 'function') {
      try { win.MizanflixAdController.scan(scope); } catch (_) {}
    }
    return inserted;
  }

  win.AdGrid = {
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
})(window, document);
