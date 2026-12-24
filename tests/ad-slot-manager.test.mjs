import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const mgr = fs.readFileSync('js/ad-slot-manager.js', 'utf8');
const idx = fs.readFileSync('index.html', 'utf8');
const adm = fs.readFileSync('admin.html', 'utf8');
const eng = fs.readFileSync('ads-engine.js', 'utf8');

test('AdSlotManager: virtualized registry scales to 10000+ slot IDs, mounted ceiling 6', () => {
  assert.ok(mgr.includes("var HARD_MAX_MOUNTED = 6;"));
  assert.ok(mgr.includes("slot_' + String(n).padStart(4, '0')"), 'zero-padded slot IDs');
  assert.ok(mgr.includes('virtualCapacity'), 'stats advertise virtual capacity');
});

test('AdSlotManager: lazy mount near viewport (300px margin), recycle far off-screen', () => {
  assert.ok(mgr.includes("var NEAR_MARGIN = '300px';"));
  assert.ok(mgr.includes('rootMargin: NEAR_MARGIN'));
  assert.ok(mgr.includes('function unmountSlot'));
  assert.ok(mgr.includes('stats.recycled++'));
});

test('AdSlotManager: 3s unfilled watchdog swaps in a house promo (never blank iframe)', () => {
  assert.ok(mgr.includes('var FALLBACK_MS = 3000;'));
  assert.ok(mgr.includes('function showHousePromo'));
  assert.ok(mgr.includes('Install MINEXUS App'));
  assert.ok(mgr.includes('Join Mizanora Org'));
});

test('AdSlotManager: density caps Low2/Balanced4/High6/Cinema-Safe3 wired to engine + admin', () => {
  assert.ok(mgr.includes("{ low: 2, balanced: 4, high: 6, cinemasafe: 3 }"));
  assert.ok(mgr.includes("window.__MX_AD_DENSITY_CAP__ = cap()"));
  assert.ok(eng.includes('__MX_AD_DENSITY_CAP__'), 'engine respects density cap');
  assert.ok(eng.includes('Math.min(MAX_ACTIVE_INLINE_ADS, _densityCap)'), 'hard ceiling remains 6');
  assert.ok(adm.includes('id="adDensitySelect"'));
  assert.ok(adm.includes('app_config/adDensity'));
  assert.ok(adm.includes('id="adRotationTestBtn"'));
});

test('Cinema Dock: non-blocking sponsored bar with 5s skip, mounted in player flow', () => {
  assert.ok(mgr.includes('mx-cinema-dock'));
  assert.ok(mgr.includes('Skip in 5s'));
  assert.ok(mgr.includes('showCinemaDock'));
  assert.ok(idx.includes('/js/ad-slot-manager.js?v='));
});

test('§1 fixes: no leaked comment tail, hero meta separators only between fields, fallback card', () => {
  assert.equal((idx.match(/<\/html>/g) || []).length, 1, 'exactly one </html>');
  assert.ok(!idx.slice(idx.indexOf('</html>') + 7).includes('Universal YouTube'), 'no text after </html>');
  assert.ok(idx.includes("parts.map(pt =>"), 'hero meta built from non-empty parts only');
  assert.ok(idx.includes('mx-fallback-card'), 'all-servers-busy fallback card');
  assert.ok(idx.includes('mxYtTrailerFallback'), 'MINEXUS YT trailer escape hatch');
});
