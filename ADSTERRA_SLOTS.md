# MIZANFLIX advertising — naya frame controller

> **2027-01 update:** every mount point listed here is now filled by the
> Mizanora ads network first (`js/mizanora-ads.js`, see `MIZANORA_ADS.md`).
> When Mizanora cannot fill a slot, the slot is released back to this frame
> controller exactly as described below. A slot owned by Mizanora carries
> `data-mz-ads` and is never registered or mounted by the controller.

**Current system (2026-12-28):** `js/ad-controller.js` + `ad-frame.html`.
The old `ads-engine.js`, `js/ad-slot-manager.js`, `js/adsterra-slot.js`,
`srcdoc` producer and legacy native/social/Monetag/custom-HTML loaders are
removed from the runtime. Do not use the old internals in browser consoles or
integration code.

## Pipeline

```
/admin → app_config/adsterra + adToggles + adDensity + adPlacement
                         │
                         ▼
              MizanflixAdController.scan()
                         │
                         ▼
        real same-origin /ad-frame.html?key=…&unit=…&token=…
                         │
                         ▼
       Adsterra GET CODE → https://bancadeltempoidea.org/22/<key>
                         │
                         ▼
       correlated postMessage{unitId, token, type:"filled"}
                         │
                         ▼
              slot state = filled
```

The frame is a real document, not a `srcdoc` blob. The controller uses
`allow-same-origin` on this first-party bootstrap because a fully opaque
sandboxed frame sends no `Referer`; Adsterra needs the publisher origin to
validate the website. The parent accepts a fill only when the message origin,
source window, unit ID and per-mount token all match. A frame `load` event or a
database write alone never marks a slot filled.

Only banner units are active. Native, Social Bar, Monetag, custom HTML and
house-promo loaders are retired. Their old RTDB values are backup data, not
live instructions.

## Slot behavior

- Existing `.ad-banner-slot`, size classes and `adsterraSlot<Size>` mount points
  are discovered automatically.
- `data-ad-formats` and `data-ad-format` choose the configured size. A fixed
  `adsterraSlot320x50`-style ID keeps its named size unless explicitly
  overridden. A fixed unit that cannot fit stays collapsed instead of creating
  a phone-sized mount/retry loop; flexible slots can use their smallest fallback.
- Grid creatives retain their native aspect ratio and scale inside the 2/3
  poster card. A mounted unit stays stable when its shell becomes visible or
  the page layout changes, preventing duplicate provider requests.
- Lazy mounting uses one `IntersectionObserver` with a 300px margin. Only a
  genuinely far-offscreen mounted frame is recycled; transient intersection
  changes do not restart the provider.
- Density caps are Low 2, Balanced 4, High 6 and Cinema-Safe 3. The placement
  `maxAdsPerViewport` value can lower that cap. A key has at most two live
  embeds per page.
- A timeout collapses the slot and sets a retry guard. Identical config
  snapshots do not create a retry fork; a real config edit or **Test Slot
  Rotation** explicitly retries it.
- Legacy custom/native mount points and admin form controls are not registered
  as ad containers.

## Live diagnostics

Open any advertising page with `?addebug=1`, or run in its Console:

```js
console.table(MizanflixAdController.slotReport())
MizanflixAdController.providerReport()
MizanflixAdController.adConfigReport()
```

`slotReport()` includes the real `/ad-frame.html` URL, state, size, placement,
masked key and provider diagnostic. `providerReport().retired` lists the
retired loaders. The admin **Ad Slot Debug** toggle uses the same controller.

## Production acceptance evidence

A merged PR, a successful deploy, passing tests, or a zero-filled debug panel
is **not** proof of fill. Before calling the replacement complete, capture in
the production browser (incognito is useful):

1. A visible Adsterra creative in a banner slot, with a screenshot.
2. Console output showing the new controller and any errors.
3. Network/HAR showing `/ad-frame.html`, the provider `/22/<key>` request, and
   the nested creative response.
4. `MizanflixAdController.slotReport()` showing `filled` for that same slot.

If the provider returns an error or an empty creative, verify the current GET
CODE and website approval in the Adsterra dashboard; do not invent additional
keys, domains or ads.txt seller lines.
