# Ad lifecycle and Firebase recovery

_Last reviewed: 2026-12-25. Working-tree changes are not deployed._

## Root causes addressed

- The old banner retry path could recursively call `renderBanner()` /
  `renderDirectScript()` through `_confirmOrRetry()`, creating retry forks and
  duplicate mounts.
- Adsterra banner units share global state. Each banner now gets an isolated,
  sandboxed iframe and a correlated unit ID; duplicate configured keys have one
  live owner instead of silently overwriting one another.
- A script tag or an empty/placeholder wrapper is not proof of a fill. Custom
  and native slots wait for meaningful rendered content; banners require the
  matching producer message and unit ID.
- Empty shells and wrapper cards could paint blank boxes or advertisement
  labels. Empty, observing, pending, filled, and house states now have distinct
  visibility behavior. House promos remain visible and clickable in both Lights
  Off modes; third-party inventory keeps its existing dimming behavior.
- Custom slots could skip a shared script URL and then remain stuck after its
  owner was recycled. Waiting URLs are tracked and handed off after cleanup,
  with a DOM check that prevents a second copy while the old script remains.
- The recovered-backup handler previously wrote recovered records over live
  collections. It now recursively fills only missing values and uses Firebase
  transactions where available.

## Configuration contract

The Admin forms write these RTDB paths:

| Path | Meaning |
| --- | --- |
| `app_config/adToggles/{monetag,adsterraBanners,adsterraNative,adsterraSocialBar,customSlots}` | Independent format switches; explicit `false` wins. |
| `app_config/monetag` | `vignetteZone`, `ippZone`, `vignetteRaw`, `ippRaw`. Zone IDs must be numeric. Blank zone/raw fields do not load an implicit Monetag fallback. |
| `app_config/adsterra` | `key320x50`, `key468x60`, `key160x300`, `key300x250`, `key728x90`, `key970x250`, `key300x600`, `key336x280`, `nativeScriptSrc`, `socialBarScriptSrc`, `smartlinkUrl`. |
| `app_config/ad_slots` | Fixed string embeds and optional `custom` records. Custom records use `html`, `target` (`home`, `studios`, `player`, or `body`), and optional `width`/`height` from 0 through 1200. |

Existing fixed slot identities must remain stable: `adSlotHomeTop`,
`adsterraSlot320x50`, `adSlotHomeFeedInline`, `adSlotHomeMid`,
`adsterraSlot160x300`, `adsterraSlotNative`, `adSlotStudioHeader`,
`adSlotPlayer`, `adsterraSlot468x60`, `adSlotPlayerModal`, and
`adSlotPolicyPage`.

A shared Adsterra banner key is reported in Admin and mounted only once. A
shared custom script URL likewise has one owner; when that owner is cleared or
recycled, a waiting eligible slot can claim it without executing two copies.

The recovery merge preserves existing values, including `false`, empty strings,
and existing records. Recovered objects fill missing fields; arrays are treated
as existing values rather than merged by index. The handler requires the exact
`CONFIRM` guard, writes `app_config`, `custom_servers`, `custom_channels`, and
`leaderboard`, and logs `backup_restore_legacy` after success. Firebase
transactions reapply the pure merge if another writer changes a collection
between attempts. The read/update branch is only a compatibility fallback for
implementations without transactions.

## Automated validation

- `npm test`: **282 passed, 0 failed, 0 skipped**.
- Focused ad/lifecycle/CSS/Admin run: **51 passed, 0 failed**.
- `node --check ads-engine.js` and `node --check js/ad-slot-manager.js`: passed.
- `git diff --check`: passed.
- Install-clearance/home-feed checks: **14 passed, 0 failed**.
- `npm run build:firebase`: exit **0**; `firebase-dist/` contains the updated
  engine, manager, shared CSS, and Admin handler. Live sitemap overlays were
  unavailable, so locally generated versions were retained.

Current diff snapshots were regenerated at `/tmp/ads-engine.diff`,
`/tmp/ad-manager.diff`, and `/tmp/ad-css.diff`.

## Manual QA checklist (staging)

- [ ] Open Home, Studios, player/watch, each policy page, Contact, and Admin at
  desktop and phone widths. Empty slots and their wrapper cards must not paint
  blank boxes or labels; observing slots remain only a hidden 1px probe.
- [ ] Confirm a real banner shows only after its exact iframe/unit handshake.
  Null, stale, and wrong-unit messages must not confirm it. Placeholder text,
  scripts, empty wrappers, and unloaded media must not confirm custom slots.
- [ ] Reuse one Adsterra key across sizes and one custom script URL across
  slots. Only one owner may mount; clearing/recycling that owner must hand off
  the unit or script to an eligible waiting slot without duplication.
- [ ] Toggle each format off/on, recycle off-screen slots, enter/exit fullscreen,
  and resize across the 160/300/320/336/468/728/970 format boundaries. Live
  confirmed units must not be needlessly remounted; changed keys must replace
  the old unit.
- [ ] Enable both Lights Off modes in turn. House promos and their wrappers
  must remain opaque and clickable; third-party slots retain their dimming.
- [ ] Show and hide the PWA install banner/nudge. `--mx-install-clearance` must
  be zero when neither is visible and follow the measured visible bar without
  covering player controls.
- [ ] In a staging Firebase project, run the Admin restore with existing live
  config, false/empty values, servers, channels, and leaderboard records. Verify
  missing fields are filled, existing values survive, concurrent writes are not
  overwritten, and the audit entry is written. Do not run recovery against
  production as a QA step.
- [ ] Verify the staging database rules allow the intended admin writes and
  reject unauthorized writes. The Firebase build does not deploy rules.
- [ ] With the site owner's own provider accounts, test Monetag zone/raw
  scripts and Adsterra banner/native/social-bar URLs in a real browser. Check
  network errors, actual creative rendering, consent/privacy behavior, and that
  disabling a format stops its loader. In particular, verify the configured
  keys for the optional `728x90`, `970x250`, `300x600`, and `336x280` units;
  their live provider ownership was not confirmed in this sandbox. Provider
  reachability and live Firebase configuration were not validated here.

No real Chromium/Firefox, Playwright, Puppeteer, live Firebase restore, or live
ad-provider test was available in this environment. Those items remain manual
release gates rather than claimed passes.
