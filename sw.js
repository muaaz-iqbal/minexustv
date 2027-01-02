/* Mizanflix Cinema — Service Worker v14 (2026 UI/UX reconciliation)
   - Network-first for public app shell with clean offline fallback
   - Versioned JS/static assets use stale-while-revalidate for repeat visits
   - STRICTLY NEVER caches /admin, /admin-recover, /api/*, auth, or private data
   - Only caches verified HTTP 200 responses
   - Supports explicit SKIP_WAITING activation when user confirms update prompt */

const CACHE_VERSION = 'mizanflix-cinema-v54-20270102nowirelive';
const STATIC_CACHE = CACHE_VERSION + '-static';

const PRECACHE_ASSETS = [
  '/manifest.json',
  '/icons/icon-192.png'
];

// Hosts/paths that must NEVER be cached or intercepted
const BYPASS_PATTERNS = [
  '/admin', '/admin.html', '/admin-recover', '/admin-recover.html',
  '/login', '/login.html', '/api/', 'mizanflix.vercel.app/api/', 'mizanora.vercel.app/api/ads',
  // Only remote Firebase services are private/bypassed. The local, static
  // /vendor/firebase-compat.js bundle is safe to cache for repeat visits.
  'firebaseio', 'firebasedatabase.app', 'googleapis',
  'multiembed', 'autoembed', 'vidlink', 'vidsrc', 'smashystream', '2embed', 'kriss424',
  'youtube', 'ytimg', 'googlevideo',
  'cinemeta', 'strem.io',
  'themoviedb', 'image.tmdb',
  'iptv-org', 'nowire-live-bridge', 'jsdelivr', 'raw.githubusercontent', '.m3u', '.m3u8', '.mpd', '.ts',
  'metahub.space', 'alquran.cloud'
];

function shouldBypass(url) {
  return BYPASS_PATTERNS.some((p) => url.includes(p));
}

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(
    caches.open(STATIC_CACHE)
      .then((cache) => cache.addAll(PRECACHE_ASSETS))
      .catch(() => {})
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== STATIC_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = req.url;

  if (req.method !== 'GET' || shouldBypass(url)) return;

  let sameOrigin = false;
  let pathname = '';
  try {
    const parsed = new URL(url);
    sameOrigin = parsed.origin === self.location.origin;
    pathname = parsed.pathname;
  } catch {
    return;
  }
  if (!sameOrigin) return;

  // Double-guard: never cache admin routes, API routes, or verification files
  if (/^\/(admin|admin-recover|login(?:\.html)?|api\/|google[a-zA-Z0-9_-]+\.html)/i.test(pathname)) return;

  const isHTML = req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html');
  const isAppShell = pathname === '/' || pathname === '/index.html';
  // HTML and the small domain bootstrap stay network-first. Versioned JS and
  // the local Firebase bundle use the static cache branch below, so repeat
  // visits do not revalidate every module on the main thread.
  const isAppScript = pathname === '/mx-domain.js';

  if (isHTML || isAppShell || isAppScript) {
    e.respondWith((async () => {
      const cache = await caches.open(STATIC_CACHE);
      try {
        const netRes = await fetch(req, { cache: 'no-cache' });
        if (netRes && netRes.ok && netRes.type === 'basic') {
          cache.put(req, netRes.clone()).catch(() => {});
        }
        return netRes;
      } catch {
        const cached = (await caches.match(req, { ignoreSearch: true })) || (isHTML ? await caches.match('/') : null);
        if (cached) return cached;
        return new Response(
          '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mizanflix Cinema — Offline</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#08090d;color:#f3f4f8;font-family:system-ui,sans-serif;text-align:center;padding:24px}.box{max-width:380px}h1{font-size:20px;margin-bottom:8px;color:#d4af37}p{color:#9ca3b5;font-size:14px;line-height:1.6}button{margin-top:16px;padding:10px 20px;border-radius:10px;border:none;background:#d91e2a;color:#fff;font-weight:700;cursor:pointer}</style></head><body><div class="box"><h1>Mizanflix Cinema is Offline</h1><p>Check your internet connection and retry to load live movies, series, and the release calendar.</p><button onclick="location.reload()">Retry</button></div></body></html>',
          { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
        );
      }
    })());
    return;
  }

  // Static assets (icons, manifest): stale-while-revalidate
  e.respondWith(
    caches.match(req).then((cached) => {
      const net = fetch(req).then((res) => {
        if (res && res.ok && res.type === 'basic') {
          caches.open(STATIC_CACHE).then((c) => c.put(req, res.clone())).catch(() => {});
        }
        return res;
      }).catch(() => cached);
      return cached || net;
    })
  );
});

self.addEventListener('message', (e) => {
  if (e.data === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
