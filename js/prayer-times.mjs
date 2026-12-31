/* Mizanflix Cinema — local Islamic prayer-time calculator.
   No geolocation, external prayer API, or media source is required. The
   astronomical calculation uses the NOAA solar-position equations and the
   selected location's IANA time zone. Times are estimates; local mosque
   announcements remain authoritative. */

export const PRAYER_CITIES = Object.freeze([
  { id: 'kasur', name: 'Kasur, Pakistan', latitude: 31.1156, longitude: 74.1294, timeZone: 'Asia/Karachi' },
  { id: 'lahore', name: 'Lahore, Pakistan', latitude: 31.5204, longitude: 74.3587, timeZone: 'Asia/Karachi' },
  { id: 'karachi', name: 'Karachi, Pakistan', latitude: 24.8607, longitude: 67.0011, timeZone: 'Asia/Karachi' },
  { id: 'islamabad', name: 'Islamabad, Pakistan', latitude: 33.6844, longitude: 73.0479, timeZone: 'Asia/Karachi' },
  { id: 'rawalpindi', name: 'Rawalpindi, Pakistan', latitude: 33.5974, longitude: 73.0479, timeZone: 'Asia/Karachi' },
  { id: 'makkah', name: 'Makkah, Saudi Arabia', latitude: 21.3891, longitude: 39.8579, timeZone: 'Asia/Riyadh' },
  { id: 'madinah', name: 'Madinah, Saudi Arabia', latitude: 24.5247, longitude: 39.5692, timeZone: 'Asia/Riyadh' },
  { id: 'london', name: 'London, United Kingdom', latitude: 51.5074, longitude: -0.1278, timeZone: 'Europe/London' },
  { id: 'new-york', name: 'New York, United States', latitude: 40.7128, longitude: -74.006, timeZone: 'America/New_York' },
  { id: 'custom', name: 'Custom location', latitude: 31.1156, longitude: 74.1294, timeZone: 'Asia/Karachi' }
]);

export const PRAYER_METHODS = Object.freeze({
  karachi: { name: 'University of Islamic Sciences, Karachi', fajrAngle: 18, ishaAngle: 18 },
  mwl: { name: 'Muslim World League', fajrAngle: 18, ishaAngle: 17 },
  egypt: { name: 'Egyptian General Authority of Surveying', fajrAngle: 19.5, ishaAngle: 17.5 },
  makkah: { name: 'Umm al-Qura, Makkah', fajrAngle: 18.5, ishaInterval: 90 }
});

export const PRAYER_LABELS = Object.freeze({
  fajr: 'Fajr', sunrise: 'Sunrise', dhuhr: 'Dhuhr', asr: 'Asr', maghrib: 'Maghrib', isha: 'Isha'
});

const DAY_MS = 86400000;
const rad = (degrees) => degrees * Math.PI / 180;
const deg = (radians) => radians * 180 / Math.PI;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const pad = (value) => String(value).padStart(2, '0');
const mod = (value, divisor) => ((value % divisor) + divisor) % divisor;

function parseDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!match) throw new Error('invalid_date');
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    throw new Error('invalid_date');
  }
  return { year, month, day };
}

const formatterCache = new Map();
function zonedFormatter(timeZone) {
  const key = String(timeZone || '');
  if (!key) throw new Error('invalid_timezone');
  if (!formatterCache.has(key)) {
    try {
      formatterCache.set(key, new Intl.DateTimeFormat('en-US', {
        timeZone: key,
        hourCycle: 'h23',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit'
      }));
    } catch {
      throw new Error('invalid_timezone');
    }
  }
  return formatterCache.get(key);
}

function zonedParts(date, timeZone) {
  const value = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(value.getTime())) throw new Error('invalid_date');
  const parts = {};
  for (const part of zonedFormatter(timeZone).formatToParts(value)) {
    if (part.type !== 'literal') parts[part.type] = part.value;
  }
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  const hour = Number(parts.hour) % 24;
  const minute = Number(parts.minute);
  const second = Number(parts.second);
  if (![year, month, day, hour, minute, second].every(Number.isFinite)) throw new Error('invalid_timezone');
  return { year, month, day, hour, minute, second };
}

/** Return the calendar date and local minute-of-day in an IANA time zone. */
export function getZonedDateTime(date = new Date(), timeZone = 'Asia/Karachi') {
  const parts = zonedParts(date, timeZone);
  return {
    ...parts,
    date: `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`,
    minutes: parts.hour * 60 + parts.minute
  };
}

export function todayInTimeZone(date = new Date(), timeZone = 'Asia/Karachi') {
  return getZonedDateTime(date, timeZone).date;
}

