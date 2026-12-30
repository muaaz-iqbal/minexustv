import { test } from 'node:test';
import assert from 'node:assert/strict';
import { processReferral, ReferralError, validReferralCode, validReferralUid } from '../lib/referral.js';

const clone = (value) => value == null ? value : structuredClone(value);
function atPath(root, path) {
  return path.split('/').reduce((value, key) => value == null ? undefined : value[key], root);
}
function setPath(root, path, value) {
  const keys = path.split('/');
  const last = keys.pop();
  let target = root;
  for (const key of keys) target = target[key] || (target[key] = {});
  if (value == null) delete target[last];
  else target[last] = clone(value);
}
function snapshot(value) {
  return { val: () => clone(value), exists: () => value != null };
}
function mockDb(initial) {
  const data = clone(initial);
  return {
    data,
    ref(path) {
      return {
        get: async () => snapshot(atPath(data, path)),
        transaction: async (callback) => {
          const current = clone(atPath(data, path));
          const next = callback(current);
          if (next === undefined) return { committed: false, snapshot: snapshot(current) };
          setPath(data, path, next);
          return { committed: true, snapshot: snapshot(next) };
        }
      };
    }
  };
}
function authFor(uid, provider = 'password') {
  return { verifyIdToken: async () => ({ user_id: uid, firebase: { sign_in_provider: provider } }) };
}
function fixture() {
  const caller = 'ijklmnop-caller';
  const referrer = 'abcdefgh-referrer';
  const db = mockDb({
    inviteCodes: { abcdefgh: referrer },
    users: {
      [caller]: { name: 'Caller', email: 'caller@example.test', stats: { points: 15, watchCount: 1 } },
      [referrer]: { name: 'Referrer', email: 'referrer@example.test', stats: { points: 100, watchCount: 4, referralCount: 2 } }
    }
  });
  return { db, caller, referrer, auth: authFor(caller) };
}

test('referral rewards are atomic, idempotent, and repair public leaderboard values', async () => {
  const { db, caller, referrer, auth } = fixture();
  const args = { db, auth, token: 'id-token', refCode: 'abcdefgh', now: 1234 };
  const first = await processReferral(args);
  assert.equal(first.ok, true);
  assert.equal(first.credited, true);
  assert.equal(first.referrerCredited, true);
  assert.equal(db.data.users[caller].referredBy, referrer);
  assert.equal(db.data.users[caller].referralBonusClaimed, true);
  assert.equal(db.data.users[caller].stats.points, 65);
  assert.equal(db.data.users[referrer].stats.points, 150);
  assert.equal(db.data.users[referrer].stats.referralCount, 3);
  assert.equal(db.data.users[referrer].referralAwards[caller], true);
  assert.equal(db.data.leaderboard[caller].points, 65);
  assert.equal(db.data.leaderboard[referrer].points, 150);
  assert.equal(db.data.leaderboard[caller].email, undefined);

  const second = await processReferral(args);
  assert.equal(second.credited, false);
  assert.equal(second.already, true);
  assert.equal(db.data.users[caller].stats.points, 65);
  assert.equal(db.data.users[referrer].stats.points, 150);
  assert.equal(db.data.users[referrer].stats.referralCount, 3);
});

test('anonymous Auth and malformed referral identities are rejected before writes', async () => {
  const { db, caller, auth } = fixture();
  await assert.rejects(
    processReferral({ db, auth: authFor(caller, 'anonymous'), token: 'id-token', refCode: 'abcdefgh' }),
    (error) => error instanceof ReferralError && error.status === 401
  );
  assert.equal(db.data.users[caller].referredBy, undefined);
  assert.equal(validReferralUid('bad/uid'), false);
  assert.equal(validReferralCode('bad/code'), false);
});

test('an authoritative custom invite code does not need to be a UID prefix', async () => {
  const { db, caller, referrer, auth } = fixture();
  db.data.inviteCodes['friend-invite'] = referrer;
  const result = await processReferral({ db, auth, token: 'id-token', refCode: 'friend-invite' });
  assert.equal(result.ok, true);
  assert.equal(result.credited, true);
  assert.equal(db.data.users[caller].referredBy, referrer);
  assert.equal(db.data.users[referrer].stats.points, 150);
});

test('legacy referredBy claims are not paid twice during server migration', async () => {
  const { db, caller, referrer, auth } = fixture();
  db.data.users[caller].referredBy = referrer;
  db.data.users[caller].stats.points = 65;
  const result = await processReferral({ db, auth, token: 'id-token', refCode: 'abcdefgh' });
  assert.equal(result.already, true);
  assert.equal(result.legacy, true);
  assert.equal(db.data.users[caller].stats.points, 65);
  assert.equal(db.data.users[referrer].stats.points, 100);
  assert.equal(db.data.users[referrer].stats.referralCount, 2);
  assert.equal(db.data.users[referrer].referralAwards, undefined);
});

test('a server-claimed caller retry completes only the missing referrer award', async () => {
  const { db, caller, referrer, auth } = fixture();
  db.data.users[caller].referredBy = referrer;
  db.data.users[caller].referralBonusClaimed = true;
  db.data.users[caller].stats.points = 65;
  const result = await processReferral({ db, auth, token: 'id-token', refCode: 'abcdefgh' });
  assert.equal(result.credited, false);
  assert.equal(result.referrerCredited, true);
  assert.equal(db.data.users[caller].stats.points, 65);
  assert.equal(db.data.users[referrer].stats.points, 150);
  assert.equal(db.data.users[referrer].stats.referralCount, 3);
});

test('a different existing referral cannot be overwritten', async () => {
  const { db, caller, referrer, auth } = fixture();
  db.data.users[caller].referredBy = 'someone-else';
  const result = await processReferral({ db, auth, token: 'id-token', refCode: 'abcdefgh' });
  assert.equal(result.already, true);
  assert.equal(db.data.users[caller].referredBy, 'someone-else');
  assert.equal(db.data.users[caller].stats.points, 15);
  assert.equal(db.data.users[referrer].stats.points, 100);
});

test('leaderboard repair strips legacy PII and invalid daily fields', async () => {
  const { db, caller, auth } = fixture();
  db.data.leaderboard = {
    [caller]: {
      name: 'Old public name', points: 20, watchCount: 9,
      email: 'old@example.test', phone: '123', ip: '192.0.2.1',
      location: 'private', custom: true,
      daily: { '2026-12-30': 20, 'not-a-date': 50 }
    }
  };
  await processReferral({ db, auth, token: 'id-token', refCode: 'abcdefgh' });
  const entry = db.data.leaderboard[caller];
  assert.equal(entry.points, 65);
  assert.equal(entry.watchCount, 9);
  assert.equal(entry.email, undefined);
  assert.equal(entry.phone, undefined);
  assert.equal(entry.ip, undefined);
  assert.equal(entry.location, undefined);
  assert.equal(entry.custom, undefined);
  assert.equal(entry.daily['2026-12-30'], 20);
  assert.equal(entry.daily['not-a-date'], undefined);
});
