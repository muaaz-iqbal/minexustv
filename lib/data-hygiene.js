/**
 * MINEXUS CINEMA — Global Data Hygiene (pure, zero DOM deps)
 * ---------------------------------------------------------------------------
 * Single source of truth for the dedupe / normalization rules the brief asks
 * for. The browser client mirrors these exact functions inline in index.html
 * (same pattern as lib/calendar.js <-> js/calendar-ui.js), and the server
 * endpoints import this module directly:
 *
 *   - contentKey()        unique key for Continue Watching / Watch History:
 *                         content id + (season, episode for series)
 *   - dedupeHistory()     keep the LATEST timestamp per contentKey
 *   - normalizeTitle()    casing / hyphen / whitespace cleanup
 *   - titleKey()          fuzzy identity key (for split duplicate entries)
 *   - cleanRating()       hide empty/fake ratings instead of blank badges
 *   - dedupeSongs()       Music track dedupe (id / videoId / title+artist)
 *   - normalizeHandle()   Leaderboard display-name cleanup
 *   - classifyMedia()     Official Trailer / Teaser / Clip / Interview /
 *                         Concept / Short / Live badges + spam filter
 *   - actorNewsKind()     strict Cast News vs Interviews vs Trailers split
 *   - buildYouTubeQueries() / filterYouTubeCandidates() / scoreYouTubeCandidate()
 *                         the MINEXUS YT (YouTube Auto) server search brain
 *   - cleanAyatTranslation()  stray-quote / duplicated-word cleanup for the
 *                         Islamic feed (Urdu/English editions only; the
 *                         Arabic text is never word-deduped)
 *   - strictReleasePill() date/status truthfulness for cards (future titles
 *                         can NEVER render as "Released")
 *   - resolveAllowGuestPlayback() / shouldBlockPlayback()
 *                         account-required-to-watch gate: RTDB
 *                         app_config/guest_playback === true is the ONLY way
 *                         guests may play (unset = account required);
 *                         signed-in users are never blocked
 *   - mediaNearKey() / dedupeMediaItems()
 *                         near-identical YouTube upload dedupe for Media
 *   - clusterSearchTerms() / searchTermsNear()
 *                         Admin search typo/prefix clustering (ava~avatar)
 *   - findDuplicateTitleKeys()  Admin duplicate-row flags
 *   - burstUidsFromEvents()     bot/burst uid detection for Admin totals
 *   - WATCH_FUNNEL_STAGES       start/play_ok/p25/p50/p90/complete funnel
 */

const SMALL_WORDS = new Set([
  'a', 'an', 'the', 'of', 'on', 'in', 'at', 'to', 'for', 'and', 'or', 'but',
  'with', 'by', 'from', 'as', 'is', 'el', 'la', 'le', 'de', 'da', 'di', 'du'
]);

function isAllCapsWord(w) {
  const letters = w.replace(/[^A-Za-z]/g, '');
  return letters.length > 1 && letters === letters.toUpperCase() && letters !== letters.toLowerCase();
}

/**
 * Normalizes a title for DISPLAY:
 *  - trims + collapses whitespace, fixes "word -word" -> "word - word"
 *  - if the whole title is shouting in ALL CAPS (the classic provider bug,
 *    e.g. "THE FURTHER MIS-ADVENTURES OF CLIFF BOOTH"), re-cases it to
 *    Title Case with small words lower-cased and hyphenated parts each
 *    capitalised ("The Further Mis-Adventures of Cliff Booth")
 *  - already-mixed-case titles are left untouched (authoritative TMDB /
 *    Cinemeta casing wins over guessing)
 */
// Whole-title acronyms whose correct display form is ALL CAPS even when a
// provider sends them title-cased ("Rrr" -> "RRR", "RRR" -> "RRR" — the
// re-caser previously mangled the world's most famous acronym title).
const ACRONYM_TITLES = new Set(['rrr']);

