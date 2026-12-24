// Guest playback (default ON, Admin on/off) + Home real icons.
// Guests watch freely by default; only a deliberate admin OFF
// (app_config/guest_playback === false) gates the movie/series player.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const index = fs.readFileSync('index.html', 'utf8');
const admin = fs.readFileSync('admin.html', 'utf8');
const ui = fs.readFileSync('js/studios-ui.js', 'utf8');

test('frontend: guest playback defaults ON and syncs from app_config', () => {
  assert.ok(index.includes('allowGuestPlayback: true,'), 'S default ON');
  assert.ok(index.includes("S.allowGuestPlayback = !(cfg && cfg.guest_playback === false);"), 'live cfg sync');
});

test('frontend: openPlayer gate blocks only guests when admin turned it OFF', () => {
  const start = index.indexOf('async function openPlayer(item, forceRestart)');
  assert.ok(start > -1);
  const head = index.slice(start, start + 3000);
  assert.ok(head.includes('S.allowGuestPlayback === false'), 'gate checks the setting');
  assert.ok(head.includes("switchView('account')"), 'blocked guests land on Account/sign-in');
  assert.ok(head.indexOf('allowGuestPlayback === false') < head.indexOf("switchView('player')"), 'gate runs before the player opens');
  assert.ok(head.includes('!S.user && S.allowGuestPlayback === false'), 'gate negates signed-in users (only guests blocked)');
});

test('admin: Guest Playback on/off lives in Version settings form', () => {
  assert.ok(admin.includes('id="appGuestPlayback"'));
  assert.ok(admin.includes("cfg.guest_playback === false ? 'false' : 'true'"), 'loads with allow-default');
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
