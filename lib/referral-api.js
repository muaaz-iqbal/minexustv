/* Server-only HTTP adapter for POST /api/referral. Kept outside api/ so the
   project stays within its Vercel serverless-function limit. */
import { getBearerToken } from './admin-auth.js';
import { isAllowedCorsOrigin } from './domain.js';
import { getReferralServices, processReferral, ReferralError } from './referral.js';

function setHeaders(req, res) {
  const origin = String((req.headers && (req.headers.origin || req.headers.Origin)) || '').trim();
  // This is an authenticated endpoint: do not use a wildcard ACAO for an
  // unknown browser origin. Non-browser clients without Origin are unaffected.
  if (origin && isAllowedCorsOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
}

function send(res, status, payload) {
  res.status(status).json(payload);
}

function requestCode(req) {
  let body = req.body;
  if (typeof body === 'string') {
    if (body.length > 4096) return '';
    try { body = JSON.parse(body); } catch { return ''; }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) body = {};
  const query = req.query && typeof req.query === 'object' ? req.query : {};
  const value = body.refCode || body.ref || query.refCode || query.ref;
  return String(Array.isArray(value) ? value[0] || '' : value || '').trim();
}

export async function referralHandler(req, res) {
  setHeaders(req, res);
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    send(res, 405, { ok: false, error: 'method_not_allowed' });
    return;
  }
  const token = getBearerToken(req);
  if (!token) {
    send(res, 401, { ok: false, error: 'unauthorized' });
    return;
  }
  const refCode = requestCode(req);
  if (!refCode) {
    send(res, 400, { ok: false, error: 'invalid_referral_code' });
    return;
  }
  try {
    const { db, auth } = getReferralServices();
    const result = await processReferral({ db, auth, token, refCode });
    send(res, 200, result);
  } catch (error) {
    if (error instanceof ReferralError) {
      send(res, error.status, { ok: false, error: error.code });
      return;
    }
    // Do not expose database/token internals to the browser.
    send(res, 502, { ok: false, error: 'referral_unavailable' });
  }
}
