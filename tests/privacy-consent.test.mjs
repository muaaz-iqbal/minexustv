import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const index = fs.readFileSync('index.html', 'utf8');
const upgrade = fs.readFileSync('js/cinema-upgrade.js', 'utf8');

function consentHarness() {
  const start = index.indexOf('let _analyticsSessionId = null;');
  const eventsEnd = index.indexOf('/* Skip-to-content', start);
  const sessionStart = index.indexOf('let _sessionLogged = false;', eventsEnd);
  const sessionEnd = index.indexOf('/* ---- PWA SERVICE WORKER', sessionStart);
  assert.ok(start >= 0 && eventsEnd > start && sessionStart > eventsEnd && sessionEnd > sessionStart);
  const local = new Map([['mx_analytics_consent', 'denied']]);
  const session = new Map();
  const writes = [];
  let anonymousSignIns = 0;
  let anonymousSignOuts = 0;
  const storage = (map) => ({
    getItem: (key) => map.has(key) ? map.get(key) : null,
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key)
  });
  const ref = (path) => ({
    push: () => ({
      set: (payload) => { writes.push({ path, kind: 'event', payload }); return Promise.resolve(); }
    }),
    update: (payload) => { writes.push({ path, kind: 'update', payload }); return Promise.resolve(); }
  });
  const context = vm.createContext({
    localStorage: storage(local),
    sessionStorage: storage(session),
    S: { user: null, history: {} },
    window: { location: { search: '', pathname: '/', hostname: 'example.test' } },
    location: { hostname: 'example.test' },
    navigator: { userAgent: 'Desktop' },
    document: { referrer: '' },
    URLSearchParams,
    Intl,
    db: { ref },
    firebase: { database: { ServerValue: { TIMESTAMP: 1234, increment: (n) => ({ increment: n }) } } },
    auth: {
      currentUser: null,
      signInAnonymously: () => { anonymousSignIns += 1; return Promise.resolve({ user: null }); },
      signOut: () => { anonymousSignOuts += 1; return Promise.resolve(); }
    },
    console
  });
  vm.runInContext(index.slice(start, eventsEnd) + '\n' + index.slice(sessionStart, sessionEnd), context);
  // The consent helpers are exercised after Firebase's first Auth callback.
  vm.runInContext('_authStateSettled = true;', context);
  return {
    context, local, session, writes,
    get anonymousSignIns() { return anonymousSignIns; },
    get anonymousSignOuts() { return anonymousSignOuts; }
  };
}

test('denied analytics consent causes no session ID, auth, or database writes', () => {
  const h = consentHarness();
  h.context.logAnalyticsEvent('page_view');
  h.context.logSessionStart();
  h.context.ensureAnalyticsIdentity();
  h.context.mxWatchFunnel('start');
  assert.equal(h.writes.length, 0);
  assert.equal(h.anonymousSignIns, 0);
  assert.equal(h.session.has('mtv_sid'), false);
});

test('accepting consent lazily creates the session identity and records analytics', () => {
  const h = consentHarness();
  h.local.set('mx_analytics_consent', 'granted');
  h.context.ensureAnalyticsIdentity();
  assert.equal(h.anonymousSignIns, 1);
  h.context.auth.currentUser = { uid: 'anonymous-1' };
  h.context.S.anonUid = 'anonymous-1';
  h.context.logSessionStart();
  assert.equal(h.session.has('mtv_sid'), true);
  assert.ok(h.writes.some((write) => write.kind === 'event' && write.payload.type === 'session_start'));
  assert.ok(h.writes.some((write) => write.path === 'analytics/totals'));
});

test('accepting consent waits for Auth before marking the session as logged', () => {
  const h = consentHarness();
  h.local.set('mx_analytics_consent', 'granted');
  h.context.ensureAnalyticsIdentity();
  h.context.logSessionStart();
  assert.equal(h.writes.length, 0, 'no event or counter may be written before an identity exists');
  h.context.auth.currentUser = { uid: 'anonymous-1', isAnonymous: true };
  h.context.S.anonUid = 'anonymous-1';
  h.context.logSessionStart();
  const sessionEvent = h.writes.find((write) => write.payload && write.payload.type === 'session_start');
  assert.ok(sessionEvent, 'the auth-state callback can record the session after sign-in');
  assert.equal(sessionEvent.payload.uid, 'anonymous-1');
});