/** Offset east of UTC in hours, including fractional-hour zones and DST. */
export function getTimezoneOffsetHours(date = new Date(), timeZone = 'Asia/Karachi') {
  const value = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(value.getTime())) throw new Error('invalid_date');
  const parts = zonedParts(value, timeZone);
  const representedAsUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  const wholeSecond = Math.floor(value.getTime() / 1000) * 1000;
  return (representedAsUtc - wholeSecond) / 3600000;
}

function localDateToUtc(dateInfo, localMinutes, offsetHours) {
  return new Date(Date.UTC(dateInfo.year, dateInfo.month - 1, dateInfo.day, 0, 0, 0)
    - localMinutes * 60000 - offsetHours * 3600000);
}

/** NOAA solar declination and equation of time at a UTC instant. */
function solarPosition(date) {
  const julian = date.getTime() / DAY_MS + 2440587.5;
  const t = (julian - 2451545.0) / 36525;
  const meanLongitude = mod(280.46646 + t * (36000.76983 + t * 0.0003032), 360);
  const meanAnomaly = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const eccentricity = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const center = Math.sin(rad(meanAnomaly)) * (1.914602 - t * (0.004817 + 0.000014 * t))
    + Math.sin(rad(2 * meanAnomaly)) * (0.019993 - 0.000101 * t)
    + Math.sin(rad(3 * meanAnomaly)) * 0.000289;
  const trueLongitude = meanLongitude + center;
  const apparentLongitude = trueLongitude - 0.00569 - 0.00478 * Math.sin(rad(125.04 - 1934.136 * t));
  const meanObliquity = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60;
  const obliquity = meanObliquity + 0.00256 * Math.cos(rad(125.04 - 1934.136 * t));
  const declination = deg(Math.asin(Math.sin(rad(obliquity)) * Math.sin(rad(apparentLongitude))));
  const y = Math.tan(rad(obliquity / 2)) ** 2;
  const equationOfTime = 4 * deg(
    y * Math.sin(rad(2 * meanLongitude))
    - 2 * eccentricity * Math.sin(rad(meanAnomaly))
    + 4 * eccentricity * y * Math.sin(rad(meanAnomaly)) * Math.cos(rad(2 * meanLongitude))
    - 0.5 * y * y * Math.sin(rad(4 * meanLongitude))
    - 1.25 * eccentricity * eccentricity * Math.sin(rad(2 * meanAnomaly))
  );
  return { declination, equationOfTime };
}

function normalizeMinutes(value) {
  return mod(value, 1440);
}

function hourAngleMinutes(altitude, latitude, declination) {
  const cosLatitude = Math.cos(rad(latitude));
  if (Math.abs(cosLatitude) < 1e-8) return null;
  const cosHourAngle = (Math.sin(rad(altitude)) - Math.sin(rad(latitude)) * Math.sin(rad(declination)))
    / (cosLatitude * Math.cos(rad(declination)));
  if (!Number.isFinite(cosHourAngle) || cosHourAngle < -1 || cosHourAngle > 1) return null;
  // 15 degrees of hour angle equals one hour (60 minutes).
  return deg(Math.acos(clamp(cosHourAngle, -1, 1))) * 4;
}

function calculateNoon(dateInfo, latitude, longitude, timeZone, initialOffset) {
  let minutes = 720;
  let offset = initialOffset;
  for (let iteration = 0; iteration < 3; iteration += 1) {
    const eventUtc = localDateToUtc(dateInfo, minutes, offset);
    const position = solarPosition(eventUtc);
    offset = getTimezoneOffsetHours(eventUtc, timeZone);
    minutes = 720 - 4 * longitude - position.equationOfTime + offset * 60;
  }
  return normalizeMinutes(minutes);
}

function calculateAngleEvent({ dateInfo, latitude, longitude, timeZone, altitude, direction, initialOffset, asrFactor = null }) {
  let minutes = 720;
  let offset = initialOffset;
  for (let iteration = 0; iteration < 3; iteration += 1) {
    const eventUtc = localDateToUtc(dateInfo, minutes, offset);
    const position = solarPosition(eventUtc);
    offset = getTimezoneOffsetHours(eventUtc, timeZone);
    let eventAltitude = altitude;
    if (asrFactor != null) {
      const denominator = asrFactor + Math.tan(rad(Math.abs(latitude - position.declination)));
      if (!Number.isFinite(denominator) || denominator <= 0) return null;
      eventAltitude = deg(Math.atan(1 / denominator));
    }
    const duration = hourAngleMinutes(eventAltitude, latitude, position.declination);
    if (duration == null) return null;
    const noon = 720 - 4 * longitude - position.equationOfTime + offset * 60;
    minutes = noon + direction * duration;
  }
  return normalizeMinutes(minutes);
}

/** Format a local minute-of-day as a readable 12-hour time. */
export function formatPrayerTime(value) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  let minutes = Math.round(Number(value));
  minutes = ((minutes % 1440) + 1440) % 1440;
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  const suffix = hour >= 12 ? 'PM' : 'AM';
  return `${hour % 12 || 12}:${pad(minute)} ${suffix}`;
}

