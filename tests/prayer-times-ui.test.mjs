import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';
import { initPrayerTimes, PRAYER_CITIES, PRAYER_METHODS } from '../js/prayer-times.mjs';

test('prayer card initializes, renders, persists, and toggles custom location', () => {
  const dom = new JSDOM(fs.readFileSync('index.html', 'utf8'), { url: 'https://minexustvs.web.app/islamic' });
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    localStorage: globalThis.localStorage,
    setInterval: globalThis.setInterval
  };
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.localStorage = dom.window.localStorage;
  globalThis.setInterval = () => 0;
  try {
    initPrayerTimes();
    const document = dom.window.document;
    const city = document.getElementById('prayerCity');
    const method = document.getElementById('prayerMethod');
    assert.equal(city.options.length, PRAYER_CITIES.length);
    assert.equal(method.options.length, Object.keys(PRAYER_METHODS).length);
    assert.equal(city.value, 'kasur');
    assert.notEqual(document.querySelector('[data-prayer="fajr"]').textContent, '—');
    assert.match(document.getElementById('prayerStatus').textContent, /Kasur/);
    assert.ok(dom.window.localStorage.getItem('mizanflix_prayer_settings_v1'));

    city.value = 'custom';
    city.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    assert.equal(document.getElementById('prayerCustomFields').hidden, false);
    city.value = 'kasur';
    city.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    assert.equal(document.getElementById('prayerCustomFields').hidden, true);
  } finally {
    dom.window.close();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
});
