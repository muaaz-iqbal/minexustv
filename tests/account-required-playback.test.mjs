// Account-required-to-watch upgrade: guests may browse, but playing any
// media (movie/series player, direct IMDb play, Live TV, music, theater
// trailers/shorts) requires Login / Create Account unless the admin
// deliberately sets app_config/guest_playback === true in Admin → Version.
// Blocked attempts resume automatically after sign-in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { resolveAllowGuestPlayback, shouldBlockPlayback, GATED_PLAYBACK_KINDS } from '../lib/data-hygiene.js';

const index = fs.readFileSync('index.html', 'utf8');
const admin = fs.readFileSync('admin.html', 'utf8');
const upgrade = fs.readFileSync('js/cinema-upgrade.js', 'utf8');

test('pure gate: unset/false config requires account, only explicit true opens guests', () => {
  assert.equal(resolveAllowGuestPlayback(null), false);
  assert.equal(resolveAllowGuestPlayback(undefined), false);
  assert.equal(resolveAllowGuestPlayback({}), false);
  assert.equal(resolveAllowGuestPlayback({ guest_playback: false }), false);
  assert.equal(resolveAllowGuestPlayback({ guest_playback: 'true' }), false, 'string "true" is not RTDB boolean true');
  assert.equal(resolveAllowGuestPlayback({ guest_playback: true }), true);
});

test('pure gate: signed-in users never blocked, guests blocked only for playback kinds', () => {
  for (const kind of ['player', 'movie', 'series', 'direct', 'live', 'music', 'theater', 'trailer', 'shorts']) {
    assert.ok(GATED_PLAYBACK_KINDS.has(kind));
    assert.equal(shouldBlockPlayback({ kind }), true, `guest blocked for ${kind} by default`);
    assert.equal(shouldBlockPlayback({ kind, user: { uid: 'u1' } }), false, `signed-in allowed for ${kind}`);
    assert.equal(shouldBlockPlayback({ kind, allowGuestPlayback: true }), false, `admin-opened guests allowed for ${kind}`);
  }
  assert.equal(shouldBlockPlayback({ kind: 'browse' }), false);
  assert.equal(shouldBlockPlayback({}), true, 'unknown kind defaults to gated for guests');
});

test('frontend gate helper: overlay login/register, back-to-browsing, pending resume', () => {
  assert.ok(index.includes('function mxRequireAccount(kind, pending)'));
  assert.ok(index.includes('function mxResumePendingPlayback()'));
  assert.ok(index.includes("id=\"authLockSub\""), 'gate can set the required-account message');
  assert.ok(index.includes('Account required to watch — Login or Create account'), 'gate message copy');
  assert.ok(index.includes('id="lockGateBackLink"'), 'guests can still go back to free browsing');
  assert.ok(index.includes("sessionStorage.setItem(_MX_PENDING_PLAYBACK_KEY"), 'pending playback survives Google redirect');
  assert.ok(index.includes('mxPendingPlayback = null; mxClearPendingPlayback(); mxHideAuthGate();') || index.includes('_mxPendingPlayback = null; mxClearPendingPlayback(); mxHideAuthGate();'), 'resume clears pending once');
  assert.ok(index.includes('try { mxResumePendingPlayback(); } catch (_) {}'), 'auth/config success resumes the clicked title');
});

test('every playback entry point is gated (no bypass)', () => {
  const playerAt = index.indexOf("mxRequireAccount('player'");
  const switchAt = index.indexOf("switchView('player')", playerAt);
  assert.ok(playerAt > -1 && switchAt > playerAt, 'movie/series player gated before opening');
  assert.ok(index.includes("mxRequireAccount('direct', { kind: 'direct', id })"), 'direct IMDb play gated');
  assert.ok(index.includes("mxRequireAccount('live', { kind: 'live', ch })"), 'Live TV gated');
  assert.ok(index.includes("mxRequireAccount('music', { kind: 'music', idx, queue: musicState.queue })"), 'music gated with queue remembered');
  assert.ok(upgrade.includes("mxRequireAccount('theater', { kind: 'theater', opts })"), 'theater (trailers/shorts/feeds) gated centrally');
  // Gate must run before the live/news player switches views or closes the dock.
  const liveAt = index.indexOf('function openLivePlayer(ch)');
  const liveHead = index.slice(liveAt, liveAt + 700);
  assert.ok(liveHead.indexOf("mxRequireAccount('live'") < liveHead.indexOf("switchView('livePlayer')"), 'live gate before view switch');
  // Music gate runs before the mini-player paints.
  const musicAt = index.indexOf('async function playMusicAt(idx)');
  const musicHead = index.slice(musicAt, musicAt + 700);
  assert.ok(musicHead.indexOf("mxRequireAccount('music'") < musicHead.indexOf("miniPlayerChart") || musicHead.indexOf("mxRequireAccount('music'") < musicHead.indexOf("musicState.index = idx"), 'music gate before queue/player mutation');
});

test('admin toggle: YES account-lazmi by default, NO opens guests, saved to RTDB', () => {
  assert.ok(admin.includes('Account Required to Watch? (Movies, Series, Live TV, Music, Trailers)'));
  assert.ok(admin.includes('<option value="false">YES — Account lazmi:'), 'YES option first/default');
  assert.ok(admin.includes('<option value="true">NO — Guests can watch freely without any account</option>'));
  assert.ok(admin.includes("cfg.guest_playback === true ? 'true' : 'false'"), 'unset config loads as required');
  assert.ok(admin.includes("guest_playback: document.getElementById('appGuestPlayback').value === 'true'"), 'toggle writes app_config/guest_playback');
});

test('signed-in resume paths cover player/direct/live/music/theater', () => {
  assert.ok(index.includes("if (p.kind === 'player' && p.item) openPlayer(p.item);"));
  assert.ok(index.includes("else if (p.kind === 'direct' && p.id) directPlay(p.id);"));
  assert.ok(index.includes("else if (p.kind === 'live' && p.ch) openLivePlayer(p.ch);"));
  assert.ok(index.includes("else if (p.kind === 'music' && p.queue) { musicState.queue = p.queue; playMusicAt(p.idx || 0); }"));
  assert.ok(index.includes("else if (p.kind === 'theater' && p.opts && window.MXFX && MXFX.openTheater) MXFX.openTheater(p.opts);"));
});

test('cinema-upgrade cache-busted for the theater gate', () => {
  assert.ok(index.includes('/js/cinema-upgrade.js?v=20261230deep'));
});

test('upgrade js stays syntactically valid', () => {
  assert.doesNotThrow(() => new Function(upgrade));
});
