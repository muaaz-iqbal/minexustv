/* Mizanflix Cinema — shared player identity, episode and YouTube rules.
 *
 * This file is intentionally a classic-script UMD module: index.html loads it
 * before the legacy inline app, while Node serverless modules import it for
 * the exact same functions. No framework or build step is required.
 */
(function (root) {
  'use strict';

  const SMALL_WORDS = new Set([
    'a', 'an', 'the', 'of', 'on', 'in', 'at', 'to', 'for', 'and', 'or', 'but',
    'with', 'by', 'from', 'as', 'is', 'el', 'la', 'le', 'de', 'da', 'di', 'du'
  ]);
  const ACRONYM_TITLES = new Set(['rrr']);

  function collapseStrayTitlePunctuation(raw) {
    let t = String(raw == null ? '' : raw)
      .replace(/\s+/g, ' ')
      .replace(/\s+-\s*/g, ' - ')
      .replace(/\s+([:,.!?;…])/g, '$1')
      .trim();
    if (/^\*\*[^*]+\*\*$/.test(t)) t = t.replace(/^\*\*/, '').replace(/\*\*$/, '').trim();
    t = t.replace(/\*{2,}/g, '*').replace(/^\*+\s*/, '').replace(/([!?])\1+$/g, '$1');
    return t.trim();
  }

  function normalizeTitle(raw) {
    const t = collapseStrayTitlePunctuation(raw);
    if (!t) return t;
    const tokens = t.split(' ').filter(Boolean);
    if (tokens.length === 1) {
      const bare = tokens[0].replace(/[^A-Za-z0-9]/g, '');
      if (bare && ACRONYM_TITLES.has(bare.toLowerCase()) && /^[A-Za-z0-9*]+$/.test(tokens[0])) {
        return bare.toUpperCase() + (tokens[0].endsWith('*') ? '*' : '');
      }
    }
    const letters = t.replace(/[^A-Za-z]/g, '');
    if (!letters) return t;
    const upperRatio = (letters.match(/[A-Z]/g) || []).length / letters.length;
    if (upperRatio < 0.85) return t;
    return t.split(' ').map((word, i) => {
      if (word === '-') return word;
      return word.split('-').map((part, j) => {
        const clean = part.replace(/[^A-Za-z0-9]/g, '');
        if (!clean) return part;
        const lower = part.toLowerCase();
        if (i > 0 && j === 0 && SMALL_WORDS.has(clean.toLowerCase())) return lower;
        if (['II', 'III', 'IV', '3D', 'HD', 'TV', 'USA', 'UK', 'MX'].includes(part)) return part;
        if (/^[A-Z0-9]{2}$/.test(part) && /\d/.test(part)) return part;
        if (ACRONYM_TITLES.has(clean.toLowerCase())) return part.replace(clean, clean.toUpperCase());
        if (/^[A-Z0-9]{2,5}$/.test(clean) && !/[AEIOU]/.test(clean) && part === part.toUpperCase()) return part;
        return lower.charAt(0).toUpperCase() + lower.slice(1);
      }).join('-');
    }).join(' ');
  }

  function titleKey(raw) {
    return String(raw == null ? '' : raw)
      .toLowerCase()
      .replace(/['’"]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .replace(/\s+/g, ' ');
  }

  function cleanRating(raw) {
    if (raw == null || raw === '') return '';
    const n = typeof raw === 'number' ? raw : parseFloat(String(raw).replace(/[^0-9.]/g, ''));
    return Number.isFinite(n) && n > 0 && n <= 10 ? n.toFixed(1) : '';
  }
  function hasRating(raw) { return cleanRating(raw) !== ''; }

  function positiveInt(value) {
    const n = Number(value);
    return Number.isInteger(n) && n > 0 ? n : 0;
  }

  function episodeCodeCoordinates(item) {
    item = item && typeof item === 'object' ? item : {};
    for (const value of [item.episodeCode, item.episode_code, item.id]) {
      const match = String(value || '').match(/\bS0*(\d{1,2})\s*[:\-_ ]?\s*E0*(\d{1,4})/i);
      if (match) {
        const season = positiveInt(match[1]);
        const episode = positiveInt(match[2]);
        if (season && episode) return { season, episode };
      }
    }
    return { season: 0, episode: 0 };
  }

  function episodeCoordinates(item) {
    item = item && typeof item === 'object' ? item : {};
    const code = episodeCodeCoordinates(item);
    return {
      season: positiveInt(item.season) || code.season,
      episode: positiveInt(item.episode) || code.episode
    };
  }

  function itemIds(item) {
    item = item && typeof item === 'object' ? item : {};
    const explicitImdb = String(item.imdbId || '').trim();
    const rawItemId = String(item.id || '').trim();
    const imdbId = /^tt\d{5,12}$/i.test(explicitImdb)
      ? explicitImdb.toLowerCase()
      : (/^tt\d{5,12}$/i.test(rawItemId) ? rawItemId.toLowerCase() : '');
    const rawId = imdbId || rawItemId || explicitImdb;
    let tmdbId = positiveInt(item.tmdbId);
    if (!tmdbId) {
      const m = String(item.id || '').match(/^tmdb-(?:(?:tv|movie)-)?(\d+)(?:-|$)/i);
      if (m) tmdbId = Number(m[1]);
    }
    return { imdbId, tmdbId, rawId };
  }

  function contentKey(item) {
    if (!item || typeof item !== 'object') return '';
    const ids = itemIds(item);
    // Keep legacy non-IMDb ids stable (some archived records use short ids),
    // while preferring a canonical TMDB id when the raw id is just numeric.
    const raw = ids.rawId;
    const rawIsTmdb = /^tmdb-(?:(?:tv|movie)-)?\d+(?:-|$)/i.test(raw);
    const base = ids.imdbId || ((raw && !/^\d+$/.test(raw) && !rawIsTmdb) ? raw : (ids.tmdbId ? `tmdb-${ids.tmdbId}` : raw)) ||
      `t:${titleKey(item.title)}:${item.year || ''}`;
    if (item.type === 'series' || item._kind === 'series' || item.type === 'episode') {
      const coordinates = episodeCoordinates(item);
      // A show-level legacy row is not the same record as an explicit S1:E1
      // resume row. Keep it separate during normalization so the latter can
      // never inherit the former's coordinates/progress accidentally.
      if (!coordinates.season && !coordinates.episode) return base;
      const season = coordinates.season || 1;
      const episode = coordinates.episode || 1;
      return `${base}#s${season}e${episode}`;
    }
    return base;
  }

  /* Firebase keys cannot contain . # $ / [ ]. Keep the public history path
     stable while allowing one row per episode instead of overwriting a show. */
  function safeStorageKey(raw) {
    return String(raw == null ? '' : raw)
      .replace(/[.#$/\[\]]/g, '_')
      .slice(0, 180);
  }
  function historyKey(item) { return safeStorageKey(contentKey(item)); }

  /* Atomically merge a confirmed play into an existing history row. Legacy
     rows have no count, so their known baseline is one previous watch. */
  function nextWatchHistory(entry, payload, now) {
    const old = entry && typeof entry === 'object' && !Array.isArray(entry) ? entry : {};
    const timestamp = Number.isFinite(Number(now)) && Number(now) > 0 ? Math.floor(Number(now)) : Date.now();
    const hasHistory = Object.keys(old).length > 0;
    const rawCount = Number(old.watchCount);
    const previousCount = Number.isFinite(rawCount) && rawCount > 0
      ? Math.floor(rawCount)
      : (hasHistory ? 1 : 0);
    const legacyFirstWatchedAt = Number(old.watchedAt) > 0 ? Number(old.watchedAt) : timestamp;
    const firstWatchedAt = Number(old.firstWatchedAt) > 0 ? Number(old.firstWatchedAt) : legacyFirstWatchedAt;
    return {
      ...old,
      ...payload,
      watchedAt: timestamp,
      lastWatchedAt: timestamp,
      firstWatchedAt,
      watchCount: Math.min(1000000, previousCount + 1)
    };
  }

  function normalizeHistoryMap(raw) {
    if (!raw || typeof raw !== 'object') return {};
    const out = {};
    for (const item of dedupeHistory(Object.values(raw))) {
      const key = historyKey(item);
      if (key) out[key] = { ...item };
    }
    return out;
  }

  function contentBaseKey(item) {
    if (!item || typeof item !== 'object') return '';
    return contentKey({ ...item, type: 'movie', _kind: 'movie', season: null, episode: null });
  }

  function sameContent(a, b) {
    if (!a || !b) return false;
    const aa = itemIds(a);
    const bb = itemIds(b);
    const imdbMatch = Boolean(aa.imdbId && bb.imdbId && aa.imdbId === bb.imdbId);
    const tmdbMatch = Boolean(aa.tmdbId && bb.tmdbId && aa.tmdbId === bb.tmdbId);
    // TMDB and IMDb are aliases for the same content. A shared TMDB ID is
    // therefore enough even when one record has a stale IMDb value.
    if (imdbMatch || tmdbMatch) return true;
    // Never merge records with conflicting canonical identities merely
    // because their titles happen to match (common with remakes).
    if ((aa.imdbId && bb.imdbId) || (aa.tmdbId && bb.tmdbId)) return false;
    const ak = contentBaseKey(a);
    const bk = contentBaseKey(b);
    const aHasIdentity = Boolean(aa.rawId || aa.tmdbId);
    const bHasIdentity = Boolean(bb.rawId || bb.tmdbId);
    // When both records have explicit identities, different IDs must not be
    // merged merely because two remakes share a title and year.
    if (aHasIdentity && bHasIdentity) return Boolean(ak && bk && ak === bk);
    return Boolean(titleKey(a.title) && titleKey(a.title) === titleKey(b.title) && String(a.year || '') === String(b.year || ''));
  }

  function findHistoryEntry(history, item) {
    if (!item || typeof item !== 'object') return null;
    const values = Array.isArray(history) ? history : Object.values(history || {});
    const isSeries = item.type === 'series' || item.type === 'episode' || item._kind === 'series';
    const requested = episodeCoordinates(item);
    let candidates = values.filter((entry) => entry && sameContent(entry, item));
    if (isSeries) {
      if (requested.season || requested.episode) {
        // Partial coordinates use the same defaults as contentKey/historyKey.
        // Most importantly, never resume a different episode's progress just
        // because the requested episode has no saved row yet.
        const season = requested.season || 1;
        const episode = requested.episode || 1;
        const exact = candidates
          .filter((entry) => {
            const coordinates = episodeCoordinates(entry);
            return coordinates.season === season && coordinates.episode === episode;
          })
          .sort((a, b) => entryTimestamp(b) - entryTimestamp(a));
        return exact[0] || null;
      }
      // A show-level request may resume the latest saved episode, including a
      // legacy show-level row, but an explicit episode request never does so.
      candidates = candidates.filter((entry) => entry.type === 'series' || entry.type === 'episode' || entry._kind === 'series' || episodeCoordinates(entry).season || episodeCoordinates(entry).episode);
    }
    candidates.sort((a, b) => entryTimestamp(b) - entryTimestamp(a));
    return candidates[0] || null;
  }

  function findLatestHistoryEntry(history, item) {
    if (!item || typeof item !== 'object') return null;
    const values = Array.isArray(history) ? history : Object.values(history || {});
    const candidates = values.filter((entry) => entry && sameContent(entry, item));
    candidates.sort((a, b) => entryTimestamp(b) - entryTimestamp(a));
    return candidates[0] || null;
  }

  function releaseKey(item) {
    if (!item || typeof item !== 'object') return '';
    if (item.type === 'episode') {
      const base = contentBaseKey(item) || `t:${titleKey(item.title)}`;
      const code = String(item.episodeCode || '').trim() ||
        (positiveInt(item.season) && positiveInt(item.episode) ? `s${positiveInt(item.season)}e${positiveInt(item.episode)}` : '');
      return `${base}#${code || String(item.releaseDate || 'tba')}`;
    }
    return contentKey(item);
  }

  function entryTimestamp(it) {
    const t = Number(it && (it.lastWatchedAt ?? it.updatedAt ?? it.watchedAt ?? it.likedAt ?? it.savedAt ?? it.addedAt ?? it.ts ?? it.time ?? 0));
    return Number.isFinite(t) ? t : 0;
  }

  function dedupeHistory(items) {
    const byKey = new Map();
    for (const raw of items || []) {
      if (!raw || typeof raw !== 'object') continue;
      const key = contentKey(raw);
      if (!key) continue;
      const item = { ...raw };
      if (item.title) item.title = normalizeTitle(item.title);
      if (item.type === 'series' || item.type === 'episode' || item._kind === 'series') {
        const code = episodeCodeCoordinates(item);
        if (!positiveInt(item.season) && code.season) item.season = code.season;
        if (!positiveInt(item.episode) && code.episode) item.episode = code.episode;
      }
      const ts = entryTimestamp(item);
      const prev = byKey.get(key);
      if (!prev) { byKey.set(key, { item, ts }); continue; }
      const [newer, older] = ts >= prev.ts ? [item, prev.item] : [prev.item, item];
      const merged = { ...older, ...newer };
      for (const f of ['id', 'imdbId', 'tmdbId', 'networkId', 'networkName', 'title', 'poster', 'backdrop', 'year', 'type', 'rating', 'genres', 'synopsis', 'overview', 'season', 'episode', 'position', 'duration', 'progress', 'watchCount', 'firstWatchedAt', 'lastWatchedAt']) {
        const v = merged[f];
        if (v == null || v === '' || (Array.isArray(v) && !v.length) || (f === 'networkId' && Number(v) === 0 && Number(older[f]) > 0)) {
          if (older[f] != null && older[f] !== '') merged[f] = older[f];
          else if (newer[f] != null && newer[f] !== '') merged[f] = newer[f];
        }
      }
      // Duplicate Firebase rows may each hold a different season's watched
      // set. Union them instead of letting a sparse newer row erase history.
      const watchedEps = {};
      [older, newer].forEach((entry) => {
        Object.entries((entry && entry.watchedEps) || {}).forEach(([season, episodes]) => {
          watchedEps[season] = Array.from(new Set([...(watchedEps[season] || []), ...(Array.isArray(episodes) ? episodes : [])])).sort((a, b) => a - b);
        });
      });
      if (Object.keys(watchedEps).length) merged.watchedEps = watchedEps;
      // Aliases can represent the same canonical row. Keep the greatest
      // known count rather than adding duplicate alias rows together, and
      // retain the earliest/latest activity for an honest admin timeline.
      const counts = [older.watchCount, newer.watchCount]
        .map(Number).filter(value => Number.isFinite(value) && value > 0);
      if (counts.length) merged.watchCount = Math.max(...counts);
      const firstTimes = [older.firstWatchedAt, newer.firstWatchedAt, older.watchedAt, newer.watchedAt]
        .map(Number).filter(value => Number.isFinite(value) && value > 0);
      if (firstTimes.length) merged.firstWatchedAt = Math.min(...firstTimes);
      const lastTimes = [older.lastWatchedAt, newer.lastWatchedAt, older.watchedAt, newer.watchedAt]
        .map(Number).filter(value => Number.isFinite(value) && value > 0);
      if (lastTimes.length) merged.lastWatchedAt = Math.max(...lastTimes);
      byKey.set(key, { item: merged, ts: Math.max(ts, prev.ts) });
    }
    return Array.from(byKey.values()).sort((a, b) => b.ts - a.ts).map((e) => e.item);
  }

  function episodeIdentity(item, season, episode) {
    const ids = itemIds(item || {});
    const code = episodeCodeCoordinates(item || {});
    const s = positiveInt(season) || positiveInt(item && item.season) || code.season || 1;
    const e = positiveInt(episode) || positiveInt(item && item.episode) || code.episode || 1;
    const networkId = positiveInt(item && (item.networkId || item.network_id || item.tmdbNetworkId));
    const officialChannel = String((item && (item.officialChannel || item.networkName || item.network || item.officialNetwork)) || '').trim();
    const networkKey = networkId || titleKey(officialChannel) || 'unknown';
    const base = contentBaseKey(item || {}) || `t:${titleKey(item && item.title)}:${(item && item.year) || ''}`;
    return {
      imdbId: ids.imdbId,
      tmdbId: ids.tmdbId,
      season: s,
      episode: e,
      networkId,
      networkKey,
      officialChannel,
      base,
      key: `${base}:${s}:${e}:${networkKey}`,
      cacheKey: `${base}:${s}:${e}:${networkKey}`
    };
  }

  function youtubeCacheKey(item, season, episode) {
    if (!item) return '';
    if (item.type === 'series' || item.type === 'episode' || item._kind === 'series') {
      return episodeIdentity(item, season, episode).cacheKey;
    }
    const base = contentBaseKey(item) || `t:${titleKey(item.title)}:${item.year || ''}`;
    const networkId = positiveInt(item.networkId || item.network_id || item.tmdbNetworkId);
    const networkName = String(item.networkName || item.officialChannel || item.network || item.channel || '').trim();
    const networkKey = networkId || titleKey(networkName) || 'unknown';
    return `movie:${base}:${networkKey}`;
  }

  /* Extract explicit episode coordinates without treating years, runtimes,
     "part 2", or an episode count as an episode number. */
  function episodeCoordinatesFromTitle(raw) {
    const text = String(raw == null ? '' : raw);
    const pairs = [];
    const pairPatterns = [
      /\bS\s*0*(\d{1,2})\s*[:\-_ ]?\s*E\s*0*(\d{1,4})\b/gi,
      /\bSeason\s+0*(\d{1,2})\s*(?:,|&|\band\b)?\s*(?:Episode|Ep\.?|E)\s*0*(\d{1,4})\b/gi
    ];
    let withoutPairs = text;
    for (const re of pairPatterns) {
      let m;
      while ((m = re.exec(text))) {
        pairs.push({ season: Number(m[1]), episode: Number(m[2]) });
        withoutPairs = withoutPairs.replace(m[0], ' ');
      }
    }
    const seasons = [];
    const episodes = [];
    let m;
    const seasonRe = /\bSeason\s+0*(\d{1,2})\b/gi;
    while ((m = seasonRe.exec(withoutPairs))) seasons.push(Number(m[1]));
    const episodeRe = /\b(?:Episode|Ep\.?|E)\s*0*(\d{1,4})\b/gi;
    while ((m = episodeRe.exec(withoutPairs))) episodes.push(Number(m[1]));
    return { pairs, seasons, episodes };
  }

  function episodeMatchStatus(video, requested) {
    const s = positiveInt(requested && requested.season);
    const e = positiveInt(requested && requested.episode);
    if (!s || !e) return { status: 'unknown', coordinates: episodeCoordinatesFromTitle(video && video.title) };
    const found = episodeCoordinatesFromTitle(video && video.title);
    if (found.pairs.length) {
      const exact = found.pairs.every((p) => p.season === s && p.episode === e);
      return { status: exact ? 'match' : 'conflict', coordinates: found };
    }
    if (found.seasons.some((n) => n !== s)) return { status: 'conflict', coordinates: found };
    if (found.episodes.length) {
      const exact = found.episodes.every((n) => n === e);
      return { status: exact ? 'match' : 'conflict', coordinates: found };
    }
    return { status: 'unknown', coordinates: found };
  }

  function cleanQueryPart(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }

  function buildYouTubeQueries({ title, year, type, season, episode, language, network, channel, officialChannel } = {}) {
    const t = cleanQueryPart(title);
    if (!t) return [];
    const y = /^\d{4}$/.test(String(year || '')) ? String(year) : '';
    if ((type === 'series' || type === 'episode') && Number(season) > 0 && Number(episode) > 0) {
      const s = Number(season);
      const e = Number(episode);
      const code = `S${String(s).padStart(2, '0')}E${String(e).padStart(2, '0')}`;
      const lang = cleanQueryPart(language);
      const networkQuery = cleanQueryPart(network || officialChannel || channel);
      const suffix = networkQuery ? ` ${networkQuery}` : '';
      const queries = [`${t} Season ${s} Episode ${e}${suffix}`, `${t} ${code}${suffix}`, `${t} S${s}E${e} full episode${suffix}`];
      if (lang) queries.push(`${t} Season ${s} Episode ${e} ${lang}${suffix}`);
      queries.push(`${t} ${code} hindi${suffix}`);
      return queries;
    }
    const head = y ? `${t} ${y}` : t;
    const lang = cleanQueryPart(language);
    const networkQuery = cleanQueryPart(network || officialChannel || channel);
    const suffix = networkQuery ? ` ${networkQuery}` : '';
    const queries = [`${head} full movie${suffix}`];
    if (lang) queries.push(`${head} full movie ${lang}${suffix}`);
    queries.push(`${head} full movie hindi urdu english${suffix}`);
    queries.push(`${t} full movie ${y}${suffix}`.trim());
    return queries;
  }

  const RE_REACTION = /\b(reaction|reacts to|breakdown|easter eggs? explained|ending explained|review|honest review)\b/i;
  const RE_FULL = /\b(full movie|full film|full hd movie|watch full)\b/i;

  function isUnofficialCandidate(video) {
    if (!video || video.isShort) return true;
    const t = String(video.title || '');
    if (RE_REACTION.test(t)) return true;
    if (/\b(edit|edits|montage|recap|ending only|climax only|all parts|part \d+ of \d+ explained)\b/i.test(t)) return true;
    if (/\b(spoiler|explained in hindi|explained in urdu|story explained|movie explained)\b/i.test(t)) return true;
    if (/\b(recap|review|explained|breakdown|reaction)\b/i.test(String(video.channel || ''))) return true;
    return false;
  }

  function normalizeChannel(raw) {
    return String(raw == null ? '' : raw).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
  }

  function channelLockFrom(opts) {
    opts = opts || {};
    const networkId = positiveInt(opts.networkId || opts.network_id || opts.tmdbNetworkId);
    const names = [];
    const add = (value) => {
      const n = normalizeChannel(value);
      if (n && !names.includes(n)) names.push(n);
    };
    add(opts.officialChannel);
    add(opts.network);
    add(opts.networkName);
    add(opts.channel);
    const extra = Array.isArray(opts.allowedChannels) ? opts.allowedChannels : String(opts.allowedChannels || '').split(',');
    extra.forEach(add);
    return { networkId, names, active: Boolean(networkId || names.length) };
  }

  function channelMatchStatus(video, lock) {
    lock = lock && lock.active ? lock : channelLockFrom(lock);
    if (!lock.active) return { status: 'unrestricted' };
    const channel = normalizeChannel(video && video.channel);
    const candidateNetwork = positiveInt(video && (video.networkId || video.network_id || video.tmdbNetworkId));
    // A provider-supplied numeric ID is authoritative; a contradictory ID
    // must not be hidden by a matching channel alias. YouTube results often
    // omit that ID, in which case an allowed channel name is valid.
    if (candidateNetwork && lock.networkId) {
      return { status: candidateNetwork === lock.networkId ? 'match' : 'conflict' };
    }
    if (!channel) return { status: 'unknown' };
    if (lock.names.includes(channel)) return { status: 'match' };
    // Broadcaster YouTube channels are named "HUM TV HD", "ARY Digital
    // Official", "Geo Entertainment HD" — an EXACT string comparison missed
    // every real upload. Containment (>=4 chars, whole-word aligned) is a
    // match; a textually unrelated channel is only a soft `mismatch`, which
    // ranks lower but is still playable unless the caller explicitly requires
    // an allowlisted channel.
    const aliased = lock.names.some((name) => {
      if (!name || name.length < 4) return false;
      return ` ${channel} `.includes(` ${name} `) || ` ${name} `.includes(` ${channel} `);
    });
    if (aliased) return { status: 'match' };
    return lock.names.length ? { status: 'mismatch' } : { status: 'unknown' };
  }

  function filterYouTubeCandidates(videos, opts = {}) {
    const seen = new Set();
    const out = [];
    const lock = channelLockFrom(opts);
    const isSeries = (opts.type === 'series' || opts.type === 'episode') && positiveInt(opts.season) > 0 && positiveInt(opts.episode) > 0;
    for (const v of videos || []) {
      if (!v || !v.videoId || seen.has(v.videoId)) continue;
      seen.add(v.videoId);
      if (opts.strict !== false && isUnofficialCandidate(v)) continue;
      if (isSeries) {
        const ep = episodeMatchStatus(v, opts);
        // A conflicting number is never an alternate result, even when the
        // caller disables spam filtering. Unknown titles can only be used in
        // non-strict mode; strict episode mode requires an exact coordinate.
        if (ep.status === 'conflict') continue;
        if (opts.requireExactEpisode && ep.status !== 'match') continue;
      }
      if (lock.active) {
        const ch = channelMatchStatus(v, lock);
        // `conflict` is an authoritative network-ID contradiction: always out.
        // A textually different channel name is only excluded when the caller
        // supplies an explicit allowlist (requireChannelMatch).
        if (ch.status === 'conflict') continue;
        if (opts.requireChannelMatch && ch.status !== 'match') continue;
      }
      out.push(v);
    }
    return out;
  }

  function parseViewsCount(raw) {
    const s = String(raw == null ? '' : raw).trim();
    if (!s) return 0;
    const m = s.replace(/,/g, '').match(/([\d.]+)\s*([KMB])?/i);
    if (!m) return 0;
    let n = parseFloat(m[1]);
    if (!Number.isFinite(n)) return 0;
    const u = (m[2] || '').toUpperCase();
    if (u === 'K') n *= 1e3;
    else if (u === 'M') n *= 1e6;
    else if (u === 'B') n *= 1e9;
    return Math.round(n);
  }

  function scoreYouTubeCandidate(video, opts = {}) {
    if (!video || !video.videoId) return -Infinity;
    let score = 0;
    const t = String(video.title || '');
    const secs = Number(video.durationSec) || 0;
    if ((opts.type === 'series' || opts.type === 'episode') && positiveInt(opts.season) > 0 && positiveInt(opts.episode) > 0) {
      const s = Number(opts.season);
      const e = Number(opts.episode);
      const code = `S${String(s).padStart(2, '0')}E${String(e).padStart(2, '0')}`;
      if (t.toUpperCase().includes(code)) score += 60;
      if (new RegExp(`season\\s*${s}\\b`, 'i').test(t) && new RegExp(`episode\\s*${e}\\b`, 'i').test(t)) score += 55;
      else if (new RegExp(`episode\\s*${e}\\b`, 'i').test(t)) score += 40;
      const ep = episodeMatchStatus(video, opts);
      if (ep.status === 'match') score += 80;
      else if (ep.status === 'conflict') score -= 1000;
      if (secs >= 1800) score += 26;
      else if (secs >= 1200) score += 18;
      else if (secs > 0 && secs < 600) score -= 30;
    } else {
      if (RE_FULL.test(t)) score += 45;
      if (secs >= 3600) score += 30;
      else if (secs >= 1800) score += 12;
      else if (secs > 0 && secs < 600) score -= 25;
    }
    const lock = channelLockFrom(opts);
    if (lock.active) {
      const ch = channelMatchStatus(video, lock);
      if (ch.status === 'match') score += 35;
      // A different uploader is a ranking penalty, not a rejection: the exact
      // episode coordinate above still guarantees the right episode.
      else if (ch.status === 'mismatch') score -= 12;
      else if (ch.status === 'conflict') score -= 500;
    }
    if (/official/i.test(String(video.channel || '') + ' ' + t)) score += 8;
    const vc = Number(video.viewsCount) || parseViewsCount(video.views);
    if (vc > 0) score += Math.min(20, Math.log10(vc + 1) * 3);
    if (isUnofficialCandidate(video)) score -= 100;
    return score;
  }

  function rankYouTubeCandidates(videos, opts = {}) {
    return filterYouTubeCandidates(videos, opts)
      .map((v) => ({ v, s: scoreYouTubeCandidate(v, opts) }))
      .sort((a, b) => b.s - a.s)
      .map((x) => x.v);
  }

  function extractYouTubeId(raw) {
    const s = String(raw == null ? '' : raw).trim();
    if (/^[a-zA-Z0-9_-]{11}$/.test(s)) return s;
    const m = s.match(/(?:youtube(?:-nocookie)?\.com\/(?:watch\?[^#]*v=|shorts\/|embed\/|live\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/i);
    return m ? m[1] : '';
  }

  /* Build navigation from provider-supplied season metadata only. In
     particular, number_of_seasons is never used to invent a 10-episode season. */
  function buildEpisodeCatalog(detail) {
    const rawSeasons = detail && Array.isArray(detail.seasons) ? detail.seasons : [];
    const seasons = [];
    const videos = [];
    for (const raw of rawSeasons) {
      const season = positiveInt(raw && (raw.season_number || raw.season));
      const count = positiveInt(raw && (raw.episode_count || raw.episodeCount));
      if (!season) continue;
      const supplied = Array.isArray(raw && raw.episodes) ? raw.episodes : [];
      if (!count && !supplied.length) {
        seasons.push({
          season,
          name: String((raw && raw.name) || `Season ${season}`),
          episodeCount: 0,
          airDate: String((raw && raw.air_date) || '').trim() || null,
          episodes: []
        });
        continue;
      }
      const episodes = supplied.length
        ? supplied.map((ep, i) => ({
            season,
            episode: positiveInt(ep && (ep.episode_number || ep.episode)) || i + 1,
            name: String((ep && ep.name) || '').trim(),
            airDate: String((ep && ep.air_date) || '').trim() || null
          })).filter((ep) => ep.episode > 0)
        : Array.from({ length: count }, (_, i) => ({ season, episode: i + 1, name: '', airDate: null }));
      if (!episodes.length) continue;
      episodes.sort((a, b) => a.episode - b.episode);
      seasons.push({
        season,
        name: String((raw && raw.name) || `Season ${season}`),
        episodeCount: episodes.length,
        airDate: String((raw && raw.air_date) || '').trim() || null,
        episodes
      });
      videos.push(...episodes);
    }
    seasons.sort((a, b) => a.season - b.season);
    return { seasons, videos };
  }

  function nextEpisodeCoordinate(catalog, current, delta) {
    const seasons = catalog && Array.isArray(catalog.seasons) ? catalog.seasons : [];
    const flat = [];
    seasons.forEach((s) => (s.episodes || []).forEach((ep) => flat.push({ season: s.season, episode: ep.episode })));
    flat.sort((a, b) => a.season - b.season || a.episode - b.episode);
    const idx = flat.findIndex((ep) => ep.season === Number(current && current.season) && ep.episode === Number(current && current.episode));
    if (idx < 0) return null;
    const next = flat[idx + Number(delta || 0)];
    return next ? { season: next.season, episode: next.episode } : null;
  }

  function streamFixKey(report) {
    if (!report) return '';
    const id = String(report.originalId || report.id || '').trim();
    if (!id) return '';
    const code = episodeCodeCoordinates(report);
    const hasOriginalCoordinates = Boolean(positiveInt(report.originalSeason) || positiveInt(report.originalEpisode));
    const season = hasOriginalCoordinates
      ? positiveInt(report.originalSeason) || code.season || 1
      : positiveInt(report.season) || code.season || 1;
    const episode = hasOriginalCoordinates
      ? positiveInt(report.originalEpisode) || code.episode || 1
      : positiveInt(report.episode) || code.episode || 1;
    const isSeries = report.type === 'series' || report.type === 'episode' || report._kind === 'series' ||
      report.season || report.episode || report.originalSeason || report.originalEpisode || code.season || code.episode;
    return safeStorageKey(isSeries ? `${id}:${season}:${episode}` : id);
  }

  function chooseCanonicalFix(report, candidates) {
    const wanted = titleKey(report && report.title);
    if (!wanted) return null;
    const isSeries = !!(report && (report.type === 'series' || report.type === 'episode' || report.season || report.episode));
    const type = isSeries ? 'series' : 'movie';
    const exact = (candidates || []).filter((c) => c && titleKey(c.title) === wanted &&
      (c.type === type || (isSeries && c.type === 'episode')) &&
      (c.tmdbId || /^tt\d{5,12}$/i.test(c.imdbId || c.id || '')));
    // Multiple exact titles can be remakes or duplicate provider records.
    // Returning the first/highest TMDB id would silently choose the wrong
    // content, so ambiguous reports remain for an Admin to review.
    return exact.length === 1 ? exact[0] : null;
  }

  function applyStreamFix(item, fixes) {
    if (!item || !Array.isArray(fixes) || !fixes.length) return item;
    const original = itemIds(item);
    const originalIds = new Set([
      item.id, item.imdbId, original.rawId, original.imdbId,
      item.tmdbId ? `tmdb-${item.tmdbId}` : '',
      item.tmdbId ? `tmdb-tv-${item.tmdbId}` : '',
      item.tmdbId ? String(item.tmdbId) : '',
      original.tmdbId ? `tmdb-${original.tmdbId}` : '',
      original.tmdbId ? `tmdb-tv-${original.tmdbId}` : '',
      original.tmdbId ? String(original.tmdbId) : ''
    ].filter(Boolean).map((value) => String(value).trim().toLowerCase()));
    const code = episodeCodeCoordinates(item);
    const season = positiveInt(item.season) || code.season || 1;
    const episode = positiveInt(item.episode) || code.episode || 1;
    const fix = fixes.find((f) => {
      if (!f || (f.status && f.status !== 'active')) return false;
      const fixIds = [f.originalId, f.originalImdbId,
        f.originalTmdbId ? `tmdb-${f.originalTmdbId}` : '',
        f.originalTmdbId ? `tmdb-tv-${f.originalTmdbId}` : '',
        f.originalTmdbId ? String(f.originalTmdbId) : ''
      ].filter(Boolean).map((value) => String(value).trim().toLowerCase());
      return fixIds.some((id) => originalIds.has(id)) &&
        (!f.originalSeason || Number(f.originalSeason) === season) &&
        (!f.originalEpisode || Number(f.originalEpisode) === episode);
    });
    if (!fix) return item;
    const ids = itemIds(fix);
    const fixCode = episodeCodeCoordinates(fix);
    const hasOriginalFixCoordinates = Boolean(positiveInt(fix.originalSeason) || positiveInt(fix.originalEpisode));
    const targetSeason = hasOriginalFixCoordinates
      ? positiveInt(fix.originalSeason) || fixCode.season || season
      : positiveInt(fix.season) || fixCode.season || season;
    const targetEpisode = hasOriginalFixCoordinates
      ? positiveInt(fix.originalEpisode) || fixCode.episode || episode
      : positiveInt(fix.episode) || fixCode.episode || episode;
    const canonicalId = ids.imdbId || (ids.tmdbId ? `tmdb-${ids.tmdbId}` : String(fix.id || item.id));
    return {
      ...item,
      ...fix,
      id: canonicalId,
      // The fix is an explicit replacement for the wrong identity. Do not
      // carry the old IMDb/TMDB ID forward when the canonical candidate does
      // not have one (TMDB search results commonly omit IMDb IDs).
      imdbId: ids.imdbId || '',
      tmdbId: ids.tmdbId || null,
      title: fix.title || item.title,
      type: fix.type || item.type,
      season: targetSeason,
      episode: targetEpisode,
      streamFixed: true,
      streamFixReport: fix.reportId || ''
    };
  }

  const api = {
    normalizeTitle,
    titleKey,
    cleanRating,
    hasRating,
    contentKey,
    dedupeHistory,
    safeStorageKey,
    historyKey,
    nextWatchHistory,
    normalizeHistoryMap,
    contentBaseKey,
    sameContent,
    findHistoryEntry,
    findLatestHistoryEntry,
    releaseKey,
    episodeCodeCoordinates,
    episodeCoordinates,
    episodeIdentity,
    youtubeCacheKey,
    episodeCoordinatesFromTitle,
    episodeMatchStatus,
    buildYouTubeQueries,
    isUnofficialCandidate,
    normalizeChannel,
    channelLockFrom,
    channelMatchStatus,
    filterYouTubeCandidates,
    parseViewsCount,
    scoreYouTubeCandidate,
    rankYouTubeCandidates,
    extractYouTubeId,
    buildEpisodeCatalog,
    nextEpisodeCoordinate,
    streamFixKey,
    chooseCanonicalFix,
    applyStreamFix
  };

  root.MXPlayerCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