test('consent acceptance does not race a saved account during Auth restoration', () => {
  const h = consentHarness();
  h.local.set('mx_analytics_consent', 'granted');
  vm.runInContext('_authStateSettled = false;', h.context);
  h.context.ensureAnalyticsIdentity();
  assert.equal(h.anonymousSignIns, 0, 'restoring Auth must not be replaced by an anonymous session');
  h.context.auth.currentUser = { uid: 'real-user', isAnonymous: false };
  vm.runInContext('_authStateSettled = true;', h.context);
  h.context.ensureAnalyticsIdentity();
  assert.equal(h.anonymousSignIns, 0);
  assert.equal(h.context.S.anonUid, 'real-user');
});

test('repeated consent acceptance shares one in-flight anonymous Auth request', async () => {
  const h = consentHarness();
  h.local.set('mx_analytics_consent', 'granted');
  let calls = 0;
  let resolveSignIn;
  h.context.auth.signInAnonymously = () => {
    calls += 1;
    return new Promise((resolve) => { resolveSignIn = resolve; });
  };
  h.context.ensureAnalyticsIdentity();
  h.context.ensureAnalyticsIdentity();
  assert.equal(calls, 1);
  resolveSignIn({ user: null });
  await Promise.resolve();
  await Promise.resolve();
});

test('analytics events keep the current Auth identity and reject direct location fields', () => {
  const h = consentHarness();
  h.local.set('mx_analytics_consent', 'granted');
  h.context.auth.currentUser = { uid: 'real-user', isAnonymous: false };
  h.context.S.user = { uid: 'real-user', isAnonymous: false };
  h.context.logAnalyticsEvent('page_view', {
    uid: 'spoofed-user', type: 'spoofed', ts: 1,
    ip: '192.0.2.1', preciseLocation: 'private'
  });
  const event = h.writes.find((write) => write.kind === 'event');
  assert.ok(event);
  assert.equal(event.payload.uid, 'real-user');
  assert.equal(event.payload.type, 'page_view');
  assert.equal(event.payload.ts, 1234);
  assert.equal(event.payload.ip, undefined);
  assert.equal(event.payload.preciseLocation, undefined);
  h.context.auth.currentUser = null;
  h.context.logAnalyticsEvent('page_view');
  assert.equal(h.writes.filter((write) => write.kind === 'event').length, 1, 'a stale S.user must not be used after sign-out');
});

test('session IDs cannot be created directly while consent is denied', () => {
  const h = consentHarness();
  assert.equal(h.context.mxAnalyticsSessionId(), null);
  assert.equal(h.session.has('mtv_sid'), false);
  assert.equal(h.writes.length, 0);
});

test('withdrawing consent signs out only an anonymous identity', () => {
  const h = consentHarness();
  h.context.auth.currentUser = null;
  h.context.mxSignOutAnonymousForConsent();
  assert.equal(h.anonymousSignOuts, 0, 'denied consent must not create an anonymous session');

  h.local.set('mx_analytics_consent', 'granted');
  h.context.auth.currentUser = { uid: 'anonymous-1', isAnonymous: true };
  h.context.S.anonUid = 'anonymous-1';
  h.local.set('mx_analytics_consent', 'denied');
  h.context.mxSignOutAnonymousForConsent();
  assert.equal(h.anonymousSignOuts, 1);
  assert.equal(h.context.S.anonUid, null);

  h.context.auth.currentUser = { uid: 'real-user', isAnonymous: false };
  h.context.mxSignOutAnonymousForConsent();
  assert.equal(h.anonymousSignOuts, 1, 'a real account must not be signed out by analytics revocation');
});

