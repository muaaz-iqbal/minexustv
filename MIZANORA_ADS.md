# Mizanora Ads — retired on purpose (ads are OFF)

> **Status: the site serves no advertising.** Owner ke request par (2027-01-01) har page se
> ad markup, ad script, ad stylesheet aur ad cookies hata diye gaye hain. `index.html`,
> `blog/*`, policy pages aur `deals` — kahin bhi ek bhi slot nahi hai; `npm test` isi baat ko
> assert karta hai (`tests/ad-layout.test.mjs`, `tests/policy-ad-css.test.mjs`).
>
> Engine (`js/mizanora-ads.js`), grid helper (`js/ad-grid.js`) aur stylesheet
> (`css/mizanora-ads.css`) repo me maujood aur tested hain, lekin koi page unhe load nahi karta.
> Admin → Monetization sirf key test karta hai.
>
> ### Turn ads back on (jab chahein)
> 1. `js/mizanora-ads.js` + `css/mizanora-ads.css` ke `<link>`/`<script>` tags page ke `<head>`/body end me wapas daalein
>    (`?v=` cache-buster ke saath).
> 2. Jahan ad chahiye wahan `<div data-mz-ads="banner"></div>` (ya `product` / `video`) mount karein.
> 3. Admin → Mizanora Ads me key paste karke **Test API now** chalayein (`ok: true` chahiye).
> 4. `sw.js` ka `CACHE_VERSION` bump karein, phir Ctrl+Shift+R.

# MIZANORA ADS — site ka wahid ad system (v2)

**Status:** Adsterra, uska iframe document (`ad-frame.html`), uska controller
(`js/ad-controller.js`), uske 8 banner keys, uske toggles aur uske do
stylesheets — sab **delete** ho chuke hain. Site par har ad ab sirf
**Mizanora Ads API** se aata hai, aur `js/mizanora-ads.js` khud render karta
hai. Koi iframe, koi third-party loader, koi fallback network nahi.

---

## 1. Files

| File | Kaam |
| --- | --- |
| `js/mizanora-ads.js` | **Wahid ad engine** (`window.MizanoraAds`). Slots claim karta hai, `/api/ads/serve` se creatives laata hai, render + rotate + track karta hai. |
| `css/mizanora-ads.css` | **Wahid ad stylesheet**. Khali slot `display:none`; sirf `.mz-ad-filled` visible; banner / product / video / grid card / house card sab yahin. |
| `js/ad-grid.js` | Poster grid aur feed ke andar ad cells (`MizanoraAds.placement().gridInterval`, phir `MizanoraAds.scan()`). |
| `admin.html` → **Mizanora Ads** card | Key, host, slot type, count, rotation, house ads, API test, debug. `app_config/mizanoraAds` me save. |

Deleted forever (dobara na banaayein): `ad-frame.html`, `js/ad-controller.js`,
`css/adsterra-slot.css`, `css/ad-slot-states.css`, `ADSTERRA_SLOTS.md`,
`docs/ad-lifecycle-recovery.md`.

---

## 2. Kaam kaise karta hai

```
page load
  └─ mizanora-ads.js boot
       ├─ config = DEFAULTS ← window.MX_MIZANORA_ADS ← RTDB app_config/mizanoraAds
       ├─ scan(document)
       │    ├─ slot selector: .ad-banner-slot, .mz-ad-slot, [data-mz-ads],
       │    │   .ad-banner-slot-<size>, [id^="mzAdSlot"]
       │    ├─ skip: content rails, retired admin mounts, data-mz-ads="off",
       │    │   data-ad-disabled="1", disabled placement zone, 2nd slot in
       │    │   the same boundary, slot over the per-view density cap
       │    └─ claim → GET {host}/api/ads/serve?key&slot&count
       │         ├─ ads.length > 0  → render (data-mz-source="mizanora")
       │         └─ empty / error    → house creative (data-mz-source="house")
       │                              ya houseAds:false par slot collapse
       ├─ rotate every rotateMs (min 3s) jab ek se zyada creative milein
       └─ impression / click → POST /api/ads/impression | /api/ads/click
```

