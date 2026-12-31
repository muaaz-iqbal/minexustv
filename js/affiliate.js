/* Mizanflix Affiliate / Deals controller — Daraz, AliExpress & Mizanora links.
 *
 * Separate from the Adsterra banner controller: this module renders ordinary
 * outbound <a> affiliate links configured by the admin in
 * Firebase RTDB `app_config/affiliate`. It never creates iframes, injects
 * third-party scripts, or touches ad slots.
 *
 * Config shape (RTDB):
 * {
 *   enabled: true,
 *   disclosure: "Sponsored links — we may earn a commission at no extra cost to you.",
 *   products: {
 *     "-pushKey": { title, network: "daraz"|"aliexpress"|"mizanora", url, image?, badge? }
 *   }
 * }
 */
(function (root) {
  'use strict';

  var MAX_PRODUCTS = 24;
  var DEFAULT_DISCLOSURE = 'Sponsored / affiliate links — we may earn a small commission at no extra cost to you.';

  var NETWORKS = {
    daraz: {
      label: 'Daraz',
      hosts: ['daraz.pk'],
      suffixes: ['.daraz.pk']
    },
    aliexpress: {
      label: 'AliExpress',
      hosts: ['aliexpress.com', 'admitad.com', 'admitad.cn', 'aliegw.com'],
      suffixes: ['.aliexpress.com', '.admitad.com']
    },
    mizanora: {
      label: 'Mizanora',
      hosts: ['mizanora.vercel.app'],
      suffixes: []
    }
  };

  function cleanText(value, max) {
    return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, max);
  }

  function parseHttpsUrl(raw) {
    var value = cleanText(raw, 2048);
    if (!value) return null;
    try {
      var u = new URL(value);
      if (u.protocol !== 'https:') return null;
      return u;
    } catch (_) {
      return null;
    }
  }

  function hostAllowed(hostname, network) {
    var host = String(hostname || '').toLowerCase();
    var rule = NETWORKS[network];
    if (!rule) return false;
    return rule.hosts.indexOf(host) >= 0 || rule.suffixes.some(function (s) {
      return host.slice(-s.length) === s;
    });
  }

  function inferNetwork(hostname) {
    var host = String(hostname || '').toLowerCase();
    return Object.keys(NETWORKS).find(function (name) {
      return hostAllowed(host, name);
    }) || '';
  }

  function validateProduct(input) {
    if (!input || typeof input !== 'object') return null;
    var url = parseHttpsUrl(input.url);
    if (!url) return null;
    var network = cleanText(input.network, 24).toLowerCase();
    if (!NETWORKS[network]) network = inferNetwork(url.hostname);
    if (!network || !hostAllowed(url.hostname, network)) return null;
    var title = cleanText(input.title, 100);
    if (title.length < 2) return null;
    var image = parseHttpsUrl(input.image || '');
    return {
      title: title,
      url: url.href,
      network: network,
      image: image ? image.href : '',
      badge: cleanText(input.badge, 24)
    };
  }

  function productList(rawProducts) {
    if (!rawProducts) return [];
    var items = Array.isArray(rawProducts) ? rawProducts : Object.keys(rawProducts).map(function (k) {
      return rawProducts[k];
    });
    return items.map(validateProduct).filter(Boolean).slice(0, MAX_PRODUCTS);
  }

  function normalizeConfig(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { enabled: false, disclosure: DEFAULT_DISCLOSURE, products: [] };
    }
    var disclosure = cleanText(raw.disclosure, 240);
    return {
      enabled: raw.enabled === true,
      disclosure: disclosure || DEFAULT_DISCLOSURE,
      products: productList(raw.products)
    };
  }

  function buildCard(product, doc) {
    var d = doc || document;
    var card = d.createElement('article');
    card.className = 'mx-aff-card';
    card.setAttribute('data-affiliate-network', product.network);

    var link = d.createElement('a');
    link.className = 'mx-aff-link';
    link.href = product.url;
    link.target = '_blank';
    link.rel = 'sponsored nofollow noopener noreferrer';
    link.setAttribute('aria-label', product.title + ' — opens ' + NETWORKS[product.network].label + ' in a new tab');

    if (product.image) {
      var img = d.createElement('img');
      img.className = 'mx-aff-img';
      img.src = product.image;
      img.alt = product.title;
      img.loading = 'lazy';
      img.referrerPolicy = 'no-referrer';
      link.appendChild(img);
    }

    var body = d.createElement('div');
    body.className = 'mx-aff-body';

    var meta = d.createElement('div');
    meta.className = 'mx-aff-meta';
    var badge = d.createElement('span');
    badge.className = 'mx-aff-network';
    badge.textContent = NETWORKS[product.network].label;
    meta.appendChild(badge);
    if (product.badge) {
      var extra = d.createElement('span');
      extra.className = 'mx-aff-badge';
      extra.textContent = product.badge;
      meta.appendChild(extra);
    }

    var title = d.createElement('h3');
    title.className = 'mx-aff-title';
    title.textContent = product.title;

    var cta = d.createElement('span');
    cta.className = 'mx-aff-cta';
    cta.textContent = 'View deal →';

    body.appendChild(meta);
    body.appendChild(title);
    body.appendChild(cta);
    link.appendChild(body);
    card.appendChild(link);
    return card;
  }

  /* Banner variant: a slim ad-style unit (image + title + CTA) that fills an
   * ordinary ad boundary next to the Adsterra slots and rotates through the
   * saved deals. It is a plain outbound link — never an iframe or script. */
  function buildBanner(product, doc) {
    var d = doc || document;
    var link = d.createElement('a');
    link.className = 'mx-aff-banner-link';
    link.href = product.url;
    link.target = '_blank';
    link.rel = 'sponsored nofollow noopener noreferrer';
    link.setAttribute('aria-label', product.title + ' — sponsored deal on ' + NETWORKS[product.network].label + ', opens in a new tab');

    if (product.image) {
      var img = d.createElement('img');
      img.className = 'mx-aff-banner-img';
      img.src = product.image;
      img.alt = product.title;
      img.loading = 'lazy';
      img.referrerPolicy = 'no-referrer';
      link.appendChild(img);
    }

    var body = d.createElement('span');
    body.className = 'mx-aff-banner-body';
    var meta = d.createElement('span');
    meta.className = 'mx-aff-meta';
    var badge = d.createElement('span');
    badge.className = 'mx-aff-network';
    badge.textContent = NETWORKS[product.network].label;
    meta.appendChild(badge);
    if (product.badge) {
      var extra = d.createElement('span');
      extra.className = 'mx-aff-badge';
      extra.textContent = product.badge;
      meta.appendChild(extra);
    }
    var sponsored = d.createElement('span');
    sponsored.className = 'mx-aff-sponsored';
    sponsored.textContent = 'Sponsored';
    meta.appendChild(sponsored);
    var title = d.createElement('span');
    title.className = 'mx-aff-banner-title';
    title.textContent = product.title;
    body.appendChild(meta);
    body.appendChild(title);
    link.appendChild(body);

    var cta = d.createElement('span');
    cta.className = 'mx-aff-banner-cta';
    cta.textContent = 'View Deal →';
    link.appendChild(cta);
    return link;
  }

  function renderBanner(container, config, opts) {
    if (!container) return;
    var options = opts || {};
    var d = container.ownerDocument || document;
    var normalized = normalizeConfig(config);
    if (container._mxAffBannerTimer) {
      root.clearInterval(container._mxAffBannerTimer);
      container._mxAffBannerTimer = 0;
    }
    container.textContent = '';
    container.setAttribute('data-affiliate-state', normalized.enabled && normalized.products.length ? 'ready' : 'empty');

    if (!normalized.enabled || !normalized.products.length) {
      var empty = d.createElement('p');
      empty.className = 'mx-aff-empty';
      empty.textContent = options.emptyMessage || 'No deals are available right now. Check back soon.';
      container.appendChild(empty);
      return;
    }

    var products = normalized.products;
    var limit = parseInt(options.limit, 10);
    if (limit > 0) products = products.slice(0, limit);
    var idx = Math.abs(parseInt(options.rotateOffset, 10) || 0) % products.length;

    var box = d.createElement('div');
    box.className = 'mx-aff-banner';
    box.setAttribute('role', 'complementary');
    box.setAttribute('aria-label', 'Sponsored deal');
    container.appendChild(box);

    function paint(i) {
      box.textContent = '';
      box.appendChild(buildBanner(products[i % products.length], d));
    }
    paint(idx);

    var reduced = false;
    try {
      reduced = !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (_) {}
    if (products.length > 1 && !reduced && typeof root.setInterval === 'function') {
      container._mxAffBannerTimer = root.setInterval(function () {
        idx = (idx + 1) % products.length;
        paint(idx);
      }, 6000);
    }
  }

  function render(container, config, opts) {
    if (!container) return;
    var options = opts || {};
    var d = container.ownerDocument || document;
    var normalized = normalizeConfig(config);
    container.textContent = '';
    container.setAttribute('data-affiliate-state', normalized.enabled && normalized.products.length ? 'ready' : 'empty');

    if (!normalized.enabled || !normalized.products.length) {
      var empty = d.createElement('p');
      empty.className = 'mx-aff-empty';
      empty.textContent = options.emptyMessage || 'No deals are available right now. Check back soon.';
      container.appendChild(empty);
      return;
    }

    if (options.showDisclosure !== false) {
      var note = d.createElement('p');
      note.className = 'mx-aff-disclosure';
      note.textContent = normalized.disclosure;
      container.appendChild(note);
    }

    var grid = d.createElement('div');
    grid.className = 'mx-aff-grid';
    var products = normalized.products;
    var limit = parseInt(options.limit, 10);
    if (limit > 0) products = products.slice(0, limit);
    products.forEach(function (product) {
      grid.appendChild(buildCard(product, d));
    });
    container.appendChild(grid);
  }

  function init(options) {
    var opts = options || {};
    var selector = opts.mount || '#affiliateGrid';
    var container = typeof selector === 'string' ? document.querySelector(selector) : selector;
    var dbRef = opts.ref || (root.firebase && root.firebase.database ? function () {
      return root.firebase.database().ref('app_config/affiliate');
    } : null);

    if (!container) return null;
    if (typeof dbRef !== 'function') {
      render(container, null, opts);
      return null;
    }

    try {
      dbRef().on('value', function (snap) {
        render(container, snap && typeof snap.val === 'function' ? snap.val() : null, opts);
      }, function () {
        render(container, null, opts);
      });
    } catch (_) {
      render(container, null, opts);
    }
    return container;
  }

  var DEFAULT_REST_URL = 'https://minexustvs-default-rtdb.asia-southeast1.firebasedatabase.app/app_config/affiliate.json';

  function defaultRef() {
    return root.firebase.database().ref('app_config/affiliate');
  }

  function mountOptions(el) {
    var opts = {
      limit: parseInt(el.getAttribute('data-affiliate-limit') || '', 10) || 0,
      hideWhenEmpty: (el.getAttribute('data-affiliate-empty') || '') === 'hide',
      showDisclosure: el.getAttribute('data-affiliate-disclosure') !== 'hide',
      variant: (el.getAttribute('data-affiliate-variant') || 'grid').toLowerCase()
    };
    var msg = el.getAttribute('data-affiliate-empty-message');
    if (msg) opts.emptyMessage = msg;
    return opts;
  }

  function renderMount(el, config, extraOpts) {
    var opts = mountOptions(el);
    if (extraOpts) {
      Object.keys(extraOpts).forEach(function (k) { opts[k] = extraOpts[k]; });
    }
    var normalized = normalizeConfig(config);
    var hasDeals = normalized.enabled && normalized.products.length > 0;
    var section = el.closest ? el.closest('[data-affiliate-section]') : null;
    if (opts.variant === 'banner') {
      renderBanner(el, config, opts);
    } else {
      render(el, config, opts);
    }
    if (opts.hideWhenEmpty) {
      el.hidden = !hasDeals;
      if (section) section.hidden = !hasDeals;
    }
    return hasDeals;
  }

  function loadViaRest(entries, restUrl) {
    var url = restUrl || DEFAULT_REST_URL;
    function renderAll(cfg) {
      entries.forEach(function (el, i) { renderMount(el, cfg, { rotateOffset: i }); });
    }
    try {
      if (typeof fetch !== 'function') { renderAll(null); return; }
      fetch(url).then(function (r) {
        return r && r.ok ? r.json() : null;
      }).then(renderAll).catch(function () { renderAll(null); });
    } catch (_) {
      renderAll(null);
    }
  }

  /* Render every [data-affiliate-mount] slot on the page from one shared
   * subscription. Uses the Firebase SDK when present (homepage), otherwise
   * falls back to a single public RTDB REST read (blog/about). */
  function mountAll(options) {
    var opts = options || {};
    var entries = Array.prototype.slice.call(document.querySelectorAll('[data-affiliate-mount]'));
    if (!entries.length) return 0;
    var restUrl = opts.restUrl || null;
    var first = entries[0];
    if (first && first.getAttribute('data-affiliate-db-url')) restUrl = first.getAttribute('data-affiliate-db-url');

    function renderAll(cfg) {
      entries.forEach(function (el, i) { renderMount(el, cfg, { rotateOffset: i }); });
    }

    var refFn = opts.ref || defaultRef;
    var settled = false;
    try {
      if (typeof refFn !== 'function' || !root.firebase || !root.firebase.database) throw new Error('no firebase');
      refFn().on('value', function (snap) {
        settled = true;
        renderAll(snap && typeof snap.val === 'function' ? snap.val() : null);
      }, function () {
        if (!settled) { settled = true; loadViaRest(entries, restUrl); }
      });
      root.setTimeout(function () {
        if (!settled) { settled = true; loadViaRest(entries, restUrl); }
      }, 8000);
    } catch (_) {
      if (!settled) loadViaRest(entries, restUrl);
    }
    return entries.length;
  }

  function autoInit() {
    if (root.__mxAffiliateAutoInit) return;
    root.__mxAffiliateAutoInit = true;
    mountAll();
  }

  var api = {
    NETWORKS: NETWORKS,
    DEFAULT_DISCLOSURE: DEFAULT_DISCLOSURE,
    MAX_PRODUCTS: MAX_PRODUCTS,
    DEFAULT_REST_URL: DEFAULT_REST_URL,
    validateProduct: validateProduct,
    normalizeConfig: normalizeConfig,
    buildCard: buildCard,
    buildBanner: buildBanner,
    render: render,
    renderBanner: renderBanner,
    init: init,
    mountAll: mountAll,
    autoInit: autoInit
  };
  root.MizanflixAffiliate = api;
  if (typeof document !== 'undefined' && document.querySelectorAll) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', autoInit);
    } else {
      autoInit();
    }
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
