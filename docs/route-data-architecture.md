# Mizanflix Cinema — Route & Data Architecture

> Canonical reference for how the SPA routes, the two static hosts (Vercel +
> Firebase Hosting), the serverless API surface, and the sitemap family fit
> together. Update this file whenever a route, rewrite, or data source changes.

_Last reviewed: 2026-12-20 (Actors Hub, full-screen Search, sitemap family,
player Download)._

---

## 1. Hosts & canonical domain

| Host | Role | Notes |
|---|---|---|
| `https://minexustvs.web.app` | **Canonical** (GSC property) | Firebase Hosting; all `<link rel=canonical>`, Open Graph URLs, sitemaps and `robots.txt` must use this origin |
| `https://mizanflix.vercel.app` | Vercel deployment mirror | Same SPA + API; never appears in canonical/sitemap/robots output |
| Custom domains | Optional aliases | `lib/domain.js` resolves `PRIMARY` from admin `seo.primaryDomain`, else the request host, restricted to configured site hosts |

Rules that keep GSC happy:

- One canonical origin for every URL emitted by `api/sitemap.js` (including
  its combined RSS feed handler), blog posts and meta tags — **no mixed origins
  between sitemap and canonical**.
- Sitemaps answer `200`, `Content-Type: application/xml; charset=utf-8`, with no
  auth, no redirect, no `noindex` (see §5 checklist).
- `robots.txt` lists every sitemap file with absolute canonical URLs.

---

## 2. Client routing (SPA `index.html`)

The app is a hashless SPA. Two mechanisms resolve a URL:

1. **Deep-link boot** (end of the main inline script): `pathViewMap` maps
   pathname → view and calls `switchView()`; regex branches handle ID paths.
2. **In-app navigation**: any element with `data-view="<name>"` (nav tabs, home
   quick pills, side panel) triggers `switchView('<name>')`, which renders
   `#view<Name>` and reveals the active nav tab.

| Path | View id | Entry points | Notes |
|---|---|---|---|
| `/` | `viewHome` | default | rows: trending / releases / bollywood / series / music preview |
| `/movies`, `/series` | `viewMovies` / `viewSeries` | nav, quick pills | `?imdb=` deep-links open the player |
| `/live` | `viewLive` | nav | Live TV grid → `openLivePlayer` (nocookie embeds) |
| `/music` | `viewMusic` | nav | `#musicSearchInput` + API-backed rows |
| `/calendar` | `viewCalendar` | nav | `js/calendar-ui.js` (`MX_CALENDAR`): month grid + agenda, Region/Type/Language/Status/Sort/TZ filters, Remind → RTDB, `.ics` export, countdown badges |
| `/islamic`, `/quran` | `viewIslamic` | side panel | daily ayat + prayer times |
| `/leaderboard` | `viewLeaderboard` | nav | top streamers dashboard |
| `/actors` | `viewActors` | **nav tab + home quick pill** | Actors Hub: TMDB ranking rails (Trending / Popular / Fresh / Pakistani / Indian) + Actors News feed |
| `/actor/{tmdbId}` | `viewActor` | search results, blog links, deep link | Actor Detail: bio, known-for, filmography grid (Watch via `API.search` → `openPlayer`, Trailer via `/api/youtube`), IMDb/TMDB external links |
| `/media` | `viewMedia` | nav tab + home quick pill | YouTube-only Media feed: Trending Trailers / Cinema Shorts / Interviews / Entertainment News rows + YouTube search (videos + Shorts → theater / 9:16 modal) |
| `/search` | `viewSearch` | nav, Ctrl+K / `/` palette | full-screen search: fuzzy correction, intent chips (IMDb-id instant stream, Live-TV channel), grouped feeds (Movies, Series, Actors, Live TV, Music, Blogs) |
| `/watch/{imdbId…}` | player | player, cards | Custom Player shell (embed + native direct source) |
| `/movie/{imdbId…}`, `/series/{imdbId…}` | player | cards, sitemaps | same player flow with `?imdb=` fallback |
| `/about`, `/blog/*`, `/privacy-policy`, `/terms-of-service` | static HTML | robots-allowed | served as files, not SPA views |