/**
 * Calculate six daily times. `minutes` contains local minute-of-day values;
 * `times` contains display strings. Null minutes mean the sun does not reach
 * the requested angle on that date/location (high-latitude case).
 */
export function calculatePrayerTimes(options = {}) {
  const timeZone = String(options.timeZone || 'Asia/Karachi');
  const dateInfo = parseDate(options.date || todayInTimeZone(new Date(), timeZone));
  const latitude = Number(options.latitude ?? 31.1156);
  const longitude = Number(options.longitude ?? 74.1294);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) throw new Error('invalid_latitude');
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) throw new Error('invalid_longitude');
  const methodKey = String(options.method || 'karachi');
  const method = PRAYER_METHODS[methodKey];
  if (!method) throw new Error('invalid_method');
  const asr = options.asr === 'hanafi' ? 'hanafi' : 'standard';
  const date = `${dateInfo.year}-${pad(dateInfo.month)}-${pad(dateInfo.day)}`;
  const initialOffset = getTimezoneOffsetHours(new Date(Date.UTC(dateInfo.year, dateInfo.month - 1, dateInfo.day, 12)), timeZone);
  const common = { dateInfo, latitude, longitude, timeZone, initialOffset };
  const fajr = calculateAngleEvent({ ...common, altitude: -method.fajrAngle, direction: -1 });
  const sunrise = calculateAngleEvent({ ...common, altitude: -0.833, direction: -1 });
  const dhuhr = calculateNoon(dateInfo, latitude, longitude, timeZone, initialOffset);
  const asrMinutes = calculateAngleEvent({ ...common, altitude: 0, direction: 1, asrFactor: asr === 'hanafi' ? 2 : 1 });
  const maghrib = calculateAngleEvent({ ...common, altitude: -0.833, direction: 1 });
  const isha = method.ishaInterval != null
    ? (maghrib == null ? null : normalizeMinutes(maghrib + method.ishaInterval))
    : calculateAngleEvent({ ...common, altitude: -method.ishaAngle, direction: 1 });
  const minutes = { fajr, sunrise, dhuhr, asr: asrMinutes, maghrib, isha };
  const times = Object.fromEntries(Object.keys(minutes).map((key) => [key, formatPrayerTime(minutes[key])]));
  return {
    date, latitude, longitude, timeZone, method: methodKey, asr, minutes, times,
    highLatitude: Object.values(minutes).some((value) => value == null)
  };
}

/** Next of the five prayers today, excluding Sunrise. */
export function getNextPrayer(result, now = new Date()) {
  if (!result || !result.minutes) return null;
  const zoned = getZonedDateTime(now, result.timeZone);
  if (zoned.date !== result.date) return null;
  for (const key of ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha']) {
    const minutes = result.minutes[key];
    if (minutes != null && minutes > zoned.minutes) {
      return { key, label: PRAYER_LABELS[key], minutes, time: formatPrayerTime(minutes), remainingMinutes: Math.max(0, Math.round(minutes - zoned.minutes)) };
    }
  }
  return null;
}

/* ------------------------------- Browser UI ------------------------------- */
const STORAGE_KEY = 'mizanflix_prayer_settings_v1';
let currentResult = null;
let uiInitialized = false;

function element(id) { return typeof document !== 'undefined' ? document.getElementById(id) : null; }

function addOptions(select, values, selected) {
  if (!select) return;
  select.replaceChildren();
  for (const value of values) {
    const option = document.createElement('option');
    option.value = value.id || value.key;
    option.textContent = value.name;
    select.appendChild(option);
  }
  if (selected != null) select.value = selected;
}

function readSavedSettings() {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return value && typeof value === 'object' ? value : {};
  } catch { return {}; }
}

function saveSettings(options) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      city: options.city, date: options.date, method: options.method, asr: options.asr,
      latitude: options.latitude, longitude: options.longitude, timeZone: options.timeZone
    }));
  } catch { /* storage can be disabled; calculation still works */ }
}

function selectedOptions() {
  const citySelect = element('prayerCity');
  const cityId = citySelect ? citySelect.value : 'kasur';
  const city = PRAYER_CITIES.find((item) => item.id === cityId) || PRAYER_CITIES[0];
  const custom = cityId === 'custom';
  const latitude = Number(custom ? element('prayerLatitude')?.value : city.latitude);
  const longitude = Number(custom ? element('prayerLongitude')?.value : city.longitude);
  const timeZone = String(custom ? element('prayerTimeZone')?.value || '' : city.timeZone).trim();
  const date = element('prayerDate')?.value || todayInTimeZone(new Date(), timeZone || city.timeZone);
  return {
    city: cityId, date, latitude, longitude, timeZone,
    method: element('prayerMethod')?.value || 'karachi',
    asr: element('prayerAsr')?.value || 'standard'
  };
}

