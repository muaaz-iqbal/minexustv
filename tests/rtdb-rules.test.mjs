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
  assert.ok(userNode.stats.referralCount['.write'].includes("root.child('admins')"));
  assert.equal(userNode.stats.referralCount['.write'].includes('auth.uid === $uid'), false);
});

test('anonymous analytics identities cannot read or write account activity or invite codes', () => {
  const anonymousGuard = "auth.token.firebase.sign_in_provider != 'anonymous'";
  const user = R.users.$uid;
  assert.ok(user['.read'].includes(anonymousGuard));
  for (const name of ['name', 'email', 'watchlist', 'likes', 'history', 'liveHistory', 'searches', 'music', 'lastSeen', 'reminders', 'preferences', 'referredBy']) {
    assert.ok(user[name]['.write'].includes(anonymousGuard), `${name} must reject anonymous Auth`);
  }
  assert.ok(user.stats.watchCount['.write'].includes(anonymousGuard));
  assert.ok(user.stats.points['.write'].includes(anonymousGuard));
  assert.ok(R.leaderboard.$uid['.write'].includes(anonymousGuard));
  assert.ok(R.inviteCodes['.read'].includes(anonymousGuard));
  assert.ok(R.inviteCodes.$code['.write'].includes(anonymousGuard));
  // Analytics is deliberately separate: it may use an authenticated
  // anonymous identity only when the client has granted consent.
  assert.ok(!R.analytics.daily.$day.events.$eventId['.write'].includes(anonymousGuard));
});

test('signed-in history validates activity counts, timestamps, and excludes location tracking fields', () => {
  const history = R.users.$uid.history;
  const validation = history.$entryKey['.validate'];
  assert.ok(validation.includes("hasChild('ip')"));
  assert.ok(validation.includes("hasChild('preciseLocation')"));
  assert.ok(validation.includes("child('watchCount').isNumber()"));
  assert.ok(validation.includes('1000000'));
  assert.ok(validation.includes("child('lastWatchedAt').isNumber()"));
  assert.ok(validation.includes("child('firstWatchedAt').isNumber()"));
});

test('existing user-owned activity nodes use owner/admin writes without a root user grant', () => {
  const user = R.users.$uid;
  assert.equal(user['.write'], undefined);
  for (const name of ['likes', 'liveHistory', 'searches', 'music', 'lastSeen']) {
    const rule = user[name]['.write'];
    assert.ok(rule.includes('auth.uid === $uid'), `${name} must be writable by its owner`);
    assert.ok(rule.includes("root.child('admins')"), `${name} must remain admin manageable`);
  }
  assert.ok(user.liveHistory.$channelKey['.validate'].includes("hasChild('preciseLocation')"));
  assert.ok(user.searches.$searchId['.validate'].includes("hasChildren(['query', 'time'])"));
  assert.ok(user.lastSeen['.validate'].includes('newData.isNumber()'));
  assert.ok(user.stats.points['.write'].includes("root.child('admins')"), 'admin bonus-point writes must remain authorized');
});

test('leaderboard/$uid forbids PII and requires authoritative, monotonic stats', () => {
  const lb = R.leaderboard.$uid;
  assert.ok(lb['.validate'].includes("!newData.hasChild('email')"));
  assert.ok(lb['.validate'].includes("!newData.hasChild('phone')"));
  assert.ok(lb['.write'].includes("root.child('users').child($uid).child('stats').child('points')"));
  for (const field of ['points', 'watchCount']) {
    assert.ok(
      lb['.write'].includes(`root.child('users').child($uid).child('stats').child('${field}').isNumber() ? root.child('users').child($uid).child('stats').child('${field}').val() : 0`),
      `${field} must fall back to zero only when the authoritative stats value is not numeric`,
    );
    assert.ok(
      lb['.write'].includes(`newData.child('${field}').val() >= (data.child('${field}').isNumber() ? data.child('${field}').val() : 0)`),
      `${field} must remain monotonic with a type-safe existing-value fallback`,
    );
  }
  assert.ok(!lb['.write'].includes('|| 0'), 'numeric values must not be operands of a boolean || expression');
  assert.equal(lb.$other['.validate'], false, 'unknown public fields cannot bypass the schema');
  assert.ok(lb.daily.$day['.validate'].includes('$day.matches'), 'daily keys are bounded date buckets');
  assert.ok(lb.daily.$day['.validate'].includes('newData.val() <= 10000000'));
  assert.ok(lb.avatar['.validate'].includes('length <= 500'));
  assert.ok(lb['.validate'].includes("!newData.hasChild('preciseLocation')"));
  assert.ok(R.users.$uid.stats.points['.write'].includes('newData.val() === data.val() + 15'));
  assert.ok(R.users.$uid.stats.points['.write'].includes('newData.val() === 15'));
});

test('analytics keeps admin reads/maintenance while allowing bounded visitor counters', () => {
  assert.ok(R.analytics['.write'].includes('admins'));
  assert.ok(R.analytics['.read'].includes('admins'));
  const event = R.analytics.daily.$day.events.$eventId;
  assert.ok(event['.write'].includes('!data.exists()'));
  assert.ok(event['.validate'].includes("hasChild('preciseLocation')"));
  const summary = R.analytics.daily.$day.summary;
  for (const counter of [summary.visits, summary.bySource.$source, summary.byDevice.$device, summary.topWatched.$titleId.count, R.analytics.totals.visits]) {
    assert.ok(counter['.write'].includes('auth !== null'));
    assert.ok(counter['.write'].includes('newData.val() === data.val() + 1'), 'visitor counters may only increment once');
    assert.ok(counter['.write'].includes("root.child('admins')"), 'admins retain aggregate maintenance access');
  }
  assert.equal(summary['.write'], undefined, 'no broad summary write may bypass leaf validation');
  assert.equal(R.analytics.totals['.write'], undefined, 'no broad totals write may bypass leaf validation');
  assert.ok(R.private_config['.read'].includes('admins'));
  assert.ok(R.private_config['.write'].includes('admins'));
});

test('serverHealth permits public reads and bounded visitor counter writes', () => {
  assert.equal(R.serverHealth['.read'], true);
  const global = R.serverHealth._globalStats.$serverKey;
  for (const name of ['successCount', 'failCount', 'ttffFast', 'ttffMid', 'ttffSlow']) {
    assert.ok(global[name]['.write'].includes('auth !== null'), `${name} must be writable by consented sessions`);
    assert.ok(global[name]['.write'].includes('newData.val() === data.val() + 1'), `${name} must only increment`);
  }
  for (const name of ['lastGood', 'lastGoodAt', 'successCount', 'failCount']) {
    assert.ok(R.serverHealth.$titleId[name]['.write'].includes('auth !== null'));
  }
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
