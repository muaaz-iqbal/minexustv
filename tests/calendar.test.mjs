import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TIMEZONE,
  parseDateOnly,
  getTodayDateOnly,
  formatDateOnlyHuman,
  diffDaysDateOnly,
  computeReleaseStatus,
  extractMovieReleaseWindows,
  buildSeriesSchedule,
  mergeReleaseOverride,
  deduplicateReleaseItems,
  generateIcsEvent
} from '../lib/calendar.js';

test('parseDateOnly parses valid YYYY-MM-DD and rejects invalid calendar dates', () => {
  assert.deepEqual(parseDateOnly('2026-12-18'), { year: 2026, month: 12, day: 18, iso: '2026-12-18' });
  assert.deepEqual(parseDateOnly('2028-02-29'), { year: 2028, month: 2, day: 29, iso: '2028-02-29' }); // leap year
  assert.equal(parseDateOnly('2026-02-29'), null); // non-leap year
  assert.equal(parseDateOnly('2026-02-30'), null);
  assert.equal(parseDateOnly('2026-13-01'), null);
  assert.equal(parseDateOnly(''), null);
  assert.equal(parseDateOnly(null), null);
});

test('date-only formatting never shifts by timezone offset', () => {
  assert.equal(formatDateOnlyHuman('2026-01-01'), '01 Jan 2026');
  assert.equal(formatDateOnlyHuman('2026-12-31'), '31 Dec 2026');
  assert.equal(formatDateOnlyHuman('invalid'), 'Date TBA');
});

test('getTodayDateOnly respects timezone boundaries (Asia/Karachi vs Pacific/Honolulu)', () => {
  const instant = new Date('2026-12-17T20:30:00Z');
  assert.equal(getTodayDateOnly(DEFAULT_TIMEZONE, instant), '2026-12-18');
  assert.equal(getTodayDateOnly('UTC', instant), '2026-12-17');
  assert.equal(getTodayDateOnly('Pacific/Honolulu', instant), '2026-12-17');
});

test('diffDaysDateOnly computes targetIso - todayIso across month/year/leap boundaries', () => {
  assert.equal(diffDaysDateOnly('2027-01-01', '2026-12-31'), 1);
  assert.equal(diffDaysDateOnly('2026-12-18', '2026-12-18'), 0);
  assert.equal(diffDaysDateOnly('2026-12-15', '2026-12-18'), -3);
  assert.equal(diffDaysDateOnly('2028-03-01', '2028-02-28'), 2);
});

test('computeReleaseStatus returns truthful labels and confirmed-date-only countdowns', () => {
  // 2026-12-18 12:00 Asia/Karachi
  const now = new Date('2026-12-18T07:00:00Z');

  const past = computeReleaseStatus({ releaseDate: '2026-12-10', timeZone: 'Asia/Karachi', now });
  assert.equal(past.status, 'released');
  assert.equal(past.label, 'Released');
  assert.equal(past.showCountdown, false);

  const sameDay = computeReleaseStatus({ releaseDate: '2026-12-18', timeZone: 'Asia/Karachi', now });
  assert.equal(sameDay.status, 'released');
  assert.equal(sameDay.label, 'Released Today (18 Dec 2026)');
  assert.equal(sameDay.showCountdown, false);

  const tomorrow = computeReleaseStatus({ releaseDate: '2026-12-19', timeZone: 'Asia/Karachi', now });
  assert.equal(tomorrow.status, 'upcoming');
  assert.equal(tomorrow.label, 'Coming on 19 Dec 2026');
  assert.equal(tomorrow.daysUntil, 1);
  assert.equal(tomorrow.showCountdown, true);
  assert.equal(tomorrow.countdownText, 'Releases tomorrow (date only)');

  const future = computeReleaseStatus({ releaseDate: '2026-12-28', timeZone: 'Asia/Karachi', now });
  assert.equal(future.status, 'upcoming');
  assert.equal(future.daysUntil, 10);
  assert.equal(future.countdownText, 'In 10 days');

  const tba = computeReleaseStatus({ releaseDate: null, timeZone: 'Asia/Karachi', now });
  assert.equal(tba.status, 'tba');
  assert.equal(tba.label, 'Date TBA');
  assert.equal(tba.showCountdown, false);

  const delayed = computeReleaseStatus({ releaseDate: '2027-03-01', overrideStatus: 'delayed', timeZone: 'Asia/Karachi', now });
  assert.equal(delayed.status, 'delayed');
  assert.equal(delayed.label, 'Delayed — 01 Mar 2027');

  const cancelled = computeReleaseStatus({ releaseDate: '2027-03-01', providerStatus: 'Canceled', timeZone: 'Asia/Karachi', now });
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.label, 'Cancelled');
  assert.equal(cancelled.showCountdown, false);
});

test('extractMovieReleaseWindows separates regional theatrical and digital windows', () => {
  const payload = {
    results: [
      {
        iso_3166_1: 'PK',
        release_dates: [
          { type: 3, release_date: '2026-12-25T00:00:00.000Z', note: 'Holiday Theatrical' },
          { type: 4, release_date: '2027-02-10T00:00:00.000Z', note: 'Streaming' }
        ]
      },
      {
        iso_3166_1: 'US',
        release_dates: [{ type: 3, release_date: '2026-12-20T00:00:00.000Z' }]
      }
    ]
  };
  const win = extractMovieReleaseWindows(payload, 'PK');
  assert.equal(win.primary.region, 'PK');
  assert.equal(win.primary.date, '2026-12-25');
  assert.equal(win.primary.releaseType, 'Theatrical');
  assert.equal(win.regionalDigital.date, '2027-02-10');
  assert.equal(win.regionalDigital.releaseType, 'Digital / Streaming');
  assert.equal(win.allWindows.length, 3);
});

