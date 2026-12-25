import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const admin = fs.readFileSync('admin.html', 'utf8');
const coreSource = fs.readFileSync('js/player-core.js', 'utf8');
const start = admin.indexOf('// Wrong-content reports do not contain');
const end = admin.indexOf("document.getElementById('reportsAutoFixBtn')?.addEventListener", start);
const fixSource = admin.slice(start, end);

async function boot(t, promptValue, candidate) {
  let JSDOM;
  try { ({ JSDOM } = await import('jsdom')); } catch { t.skip('jsdom not installed'); return null; }
  const dom = new JSDOM('<!doctype html><body><button id="reportsAutoFixBtn"></button></body>', {
    url: 'https://admin.test/', runScripts: 'outside-only', pretendToBeVisual: true
  });
  const { window } = dom;
  window.eval(coreSource);
  const report = { id: 'tt1234567', imdbId: 'tt1234567', title: 'Wrong Mannat', type: 'series', season: 1, episode: 195, reason: 'wrong_content', status: 'open', ts: 1 };
  const writes = [];
  const reportUpdates = [];
  const fetches = [];
  window.db = {
    ref(path) {
      if (path === 'stream_reports') return {
        limitToLast() { return this; },
        async get() { return { val: () => ({ report1: report }) }; }
      };
      return {
        async set(value) { writes.push({ path, value }); },
        async update(value) { reportUpdates.push({ path, value }); }
      };
    }
  };
  window.auth = { currentUser: { uid: 'admin-1' } };
  window.logAdminAction = async () => {};
  window.toast = () => {};
  window.prompt = () => promptValue;
  window.MX_DOMAIN = { backendOrigin: 'https://backend.test' };
  window.fetch = async url => {
    fetches.push(url);
    return { ok: true, json: async () => ({ item: candidate }) };
  };
  window.eval(fixSource);
  return { dom, window, writes, reportUpdates, fetches };
}

test('Admin stream fix cancellation leaves the report untouched', async (t) => {
  const booted = await boot(t, null, null); if (!booted) return;
  const { window, writes, reportUpdates, fetches } = booted;
  try {
    await window._mxAutoFixWrongTitleReports();
    assert.equal(fetches.length, 0);
    assert.equal(writes.length, 0);
    assert.equal(reportUpdates.length, 0);
  } finally { window.close(); }
});

test('Admin stream fix requires an explicit canonical ID and writes an episode-scoped correction', async (t) => {
  const candidate = { id: 'tmdb-tv-999', tmdbId: 999, imdbId: '', title: 'Correct Mannat', type: 'series' };
  const booted = await boot(t, 'tmdb-999', candidate); if (!booted) return;
  const { window, writes, reportUpdates, fetches } = booted;
  try {
    await window._mxAutoFixWrongTitleReports();
    assert.equal(fetches.length, 1);
    assert.match(fetches[0], /action=detail/);
    assert.match(fetches[0], /id=tmdb-999/);
    assert.equal(writes.length, 1);
    assert.equal(writes[0].path, 'stream_fixes/tt1234567:1:195');
    assert.equal(writes[0].value.reason, 'wrong_content_admin_verified');
    assert.equal(writes[0].value.imdbId, '');
    assert.equal(reportUpdates.length, 1);
    assert.equal(reportUpdates[0].value.status, 'resolved');
  } finally { window.close(); }
});