Per-tab search: **Movies** and **Series** tabs each have a glass **command bar**
(`.cmdbar` — compact height, focus ring, Ctrl+K palette hint, instant clear,
recent + AI-typo suggestion dropdown, and a Relevance/Rating/Year sort select;
results are title-deduplicated before rendering), the **Actors** tab searches
TMDB persons inline with the same bar (origin filters: Pakistani, Indian,
Turkish, Global; filmography Watch resolves the IMDb tt-id via TMDB
`external_ids` for a direct Custom Player launch), the **Calendar** search box
does a cross-month global release search (`api/releases?action=search`) with
month-scoped filtering as fallback, and the **Media** tab searches YouTube
directly. Media results carry **instant category chips** (All / VOD /
Trailers / Shorts / Interviews / Live, client-side filter) and a per-query
localStorage cache: a true offline state (`navigator.onLine === false`) says
"You're offline", while online API/quota/CORS failures show the cached
results instead of a false connection error. The theater embed has a real
iframe load/timeout detector with poster + Open on YouTube + Retry +
**Next Available Clip / Trailer** fallback, and its chrome never wraps
(icon-compact below 560px). The PWA install prompt is a compact
dismissible/collapsible pill
(`body.pwa-visible` / `body.pwa-nudge-visible` reserve the bottom safe space;
the real install banner replaces the nudge — never two prompts at once).

Keyboard: `Ctrl+K` or `/` opens the **command palette** (TYPE / REGION / GENRE /
YEAR / MIN / RECENT / TRENDING filters) — it coexists with `/search` and is
untouched by the full-screen page.

---

## 3. Host rewrites (must stay in sync)

### Vercel (`vercel.json`)

- SPA paths → `/index.html`: `/`, `/movies`, `/series`, `/live`, `/music`,
  `/calendar`, `/leaderboard`, `/account`, `/islamic`, `/quran`, `/search`,
  **`/actors`**, **`/actor/:id`**, `/watch/*`, `/movie/*`, `/series/*`.
- Static-doc paths → their `.html` files: `/about`, `/blog`, per-slug `/blog/*`
  (explicitly listed), `/privacy-policy`, `/terms-of-service`.
- **Sitemap family → API (live)**: `/sitemap.xml`, `/sitemap-index.xml`,
  `/sitemap-movies.xml`, `/sitemap-actors.xml`, `/sitemap-blog.xml` →
  `/api/sitemap[?type=…]` — static files in `dist/` win when present, so the
  build-time copies act as fast/primary and these rewrites as the fallback.
- `/api/*` → serverless functions in `api/`. The RSS endpoints
  `/api/feed`, `/feed.xml` and `/rss.xml` rewrite to
  `/api/sitemap?endpoint=feed`, so feed and sitemap share one function and the
  project stays within Vercel's 12-function Hobby limit.

### Firebase Hosting (`firebase.json` → `hosting`)

- Same SPA + static-doc rewrites (glob forms: `/movie/**`, `/blog/**`…), plus:
  - `/actors` → `/index.html`
  - `/actor/**` → `/index.html`
  - per-slug blog rewrites (each new blog post **must** add one):
    `/blog/<slug>` → `/blog/<slug>.html`
  - **no sitemap rewrites**: Firebase Hosting has no API route — sitemaps are
    the build-gated static copies only (`build-firebase.mjs` fetches all five
    from the Vercel backend and gates each on `<urlset`/`<sitemapindex`+`<loc`;
    a gate failure leaves the file missing and is warned loudly).
- Header rules: global security headers; `/admin*` → `noindex` + `DENY`;
  **every `sitemap*.xml` path** → `Content-Type: application/xml; charset=utf-8`
  + `Cache-Control: public, max-age=1800`.
- `/robots.txt` on Vercel is dynamic (`api/seo-verify?mode=robots`) and lists
  all five sitemaps for the serving host; Firebase serves the build-written
  `robots.txt` (same five lines, canonical domain).

---

## 4. Data sources (who feeds what)

| Concern | Source | Consumed by |
|---|---|---|
| Titles (movies/series), posters, IMDb ids | Cinemeta/Stremio catalogs (`v3-cinemeta.strem.io`) + TMDB trending/discover | home rows, search, player detection, sitemap titles |
| Actor pages (bio, credits, profiles) | TMDB person APIs (`tmdbEnabled()` + `TMDB_API_KEY` from admin app_config) | Actors Hub rails, `/actor/{id}` detail, `mxSearchActors` |
| Release calendar & home releases | `/api/releases` (TMDB release windows, date-only honesty) | `/calendar`, home New & Upcoming row |
| YouTube media (trailers, Shorts, music, live/news, actors news) | `/api/youtube` (normalised `videos`/`shorts`) | theater modal, Shorts rail, music search, Live TV, Actors News |
| Music | `/api/music` (normalised songs) | Music view + search Music group |
| Streaming sources | Firebase RTDB `custom_servers` → `/api/resolver` (allowlist → pattern candidates → verified classify) | Custom Player `tryDirectSource` → native MP4/HLS, embed fallback, failover, **Download** |
| Download | `/api/download` (allowlisted direct files only, SSRF-guarded, 120 MB cap) | player Download button (honest fallback otherwise) |
| Config (servers, language matrix, spotlight, TMDB/Groq keys, SEO) | RTDB `app_config` via `lib/domain.js` | admin + all serverless APIs |
| Blog content | static HTML in `blog/` + `blog/index.html` cards | `/blog/*`, sitemap-blog |
| Ads | `ads-engine.js` (zero-CLS fixed-height slots) | pages + blog posts |

