import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const admin = fs.readFileSync('admin.html', 'utf8');
const start = admin.indexOf('function _mergeRecoveredValues');
const endMarker = '\n}\n\nconst _restoreBtn';
const end = admin.indexOf(endMarker, start);
assert.ok(start > -1 && end > start, 'recovery merge helper is present');
const merge = new Function(`${admin.slice(start, end + 2)}; return _mergeRecoveredValues;`)();
const restoreStart = admin.indexOf('function _restoreMissingCollection');
const restoreEndMarker = '\n}\n\nconst _restoreBtn';
const restoreEnd = admin.indexOf(restoreEndMarker, restoreStart);
assert.ok(restoreStart > -1 && restoreEnd > restoreStart, 'atomic recovery helper is present');
const restoreMissing = new Function('_mergeRecoveredValues', `${admin.slice(restoreStart, restoreEnd + 2)}; return _restoreMissingCollection;`)(merge);

test('legacy restore fills gaps without replacing existing config or false/empty values', () => {
  const recovered = { adToggles: { monetag: true, customSlots: true }, monetag: { vignetteZone: 'old' }, seo: { title: 'old' } };
  const existing = { adToggles: { monetag: false, customSlots: false }, monetag: { vignetteZone: '' }, seo: { title: 'live' } };
  assert.deepEqual(merge(recovered, existing), {
    adToggles: { monetag: false, customSlots: false }, monetag: { vignetteZone: '' }, seo: { title: 'live' }
  });
  assert.deepEqual(merge({ missing: 'recovered' }, { present: false }), { missing: 'recovered', present: false });
});

test('legacy restore preserves existing server, channel, and leaderboard records', () => {
  const recovered = { one: { name: 'Recovered', url: 'old', order: 1 }, two: { name: 'Recovered two' } };
  const existing = { one: { name: 'Live', url: 'live' } };
  assert.deepEqual(merge(recovered, existing), {
    one: { name: 'Live', url: 'live', order: 1 }, two: { name: 'Recovered two' }
  });
  const leaderboard = merge({ oldUser: { points: 1, name: 'Old' } }, { oldUser: { points: 99 } });
  assert.equal(leaderboard.oldUser.points, 99);
  assert.equal(leaderboard.oldUser.name, 'Old');
});

test('the real restore click handler merges live records instead of overwriting them', async () => {
  const handlerMarker = "_restoreBtn.addEventListener('click', ";
  const handlerStart = admin.indexOf(handlerMarker);
  const arrowStart = admin.indexOf('async () => {', handlerStart);
  const handlerEnd = admin.indexOf('\n  });\n}\n\nif (_exportBtn)', arrowStart);
  assert.ok(handlerStart > -1 && arrowStart > handlerStart && handlerEnd > arrowStart, 'restore handler is present');
  const callbackSource = admin.slice(arrowStart, handlerEnd) + '\n  }';
  const recovered = {
    app_config: { adToggles: { monetag: true, customSlots: true }, monetag: { vignetteZone: 'old' }, adsterra: { key320x50: 'recovered' } },
    custom_servers: { one: { name: 'Recovered', url: 'old', order: 1 }, two: { name: 'Recovered two' } },
    custom_channels: { ch1: { name: 'Recovered channel', streamUrl: 'old', logo: 'new-logo' } },
    leaderboard: { oldUser: { points: 1, name: 'Old' } }
  };
  const existing = {
    app_config: { adToggles: { monetag: false, customSlots: false }, monetag: { vignetteZone: '' }, tmdb_api_key: 'live' },
    custom_servers: { one: { name: 'Live', url: 'live' } },
    custom_channels: { ch1: { name: 'Live channel', streamUrl: 'live' } },
    leaderboard: { oldUser: { points: 99 } }
  };
  const writes = {};
  const db = { ref(path) { return {
    once: async () => ({ val: () => existing[path] }),
    update: async value => { writes[path] = value; }
  }; } };
  const restoreBtn = { disabled: false };
  const status = { textContent: '', innerHTML: '' };
  let logged = false;
  const handler = new Function(
    'db', 'prompt', 'toast', 'logAdminAction', '_safeAdminEscape', '_restoreBtn', '_backupStatus',
    'RECOVERED_BACKUP_DATA', '_mergeRecoveredValues', '_restoreMissingCollection', `return (${callbackSource});`
  )(db, () => 'CONFIRM', () => {}, async () => { logged = true; }, value => String(value), restoreBtn, status, recovered, merge, restoreMissing);
  await handler();
  assert.equal(writes.app_config.adToggles.monetag, false);
  assert.equal(writes.app_config.adToggles.customSlots, false);
  assert.equal(writes.app_config.monetag.vignetteZone, '');
  assert.equal(writes.app_config.tmdb_api_key, 'live');
  assert.equal(writes.app_config.adsterra.key320x50, 'recovered');
  assert.equal(writes.custom_servers.one.name, 'Live');
  assert.equal(writes.custom_servers.one.url, 'live');
  assert.equal(writes.custom_servers.one.order, 1, 'missing fields are filled');
  assert.equal(writes.custom_servers.two.name, 'Recovered two');
  assert.equal(writes.custom_channels.ch1.name, 'Live channel');
  assert.equal(writes.custom_channels.ch1.streamUrl, 'live');
  assert.equal(writes.custom_channels.ch1.logo, 'new-logo');
  assert.equal(writes.leaderboard.oldUser.points, 99);
  assert.equal(writes.leaderboard.oldUser.name, 'Old');
  assert.equal(logged, true);
  assert.equal(restoreBtn.disabled, false);
});

test('restore transactions every recovered collection through the missing-only merge', async () => {
  for (const collection of ['app_config', 'custom_servers', 'custom_channels', 'leaderboard']) {
    assert.ok(admin.includes(`_restoreMissingCollection(db, '${collection}', RECOVERED_BACKUP_DATA.${collection})`), `${collection} uses the recovery merge`);
  }
  let updates = 0;
  const ref = { transaction: updater => {
    const apply = current => { updates++; return updater(current); };
    apply({ one: { name: 'stale' } });
    const latest = { one: { name: 'live concurrently' }, two: { name: 'live two' } };
    const result = apply(latest);
    assert.equal(result.one.name, 'live concurrently');
    assert.equal(result.one.order, 1, 'the gap is still filled on retry');
    assert.equal(result.two.name, 'live two');
    return Promise.resolve({ committed: true });
  } };
  await restoreMissing({ ref: () => ref }, 'custom_servers', { one: { name: 'recovered', order: 1 } });
  assert.equal(updates, 2, 'the transaction updater is reapplied to the latest value');
});
