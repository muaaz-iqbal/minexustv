// Ads upgrade (v10): more Adsterra placements + new 300x250 / 728x90
// formats, polished shells, but never disturbing — engine lazy-loads
// near-viewport slots only, inactive formats (no key configured) stay
// fully hidden, the Islamic view keeps a single subtle strip, and the
// visible-per-page cap in cinema-upgrade.js bounds total density.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const engine = fs.readFileSync('ads-engine.js', 'utf8');
const index = fs.readFileSync('index.html', 'utf8');
const cinema = fs.readFileSync('js/cinema-upgrade.js', 'utf8');
const gradeCss = fs.readFileSync('css/cinema-grade.css', 'utf8');
const admin = fs.readFileSync('admin.html', 'utf8');
const max = fs.readFileSync('js/adsterra-max.js', 'utf8');

const count = (hay, needle) => hay.split(needle).length - 1;
const sliceBetween = (start, end) => {
  const a = index.indexOf(start);
  const b = index.indexOf(end, a + start.length);
  assert.ok(a > -1 && b > a, `slice ${start}..${end} not found`);
  return index.slice(a, b);
};

test('engine handles 300x250 + 728x90 formats end-to-end', () => {
  // keys read from config
  assert.ok(engine.includes('cfg.key300x250 || null'));
  assert.ok(engine.includes('cfg.key728x90 || null'));
  // hydrate branches render the right sizes
  assert.ok(engine.includes("classList.contains('ad-banner-slot-300x250')"));
  assert.ok(engine.includes("classList.contains('ad-banner-slot-728x90')"));
  assert.ok(engine.includes('this.renderBanner(el, this._last300x250Key, 300, 250)'));
  assert.ok(engine.includes('this.renderBanner(el, this._last728x90Key, 728, 90)'));
  // fill-all helpers exist and are wired into config watch + toggle reapply
  for (const fn of ['_fillAll300x250Slots', '_fillAll728x90Slots']) {
    assert.ok(engine.includes(`${fn}(key)`), `${fn} definition`);
    assert.ok(engine.includes(`${fn}(this._last`), `${fn} call`);
  }
  // toggle-off hides the new slots too; mutation observer discovers them
  assert.ok(engine.includes("'.ad-banner-slot, .ad-banner-slot-160x300, .ad-banner-slot-300x250, .ad-banner-slot-728x90'"));
  assert.ok(engine.includes("'.ad-banner-slot, .ad-banner-slot-native, .ad-banner-slot-160x300, .ad-banner-slot-300x250, .ad-banner-slot-728x90'"));
});

test('engine + cinema-upgrade remain syntactically valid', () => {
  assert.doesNotThrow(() => new Function(engine));
  assert.doesNotThrow(() => new Function(cinema));
});

test('index: new premium formats placed (300x250 box, 728x90 leaderboards)', () => {
  assert.ok(count(index, 'class="ad-banner-slot-300x250"') >= 1, '300x250 slot');
  assert.equal(count(index, 'class="ad-banner-slot-728x90"'), 2, '728x90 in Movies + Series only');
  // zero-CLS fixed shell heights for the new formats
  assert.ok(index.includes('.ad-banner-slot-300x250{height:266px'));
  assert.ok(index.includes('.ad-banner-slot-728x90{height:106px'));
  // leaderboard hidden on phones (would crop) — desktop-only format
  assert.ok(index.includes('@media(max-width:767px){ .ad-banner-slot-728x90{ display:none!important; } }'));
});

test('index: every major view gained a tasteful placement', () => {
  const strip = 'class="ad-banner-slot"';
  assert.ok(sliceBetween('id="viewLive"', 'id="viewCalendar"').includes(strip), 'Live view header pair');
  assert.ok(sliceBetween('id="viewCalendar"', 'id="viewActors"').includes(strip), 'Calendar strip');
  assert.ok(sliceBetween('id="viewActors"', 'id="viewActor"').includes(strip), 'Actors strip');
  assert.ok(sliceBetween('id="viewLeaderboard"', 'id="viewSearch"').includes(strip), 'Leaderboard strip');
  assert.ok(sliceBetween('id="viewSearch"', 'id="viewIslamic"').includes(strip), 'Search strip');
  assert.ok(sliceBetween('id="viewMedia"', '</body>').includes(strip), 'Media strip');
  assert.ok(sliceBetween('id="viewLivePlayer"', 'id="viewMusic"').includes(strip), 'LivePlayer strip below video');
});

test('index: Islamic view keeps exactly one subtle banner', () => {
  const isl = sliceBetween('id="viewIslamic"', 'id="viewDeveloper"');
  assert.equal(count(isl, 'class="ad-banner-slot"'), 1);
  assert.equal(count(isl, 'ad-banner-slot-native'), 0);
});