### Slot states (`data-mz-state`)

| State | Matlab |
| --- | --- |
| `loading` | serve request chal rahi hai (slot invisible rehta hai) |
| `filled` | creative render ho gaya — `data-mz-source="mizanora"` network, `"house"` local |
| `empty` | kuch nahi mila aur house ads off — slot `display:none` |
| `closed` | user ne × dabaya — is load ke liye band |

### Density — per view, not per page

Site SPA hai (ek waqt me ek `.view` visible). Cap har **view** ke andar ginte
hain, warna home view poora budget kha jaata aur Developer / Islamic /
Leaderboard views khali reh jaate. Defaults: `low 2`, `cinemasafe 3`,
`balanced 4`, `high 6`. `app_config/adPlacement.maxAdsPerViewport` isse aur
kam kar sakta hai.

---

## 2b. Real ad kahan se aata hai (research, MIZANORA v31 source se)

`/api/ads/serve` ka poora pipeline (`lib/adsServer.js` → `serveAds()`):

1. `siteMeta/ads.enabled` **false** → `503 { ok:false, error:'Ads are switched off.' }`
2. Key check (`adKeys` collection, SHA-256 hash, prefix `mza_`) → galat / revoked /
   expired hone par `401 Invalid API key.` (ya revoked / expired message)
3. `ads` collection ke campaigns filter: `status === 'active'`, `startAt ≤ now < endAt`,
   daily impression budget baaki (`dailyImpressions` vs `adStats`), aur key ki
   `allowedAds` me `'all'` ya woh campaign id
4. Kuch bhi na bache → `200 { ok:true, ads: [], rotateMs }` — **yeh bhi “kaam kar
   raha hai”**, sirf ad nahi hai
5. Warna `pickAds()` CTR-weighted pick karta hai aur har creative ke saath do signed
   token deta hai (`token` 15 min impression, `ctoken` 2 ghante click)

**Iska matlab:** ad dikhne ke liye shop owner ko Mizanora Admin → **Ads API → Ads**
me ek **active campaign** banani hoti hai (type, headline, sub, CTA, href,
img/video, start–end, priority, Active). Website side par sirf key chahiye — jo
`mza_RHJ…` key hai. Campaign ke baghair koi bhi site ad nahi dikha sakti; sirf
"house" promo dikhega.

### House ads vs network ads

| | Network ad | House ad |
| --- | --- | --- |
| Kahan se | Mizanora `ads` collection | `js/mizanora-ads.js` ke andar `HOUSE_ADS` array (teen Mizanora promos) |
| Badge | `Ad` | `House ad` |
| `data-mz-source` | `mizanora` | `house` |
| Tracking | impression + click POST | kabhi nahi (apni promo hai) |
| Kab | serve ne ad diya | serve ne `ads: []` ya error diya, aur `houseAds: true` |

House ads ka faida: page par khali dabba nahi banta. Band karna ho to Admin →
Mizanora Ads → **House ads** off — phir aisa slot `display:none` ho jata hai.

## 2c. Official integration (Mizanora ke apne embed.js se)

Yeh wahi tareeqa hai jo Mizanora shop **"Give this to the other website"** me
deta hai:

```html
<!-- 1) head me ek line -->
<script async src="https://mizanora.vercel.app/api/ads/embed.js?key=YOUR_API_KEY"></script>

<!-- 2) jahan ad chahiye wahan slot -->
<div data-mz-ads></div>              <!-- auto -->
<div data-mz-ads="banner"></div>
<div data-mz-ads="product"></div>    <!-- product card: photo, name, price -->
<div data-mz-ads="video"></div>      <!-- mp4/webm/HLS/YouTube/FB/IG/TikTok/Vimeo -->
<div data-mz-ads="animation"></div>
<div data-mz-ads="html"></div>
```

