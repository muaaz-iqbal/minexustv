/* Server-only referral rewards. The browser supplies a Firebase ID token and
   an invite code; it never supplies a UID or a points value. Firebase Admin
   transactions make the caller and referrer awards safe to retry. */
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getDatabase } from 'firebase-admin/database';
import { RTDB_BASE } from './domain.js';

const APP_NAME = 'mizanflix-referral';
const MAX_POINTS = 10000000;
const MAX_WATCHES = 1000000;
let cachedServices = null;

export class ReferralError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export function validReferralUid(value) {
  const uid = String(value || '');
  return uid.length > 0 && uid.length <= 128 && /^[A-Za-z0-9_-]+$/.test(uid);
}

export function validReferralCode(value) {
  const code = String(value || '').trim();
  return code.length >= 6 && code.length <= 128 && /^[A-Za-z0-9_-]+$/.test(code);
}

function object(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function number(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function points(value) {
  return Math.min(MAX_POINTS, Math.floor(number(value)));
}

function watches(value) {
  return Math.min(MAX_WATCHES, Math.floor(number(value)));
}

export function parseReferralServiceAccount(raw) {
  if (!raw) return null;
  let value = raw;
  if (typeof raw === 'string') {
    try { value = JSON.parse(raw); }
    catch {
      try { value = JSON.parse(Buffer.from(raw, 'base64').toString('utf8')); }
      catch { return null; }
    }
  }
  if (!value || typeof value !== 'object' || !value.client_email || !value.private_key) return null;
  return value;
}

/** Lazily initialize only the serverless function's named Admin app. */
export function getReferralServices() {
  if (cachedServices) return cachedServices;
  const raw = process.env.FCM_SERVICE_ACCOUNT_JSON ||
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON ||
    process.env.FIREBASE_SERVICE_ACCOUNT_MINEXUSTVS;
  const serviceAccount = parseReferralServiceAccount(raw);
  if (!serviceAccount) throw new ReferralError(503, 'referral_not_configured');
  try {
    const app = getApps().find((candidate) => candidate.name === APP_NAME) ||
      initializeApp({ credential: cert(serviceAccount), databaseURL: RTDB_BASE }, APP_NAME);
    cachedServices = { db: getDatabase(app), auth: getAuth(app) };
    return cachedServices;
  } catch (_) {
    throw new ReferralError(503, 'referral_not_configured');
  }
}

export async function verifyReferralCaller(auth, token) {
  if (!auth || typeof auth.verifyIdToken !== 'function' || !token) {
    throw new ReferralError(401, 'unauthorized');
  }
  try {
    const decoded = await auth.verifyIdToken(token);
    const provider = decoded && decoded.firebase && decoded.firebase.sign_in_provider;
    const uid = decoded && (decoded.user_id || decoded.sub);
    // Anonymous Auth is reserved for consented analytics, not account rewards.
    if (!provider || provider === 'anonymous' || !validReferralUid(uid)) {
      throw new ReferralError(401, 'unauthorized');
    }
    return { uid: String(uid), provider };
  } catch (error) {
    if (error instanceof ReferralError) throw error;
    throw new ReferralError(401, 'unauthorized');
  }
}

function publicDaily(value) {
  const daily = {};
  for (const [day, rawPoints] of Object.entries(object(value)).slice(0, 400)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    const parsed = Number(rawPoints);
    if (Number.isFinite(parsed) && parsed >= 0) daily[day] = Math.min(MAX_POINTS, Math.floor(parsed));
  }
  return daily;
}

async function syncLeaderboard(db, uid, now) {
  const snap = await db.ref(`users/${uid}`).get();
  if (!snap.exists()) return;
  const user = object(snap.val());
  const stats = object(user.stats);
  const name = String(user.name || (user.email ? String(user.email).split('@')[0] : 'Member'))
    .trim().slice(0, 60) || 'Member';
  await db.ref(`leaderboard/${uid}`).transaction((current) => {
    const old = object(current);
    // Rebuild rather than spreading legacy data: public leaderboard entries
    // must not retain email, phone, IP/location, or arbitrary private fields.
    const next = {
      name,
      points: Math.min(MAX_POINTS, Math.max(points(old.points), points(stats.points))),
      watchCount: Math.min(MAX_WATCHES, Math.max(watches(old.watchCount), watches(stats.watchCount))),
      updatedAt: now
    };
    if (typeof old.avatar === 'string' && old.avatar.length <= 500) next.avatar = old.avatar;
    const daily = publicDaily(old.daily);
    if (Object.keys(daily).length) next.daily = daily;
    return next;
  });
}

/**
 * Process one referral with verified services. The two transactions are
 * independently idempotent, so a retry after a lost response cannot pay twice.
 */
export async function processReferral({ db, auth, token, refCode, now = Date.now() }) {
  const caller = await verifyReferralCaller(auth, token);
  const code = String(refCode || '').trim();
  if (!validReferralCode(code)) throw new ReferralError(400, 'invalid_referral_code');

  const codeSnap = await db.ref(`inviteCodes/${code}`).get();
  const referrerUid = codeSnap.val();
  // inviteCodes is the authoritative lookup index. Do not require a code to
  // be a UID prefix: existing short links and admin-created custom codes are
  // both valid as long as the mapping points to a real, different account.
  if (!validReferralUid(referrerUid) || referrerUid === caller.uid) {
    throw new ReferralError(400, 'invalid_referral_code');
  }
  const referrerSnap = await db.ref(`users/${referrerUid}`).get();
  if (!referrerSnap.exists()) throw new ReferralError(400, 'invalid_referral_code');

  // Claim and pay the invitee atomically. Unknown fields remain admin-only in
  // RTDB; this transaction runs with the server's Admin credentials.
  const callerResult = await db.ref(`users/${caller.uid}`).transaction((current) => {
    const user = object(current);
    // referralBonusClaimed is written by this server flow. A legacy referredBy
    // value alone is not proof that this flow paid the referrer; it is handled
    // below as an already-completed legacy claim to avoid double payment.
    if (user.referredBy || user.referralBonusClaimed) return; // abort: already handled
    const stats = object(user.stats);
    return {
      ...user,
      referredBy: referrerUid,
      referralBonusClaimed: true,
      stats: { ...stats, points: points(number(stats.points) + 50) }
    };
  });
  const callerData = object(callerResult.snapshot && callerResult.snapshot.val());
  if (callerData.referredBy !== referrerUid) {
    return { ok: true, credited: !!callerResult.committed, already: true };
  }
  if (!callerData.referralBonusClaimed) {
    // The old browser flow wrote referredBy before its two reward writes and
    // had no completion marker. Treat that existing claim as already handled;
    // paying the referrer now could double-credit a successful legacy claim.
    return { ok: true, credited: false, referrerCredited: false, already: true, legacy: true };
  }

  // Pay the referrer once per invitee. The marker and both counters commit in
  // one transaction, which also makes a retry after a network failure safe.
  const referrerResult = await db.ref(`users/${referrerUid}`).transaction((current) => {
    if (current == null) return;
    const user = object(current);
    const awards = object(user.referralAwards);
    if (Object.prototype.hasOwnProperty.call(awards, caller.uid)) return;
    const stats = object(user.stats);
    return {
      ...user,
      referralAwards: { ...awards, [caller.uid]: true },
      stats: {
        ...stats,
        referralCount: Math.min(MAX_WATCHES, watches(number(stats.referralCount) + 1)),
        points: points(number(stats.points) + 50)
      }
    };
  });
  const referrerData = object(referrerResult.snapshot && referrerResult.snapshot.val());
  if (!Object.prototype.hasOwnProperty.call(object(referrerData.referralAwards), caller.uid)) {
    // The caller award may already be durable after a network failure. Return
    // a retryable error rather than claiming both sides succeeded; the next
    // request can complete the missing referrer transaction idempotently.
    throw new ReferralError(502, 'referral_incomplete');
  }

  // Leaderboard repair is best-effort; the rewards above are already durable.
  await Promise.all([caller.uid, referrerUid].map((uid) =>
    syncLeaderboard(db, uid, now).catch(() => {})
  ));
  return {
    ok: true,
    credited: !!callerResult.committed,
    referrerCredited: !!referrerResult.committed,
    already: !callerResult.committed
  };
}
