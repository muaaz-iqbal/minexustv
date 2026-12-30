import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const index = fs.readFileSync('index.html', 'utf8');
const pendingKey = 'mx_pending_playback_v1';
const guardStart = index.indexOf('function mxLiveAccountUser()');
const liveAccountGuard = index.slice(guardStart, index.indexOf('\nfunction logAnalyticsEvent', guardStart));
assert.ok(guardStart >= 0 && liveAccountGuard.includes('auth.currentUser.isAnonymous'));

function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key)
  };
}

function loadPendingGate(storage, user = null) {
  const start = index.indexOf('function mxResolveAllowGuestPlayback');
  const end = index.indexOf('\nfunction mapMeta', start);
  assert.ok(start >= 0 && end > start, 'pending playback gate source must be present');
  const calls = { player: [], direct: [], live: [], music: [], theater: [] };
  const mxfx = { openTheater: (opts) => calls.theater.push(opts) };
  const context = {
    S: { user, allowGuestPlayback: false },
    auth: { currentUser: user ? { ...user, isAnonymous: false } : null },
    sessionStorage: storage,
    document: { getElementById: () => null },
    window: { MXFX: mxfx },
    MXFX: mxfx,
    openPlayer: (item) => calls.player.push(item),
    directPlay: (id) => calls.direct.push(id),
    openLivePlayer: (channel) => calls.live.push(channel),
    musicState: { queue: [] },
    playMusicAt: (idx) => calls.music.push(idx),
    console
  };
  vm.createContext(context);
  vm.runInContext(liveAccountGuard + '\n' + index.slice(start, end), context);
  return { context, calls };
}

test('pending playback survives a top-level OAuth reload for every gated kind', () => {
  const cases = [
    ['player', { kind: 'player', item: { id: 'tt1', title: 'Movie' } }, 'player'],
    ['direct', { kind: 'direct', id: 'tt1375666' }, 'direct'],
    ['live', { kind: 'live', ch: { name: 'Channel', streamUrl: 'https://example.test/live.m3u8' } }, 'live'],
    ['music', { kind: 'music', idx: 1, queue: [{ id: 'a' }, { id: 'b' }] }, 'music'],
    ['theater', { kind: 'theater', opts: { videoId: 'abc123', title: 'Trailer' } }, 'theater']
  ];
  for (const [kind, pending, callName] of cases) {
    const storage = memoryStorage();
    const guest = loadPendingGate(storage);
    assert.equal(guest.context.mxRequireAccount(kind, pending), true, `${kind} is gated for guests`);
    assert.ok(storage.getItem(pendingKey), `${kind} is persisted before redirect`);

    // A new document has a fresh in-memory _mxPendingPlayback. Only the
    // sessionStorage value can restore the intended playback after OAuth.
    const returning = loadPendingGate(storage, { uid: 'user-1' });
    returning.context.mxResumePendingPlayback();
    assert.equal(storage.getItem(pendingKey), null, `${kind} is cleared after resume`);
    if (kind === 'music') assert.deepEqual(returning.calls.music, [1]);
    else if (kind === 'theater') assert.equal(returning.calls.theater[0].videoId, 'abc123');
    else assert.equal(returning.calls[callName].length, 1, `${kind} resumed`);
  }
});

test('iframe auth messages require the same origin and exact frame window', async () => {
  const start = index.indexOf('  // ---- Auth Handlers ----');
  const end = index.indexOf("  document.getElementById('accountLogoutBtn')", start);
  assert.ok(start >= 0 && end > start, 'auth bridge source must be present');

  const frameWindow = {};
  const elements = {
    lockGateBackLink: { addEventListener() {} },
    lockCloseBtn: { addEventListener() {} },
    mxLoginFrame: { contentWindow: frameWindow }
  };
  let messageHandler;
  let hidden = 0;
  let resumed = 0;
  const redirects = [];
  const auth = {
    currentUser: null,
    authStateReady: () => Promise.resolve(),
    signInWithRedirect: async (provider) => { redirects.push(provider); }
  };
  const context = {
    window: {
      location: { origin: 'https://mizanflix.test' },
      addEventListener: (type, handler) => { if (type === 'message') messageHandler = handler; }
    },
    document: { getElementById: (id) => elements[id] || null },
    S: { user: null },
    auth,
    googleProvider: { name: 'google' },
    _mxPendingPlayback: null,
    mxClearPendingPlayback() {},
    mxHideAuthGate() { hidden += 1; },
    mxResumePendingPlayback() { resumed += 1; },
    toast() {},
    console
  };
  vm.createContext(context);
  vm.runInContext(index.slice(start, end), context);
  assert.equal(typeof messageHandler, 'function');

  const send = (data, origin = 'https://mizanflix.test', source = frameWindow) => {
    messageHandler({ origin, source, data: { source: 'mizanflix-login', ...data } });
  };
  send({ type: 'mx-google-redirect' }, 'https://attacker.test');
  send({ type: 'mx-google-redirect' }, 'https://mizanflix.test', {});
  assert.equal(redirects.length, 0, 'spoofed messages cannot start OAuth');

  send({ type: 'mx-google-redirect' });
  assert.equal(redirects.length, 1, 'valid frame requests top-level Google redirect');
  assert.equal(redirects[0], context.googleProvider);

  send({ type: 'mx-auth-success' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(resumed, 0, 'a message alone does not authenticate the parent');

  auth.currentUser = { uid: 'user-1', isAnonymous: false };
  send({ type: 'mx-auth-success' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(context.S.user.uid, 'user-1');
  assert.equal(hidden, 1);
  assert.equal(resumed, 1, 'confirmed Firebase user resumes playback');
});
