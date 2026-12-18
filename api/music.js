import crypto from 'node:crypto';

const DEFAULT_MIRRORS = [
  'https://saavn.sumit.co/api',
  'https://saavn.dev/api',
  'https://jiosaavn-api-privatecvc2.vercel.app/api'
];

const REQUEST_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*'
};

function isSafeHttpsBase(raw) {
  if (!raw || typeof raw !== 'string') return null;
  if (/YOUR_SEARCH_QUERY|api\.php/i.test(raw)) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ||
      host.includes(':')
    ) {
      return null;
    }
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

function decryptJioSaavnUrl(encrypted) {
  if (!encrypted || typeof encrypted !== 'string') return [];
  try {
    const key = Buffer.from('38346591', 'utf8');
    const decipher = crypto.createDecipheriv('des-ecb', key, null);
    decipher.setAutoPadding(true);
    let decrypted = decipher.update(encrypted.trim(), 'base64', 'utf8');
    decrypted += decipher.final('utf8');
    const clean = decrypted.replace(/^http:\/\//i, 'https://');
    const qualities = [
      { id: '_12', quality: '12kbps' },
      { id: '_48', quality: '48kbps' },
      { id: '_96', quality: '96kbps' },
      { id: '_160', quality: '160kbps' },
      { id: '_320', quality: '320kbps' }
    ];
    if (/_(96|160|320|48|12)\.mp4/.test(clean)) {
      return qualities.map((q) => ({
        quality: q.quality,
        url: clean.replace(/_(96|160|320|48|12)\.mp4/, `${q.id}.mp4`)
      }));
    }
    return [{ quality: '160kbps', url: clean }];
  } catch {
    return [];
  }
}

function buildImageVariants(url) {
  if (!url || typeof url !== 'string') return [];
  const httpsUrl = url.replace(/^http:\/\//i, 'https://');
  if (/(50x50|150x150|500x500)/.test(httpsUrl)) {
    return [
      { quality: '50x50', url: httpsUrl.replace(/50x50|150x150|500x500/, '50x50') },
      { quality: '150x150', url: httpsUrl.replace(/50x50|150x150|500x500/, '150x150') },
      { quality: '500x500', url: httpsUrl.replace(/50x50|150x150|500x500/, '500x500') }
    ];
  }
  return [{ quality: '500x500', url: httpsUrl }];
}

function normalizeMirrorPayload(payload) {
  const results = payload?.data?.results || payload?.results;
  if (!Array.isArray(results) || !results.length) return null;
  return {
    success: true,
    data: { results }
  };
}

async function fetchFromMirror(base, query, limit) {
  const url = `${base}/search/songs?query=${encodeURIComponent(query)}&limit=${encodeURIComponent(limit)}`;
  const resp = await fetch(url, {
    headers: REQUEST_HEADERS,
    signal: AbortSignal.timeout(7000)
  });
  if (!resp.ok) return null;
  const json = await resp.json();
  return normalizeMirrorPayload(json);
}

async function fetchDirectJioSaavn(query, limit) {
  const url =
    `https://www.jiosaavn.com/api.php?__call=search.getResults&_format=json&_marker=0` +
    `&api_version=4&ctx=web6dot0&p=1&n=${encodeURIComponent(limit)}&q=${encodeURIComponent(query)}`;
  const resp = await fetch(url, {
    headers: {
      ...REQUEST_HEADERS,
      Referer: 'https://www.jiosaavn.com/'
    },
    signal: AbortSignal.timeout(7000)
  });
  if (!resp.ok) return null;
  const json = await resp.json();
  const rawList = Array.isArray(json?.results) ? json.results : [];
  if (!rawList.length) return null;

  const results = rawList
    .map((item) => {
      const more = item?.more_info || {};
      const downloadUrl = decryptJioSaavnUrl(more.encrypted_media_url);
      if (!downloadUrl.length && more.vlink) {
        downloadUrl.push({ quality: '96kbps', url: more.vlink.replace(/^http:\/\//i, 'https://') });
      }
      const primaryArtists = Array.isArray(more.artistMap?.primary_artists)
        ? more.artistMap.primary_artists.map((a) => ({ id: a.id || '', name: a.name || '' }))
        : [];
      return {
        id: item.id || '',
        name: item.title || item.song || 'Untitled',
        type: 'song',
        year: String(item.year || ''),
        duration: Number(more.duration || 0) || null,
        language: item.language || '',
        url: item.perma_url || '',
        album: {
          id: more.album_id || '',
          name: more.album || ''
        },
        artists: {
          primary: primaryArtists
        },
        primaryArtists:
          primaryArtists.map((a) => a.name).join(', ') ||
          item.subtitle ||
          more.singers ||
          'Unknown Artist',
        image: buildImageVariants(item.image || ''),
        downloadUrl,
        more_info: {
          vlink: more.vlink || ''
        }
      };
    })
    .filter((s) => s.downloadUrl.length > 0);

  if (!results.length) return null;
  return { success: true, data: { results } };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const rawQuery = Array.isArray(req.query.query) ? req.query.query[0] : req.query.query;
  const query = String(rawQuery || '').trim();
  if (!query) {
    res.status(400).json({ success: false, error: 'Missing query parameter', data: { results: [] } });
    return;
  }

  const rawLimit = Number(Array.isArray(req.query.limit) ? req.query.limit[0] : req.query.limit);
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.floor(rawLimit), 1), 50) : 20;

  const customBase = isSafeHttpsBase(Array.isArray(req.query.base) ? req.query.base[0] : req.query.base);
  const mirrors = [];
  if (customBase) mirrors.push(customBase);
  for (const m of DEFAULT_MIRRORS) {
    if (!mirrors.includes(m)) mirrors.push(m);
  }

  for (const base of mirrors) {
    try {
      const result = await fetchFromMirror(base, query, limit);
      if (result) {
        res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
        res.status(200).json(result);
        return;
      }
    } catch {
      // try next mirror
    }
  }

  try {
    const direct = await fetchDirectJioSaavn(query, limit);
    if (direct) {
      res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
      res.status(200).json(direct);
      return;
    }
  } catch {
    // fall through
  }

  res.status(502).json({
    success: false,
    error: 'Upstream music mirrors temporarily unavailable',
    data: { results: [] }
  });
}
