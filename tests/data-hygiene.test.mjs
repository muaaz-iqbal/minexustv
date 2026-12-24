import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeTitle,
  titleKey,
  cleanRating,
  hasRating,
  contentKey,
  dedupeHistory,
  dedupeSongs,
  normalizeHandle,
  classifyMediaType,
  isSpammyMedia,
  filterMediaVideos,
  actorNewsKind,
  buildYouTubeQueries,
  isUnofficialCandidate,
  filterYouTubeCandidates,
  scoreYouTubeCandidate,
  rankYouTubeCandidates,
  parseViewsCount,
  extractYouTubeId,
  cleanAyatTranslation,
  strictReleasePill
} from '../lib/data-hygiene.js';
import { computeReleaseStatus, deduplicateReleaseItems } from '../lib/calendar.js';

test('normalizeTitle re-cases ALL-CAPS provider titles (Mis-Adventures case)', () => {
  assert.equal(normalizeTitle('THE FURTHER MIS-ADVENTURES OF CLIFF BOOTH'), 'The Further Mis-Adventures of Cliff Booth');
  assert.equal(normalizeTitle('  DUNE   PART   THREE '), 'Dune Part Three');
  // Mixed-case authoritative titles are untouched
  assert.equal(normalizeTitle('Maula Jatt'), 'Maula Jatt');
  assert.equal(normalizeTitle('spider-Man'), 'spider-Man');
  assert.equal(normalizeTitle(''), '');
  assert.equal(normalizeTitle(null), '');
});

test('normalizeTitle fixes acronym casing + stray asterisks (Rrr / Thunderbolts**)', () => {
  assert.equal(normalizeTitle('Rrr'), 'RRR'); // provider title-cased acronym
  assert.equal(normalizeTitle('RRR'), 'RRR'); // must NOT be mangled to "Rrr"
  assert.equal(normalizeTitle('Thunderbolts**'), 'Thunderbolts*'); // one legit asterisk
  assert.equal(normalizeTitle('Thunderbolts*'), 'Thunderbolts*');
  assert.equal(normalizeTitle('**Dune Part Two**'), 'Dune Part Two'); // markdown bold unwrap
  assert.equal(normalizeTitle('AVENGERS: SECRET WARS'), 'Avengers: Secret Wars');
});

test('titleKey collapses case/hyphen/punctuation variants (Eshref Tek split entries)', () => {
  assert.equal(titleKey('Eshref Tek'), 'eshref tek');
  assert.equal(titleKey('ESHREF-TEK'), titleKey('Eshref Tek'));
  assert.equal(titleKey('Eshref  Tek!'), titleKey('eshref tek'));
});

test('cleanRating hides missing/fake ratings (no blank or invented badges)', () => {
  assert.equal(cleanRating('8.6'), '8.6');
  assert.equal(cleanRating(7), '7.0');
  assert.equal(cleanRating(''), '');
  assert.equal(cleanRating(null), '');
  assert.equal(cleanRating(undefined), '');
  assert.equal(cleanRating('not-a-number'), '');
  assert.equal(cleanRating(0), '');
  assert.equal(cleanRating(11), '');
  assert.equal(hasRating('9.1'), true);
  assert.equal(hasRating(''), false);
});

test('contentKey is unique per content id + season/episode for series', () => {
  assert.equal(contentKey({ id: 'tt1234567', type: 'movie' }), 'tt1234567');
  assert.equal(contentKey({ id: 'tt1234567', type: 'series', season: 2, episode: 3 }), 'tt1234567#s2e3');
  assert.notEqual(
    contentKey({ id: 'tt1234567', type: 'series', season: 1, episode: 1 }),
    contentKey({ id: 'tt1234567', type: 'series', season: 1, episode: 2 })
  );
  assert.equal(contentKey({ id: 'tmdb-42', tmdbId: 42, type: 'movie' }), 'tmdb-42');
});

