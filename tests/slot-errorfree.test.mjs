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
const adCss = fs.readFileSync(path.join(root, 'css/mizanora-ads.css'), 'utf8');
const upgrade = fs.readFileSync(path.join(root, 'js/cinema-upgrade.js'), 'utf8');

test('ad pair: explicit full-width grid, items always stretch', () => {
  assert.ok(css.includes('AD SLOT ERROR-FREE PASS'));
  assert.ok(css.includes('grid-template-columns: repeat(auto-fit, minmax(min(340px, 100%), 1fr))'));
  assert.ok(css.includes('.view .ad-pair .ad-banner-slot'), 'pair items scoped');
  assert.ok(/justify-self: stretch/.test(css), 'items stretch to track');
  assert.ok(css.includes('.view .ad-pair .ad-banner-slot { height: 74px; }'));
});

test('slots: empty shells stay silent and house creatives are a labelled fallback', () => {
  assert.ok(adCss.includes('.mz-ad-filled'), 'the only visible state is a real filled creatives');
  assert.ok(/\.ad-banner-slot[\s\S]{0,80}display: none/.test(adCss), 'an unfilled shell reserves no space');
  const engine = fs.readFileSync('js/mizanora-ads.js', 'utf8');
  assert.ok(engine.includes('HOUSE_ADS'), 'house creatives are local, not a third-party loader');
  assert.ok(engine.includes("'House ad'"), 'a house creative is clearly labelled');
  assert.ok(engine.includes("if (this._config.houseAds)"), 'a slot can opt out of the house fallback');
});

test('leaderboard order preserved (podium before strip ad)', () => {
  const viewStart = html.indexOf('id="viewLeaderboard"');
  const view = html.slice(viewStart, viewStart + 4000);
  assert.ok(view.indexOf('id="leaderPodium"') < view.indexOf('AD: Leaderboard strip'));
});

test('footer: fixed credit has reserved content clearance', () => {
  const start = html.indexOf('/* ===== FIXED FOOTER');
  assert.ok(start > -1, 'fixed footer stylesheet section exists');
  const block = html.slice(start, html.indexOf('}', start));
  assert.ok(/position:\s*fixed/.test(block), 'footer remains visible while scrolling');
  assert.ok(css.includes('--fixed-bottom-clearance'), 'mobile tab bar and footer share one clearance token');
  assert.ok(/padding-bottom:\s*max\(/.test(css), 'document end reserves the fixed stack');
  assert.ok(css.includes('bottom: var(--footer-offset)'), 'mobile footer stacks above the bottom bar');
  assert.ok(html.includes('--footer-h:28px'), 'fixed credit uses a compact footer height');
  assert.ok(/\.site-footer-credit\s*\{[^}]*flex-direction:\s*row/.test(css), 'credit stays on one line');
  assert.ok(/\.site-footer-credit small\s*\{[^}]*display:\s*none/.test(css), 'secondary footer line is hidden');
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
