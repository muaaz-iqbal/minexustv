// Placement and layout regression coverage for the new ad controller.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const index = fs.readFileSync('index.html', 'utf8');
const cinema = fs.readFileSync('js/cinema-upgrade.js', 'utf8');
const gradeCss = fs.readFileSync('css/cinema-grade.css', 'utf8');
const admin = fs.readFileSync('admin.html', 'utf8');
const controller = fs.readFileSync('js/ad-controller.js', 'utf8');
const count = (hay, needle) => hay.split(needle).length - 1;
const sliceBetween = (start, end) => {
  const a = index.indexOf(start);
  const b = index.indexOf(end, a + start.length);
  assert.ok(a > -1 && b > a, `slice ${start}..${end} not found`);
  return index.slice(a, b);
};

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

test('index: carousels stay clean, 2D grids keep the every-four cadence', () => {
  // Horizontal rails never receive an injected ad card (that was what broke
  // the flex/grid math and the arrow buttons).
  assert.ok(index.includes('function buildRowWithAds(items, size) {'));
  assert.ok(index.includes("return (items || []).map(item => buildCard(item, size)).join('');"));
  assert.ok(index.includes('function interleaveAdCards(htmlPieces) {'));
  assert.ok(index.includes("return (htmlPieces || []).join('');"));
  assert.ok(!index.includes('rowAds < 3'), 'rail ad cap removed with the rail ads');
  assert.ok(!index.includes("'channel-card-ad', 4"), 'live rail receives no ad card');
  assert.ok(!index.includes("'music-card-ad', 4"), 'music rail receives no ad card');
  // 2D grids still interleave one aspect-matched ad card every four posters.
  assert.ok(index.includes("placement: 'MOVIES / SERIES GRID'"));
  assert.ok(index.includes("every: everyN"));
  assert.ok(index.includes("rail: false"));
});

test('cinema-upgrade leaves density ownership to the controller; theater slot remains', () => {
  assert.ok(!cinema.includes('function initAdCaps'), 'no competing cap observer');
  assert.ok(!cinema.includes('.mx-house-ad'), 'no house-promo fallback in the cap module');
  assert.ok(controller.includes('_cap()'), 'controller owns density caps');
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
