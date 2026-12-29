import { getSeoRuntimeConfig, resolveSameHostSiteUrl, setCorsHeaders } from '../lib/domain.js';

export default async function handler(req, res) {
  setCorsHeaders(res, 'GET, OPTIONS');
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
