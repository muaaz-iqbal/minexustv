# Adsterra slots — kahan hain, kaunsa size, aur ads kaise chalte hain

**TL;DR:** site par har size ka slot maujood hai (8 banner sizes + Native + Social Bar), lekin **koi size tab tak nahi chalta jab tak /admin mein uska key na ho**. Jitne sizes ke keys honge, utne hi banners chalenge — baqi slots *collapse* ho jate hain (khali box nahi).

Isi liye ab ek page par **per key 2 embeds** allowed hain (pehle sirf 1 tha, is wajah se 26 boundaries mein se sirf 3 ads chalti thin). Global cap 6 hai.

---

## 1. Poora slot map (index.html)

### 1.1 Fixed ID slots — har size ka apna booked slot

| Size | ID | Kahan | Line |
|---|---|---|---|
| `320x50` | `#adsterraSlot320x50` | Home top boundary (`#mxAdBoundaryHomeTop`) | 3484 |
| Native | `#adsterraSlotNative` | Home mid boundary (`#mxAdBoundaryHomeMid`) | 3581 |
| `468x60` | `#adsterraSlot468x60` | Watch/player — server picker ke neeche (fixed zone) | 4335 |
| `970x250` | `.ad-banner-slot-970x250` (`#mxAdBoundaryHomeWide`) | Home wide — Live TV se pehle; formats `970x250,728x90,468x60,320x50` | 3587 |
| `300x250` | `.ad-banner-slot-300x250` | Home premium box (footer pair se pehle); grid ads bhi | 3692 |
| `300x600` | `.ad-banner-slot-300x600.mx-ad-slot-watch` | Watch + Live player (video ko cover nahi karta) | 4336 |
| `336x280` | `.ad-banner-slot-336x280.mx-studio-cat-ad` | Studios catalog ad | 4001 |
| `728x90` ×2 | `.ad-banner-slot-728x90` | Movies grid + Series grid leaderboards (desktop only) | 3765, 3808 |
| Native (2nd) | `.ad-banner-slot-native` | Music strip | 4502 |

### 1.2 Generic boundary slots (`.ad-banner-slot`) — 26 jagah

Ye "kisi bhi configured size" ko le sakte hain: pehle `320x50`, phir `468x60`, `300x250`, `336x280`, `160x300` (jo bhi configured + free ho). Har ek `.ad-pair.mx-ad-boundary` ke andar hai — ek boundary = ek ad.

| # | Placement | Line |
|---|---|---|
| 1 | Home: Trending row ke neeche | 3524 |
| 2 | Home: Bollywood/Desi Cinema row ke neeche | 3626 |
| 3 | Home: Top Web Series ↔ Live Channels | 3642 |
| 4 | Home: Studios sponsored (`data-ad-formats="300x250,336x280,728x90,468x60,320x50,160x300"`) | 3659 |
| 5 | Home: Live Channels row ke neeche | 3677 |
| 6 | Home: Music row ke baad (footer se pehle) | 3696 |
| 7 | Movies: grid ke neeche | 3771 |
| 8 | Series: grid ke neeche | 3814 |
| 9 | Live TV: header pair | 3831 |
| 10 | Live TV: channels grid ke neeche | 3851 |
| 11 | Calendar: strip | 3864 |
| 12 | Calendar: content ke neeche | 3878 |
| 13–14 | Actors Hub: strip + neeche | 3891, 3919 |
| 15–16 | Leaderboard: strip + list ke neeche | 3945, 3954 |
| 17 | Studios: catalog ke neeche | 4049 |
| 18 | Search: results strip (lazy) | 4077 |
| 19 | Islamic: Ayat feed ke andar | 4093 |
| 20 | Developer/About | 4173 |
| 21 | Account: history/watchlist grid ke neeche | 4229 |
| 22 | Live player view | 4436 |
| 23 | Trending/discovery sub-view | 4555 |
| 24–25 | Media: header pair + neeche | 4677, 4697 |
| 26 | Actor modal (person page) | 12787 |

### 1.3 2D grid ads (movies / series / studios / search)

`buildGridWithAds()` har 4 posters ke baad ek `.ad-grid-card` (aspect `2/3`) daalta hai → uske andar `.ad-banner-slot` with `data-ad-formats="160x300,300x250,336x280"`. Kabhi last card ke baad nahi. **Carousel rails mein koi ad nahi.**

---

## 2. Ads kaise chalti hain (pipeline)

