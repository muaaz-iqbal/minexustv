import crypto from 'node:crypto';

const DEFAULT_MIRRORS = [
  'https://saavn.sumit.co/api',
  'https://saavn.dev/api',
  'https://jiosaavn-api-privatecvc2.vercel.app/api'
];

const REQUEST_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.9'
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
    source: 'saavn',
    data: { results }
  };
}

async function fetchFromMirror(base, query, limit) {
  const url = `${base}/search/songs?query=${encodeURIComponent(query)}&limit=${encodeURIComponent(limit)}`;
  const resp = await fetch(url, {
    headers: REQUEST_HEADERS,
    signal: AbortSignal.timeout(3500)
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const json = await resp.json();
  const normalized = normalizeMirrorPayload(json);
  if (!normalized) throw new Error('empty mirror payload');
  return normalized;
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
    signal: AbortSignal.timeout(3800)
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const json = await resp.json();
  const rawList = Array.isArray(json?.results) ? json.results : [];
  if (!rawList.length) throw new Error('empty saavn');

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
        source: 'saavn',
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

  if (!results.length) throw new Error('no playable saavn results');
  return { success: true, source: 'saavn', data: { results } };
}

/* ---- YOUTUBE MUSIC / YOUTUBE EMBED SEARCH ENGINE ----
   Zero API key required: queries YouTube search results server-side and extracts
   official music videos / audio tracks (videoId, title, channel, duration, HD thumbnail)
   so EVERY song can be streamed via privacy-enhanced https://www.youtube-nocookie.com/embed/{id}. */
function extractYtText(obj) {
  if (!obj) return '';
  if (typeof obj.simpleText === 'string') return obj.simpleText;
  if (Array.isArray(obj.runs)) return obj.runs.map((r) => r.text || '').join('');
  return '';
}

function walkVideoRenderers(node, out, limit) {
  if (!node || typeof node !== 'object' || out.length >= limit) return;
  if (node.videoRenderer && node.videoRenderer.videoId) {
    const v = node.videoRenderer;
    const videoId = String(v.videoId || '');
    if (/^[a-zA-Z0-9_-]{11}$/.test(videoId) && !out.some((x) => x.videoId === videoId)) {
      const title = extractYtText(v.title) || 'Untitled';
      const channel = extractYtText(v.ownerText) || extractYtText(v.longBylineText) || 'YouTube Music';
      const durationText = extractYtText(v.lengthText) || '';
      const views = extractYtText(v.shortViewCountText) || '';
      out.push({
        id: `yt_${videoId}`,
        videoId,
        source: 'youtube',
        name: title,
        type: 'youtube',
        primaryArtists: channel.replace(/\s*-\s*Topic$/i, ''),
        album: { id: '', name: views ? `YouTube Music • ${views}` : 'YouTube Music' },
        durationText,
        image: [
          { quality: '150x150', url: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg` },
          { quality: '500x500', url: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` }
        ],
        embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0&modestbranding=1&playsinline=1`,
        url: `https://music.youtube.com/watch?v=${videoId}`,
        downloadUrl: []
      });
    }
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      if (out.length >= limit) break;
      walkVideoRenderers(item, out, limit);
    }
  } else {
    for (const val of Object.values(node)) {
      if (out.length >= limit) break;
      if (val && typeof val === 'object') walkVideoRenderers(val, out, limit);
    }
  }
}

async function fetchYouTubeMusic(query, limit = 16) {
  const q = /\b(song|audio|music|lyrics|official|naat|qawwali|nasheed|ost)\b/i.test(query)
    ? query
    : `${query} song official audio`;
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&sp=EgIQAQ%253D%253D`;
  const resp = await fetch(url, {
    headers: {
      ...REQUEST_HEADERS,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
    },
    signal: AbortSignal.timeout(7000)
  });
  if (!resp.ok) return null;
  const html = await resp.text();
  const match =
    html.match(/var\s+ytInitialData\s*=\s*(\{[\s\S]*?\});\s*<\/script>/) ||
    html.match(/window\["ytInitialData"\]\s*=\s*(\{[\s\S]*?\});/);
  if (!match) return null;

  const data = JSON.parse(match[1]);
  const results = [];
  walkVideoRenderers(data, results, limit);
  if (!results.length) return null;
  return { success: true, source: 'youtube', data: { results } };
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
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.floor(rawLimit), 1), 40) : 20;
  const source = String(Array.isArray(req.query.source) ? req.query.source[0] : req.query.source || 'auto').toLowerCase();
  const action = String(Array.isArray(req.query.action) ? req.query.action[0] : req.query.action || '').toLowerCase();

  // Direct YouTube match for any song (1-click "Watch / Play on YouTube Music" button)
  if (action === 'yt_match' || source === 'yt' || source === 'youtube') {
    try {
      const yt = await fetchYouTubeMusic(query, action === 'yt_match' ? 3 : limit);
      if (yt) {
        res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=3600');
        res.status(200).json(yt);
        return;
      }
    } catch {
      // fall through
    }
    res.status(502).json({ success: false, error: 'YouTube Music search unavailable', data: { results: [] } });
    return;
  }

  const customBase = isSafeHttpsBase(Array.isArray(req.query.base) ? req.query.base[0] : req.query.base);
  const mirrors = [];
  if (customBase) mirrors.push(customBase);
  for (const m of DEFAULT_MIRRORS) {
    if (!mirrors.includes(m)) mirrors.push(m);
  }

  // Race all mirrors + direct JioSaavn in parallel via Promise.any() so the
  // fastest live endpoint wins immediately (~200-400ms) instead of waiting up
  // to 19+ seconds sequentially on a dead/slow mirror.
  const saavnPromise = Promise.any([
    ...mirrors.map((base) => fetchFromMirror(base, query, limit)),
    fetchDirectJioSaavn(query, limit)
  ]).catch(() => null);

  // Combined mode: run Saavn race AND YouTube Music search in parallel!
  if (source === 'all') {
    const [saavnResult, ytResult] = await Promise.all([
      saavnPromise,
      fetchYouTubeMusic(query, Math.min(limit, 12)).catch(() => null)
    ]);
    const combined = [
      ...(saavnResult?.data?.results || []),
      ...(ytResult?.data?.results || [])
    ];
    if (combined.length) {
      res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=3600');
      res.status(200).json({ success: true, source: 'all', data: { results: combined } });
      return;
    }
  }

  const saavnResult = await saavnPromise;
  if (saavnResult) {
    res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=3600');
    res.status(200).json(saavnResult);
    return;
  }

  // Automatic YouTube Music fallback when direct audio mirrors are down!
  try {
    const ytFallback = await fetchYouTubeMusic(query, Math.min(limit, 16));
    if (ytFallback) {
      res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=3600');
      res.status(200).json(ytFallback);
      return;
    }
  } catch {
    // fall through
  }

  res.status(502).json({
    success: false,
    error: 'Upstream music services temporarily unavailable',
    data: { results: [] }
  });
}
