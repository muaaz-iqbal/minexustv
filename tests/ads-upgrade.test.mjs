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

test('index: in-row density uses the reusable every-four cadence (max 3 per row)', () => {
  assert.ok(index.includes("buildRowWithAds(items, 'featured', 4)"));
  assert.ok(index.includes("interleaveAdCards(pieces, 'channel-card-ad', 4)"));
  assert.ok(index.includes("interleaveAdCards(pieces, 'music-card-ad', 4)"));
  assert.equal(count(index, 'rowAds < 3'), 2, 'both row builders capped at 3');
  assert.ok(!index.includes('rowAds < 2'), 'old cap gone');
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
