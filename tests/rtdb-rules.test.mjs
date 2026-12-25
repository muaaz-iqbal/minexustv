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

test('adAnalytics requires authentication and is write-once (prevents unauthenticated flood)', () => {
  assert.ok(R.adAnalytics.loads.$entryId['.write'].includes('auth !== null && !data.exists()'));
  assert.ok(R.adAnalytics.errors.$entryId['.write'].includes('auth !== null && !data.exists()'));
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

test('studio and ad configuration nodes have bounded nested validation', () => {
  const config = R.app_config;
  const fixedIds = ['adSlotHomeTop', 'adSlotHomeMid', 'adSlotPlayer', 'adSlotStudioHeader',
    'adSlotHomeFeedInline', 'adSlotPlayerModal', 'adSlotPolicyPage'];
  for (const id of fixedIds) {
    const validate = config.ad_slots[id]['.validate'];
    assert.ok(validate.includes('newData.isString()'), `${id} remains backward-compatible string HTML`);
    assert.ok(validate.includes('length <= 100000'), `${id} has a payload bound`);
  }
  const custom = config.ad_slots.custom.$slotKey['.validate'];
  for (const required of ['html', 'target', 'newData.isString()', 'length <= 100000']) {
    assert.ok(custom.includes(required), `custom slot validates ${required}`);
  }
  assert.ok(custom.includes("'home'") && custom.includes("'studios'") && custom.includes("'player'") && custom.includes("'body'"));
  assert.ok(custom.includes("child('width').val() >= 0") && custom.includes("child('width').val() <= 1200"));
  assert.ok(custom.includes("child('height').val() >= 0") && custom.includes("child('height').val() <= 1200"));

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