function renderNext() {
  const nextElement = element('prayerNext');
  if (!nextElement) return;
  if (!currentResult) { nextElement.textContent = 'Choose a location to see prayer times.'; return; }
  const zonedToday = todayInTimeZone(new Date(), currentResult.timeZone);
  if (currentResult.date !== zonedToday) {
    nextElement.textContent = `Prayer times for ${currentResult.date}`;
    return;
  }
  const next = getNextPrayer(currentResult, new Date());
  if (!next) { nextElement.textContent = 'No upcoming prayer today'; return; }
  const hours = Math.floor(next.remainingMinutes / 60);
  const minutes = next.remainingMinutes % 60;
  nextElement.textContent = `Next: ${next.label} at ${next.time} · in ${hours ? `${hours}h ` : ''}${minutes}m`;
}

function renderResult(result, options) {
  currentResult = result;
  for (const key of Object.keys(PRAYER_LABELS)) {
    const target = document.querySelector(`[data-prayer="${key}"]`);
    if (target) target.textContent = result.times[key];
  }
  const status = element('prayerStatus');
  if (status) {
    const city = PRAYER_CITIES.find((item) => item.id === options.city);
    status.textContent = `${city?.name || 'Custom location'} · ${result.timeZone} · ${PRAYER_METHODS[result.method].name}`;
  }
  renderNext();
}

function updatePrayerTimes() {
  const customFields = element('prayerCustomFields');
  const citySelect = element('prayerCity');
  if (customFields) customFields.hidden = citySelect?.value !== 'custom';
  try {
    const options = selectedOptions();
    const result = calculatePrayerTimes(options);
    renderResult(result, options);
    saveSettings(options);
  } catch (error) {
    currentResult = null;
    const status = element('prayerStatus');
    if (status) status.textContent = error && error.message === 'invalid_timezone'
      ? 'Enter a valid IANA time zone, for example Asia/Karachi.'
      : 'Enter a valid date, latitude, longitude and time zone.';
    for (const key of Object.keys(PRAYER_LABELS)) {
      const target = document.querySelector(`[data-prayer="${key}"]`);
      if (target) target.textContent = '—';
    }
    renderNext();
  }
}

/** Initialize the card once; safe to call from tests or a SPA view router. */
export function initPrayerTimes() {
  if (uiInitialized || typeof document === 'undefined' || !element('prayerTimesCard')) return;
  uiInitialized = true;
  const saved = readSavedSettings();
  const citySelect = element('prayerCity');
  const methodSelect = element('prayerMethod');
  addOptions(citySelect, PRAYER_CITIES, PRAYER_CITIES.some((city) => city.id === saved.city) ? saved.city : 'kasur');
  addOptions(methodSelect, Object.entries(PRAYER_METHODS).map(([key, value]) => ({ key, name: value.name })), PRAYER_METHODS[saved.method] ? saved.method : 'karachi');
  const asrSelect = element('prayerAsr');
  if (asrSelect) asrSelect.value = saved.asr === 'hanafi' ? 'hanafi' : 'standard';
  const city = PRAYER_CITIES.find((item) => item.id === citySelect.value) || PRAYER_CITIES[0];
  const custom = citySelect.value === 'custom';
  const latitudeInput = element('prayerLatitude');
  const longitudeInput = element('prayerLongitude');
  const timeZoneInput = element('prayerTimeZone');
  if (latitudeInput) latitudeInput.value = custom && saved.latitude != null ? saved.latitude : city.latitude;
  if (longitudeInput) longitudeInput.value = custom && saved.longitude != null ? saved.longitude : city.longitude;
  if (timeZoneInput) timeZoneInput.value = custom && saved.timeZone ? saved.timeZone : city.timeZone;
  const dateInput = element('prayerDate');
  if (dateInput) dateInput.value = /^\d{4}-\d{2}-\d{2}$/.test(saved.date || '')
    ? saved.date
    : todayInTimeZone(new Date(), custom && saved.timeZone ? saved.timeZone : city.timeZone);
  for (const id of ['prayerCity', 'prayerDate', 'prayerMethod', 'prayerAsr']) {
    element(id)?.addEventListener('change', updatePrayerTimes);
  }
  for (const id of ['prayerLatitude', 'prayerLongitude', 'prayerTimeZone']) {
    element(id)?.addEventListener('input', updatePrayerTimes);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) updatePrayerTimes(); });
  setInterval(renderNext, 60000);
  updatePrayerTimes();
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.MXPrayerTimes = { calculatePrayerTimes, getNextPrayer, init: initPrayerTimes };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initPrayerTimes, { once: true });
  else initPrayerTimes();
}