test('index: fixed-ID adsterra slots stay unique (no duplicate ids)', () => {
  const ids = [...index.matchAll(/id="(adsterraSlot\w+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length, `duplicate ids: ${ids.join(',')}`);
});

test('index: in-row density doubled (every 3, max 6 per row)', () => {
  assert.ok(index.includes("buildRowWithAds(items, 'featured', 3)"));
  assert.ok(index.includes("interleaveAdCards(pieces, 'channel-card-ad', 3)"));
  assert.ok(index.includes("interleaveAdCards(pieces, 'music-card-ad', 3)"));
  assert.equal(count(index, 'rowAds < 6'), 2, 'both row builders capped at 6');
  assert.ok(!index.includes('rowAds < 2'), 'old cap gone');
  assert.ok(index.includes("buildGridWithAds(items, 'big', 4)"), 'grid density doubled (every 8 -> 4)');
});

test('cinema-upgrade: visible cap cut to policy-safe 6 incl. new formats; theater slot present', () => {
  assert.ok(cinema.includes('const MAX = 6;'));
  assert.ok(cinema.includes('.ad-banner-slot-300x250.ad-banner-visible'));
  assert.ok(cinema.includes('.ad-banner-slot-728x90.ad-banner-visible'));
  assert.ok(cinema.includes('class="ad-banner-slot mx-theater-ad"'), 'theater banner under video');
});

test('polish CSS: reveal animation + theater slot guards + reduced motion', () => {
  assert.ok(gradeCss.includes('@keyframes mxAdReveal'));
  assert.ok(gradeCss.includes('.mx-theater-ad{margin:10px 14px 0!important;flex:none}'));
  assert.ok(gradeCss.includes('@media(max-width:719px),(max-height:619px){ .mx-theater-ad{ display:none!important; } }'));
  assert.ok(gradeCss.includes('@media (prefers-reduced-motion: reduce)'));
});

test('admin: 300x250 + 728x90 key fields wired to config mapping', () => {
  assert.ok(admin.includes('id="adsterra300x250"'));
  assert.ok(admin.includes('id="adsterra728x90"'));
  assert.ok(admin.includes("adsterra300x250: 'key300x250'"));
  assert.ok(admin.includes("adsterra728x90: 'key728x90'"));
});

test('Adsterra Max: 1000+ virtual wall wired end-to-end', () => {
  // 1) Wall section + mount points exist in index.html
  assert.ok(index.includes('id="adsterraMaxSection"'), 'wall section present');
  assert.ok(index.includes('id="adsterraMaxWall"'), 'wall container present');
  assert.ok(index.includes('id="adsterraMaxSentinel"'), 'scroll sentinel present');
  assert.ok(index.includes('id="adsterraMaxMoreBtn"'), 'load-more button present');
  assert.ok(index.includes('/js/adsterra-max.js'), 'script tag loaded');

  // 2) Generator creates 1000+ virtual slots, batched
  assert.ok(max.includes('var TOTAL_SLOTS = 1200;'), '1000+ total inventory');
  assert.ok(max.includes('var BATCH_SIZE = 120;'), 'batched generation');

  // 3) Slots reuse the engine's existing classes + unique data-adslot keys
  assert.ok(max.includes("data-adslot=\"adsterra-max-' + n + '\""), 'unique data-adslot keys');
  assert.ok(max.includes("'ad-banner-slot'") && max.includes("'ad-banner-slot-native'")
    && max.includes("'ad-banner-slot-160x300'") && max.includes("'ad-banner-slot-300x250'")
    && max.includes("'ad-banner-slot-728x90'"), 'rotates across all 5 Adsterra sizes + native');

  // 4) Public API + virtualization (only near-viewport slots mount)
  assert.ok(max.includes('window.AdsterraMax = {'), 'public window.AdsterraMax API');
  assert.ok(max.includes('var HARD_MAX_MOUNTED') || max.includes('AdSlotManager')
    || max.includes('scanNewSlots') || max.includes('mgr.scan'), 'delegates mount/recycle to AdSlotManager');
  assert.ok(max.includes('new IntersectionObserver'), 'scroll-sentinel virtualization');

  // 5) Firebase toggle + localStorage mirror
  assert.ok(max.includes("db.ref('app_config/adsterraMaxEnabled')"), 'reads app_config/adsterraMaxEnabled');
  assert.ok(max.includes("localStorage.setItem('mx_adsterra_max'"), 'mirrors to localStorage');

  // 6) Admin toggle controls it live
  assert.ok(admin.includes('id="toggle-adsterraMax"'), 'admin toggle element present');
  assert.ok(admin.includes("db.ref('app_config/adsterraMaxEnabled')"), 'admin writes app_config/adsterraMaxEnabled');
});
