import test from 'node:test';
import assert from 'node:assert/strict';
import {
  contentKey, contentBaseKey, historyKey, sameContent, findHistoryEntry, dedupeHistory, nextWatchHistory,
  episodeIdentity, youtubeCacheKey, streamFixKey, applyStreamFix,
  chooseCanonicalFix, buildEpisodeCatalog, nextEpisodeCoordinate,
  buildYouTubeQueries, filterYouTubeCandidates
} from '../lib/player-core.mjs';

const show = { id: 'tt1234567', imdbId: 'tt1234567', title: 'Mannat', type: 'series', year: '2026', networkId: 815 };

test('content and episode keys retain legacy IDs and separate coordinates', () => {
  assert.equal(contentKey({ id: 'legacy-42', title: 'Old title', type: 'movie' }), 'legacy-42');
  assert.equal(contentKey({ id: '123', tmdbId: 123, title: 'Movie', type: 'movie' }), 'tmdb-123');
  assert.equal(contentKey({ ...show, season: 1, episode: 1 }), 'tt1234567#s1e1');
  assert.equal(contentKey({ ...show, season: 1, episode: 195 }), 'tt1234567#s1e195');
  assert.notEqual(historyKey({ ...show, season: 1, episode: 1 }), historyKey({ ...show, season: 2, episode: 1 }));
  assert.equal(contentBaseKey({ ...show, season: 2, episode: 10 }), 'tt1234567');
  assert.ok(sameContent({ ...show, season: 1, episode: 1 }, { ...show, season: 2, episode: 10 }));
  assert.equal(sameContent(
    { id: 'tt1111111', title: 'Same Name', year: '2026', type: 'movie' },
    { id: 'tt2222222', title: 'Same Name', year: '2026', type: 'movie' }
  ), false, 'different IDs are not merged just because title/year match');
  assert.equal(sameContent(
    { imdbId: 'tt1111111', tmdbId: 123, title: 'Mannat', type: 'series' },
    { imdbId: 'tt2222222', tmdbId: 123, title: 'Mannat', type: 'series' }
  ), true, 'a shared TMDB identity repairs a stale IMDb alias');
  assert.equal(sameContent(
    { imdbId: 'tt1111111', tmdbId: 123, title: 'Mannat', type: 'series' },
    { imdbId: 'tt2222222', tmdbId: 456, title: 'Mannat', type: 'series' }
  ), false, 'conflicting canonical IDs never match');
});

