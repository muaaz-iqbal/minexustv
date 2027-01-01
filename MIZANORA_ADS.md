# Mizanora Ads — site-wide ad network integration (2027-01)

**Short version (Roman Urdu):** Mizanora ka ad API (embed script + `mza_…` key)
ab Minexus/Mizanflix ke **har ad slot** par lagaya gaya hai. Slot pehle Mizanora
se bharta hai, aur agar Mizanora koi creative na de (ya script load na ho) to
wahi slot wapas Adsterra ko mil jata hai — is liye koi ad space khali nahi
rehta aur page par kabhi do ads ek hi slot mein nahi aate.

## Files

| File | Role |
| --- | --- |
| `js/mizanora-ads.js` | The bridge: claims slots, loads the embed, confirms fills, falls back to Adsterra. |
| `css/mizanora-ads.css` | Slot layout for Mizanora creatives (no fixed Adsterra shell height, grid-card fit). |
| `js/ad-controller.js` | Gives up any slot another network owns (`data-mz-ads`) and unregisters it. |
| `ad-frame.html` | Unchanged — Adsterra's own frame, used only for fallback slots. |

Every advertising page loads the bridge right after the frame controller:

```html
<script src="/js/ad-controller.js?v=…"></script>
<script src="/js/mizanora-ads.js?v=20270101"></script>
```

The bridge boots itself on `DOMContentLoaded` (an explicit
`window.MizanoraAds.init(db)` is optional and idempotent).

## How a slot is filled

```
Adsterra controller registered the mount point (.ad-banner-slot / #adsterraSlot*)
                          │
        js/mizanora-ads.js claims it (data-mz-ads="auto", mx-mz-slot, ad-banner-visible)
                          │  └─ controller.unregister(el) → no Adsterra iframe here
                          ▼
   https://mizanora.vercel.app/api/ads/embed.js?key=mza_…  (loaded once)
                          │
             POST/GET /api/ads/serve?key=…&slot=…&count=3
                          │
      creative (banner / product card / video / animation / HTML) rendered in the slot
                          │
        MutationObserver sees the creative → data-mz-state="filled"
                          │
   no creative within fillTimeoutMs, or the embed script fails to load
                          ▼
   slot released (data-mz-skip="1") → MizanflixAdController.scan(el) → Adsterra mounts
```

One ad per boundary (`.ad-pair`, `.mx-ad-boundary`, `.ad-grid-card`,
`.mx-studio-sponsored`) and the same exclusions as the frame controller:
retired IDs (`#adSlotPlayer`, `#adsterraSlotNative`, …), native mounts,
horizontal rails (`.h-scroll`, `.ad-grid-rail-card`) and zones disabled by the
admin placement policy.

## Configuration

Defaults are in `DEFAULTS` at the top of `js/mizanora-ads.js`. Live values come
from Firebase RTDB (public read, `/admin` writes it from the same project):

```
app_config/mizanoraAds
  {
    "enabled": true,            // false → bridge stands down, Adsterra keeps everything
    "key": "mza_RHJsd61iapuJXF1dB17XtJy5",
    "host": "https://mizanora.vercel.app",
    "slotType": "auto",         // auto | banner | product | video | animation | html
    "rotateMs": 8000,           // 3000–60000, the embed rotates creatives itself
    "fillTimeoutMs": 6000,      // 2000–30000 before a slot falls back to Adsterra
    "maxSlots": 0,              // 0 = no cap: every eligible mount point is claimed
    "fallbackAdsterra": true    // false → a slot that Mizanora cannot fill stays empty
  }
```

Per-slot overrides (no JS change needed):

```html
<div class="ad-banner-slot" data-mz-type="product"></div>
<div class="ad-pair" data-mz-type="video">…</div>
<div class="ad-banner-slot" data-mz-ads="off"></div>  <!-- keep this one on Adsterra -->
```

The key is a **public embed key** — it is the same value Mizanora tells you to
paste into the `<script>` tag, and the serve endpoint still validates the
publisher origin. Rotate it in `app_config/mizanoraAds` (no redeploy needed:
the live listener swaps the key, reloads the embed and re-claims the slots).

## Diagnostics

Open any advertising page with `?addebug=1` (frame controller panel) or run in
the console — the Mizanora bridge has its own report:

```js
MizanoraAds.report()          // id, slotType, zone, state, live, key mask
MizanoraAds.providerReport()  // primary: mizanora, claimed/filled counts, embed loaded
MizanoraAds.config()          // effective configuration (key masked)
MizanoraAds.refresh()         // re-scan the DOM after a manual edit
MizanoraAds.refresh({retry:true}) // retry slots that failed earlier
MizanoraAds.disable()         // release everything back to Adsterra right now
```

On `/admin` the bridge stays off (it is not public inventory); append
`?mzads=1` to preview it there.

## Acceptance checklist (production, incognito)

1. Network shows `embed.js` from `mizanora.vercel.app`, then a
   `/api/ads/serve?key=…` request, then the creative image/video.
2. The slot in DevTools has `data-mz-ads="auto"`, `data-mz-state="filled"`,
   classes `mx-mz-slot ad-banner-visible`, and no `/ad-frame.html` iframe.
3. `MizanoraAds.report()` lists the slot as `filled`.
4. With `app_config/mizanoraAds.enabled = false`, the same page shows the
   Adsterra frame again at that slot (proves the fallback works).

If serve returns nothing for your origin, confirm in the Mizanora dashboard
that the key is active and that `minexustvs.web.app` / `mizanflix.vercel.app`
are in the allowed origins for that key. Empty serve responses are not retried
in a loop: the slot is marked `data-mz-skip="1"` and handed to Adsterra, and
`MizanoraAds.refresh({retry:true})` (or a config edit) clears that guard.

## Reverting

Set `app_config/mizanoraAds/enabled = false` (instant, no deploy), or remove the
`/js/mizanora-ads.js` and `/css/mizanora-ads.css` tags from the pages. Because
the bridge was the only thing adding `data-mz-ads`, the Adsterra frame
controller immediately owns every slot again.
