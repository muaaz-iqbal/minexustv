import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  PRAYER_CITIES,
  calculatePrayerTimes,
  formatPrayerTime,
  getNextPrayer,
  getTimezoneOffsetHours,
  getZonedDateTime,
  todayInTimeZone
} from '../js/prayer-times.mjs';

const kasur = PRAYER_CITIES.find((city) => city.id === 'kasur');

function kasurTimes(extra = {}) {
  return calculatePrayerTimes({
    date: '2026-12-30', latitude: kasur.latitude, longitude: kasur.longitude,
    timeZone: kasur.timeZone, method: 'karachi', ...extra
  });
}

test('prayer calculator returns ordered daily times for Kasur', () => {
  const result = kasurTimes();
  assert.equal(result.date, '2026-12-30');
  assert.equal(result.highLatitude, false);
  const keys = ['fajr', 'sunrise', 'dhuhr', 'asr', 'maghrib', 'isha'];
  for (const key of keys) {
    assert.ok(Number.isFinite(result.minutes[key]), `${key} should be available`);
    assert.match(result.times[key], /^\d{1,2}:\d{2} (AM|PM)$/);
  }
  for (let index = 1; index < keys.length; index += 1) {
    assert.ok(result.minutes[keys[index]] > result.minutes[keys[index - 1]], `${keys[index]} should follow ${keys[index - 1]}`);
  }
});

test('time zones handle fractional offsets, DST, and local calendar dates', () => {
  assert.equal(getTimezoneOffsetHours(new Date('2026-01-15T12:00:00Z'), 'Asia/Karachi'), 5);
  assert.equal(getTimezoneOffsetHours(new Date('2026-07-15T12:00:00Z'), 'Europe/London'), 1);
  assert.equal(getTimezoneOffsetHours(new Date('2026-07-15T12:00:00Z'), 'America/New_York'), -4);
  assert.equal(getTimezoneOffsetHours(new Date('2026-07-15T12:00:00Z'), 'Asia/Kathmandu'), 5.75);
  const zoned = getZonedDateTime(new Date('2026-12-30T00:00:00Z'), 'Asia/Karachi');
  assert.equal(zoned.date, '2026-12-30');
  assert.equal(zoned.minutes, 300);
  assert.equal(todayInTimeZone(new Date('2026-12-30T00:00:00Z'), 'Asia/Karachi'), '2026-12-30');
});

test('Hanafi Asr is later and calculation methods remain selectable', () => {
  const standard = kasurTimes({ asr: 'standard' });
  const hanafi = kasurTimes({ asr: 'hanafi' });
  assert.ok(hanafi.minutes.asr > standard.minutes.asr);
  const makkah = calculatePrayerTimes({ date: '2026-12-30', latitude: 21.3891, longitude: 39.8579, timeZone: 'Asia/Riyadh', method: 'makkah' });
  assert.equal(makkah.method, 'makkah');
  assert.ok(makkah.minutes.isha >= makkah.minutes.maghrib + 90);
});

test('next-prayer lookup excludes sunrise and handles the selected day', () => {
  const synthetic = {
    date: '2026-12-30', timeZone: 'Asia/Karachi',
    minutes: { fajr: 300, sunrise: 360, dhuhr: 720, asr: 900, maghrib: 1020, isha: 1140 }
  };
  const next = getNextPrayer(synthetic, new Date('2026-12-30T01:00:00Z')); // 06:00 PKT
  assert.equal(next.key, 'dhuhr');
  assert.equal(next.remainingMinutes, 360);
  assert.equal(getNextPrayer(synthetic, new Date('2026-12-29T01:00:00Z')), null);
});

test('invalid inputs and high-latitude unavailable angles fail safely', () => {
  assert.throws(() => kasurTimes({ date: '2026-02-30' }), /invalid_date/);
  assert.throws(() => kasurTimes({ latitude: 100 }), /invalid_latitude/);
  assert.throws(() => kasurTimes({ timeZone: 'not/a-zone' }), /invalid_timezone/);
  assert.throws(() => kasurTimes({ method: 'unknown' }), /invalid_method/);
  const londonSummer = calculatePrayerTimes({ date: '2026-06-21', latitude: 51.5074, longitude: -0.1278, timeZone: 'Europe/London', method: 'karachi' });
  assert.equal(londonSummer.highLatitude, true);
  assert.equal(londonSummer.times.fajr, '—');
  assert.equal(formatPrayerTime(null), '—');
  assert.equal(formatPrayerTime(0), '12:00 AM');
  assert.equal(formatPrayerTime(720), '12:00 PM');
});

test('Islamic view loads the prayer-times card and local module', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  assert.ok(html.includes('id="viewIslamic"'));
  assert.ok(html.includes('id="prayerTimesCard"'));
  assert.ok(html.includes('id="prayerCity"'));
  assert.ok(html.includes('data-prayer="fajr"'));
  assert.ok(html.includes('/js/prayer-times.mjs'));
  assert.ok(html.includes('/css/prayer-times.css'));
});