```
/admin key  ──►  app_config/adsterra  (Firebase)
                     │
        _resolveAdsterraUnits()  ← duplicate key prune (1 key = 1 size)
                     │
        _bannerFormatFor(slot)   ← slot ka size + fallback + free capacity
                     │
        IntersectionObserver (240px root margin)  ← lazy, sirf viewport ke paas
                     │
        renderBanner()  →  <iframe srcdoc>  (apna atOptions, sandbox, opaque origin)
                     │
        postMessage{unitId} ya iframe/img load  →  filled  ✅
                     │
        4s tak kuch nahi  →  retry 1 baar  →  phir collapse (display:none)  ❌
```

1. **Key = permission.** Key na ho to us size ka slot `_clearSlot` ho jata hai (collapse), koi khali box/label nahi.
2. **Ek key = ek size.** Agar wahi key do sizes mein daali, pehla size jeetta hai (order: `320x50, 468x60, 300x250, 336x280, 160x300, 728x90, 970x250, 300x600`) aur doosra `/admin` mein "pruned" dikhta hai.
3. **Isolation.** Har unit ka apna `srcdoc` iframe + apna `atOptions` — do units ek doosre ka `atOptions` overwrite nahi kar sakte (yehi "galat size ka ad" bug tha).
4. **Capacity.** Ek key se maximum **2** live embeds per page (config: `window.__MX_AD_SAME_KEY_CAP__`), aur poore page par **6** live inline ads. Slot pehle free key dhoondta hai (320x50 full ho to 468x60, phir 160x300) — is liye ek page par 3 keys = 6 ads.
5. **Failure.** 4 second → 1 retry → collapse. House "SPONSORED" promo tabhi jab `/admin` mein wo switch ON ho.

---

## 3. Kaunsa key chahiye, kya chalega

| /admin key | Chalne wale slots |
|---|---|
| `key320x50` | `#adsterraSlot320x50` + 2 generic boundaries |
| `key468x60` | `#adsterraSlot468x60` (watch) + 2 generic boundaries |
| `key300x250` | home premium box + grid ads + generics |
| `key336x280` | studios `336x280` + grid ads |
| `key160x300` | grid ads (portrait) + generics |
| `key728x90` | Movies + Series leaderboards (2) |
| `key970x250` | home wide boundary |
| `key300x600` | watch / live-player slot |
| Native `invoke.js` | `#adsterraSlotNative` (HomeMid) + Music native strip |
| Social Bar script | sitewide bar (1 script) |

**Sirf 3 keys (320x50, 468x60, 160x300) = 6 ad units per page.** 300x250 / 336x280 / 728x90 / 970x250 / 300x600 ke slots tab tak collapse rahenge — ye by design hai, kharabi nahi. Unhe chalane ke liye `/admin → Monetization → Adsterra` mein unke keys daalo.

> `160x300` chhota hai (160px wide). 300x250 ya 336x280 ka key zyada behtar fill deta hai — grid cards inhi formats ko prefer karte hain.

---

## 4. Live check (production par khud dekh lo)

**A) `?addebug=1`** — kisi bhi page ke aage lagao, e.g.
`https://minexustv.vercel.app/?addebug=1`
Neeche right corner mein panel aata hai: har slot ka **state** (filled / pending / observing / empty), **size**, **placement** aur masked key. Panel khud refresh hota hai har 3s.

**B) Console**

```js
// 1) kaun se sizes live hain
MinexusAdsEngine.slotReport().filter(s => s.state === 'filled').map(s => s.size)
// 2) har slot ki poori detail
console.table(MinexusAdsEngine.slotReport())
// 3) keys pruned hain?
MinexusAdsEngine.adConfigReport().droppedUnits      // [] hona chahiye
// 4) provider policy
MinexusAdsEngine.providerReport()                   // primary: 'adsterra'
```

**C) `/admin → Monetization`**
`Allow non-Adsterra providers` OFF, `In-house SPONSORED promo` OFF, har size ka unique key.

---

## 5. Agar koi size phir bhi nahi chal raha

| Screen par | Matlab | Fix |
|---|---|---|
| `state: empty`, key `—` | us size ka key nahi hai | us size ka key /admin mein daalo |
| `state: empty`, key dikh rahi hai | 4s mein fill nahi hui (AdBlock ya key invalid) | AdBlock off karke dekho, key Adsterra dashboard se verify karo |
| `state: pending` (hamesha) | iframe load hi nahi hua | network/adblock check |
| `state: observing` | slot viewport se door hai | scroll karo — lazy mount hai (240px pehle) |
| `duplicate: true` | usi boundary mein doosra slot | by design collapse (ek boundary = ek ad) |
| size chhota lag raha hai | sirf `320x50` bacha hai | bade size ka key daalo (300x250/728x90/970x250) |
