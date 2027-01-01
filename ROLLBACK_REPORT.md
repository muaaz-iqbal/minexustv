> **Historical document.** 2026-12-25 ke Adsterra-only enforcement ka record.
> 2027-01-01 ko woh poora system (controller, frame, CSS, keys, toggles) delete
> ho gaya; current advertising = **Mizanora Ads only**, dekhein
> [`MIZANORA_ADS.md`](MIZANORA_ADS.md). Neeche ka code is waqt maujood nahi.

# Mizanflix Cinema — Emergency Rollback & Fix

**Date:** 2026-12-25 · **Branch:** `arena/57458cae-minexustv` (base `e88f857`) · **Scope:** Adsterra-only enforcement, grid/carousel restoration, MIZANFLIX YT repair.

**Verification status:** `npm test` → **290 / 290 passing** (42 suites + new `tests/adsterra-rollback.test.mjs`, 7 contract tests).
Every changed block is real, wired code — no placeholders, no TODOs, no disabled stubs.
Asset URLs bumped to `?v=20261225f` on every page that loads a changed file, so no browser serves a stale `ads-engine.js` / `cinema-grade.css` / `player-core.js`.

---

## 1. Root causes

### 1.1 Why the grids and carousels broke

| # | Root cause | Evidence in the old code | Consequence on the live site |
|---|---|---|---|
| G1 | Ad `<div>`s were injected **inside** the horizontal-scroll tracks (`buildRowWithAds`, `interleaveAdCards`) | Rail builders spliced `.channel-card-ad` / `.music-card-ad` into `pieces` | Rail is `display:flex` + `scroll-snap-type:x`; the ad card had a different width/height, so every card after it shifted, `scroll-snap-align` broke, arrow steps (`scrollBy`) landed between cards, and the rail grew taller than its `contain: layout` wrapper → **overlapping rows / clipped posters** |
| G2 | The grid ad card was sized by the **creative**, not by the poster | `gridCard.style.aspectRatio = \`${width}/${height}\`` and a per-creative `min-height` | A `300x250` cell (1.2:1) next to `2/3` posters made the row heights fight each other; `min-height` from a `728x90` forced a 106 px row inside a poster grid → **mixed row heights, cards jumping on scroll** |
| G3 | Shelves rendered with **no result-count guard** | `studios-ui.js` rendered whatever the feed returned | `total_results = 0/1` rows (Sony LIV / SET / Geo PK) drew a rail with one card and a huge empty track → the "empty shelf" look |
| G4 | **Duplicate `ADVERTISEMENT` wrappers** per boundary | `.ad-pair` + a stacked `.ad-banner-slot-native` sibling; two slots inside one boundary | Only one slot can ever fill → the second one paints the `::before` "Advertisement" label over a reserved 266 px box → **empty ad boxes** |
| G5 | Install-bar clearance existed **only for player views**, and was **additive** | `--mx-install-clearance` used on `#viewPlayer` / `#viewLivePlayer`; body used `--bottom-h + --footer-h` | On Home / Movies / Series the fixed `Install Mizanflix Cinema` bar covered the last card row and the bottom ad boundary. `${bottom-h} + ${footer-h} + ${clearance}` counted the fixed tab bar twice → ~120 px of dead space once clearance was added |

### 1.2 Why non-Adsterra providers bled through

| # | Root cause | Old behaviour |
|---|---|---|
| A1 | `_isOn(key)` treated a **missing** toggle as ON | `value !== false` for `undefined` → Monetag vignette, In-Page Push, `libtl.com/sdk.js` and `customSlots` HTML all ran even though Adsterra was configured and enabled. This is the "Monetag pop / redirect / sponsor bleed" |
| A2 | `customSlots` HTML was re-injected on every `app_config/ad_slots` snapshot | Third-party `<script src>` tags accumulated next to the Adsterra banners |
| A3 | The house `SPONSORED` promo could fill **any** failed Adsterra slot | A mismatched creative appeared inside an Adsterra box (and made an empty-looking box look "filled") |
| A4 | Duplicate Adsterra **keys** across sizes | Adsterra reads a page-global `atOptions`; the second `invoke.js` for the same key overwrote the first size's `atOptions` → the 320x50 slot served a 468x60 creative (the "wrong ad size / duplicate ADVERTISEMENT" symptom) |

### 1.3 Why MIZANFLIX YT showed `Video Not Found !` / the wrong episode