test('history lookup is exact for explicit episodes but can resume show-level history', () => {
  const history = {
    legacy: { ...show, title: 'Mannat', watchedAt: 100 },
    later: { ...show, season: 2, episode: 10, watchedAt: 200 },
    exact: { ...show, season: 1, episode: 195, watchedAt: 150 }
  };
  assert.equal(findHistoryEntry(history, { ...show, season: 1, episode: 195 }).watchedAt, 150);
  assert.equal(findHistoryEntry(history, { ...show, season: 1, episode: 1 }), null);
  assert.equal(findHistoryEntry(history, show).watchedAt, 200, 'show opening resumes the latest saved episode');
  const legacyOnly = { legacy: history.legacy };
  assert.equal(findHistoryEntry(legacyOnly, show), history.legacy);
  const codeItem = { ...show, episodeCode: 'S01E195' };
  assert.match(contentKey(codeItem), /#s1e195$/);
  assert.equal(findHistoryEntry(history, codeItem).watchedAt, 150, 'episodeCode alone selects the exact episode');
  const codeHistory = { code: { ...show, episodeCode: 'S01E195', watchedAt: 175 } };
  assert.equal(findHistoryEntry(codeHistory, { ...show, season: 1, episode: 195 }).watchedAt, 175, 'code-only history rows match explicit episode lookup');
  assert.equal(contentKey(show), 'tt1234567', 'a true show-level row stays distinct from an explicit S1:E1 row');
  const normalizedCodeItem = dedupeHistory([codeItem])[0];
  assert.equal(normalizedCodeItem.season, 1);
  assert.equal(normalizedCodeItem.episode, 195, 'history normalization retains episodeCode coordinates');
});

test('exact episode lookup chooses the newest duplicate row', () => {
  const history = {
    oldAlias: { ...show, tmdbId: 999, season: 1, episode: 195, watchedAt: 100 },
    newAlias: { ...show, id: 'tmdb-tv-999', imdbId: '', tmdbId: 999, season: 1, episode: 195, watchedAt: 300 }
  };
  assert.equal(findHistoryEntry(history, { ...show, tmdbId: 999, season: 1, episode: 195 }).watchedAt, 300);
});

test('history dedupe unions watched episodes and back-fills network identity', () => {
  const merged = dedupeHistory([
    { ...show, season: 1, episode: 1, watchedAt: 100, networkId: 815, watchedEps: { 1: [1] } },
    { ...show, season: 1, episode: 1, watchedAt: 200, networkId: 0, networkName: '', watchedEps: { 2: [1, 2] } }
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].networkId, 815);
  assert.deepEqual(merged[0].watchedEps['1'], [1]);
  assert.deepEqual(merged[0].watchedEps['2'], [1, 2]);
});

test('watch activity records per-episode counts and preserves first/last timestamps', () => {
  const first = nextWatchHistory(null, { title: 'Mannat', season: 1, episode: 2 }, 1000);
  assert.equal(first.watchCount, 1);
  assert.equal(first.firstWatchedAt, 1000);
  assert.equal(first.lastWatchedAt, 1000);
  const second = nextWatchHistory(first, { title: 'Mannat', season: 1, episode: 2, progress: 0.4 }, 2000);
  assert.equal(second.watchCount, 2);
  assert.equal(second.firstWatchedAt, 1000);
  assert.equal(second.lastWatchedAt, 2000);
  assert.equal(second.progress, 0.4);
  const legacy = nextWatchHistory({ title: 'Mannat', season: 1, episode: 2, watchedAt: 500 }, { title: 'Mannat' }, 3000);
  assert.equal(legacy.watchCount, 2, 'a legacy row represents one previous watch');
  assert.equal(legacy.firstWatchedAt, 500);
  assert.notEqual(historyKey({ ...show, season: 1, episode: 1 }), historyKey({ ...show }));
});

test('history dedupe retains activity counts instead of dropping them', () => {
  const merged = dedupeHistory([
    { ...show, season: 1, episode: 2, watchedAt: 100, watchCount: 1 },
    { ...show, season: 1, episode: 2, lastWatchedAt: 300, watchedAt: 300, watchCount: 3 }
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].watchCount, 3);
  assert.equal(merged[0].firstWatchedAt, 100);
  assert.equal(merged[0].lastWatchedAt, 300);
});

test('episode and YouTube cache identities include network metadata', () => {
  const a = episodeIdentity({ ...show, season: 1, episode: 195 }, 1, 195);
  const b = episodeIdentity({ ...show, season: 1, episode: 195, networkId: 1204 }, 1, 195);
  assert.notEqual(a.cacheKey, b.cacheKey);
  assert.notEqual(youtubeCacheKey({ ...show, season: 1, episode: 195 }, 1, 195), youtubeCacheKey({ ...show, season: 1, episode: 196 }, 1, 196));
  assert.match(historyKey({ ...show, season: 1, episode: 195 }), /_s1e195/);
  assert.equal(episodeIdentity({ id: 'legacy-42', title: 'Old Show', type: 'series' }, 1, 2).base, 'legacy-42');
  assert.match(youtubeCacheKey({ id: 'legacy-42', title: 'Old Movie', type: 'movie' }), /^movie:legacy-42:/);
  const suffixed = { id: 'tmdb-tv-123-S01E195', title: 'Mannat', type: 'episode' };
  assert.equal(contentBaseKey(suffixed), 'tmdb-123');
  assert.equal(contentKey(suffixed), 'tmdb-123#s1e195');
  assert.equal(sameContent(suffixed, { id: 'tmdb-tv-123', tmdbId: 123, title: 'Mannat', type: 'series' }), true);
});

test('canonical stream fixes replace stale IDs and only affect the reported episode', () => {
  const original = { ...show, season: 1, episode: 195 };
  const fix = {
    originalId: show.id, originalSeason: 1, originalEpisode: 195,
    id: 'tmdb-tv-999', tmdbId: 999, imdbId: '', title: 'Correct Mannat', type: 'series', season: 1, episode: 195
  };
  assert.equal(streamFixKey(fix), 'tt1234567:1:195');
  const fixed = applyStreamFix(original, [fix]);
  assert.equal(fixed.id, 'tmdb-999');
  assert.equal(fixed.tmdbId, 999);
  assert.equal(fixed.imdbId, '', 'a wrong IMDb ID must not survive a canonical correction');
  assert.equal(fixed.title, 'Correct Mannat');
  assert.equal(applyStreamFix({ ...original, episode: 196 }, [fix]).title, 'Mannat');
  assert.equal(applyStreamFix({ ...show, episodeCode: 'S01E195' }, [fix]).streamFixed, true, 'episodeCode-only originals match episode-scoped fixes');
  const aliased = applyStreamFix(
    { ...show, id: 'tmdb-tv-123', tmdbId: 123, season: 1, episode: 195 },
    [{ ...fix, originalId: 'tmdb-tv-123' }]
  );
  assert.equal(aliased.streamFixed, true, 'a fix matches either the raw TMDB or IMDb identity');
  const numericAlias = applyStreamFix(
    { ...show, id: 'tmdb-tv-123', tmdbId: 123, season: 1, episode: 195 },
    [{ ...fix, originalId: '123', originalTmdbId: 123 }]
  );
  assert.equal(numericAlias.streamFixed, true, 'numeric TMDB aliases match the same original item');
  assert.equal(streamFixKey({ originalId: show.id, type: 'episode', episodeCode: 'S01E195' }), 'tt1234567:1:195');
  const coordinateFix = { ...fix, originalSeason: 2, originalEpisode: 195, season: 9, episode: 9 };
  const coordinateCorrected = applyStreamFix({ ...show, season: 2, episode: 195 }, [coordinateFix]);
  assert.equal(coordinateCorrected.season, 2, 'original report season wins over candidate metadata');
  assert.equal(coordinateCorrected.episode, 195, 'original report episode wins over candidate metadata');
  assert.equal(streamFixKey(coordinateFix), 'tt1234567:2:195');
  assert.equal(chooseCanonicalFix({ title: 'Mannat', type: 'series' }, [
    { title: 'Mannat', type: 'series', tmdbId: 1 },
    { title: 'Mannat', type: 'series', tmdbId: 2 }
  ]), null, 'ambiguous exact-title candidates are never guessed');
});

test('episode catalog does not invent missing episodes and navigation crosses seasons', () => {
  const catalog = buildEpisodeCatalog({ seasons: [
    { season_number: 1, episode_count: 2 },
    { season_number: 2, episode_count: 0 },
    { season_number: 3, episodes: [{ episode_number: 1, name: 'Confirmed' }] }
  ] });
  assert.equal(catalog.seasons[1].episodes.length, 0);
  assert.deepEqual(nextEpisodeCoordinate(catalog, { season: 1, episode: 2 }, 1), { season: 3, episode: 1 });
  assert.equal(nextEpisodeCoordinate(catalog, { season: 3, episode: 1 }, 1), null);
});

test('strict episode selection rejects conflicting and unknown coordinates', () => {
  const opts = { type: 'series', season: 1, episode: 195, requireExactEpisode: true, strict: true };
  const videos = [
    { videoId: 'aaaaaaaaaaa', title: 'Mannat S01E195', channel: 'ARY Digital' },
    { videoId: 'bbbbbbbbbbb', title: 'Mannat S01E194', channel: 'ARY Digital' },
    { videoId: 'ccccccccccc', title: 'Mannat full episode', channel: 'ARY Digital' }
  ];
  assert.deepEqual(filterYouTubeCandidates(videos, opts).map(v => v.videoId), ['aaaaaaaaaaa']);
  const episodeOpts = { ...opts, type: 'episode' };
  assert.deepEqual(filterYouTubeCandidates(videos, episodeOpts).map(v => v.videoId), ['aaaaaaaaaaa'], 'episode type uses the same strict coordinate rules');
  assert.match(buildYouTubeQueries({ title: 'Mannat', type: 'episode', season: 1, episode: 195 })[0], /Season 1 Episode 195/);
});