test('dedupeHistory keeps latest timestamp per content+episode and back-fills poster', () => {
  const out = dedupeHistory([
    { id: 'tt1', title: 'Old Copy', type: 'movie', watchedAt: 100, poster: 'p-old.jpg' },
    { id: 'tt1', title: 'New Copy', type: 'movie', watchedAt: 200 },
    { id: 'tt2', title: 'Series', type: 'series', season: 1, episode: 1, watchedAt: 300 },
    { id: 'tt2', title: 'Series', type: 'series', season: 1, episode: 2, watchedAt: 400 }
  ]);
  assert.equal(out.length, 3);
  const movie = out.find((i) => i.id === 'tt1');
  assert.equal(movie.title, 'New Copy'); // latest wins
  assert.equal(movie.poster, 'p-old.jpg'); // back-filled from older duplicate
  assert.equal(out[0].episode, 2); // newest first
});

test('dedupeSongs removes Zaalima/Tu Mil Jaaye style duplicate tracks', () => {
  const out = dedupeSongs([
    { id: 'a1', title: 'Zaalima', artist: 'Arijit Singh' },
    { id: 'b2', title: 'Zaalima', artist: 'Arijit Singh', videoId: 'x' },
    { title: 'Tu Mil Jaaye', artist: 'Jubin Nautiyal' },
    { title: 'tu mil jaaye', artist: 'Jubin Nautiyal' },
    { id: 'a1', title: 'Zaalima', artist: 'Arijit Singh', image: 'art.jpg' }
  ]);
  // id-dup collapses; title+artist dup collapses; b2 (different id) stays
  assert.equal(out.length, 3);
  assert.equal(out[0].image, 'art.jpg'); // back-filled
});

test('normalizeHandle trims and falls back to email local-part', () => {
  assert.equal(normalizeHandle('  Muaaz   Iqbal '), 'Muaaz Iqbal');
  assert.equal(normalizeHandle('@muaaz'), 'muaaz');
  assert.equal(normalizeHandle('', 'muaaz.iqbal@gmail.com'), 'muaaz iqbal');
  assert.equal(normalizeHandle(null, null), 'Member');
});

test('media classification tags Official Trailer / Concept / Interview and filters spam', () => {
  assert.equal(classifyMediaType({ title: 'Dune Part Three | Official Trailer', isShort: false }), 'Official Trailer');
  assert.equal(classifyMediaType({ title: 'XYZ Official Teaser', isShort: false }), 'Teaser');
  assert.equal(classifyMediaType({ title: 'Fan Made Concept Trailer Avengers', isShort: false }), 'Concept');
  assert.equal(classifyMediaType({ title: 'Fawad Khan Interview', isShort: false }), 'Interview');
  assert.equal(classifyMediaType({ title: 'Some clip', isShort: true }), 'Short');
  assert.equal(isSpammyMedia({ title: 'Avengers Doomsday Hindi Dubbed 480p Download' }), true);
  assert.equal(isSpammyMedia({ title: 'Trailer Reaction Breakdown' }), true);
  const cleaned = filterMediaVideos([
    { videoId: 'aaaaaaaaaaa', title: 'Real Trailer' },
    { videoId: 'aaaaaaaaaaa', title: 'Real Trailer dup' },
    { videoId: 'bbbbbbbbbbb', title: 'Movie Hindi Dubbed Download' }
  ]);
  assert.equal(cleaned.length, 1);
});

test('actorNewsKind strictly separates Cast / Interviews / Trailers', () => {
  assert.equal(actorNewsKind({ videoId: 'x'.repeat(11), title: 'Official Trailer Breakdown', isShort: false }), 'trailers');
  // A trailer title must NEVER land in Interviews even if the query asked for interviews
  assert.equal(actorNewsKind({ videoId: 'x'.repeat(11), title: 'New Movie Trailer 2026', isShort: false }), 'trailers');
  assert.equal(actorNewsKind({ videoId: 'x'.repeat(11), title: 'Actor Interview Red Carpet', isShort: false }), 'interviews');
  assert.equal(actorNewsKind({ videoId: 'x'.repeat(11), title: 'Star cast announcement for upcoming film', isShort: false }), 'cast');
  assert.equal(actorNewsKind({ videoId: 'x'.repeat(11), title: 'Short Trailer', isShort: true }), null);
  assert.equal(actorNewsKind({ videoId: 'x'.repeat(11), title: 'Fan Concept Trailer', isShort: false }), null);
});

