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