/** Stray provider punctuation cleanup (runs before any casing logic, so it
 *  applies to mixed-case titles too): a title wrapped in markdown bold
 *  ("**Title**") loses both markers, runs of asterisks collapse to the one
 *  legitimate marketing asterisk ("Thunderbolts**" -> "Thunderbolts*"),
 *  leading stray asterisks are dropped, and doubled trailing !/? collapse. */
function collapseStrayTitlePunctuation(raw) {
  let t = raw;
  if (/^\*\*[^*]+\*\*$/.test(t)) t = t.replace(/^\*\*/, '').replace(/\*\*$/, '').trim();
  t = t.replace(/\*{2,}/g, '*');
  t = t.replace(/^\*+\s*/, '');
  t = t.replace(/([!?])\1+$/g, '$1');
  return t.trim();
}

export function normalizeTitle(raw) {
  let t = collapseStrayTitlePunctuation(String(raw == null ? '' : raw)
    .replace(/\s+/g, ' ')
    .replace(/\s+-\s*/g, ' - ')
    .replace(/\s+([:,.!?;…])/g, '$1')
    .trim());
  if (!t) return t;
  // Single-token acronym titles are ALL CAPS in either provider casing.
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
  return t
    .split(' ')
    .map((word, i) => {
      if (word === '-') return word;
      return word
        .split('-')
        .map((part, j) => {
          const clean = part.replace(/[^A-Za-z0-9]/g, '');
          if (!clean) return part;
          const lower = part.toLowerCase();
          if (i > 0 && j === 0 && SMALL_WORDS.has(clean.toLowerCase())) return lower;
          // Preserve genuine short acronyms ("II", "3D", "HD") in caps — but
          // never ordinary 2-3 letter words like THE / MIS / PART.
          if (['II', 'III', 'IV', '3D', 'HD', 'TV', 'USA', 'UK', 'MX'].includes(part)) return part;
          if (/^[A-Z0-9]{2}$/.test(part) && /\d/.test(part)) return part;
          // Vowel-less ALL-CAPS tokens are acronyms, not words ("RRR") —
          // title-casing them ("Rrr") is the reported bug. Ordinary caps
          // words (THE/MIS/PART/DUNE) contain a vowel and still re-case.
          if (ACRONYM_TITLES.has(clean.toLowerCase())) {
            return part.replace(clean, clean.toUpperCase());
          }
          if (/^[A-Z0-9]{2,5}$/.test(clean) && !/[AEIOU]/.test(clean) && part === part.toUpperCase()) return part;
          return lower.charAt(0).toUpperCase() + lower.slice(1);
        })
        .join('-');
    })
    .join(' ');
}

/**
 * Fuzzy identity key for "same title" comparisons: case/punctuation/hyphen
 * insensitive, so "Eshref Tek", "ESHREF-TEK" and "Eshref  Tek" collapse to
 * one entry. Used to heal split duplicate rows.
 */