| # | Root cause | Old behaviour |
|---|---|---|
| Y1 | Candidate cache key was **not network-scoped** | A hit for the same show on another network was reused |
| Y2 | Channel lock used an **exact string compare** | `HUM TV HD`, `ARY Digital Official`, `ARY Digital HD` were reported as `conflict` for `HUM TV` / `ARY Digital` → every candidate was dropped → permanent "no match" |
| Y3 | The **relaxed** search pass dropped the exact-episode rule | The second pass could hand back E195 / a promo / a compilation when E1 was requested |
| Y4 | **Zero candidates = dead end** | The loader error card was terminal: no failover, no timeout, no handoff → the "hanging / Video Not Found" wall |
| Y5 | Nothing recorded a **successful** upload | Every visit re-searched, so the same episode could resolve differently on each open |

---

## 2. File-by-file fixes

### `ads-engine.js` — provider gate, isolation, dedupe, collapse

- **`_rawOn` / `_flagOn` / `_thirdPartyProvider` / `_adsterraPrimary()` / `_isOn()` / `providerReport()` / `_housePromoAllowed()`**
  Sole-provider enforcement. Adsterra is primary when **any** of its three surfaces is on **and that surface has a real unit configured** (`_resolvedAdsterraUnits().length`, `nativeScriptSrc`, `socialBarScriptSrc`). While primary, `_isOn('monetag')` and `_isOn('customSlots')` are `false` regardless of their own (default-on) switches. Banners-OFF + Native-ON still counts as Adsterra-only. `allowMultiProvider` is the **only** opt-in back to multi-provider, and `housePromos` is a separate opt-in.
- **`_purgeThirdPartyProviders()`** — runs on every sync pass while Adsterra is primary: removes `[data-monetag-raw]`, `script[data-monetag-zone|kind]`, `[data-mx-third-party-ad]`, and steps down the Monetag zone bookkeeping. A config written by an older admin cannot outlive the toggle.
- **`_resolveAdsterraUnits()` / `_resolvedAdsterraUnits()` / `_cacheAdsterraUnits()` / `_adsterraDroppedUnits`** — deterministic size order `320x50, 468x60, 300x250, 336x280, 160x300, 728x90, 970x250, 300x600`; **the first declared size owns a duplicated key**, every later size is dropped *before* `invoke.js` runs. `_configuredSizeForKey(key) !== size` → `_clearSlot` so a key can never execute at a second size.
- **`renderBanner()`** — one `srcdoc` iframe **per slot**, with its own `var atOptions = {key, format:'iframe', height, width, params:{}}`, `sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms"` (no `allow-same-origin` → opaque origin, cannot read the host document or a sibling frame), `referrerpolicy="no-referrer"`, a parent-side fill probe, `postMessage{source:'mizanflix-adsterra', unitId}` verified against `frame.contentWindow`, `SLOT_TIMEOUT_MS = 4000` → retry once → purge → collapse.
- **`_fitGridAd()`** — the ad **card** is always `2/3` (`aspect-ratio: 2/3`), the creative is letterboxed inside it with `--mx-ad-grid-scale = min(1, cellW/creativeW, cellH/creativeH)`. Never the reverse.
- **`_dedupeBoundarySlots()`** — one live slot per `.ad-pair` / `.mx-ad-boundary` / `.ad-grid-card` / `.mx-studio-sponsored`; siblings get `data-ad-duplicate="1"` + `mx-ad-watch-capped` and are collapsed. `_syncSlot`, `_prepareSlotForObservation`, `_managerAllows` and `AdSlotManager.mountSlot` all refuse a duplicate, so no second `atOptions`/`invoke.js` can be created.
- **`_managerFail()` / `_collapseFailedSlot()` / `_capSlot()`** — a failed slot collapses (`display:none`, `data-ad-state="empty"`, no reserved height, no label) instead of borrowing a sponsor creative. `MAX_ACTIVE_INLINE_ADS = 6`.
- **`adConfigReport()`** — `{ duplicateKeys, keyOwners, droppedUnits, provider }` for the admin notice.

### `js/ad-slot-manager.js` — single mount registry

- `housePromosAllowed()` gate + `showHousePromo()` now **returns a boolean** and collapses (via the engine) when house promos are not allowed; `failSlot()` returns that result, so callers can tell "promo rendered" from "collapsed".
- `mountSlot()` refuses `data-ad-duplicate="1"` (`rec.state = 'duplicate'`).
- `HARD_MAX_MOUNTED = 6`, `FALLBACK_MS = 3000` unchanged.

### `js/ad-grid.js` — grid markup contract