test('buildYouTubeQueries builds exact movie + episode searches with fallbacks', () => {
  const mq = buildYouTubeQueries({ title: 'Dune: Part Two', year: 2024, type: 'movie' });
  assert.equal(mq[0], 'Dune: Part Two 2024 full movie');
  assert.ok(mq.length >= 2);
  const eq = buildYouTubeQueries({ title: 'Eshref Tek', type: 'series', season: 1, episode: 4 });
  assert.equal(eq[0], 'Eshref Tek Season 1 Episode 4');
  assert.ok(eq.some((q) => q.includes('S01E04')));
});

test('YouTube candidate filtering drops shorts/edits/reactions by default', () => {
  assert.equal(isUnofficialCandidate({ videoId: 'a'.repeat(11), title: 'Edit', isShort: true }), true);
  assert.equal(isUnofficialCandidate({ videoId: 'a'.repeat(11), title: 'Movie Edit Montage', isShort: false }), true);
  assert.equal(isUnofficialCandidate({ videoId: 'a'.repeat(11), title: 'Full Movie Ending Explained', isShort: false }), true);
  const ranked = rankYouTubeCandidates([
    { videoId: 'a'.repeat(11), title: 'Dune trailer reaction', isShort: false, durationSec: 120 },
    { videoId: 'b'.repeat(11), title: 'Dune Part Two (2024) Full Movie Hindi Dubbed', isShort: false, durationSec: 9000 },
    { videoId: 'c'.repeat(11), title: 'Dune clip', isShort: true, durationSec: 30 }
  ], { type: 'movie' });
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].videoId, 'b'.repeat(11));
  assert.ok(scoreYouTubeCandidate(ranked[0], { type: 'movie' }) > 0);
});

test('scoreYouTubeCandidate rewards exact episode codes for series', () => {
  const exact = { videoId: 'a'.repeat(11), title: 'Show S02E03', isShort: false, durationSec: 2700 };
  const vague = { videoId: 'b'.repeat(11), title: 'Show episode', isShort: false, durationSec: 2700 };
  assert.ok(scoreYouTubeCandidate(exact, { type: 'series', season: 2, episode: 3 }) > scoreYouTubeCandidate(vague, { type: 'series', season: 2, episode: 3 }));
});

test('parseViewsCount parses compact YouTube view counts', () => {
  assert.equal(parseViewsCount('3.4M views'), 3400000);
  assert.equal(parseViewsCount('856K views'), 856000);
  assert.equal(parseViewsCount('1,234,567 views'), 1234567);
  assert.equal(parseViewsCount('2.1B views'), 2100000000);
  assert.equal(parseViewsCount('987 views'), 987);
  assert.equal(parseViewsCount('No views'), 0);
  assert.equal(parseViewsCount(''), 0);
  assert.equal(parseViewsCount(null), 0);
});

test('scoreYouTubeCandidate breaks ties toward the most-watched upload', () => {
  const base = { title: 'Dune Part Two (2024) Full Movie', isShort: false, durationSec: 9000 };
  const viral = { ...base, videoId: 'a'.repeat(11), views: '50M views' };
  const obscure = { ...base, videoId: 'b'.repeat(11), views: '213 views' };
  assert.ok(scoreYouTubeCandidate(viral, { type: 'movie' }) > scoreYouTubeCandidate(obscure, { type: 'movie' }));
  const ranked = rankYouTubeCandidates([obscure, viral], { type: 'movie' });
  assert.equal(ranked[0].videoId, 'a'.repeat(11));
});

test('isUnofficialCandidate also flags recap/review CHANNELS, not just titles', () => {
  assert.equal(isUnofficialCandidate({ videoId: 'a'.repeat(11), title: 'Parizaad Episode 1 drama watch online', channel: 'Kahani Recap PK', isShort: false }), true);
  assert.equal(isUnofficialCandidate({ videoId: 'a'.repeat(11), title: 'Parizaad Episode 1 | Eng Sub', channel: 'HUM TV', isShort: false }), false);
});

