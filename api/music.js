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

/* ---- YOUTUBE MUSIC DIRECT AUDIO (MP3 / M4A / OPUS) FAST EXTRACTOR ----
   Races multiple direct audio sources in parallel via Promise.any():
   1) YouTube Innertube (/youtubei/v1/player ANDROID_VR / IOS) audio-only streams
   2) Fast public Piped / Invidious audio-only API mirrors
   3) Smart 320kbps JioSaavn direct MP3/M4A match by title+artist (ultra-fast fallback
      that never gets geo/datacenter-blocked on serverless edges!) */
const PIPED_INSTANCES = [
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.adminforge.de',
  'https://api.piped.private.coffee'
];

const INVIDIOUS_INSTANCES = [
  'https://inv.nadeko.net',
  'https://yewtu.be'
];

async function extractViaInnertube(videoId) {
  const clients = [
    {
      clientName: 'ANDROID_VR',
      clientVersion: '1.60.19',
      androidSdkVersion: 32,
      userAgent: 'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip'
    },
    {
      clientName: 'IOS',
      clientVersion: '19.45.4',
      deviceModel: 'iPhone16,2',
      userAgent: 'com.google.ios.youtube/19.45.4 (iPhone16,2; U; CPU iOS 18_1_0 like Mac OS X;)'
    }
  ];

  const attempt = async (client) => {
    const resp = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': client.userAgent
      },
      body: JSON.stringify({
        videoId,
        context: { client: { ...client, hl: 'en', gl: 'US' } },
        contentCheckOk: true,
        racyCheckOk: true
      }),
      signal: AbortSignal.timeout(3400)
    });
    if (!resp.ok) throw new Error(`Innertube ${resp.status}`);
    const data = await resp.json();
    const adaptive = Array.isArray(data?.streamingData?.adaptiveFormats)
      ? data.streamingData.adaptiveFormats
      : [];
    const audioOnly = adaptive
      .filter((f) => f?.url && /^audio\/(mp4|mpeg|webm)/i.test(String(f.mimeType || '')))
      .sort((a, b) => {
        // Prefer audio/mp4 (M4A/AAC) for universal Safari/iOS/Android/Chrome compatibility
        const aMp4 = /audio\/mp4/i.test(a.mimeType) ? 1 : 0;
        const bMp4 = /audio\/mp4/i.test(b.mimeType) ? 1 : 0;
        if (aMp4 !== bMp4) return bMp4 - aMp4;
        return (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0);
      });
    const best = audioOnly[0];
    if (!best?.url) throw new Error('No direct audio format');
    return {
      audioUrl: best.url,
      mimeType: String(best.mimeType || 'audio/mp4').split(';')[0],
      quality: best.bitrate ? `${Math.round(Number(best.bitrate) / 1000)}kbps` : '128kbps',
      engine: `yt-${client.clientName.toLowerCase()}`,
      useProxy: true
    };
  };

  return Promise.any(clients.map(attempt));
}

async function extractViaPiped(base, videoId) {
  const resp = await fetch(`${base}/streams/${encodeURIComponent(videoId)}`, {
    headers: REQUEST_HEADERS,
    signal: AbortSignal.timeout(3200)
  });
  if (!resp.ok) throw new Error(`Piped ${resp.status}`);
  const data = await resp.json();
  const list = Array.isArray(data?.audioStreams) ? data.audioStreams : [];
  const best = list
    .filter((s) => s?.url && /^https:\/\//i.test(s.url))
    .sort((a, b) => {
      const aM4a = /m4a|mp4|mpeg/i.test(String(a.mimeType || a.format || '')) ? 1 : 0;
      const bM4a = /m4a|mp4|mpeg/i.test(String(b.mimeType || b.format || '')) ? 1 : 0;
      if (aM4a !== bM4a) return bM4a - aM4a;
      return (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0);
    })[0];
  if (!best?.url) throw new Error('No Piped audioStreams');
  return {
    audioUrl: best.url,
    mimeType: String(best.mimeType || 'audio/mp4').split(';')[0],
    quality: best.quality || (best.bitrate ? `${Math.round(Number(best.bitrate) / 1000)}kbps` : '128kbps'),
    engine: 'piped-audio',
    useProxy: false
  };
}

async function extractViaInvidious(base, videoId) {
  const resp = await fetch(`${base}/api/v1/videos/${encodeURIComponent(videoId)}?fields=adaptiveFormats`, {
    headers: REQUEST_HEADERS,
    signal: AbortSignal.timeout(3200)
  });
  if (!resp.ok) throw new Error(`Invidious ${resp.status}`);
  const data = await resp.json();
  const list = Array.isArray(data?.adaptiveFormats) ? data.adaptiveFormats : [];
  const best = list
    .filter((f) => f?.url && /^audio\/(mp4|mpeg|webm)/i.test(String(f.type || '')))
    .sort((a, b) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0))[0];
  if (!best?.url) throw new Error('No Invidious audio');
  return {
    audioUrl: best.url,
    mimeType: String(best.type || 'audio/mp4').split(';')[0],
    quality: best.bitrate ? `${Math.round(Number(best.bitrate) / 1000)}kbps` : '128kbps',
    engine: 'invidious-audio',
    useProxy: false
  };
}

