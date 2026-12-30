import { getSeoRuntimeConfig, resolveSameHostSiteUrl, setCorsHeaders } from '../lib/domain.js';
import { checkRateLimit, getClientIp } from '../lib/security.js';
import { aiStatus, aiSearch, aiExplain, aiTest, diagnoseAi } from '../lib/ai.js';
import { isAdminRequest } from '../lib/admin-auth.js';

export default async function handler(req, res) {
  // Referral is deliberately folded into this existing function to stay within
  // Vercel's serverless-function limit. Dispatch before the public SEO CORS
  // helper so this authenticated endpoint can enforce its own origin policy.
  const initialQuery = req.query && typeof req.query === 'object' ? req.query : {};
  const initialMode = String(Array.isArray(initialQuery.mode) ? initialQuery.mode[0] : initialQuery.mode || '').toLowerCase();
  const requestPath = String(req.url || '').split('?')[0].replace(/\/+$/, '');
  if (initialMode === 'referral' || requestPath === '/api/referral') {
    const { referralHandler } = await import('../lib/referral-api.js');
    return referralHandler(req, res);
  }

  setCorsHeaders(res, 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const query = req.query && typeof req.query === 'object' ? req.query : {};
  const mode = String(Array.isArray(query.mode) ? query.mode[0] : query.mode || '').toLowerCase();

  // Dynamic robots.txt matching the serving host (prevents cross-domain GSC sitemap warnings)
  if (mode === 'robots') {
    const seo = await getSeoRuntimeConfig();
    const siteUrl = resolveSameHostSiteUrl(req, seo);
    const lines = [
      'User-agent: *',
      'Allow: /',
      'Disallow: /admin',
      'Disallow: /admin.html',
      'Disallow: /admin-recover',
      'Disallow: /admin-recover.html',
      'Disallow: /api/stream',
      '',
      `Sitemap: ${siteUrl}/sitemap.xml`,
      `Sitemap: ${siteUrl}/sitemap-index.xml`,
      `Sitemap: ${siteUrl}/sitemap-movies.xml`,
      `Sitemap: ${siteUrl}/sitemap-actors.xml`,
      `Sitemap: ${siteUrl}/sitemap-blog.xml`
    ];
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=3600');
    res.status(200).send(lines.join('\n') + '\n');
    return;
  }

  /* ---- AI Studio (Google Gemini) ------------------------------------
     ?mode=ai&action=status
     ?mode=ai&action=search&q=...&lang=...
     ?mode=ai&action=explain&title=...&year=...&type=movie|series
     ?mode=ai&action=test (admin only; POST { key?, model? })
     ?mode=ai&action=diagnose (admin only)
     POST accepts the same fields as a JSON body. The Gemini key is resolved
     server-side only (env var, else the admin-only RTDB private_config node)
     and is never returned to the client. Admin test/diagnose calls must carry
     a Firebase ID token in Authorization: Bearer <token>. */
  if (mode === 'ai') {
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST, OPTIONS');
      res.status(405).json({ ok: false, error: 'method_not_allowed' });
      return;
    }
    const retryAfter = (result) => Math.max(1, Math.ceil((result.resetAt - Date.now()) / 1000));
    const limit = checkRateLimit(getClientIp(req), 'ai', 20, 60_000);
    if (!limit.allowed) {
      res.status(429).json({ ok: false, error: 'rate_limited', retryAfter: retryAfter(limit) });
      return;
    }

    const action = String(
      Array.isArray(query.action) ? query.action[0] : query.action || ''
    ).toLowerCase();

    let body = req.body;
    if (typeof body === 'string') {
      try { body = JSON.parse(body); } catch (_) { body = {}; }
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) body = {};
    const scalar = (value) => (typeof value === 'string' || typeof value === 'number') ? String(value).trim() : '';
    const pick = (k) => {
      const fromBody = scalar(body[k]);
      if (fromBody) return fromBody;
      const q = Array.isArray(query[k]) ? query[k][0] : query[k];
      return scalar(q);
    };

    res.setHeader('Cache-Control', 'no-store');
    try {
      /* Diagnosis and connection tests can spend the owner's Gemini quota.
         Keep them private to a Firebase-provisioned admin; public search and
         explain remain available to visitors. */
      if (action === 'diagnose' || action === 'test') {
        const admin = await isAdminRequest(req);
        if (!admin) {
          res.status(401).json({ ok: false, error: 'admin_required', message: 'Admin sign-in required.' });
          return;
        }
      }
      if (action === 'status') {
        res.status(200).json(await aiStatus());
        return;
      }
      if (action === 'diagnose') {
        /* Stricter limit than search: each call spends a real request against
           the configured key, so keep it to a handful per IP. */
        const d = checkRateLimit(getClientIp(req), 'ai-diagnose', 5, 300000);
        if (!d.allowed) {
          res.status(429).json({ ok: false, error: 'rate_limited', retryAfter: retryAfter(d) });
          return;
        }
        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json(await diagnoseAi());
        return;
      }
      if (action === 'test') {
        const t = checkRateLimit(getClientIp(req), 'ai-test', 5, 300000);
        if (!t.allowed) {
          res.status(429).json({ ok: false, error: 'rate_limited', retryAfter: retryAfter(t) });
          return;
        }
        if ((body.key != null && typeof body.key !== 'string') || (body.model != null && typeof body.model !== 'string')) {
          res.status(400).json({ ok: false, error: 'invalid_test_input' });
          return;
        }
        const out = await aiTest({
          key: body.key,
          model: body.model,
          temperature: body.temperature,
          maxTokens: body.maxTokens,
          persona: body.persona
        });
        res.status(out.ok ? 200 : (out.error === 'no_key' ? 503 : 400)).json(out);
        return;
      }
      if (action === 'search') {
        const out = await aiSearch({ query: pick('q') || pick('query'), language: pick('lang') });
        res.status(out.ok ? 200 : (out.error === 'no_key' ? 503 : 400)).json(out);
        return;
      }
      if (action === 'explain') {
        const out = await aiExplain({
          title: pick('title'),
          year: pick('year'),
          type: pick('type'),
          language: pick('lang')
        });
        res.status(out.ok ? 200 : (out.error === 'no_key' ? 503 : 400)).json(out);
        return;
      }
      res.status(400).json({ ok: false, error: 'unknown_action' });
    } catch (e) {
      const code = (e && e.code) ? e.code : 'ai_error';
      const status = code === 'ai_auth' ? 401
        : code === 'ai_quota' ? 429
          : code === 'ai_model' || code === 'ai_config' ? 400
            : code === 'ai_blocked' ? 422
              : code === 'ai_timeout' ? 504
                : code === 'no_key' ? 503 : 502;
      const privileged = action === 'test' || action === 'diagnose';
      const fallbackMessage = code === 'ai_error' || code === 'ai_network'
        ? 'The AI service could not complete the request. Please try again.'
        : String((e && e.message) || e).slice(0, 240);
      res.status(status).json({
        ok: false,
        error: code,
        message: fallbackMessage,
        /* Raw upstream responses can contain request data or credentials.
           Only the signed-in admin diagnostics/test flow receives detail. */
        detail: privileged ? String((e && e.detail) || '').slice(0, 400) : ''
      });
    }
    return;
  }

  // Health & Runtime Domain Status JSON (?mode=health) for Admin Control Room
  if (mode === 'health') {
    const seo = await getSeoRuntimeConfig(true);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      ok: true,
      service: 'Mizanflix Cinema Edge Backend',
      primaryDomain: seo.primaryDomain,
      backendOrigin: seo.backendOrigin,
      redirectToPrimaryDomain: seo.redirectToPrimaryDomain,
      gscHtmlFileConfigured: Boolean(seo.gscHtmlFile),
      timestamp: new Date().toISOString()
    });
    return;
  }

  const rawFile = Array.isArray(query.file) ? query.file[0] : query.file;
  let requested = String(rawFile || '').trim().replace(/^\/+/, '');
  if (requested && !requested.endsWith('.html')) requested = `${requested}.html`;

  if (!/^google[a-zA-Z0-9_-]{8,64}\.html$/.test(requested)) {
    res.status(404).send('Not found');
    return;
  }

  const seo = await getSeoRuntimeConfig(true);
  let configured = String(seo.gscHtmlFile || '').trim().replace(/^\/+/, '');
  if (configured && !configured.endsWith('.html')) configured = `${configured}.html`;

  if (configured && configured === requested) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600');
    res.status(200).send(`google-site-verification: ${configured}`);
    return;
  }

  res.status(404).send('Verification file not configured in Admin Panel');
}
