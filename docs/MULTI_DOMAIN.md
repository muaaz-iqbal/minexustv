# Mizanflix Cinema — Multi-Domain Deployment

Mizanflix Cinema runs on **two production hosts at the same time**. Both are
intentional, active deployments — never redirect one to the other and never
remove either:

| Host | Role |
| --- | --- |
| `https://minexustvs.web.app` | Firebase Hosting (static `firebase-dist`). Primary canonical domain. |
| `https://mizanflix.vercel.app` | Vercel. Serves `/api/*` serverless functions **and** the full site. Backend origin for Firebase Hosting. |

## How traffic flows

- **Vercel** (`mizanflix.vercel.app`) serves everything: static pages plus the
  `/api/*` serverless functions (`vercel.json`).
- **Firebase Hosting** (`minexustvs.web.app`) serves the static build
  (`firebase-dist`, produced by `node scripts/build-firebase.mjs`) and
  **302-redirects `/api/*` to Vercel** (`firebase.json` → `redirects`), so API
  calls work identically from either host.
- The client (`mx-domain.js` → `apiUrl()`) only bridges `/api/*` to the Vercel
  origin when the page is served from a non-Vercel, non-local host; on both
  production hosts, relative `/api/*` URLs are used as-is.
- `shouldBridgeToPrimary()` in `lib/domain.js` is intentionally hard-`false`:
  ordinary navigation on either production host stays on that host (bookmarks
  and PWA installs keep working per-install). Social preview links are the
  explicit metadata exception described below.
- New social-share URLs use `MX_DOMAIN.previewShareOrigin()`: on the two
  production hosts this selects the Vercel metadata backend so Telegram and
  WhatsApp receive server-rendered OG/Twitter tags instead of the static
  Firebase SPA shell. The existing `/watch/:id`, `/movie/:id`, `/series/:id`,
  episode query parameters and referral codes are preserved. Preview redirects
  remain same-host/relative; there is no automatic Vercel ↔ Firebase bounce.
- Firebase Hosting remains the static SPA for legacy clean paths. It cannot
  proxy an arbitrary external rewrite destination, so do not replace its
  `/watch`, `/movie`, `/series`, or `/actor` SPA rewrites with an external
  URL; newly generated social links use the Vercel metadata URLs above.

## Canonical URLs (per-target)

`lib/domain.js` (`resolvePerTargetCanonical`) and `mx-domain.js`
(`canonicalOrigin()`) implement the same rule:

- A request arriving on a recognized production host canonicalizes to
  **itself** (that host + path).
- Preview deployments, localhost, and unknown hosts canonicalize to the
  primary `https://minexustvs.web.app`.
- An explicit `?domain=` override wins when present.

Static pages (`about.html`, blog posts) ship a primary-domain canonical in
their `<head>`; the app shell computes its canonical at runtime per host.

## CORS

`lib/domain.js` defines exactly two production origins:

```js
PRODUCTION_ORIGINS = [
  'https://minexustvs.web.app',
  'https://mizanflix.vercel.app',
]
```

`setCorsHeaders()` echoes the request `Origin` back **only** when it is one of
those two origins (plus `http://localhost:*` / `http://127.0.0.1:*` for local
dev). Any other origin receives `Access-Control-Allow-Origin: *` without
credentials, so public GET APIs keep working while credentialed calls stay
restricted to our own hosts.

## PWA

`manifest.json` uses **relative** URLs (`"id": "/"`, `"start_url": "/"`,
`"scope": "/"`, root-relative icons/shortcuts), so the same manifest installs
correctly from both hosts and each install scopes to its own origin.
`sw.js` is served `no-cache` on both platforms.

The floating install bar (`#pwaBanner`) reserves safe-area bottom space while
visible (`body.pwa-visible`, see `css/cinema-grade.css`) so it never overlaps
cards, the synopsis, or the footer credit *"Developed by Muaaz Iqbal & MI Org
Partners"*. Dismissing it starts a **7-day cooldown** (`mx_pwa_dismissed` in
localStorage, `{v, ts}`); once the app is actually installed it never shows
again. Legacy permanent dismissals are migrated to a fresh timestamp so they
expire after one cooldown window.

## Firebase console checklist (cannot be automated from code)

These one-time settings live in the Firebase Console, not the repo — verify
them whenever domains change:

1. **Authentication → Settings → Authorized domains**: must contain BOTH
   - `minexustvs.web.app`
   - `mizanflix.vercel.app`
   (Otherwise sign-in popups/redirects fail on the missing host.)
2. **Authentication providers**: Google (and any enabled provider) must be
   allowed for both hosts — same Authorized domains list governs this.
3. **Realtime Database rules**: publish `database.rules.json`
   (`firebase deploy --only database`) so `stream_reports`, per-user
   history/watchlist/likes, and the leaderboard sync from both hosts.
4. **Hosting**: after `npm run build:firebase`, deploy with
   `firebase deploy --only hosting` so `minexustvs.web.app` picks up the new
   static build. Vercel deployments are automatic from the repo.

## Deploying a change to both hosts

```bash
npm test                          # hygiene + calendar + smoke suites
node scripts/build-firebase.mjs   # produces firebase-dist/
firebase deploy --only hosting,database   # minexustvs.web.app
# Vercel: push to main (auto-deploys) or `vercel --prod`
```

## Troubleshooting

- **Sign-in works on one host only** → check Authorized domains (above).
- **API 404/CORS on `minexustvs.web.app`** → confirm the `/api/*` 302 redirect
  in `firebase.json` is deployed and Vercel functions are healthy.
- **Wrong canonical in share previews** → per-target rule above; previews and
  localhost intentionally collapse to the primary domain.
- **Old JS after deploy** → both hosts serve HTML/JS `no-cache`
  (`must-revalidate`); hard-refresh once, and bump the `sw.js` cache name when
  changing SW behavior.
