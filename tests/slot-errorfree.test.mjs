// Slot error-free pass — regression guards for the reported glitches:
//  1. .ad-pair broken on desktop (narrow box + clipped fragment)
//  2. double "SPONSORED" labels and clipped advertisement shells
//  3. empty shells printing half-overflowed text
//  4. card hover drawer covering the Released pill
//  5. native white title tooltips ("Minimize"/"Close" boxes)
//  6. fixed footer text floating over posters
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'css/cinema-grade.css'), 'utf8');
const stateCss = fs.readFileSync(path.join(root, 'css/ad-slot-states.css'), 'utf8');
const upgrade = fs.readFileSync(path.join(root, 'js/cinema-upgrade.js'), 'utf8');

test('ad pair: explicit full-width grid, items always stretch', () => {
  assert.ok(css.includes('AD SLOT ERROR-FREE PASS'));
  assert.ok(css.includes('grid-template-columns: repeat(auto-fit, minmax(min(340px, 100%), 1fr))'));
  assert.ok(css.includes('.view .ad-pair .ad-banner-slot'), 'pair items scoped');
  assert.ok(/justify-self: stretch/.test(css), 'items stretch to track');
  assert.ok(css.includes('.view .ad-pair .ad-banner-slot { height: 74px; }'));
});

test('slots: silent empty shells and no active house-promo loader', () => {
  assert.ok(stateCss.includes('content: none'), 'shared state CSS has no empty-shell text');
  const controller = fs.readFileSync('js/ad-controller.js', 'utf8');
  assert.ok(!controller.includes('mx-house-filled'), 'controller never marks a house fallback');
  assert.ok(!controller.includes('mx-house-ad'), 'controller never renders a house promo');
});

test('leaderboard order preserved (podium before strip ad)', () => {
  const viewStart = html.indexOf('id="viewLeaderboard"');
  const view = html.slice(viewStart, viewStart + 4000);
  assert.ok(view.indexOf('id="leaderPodium"') < view.indexOf('AD: Leaderboard strip'));
});

test('footer: static in-flow, never fixed over content', () => {
  const start = html.indexOf('.site-footer{', html.indexOf('Static in-flow footer'));
  assert.ok(start > -1);
  const block = html.slice(start, html.indexOf('}', start));
  assert.ok(block.includes('position:static'), 'footer is static');
  assert.ok(!block.includes('position:fixed'), 'footer is not fixed');
});

test('tooltips: dark data-tip, no native title on theater/YT close buttons', () => {
  assert.ok(!upgrade.includes('title="Minimize to corner"'));
  assert.ok(!upgrade.includes('id="mxTheaterCloseBtn" aria-label="Close theater player" title="Close"'));
  assert.ok(upgrade.includes('id="mxTheaterMinBtn" aria-label="Minimize to floating corner player" data-tip="Minimize to corner"'));
  assert.ok(upgrade.includes('data-tip="Close"'));
  assert.ok(html.includes('class="yt-music-ctrl-btn" onclick="closeYtRelModal()" aria-label="Close" data-tip="Close"'));
  assert.ok(css.includes('.mx-theater-tool[data-tip]::after'), 'themed tooltip CSS');
});

test('card drawer: card-info crossfades out under the hover drawer (hover-capable only)', () => {
  assert.ok(css.includes('.card:hover .card-info'), 'info fades on hover');
  assert.ok(css.includes('@media (hover: hover)'), 'touch cards untouched');
});