test('buildSeriesSchedule handles confirmed episodes, TBA upcoming seasons, ended shows, and cancelled shows honestly', () => {
  const now = new Date('2026-12-18T07:00:00Z');

  const returningWithNext = buildSeriesSchedule({
    status: 'Returning Series',
    first_air_date: '2024-05-01',
    next_episode_to_air: { season_number: 2, episode_number: 4, name: 'The Turning Point', air_date: '2026-12-24' },
    seasons: [{ season_number: 1, episode_count: 8, air_date: '2024-05-01' }, { season_number: 2, episode_count: 8, air_date: '2026-12-03' }]
  }, 'Asia/Karachi', now);
  assert.equal(returningWithNext.nextEpisode.code, 'S02E04');
  assert.equal(returningWithNext.nextSeasonState.state, 'airing');

  const returningTba = buildSeriesSchedule({
    status: 'In Production',
    first_air_date: '2024-05-01',
    next_episode_to_air: null,
    seasons: [{ season_number: 1, episode_count: 8, air_date: '2024-05-01' }, { season_number: 2, episode_count: 8, air_date: null }]
  }, 'Asia/Karachi', now);
  assert.equal(returningTba.nextSeasonState.label, 'Upcoming season — date TBA');

  const ended = buildSeriesSchedule({ status: 'Ended', first_air_date: '2020-01-01', seasons: [] }, 'Asia/Karachi', now);
  assert.equal(ended.nextSeasonState.label, 'Ended — No confirmed next season');

  const cancelled = buildSeriesSchedule({ status: 'Canceled', first_air_date: '2022-01-01', seasons: [] }, 'Asia/Karachi', now);
  assert.equal(cancelled.nextSeasonState.label, 'Cancelled — No confirmed next season');
});

test('mergeReleaseOverride protects admin-verified dates and sanitizes unsafe source URLs', () => {
  const now = new Date('2026-12-18T07:00:00Z');
  const base = {
    id: 'movie_533535',
    tmdbId: 533535,
    type: 'movie',
    title: 'Sample Movie',
    releaseDate: '2026-12-20',
    region: 'PK'
  };
  const merged = mergeReleaseOverride(base, {
    releaseDate: '2026-12-25',
    status: 'delayed',
    releaseType: 'Theatrical',
    region: 'PK',
    sourceUrl: 'https://www.themoviedb.org/movie/533535',
    reason: 'Distributor confirmed holiday date',
    updatedBy: 'MIZANFLIX.ADMIN@GMAIL.COM',
    updatedAt: 1700000000000
  }, 'Asia/Karachi', now);

  assert.equal(merged.releaseDate, '2026-12-25');
  assert.equal(merged.status, 'delayed');
  assert.equal(merged.isAdminOverride, true);
  assert.equal(merged.sourceUrl, 'https://www.themoviedb.org/movie/533535');

  const unsafe = mergeReleaseOverride(base, {
    releaseDate: '2026-12-25',
    sourceUrl: 'javascript:alert(1)'
  }, 'Asia/Karachi', now);
  assert.equal(unsafe.sourceUrl, '');
});

test('deduplicateReleaseItems preserves admin overrides over duplicate provider entries', () => {
  const out = deduplicateReleaseItems([
    { type: 'movie', tmdbId: 100, title: 'A', isAdminOverride: false },
    { type: 'movie', tmdbId: 100, title: 'A (Verified)', isAdminOverride: true }
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].isAdminOverride, true);
});

test('deduplicateReleaseItems keeps distinct episodes of the same show', () => {
  const out = deduplicateReleaseItems([
    { type: 'episode', tmdbId: 123, title: 'Mannat', releaseDate: '2026-12-20', episodeCode: 'S01E195' },
    { type: 'episode', tmdbId: 123, title: 'Mannat', releaseDate: '2026-12-20', episodeCode: 'S01E194' },
    { type: 'episode', tmdbId: 123, title: 'MANNAT', releaseDate: '2026-12-20', episodeCode: 'S01E195' }
  ]);
  assert.equal(out.length, 2, 'same-episode title variants merge, different episodes survive');
  assert.deepEqual(out.map(item => item.episodeCode).sort(), ['S01E194', 'S01E195']);
});

test('generateIcsEvent creates valid RFC 5545 all-day calendar files with next-day DTEND and rejects TBA', () => {
  const ics = generateIcsEvent({
    id: 'movie_533535',
    title: 'Maula Jatt, Reloaded',
    type: 'movie',
    releaseDate: '2026-12-31',
    releaseType: 'Theatrical',
    region: 'PK',
    url: 'https://minexustvs.web.app/calendar'
  });
  assert.ok(ics.includes('BEGIN:VCALENDAR'));
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20261231'));
  assert.ok(ics.includes('DTEND;VALUE=DATE:20270101'));
  assert.ok(ics.includes('SUMMARY:Maula Jatt\\, Reloaded (Movie — Theatrical)'));
  assert.ok(ics.includes('END:VCALENDAR'));
  assert.throws(() => generateIcsEvent({ id: 'x', title: 'TBA', releaseDate: null }));
});
