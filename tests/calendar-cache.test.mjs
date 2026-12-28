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

test('calendar Episodes filter rejects series-shaped fallback payloads', async (t) => {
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
      return {
        ok: true,
        json: async () => ({
          ok: true,
          providerConfigured: true,
          today: '2026-12-28',
          items: [{
            id: 'tmdb-tv-123', tmdbId: 123, title: 'Wrong series shape', type: 'series',
            releaseDate: '2026-12-20', status: 'released', statusLabel: 'Released', poster: '', overview: ''
          }],
          pagination: {
            page: 1, totalPages: 1, totalResults: 1, fetchedPages: 1,
            complete: true, requestComplete: true, hasMore: false, nextPage: null
          }
        })
      };
    };
    window.eval(source);
    await window.MX_CALENDAR.init({ view: 'agenda' });
    assert.ok(window.document.getElementById('calendarContent').textContent.includes('Wrong series shape'));
    const typeFilter = window.document.getElementById('calTypeFilter');
    typeFilter.value = 'episode';
    typeFilter.dispatchEvent(new window.Event('change', { bubbles: true }));
    await waitFor(() => requests.length === 2 && !window.document.querySelector('.mc-cal-loading'));
    const text = window.document.getElementById('calendarContent').textContent;
    assert.ok(!text.includes('Wrong series shape'), 'a series fallback must not appear under Episodes');
    assert.ok(text.includes('No verified releases'));
  } finally {
    window.close();
  }
});

test('calendar global search Load more appends results and requests the next page', async (t) => {
  if (!JSDOM) { t.skip('jsdom not installed'); return; }
  const dom = new JSDOM('<!doctype html><body><div id="calendarContent"></div></body>', {
    url: 'https://player.test/calendar', runScripts: 'outside-only', pretendToBeVisual: true
  });
  const { window } = dom;
  const requests = [];
  const item = (id, title) => ({
    id, tmdbId: id, title, type: 'movie', releaseDate: '2026-12-20',
    status: 'upcoming', statusLabel: 'Coming soon', poster: '', overview: ''
  });
  try {
    window.MX_API = (path) => path;
    window.fetch = async (url) => {
      const parsed = new URL(String(url), 'https://player.test');
      requests.push(parsed);
      if (parsed.searchParams.get('action') === 'search') {
        const page = Number(parsed.searchParams.get('page') || 1);
        return {
          ok: true,
          json: async () => ({
            ok: true,
            items: [item(page, `Dune Search ${page}`)],
            pagination: {
              page, totalPages: 2, totalResults: 2, fetchedPages: 1,
              complete: page === 2, requestComplete: true,
              hasMore: page === 1, nextPage: page === 1 ? 2 : null
            }
          })
        };
      }
      return {
        ok: true,
        json: async () => ({
          ok: true, providerConfigured: true, today: '2026-12-28', items: [],
          pagination: { page: 1, totalPages: 0, totalResults: 0, fetchedPages: 0, complete: true, requestComplete: true, hasMore: false, nextPage: null }
        })
      };
    };
    window.eval(source);
    await window.MX_CALENDAR.init({ view: 'agenda' });
    const input = window.document.getElementById('calSearchInput');
    input.value = 'Dune';
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
    await waitFor(() => requests.some((url) => url.searchParams.get('action') === 'search') && window.document.getElementById('calLoadMoreBtn'), 4000);
    assert.ok(window.document.getElementById('calendarContent').textContent.includes('Dune Search 1'));

    window.document.getElementById('calLoadMoreBtn').click();
    await waitFor(() => requests.filter((url) => url.searchParams.get('action') === 'search').length === 2 && !window.document.getElementById('calLoadMoreBtn'), 4000);
    const searchRequests = requests.filter((url) => url.searchParams.get('action') === 'search');
    assert.equal(Number(searchRequests[1].searchParams.get('page')), 2);
    const text = window.document.getElementById('calendarContent').textContent;
    assert.ok(text.includes('Dune Search 1'), 'first search page remains visible');
    assert.ok(text.includes('Dune Search 2'), 'second search page is appended');
  } finally {
    window.close();
  }
});

test('calendar Load more appends, preserves loaded releases, and retries a failed page', async (t) => {
  if (!JSDOM) { t.skip('jsdom not installed'); return; }
  const dom = new JSDOM('<!doctype html><body><div id="calendarContent"></div></body>', {
    url: 'https://player.test/calendar', runScripts: 'outside-only', pretendToBeVisual: true
  });
  const { window } = dom;
  const requests = [];
  let failPageTwo = true;
  const item = (id, title) => ({
    id, tmdbId: id, title, type: 'movie', releaseDate: '2026-12-20',
    status: 'upcoming', statusLabel: 'Coming soon', poster: '', overview: ''
  });
  try {
    window.MX_API = (path) => path;
    window.fetch = async (url) => {
      const request = String(url);
      requests.push(request);
      const page = Number(new URL(request, 'https://player.test').searchParams.get('page') || 1);
      if (page === 2 && failPageTwo) {
        failPageTwo = false;
        return {
          ok: true,
          json: async () => ({
            ok: true, providerConfigured: true, today: '2026-12-28', items: [],
            pagination: { page: 2, totalPages: 2, totalResults: 2, fetchedPages: 0, complete: false, requestComplete: false, hasMore: true, nextPage: 2 }
          })
        };
      }
      return {
        ok: true,
        json: async () => ({
          ok: true,
          providerConfigured: true,
          today: '2026-12-28',
          items: [item(page, page === 1 ? 'First release' : 'Second release')],
          pagination: {
            page,
            totalPages: 2,
            totalResults: 2,
            fetchedPages: 1,
            complete: page === 2,
            requestComplete: true,
            hasMore: page === 1,
            nextPage: page === 1 ? 2 : null
          }
        })
      };
    };
    window.eval(source);
    await window.MX_CALENDAR.init({ view: 'agenda' });
    await waitFor(() => window.document.getElementById('calLoadMoreBtn'));
    assert.equal(requests.length, 1);
    assert.ok(window.document.getElementById('calendarContent').textContent.includes('First release'));

    window.document.getElementById('calLoadMoreBtn').click();
    await waitFor(() => requests.length === 2 && window.document.getElementById('calRetryBtn'));
    assert.ok(requests[1].includes('page=2'), 'the next provider page is requested');
    assert.ok(window.document.getElementById('calendarContent').textContent.includes('First release'), 'failed page preserves loaded releases');

    window.document.getElementById('calRetryBtn').click();
    await waitFor(() => requests.length === 3 && !window.document.getElementById('calRetryBtn') && !window.document.getElementById('calLoadMoreBtn'));
    assert.ok(requests[2].includes('page=2') && requests[2].includes('refresh=1'), 'retry explicitly bypasses the failed cache');
    const text = window.document.getElementById('calendarContent').textContent;
    assert.ok(text.includes('First release'), 'page 1 remains visible after retry');
    assert.ok(text.includes('Second release'), 'page 2 is rendered after retry');
  } finally {
    window.close();
  }
});