- `BANNER_FORMATS` = all 8 sizes.
- `GRID_FORMATS = ['160x300','300x250','336x280']` — only portrait/square units are allowed in a `2/3` poster cell (a `320x50`/`468x60`/`728x90` strip inside a grid cell was root cause **G2**).
- `cardHtml()` emits `<div class="ad-grid-card mx-grid-ad" data-ad-grid-card="1" data-ad-fit="2/3" data-ad-formats="…"><div class="ad-grid-frame">…` — the slot inside the frame is what the engine hydrates.
- `interleaveHtml()` never emits after the last card (`index >= pieces.length - 1`) and `every: 4` is the default cadence.

### `css/cinema-grade.css`

- **State machine made explicit** (`data-ad-state`): `empty → collapsed`, `observing → 1px invisible probe`, `filled → creative`, plus a `:has()` production block with `.mx-grid-ad` / `.ad-grid-frame` / `--mx-ad-grid-scale` and rail guards (`.h-scroll` tracks never contain `.ad-banner-slot` sizing rules).
- **EOF "ROLLBACK SAFETY NET"**: uniform poster cards (`aspect-ratio: 2/3`, `--mx-card-min-w`, single-line `truncate` titles, fixed `--mx-pill-h: 17px` status pill so `Released` badges align across every row), install-bar clearance for body + every `.view.active`, and `.mx-ad-boundary > [data-ad-duplicate="1"]{display:none!important}`.
- **Install clearance uses `max()`, not `+`**: `--mx-install-clearance` published by `js/watch-layout.js` is already a *full* bottom clearance (bar bottom → viewport bottom + bar height + 16 px). Adding it to `--bottom-h + --footer-h` counted the fixed tab bar twice. Now: `padding-bottom: max(calc(bottom-h + footer-h + safe-area), calc(clearance + 12px))`.

### `index.html`

- **Carousels are cards-only.** `buildRowWithAds(items, size)` → `items.map(item => buildCard(item, size))`; `interleaveAdCards(pieces)` → `pieces.join('')`. Applied to Trending/Featured, Live, Music, and the vertical list. Ads now exist only at **section boundaries** (`#mxAdBoundaryHomeTop/HomeMid/HomeWide`, 19 `.ad-pair.mx-ad-boundary` blocks) and inside **2D grids** via `buildGridWithAds` → `AdGrid.interleaveHtml({ rail:false, every:4 })`.
- **Every boundary is single-slot**: the stacked native sibling was removed from each pair, so one boundary = one creative = no orphan label (`G4`).
- **Uniform card contract** for all rows (Trending, Top Rated, Netflix, Hulu, Disney+, HBO, Prime Video, Apple TV+, Paramount+, Peacock, Sony LIV / SET, Geo PK) — `buildCard` emits one pill of fixed height and one truncated title line.
- **MIZANFLIX YT (3-tier ladder, `~9610`–`10250`)**:
  1. `mxYtVerifiedGet(item)` — verified cache keyed **`imdbId:season:episode:networkId`** (`mx_yt_verified_v2`, 30-day TTL, 400-entry LRU cap; movies use `1:1`). Written only when the iframe **actually played** (`mxMountYtIframe(..., onPlay)` → `mxYtVerifiedSet`), deleted on embed failure (`mxYtVerifiedForget`) — including manual picks from the "Top matches" list.
  2. Channel-parameterised exact query (`title + network + SxxExx / Season s Episode e`, `requireExactEpisode:true`).
  3. The same exact-episode query with the network parameter dropped (never the exact-episode rule).
  Zero candidates ⇒ `S._ytLastEmpty` is recorded, the status line says `MIZANFLIX YT has no exact S2E3 upload — switching server…`, and `autoAdvanceServer(item,'source-offline')` continues **PRO → MIZANFLIX 1 → MIZANFLIX YT → clean direct-YouTube card** (search + official channel + Retry). No dead `Video Not Found !` wall, no infinite spinner.
- Policy-page parity for `.ad-slot-policy` labels (see below).

### `js/player-core.js` · `lib/player-core.mjs` (`api/youtube.js` shares the bundle)

- `channelMatchStatus()`: exact match **or whole-word containment** (`HUM TV HD`, `ARY Digital Official`, `ARY Digital HD`) → `match`; a merely different channel → soft `mismatch` (score `-12`, still playable); only an authoritative numeric network-ID contradiction → `conflict` (always dropped).
- `filterYouTubeCandidates()` drops `conflict` always, `mismatch` only when `requireChannelMatch` is set.
- `youtubeCacheKey()` → already network-scoped (`tt1234567:2:3:815` for series, `movie:<base>:<network>` for films); locked by a test so the E195-on-E1 class of bug cannot come back.

