import { setCorsHeaders } from '../lib/domain.js';
import {
  buildYouTubeQueries,
  classifyMediaType,
  episodeIdentity,
  parseViewsCount,
  rankYouTubeCandidates
} from '../lib/data-hygiene.js';

const REQUEST_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9'
};

// In-memory response cache (per warm instance): repeat searches for the
// same title/episode return instantly instead of re-scraping YouTube.
// Combined with the s-maxage CDN headers this makes the MIZANFLIX YT server
// feel instant after the first hit. Only successful, non-empty payloads
// are cached so a transient YouTube hiccup never poisons the cache.
const _ytCache = new Map(); // key -> { data, expires }
const YT_CACHE_TTL_MS = 10 * 60 * 1000;
function ytCacheGet(key) {
  const hit = _ytCache.get(key);
  if (!hit) return null;
  if (hit.expires > Date.now()) return hit.data;
  _ytCache.delete(key);
  return null;
}
function ytCacheSet(key, data) {
  if (_ytCache.size >= 300) _ytCache.delete(_ytCache.keys().next().value);
  _ytCache.set(key, { data, expires: Date.now() + YT_CACHE_TTL_MS });
}

function extractText(obj) {
  if (!obj) return '';
  if (typeof obj === 'string') return obj;
  if (typeof obj.simpleText === 'string') return obj.simpleText;
  if (Array.isArray(obj.runs)) return obj.runs.map((r) => r.text || '').join('');
  if (typeof obj.content === 'string') return obj.content;
  return '';
}

