import { getSeoRuntimeConfig, resolveSameHostSiteUrl, setCorsHeaders } from '../lib/domain.js';
import { checkRateLimit, getClientIp } from '../lib/security.js';
import { aiStatus, aiSearch, aiExplain, diagnoseAi } from '../lib/ai.js';

export default async function handler(req, res) {
  setCorsHeaders(res, 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const mode = String(Array.isArray(req.query.mode) ? req.query.mode[0] : req.query.mode || '').toLowerCase();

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
     POST accepts the same fields as a JSON body. The Gemini key is resolved
     server-side only (env var, else the admin-only RTDB private_config node)
     and is never returned to the client. */
  if (mode === 'ai') {
    const limit = checkRateLimit(getClientIp(req), 'ai', 20, 60_000);
    if (!limit.allowed) {
      res.status(429).json({ ok: false, error: 'rate_limited' });
      return;
    }

    const action = String(
      Array.isArray(req.query.action) ? req.query.action[0] : req.query.action || ''
    ).toLowerCase();

    let body = req.body;
    if (typeof body === 'string') {
      try { body = JSON.parse(body); } catch (_) { body = {}; }
    }
    if (!body || typeof body !== 'object') body = {};
    const pick = (k) => {
      const fromBody = body[k];
      if (fromBody != null && String(fromBody).trim()) return String(fromBody).trim();
      const q = Array.isArray(req.query[k]) ? req.query[k][0] : req.query[k];
      return String(q == null ? '' : q).trim();
    };

    res.setHeader('Cache-Control', 'no-store');
    try {
      if (action === 'status') {
        res.status(200).json(await aiStatus());
        return;
      }
      if (action === 'diagnose') {
        /* Stricter limit than search: each call spends a real request against
           the configured key, so keep it to a handful per IP. */
        const d = checkRateLimit(getClientIp(req), 'ai-diagnose', 5, 300000);
        if (!d.allowed) {
          res.status(429).json({ ok: false, error: 'rate_limited', retryAfter: d.retryAfter });
          return;
        }
        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json(await diagnoseAi());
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
      const status = code === 'ai_auth' ? 401 : code === 'ai_quota' ? 429 : code === 'ai_model' ? 400 : 502;
      res.status(status).json({
        ok: false,
        error: code,
        message: String((e && e.message) || e).slice(0, 200),
        detail: String((e && e.detail) || '').slice(0, 300)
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

  const rawFile = Array.isArray(req.query.file) ? req.query.file[0] : req.query.file;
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
