// Studio logos must survive the async TMDB-key hydration race.
// On a fresh origin (first Vercel visit) TMDB_API_KEY starts empty and
// arrives via Firebase app_config AFTER boot() — logos need a retry
// watcher instead of a single give-up pass.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const ui = fs.readFileSync('js/studios-ui.js', 'utf8');

test('logo retry watcher exists and is bounded', () => {
  assert.ok(ui.includes('function scheduleLogoHydration()'));
  assert.ok(ui.includes('if (_logoWatching) return;'), 'single watcher guard');
  assert.ok(ui.includes('++waits <= 45'), 'bounded wait for the key (~31s)');
  assert.ok(ui.includes('++passes <= 2'), 'bounded re-passes for transient failures');
});

test('watcher hydrates logos + home feed rows once the key is ready', () => {
  assert.ok(ui.includes('if (!tmdbReady()) scheduleLogoHydration();'), 'hydrateLogos arms watcher when key missing');
  assert.ok(ui.includes('hydrateLogos(document);'), 'watcher hydrates the whole document');
  assert.ok(ui.includes('loadHomeFeedRows(); // idempotent: enqueues only not-yet-loaded rows'), 'watcher also releases home feed rows');
});

test('boot arms the watcher', () => {
  const boot = ui.slice(ui.indexOf('function boot()'));
  assert.ok(boot.includes('scheduleLogoHydration();'), 'boot() schedules logo hydration');
});

test('logo fetch itself stays keyed to TMDB company/network endpoints', () => {
  assert.ok(ui.includes("entry.kind === 'network' ? 'network' : 'company'"));
  assert.ok(ui.includes("'https://image.tmdb.org/t/p/w185' + d.logo_path"));
});
