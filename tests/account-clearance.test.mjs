import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const index = fs.readFileSync('index.html', 'utf8');
const admin = fs.readFileSync('admin.html', 'utf8');
const guardStart = index.indexOf('function mxLiveAccountUser()');
const liveAccountGuard = index.slice(guardStart, index.indexOf('\nfunction logAnalyticsEvent', guardStart));
assert.ok(guardStart >= 0 && liveAccountGuard.includes('auth.currentUser.isAnonymous'));
const adminGuardStart = admin.indexOf('function _adminLiveUser()');
const adminLiveGuard = admin.slice(adminGuardStart, admin.indexOf('\nfunction escapeHtml', adminGuardStart));
assert.ok(adminGuardStart >= 0 && adminLiveGuard.includes('_adminVerifiedUid'));

function accountClearHarness() {
  const start = index.indexOf('async function mxClearCloudWatchHistory()');
  const endMarker = 'window.mxClearCloudWatchHistory = mxClearCloudWatchHistory;';
  const end = index.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start, 'account clear action must exist');
  const updates = [];
  const toasts = [];
  const button = { disabled: false };
  const context = vm.createContext({
    S: { user: { uid: 'user-1' }, history: { movie: { id: 'movie' } }, liveHistory: { channel: { name: 'News' } } },
    auth: { currentUser: { uid: 'user-1', isAnonymous: false } },
    db: { ref: (path) => ({ update: async (payload) => { updates.push({ path, payload }); } }) },
    document: { getElementById: () => button },
    window: { confirm: () => true },
    refreshAccountCounts: () => {},
    renderAccountView: async () => {},
    toast: (message) => toasts.push(message),
    console
  });
  vm.runInContext(liveAccountGuard + '\n' + index.slice(start, end + endMarker.length), context);
  return { context, updates, toasts, button };
}

function adminClearHarness() {
  const start = admin.indexOf('async function clearUserHistory()');
  const end = admin.indexOf('function closeUserHistory()', start);
  assert.ok(start >= 0 && end > start, 'admin clear action must exist');
  const updates = [];
  const audits = [];
  const context = vm.createContext({
    _histUid: 'user-1',
    _adminVerifiedUid: 'admin-1',
    auth: { currentUser: { uid: 'admin-1', isAnonymous: false } },
    _allUsersCache: { 'user-1': { name: 'Member', history: { movie: {} }, liveHistory: { channel: {} } } },
    db: { ref: (path) => ({ update: async (payload) => { updates.push({ path, payload }); } }) },
    window: { confirm: () => true },
    renderUserWatchActivity: () => {},
    renderUserHistTab: () => {},
    logAdminAction: async (...args) => audits.push(args),
    toast: () => {},
    console
  });
  vm.runInContext(adminLiveGuard + '\n' + admin.slice(start, end), context);
  return { context, updates, audits };
}

test('account cloud clearing removes title/episode and Live TV history together', async () => {
  const h = accountClearHarness();
  await h.context.mxClearCloudWatchHistory();
  assert.equal(h.updates.length, 1);
  assert.equal(h.updates[0].path, 'users/user-1');
  assert.equal(h.updates[0].payload.history, null);
  assert.equal(h.updates[0].payload.liveHistory, null);
  assert.equal(Object.keys(h.context.S.history).length, 0);
  assert.equal(Object.keys(h.context.S.liveHistory).length, 0);
  assert.equal(h.button.disabled, false);
  assert.match(h.toasts.at(-1), /Live TV/);
});

test('anonymous or mismatched Auth cannot clear another cloud history', async () => {
  const h = accountClearHarness();
  h.context.auth.currentUser = { uid: 'anonymous-1', isAnonymous: true };
  await h.context.mxClearCloudWatchHistory();
  h.context.auth.currentUser = { uid: 'other-user', isAnonymous: false };
  await h.context.mxClearCloudWatchHistory();
  assert.equal(h.updates.length, 0);
  assert.equal(h.context.S.history.movie.id, 'movie');
});

test('admin clearing uses the same scoped multi-path update and writes an audit event', async () => {
  const h = adminClearHarness();
  await h.context.clearUserHistory();
  assert.equal(h.updates.length, 1);
  assert.equal(h.updates[0].path, 'users/user-1');
  assert.equal(h.updates[0].payload.history, null);
  assert.equal(h.updates[0].payload.liveHistory, null);
  assert.equal(Object.keys(h.context._allUsersCache['user-1'].history).length, 0);
  assert.equal(Object.keys(h.context._allUsersCache['user-1'].liveHistory).length, 0);
  assert.equal(h.audits.length, 1);
  assert.equal(h.audits[0][0], 'user_history_cleared');
  assert.match(h.audits[0][1], /Live TV/);
});

test('admin history clearing rejects anonymous, unverified, and mismatched sessions', async () => {
  const h = adminClearHarness();
  h.context.auth.currentUser.isAnonymous = true;
  await h.context.clearUserHistory();
  h.context.auth.currentUser = { uid: 'other-admin', isAnonymous: false };
  await h.context.clearUserHistory();
  h.context.auth.currentUser = { uid: 'admin-1', isAnonymous: false };
  h.context._adminVerifiedUid = null;
  await h.context.clearUserHistory();
  assert.equal(h.updates.length, 0);
  assert.equal(h.audits.length, 0);
});
