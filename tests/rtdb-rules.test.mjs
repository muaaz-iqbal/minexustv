import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const rulesDoc = JSON.parse(fs.readFileSync('database.rules.json', 'utf8'));
const R = rulesDoc.rules;

function assertNoNonObjectComments(obj, path = 'rules') {
  for (const [k, v] of Object.entries(obj)) {
    if (k.startsWith('.')) continue;
    assert.equal(typeof v, 'object', `Firebase RTDB rule key ${path}/${k} must be an object, not ${typeof v}`);
    assert.notEqual(v, null);
    assertNoNonObjectComments(v, `${path}/${k}`);
  }
}

test('database.rules.json is valid RTDB schema with no invalid string comment nodes', () => {
  assert.ok(R && typeof R === 'object');
  assertNoNonObjectComments(R);
});

test('users/$uid does NOT have cascading root .write (blocks self-forgery of stats/points/referralCount)', () => {
  const userNode = R.users.$uid;
  assert.equal(userNode['.write'], undefined, 'users/$uid must not have root .write');
  assert.ok(userNode.name['.write'].includes('auth.uid === $uid'));
  assert.ok(userNode.watchlist['.write'].includes('auth.uid === $uid'));
  assert.ok(userNode.history['.write'].includes('auth.uid === $uid'));
  assert.ok(userNode.reminders['.write'].includes('auth.uid === $uid'));
  assert.ok(userNode.stats.referralCount['.write'].includes('admins'));
  assert.equal(userNode.stats.referralCount['.write'].includes('auth !== null && root.child') && !userNode.stats.referralCount['.write'].includes('auth.uid === $uid'), true);
});

test('leaderboard/$uid forbids email/phone PII and enforces bounded incremental points', () => {
  const lb = R.leaderboard.$uid;
  assert.ok(lb['.validate'].includes("!newData.hasChild('email')"));
  assert.ok(lb['.validate'].includes("!newData.hasChild('phone')"));
  assert.ok(lb['.write'].includes('<= 25'), 'leaderboard write must bound point increments');
});

test('analytics aggregates and private_config are strictly admin-only', () => {
  assert.ok(R.analytics['.write'].includes('admins'));
  assert.ok(R.analytics['.read'].includes('admins'));
  assert.ok(R.analytics.daily.$day.events.$eventId['.write'].includes('!data.exists()'));
  assert.ok(R.private_config['.read'].includes('admins'));
  assert.ok(R.private_config['.write'].includes('admins'));
});

test('adAnalytics allows authenticated append-only entries and admin-only reads/deletes', () => {
  // A parent .write rule would override these child grants in RTDB. Keep the
  // parent read-only for visitors and authorize each append/delete at its entry.
  assert.equal(R.adAnalytics['.write'], undefined);
  for (const name of ['loads', 'errors']) {
    const write = R.adAnalytics[name].$entryId['.write'];
    assert.ok(write.includes('auth !== null'));
    assert.ok(write.includes('!data.exists() && newData.exists()'), 'users may only create new entries');
    assert.ok(write.includes("root.child('admins')"), 'admins may prune entries');
    assert.ok(R.adAnalytics[name].$entryId['.validate'].startsWith('!newData.exists() ||'), 'admin deletes remain valid');
  }
  assert.ok(R.adAnalytics.loads.$entryId['.validate'].includes("hasChildren(['slot', 'ts'])"));
  const errorValidation = R.adAnalytics.errors.$entryId['.validate'];
  assert.ok(errorValidation.includes("newData.hasChild('context')"));
  assert.ok(errorValidation.includes("newData.hasChild('message')"));
  assert.ok(errorValidation.includes("newData.hasChild('slot')"), 'old backup events remain valid');
});

test('admin_audit_logs is strictly append-only and non-deletable for admins', () => {
  assert.ok(R.admin_audit_logs['.read'].includes('admins'));
  assert.ok(R.admin_audit_logs.$logId['.write'].includes('admins'));
  assert.ok(R.admin_audit_logs.$logId['.write'].includes('!data.exists()'));
  assert.ok(R.admin_audit_logs.$logId['.write'].includes('newData.exists()'));
});

test('stream_reports lets signed-in users file open reports; only admins resolve/delete', () => {
  const sr = R.stream_reports;
  assert.ok(sr['.read'].includes('admins'), 'report queue is admin-only readable');
  const node = sr.$reportId;
  assert.ok(node['.write'].includes('auth !== null'), 'requires sign-in');
  assert.ok(node['.write'].includes('!data.exists()'), 'regular users may only CREATE reports');
  assert.ok(node['.write'].includes('admins'), 'admins may update (resolve) or delete');
  assert.ok(node['.validate'].includes("'status'"), 'status is validated');
  assert.ok(node['.validate'].includes("'open'") && node['.validate'].includes("'resolved'"), 'only open/resolved statuses allowed');
  assert.ok(node['.validate'].includes('length <= 160'), 'title length bounded (flood guard)');
});

test('release_overrides, seasonal_events, and custom_channels validate schemas and restrict writes to admins', () => {
  assert.equal(R.release_overrides['.read'], true);
  assert.ok(R.release_overrides['.write'].includes('admins'));
  assert.equal(R.seasonal_events['.read'], true);
  assert.ok(R.seasonal_events['.write'].includes('admins'));
  assert.ok(R.custom_channels.$channelId['.validate'].includes('https?'));
});

test('studio configuration keeps bounded nested validation', () => {
  const config = R.app_config;
  const studio = config.studios_custom.$studioSlug['.validate'];
  for (const required of ['name', 'tmdbId', 'kind', 'companyId', 'minVotes', 'includeAdult']) {
    assert.ok(studio.includes(required), `custom studio validates ${required}`);
  }
  assert.ok(studio.includes("child('name').val().length <= 60"));
  assert.ok(studio.includes("child('tmdbId').val() > 0"));
  const revision = config.catalog_revision['.validate'];
  assert.ok(revision.includes("hasChildren(['revision', 'updatedAt'])"));
  assert.ok(revision.includes("child('revision').isNumber()") && revision.includes("child('updatedAt').isNumber()"));
});

test('retired custom-HTML advertising schema is removed without deleting saved config', () => {
  assert.equal(R.app_config.ad_slots, undefined, 'legacy custom-slot validation must not remain');
  const admin = fs.readFileSync('admin.html', 'utf8');
  assert.ok(!admin.includes("db.ref('app_config/ad_slots').set"), 'no legacy custom-slot writer');
  assert.ok(admin.includes('backup only'), 'saved values remain available as backup data');
});
