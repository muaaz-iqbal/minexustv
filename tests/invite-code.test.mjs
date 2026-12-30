import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const index = fs.readFileSync('index.html', 'utf8');
const guardStart = index.indexOf('function mxLiveAccountUser()');
const liveAccountGuard = index.slice(guardStart, index.indexOf('\nfunction logAnalyticsEvent', guardStart));
assert.ok(guardStart >= 0 && liveAccountGuard.includes('auth.currentUser.isAnonymous'));
const start = index.indexOf('async function ensureInviteCodeRegistered(user)');
const end = index.indexOf('async function renderInviteTab', start);
assert.ok(start >= 0 && end > start);

function harness(initialCodes = {}) {
  const data = { inviteCodes: structuredClone(initialCodes) };
  const writes = [];
  const context = vm.createContext({
    S: { user: { uid: 'abcdefgh-real-user' } },
    auth: { currentUser: { uid: 'abcdefgh-real-user', isAnonymous: false } },
    db: {
      ref(path) {
        const key = path.split('/').pop();
        return {
          async transaction(callback) {
            const current = data.inviteCodes[key] || null;
            const next = callback(current);
            if (next === undefined) return { committed: false, snapshot: { val: () => current } };
            data.inviteCodes[key] = next;
            writes.push({ key, value: next });
            return { committed: true, snapshot: { val: () => next } };
          }
        };
      }
    }
  });
  vm.runInContext(liveAccountGuard + '\n' + index.slice(start, end), context);
  return { context, data, writes };
}

test('invite registration keeps an existing short code and is idempotent', async () => {
  const h = harness();
  const code = await h.context.ensureInviteCodeRegistered(h.context.S.user);
  assert.equal(code, 'abcdefgh');
  assert.equal(h.data.inviteCodes.abcdefgh, 'abcdefgh-real-user');
  assert.equal(await h.context.ensureInviteCodeRegistered(h.context.S.user), code);
  assert.equal(h.writes.length, 1);
});

test('an eight-character collision gets a longer code without overwriting the owner', async () => {
  const h = harness({ abcdefgh: 'someone-else' });
  const code = await h.context.ensureInviteCodeRegistered(h.context.S.user);
  assert.ok(code && code.length > 8);
  assert.equal(h.data.inviteCodes.abcdefgh, 'someone-else');
  assert.equal(h.data.inviteCodes[code], 'abcdefgh-real-user');
  assert.equal(await h.context.ensureInviteCodeRegistered(h.context.S.user), code);
  assert.equal(h.writes.length, 1, 'the retry reuses the longer code without another write');
});

test('invite registration fails closed for anonymous or missing Auth', async () => {
  const h = harness();
  h.context.auth.currentUser = { uid: 'abcdefgh-real-user', isAnonymous: true };
  assert.equal(await h.context.ensureInviteCodeRegistered(h.context.S.user), null);
  h.context.auth.currentUser = null;
  assert.equal(await h.context.ensureInviteCodeRegistered(h.context.S.user), null);
  delete h.context.auth;
  assert.equal(await h.context.ensureInviteCodeRegistered(h.context.S.user), null);
  assert.equal(h.writes.length, 0);
});
