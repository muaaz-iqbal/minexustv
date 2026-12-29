/* Mizanflix Cinema — Hybrid Firebase Domain (minexustvs.web.app) <-> Vercel Edge Backend Runtime
   - Frontend can run on https://minexustvs.web.app (Firebase Hosting CDN) OR https://mizanflix.vercel.app
   - ALL /api/* serverless calls automatically hit the ultra-fast Vercel Edge Backend with CORS
   - Canonical tags, sitemaps, share links & optional Vercel -> Firebase domain cover stay 100% synced
     from Firebase RTDB app_config/seo (Admin Control Room -> SEO & Domain Bridge). */
(function (win) {
  'use strict';

  var DEFAULT_PRIMARY = 'https://minexustvs.web.app';
  var DEFAULT_BACKEND = 'https://mizanflix.vercel.app';
  // The Vercel project was renamed minexustv -> mizanflix (2026-12). A stale
  // backendOrigin cached in localStorage or served by RTDB app_config/seo is
  // rewritten to the current backend so /api/* never targets a dead host.
  var LEGACY_BACKENDS = ['https://minexustv.vercel.app'];
  var STORAGE_KEY = 'mx_domain_cfg';

  function normOrigin(raw, fallback) {
    if (!raw || typeof raw !== 'string') return fallback;
    var s = raw.trim().replace(/\/+$/, '');
    if (!s) return fallback;
    if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
    try {
      var u = new URL(s);
      return 'https://' + u.host;
    } catch (_) {
      return fallback;
    }
  }

  function readCached() {
    try {
      var raw = win.localStorage && win.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch (_) {}
    return {};
  }

  var cached = readCached();
  function resolveBackend(raw) {
    var o = normOrigin(raw, DEFAULT_BACKEND);
    return LEGACY_BACKENDS.indexOf(o) !== -1 ? DEFAULT_BACKEND : o;
  }

  var state = {
    primaryDomain: normOrigin(cached.primaryDomain, DEFAULT_PRIMARY),
    backendOrigin: resolveBackend(cached.backendOrigin),
    // OWNER DIRECTIVE (2026-12): mizanflix.vercel.app must NOT auto-redirect.
    // Both domains (vercel.app + web.app) serve the full site independently;
    // only /api/* keeps bridging to the Vercel edge backend either way.
    // Flag stays readable for SEO/share logic, but the redirect is disabled
    // in shouldBridgeToPrimary() below regardless of RTDB/cached value.
    redirectToPrimaryDomain: typeof cached.redirectToPrimaryDomain === 'boolean' ? cached.redirectToPrimaryDomain : false
  };

  function isLocalHost() {
    var h = (win.location && win.location.hostname) || '';
    return h === 'localhost' || h === '127.0.0.1' || h.endsWith('.local');
  }

  function isVercelHost() {
    var h = ((win.location && win.location.hostname) || '').toLowerCase();
    try {
      var backendHost = new URL(state.backendOrigin).hostname.toLowerCase();
      return h === backendHost || h.endsWith('.vercel.app');
    } catch (_) {
      return h.endsWith('.vercel.app');
    }
  }

  function isProductionVercelHost() {
    var h = ((win.location && win.location.hostname) || '').toLowerCase();
    try {
      var backendHost = new URL(state.backendOrigin).hostname.toLowerCase();
      return h === backendHost;
    } catch (_) {
      return h === 'mizanflix.vercel.app' || h === 'minexustv.vercel.app';
    }
  }

  function isPrimaryHost() {
    var h = ((win.location && win.location.hostname) || '').toLowerCase();
    try {
      return h === new URL(state.primaryDomain).hostname.toLowerCase();
    } catch (_) {
      return h === 'minexustvs.web.app';
    }
  }

  /* Resolves any /api/... path to the fastest Vercel Backend origin when hosted on
     minexustvs.web.app (or any custom domain), and stays same-origin on Vercel/localhost. */
  function apiUrl(path) {
    var p = String(path || '');
    if (/^https?:\/\//i.test(p)) return p;
    if (!p.startsWith('/')) p = '/' + p;
    if (isLocalHost() || isVercelHost()) return p;
    return state.backendOrigin + p;
  }

  /* Public canonical origin used for SEO canonical tags, sitemaps, and share links. */
  function publicOrigin() {
    if (isPrimaryHost()) return win.location.origin;
    if (state.redirectToPrimaryDomain) return state.primaryDomain;
    return win.location.origin || state.primaryDomain;
  }

  /* Share origin: always prefers primaryDomain (minexustvs.web.app) on production
     hosts; stays on active preview host when previewing PR branches. */
  function shareOrigin() {
    if (isPrimaryHost() || (isProductionVercelHost() && state.redirectToPrimaryDomain)) {
      return state.primaryDomain;
    }
    return win.location.origin || state.primaryDomain;
  }

  /* Social crawlers need the serverless HTML preview, not the static Firebase
     SPA shell. Keep ordinary navigation and canonical URLs per-host, but use
     the metadata-capable backend for newly generated share links. The path,
     query string, episode coordinates and referral code are unchanged. */
  function previewShareOrigin() {
    if ((isPrimaryHost() || isProductionVercelHost()) && state.backendOrigin) {
      return state.backendOrigin;
    }
    return shareOrigin();
  }

  function shouldBridgeToPrimary() {
    // DISABLED: never bounce visitors off mizanflix.vercel.app — both
    // domains work standalone (web.app stays reachable for those who can
    // open it, vercel.app stays reachable for those who can't). Re-enable
    // only on explicit owner request.
    return false;
    /* eslint-disable no-unreachable */
    if (!state.redirectToPrimaryDomain) return false;
    if (isLocalHost() || isPrimaryHost()) return false;
    // Only bridge the exact production Vercel domain (mizanflix.vercel.app) so
    // PR Preview URLs (*-git-*.vercel.app) remain directly testable on Vercel!
    if (!isProductionVercelHost()) return false;
    var path = (win.location && win.location.pathname) || '/';
    var search = (win.location && win.location.search) || '';
    // Never redirect Admin Control Room, API endpoints, verification files, or explicit ?stay=vercel
    if (/^\/(admin|admin-recover|api\/|google[a-zA-Z0-9_-]+\.html)/i.test(path)) return false;
    if (/[?&]stay=vercel\b/i.test(search)) return false;
    return true;
  }

  function maybeRedirectToPrimary() {
    if (!shouldBridgeToPrimary()) return false;
    try {
      var target = state.primaryDomain + win.location.pathname + win.location.search + win.location.hash;
      win.location.replace(target);
      return true;
    } catch (_) {
      return false;
    }
  }

  /* BOTH production hosts are intentional (Mizanora Org brief):
     minexustvs.web.app (Firebase) and mizanflix.vercel.app (Vercel) are
     independently valid deployments — NOT a redirect bug. Canonical tags
     are therefore PER-TARGET: whichever production host is actually serving
     the page canonicalizes to itself; preview/local hosts fall back to the
     configured primary. Mirrors lib/domain.js resolvePerTargetCanonical(). */
  var PRODUCTION_HOSTS = ['minexustvs.web.app', 'mizanflix.vercel.app'];
  function canonicalOrigin() {
    var h = String((win.location && win.location.hostname) || '').toLowerCase();
    if (PRODUCTION_HOSTS.indexOf(h) !== -1) return 'https://' + h;
    return state.primaryDomain;
  }

  function syncHeadCanonical() {
    try {
      var canonicalBase = canonicalOrigin();
      var path = win.location.pathname || '/';
      var cleanPath = path === '/index.html' ? '/' : path;
      var canonicalHref = canonicalBase + cleanPath;
      var link = win.document.querySelector('link[rel="canonical"]');
      if (link) link.setAttribute('href', canonicalHref);
      var ogUrl = win.document.querySelector('meta[property="og:url"]');
      if (ogUrl && !win.location.search.includes('watch=')) {
        ogUrl.setAttribute('content', canonicalHref);
      }
    } catch (_) {}
  }

  function applyRuntimeConfig(seo) {
    if (!seo || typeof seo !== 'object') return;
    state.primaryDomain = normOrigin(seo.primaryDomain, DEFAULT_PRIMARY);
    state.backendOrigin = resolveBackend(seo.backendOrigin);
    if (typeof seo.redirectToPrimaryDomain === 'boolean') {
      state.redirectToPrimaryDomain = seo.redirectToPrimaryDomain;
    }
    try {
      if (win.localStorage) {
        win.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      }
    } catch (_) {}
    syncHeadCanonical();
    maybeRedirectToPrimary();
  }

  // Run immediate cached check on load for 0ms seamless domain cover when enabled
  if (state.redirectToPrimaryDomain) {
    maybeRedirectToPrimary();
  }

  win.MX_DOMAIN = {
    DEFAULT_PRIMARY: DEFAULT_PRIMARY,
    DEFAULT_BACKEND: DEFAULT_BACKEND,
    get primaryDomain() { return state.primaryDomain; },
    get backendOrigin() { return state.backendOrigin; },
    get redirectToPrimaryDomain() { return state.redirectToPrimaryDomain; },
    isPrimaryHost: isPrimaryHost,
    isVercelHost: isVercelHost,
    isProductionHost: function () {
      var h = String((win.location && win.location.hostname) || '').toLowerCase();
      return PRODUCTION_HOSTS.indexOf(h) !== -1;
    },
    canonicalOrigin: canonicalOrigin,
    allProductionOrigins: PRODUCTION_HOSTS.map(function (h) { return 'https://' + h; }),
    api: apiUrl,
    publicOrigin: publicOrigin,
    shareOrigin: shareOrigin,
    previewShareOrigin: previewShareOrigin,
    applyRuntimeConfig: applyRuntimeConfig,
    syncHeadCanonical: syncHeadCanonical
  };
  win.MX_API = apiUrl;
})(window);
