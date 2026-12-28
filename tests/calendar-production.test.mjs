import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import handler, {
  calendarFilterFromQuery,
  calendarDiscoverParams,
  calendarTvDateParams,
  fetchCalendarTmdbPages
} from '../api/releases.js';

test('calendar network and company filters preserve the shared TMDB identities', () => {
  const ary = calendarFilterFromQuery({ network: '815' });
  assert.equal(calendarDiscoverParams(ary, 'tv', 1).with_networks, 815);
  assert.equal(calendarDiscoverParams(ary, 'tv', 1).with_companies, undefined);
  assert.equal(calendarDiscoverParams(ary, 'movie', 1).with_companies, 83223);
  assert.equal(calendarDiscoverParams(ary, 'movie', 1).with_networks, undefined);

  const geo = calendarFilterFromQuery({ network: 'geo' });
  assert.equal(calendarDiscoverParams(geo, 'tv', 1).with_networks, 751);
  assert.equal(calendarDiscoverParams(geo, 'movie', 1), null, 'TV-only networks never become unfiltered movie feeds');
  const hum = calendarFilterFromQuery({ network: '1204' });
  assert.equal(calendarDiscoverParams(hum, 'movie', 1), null);
  const green = calendarFilterFromQuery({ network: '7134' });
  assert.equal(calendarDiscoverParams(green, 'tv', 1).with_networks, 7134);
  const company = calendarFilterFromQuery({ company: '83223' });
  assert.equal(calendarDiscoverParams(company, 'movie', 1).with_companies, 83223);
  assert.equal(calendarDiscoverParams(calendarFilterFromQuery({ network: 'not-a-network' }), 'tv', 1), null);
});

test('calendar TV date filters match the displayed series or episode date', () => {
  const bounds = { start: '2026-12-01', end: '2026-12-31' };
  assert.deepEqual(calendarTvDateParams('series', bounds), {
    'first_air_date.gte': bounds.start,
    'first_air_date.lte': bounds.end
  });
  assert.deepEqual(calendarTvDateParams('all', bounds), {
    'first_air_date.gte': bounds.start,
    'first_air_date.lte': bounds.end
  });
  assert.deepEqual(calendarTvDateParams('episode', bounds), {
    'air_date.gte': bounds.start,
    'air_date.lte': bounds.end
  });
});

test('calendar pagination follows total_pages rather than a fixed page range', async (t) => {
  const originalFetch = globalThis.fetch;
  const requested = [];
  globalThis.fetch = async (url) => {
    requested.push(String(url));
    const page = Number(new URL(url).searchParams.get('page'));
    return {
      ok: true,
      json: async () => ({
        page,
        total_pages: 3,
        total_results: 60,
        results: [{ id: page * 10 }]
      })
    };
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  const result = await fetchCalendarTmdbPages('discover/tv', 'test-key', { with_networks: 815 });
  assert.deepEqual(requested.map((url) => Number(new URL(url).searchParams.get('page'))), [1, 2, 3]);
  assert.ok(requested.every((url) => new URL(url).searchParams.get('with_networks') === '815'));
  assert.deepEqual(result.items.map((item) => item.id), [10, 20, 30]);
  assert.equal(result.pagination.totalPages, 3);
  assert.equal(result.pagination.fetchedPages, 3);
  assert.equal(result.pagination.complete, true);
});

test('calendar pagination can bound a request and expose the next page', async (t) => {
  const originalFetch = globalThis.fetch;
  const requested = [];
  globalThis.fetch = async (url) => {
    requested.push(String(url));
    const page = Number(new URL(url).searchParams.get('page'));
    return {
      ok: true,
      json: async () => ({ page, total_pages: 5, total_results: 100, results: [{ id: page * 10 }] })
    };
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  const result = await fetchCalendarTmdbPages('discover/movie', 'test-key', {}, { page: 2, maxPages: 1 });
  assert.deepEqual(requested.map((url) => Number(new URL(url).searchParams.get('page'))), [2]);
  assert.deepEqual(result.items.map((item) => item.id), [20]);
  assert.equal(result.pagination.page, 2);
  assert.equal(result.pagination.nextPage, 3);
  assert.equal(result.pagination.hasMore, true);
  assert.equal(result.pagination.complete, false, 'the full provider result set is still marked incomplete');
  assert.equal(result.pagination.requestComplete, true, 'the requested page itself succeeded');
});

test('calendar pagination marks a failed page incomplete instead of silently succeeding', async (t) => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const page = Number(new URL(url).searchParams.get('page'));
    if (page === 2) return { ok: false, status: 503, json: async () => ({}) };
    return { ok: true, json: async () => ({ page, total_pages: 2, total_results: 40, results: [{ id: page }] }) };
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  const result = await fetchCalendarTmdbPages('discover/movie', 'test-key', {});
  assert.equal(result.pagination.complete, false);
  assert.equal(result.pagination.fetchedPages, 1);
  assert.deepEqual(result.items.map((item) => item.id), [1]);
});

test('calendar failed first page remains explicitly retryable', async (t) => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
  t.after(() => { globalThis.fetch = originalFetch; });
  const result = await fetchCalendarTmdbPages('discover/movie', 'test-key', {}, { page: 3, maxPages: 1 });
  assert.equal(result.pagination.requestComplete, false);
  assert.equal(result.pagination.hasMore, true);
  assert.equal(result.pagination.nextPage, 3);
  assert.deepEqual(result.items, []);
});

