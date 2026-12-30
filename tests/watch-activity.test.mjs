import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

const admin = fs.readFileSync('admin.html', 'utf8');

function activityHarness() {
  const dom = new JSDOM('<!doctype html><body><table><tbody id="userWatchActivityBody"></tbody></table></body>', {
    url: 'https://admin.test/', runScripts: 'outside-only'
  });
  const identityStart = admin.indexOf('function _admTitleKey');
  const identityEnd = admin.indexOf('async function openUserHistory', identityStart);
  const renderStart = admin.indexOf('function _watchActivityCount');
  const renderEnd = admin.indexOf("db.ref('users').on('value'", renderStart);
  assert.ok(identityStart >= 0 && identityEnd > identityStart, 'admin identity helpers must exist');
  assert.ok(renderStart >= 0 && renderEnd > renderStart, 'admin activity renderer must exist');
  const escapeHtml = (value) => String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const context = vm.createContext({ document: dom.window.document, escapeHtml, console });
  vm.runInContext(admin.slice(identityStart, identityEnd) + '\n' + admin.slice(renderStart, renderEnd), context);
  return { dom, context };
}

test('admin watch activity keeps show-level and episode identities separate', () => {
  const { dom, context } = activityHarness();
  try {
    const show = { id: 'tt1234567', title: 'Mannat', type: 'series', year: '2026' };
    const episode = { ...show, type: 'episode', season: 1, episode: 2 };
    assert.notEqual(context._admContentKey(show), context._admContentKey(episode));
    assert.notEqual(context._admContentKey(episode), context._admContentKey({ ...episode, episode: 3 }));
    assert.equal(context._admContentKey({ ...show, season: 1, episode: 1 }), 'tt1234567#s1e1');
    assert.equal(context._admContentKey(show), 'tt1234567');
  } finally { dom.window.close(); }
});

test('admin recent channels read the dedicated liveHistory node', () => {
  const { dom, context } = activityHarness();
  try {
    const buckets = context._admUserBuckets({
      history: { movie: { id: 'tt1234567', title: 'Mannat', type: 'movie' } },
      liveHistory: { ch01: { id: 'ch01', name: '24 News', logo: 'logo.png', watchedAt: 2000 } }
    });
    assert.equal(buckets.watched.length, 1);
    assert.equal(buckets.channels.length, 1);
    assert.equal(buckets.channels[0].title, '24 News');
    assert.equal(buckets.channels[0].type, 'live');
  } finally { dom.window.close(); }
});

test('admin activity renders who/title/when/count without an IP or location column', () => {
  const { dom, context } = activityHarness();
  try {
    context._allUsersCache = {
      'user-1': {
        name: 'Ayesha', email: 'ayesha@example.test',
        history: {
          show: { id: 'tt1234567', title: 'Mannat', type: 'series', watchedAt: 1000, watchCount: 2 },
          episode: { id: 'tt1234567', title: 'Mannat', type: 'episode', season: 1, episode: 2, watchedAt: 2000, lastWatchedAt: 2000, watchCount: 4 }
        }
      }
    };
    context.renderUserWatchActivity();
    const text = dom.window.document.getElementById('userWatchActivityBody').textContent;
    assert.match(text, /Ayesha/);
    assert.match(text, /ayesha@example\.test/);
    assert.match(text, /Mannat/);
    assert.match(text, /S1E2/);
    assert.match(text, /4/);
    assert.match(text, /1\+|2/);
    assert.doesNotMatch(text, /IP address|precise location/i);
  } finally { dom.window.close(); }
});
