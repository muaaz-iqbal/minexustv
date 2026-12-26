// Ad slot layout — slots must sit BELOW the content they interrupt and
// read as neat centered cards (beauty pass), while keeping the exact
// classes the ads engine claims (.ad-banner-slot / .ad-pair / native).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'css/cinema-grade.css'), 'utf8');

test('leaderboard: Top-3 podium renders BEFORE the strip ad', () => {
  const viewStart = html.indexOf('id="viewLeaderboard"');
  assert.ok(viewStart > -1, 'leaderboard view exists');
  const view = html.slice(viewStart, html.indexOf('id="viewSearch"', viewStart) > -1 ? html.indexOf('id="viewSearch"', viewStart) : viewStart + 4000);
  const podium = view.indexOf('id="leaderPodium"');
  const strip = view.indexOf('AD: Leaderboard strip');
  const rankings = view.indexOf('Global Rankings');
  assert.ok(podium > -1 && strip > -1 && rankings > -1);
  assert.ok(podium < strip, 'podium must come before the strip ad');
  assert.ok(strip < rankings, 'strip ad sits inside the hero, above Global Rankings');
});

test('leaderboard: below-list ad pair is still intact', () => {
  const viewStart = html.indexOf('id="viewLeaderboard"');
  const view = html.slice(viewStart, viewStart + 4000);
  assert.ok(view.includes('<!-- AD: below Leaderboard list -->'));
  // One Adsterra unit per boundary (no duplicated native + banner wrappers).
  assert.ok(view.includes('class="ad-pair mx-ad-boundary"'));
  assert.ok(view.includes('data-ad-boundary="1"'));
});

test('CSS beauty pass: centered standalone slots, tight pairs, label chip', () => {
  assert.ok(css.includes('AD SLOT BEAUTY PASS'));
  assert.ok(css.includes('max-width: min(680px, calc(100% - 28px))'), 'standalone slots capped + centered');
  assert.ok(/\.ad-pair \.ad-banner-slot,\s*\n\.ad-pair \.ad-banner-slot-native/.test(css), 'pair children styled as a group');
  assert.ok(css.includes('#viewLeaderboard .leaderboard-hero .ad-banner-slot'), 'leaderboard slot spacing scoped');
  assert.ok(css.includes('border-radius: 999px'), 'Sponsored label is a pill chip');
});

test('engine contract: slot classes unchanged', () => {
  const stripCount = (html.match(/class="ad-banner-slot"/g) || []).length;
  assert.ok(stripCount >= 10, `expected many .ad-banner-slot placements, got ${stripCount}`);
  assert.ok(html.includes('class="ad-pair mx-ad-boundary"'));
  // Adsterra-only policy: never a native + banner pair stacked in one
  // boundary (the duplicated ADVERTISEMENT wrapper bug).
  assert.equal((html.match(/ad-pair[^"]*">\s*<div class="ad-banner-slot"><\/div>\s*<div class="ad-banner-slot-native">/g) || []).length, 0);
});