`window.MZADS = { key: 'mza_…', rotate: 8000, auto: true }` (script se pehle) se
auto top-banner bhi chalta hai, aur `window.MZADS_API.refresh()` late slots ke
liye.

**Hamari site par yeh dono cheezein maujood hain:**

| Cheez | Kahan |
| --- | --- |
| Har slot par `data-mz-ads="…"` | index, policy pages, blog, aur in-feed grid cells (`data-mz-ads="product"`) |
| Official script | Engine khud inject karta hai (`#mzads-embed`), `renderer: 'official'` par |

### Renderer modes (Admin → Mizanora Ads → Renderer)

| Mode | Kaam |
| --- | --- |
| `official` | Mizanora ka `embed.js` slots bharta hai — bilkul documented integration, magar **har slot par alag serve call** (slow) |
| `native` (default) | Site ka apna renderer: **ek hi cached serve call** (30s), lazy slots, reserved height, ek badge — sab se fast |

**Guardian (dono modes me safety):** official mode me engine har slot ko dekhta
hai; jo slot `officialTimeoutMs` (default 7s) tak khaali rahe — script block,
`ads: []`, ya network error — usko engine khud bhar deta hai (network ad ya house
creative). Aur jab official script baad me woh slot paint kar de, engine turant
us slot ko chhod deta hai (`_handOver`) — double creative kabhi nahi.

Yani: **official API hi asli source hai**, engine sirf guarantee hai ke page par
khali dabba na rahe.

## 3. Config

Runtime precedence: `DEFAULTS` → `window.MX_MIZANORA_ADS` → RTDB
`app_config/mizanoraAds` (live, `on('value')`).

```json
{
  "enabled": true,
  "key": "mza_RHJsd61iapuJXF1dB17XtJy5",
  "host": "https://mizanora.vercel.app",
  "slotType": "auto",
  "count": 3,
  "rotateMs": 8000,
  "requestTimeoutMs": 9000,
  "density": "high",
  "houseAds": true,
  "lazy": true
}
```

Related config: `app_config/adDensity` (`low|balanced|high|cinemasafe`),
`app_config/adPlacement` (`zones`, `maxAdsPerViewport`, `gridInterval`,
`ribbonInterval`).

---

## 4. Public API

```js
MizanoraAds.init(db)              // boot (script khud bhi kar leta hai)
MizanoraAds.scan(root)            // naye DOM nodes ke slots claim karo
MizanoraAds.refresh({retry:true}) // cache clear + sab slots dobara
MizanoraAds.report()              // har slot: state, source, view, error
MizanoraAds.api()                 // last serve: url, status, ok, error, ads
MizanoraAds.providerReport()      // slots / filled / network / house / lastError
MizanoraAds.setConfig({...})      // live apply (admin card yahi use karta hai)
MizanoraAds.config()              // effective config (key masked)
MizanoraAds.releaseAll()          // sab slots wapas khaali
MizanoraAds.version               // "2.0.0"
```

---

## 5. Admin panel (Admin → Monetization → Mizanora Ads)

- **API key / host / slot type / count / rotation** — save karte hi
  `app_config/mizanoraAds` me jaate hain aur `MizanoraAds.setConfig()` se
  foran apply hote hain (page reload ki zarurat nahi).
- **Test API now** — `GET {host}/api/ads/serve?key&slot&count=1` chala kar HTTP
  status + poora JSON dikhata hai. `200 OK` ka matlab ad nahi: `{"ok":true,
  "ads":[]}` ka matlab server par koi scheduled campaign / budget khatam /
  key ka `allowedAds` mismatch hai.
- **House ads** — off karein to network khali hote hi slot collapse ho jaata
  hai (kabhi bhi khali dabba nahi).