test('stream-error and server-health telemetry writes honor consent', () => {
  const errorStart = index.indexOf('function mxLogStreamError');
  const errorEnd = index.indexOf('function mxPaintServerHealth', errorStart);
  const successStart = index.indexOf('function recordServerSuccess');
  const successEnd = index.indexOf('function buildPlayerUI', successStart);
  assert.ok(errorStart >= 0 && errorEnd > errorStart && successStart >= 0 && successEnd > successStart);
  const local = new Map([['mx_analytics_consent', 'denied']]);
  const writes = [];
  const context = vm.createContext({
    localStorage: { getItem: (key) => local.get(key) || null },
    SERVER_STATES: ['idle', 'connecting', 'playing', 'timeout', 'error', 'blocked'],
    MX_STREAM_ERROR_LOG_CAP: 15,
    _mxStreamErrorLogCount: 0,
    S: { activeItem: { id: 'movie', title: 'Movie' }, activeSeason: 0, activeEpisode: 0, _mxPlayStartedAt: 0 },
    window: { location: { pathname: '/' } },
    document: { dispatchEvent: () => {} },
    CustomEvent: class CustomEvent {},
    console: { warn: () => {} },
    mxServerName: (key) => key,
    mxReasonLabel: () => 'Timeout',
    mxServerHealthKey: () => 'movie',
    mxMarkServerPlaying: () => {},
    mxWatchFunnel: () => {},
    mxAnalyticsConsentGranted: () => local.get('mx_analytics_consent') === 'granted',
    firebase: { database: { ServerValue: { TIMESTAMP: 1234, increment: (n) => ({ increment: n }) } } },
    db: { ref: (path) => ({
      push: (payload) => { writes.push({ path, kind: 'push', payload }); return Promise.resolve(); },
      set: (payload) => { writes.push({ path, kind: 'set', payload }); return Promise.resolve(); }
    }) }
  });
  vm.runInContext(index.slice(errorStart, errorEnd) + '\n' + index.slice(successStart, successEnd), context);
  context.mxLogStreamError('server', 'error', 'timeout');
  context.recordServerSuccess({ id: 'movie' }, 'server');
  assert.equal(writes.length, 0, 'denied consent must suppress all player telemetry writes');
  local.set('mx_analytics_consent', 'granted');
  context.mxLogStreamError('server', 'error', 'timeout');
  context.recordServerSuccess({ id: 'movie' }, 'server');
  assert.ok(writes.some((write) => write.path === 'stream_error_logs'));
  assert.ok(writes.some((write) => write.path === 'serverHealth/movie/lastGood'));
  assert.ok(writes.some((write) => write.path === 'serverHealth/_globalStats/server/successCount'));
});

test('anonymous Auth identities cannot trigger cloud watch-history sync', async () => {
  const start = upgrade.indexOf('MXFX.syncLocalToFirebase = async function (uid)');
  const end = upgrade.indexOf('\n  };', start);
  assert.ok(start >= 0 && end > start, 'cloud sync function must be present');
  let reads = 0;
  const context = vm.createContext({
    MXFX: {},
    auth: { currentUser: { uid: 'anonymous-1', isAnonymous: true } },
    db: { ref: () => { reads += 1; throw new Error('anonymous cloud read must not happen'); } },
    console
  });
  const cwGuardStart = upgrade.indexOf('function cwAccountUser()');
  const cwAccountGuard = upgrade.slice(cwGuardStart, upgrade.indexOf('\n  function cwCurrentItem', cwGuardStart));
  assert.ok(cwGuardStart >= 0 && cwAccountGuard.includes('auth.currentUser.isAnonymous'));
  vm.runInContext(cwAccountGuard + '\n' + upgrade.slice(start, end + 4), context);
  await context.MXFX.syncLocalToFirebase('anonymous-1');
  context.auth.currentUser = { uid: 'real-user', isAnonymous: false };
  await context.MXFX.syncLocalToFirebase('anonymous-1');
  context.auth.currentUser = null;
  await context.MXFX.syncLocalToFirebase('real-user');
  delete context.auth;
  await context.MXFX.syncLocalToFirebase('real-user');
  assert.equal(reads, 0, 'missing, anonymous, and mismatched Auth identities must all fail closed');
});
