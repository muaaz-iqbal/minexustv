// Ad layout — the site no longer sells space. These tests replace the old
// "slot sits below the content it interrupts" contract with the stronger one:
// no page carries an ad mount, an ad runtime or an "Advertisement" label, so
// nothing can shift the leaderboard, the grids or the rails.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

const RETIRED = ['ad-pair', 'mx-ad-boundary', 'mx-ad-slot-wrap', 'ad-banner-slot',
  'ad-slot-mizanora', 'ad-slot-policy', 'ad-grid-card', 'data-mz-ads',
  'mizanora-ads.js', 'mizanora-ads.css', 'ad-grid.js', 'Advertisement'];

test('the app carries no ad mount and no ad runtime', () => {
  for (const token of RETIRED) {
    assert.ok(!html.includes(token), `index.html carries no "${token}"`);
  }
});

test('the leaderboard renders podium, rankings and no ad strip between them', () => {
  const viewStart = html.indexOf('id="viewLeaderboard"');
  assert.ok(viewStart > -1, 'leaderboard view exists');
  const view = html.slice(viewStart, viewStart + 4000);
  const podium = view.indexOf('id="leaderPodium"');
  const rankings = view.indexOf('Global Rankings');
  assert.ok(podium > -1 && rankings > -1 && podium < rankings, 'podium still precedes the rankings');
});

test('grid and row builders emit cards only', () => {
  assert.ok(html.includes('function buildGridWithAds(items, size) {'));
  assert.ok(html.includes('return (items || []).map(item => buildCard(item, size)).join(\'\');'));
  assert.ok(!html.includes('interleaveHtml'), 'no interleaver is called from the app');
});

test('the shipped app still parses every inline script', () => {
  const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)]
    .filter((m) => !/src=/.test(m[1]) && !/ld\+json/.test(m[1]));
  assert.ok(scripts.length >= 5, 'the app ships its inline logic');
  for (const [, attrs, body] of scripts) {
    assert.doesNotThrow(() => new Function(body), `inline script${attrs} parses`);
  }
});