test('calendar pagination keeps contiguous successful pages before a failed batch page', async (t) => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const page = Number(new URL(url).searchParams.get('page'));
    if (page === 3) return { ok: false, status: 503, json: async () => ({}) };
    return { ok: true, json: async () => ({ page, total_pages: 5, total_results: 100, results: [{ id: page }] }) };
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  const result = await fetchCalendarTmdbPages('discover/movie', 'test-key', {}, { maxPages: 5 });
  assert.deepEqual(result.items.map((item) => item.id), [1, 2]);
  assert.equal(result.pagination.fetchedPages, 2);
  assert.equal(result.pagination.nextPage, 3);
  assert.equal(result.pagination.requestComplete, false);
  assert.equal(result.pagination.complete, false);
});

test('calendar search uses the requested bounded page and preserves its next-page contract', async (t) => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.TMDB_API_KEY;
  const requested = [];
  process.env.TMDB_API_KEY = 'test-key';
  globalThis.fetch = async (url) => {
    const parsed = new URL(String(url));
    if (parsed.hostname === 'api.themoviedb.org') {
      requested.push(parsed);
      const page = Number(parsed.searchParams.get('page') || 1);
      return {
        ok: true,
        json: async () => ({
          page,
          total_pages: 4,
          total_results: 80,
          results: [{ id: page, title: `Dune ${page}`, release_date: '2026-12-20', original_language: 'en' }]
        })
      };
    }
    return { ok: true, json: async () => ({}) };
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.TMDB_API_KEY;
    else process.env.TMDB_API_KEY = originalKey;
  });
  const res = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(data) { this.data = data; return this; }
  };
  await handler({
    method: 'GET',
    query: { action: 'search', q: 'Dune', type: 'movie', region: 'ALL', lang: 'all', tz: 'UTC', page: '2', refresh: '1' },
    headers: {}
  }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(requested.map((url) => Number(url.searchParams.get('page'))), [2]);
  assert.equal(res.data.items.length, 1);
  assert.equal(res.data.items[0].region, 'GLOBAL', 'ALL must not be truncated to Albania (AL)');
  assert.equal(res.data.pagination.page, 2);
  assert.equal(res.data.pagination.nextPage, 3);
  assert.equal(res.data.pagination.requestComplete, true);
});

test('calendar TMDB cache deduplicates concurrent and repeated page requests', async (t) => {
  const originalFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async () => {
    requests += 1;
    await new Promise((resolve) => setTimeout(resolve, 10));
    return {
      ok: true,
      json: async () => ({ page: 1, total_pages: 1, total_results: 1, results: [{ id: 42 }] })
    };
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  const params = { with_companies: 987654, cacheProbe: 'calendar-cache-test' };
  const [first, concurrent] = await Promise.all([
    fetchCalendarTmdbPages('discover/movie', 'calendar-cache-test-key', params, { cache: true }),
    fetchCalendarTmdbPages('discover/movie', 'calendar-cache-test-key', params, { cache: true })
  ]);
  assert.equal(requests, 1, 'concurrent callers share one upstream request');
  assert.equal(first.items[0].id, 42);
  assert.equal(concurrent.items[0].id, 42);
  const repeated = await fetchCalendarTmdbPages('discover/movie', 'calendar-cache-test-key', params, { cache: true });
  assert.equal(requests, 1, 'a fresh cached response avoids another upstream request');
  assert.equal(repeated.items[0].id, 42);
});

test('calendar UI submits network/company filters for month and global search', () => {
  const ui = fs.readFileSync('js/calendar-ui.js', 'utf8');
  assert.ok(ui.includes('id="calNetworkFilter"'));
  assert.ok(ui.includes('id="calCompanyFilter"'));
  assert.ok(ui.includes("bindSelect('calNetworkFilter', 'network', true)"));
  assert.ok(ui.includes("bindSelect('calCompanyFilter', 'company', true)"));
  assert.ok(ui.includes('...calendarFilterQuery()'));
  assert.ok(ui.includes("action: 'search'"));
});