**Download trust model** (safe by construction): client sends a resolved
direct-file URL → server allows only `https`, no credentials, public DNS
(assertPublicHostname on every redirect hop), and hostname ∈ shared media
allowlist ∪ origins of admin-configured Firebase servers (60 s RTDB cache) →
media content-type only → 120 MB streaming cap → `Content-Disposition:
attachment`. DRM, proxied, YouTube and adaptive-only sources never produce a
download; the UI shows a non-breaking fallback toast instead.

---

## 5. Sitemap pipeline & headers checklist

### Generator

`api/sitemap.js` is the single generator for the whole family (`?type=`):

| URL | Output | Contents |
|---|---|---|
| `/api/sitemap` (or `?type=full`) | `<urlset>` | static routes + `/blog/*` + movie/series title URLs (Cinemeta+TMDB, deduped, slugified) + `/actor/{tmdbId}` |
| `?type=index` | `<sitemapindex>` | children: `sitemap.xml`, `sitemap-movies.xml`, `sitemap-actors.xml`, `sitemap-blog.xml` |
| `?type=movies` | `<urlset>` | movie pages only |
| `?type=actors` | `<urlset>` | TMDB trending+popular persons → `/actor/{id}` (profile image image: tags) |
| `?type=blog` | `<urlset>` | static `/blog/{slug}` list (must mirror `blog/*.html` + firebase rewrites) |
| `?format=json` | JSON summary | Admin Control Room inspector |

### Build (`scripts/build-firebase.mjs`)

1. Fetches all five XMLs scoped with `?domain=<PRIMARY>`.
2. **Gate per file**: must contain `<urlset` **or** `<sitemapindex` **and** `<loc`
   → written to `public/`; otherwise warn (live rewrite fallback still serves it).
3. Rewrites `robots.txt` with five absolute `Sitemap:` lines on PRIMARY.

### Headers checklist (every sitemap URL, both hosts)

- [x] HTTP 200 (API branch; no redirects — vercel/firebase rewrites are
      internal, static copies are direct files)
- [x] `Content-Type: application/xml; charset=utf-8` (API `sendXml`; firebase
      header rules for all five paths; Vercel serves the API content-type)
- [x] No auth, no `noindex`/`X-Robots-Tag` on sitemap paths
- [x] UTF-8 escaping via `escapeXml` (`& < > " '`)
- [x] Canonical origin only: `https://minexustvs.web.app/...` (resolveSameHostSiteUrl
      + `?domain=` build scoping) — never `mizanflix.vercel.app`
- [x] `robots.txt` (root + build output) lists all five files
- [x] Cached: `public, s-maxage=1800, stale-while-revalidate=43200` (API),
      `public, max-age=1800` (firebase static)

### When you add…

- **a blog post** → create `blog/<slug>.html`, add a card in `blog/index.html`,
  add the path to `STATIC_ROUTES` in `api/sitemap.js`, add a per-slug rewrite in
  `firebase.json` (+ `vercel.json` if not covered by a glob).
- **a SPA view** → add `pathViewMap` entry, `switchView` branch, nav/quick-pill
  `data-view`, vercel + firebase rewrites, and a `STATIC_ROUTES` entry when it
  should be indexed.
- **an actor deep link source** → `/actor/{tmdbId}` already covered by rewrites
  and `sitemap-actors.xml`.

---

## 6. Test coverage

`npm test` (node --test, jsdom harness where needed):

- `tests/sitemap-download.test.mjs` — sitemap family branches (index children,
  blog slugs, movie urlset, full = urlset), download endpoint validation
  (missing/bad URL, credential URLs, non-http schemes, non-allowlisted host,
  private-IP guard) and Actors/Download/nav wiring assertions.
- `tests/resolver.test.mjs` — resolver classification + SSRF guards.
- `tests/ui-smoke.test.mjs` / `upgrade-ui.test.mjs` — DOM smoke + upgrade wiring.
- `tests/calendar.test.mjs`, `tests/security.test.mjs`, `tests/rtdb-rules.test.mjs`
  — calendar logic, security helpers, database rules.
