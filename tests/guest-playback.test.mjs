// Account-required-to-watch (Admin on/off) + Home real icons.
// Guests BROWSE freely but cannot play any media unless the admin
// deliberately allows it: only app_config/guest_playback === true opens
// guest watching; unset/false (the default) requires an account.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const index = fs.readFileSync('index.html', 'utf8');
const admin = fs.readFileSync('admin.html', 'utf8');
const ui = fs.readFileSync('js/studios-ui.js', 'utf8');

test('frontend: account required by default, syncs from app_config', () => {
  assert.ok(index.includes('allowGuestPlayback: (_bootCfg && _bootCfg.guest_playback === true)'), 'S default gated (only cached explicit-true opens)');
  assert.ok(index.includes('S.allowGuestPlayback = mxResolveAllowGuestPlayback(cfg);'), 'live cfg sync');
  assert.ok(index.includes('guest_playback: S.allowGuestPlayback === true'), 'setting persisted in boot cache');
});

test('frontend: openPlayer gate blocks only guests and runs before the player', () => {
  const start = index.indexOf('async function openPlayer(item, forceRestart)');
  assert.ok(start > -1);
  const end = index.indexOf('\n/* ---- AUTO-ROTATE', start);
  assert.ok(end > start, 'openPlayer body is available');
  const head = index.slice(start, end);
  assert.ok(head.includes("mxRequireAccount('player', { kind: 'player', item })"), 'player gate remembers the clicked title');
  assert.ok(head.indexOf("mxRequireAccount('player'") < head.indexOf("switchView('player')"), 'gate runs before the player opens');
  assert.ok(index.includes('if (mxLiveAccountUser()) return false;'), 'only a matching live signed-in account bypasses the gate');
});

test('admin: Account Required on/off lives in Version settings form', () => {
  assert.ok(admin.includes('id="appGuestPlayback"'));
  assert.ok(admin.includes('Account Required to Watch?'), 'labelled as account-required for the owner');
  assert.ok(admin.includes("cfg.guest_playback === true ? 'true' : 'false'"), 'loads gated by default (unset = required)');
  assert.ok(admin.includes("guest_playback: document.getElementById('appGuestPlayback').value === 'true'"), 'saved in versionForm update payload');
});

test('home: section headers use real FontAwesome icons (no emoji accents)', () => {
  const a = index.indexOf('id="viewHome"');
  const b = index.indexOf('id="viewMovies"', a);
  assert.ok(a > -1 && b > a);
  const home = index.slice(a, b);
  for (const icon of ['fa-play', 'fa-fire', 'fa-calendar-days', 'fa-bolt', 'fa-youtube', 'fa-film', 'fa-tv', 'fa-industry', 'fa-music']) {
    assert.ok(home.includes(`fas ${icon}`) || home.includes(`fab ${icon}`), `home uses ${icon}`);
  }
  for (const emoji of ['🔥</span>', '📅</span>', '⚡</span>', '🏭</span>', '🎵</span>']) {
    assert.ok(!home.includes(emoji), `emoji accent ${emoji} removed from home`);
  }
});

test('polish cleanup: no leftover dead ternaries in studios-ui', () => {
  assert.ok(!ui.includes("? 'featured' : 'featured'"));
});