function parseDurationSeconds(durText) {
  if (!durText) return null;
  const parts = String(durText).trim().split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

function normalizeVideoItem({ videoId, title, channel, durationText, views, publishedTime, isShort }) {
  if (!videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return null;
  const secs = parseDurationSeconds(durationText);
  const shortFlag = Boolean(isShort || (secs !== null && secs > 0 && secs <= 65));
  return {
    videoId,
    title: String(title || 'YouTube Video').trim(),
    channel: String(channel || 'YouTube').replace(/\s*-\s*Topic$/i, '').trim(),
    durationText: String(durationText || (shortFlag ? 'SHORTS' : '')).trim(),
    durationSec: secs,
    views: String(views || '').trim(),
    viewsCount: parseViewsCount(views),
    publishedTime: String(publishedTime || '').trim(),
    isShort: shortFlag,
    thumb: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
    thumbHq: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0&modestbranding=1&playsinline=1`,
    watchUrl: shortFlag
      ? `https://www.youtube.com/shorts/${videoId}`
      : `https://www.youtube.com/watch?v=${videoId}`
  };
}

function walkYouTubeData(node, videos, shorts, maxVideos, maxShorts, seen) {
  if (!node || typeof node !== 'object') return;
  if (videos.length >= maxVideos && shorts.length >= maxShorts) return;

  // Standard 16:9 videoRenderer
  if (node.videoRenderer && node.videoRenderer.videoId) {
    const v = node.videoRenderer;
    const vid = String(v.videoId || '');
    if (!seen.has(vid)) {
      const durationText = extractText(v.lengthText);
      const navUrl = v.navigationEndpoint?.commandMetadata?.webCommandMetadata?.url || '';
      const isShort = navUrl.includes('/shorts/');
      const item = normalizeVideoItem({
        videoId: vid,
        title: extractText(v.title),
        channel: extractText(v.ownerText) || extractText(v.longBylineText) || extractText(v.shortBylineText),
        durationText,
        views: extractText(v.shortViewCountText) || extractText(v.viewCountText),
        publishedTime: extractText(v.publishedTimeText),
        isShort
      });
      if (item) {
        seen.add(vid);
        if (item.isShort && shorts.length < maxShorts) shorts.push(item);
        else if (videos.length < maxVideos) videos.push(item);
      }
    }
    return;
  }

  // Classic reelItemRenderer (YouTube Shorts shelf)
  if (node.reelItemRenderer && node.reelItemRenderer.videoId) {
    const r = node.reelItemRenderer;
    const vid = String(r.videoId || '');
    if (!seen.has(vid) && shorts.length < maxShorts) {
      const item = normalizeVideoItem({
        videoId: vid,
        title: extractText(r.headline) || extractText(r.title),
        channel: extractText(r.navigationEndpoint?.reelWatchEndpoint?.overlay?.reelPlayerOverlayRenderer?.reelPlayerHeaderSupportedRenderers?.reelPlayerHeaderRenderer?.channelTitleText) || 'YouTube Shorts',
        durationText: 'SHORTS',
        views: extractText(r.viewCountText),
        publishedTime: '',
        isShort: true
      });
      if (item) {
        seen.add(vid);
        shorts.push(item);
      }
    }
    return;
  }

  // Modern 2025/2026 shortsLockupViewModel
  if (node.shortsLockupViewModel) {
    const s = node.shortsLockupViewModel;
    const vid =
      s.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId ||
      String(s.entityId || '').replace(/^shorts-shelf-item-/, '');
    if (vid && /^[a-zA-Z0-9_-]{11}$/.test(vid) && !seen.has(vid) && shorts.length < maxShorts) {
      const item = normalizeVideoItem({
        videoId: vid,
        title:
          extractText(s.overlayMetadata?.primaryText) ||
          String(s.accessibilityText || '').split(',')[0] ||
          'YouTube Short',
        channel: 'YouTube Shorts',
        durationText: 'SHORTS',
        views: extractText(s.overlayMetadata?.secondaryText),
        publishedTime: '',
        isShort: true
      });
      if (item) {
        seen.add(vid);
        shorts.push(item);
      }
    }
    return;
  }

  if (Array.isArray(node)) {
    for (const child of node) {
      if (videos.length >= maxVideos && shorts.length >= maxShorts) break;
      walkYouTubeData(child, videos, shorts, maxVideos, maxShorts, seen);
    }
  } else {
    for (const val of Object.values(node)) {
      if (videos.length >= maxVideos && shorts.length >= maxShorts) break;
      if (val && typeof val === 'object') {
        walkYouTubeData(val, videos, shorts, maxVideos, maxShorts, seen);
      }
    }
  }
}

async function searchYouTubeRaw(query, { sp = '', maxVideos = 14, maxShorts = 12 } = {}) {
  const url =
    `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}` +
    (sp ? `&sp=${encodeURIComponent(sp)}` : '');
  const resp = await fetch(url, {
    headers: REQUEST_HEADERS,
    signal: AbortSignal.timeout(4500)
  });
  if (!resp.ok) throw new Error(`YouTube HTTP ${resp.status}`);
  const html = await resp.text();
  const match =
    html.match(/var\s+ytInitialData\s*=\s*(\{[\s\S]*?\});\s*<\/script>/) ||
    html.match(/window\["ytInitialData"\]\s*=\s*(\{[\s\S]*?\});/);
  if (!match) throw new Error('ytInitialData missing');

  const data = JSON.parse(match[1]);
  const videos = [];
  const shorts = [];
  const seen = new Set();
  walkYouTubeData(data, videos, shorts, maxVideos, maxShorts, seen);
  return { videos, shorts };
}

export default async function handler(req, res) {
  setCorsHeaders(res, 'GET, OPTIONS');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const rawQ = Array.isArray(req.query.q) ? req.query.q[0] : req.query.q || req.query.query;
  const q = String(rawQ || '').trim();
  if (!q) {
    res.status(400).json({ success: false, error: 'Missing q parameter', videos: [], shorts: [] });
    return;
  }

  const one = (v) => (Array.isArray(v) ? v[0] : v);
  const positiveQueryInt = (value) => {
    const text = String(value == null ? '' : value).trim();
    if (!/^\d+$/.test(text)) return 0;
    const number = Number(text);
    return Number.isSafeInteger(number) && number > 0 ? number : 0;
  };
  const rawSeason = one(req.query.season);
  const rawEpisode = one(req.query.episode);
  const rawTmdbId = one(req.query.tmdbId);
  const rawNetworkId = one(req.query.networkId);
  const invalidPositiveId = [rawSeason, rawEpisode, rawTmdbId, rawNetworkId].some((value) =>
    value != null && String(value).trim() !== '' && positiveQueryInt(value) === 0
  );
  if (invalidPositiveId) {
    res.status(400).json({ success: false, error: 'Season, episode, TMDB and network IDs must be positive integers', videos: [], shorts: [] });
    return;
  }
  const year = String(one(req.query.year) || '').trim().slice(0, 4);
  const tab = String(one(req.query.tab) || 'all').toLowerCase();
  const type = String(one(req.query.type) || 'movie').toLowerCase();
  const rawLimit = Number(one(req.query.limit));
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.floor(rawLimit), 4), 24) : 14;

  const yearPart = /^\d{4}$/.test(year) ? ` ${year}` : '';
  const mediaWord = (type === 'series' || type === 'episode') ? 'series' : 'movie';

  // MIZANFLIX YT (YouTube Auto server) parameters:
  //   kind=episode|movie  - exact-episode mode searches
  //                         "{series} Season {s} Episode {e}" / "S{ss}E{ee}"
  //   season= / episode=  - episode coordinates (implies kind=episode)
  //   imdbId= / tmdbId=   - stable content identity (preferred over title-only cache keys)
  //   networkId= / network= - optional broadcaster identity for ranking/filtering
  //   filter=0            - opt OUT of shorts/edits/reactions filtering only;
  //                         exact episode numbers are always enforced
  const kind = String(one(req.query.kind) || '').toLowerCase();
  const season = positiveQueryInt(rawSeason);
  const episode = positiveQueryInt(rawEpisode);
  const language = String(one(req.query.language) || '').trim().slice(0, 40);
  const strictFilter = String(one(req.query.filter) ?? '1') !== '0';
  const isEpisodeMode = kind === 'episode' || kind === 'series' || (season > 0 && episode > 0 && kind === '' && (type === 'series' || type === 'episode'));
  if (isEpisodeMode && (!season || !episode)) {
    res.status(400).json({ success: false, error: 'Episode mode requires positive season and episode numbers', videos: [], shorts: [] });
    return;
  }
  const imdbId = String(one(req.query.imdbId) || '').trim().toLowerCase();
  const tmdbId = positiveQueryInt(rawTmdbId) || null;
  const networkId = positiveQueryInt(rawNetworkId);
  const networkName = String(one(req.query.networkName) || one(req.query.network) || one(req.query.officialChannel) || one(req.query.channel) || '').trim().slice(0, 100);
  const allowedChannels = String(one(req.query.allowedChannels) || '').split(',').map((v) => v.trim()).filter(Boolean).slice(0, 20);
  const requireChannel = String(one(req.query.requireChannel) || '') === '1';
  const channelCacheKey = `${allowedChannels.map((v) => v.toLowerCase()).sort().join(',')}|${requireChannel ? 'required' : 'ranked'}`;
  const identityItem = {
    id: imdbId || (tmdbId ? `tmdb-${tmdbId}` : ''),
    imdbId,
    tmdbId,
    title: q,
    year,
    type: isEpisodeMode ? 'series' : type,
    season,
    episode,
    networkId,
    networkName
  };
  const episodeId = isEpisodeMode ? episodeIdentity(identityItem, season, episode) : null;
  const identity = episodeId ? {
    imdbId: episodeId.imdbId,
    tmdbId: episodeId.tmdbId,
    season: episodeId.season,
    episode: episodeId.episode,
    networkId: episodeId.networkId,
    networkKey: episodeId.networkKey,
    cacheKey: episodeId.cacheKey
  } : null;
  const withBadge = (v) => ({ ...v, mediaType: classifyMediaType(v) });

  const t0 = Date.now();
  const cacheKey = isEpisodeMode
    ? ['episode', episodeId.cacheKey, tab, language.toLowerCase(), strictFilter ? '1' : '0', channelCacheKey, limit].join('|')
    : [kind, tab, type, q.toLowerCase(), year, imdbId, tmdbId || '', networkId || '', networkName.toLowerCase(), language.toLowerCase(), strictFilter ? '1' : '0', channelCacheKey, limit].join('|');
  const cachedHit = ytCacheGet(cacheKey);
  if (cachedHit) {
    res.setHeader('Cache-Control', 'public, s-maxage=1800, stale-while-revalidate=86400');
    res.status(200).json({ ...cachedHit, cached: true, tookMs: Date.now() - t0 });
    return;
  }

  try {
    let videos = [];
    let shorts = [];

    if (isEpisodeMode && season > 0 && episode > 0) {
      // MIZANFLIX YT exact-episode search: try the two most-exact query forms
      // in parallel, merge, drop shorts/edits/reactions, rank best-first.
      // The client auto-plays `videos[0]` and fails over through the rest,
      // then to a direct "Watch on YouTube" link (see playYouTubeAutoServer
      // in index.html).
      // Pass 1 — channel-parameterised exact-episode query
      //          "{title} Season s Episode e {network}" / "{title} SxxExx".
      // Pass 2 — only when pass 1 produced nothing: the SAME exact-episode
      //          rules without the broadcaster name in the query, because a
      //          drama episode is usually uploaded by an archive/fan channel.
      // Both passes keep requireExactEpisode, so an "Episode 195" upload can
      // never be returned for E1 and promos/shorts/review bait stay out.
      const rankEpisode = (merged) => rankYouTubeCandidates(merged, {
        strict: strictFilter,
        type: 'series',
        season,
        episode,
        networkId,
        networkName,
        officialChannel: networkName,
        allowedChannels,
        requireExactEpisode: true,
        requireChannelMatch: requireChannel
      }).map(withBadge);
      const runQueries = async (list) => {
        const results = await Promise.all(
          list.slice(0, 2).map((cq) =>
            searchYouTubeRaw(cq, { maxVideos: limit, maxShorts: 2 }).catch(() => ({ videos: [], shorts: [] }))
          )
        );
        return results.flatMap((r) => r.videos || []);
      };
      const queries = buildYouTubeQueries({ title: q, year, type: 'series', season, episode, language, network: networkName });
      videos = rankEpisode(await runQueries(queries));
      if (!videos.length && networkName) {
        const relaxedQueries = buildYouTubeQueries({ title: q, year, type: 'series', season, episode, language });
        const relaxed = rankEpisode(await runQueries(relaxedQueries));
        if (relaxed.length) {
          queries.push(...relaxedQueries);
          videos = relaxed;
        }
      }
      shorts = [];
      const payload = {
        success: true,
        query: q,
        tab,
        kind: 'episode',
        season,
        episode,
        identity,
        queries,
        primary: videos[0] || null,
        videos,
        shorts,
        tookMs: Date.now() - t0
      };
      if (videos.length) ytCacheSet(cacheKey, payload);
      res.setHeader('Cache-Control', 'public, s-maxage=1800, stale-while-revalidate=86400');
      res.status(200).json(payload);
      return;
    } else if (tab === 'shorts') {
      const [r1, r2] = await Promise.all([
        searchYouTubeRaw(`${q}${yearPart} ${mediaWord} #shorts`, { maxVideos: 6, maxShorts: limit }).catch(() => ({ videos: [], shorts: [] })),
        searchYouTubeRaw(`${q} shorts edits scenes`, { sp: 'EgIYAQ%3D%3D', maxVideos: 8, maxShorts: limit }).catch(() => ({ videos: [], shorts: [] }))
      ]);
      const seen = new Set();
      for (const item of [...r1.shorts, ...r2.shorts, ...r1.videos, ...r2.videos]) {
        if (!item?.videoId || seen.has(item.videoId)) continue;
        seen.add(item.videoId);
        shorts.push({ ...item, isShort: true });
        if (shorts.length >= limit) break;
      }
    } else if (tab === 'full') {
      // Full-movie mode (also the MIZANFLIX YT movie search): run the exact
      // "{title} {year} full movie" query AND its first fallback in parallel
      // (wall time ~= one fetch, not two), merge, drop shorts/edits by
      // default, then rank so the most plausible + most-watched full upload
      // is videos[0]. A failed query never 502s the whole search.
      const queries = buildYouTubeQueries({ title: q, year, type, language, network: networkName, officialChannel: networkName });
      const useQueries = [...new Set(queries.slice(0, 2))];
      const results = await Promise.all(
        useQueries.map((cq) => searchYouTubeRaw(cq, { maxVideos: limit, maxShorts: 4 }).catch(() => ({ videos: [], shorts: [] })))
      );
      const seenIds = new Set();
      const merged = [];
      for (const r of results) {
        for (const v of r.videos || []) {
          if (v?.videoId && !seenIds.has(v.videoId)) { seenIds.add(v.videoId); merged.push(v); }
        }
      }
      videos = rankYouTubeCandidates(merged, {
        strict: strictFilter,
        type,
        networkId,
        networkName,
        officialChannel: networkName,
        allowedChannels,
        requireChannelMatch: requireChannel
      }).map(withBadge);
      shorts = [];
    } else if (tab === 'trailers') {
      const r = await searchYouTubeRaw(`${q}${yearPart} official trailer teaser clips`, { maxVideos: limit, maxShorts: 6 });
      videos = r.videos;
      shorts = r.shorts;
    } else if (tab === 'ost') {
      const r = await searchYouTubeRaw(`${q}${yearPart} official songs ost soundtrack theme`, { maxVideos: limit, maxShorts: 4 });
      videos = r.videos;
      shorts = r.shorts;
    } else {
      // 'all' — race general movie videos (trailers, full clips, reviews, related movies) + dedicated Shorts in parallel!
      const [mainRes, shortsRes] = await Promise.all([
        searchYouTubeRaw(`${q}${yearPart} ${mediaWord} trailer full movie scenes`, { maxVideos: limit, maxShorts: 10 }).catch(() => ({ videos: [], shorts: [] })),
        searchYouTubeRaw(`${q} ${mediaWord} #shorts`, { maxVideos: 4, maxShorts: 12 }).catch(() => ({ videos: [], shorts: [] }))
      ]);

      const seenV = new Set();
      for (const v of mainRes.videos) {
        if (!v?.videoId || seenV.has(v.videoId)) continue;
        seenV.add(v.videoId);
        videos.push(v);
      }

      const seenS = new Set();
      for (const s of [...mainRes.shorts, ...shortsRes.shorts]) {
        if (!s?.videoId || seenS.has(s.videoId)) continue;
        seenS.add(s.videoId);
        shorts.push({ ...s, isShort: true });
        if (shorts.length >= 12) break;
      }
      // If YouTube didn't render a Shorts shelf, promote short clips from shortsRes.videos
      if (shorts.length < 4) {
        for (const v of shortsRes.videos) {
          if (!v?.videoId || seenS.has(v.videoId)) continue;
          seenS.add(v.videoId);
          shorts.push({ ...v, isShort: true });
          if (shorts.length >= 8) break;
        }
      }
    }

    videos = videos.map(withBadge);
    shorts = shorts.map(withBadge);
    const payload = {
      success: true,
      query: q,
      tab,
      kind: isEpisodeMode ? 'episode' : 'movie',
      primary: videos[0] || null,
      videos,
      shorts,
      tookMs: Date.now() - t0
    };
    if (videos.length || shorts.length) ytCacheSet(cacheKey, payload);
    res.setHeader('Cache-Control', 'public, s-maxage=1800, stale-while-revalidate=86400');
    res.status(200).json(payload);
  } catch (err) {
    res.status(502).json({
      success: false,
      error: err?.message || 'YouTube search unavailable',
      videos: [],
      shorts: []
    });
  }
}