function cleanTrackTitleForMatch(rawTitle, rawArtist) {
  const cleanTitle = String(rawTitle || '')
    .replace(/\[[^\]]*\]|\([^)]*(official|video|audio|lyrics|hd|4k|full|song|music|mv|status|slowed|reverb)[^)]*\)/gi, ' ')
    .replace(/\b(official\s+(music\s+)?video|official\s+audio|full\s+song|lyrical|lyrics|hd|4k|mv|ft\.?|feat\.?)\b/gi, ' ')
    .replace(/[|•–—-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const cleanArtist = String(rawArtist || '')
    .replace(/\b(official|vevo|music|records|t-series|sony\s*music|zee\s*music|tips|yrf|coke\s*studio)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return `${cleanTitle} ${cleanArtist}`.trim().slice(0, 90);
}

function cleanTrackTitleOnly(rawTitle) {
  return String(rawTitle || '')
    .replace(/\[[^\]]*\]|\([^)]*(official|video|audio|lyrics|hd|4k|full|song|music|mv|status|slowed|reverb|season|coke)[^)]*\)/gi, ' ')
    .replace(/\b(official\s+(music\s+)?video|official\s+audio|full\s+song|lyrical|lyrics|hd|4k|mv|ft\.?|feat\.?|coke\s*studio)\b/gi, ' ')
    .replace(/[|•–—-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 65);
}

function pickBestSaavnTrack(results) {
  if (!Array.isArray(results) || !results.length) return null;
  const playable = results.filter((s) => Array.isArray(s?.downloadUrl) && s.downloadUrl.length > 0);
  if (!playable.length) return null;
  // Prefer full 320kbps/160kbps tracks (aac.saavncdn.com) over 30s preview links
  const fullTrack = playable.find((s) => {
    const last = s.downloadUrl[s.downloadUrl.length - 1];
    return last?.url && !String(last.url).includes('jiotunepreview');
  });
  return fullTrack || playable[0];
}

async function extractDirectSaavnMatch(title, artist, mirrors) {
  const qFull = cleanTrackTitleForMatch(title, artist);
  const qTitle = cleanTrackTitleOnly(title);
  const queries = [qFull, qTitle].filter((q, idx, arr) => q && q.length >= 2 && arr.indexOf(q) === idx);
  if (!queries.length) throw new Error('No title for Saavn match');

  const queryRacers = [];
  for (const q of queries) {
    for (const base of mirrors) {
      queryRacers.push(
        fetchFromMirror(base, q, 5).then((res) => {
          const hit = pickBestSaavnTrack(res?.data?.results);
          if (!hit) throw new Error('no hit');
          return hit;
        })
      );
    }
    queryRacers.push(
      fetchDirectJioSaavn(q, 5).then((res) => {
        const hit = pickBestSaavnTrack(res?.data?.results);
        if (!hit) throw new Error('no hit');
        return hit;
      })
    );
  }

  const hit = await Promise.any(queryRacers);
  const best = hit.downloadUrl[hit.downloadUrl.length - 1];
  const url = String(best?.url || '').replace(/^http:\/\//i, 'https://');
  if (!url) throw new Error('Empty Saavn url');
  return {
    audioUrl: url,
    mimeType: url.endsWith('.mp3') ? 'audio/mpeg' : 'audio/mp4',
    quality: best.quality || '320kbps',
    engine: 'direct-mp3-hd',
    matchedTitle: hit.name || '',
    useProxy: true
  };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const action = String(Array.isArray(req.query.action) ? req.query.action[0] : req.query.action || '').toLowerCase();
  const customBase = isSafeHttpsBase(Array.isArray(req.query.base) ? req.query.base[0] : req.query.base);
  const mirrors = [];
  if (customBase) mirrors.push(customBase);
  for (const m of DEFAULT_MIRRORS) {
    if (!mirrors.includes(m)) mirrors.push(m);
  }

  // Fast Direct Audio Stream Resolver for ANY YouTube Music track (MP3 / M4A / Opus)
  if (action === 'stream') {
    const rawVid = Array.isArray(req.query.videoId) ? req.query.videoId[0] : req.query.videoId;
    const videoId = String(rawVid || '').trim();
    const title = String(Array.isArray(req.query.title) ? req.query.title[0] : req.query.title || '').trim();
    const artist = String(Array.isArray(req.query.artist) ? req.query.artist[0] : req.query.artist || '').trim();

    if (!videoId && !title) {
      res.status(400).json({ success: false, error: 'Missing videoId or title' });
      return;
    }

    const racers = [];
    if (/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
      racers.push(extractViaInnertube(videoId));
      for (const p of PIPED_INSTANCES) racers.push(extractViaPiped(p, videoId));
      for (const inv of INVIDIOUS_INSTANCES) racers.push(extractViaInvidious(inv, videoId));
    }
    if (title) {
      racers.push(extractDirectSaavnMatch(title, artist, mirrors));
    }

    try {
      const winner = await Promise.any(racers);
      const proxiedUrl = winner.useProxy
        ? `/api/stream?url=${encodeURIComponent(winner.audioUrl)}`
        : winner.audioUrl;
      res.setHeader('Cache-Control', 'public, s-maxage=900, stale-while-revalidate=3600');
      res.status(200).json({
        success: true,
        videoId,
        audioUrl: winner.audioUrl,
        proxiedUrl,
        mimeType: winner.mimeType,
        quality: winner.quality,
        engine: winner.engine,
        fallbackEmbedUrl: /^[a-zA-Z0-9_-]{11}$/.test(videoId)
          ? `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0&modestbranding=1&playsinline=1`
          : ''
      });
      return;
    } catch {
      res.status(200).json({
        success: false,
        videoId,
        fallbackEmbedUrl: /^[a-zA-Z0-9_-]{11}$/.test(videoId)
          ? `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0&modestbranding=1&playsinline=1`
          : ''
      });
      return;
    }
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