test('series ranking prefers the full-length episode over a short recap upload', () => {
  const full = { videoId: 'a'.repeat(11), title: 'Parizaad Episode 1 | Eng Sub', channel: 'HUM TV', isShort: false, durationSec: 2200, views: '66M views' };
  const recap = { videoId: 'b'.repeat(11), title: 'Parizaad Episode 1 story watch now', channel: 'Kahani Recap PK', isShort: false, durationSec: 405, views: '365K views' };
  const ranked = rankYouTubeCandidates([recap, full], { strict: true, type: 'series', season: 1, episode: 1 });
  assert.equal(ranked[0].videoId, 'a'.repeat(11));
  assert.equal(ranked.some((v) => v.videoId === 'b'.repeat(11)), false, 'recap channel filtered out in strict mode');
});

test('extractYouTubeId accepts bare ids and watch/shorts/youtu.be URLs', () => {
  assert.equal(extractYouTubeId('dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=9'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeId('https://youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeId('https://www.youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeId('not a video'), '');
});

test('cleanAyatTranslation strips stray quotes and doubled words', () => {
  assert.equal(cleanAyatTranslation('"Verily in the the remembrance"'), 'Verily in the remembrance');
  assert.equal(cleanAyatTranslation('  “Indeed, Allah is with the patient” '), 'Indeed, Allah is with the patient');
});

test('strictReleasePill NEVER marks future titles Released (Dune Part Three guard)', () => {
  const today = '2026-12-24';
  assert.deepEqual(strictReleasePill({ releaseDate: '2026-12-18', statusCode: 'released' }, '2026-12-01'), { cls: 'soon', label: 'In 17 days' });
  assert.equal(strictReleasePill({ releaseDate: '2027-05-01', statusCode: 'released', statusLabel: 'Released' }, today).label, 'Coming Soon');
  assert.equal(strictReleasePill({ releaseDate: '2026-12-24' }, today).label, 'Released Today');
  assert.equal(strictReleasePill({ releaseDate: '2026-01-01' }, today).label, 'Released');
  assert.equal(strictReleasePill({ releaseDate: null, notYetReleased: true }, today).label, 'Coming Soon');
  assert.equal(strictReleasePill({ releaseDate: '2026-01-01', statusCode: 'cancelled' }, today).label, 'Cancelled');
  // Year-only future dates + a stale "Released" label can never win either.
  assert.equal(strictReleasePill({ releaseDate: '', year: '2028', statusLabel: 'Released' }, today).label, 'Coming Soon');
  assert.equal(strictReleasePill({ releaseDate: '', year: '2026', statusLabel: 'Released' }, today), null);
});

test('computeReleaseStatus: Rumored/Planned provider titles are never Released', () => {
  const now = new Date('2026-12-24T07:00:00Z');
  const rumored = computeReleaseStatus({ releaseDate: '2026-12-10', providerStatus: 'Rumored', timeZone: 'Asia/Karachi', now });
  assert.notEqual(rumored.status, 'released');
  const future = computeReleaseStatus({ releaseDate: '2027-06-01', providerStatus: 'Released', timeZone: 'Asia/Karachi', now });
  assert.equal(future.status, 'upcoming'); // future date always wins over a stale "Released" label
});

test('deduplicateReleaseItems merges split title variants (Eshref Tek)', () => {
  const out = deduplicateReleaseItems([
    { type: 'episode', title: 'Eshref Tek', releaseDate: '2026-12-20', episodeCode: 'S01E04', tmdbId: 1 },
    { type: 'episode', title: 'ESHREF-TEK', releaseDate: '2026-12-20', episodeCode: 'S01E04', imdbId: 'tt9999999' },
    { type: 'movie', title: 'Dune Part Three', releaseDate: '2026-12-18', tmdbId: 2 }
  ]);
  assert.equal(out.length, 2);
});