### `api/youtube.js`

- `rankEpisode()` hoisted; **pass 1** = exact-episode queries with the network parameter, **pass 2** = the same exact-episode ranking without it (`{ requireExactEpisode: true }` in both). Promos, shorts, reviews, reaction/compilation bait and mismatched episode numbers are filtered in both passes.

### `js/studios-ui.js`

- `FEED_MIN_ITEMS = 2`: rows with fewer than 2 items collapse (`data-mxfeed-state="empty"`, `data-mxfeed-count` written for audit, rail emptied) instead of rendering a one-card shelf (`G3`). The scheduler re-checks `loaded` rows that are below the minimum instead of skipping them forever.

### `admin.html`

- New **Ad Controls** switches: `#toggle-allowMultiProvider` (OFF = Adsterra is the only provider) and `#toggle-housePromos` (OFF = failed slots collapse, no sponsor override). Both default OFF (`AD_TOGGLE_DEFAULT_OFF = ['allowMultiProvider','housePromos']`).
- Live `#adProviderSummary` line states the effective policy; the duplicate-key notice now describes **pruning** (which size kept the key, which were dropped) instead of a vague warning.
- Key fields for all nine Adsterra surfaces already exist and are wired: `adsterra320x50`, `adsterra468x60`, `adsterra160x300`, `adsterra300x250`, `adsterra728x90`, `adsterra970x250`, `adsterra300x600`, `adsterra336x280`, `adsterraNative` (`nativeScriptSrc`), `adsterraSocialBar` (`socialBarScriptSrc`).

### Policy pages (`contact`, `dmca`, `disclaimer`, `privacy-policy`, `terms-of-service`)

- `.ad-slot-policy` keeps its single Adsterra `320x50` unit, but the `Advertisement` pseudo-label and the reserved 50 px box now exist **only** for a confirmed fill (`:not(.ad-banner-visible):not(.mx-house-filled):not(.mx-ad-custom-loaded)` → `content:none`, `display:none`). No empty `ADVERTISEMENT` box anywhere in the site.

### Tests

- New `tests/adsterra-rollback.test.mjs` (7 tests): sole-provider purge, Native-only sole-provider, one-size-per-key pruning, timeout collapse without a house promo, boundary dedupe, `2/3` grid card + zero ad cards in rails, uniform card/clearance CSS + admin policy switches.
- Updated contract suites (`ads-engine-behavior`, `ads-upgrade`, `studios-homefeed-bugs`, `youtube-production`, `studios`, `ad-layout`, `ad-confirmation`, `ad-watch-behavior`) to assert the **new** enforced behaviour instead of the old bleed-tolerant behaviour.

---

## 3. Ad inventory (what runs, where, and how it fails)

| Surface | Sizes | Placement | Isolation | Fail behaviour |
|---|---|---|---|---|
| Banners | `320x50`, `468x60`, `300x250`, `336x280`, `160x300`, `728x90`, `970x250`, `300x600` | Section boundaries (`#mxAdBoundaryHomeTop/HomeMid/HomeWide`, 19 `.mx-ad-boundary`), studio/catalog strips, player-adjacent `300x600`, Movies/Series leaderboards | One `srcdoc` iframe each, own `atOptions`, opaque-origin sandbox | 4 s → retry once → purge → `data-ad-state="empty"` collapse (no label, no height) |
| Grid cards | `160x300`, `300x250`, `336x280` | 2D poster grids only, after every 4 cards, never after the last | `.ad-grid-card` with `2/3` frame, creative letterboxed | Collapses; row height never changes |
| Native Banner | Adsterra native `invoke.js` | One slot at a mid-content boundary | Own script + own `atOptions`, single mount | Collapses |
| Social Bar | Adsterra social-bar script | One sitewide script, toggled by `adsterraSocialBar` | Own `<script data-…>`; removed instantly on toggle-off | Removed |
| Monetag | — | — | **Bypassed** while Adsterra is primary (`allowMultiProvider` opt-in only) | Purged |
| Custom third-party slots | — | — | **Bypassed** while Adsterra is primary | Purged, `data-ad-disabled="1"` |
| House `SPONSORED` promo | — | Failed slots only | `housePromos` opt-in only | Off by default |