export function titleKey(raw) {
  return String(raw == null ? '' : raw)
    .toLowerCase()
    .replace(/['’"]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Returns a clean display rating ("8.6") or '' when there is NO real rating.
 *  Empty badges must be hidden by the UI — never a blank slot, never a
 *  fabricated default like "8.0". Strings that are not numeric yield ''. */
export function cleanRating(raw) {
  if (raw == null || raw === '') return '';
  const n = typeof raw === 'number' ? raw : parseFloat(String(raw).replace(/[^0-9.]/g, ''));
  if (!Number.isFinite(n) || n <= 0 || n > 10) return '';
  return n.toFixed(1);
}

export function hasRating(raw) {
  return cleanRating(raw) !== '';
}

function entryTimestamp(it) {
  const t = Number(
    it && (it.updatedAt ?? it.watchedAt ?? it.likedAt ?? it.savedAt ?? it.addedAt ?? it.ts ?? it.time ?? 0)
  );
  return Number.isFinite(t) ? t : 0;
}

/**
 * Unique content key for history-like collections.
 * Movies: the IMDb id when real, otherwise the tmdb- id, otherwise a
 * title+year key. Series: id + season/episode so every episode is its own
 * Continue Watching entry, while re-watching the same episode collapses.
 */
export function contentKey(item) {
  if (!item || typeof item !== 'object') return '';
  const id = String(item.imdbId || item.id || '').trim();
  const tmdb = item.tmdbId ? `tmdb-${item.tmdbId}` : '';
  const base = /^tt\d{5,12}$/i.test(id) ? id : id || tmdb || `t:${titleKey(item.title)}:${item.year || ''}`;
  if (item.type === 'series' || item._kind === 'series') {
    const s = Number(item.season) || 1;
    const e = Number(item.episode) || 1;
    return `${base}#s${s}e${e}`;
  }
  return base;
}

/**
 * Deduplicates a history/watchlist/liked array by contentKey(), keeping the
 * entry with the LATEST timestamp and back-filling empty fields (poster,
 * title, year) from older duplicates so a fresher-but-sparser record never
 * loses its artwork. Output is sorted newest-first.
 */
export function dedupeHistory(items) {
  const byKey = new Map();
  for (const raw of items || []) {
    if (!raw || typeof raw !== 'object') continue;
    const key = contentKey(raw);
    if (!key) continue;
    const item = { ...raw };
    if (item.title) item.title = normalizeTitle(item.title);
    const ts = entryTimestamp(item);
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, { item, ts });
      continue;
    }
    const [newer, older] = ts >= prev.ts ? [item, prev.item] : [prev.item, item];
    const merged = { ...older, ...newer };
    for (const f of ['id', 'imdbId', 'tmdbId', 'title', 'poster', 'backdrop', 'year', 'type', 'rating', 'genres', 'synopsis', 'overview']) {
      const v = merged[f];
      if (v == null || v === '' || (Array.isArray(v) && !v.length)) {
        if (older[f] != null && older[f] !== '') merged[f] = older[f];
        else if (newer[f] != null && newer[f] !== '') merged[f] = newer[f];
      }
    }
    byKey.set(key, { item: merged, ts: Math.max(ts, prev.ts) });
  }
  return Array.from(byKey.values())
    .sort((a, b) => b.ts - a.ts)
    .map((e) => e.item);
}

/** Dedupe by object-map values (Firebase `history/{id}` style) -> array. */
export function dedupeHistoryMap(map) {
  if (!map || typeof map !== 'object') return [];
  return dedupeHistory(Object.values(map));
}

/**
 * Music dedupe: same track arriving from JioSaavn + YouTube mirrors often
 * carries different ids. Key order: explicit id, then videoId, then
 * normalized "title|primary artist". First occurrence wins (search order
 * is the best-ranked order); later copies only back-fill missing art/audio.
 */
export function songKey(song) {
  if (!song || typeof song !== 'object') return '';
  if (song.id) return `id:${String(song.id).trim().toLowerCase()}`;
  if (song.videoId) return `yt:${String(song.videoId).trim().toLowerCase()}`;
  const artist = titleKey(String(song.artist || '').split(',')[0]);
  return `t:${titleKey(song.title)}|${artist}`;
}

export function dedupeSongs(songs) {
  const byKey = new Map();
  const out = [];
  for (const raw of songs || []) {
    if (!raw || typeof raw !== 'object') continue;
    const key = songKey(raw);
    if (!key || key === 't:|') continue;
    const idx = byKey.get(key);
    if (idx === undefined) {
      byKey.set(key, out.length);
      out.push({ ...raw });
    } else {
      const prev = out[idx];
      for (const f of ['image', 'audioUrl', 'videoId', 'artist', 'album', 'durationText']) {
        if ((prev[f] == null || prev[f] === '') && raw[f]) prev[f] = raw[f];
      }
    }
  }
  return out;
}

/** Leaderboard handle cleanup: trim, collapse whitespace, drop a leading
 *  "@", and fall back to the email local-part when that is all we have. */
export function normalizeHandle(name, email) {
  let h = String(name == null ? '' : name).trim().replace(/\s+/g, ' ');
  h = h.replace(/^@+/, '').trim();
  if (!h || /^member$/i.test(h)) {
    const local = String(email || '').split('@')[0].trim();
    if (local) h = local.replace(/[._-]+/g, ' ').trim();
  }
  return h || 'Member';
}

/* ---------------------------------------------------------------------------
 * Media classification (Media tab + Actors News + YouTube Auto server)
 * ------------------------------------------------------------------------- */

const RE_TEASER = /\b(teaser|first look|firstlook|promo)\b/i;
const RE_TRAILER = /\b(official trailer|trailer|theatrical trailer)\b/i;
const RE_INTERVIEW = /\b(interview|press conference|behind the scenes|making of|bts|q&a|red carpet|chat with|conversation|podcast)\b/i;
const RE_CONCEPT = /\b(concept trailer|fan made|fanmade|unofficial trailer|trailer concept|what if trailer|imagined trailer)\b/i;
const RE_REACTION = /\b(reaction|reacts to|breakdown|easter eggs? explained|ending explained|review|honest review|watching trailer)\b/i;
const RE_DUBBED_SPAM = /\b(hindi dubbed|urdu dubbed|hollywood hindi dubbed|south hindi dubbed|250mb|480p|720p download|watch online free download|full movie download)\b/i;
const RE_FULL = /\b(full movie|full film|full hd movie|watch full)\b/i;
const RE_CLIP = /\b(clip|scene|song|ost|soundtrack|status|whatsapp status)\b/i;
const RE_LIVE = /\b(live|livestream|lunching now|streaming now)\b/i;

/** Classifies a YouTube video into a display badge. Pure title heuristics,
 *  mirroring what a human moderator would tag. */
export function classifyMediaType(video) {
  if (!video) return 'Clip';
  if (video.isShort) return 'Short';
  const t = String(video.title || '');
  if (RE_CONCEPT.test(t)) return 'Concept';
  if (RE_INTERVIEW.test(t)) return 'Interview';
  if (RE_TEASER.test(t) && !RE_TRAILER.test(t)) return 'Teaser';
  if (RE_TRAILER.test(t)) return /official/i.test(t) ? 'Official Trailer' : 'Trailer';
  if (RE_LIVE.test(t)) return 'Live';
  if (RE_FULL.test(t)) return 'Full Movie';
  if (RE_CLIP.test(t)) return 'Clip';
  return 'Clip';
}

/** Spammy/unofficial uploads filtered out of curated rows (Entertainment
 *  News, Actors feeds, default YouTube Auto results): reactions, reviews,
 *  dubbed-download bait and concept trailers. Explicit search results can
 *  opt out with { strict:false }. */
export function isSpammyMedia(video) {
  const t = String((video && video.title) || '');
  if (!t) return true;
  if (RE_CONCEPT.test(t)) return true;
  if (RE_REACTION.test(t)) return true;
  if (RE_DUBBED_SPAM.test(t)) return true;
  return false;
}

export function filterMediaVideos(videos, { strict = true } = {}) {
  const seen = new Set();
  const out = [];
  for (const v of videos || []) {
    if (!v || !v.videoId || seen.has(v.videoId)) continue;
    seen.add(v.videoId);
    if (strict && isSpammyMedia(v)) continue;
    out.push(v);
  }
  return out;
}

/**
 * Strict Actors-Hub grouping. A video belongs to exactly one bucket, decided
 * by its own title — trailers can never leak into Interviews (the reported
 * bug) and the same videoId can never render twice across groups
 * (the caller keeps a global seen-set; this helper only classifies).
 * Returns 'cast' | 'interviews' | 'trailers' | null (drop).
 */
export function actorNewsKind(video) {
  if (!video || !video.videoId || video.isShort) return null;
  const t = String(video.title || '');
  // Bucket strictly by the video's OWN title: concept/fan and spammy
  // uploads are dropped first, then TRAILER words win over interview
  // words — so a trailer can never appear under Interviews (the reported
  // bug), and reaction/breakdown bait never reaches Cast either.
  if (RE_CONCEPT.test(t)) return null;
  if (RE_TRAILER.test(t) || RE_TEASER.test(t)) return 'trailers';
  if (isSpammyMedia(video)) return null;
  if (RE_INTERVIEW.test(t)) return 'interviews';
  return 'cast';
}

/* ---------------------------------------------------------------------------
 * Media near-duplicate dedupe (Media tab feed)
 * ------------------------------------------------------------------------- */

/** Normalized near-duplicate key for a video title: uploadag suffixes and
 *  quality/channel decoration removed, so re-uploads of the same clip
 *  ("Spaceballs | Official Trailer HD", "SPACEBALLS trailer 4K") collide. */
export function mediaNearKey(title) {
  let t = String(title || '').toLowerCase().split('|')[0];
  t = t.replace(/\b(official|unofficial|trailer|teaser|video|hd|4k|8k|2160p|1080p|720p|480p|lyrics?|lyrical|full\s*audio|audio|song)\b/g, ' ');
  return t.replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function mediaCoarseKind(v) {
  if (!v) return 'other';
  if (v.isShort) return 'short';
  const b = classifyMediaType(v);
  if (b === 'Interview') return 'interview';
  if (/\bTrailer\b/.test(b) || b === 'Teaser') return 'trailer';
  return 'other';
}

/** Dedupes a feed list by videoId AND by near-identical upload (same kind +
 *  normalized title), keeping the first occurrence. Used by the Media tab
 *  rows/search so the same upload never renders twice. NOT used for
 *  MINEXUS YT candidates, where alternates are needed for auto-retry. */
export function dedupeMediaItems(items) {
  const seenId = new Set();
  const seenKey = new Set();
  const out = [];
  for (const v of items || []) {
    if (!v || !v.videoId || seenId.has(v.videoId)) continue;
    const kind = mediaCoarseKind(v);
    const nk = mediaNearKey(v.title);
    const key = nk.length > 2 ? `${kind}::${nk}` : '';
    if (key && seenKey.has(key)) continue;
    seenId.add(v.videoId);
    if (key) seenKey.add(key);
    out.push(v);
  }
  return out;
}

/* ---------------------------------------------------------------------------
 * Admin analytics helpers (mirrored inline in admin.html)
 * ------------------------------------------------------------------------- */

export const WATCH_FUNNEL_STAGES = ['start', 'play_ok', 'p25', 'p50', 'p90', 'complete'];

function levenshtein(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

/** Typo/prefix closeness for search-term clustering: "ava" ~ "avata" ~
 *  "avatar" merge via prefix growth (<=3 chars) or small edit distance. */
export function searchTermsNear(a, b) {
  a = String(a || ''); b = String(b || '');
  if (!a || !b) return false;
  if (a === b) return true;
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  if (shorter.length >= 3 && longer.startsWith(shorter) && longer.length - shorter.length <= 3) return true;
  if (Math.min(a.length, b.length) >= 4) {
    const maxDist = Math.max(a.length, b.length) >= 8 ? 2 : 1;
    if (levenshtein(a, b) <= maxDist) return true;
  }
  return false;
}

/** Clusters a {term: count} map into typo/prefix groups:
 *  [{ term (busiest variant), total, variants: [{term, count}] }] desc. */
export function clusterSearchTerms(counts) {
  const byNorm = new Map();
  for (const [rawTerm, rawCount] of Object.entries(counts || {})) {
    const term = String(rawTerm || '').toLowerCase().replace(/\s+/g, ' ').trim();
    const count = Number(rawCount) || 0;
    if (!term || !count) continue;
    byNorm.set(term, (byNorm.get(term) || 0) + count);
  }
  const list = Array.from(byNorm.entries())
    .map(([term, count]) => ({ term, count }))
    .sort((x, y) => y.count - x.count);
  const clusters = [];
  for (const e of list) {
    let placed = null;
    for (const c of clusters) {
      if (searchTermsNear(c.term, e.term)) { placed = c; break; }
    }
    if (placed) {
      placed.total += e.count;
      placed.variants.push(e);
    } else {
      clusters.push({ term: e.term, total: e.count, variants: [e] });
    }
  }
  return clusters.sort((x, y) => y.total - x.total);
}

export function duplicateTitleKey(title) {
  return normalizeTitle(title).toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Keys of normalized titles appearing more than once — used by Admin to
 *  flag probable duplicate rows (same title under different ids). */
export function findDuplicateTitleKeys(entries) {
  const counts = new Map();
  for (const e of entries || []) {
    const k = duplicateTitleKey(e && e.title);
    if (!k) continue;
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const dup = new Set();
  counts.forEach((c, k) => { if (c > 1) dup.add(k); });
  return dup;
}

/** Uids whose event rate exceeds `threshold` events inside any `windowMs`
 *  sliding window — bot/burst traffic the Admin dashboard excludes from
 *  headline totals (still counted separately as "filtered"). */
export function burstUidsFromEvents(events, { windowMs = 60000, threshold = 60 } = {}) {
  const byUid = new Map();
  for (const ev of events || []) {
    if (!ev || !ev.uid || typeof ev.ts !== 'number') continue;
    if (!byUid.has(ev.uid)) byUid.set(ev.uid, []);
    byUid.get(ev.uid).push(ev.ts);
  }
  const bad = new Set();
  byUid.forEach((stamps, uid) => {
    stamps.sort((x, y) => x - y);
    let j = 0;
    for (let i = 0; i < stamps.length; i++) {
      while (stamps[i] - stamps[j] > windowMs) j++;
      if (i - j + 1 > threshold) { bad.add(uid); break; }
    }
  });
  return bad;
}

/* ---------------------------------------------------------------------------
 * MINEXUS YT — YouTube Auto server query building + candidate ranking
 * ------------------------------------------------------------------------- */

function cleanQueryPart(s) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
}

/**
 * Builds the exact YouTube search queries for the YouTube Auto server.
 * Movies: "{title} {year} full movie" first, then language/dub fallbacks.
 * Series episodes: "{series} Season {s} Episode {e}" + "S{ss}E{ee}" forms.
 * Returns an ordered query list (most-exact first).
 */
export function buildYouTubeQueries({ title, year, type, season, episode, language } = {}) {
  const t = cleanQueryPart(title);
  if (!t) return [];
  const y = /^\d{4}$/.test(String(year || '')) ? String(year) : '';
  if (type === 'series' && Number(season) > 0 && Number(episode) > 0) {
    const s = Number(season);
    const e = Number(episode);
    const code = `S${String(s).padStart(2, '0')}E${String(e).padStart(2, '0')}`;
    const lang = cleanQueryPart(language);
    const queries = [
      `${t} Season ${s} Episode ${e}`,
      `${t} ${code}`,
      `${t} S${s}E${e} full episode`
    ];
    if (lang) queries.push(`${t} Season ${s} Episode ${e} ${lang}`);
    queries.push(`${t} ${code} hindi`);
    return queries;
  }
  const head = y ? `${t} ${y}` : t;
  const lang = cleanQueryPart(language);
  const queries = [`${head} full movie`];
  if (lang) queries.push(`${head} full movie ${lang}`);
  queries.push(`${head} full movie hindi urdu english`);
  queries.push(`${t} full movie ${y}`.trim());
  return queries;
}

/** Titles that must never be auto-played as "the full episode/movie":
 *  shorts, edits, reactions, reviews, recaps, endings-only uploads. */
export function isUnofficialCandidate(video) {
  if (!video) return true;
  if (video.isShort) return true;
  const t = String(video.title || '');
  if (RE_REACTION.test(t)) return true;
  if (/\b(edit|edits|montage|recap|ending only|climax only|all parts|part \d+ of \d+ explained)\b/i.test(t)) return true;
  if (/\b(spoiler|explained in hindi|explained in urdu|story explained|movie explained)\b/i.test(t)) return true;
  // Channel-level check: recap/review channels ("Kahani Recap PK", "Movie
  // Explained", ...) upload few-minute summaries whose TITLES often look
  // like the real episode ("Drama Episode 1 watch now") — the channel name
  // is what gives them away.
  if (/\b(recap|review|explained|breakdown|reaction)\b/i.test(String(video.channel || ''))) return true;
  return false;
}

export function filterYouTubeCandidates(videos, { strict = true } = {}) {
  const seen = new Set();
  const out = [];
  for (const v of videos || []) {
    if (!v || !v.videoId || seen.has(v.videoId)) continue;
    seen.add(v.videoId);
    if (strict && isUnofficialCandidate(v)) continue;
    out.push(v);
  }
  return out;
}

/**
 * Scores a candidate for auto-play: longer = more likely the real full
 * upload for movies; exact SxxExx / "Season N Episode M" mentions win for
 * series episodes; official-sounding channels and full-length durations
 * add a small bonus. Higher is better. Pure + deterministic for tests.
 */
export function parseViewsCount(raw) {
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

export function scoreYouTubeCandidate(video, { type, season, episode } = {}) {
  if (!video || !video.videoId) return -Infinity;
  let score = 0;
  const t = String(video.title || '');
  const secs = Number(video.durationSec) || 0;
  if (type === 'series' && Number(season) > 0 && Number(episode) > 0) {
    const s = Number(season);
    const e = Number(episode);
    const code = `S${String(s).padStart(2, '0')}E${String(e).padStart(2, '0')}`;
    if (t.toUpperCase().includes(code)) score += 60;
    if (new RegExp(`season\\s*${s}\\b`, 'i').test(t) && new RegExp(`episode\\s*${e}\\b`, 'i').test(t)) score += 55;
    else if (new RegExp(`episode\\s*${e}\\b`, 'i').test(t)) score += 40; // "Episode 4" without the word Season
    if (secs >= 1800) score += 26; // full-episode length (~30m+)
    else if (secs >= 1200) score += 18; // real episode length (~20m+)
    else if (secs > 0 && secs < 600) score -= 30; // clip/recap masquerading as the episode
  } else {
    if (RE_FULL.test(t)) score += 45;
    if (secs >= 3600) score += 30; // feature-length
    else if (secs >= 1800) score += 12;
    else if (secs > 0 && secs < 600) score -= 25; // trailer-length
  }
  if (/official/i.test(String(video.channel || '') + ' ' + t)) score += 8;
  // Popularity tie-breaker: between equally plausible uploads the
  // most-watched one wins (log scale, capped at +20 so exact-title and
  // feature-length matches still dominate).
  const vc = Number(video.viewsCount) || parseViewsCount(video.views);
  if (vc > 0) score += Math.min(20, Math.log10(vc + 1) * 3);
  if (isUnofficialCandidate(video)) score -= 100;
  return score;
}

export function rankYouTubeCandidates(videos, opts = {}) {
  return filterYouTubeCandidates(videos, opts)
    .map((v) => ({ v, s: scoreYouTubeCandidate(v, opts) }))
    .sort((a, b) => b.s - a.s)
    .map((x) => x.v);
}

/** Extracts an 11-char YouTube id from a bare id or any youtu.be / watch /
 *  shorts / embed URL. Returns '' when nothing valid is found. */
export function extractYouTubeId(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(s)) return s;
  const m = s.match(/(?:youtube(?:-nocookie)?\.com\/(?:watch\?[^#]*v=|shorts\/|embed\/|live\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/i);
  return m ? m[1] : '';
}

/* ---------------------------------------------------------------------------
 * Islamic feed text cleanup
 * ------------------------------------------------------------------------- */

/**
 * Cleans a translated ayat string (Urdu/English edition text):
 *  - strips stray surrounding straight quotes the editions sometimes carry
 *    (the reported Ar-Ra'd stray-quote bug)
 *  - collapses accidental doubled words ("the the", "اور اور") — a known
 *    provider glitch — while never touching genuinely repeated phrases of
 *    3+ words, and never applied to the Arabic script itself.
 */
export function cleanAyatTranslation(raw) {
  let t = String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim();
  t = t.replace(/^["“”']+/, '').replace(/["“”']+$/, '').trim();
  t = t.replace(/\b(\S+)\s+\1\b/gi, '$1');
  return t;
}

/* ---------------------------------------------------------------------------
 * Strict release pill (client mirror of lib/calendar.js computeReleaseStatus)
 * ------------------------------------------------------------------------- */

/**
 * Returns { cls, label } for a card pill, or null for no pill.
 * Hard rules (the "Dune: Part Three marked Released" bug):
 *  1. cancelled/tba/delayed provider-or-admin status ALWAYS wins.
 *  2. A releaseDate in the FUTURE (Asia/Karachi day boundary) can never
 *     render "Released" — whatever any stale statusLabel claims.
 *  3. A past date with no contradictory status renders "Released".
 * `todayIso` is injectable for tests; defaults to Asia/Karachi today.
 */
export function strictReleasePill(item, todayIso) {
  const status = String((item && (item.statusCode || item.status)) || '').toLowerCase();
  if (status === 'cancelled' || status === 'canceled') return { cls: 'cancelled', label: 'Cancelled' };
  if (status === 'delayed') return { cls: 'delayed', label: 'Delayed' };
  const dateStr = item && item.releaseDate ? String(item.releaseDate).slice(0, 10) : '';
  const hasDate = /^\d{4}-\d{2}-\d{2}$/.test(dateStr);
  let today = todayIso;
  if (!today) {
    try {
      today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date());
    } catch (_) {
      today = new Date().toISOString().slice(0, 10);
    }
  }
  if (!hasDate) {
    if (status === 'upcoming' || status === 'tba' || (item && item.notYetReleased)) {
      return { cls: 'soon', label: status === 'tba' ? 'Date TBA' : 'Coming Soon' };
    }
    // Year-only future dates ("2028") are still future: a stale
    // statusLabel of "Released" must never win over them.
    const yearOnly = item && /^(\d{4})$/.test(String(item.year || '').trim())
      ? Number(String(item.year).trim())
      : 0;
    if (yearOnly && yearOnly > Number(String(today).slice(0, 4))) {
      return { cls: 'soon', label: 'Coming Soon' };
    }
    return null;
  }
  if (dateStr > today) {
    const diff = Math.round((Date.parse(`${dateStr}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
    if (diff === 1) return { cls: 'soon', label: 'Tomorrow' };
    if (diff <= 60) return { cls: 'soon', label: `In ${diff} days` };
    return { cls: 'soon', label: 'Coming Soon' };
  }
  if (status === 'upcoming' || status === 'tba') {
    // Explicit upcoming status with a past date = stale provider data; the
    // date is the only verifiable fact, so say Coming Soon rather than
    // inventing a release. (Server computeReleaseStatus guards this too.)
    return { cls: 'soon', label: 'Coming Soon' };
  }
  if (dateStr === today) return { cls: 'today', label: 'Released Today' };
  return { cls: 'out', label: 'Released' };
}

/* ---------------------------------------------------------------------------
 * Account-required-to-watch gate (client mirror in index.html:
 * mxResolveAllowGuestPlayback / mxShouldBlockPlayback / mxRequireAccount)
 * ---------------------------------------------------------------------------
 * Owner policy (Admin → Version → "Account required to watch"): guests may
 * BROWSE freely, but playing any media — movie/series player, direct IMDb
 * play, Live TV, music, or the YouTube theater (trailers/shorts) — requires
 * a signed-in account unless the admin deliberately opens guest playback.
 * The RTDB flag is app_config/guest_playback: ONLY an explicit `true`
 * allows guests. Unset/false (the new default) means account required, so
 * a fresh deploy is gated immediately and the admin can flip the toggle in
 * the panel at any time. Signed-in users are NEVER blocked.
 */
export const GATED_PLAYBACK_KINDS = new Set([
  'player', 'movie', 'series', 'direct', 'live', 'music', 'theater', 'trailer', 'shorts'
]);

export function resolveAllowGuestPlayback(cfg) {
  return !!(cfg && cfg.guest_playback === true);
}

export function shouldBlockPlayback({ user, allowGuestPlayback, kind } = {}) {
  if (user) return false;
  if (allowGuestPlayback === true) return false;
  if (!kind) return true;
  return GATED_PLAYBACK_KINDS.has(String(kind).toLowerCase());
}