- **Rotation test** — `MizanoraAds.refresh({retry:true})`.
- **Debug** — `?adsdebug=1` (ya `?addebug=1`) par live panel `#mxMizanoraDebug`.

---

### Layout stability (koi jhatka nahi)

| Problem | Fix |
| --- | --- |
| Ad aane par page neeche khisakta tha (CLS) | Slot claim hote hi `min-height` reserve (`_reserve()`): banner 96px, product 104px, video `aspect-ratio:16/9` |
| Rotation par height badal ke page hilta tha | `.mz-card { height: 96px }` (mobile 112px) + `_lockHeight()` — pehli paint ke baad height sirf barh sakti hai, ghatti nahi |
| Har 8s me saare ads ek saath flicker | Rotation **staggered** (`setTimeout(random(gap))`) aur sirf **visible** slots rotate hote hain (`getClientRects()`) |
| Rotation ke beech ad khaali frame | Naya creative pehle poora build hota hai, phir ek hi swap; build fail ho to purana creative rehta hai |
| Ad achanak gayab | `_show()` kabhi working slot blank nahi karta; network creative render na ho to house promo par girta hai |
| Fade/pop | `.mz-ad-enter` 220ms, `prefers-reduced-motion` par off |

### Cache note (bahut zaroori)

`sw.js` static assets ko **stale-while-revalidate** deta hai, is liye ad engine aur
uska CSS versioned query string ke saath load hote hain
(`?v=20270102a`). Engine `init()` par apna **critical CSS** khud inject karta hai
(`<style id="mzAdsCritical">`), taake purana cached stylesheet bhi creative ko
ganda na kar sake. CSS/JS change karne par:
`?v=` bump karein + `sw.js` ka `CACHE_VERSION` bump karein.

## 6. Debug / troubleshooting

| Symptom | Check |
| --- | --- |
| Slot dikh hi nahi raha | `?adsdebug=1` → panel me last serve HTTP status. 503/"Ads are switched off" = server config `siteMeta/ads.enabled`. |
| `data-mz-source="house"` | Network ne kuch nahi diya — campaign schedule karein ya house ads chhod dein. |
| Chhoti width ka creative | `mzAdSlot320x50` jaise fixed-size cells content ke hisaab se fit hote hain (`_fit()` inline `!important`). |
| Slot neeche khali | Us view ka density cap khatam — density badhaayein ya `maxAdsPerViewport` hatayein. |
| Sab slots khali | `app_config/mizanoraAds.enabled` false, key invalid, ya `admin.html` (wahan engine kabhi nahi chalta). |

---

## 7. Tests

`tests/mizanora-ads.test.mjs` (jsdom + stubbed fetch) cover karta hai:

- serve se aaya banner/product render hota hai, `rel="noopener sponsored nofollow"`;
- khali answer → house creative, `House ad` badge, koi tracking nahi;
- API error → `data-mz-error` + house fallback, `houseAds:false` par collapse;
- rails / retired mounts / `data-mz-ads="off"` / disabled zone / admin page claim nahi hote;
- per-view density cap aur boundary par ek hi creative;
- impression/click token POST, rotation, `enabled:false` par release;
- har page `mizanora-ads.js` + `css/mizanora-ads.css` load karta hai aur deleted
  runtime files ko reference nahi karta.

Run: `npm test`.


## Troubleshooting: the console says `401` on `api/ads/serve`

`401` comes from the Mizanora API, not from this site — the key itself was refused
(`Invalid API key`, `This key was revoked`, `This key expired`, `Missing API key`).

1. Mizanora → Admin → **Ads API** → create a new key (`mza_…`).
2. Minexus → Admin → **Mizanora Ads** → paste it → **Test API now** (must say `ok: true`).
3. Save. The engine re-arms immediately, no redeploy needed.

Until a valid key is pasted the page stays calm on purpose: **one** request is made,
the rejection is remembered for 10 minutes, the console gets a single warning with
this link, and every slot falls back to house creatives instead of a broken hole.
