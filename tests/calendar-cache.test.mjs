import { test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

let JSDOM = null;
try { ({ JSDOM } = await import('jsdom')); } catch { /* optional dev dependency */ }
const test = JSDOM ? nodeTest : (name) => nodeTest(name, (t) => t.skip('jsdom unavailable — run: npm ci'));
const source = fs.readFileSync('js/calendar-ui.js', 'utf8');

function waitFor(predicate, timeout = 2000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (predicate()) return resolve();
      if (Date.now() - started > timeout) return reject(new Error('calendar state did not settle'));
      setTimeout(tick, 10);
    };
    tick();
  });
}

test('calendar reuses fresh months and deduplicates concurrent opens', async (t) => {
  if (!JSDOM) { t.skip('jsdom not installed'); return; }
  const dom = new JSDOM('<!doctype html><body><div id="calendarContent"></div></body>', {
    url: 'https://player.test/calendar', runScripts: 'outside-only', pretendToBeVisual: true
  });
  const { window } = dom;
  const requests = [];
  try {
    window.MX_API = (path) => path;
    window.fetch = async (url) => {
      requests.push(String(url));
      await new Promise((resolve) => setTimeout(resolve, 20));
      return {
        ok: true,
        json: async () => ({ ok: true, providerConfigured: true, today: '2026-12-28', items: [] })
      };
    };
    window.eval(source);

    await Promise.all([
      window.MX_CALENDAR.init({ view: 'agenda' }),
      window.MX_CALENDAR.init({ view: 'month' })
    ]);
    assert.equal(requests.length, 1, 'simultaneous opens share one month request');
    await waitFor(() => window.document.getElementById('calNextMonth') && !window.document.querySelector('.mc-cal-loading'));

    await window.MX_CALENDAR.init({ view: 'agenda' });
    assert.equal(requests.length, 1, 'reopening a fresh month uses the client cache');

    window.document.getElementById('calNextMonth').click();
    await waitFor(() => requests.length === 2 && !window.document.querySelector('.mc-cal-loading'));
    window.document.getElementById('calPrevMonth').click();
    await waitFor(() => !window.document.querySelector('.mc-cal-loading'));
    assert.equal(requests.length, 2, 'returning to a visited month does not refetch');

    await window.MX_CALENDAR.init({ refresh: true });
    assert.equal(requests.length, 3, 'an explicit refresh bypasses the fresh cache');
    assert.ok(requests[2].includes('refresh=1'), 'refresh reaches the server cache bypass');
  } finally {
    window.close();
  }
});
