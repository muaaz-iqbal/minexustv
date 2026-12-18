const RTDB_BASE = 'https://minexustvs-default-rtdb.asia-southeast1.firebasedatabase.app';

async function fetchSeoConfig() {
  try {
    const resp = await fetch(`${RTDB_BASE}/app_config/seo.json`, {
      signal: AbortSignal.timeout(3000)
    });
    if (!resp.ok) return {};
    const data = await resp.json();
    return data && typeof data === 'object' ? data : {};
  } catch {
    return {};
  }
}

export default async function handler(req, res) {
  const rawFile = Array.isArray(req.query.file) ? req.query.file[0] : req.query.file;
  let requested = String(rawFile || '').trim().replace(/^\/+/, '');
  if (requested && !requested.endsWith('.html')) requested = `${requested}.html`;

  if (!/^google[a-zA-Z0-9_-]{8,64}\.html$/.test(requested)) {
    res.status(404).send('Not found');
    return;
  }

  const seo = await fetchSeoConfig();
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