Density caps: `MAX_ACTIVE_INLINE_ADS = 6`, `AdSlotManager.HARD_MAX_MOUNTED = 6`, one visible slot per boundary, `cinema-upgrade.js` visible cap 6, `jsdom`-verified.

---

## 4. `/admin` verification checklist

**Toggle policy** (`/admin` → *Monetization → Ad Controls*)

- [ ] `Adsterra Banners` **ON** · `Adsterra Native` ON if you want native · `Adsterra Social Bar` ON if you want the bar.
- [ ] `Allow non-Adsterra providers` **OFF** ← this is what makes Adsterra the sole provider. Leave `Monetag` / `Custom Slots` switches anywhere; they are bypassed while this is OFF.
- [ ] `In-house "SPONSORED" promo` **OFF** ← failed slots then collapse instead of showing an empty ADVERTISEMENT box.
- [ ] `#adProviderSummary` reads **“Sole-provider mode: Adsterra only …”**.

**Keys** (*Monetization → Adsterra*)

- [ ] Every size you use has a **unique** key. `320x50`, `468x60`, `160x300`, `300x250`, `728x90`, `970x250`, `300x600`, `336x280` — one key per size, never the same key in two fields.
- [ ] `Native` field holds the full `//pl…/invoke.js` URL, `Social Bar` holds its own script URL (they are different scripts).
- [ ] After saving, the card's notice lists any **pruned** duplicate (`Shared key pruned — kept 320x50, dropped 468x60 …`) with **zero** entries in the normal case.

**Browser console on https://mizanflix.vercel.app (hard refresh, Ctrl/Cmd-Shift-R)**

```js
MizanflixAdsEngine.providerReport()
// { primary: 'adsterra', adsterraBanners: true, monetag: false, customSlots: false, housePromos: false, allowMultiProvider: false }

MizanflixAdsEngine.adConfigReport().droppedUnits   // [] → no duplicate key, no size conflict

document.querySelectorAll('script[data-monetag-kind],[data-monetag-raw]').length   // 0
document.querySelectorAll('.h-scroll .ad-banner-slot, .h-scroll .ad-grid-card').length // 0
document.querySelectorAll('[data-ad-duplicate="1"]').length                        // 0 visible
[...document.querySelectorAll('.ad-banner-slot')].filter(el => el.dataset.adState !== 'empty' && !el.querySelector('iframe,script')).length // 0 (no empty husks)
```

**Visual pass** — Home / Movies / Series / Studios: every rail is a single row of equal `2/3` posters, one-line titles, equal `Released` badges; no ad card inside any carousel; the bottom row and the last ad boundary sit above the `Install Mizanflix Cinema` bar; the page does not end in a large empty gap.

**MIZANFLIX YT pass** — open a series episode, watch the status line: `MIZANFLIX YT 1/3 …` → plays; the coordinate appears in `localStorage.mx_yt_verified_v2` as `tt1234567:2:3:815`. Re-open → it uses the verified upload immediately. Force an empty search (obscure title) → status line says `…no exact S2E3 upload — switching server…` and playback continues on **MIZANFLIX PRO / MIZANFLIX 1**, ending on the direct-YouTube card — never `Video Not Found !`, never a spinner that never ends. Confirm E1 never plays an E195 upload.

---

## 5. Deploy notes

1. Push the branch → Vercel build (no env-var or API changes; `api/youtube.js` keeps its existing contract and only adds the exact-episode fallback pass).
2. Cache-busting is already applied (`?v=20261225f` on `ads-engine.js`, `css/cinema-grade.css`, `js/ad-grid.js`, `js/ad-slot-manager.js`, `js/player-core.js`, `js/studios-ui.js` across all 14 pages).
3. `npm test` must stay at 290/290 before promoting to production.
4. Watch the first minutes with the console checks from §4 — they are the same assertions the new test suite locks in.

## 6. If something still looks wrong

- **A box still looks empty** → it is `data-ad-state="pending"` (1 px, invisible) for at most 4 s; anything persisting is `empty` and collapsed. Check `adConfigReport().droppedUnits` — a duplicate key means that size has no live unit by design.
- **An ad appears inside a rail** → a stale `index.html` is being served; check the document for `?v=20261225f`.
- **Non-Adsterra creative appears** → check `providerReport().allowMultiProvider`; if `true`, someone re-enabled multi-provider in /admin.
- **YT shows a promo** → the verified entry for that coordinate is wrong; clear `localStorage.mx_yt_verified_v2` (or wait for the 30-day TTL) and re-play the episode — a new entry is written only after the upload actually plays.
