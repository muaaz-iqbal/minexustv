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

function downloadContext(extra) {
  const downloads = [];
  class Blob {
    constructor(parts, options) {
      this.parts = parts;
      this.options = options;
      downloads.push(this);
    }
  }
  const context = vm.createContext({
    Blob,
    URL: { createObjectURL: () => 'blob:test', revokeObjectURL: () => {} },
    document: {
      body: { appendChild: () => {} },
      createElement: () => ({ click: () => {}, remove: () => {} })
    },
    setTimeout: () => 0,
    toast: () => {},
    console,
    window: {},
    ...extra
  });
  return { context, downloads };
}

function exportedJson(downloads) {
  assert.equal(downloads.length, 1);
  return JSON.parse(downloads[0].parts[0]);
}

test('account export includes the complete cloud activity scope', async () => {
  const start = index.indexOf('async function mxExportAccountJson()');
  const marker = 'window.mxExportAccountJson = mxExportAccountJson;';
  const end = index.indexOf(marker, start);
  assert.ok(start >= 0 && end > start);
  const cloud = {
    history: { movie: { id: 'movie', title: 'Movie' } },
    liveHistory: { news: { name: 'News', watchedAt: 20 } },
    watchlist: { saved: { id: 'saved', title: 'Saved' } },
    likes: { liked: { id: 'liked', title: 'Liked' } },
    searches: { one: { query: 'movie', time: 10 } },
    music: { liked: { song: { id: 'song', title: 'Song' } }, searchHistory: { one: { query: 'song', time: 11 } } },
    email: 'private@example.test'
  };
  const paths = [];
  const { context, downloads } = downloadContext({
    S: { user: { uid: 'user-1' }, history: {}, watchlist: {}, likes: {} },
    auth: { currentUser: { uid: 'user-1', isAnonymous: false } },
    db: { ref: (path) => { paths.push(path); return { get: async () => ({ val: () => cloud }) }; } },
    mxDedupeHistory: (items) => items
  });
  vm.runInContext(liveAccountGuard + '\n' + index.slice(start, end + marker.length), context);
  await context.mxExportAccountJson();
  assert.deepEqual(paths, ['users/user-1']);
  const payload = exportedJson(downloads);
  assert.equal(payload.uid, 'user-1');
  assert.equal(payload.history[0].id, 'movie');
  assert.equal(payload.liveHistory[0].name, 'News');
  assert.equal(payload.watchlist[0].id, 'saved');
  assert.equal(payload.likes[0].id, 'liked');
  assert.equal(payload.searches[0].query, 'movie');
  assert.equal(payload.music.liked.song.title, 'Song');
  assert.equal(payload.email, undefined, 'profile/email data is not part of the activity export');
});

test('a cached account cannot export cloud activity with anonymous Auth', async () => {
  const start = index.indexOf('async function mxExportAccountJson()');
  const marker = 'window.mxExportAccountJson = mxExportAccountJson;';
  const end = index.indexOf(marker, start);
  let reads = 0;
  const { context, downloads } = downloadContext({
    S: { user: { uid: 'user-1' }, history: { stale: { id: 'stale' } } },
    auth: { currentUser: { uid: 'anonymous-1', isAnonymous: true } },
    db: { ref: () => { reads += 1; throw new Error('cloud read must not happen'); } },
    mxDedupeHistory: (items) => items
  });
  vm.runInContext(liveAccountGuard + '\n' + index.slice(start, end + marker.length), context);
  await context.mxExportAccountJson();
  assert.equal(reads, 0);
  assert.equal(downloads.length, 0);
});

test('admin export uses a fresh snapshot and includes searches and music', async () => {
  const start = admin.indexOf('async function exportUserHistoryJson()');
  const end = admin.indexOf("document.addEventListener('keydown'", start);
  assert.ok(start >= 0 && end > start);
  const cloud = {
    name: 'Member', email: 'member@example.test',
    history: { movie: { id: 'movie', title: 'Movie' } },
    liveHistory: { news: { name: 'News' } },
    searches: { one: { query: 'fresh search', time: 10 } },
    music: { liked: { song: { id: 'song', title: 'Fresh song' } } }
  };
  const paths = [];
  const { context, downloads } = downloadContext({
    _histUid: 'user-1',
    _adminVerifiedUid: 'admin-1',
    auth: { currentUser: { uid: 'admin-1', isAnonymous: false } },
    _allUsersCache: { 'user-1': { name: 'Stale cache' } },
    db: { ref: (path) => { paths.push(path); return { get: async () => ({ val: () => cloud }) }; } },
    _admUserBuckets: (user) => ({
      watched: Object.values(user.history || {}),
      watchlist: [], liked: [], channels: Object.values(user.liveHistory || {})
    })
  });
  vm.runInContext(adminLiveGuard + '\n' + admin.slice(start, end), context);
  await context.exportUserHistoryJson();
  assert.deepEqual(paths, ['users/user-1']);
  const payload = exportedJson(downloads);
  assert.equal(payload.name, 'Member');
  assert.equal(payload.watched[0].id, 'movie');
  assert.equal(payload.recentChannels[0].name, 'News');
  assert.equal(payload.searches[0].query, 'fresh search');
  assert.equal(payload.music.liked.song.title, 'Fresh song');
});
