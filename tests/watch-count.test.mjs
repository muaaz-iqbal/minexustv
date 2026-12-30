import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const index = fs.readFileSync('index.html', 'utf8');
const guardStart = index.indexOf('function mxLiveAccountUser()');
const liveAccountGuard = index.slice(guardStart, index.indexOf('\nfunction logAnalyticsEvent', guardStart));
assert.ok(guardStart >= 0 && liveAccountGuard.includes('auth.currentUser.isAnonymous'));

function watchHarness() {
  const start = index.indexOf('const _mxWatchActivityAt = new Map();');
  const end = index.indexOf('/* ---- SHAREABLE WATCH LINKS', start);
  assert.ok(start >= 0 && end > start, 'watch progress implementation must be present');
  const writes = [];
  const ref = (path) => ({
    transaction(update) {
      writes.push({ path, kind: 'transaction', update });
      return Promise.resolve();
    },
    update(payload) {
      writes.push({ path, kind: 'update', payload });
      return Promise.resolve();
    }
  });
  const context = vm.createContext({
    S: { user: { uid: 'user-1' }, history: {} },
    auth: { currentUser: { uid: 'user-1', isAnonymous: false } },
    window: {
      MXPlayerCore: {
        historyKey: (item) => item.key,
        findHistoryEntry: () => null,
        sameContent: () => false,
        nextWatchHistory: (entry, payload) => ({ ...entry, ...payload })
      }
    },
    mxCurrentPlayerItem: (item) => item,
    mxCleanRatingVal: (value) => value || '',
    firebase: { database: { ServerValue: { TIMESTAMP: 1000 } } },
    db: { ref },
    Date: { now: () => 10000 },
    console
  });
  vm.runInContext(liveAccountGuard + '\n' + index.slice(start, end), context);
  return { context, writes };
}

test('counted watch activity applies one cooldown to history, stats, and points', async () => {
  const { context, writes } = watchHarness();
  const item = { key: 'movie-1', id: 'tt1234567', title: 'Mannat', type: 'movie', progress: 0.4 };
  assert.equal(context.saveWatchProgress(item, true), true);
  assert.equal(context.saveWatchProgress(item, true), false, 'the second open in the cooldown is not a new play');
  await Promise.resolve();
  const counted = writes.filter((write) => write.kind === 'transaction');
  assert.deepEqual(counted.map((write) => write.path), [
    'users/user-1/history/movie-1',
    'users/user-1/stats/watchCount',
    'users/user-1/stats/points'
  ]);
  assert.equal(writes.filter((write) => write.kind === 'update').length, 1, 'the cooldown still refreshes resume progress');
});

test('anonymous or mismatched Auth cannot write cloud watch progress', async () => {
  const { context, writes } = watchHarness();
  const item = { key: 'movie-1', id: 'tt1234567', title: 'Mannat', type: 'movie' };
  context.auth.currentUser = { uid: 'anonymous-1', isAnonymous: true };
  assert.equal(context.saveWatchProgress(item, true), false);
  context.auth.currentUser = { uid: 'other-user', isAnonymous: false };
  assert.equal(context.saveWatchProgress(item, true), false);
  context.auth.currentUser = null;
  assert.equal(context.saveWatchProgress(item, true), false);
  assert.equal(writes.length, 0);
});

test('ordinary progress saves never increment watch stats', async () => {
  const { context, writes } = watchHarness();
  const item = { key: 'movie-1', id: 'tt1234567', title: 'Mannat', type: 'movie' };
  assert.equal(context.saveWatchProgress(item), false);
  await Promise.resolve();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].path, 'users/user-1/history/movie-1');
  assert.equal(writes[0].kind, 'update');
});
