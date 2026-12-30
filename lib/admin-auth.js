import { RTDB_BASE } from './domain.js';

/** Extract a Firebase ID token from an Authorization: Bearer header. */
export function getBearerToken(req) {
  const headers = req && req.headers ? req.headers : {};
  const raw = headers.authorization || headers.Authorization || '';
  const match = String(raw).match(/^Bearer\s+(.+)$/i);
  const token = match ? match[1].trim() : '';
  /* Firebase ID tokens are short-lived JWTs. The bound also prevents an
     accidental giant header from being forwarded to another service. */
  return token && token.length <= 8192 ? token : '';
}

/* The payload is used only to choose which admin record to ask RTDB about.
   It is NOT treated as proof of identity: Firebase verifies the token when
   it evaluates the request, and RTDB also enforces auth.uid === $uid. */
function tokenUid(token) {
  const parts = String(token).split('.');
  if (parts.length !== 3) return '';
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    const uid = payload && payload.user_id ? String(payload.user_id) : '';
    /* Firebase's generated UIDs are URL-safe. Reject path separators and
       malformed claims rather than constructing an unexpected RTDB path. */
    return uid && uid.length <= 128 && /^[A-Za-z0-9_-]+$/.test(uid) ? uid : '';
  } catch (_) {
    return '';
  }
}

/**
 * Verify an admin caller without trusting a browser-supplied UID or email.
 *
 * Firebase's Realtime Database REST API accepts a Firebase ID token as
 * `auth` and evaluates the existing `/admins` rules with it. We read only
 * `/admins/{callerUid}`: a provisioned admin receives true, while a signed-in
 * non-admin can read only their own non-true value (or null). No admin list,
 * token, or other private data is returned to the browser.
 */
export async function isAdminRequest(req) {
  const token = getBearerToken(req);
  const uid = token ? tokenUid(token) : '';
  if (!uid) return false;
  try {
    const url = `${RTDB_BASE}/admins/${encodeURIComponent(uid)}.json?auth=${encodeURIComponent(token)}`;
    const r = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(6000)
    });
    if (!r.ok) return false;
    const data = await r.json();
    return data === true;
  } catch (_) {
    return false;
  }
}
