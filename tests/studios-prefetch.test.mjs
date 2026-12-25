import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('direct page navigation invalidates stale prefetch work without losing the loaded pool', async (t) => {
  let JSDOM;
  try { ({ JSDOM } = await import('jsdom')); } catch { t.skip('jsdom not installed — run: npm i -D jsdom'); return; }
  const ids = [
    'mxHomeStudiosRows', 'mxHomeStudiosRow', 'mxNetworkStrip', 'mxStudioShelves',
    'mxStudioChips', 'mxStudioCatalog', 'mxStudioGrid', 'mxStudioEmpty',
    'mxStudioCount', 'mxStudioLoadMoreBtn', 'mxStudioLoadAllBtn', 'mxStudioPagination',
    'mxStudioPageStatus', 'mxStudioPrevPage', 'mxStudioNextPage', 'mxStudioMediaBar',
    'mxStudioTimelineBar', 'mxStudioSortBar', 'mxStudioQuery', 'mxStudioSearch',
    'mxStudioCatLogo', 'mxStudioEmoji', 'mxStudioName', 'mxStudioTagline',
    'mxStudioKindBadge', 'mxStudioSagaLine', 'mxStudioHubEmpty',
    'mxNetworkSearchResults', 'mxNetworkTitleResults'
  ];
  const dom = new JSDOM(`<!doctype html><body>${ids.map(id => `<div id="${id}"></div>`).join('')}</body>`, {
    url: 'https://prefetch.test/', runScripts: 'outside-only', pretendToBeVisual: true
  });
  const { window } = dom;
  const { document } = window;
  window.IntersectionObserver = class { observe() {} unobserve() {} };
  window.MutationObserver = class { observe() {} disconnect() {} };
  window.TMDB_BASE = 'https://api.test/3';
  window.TMDB_API_KEY = '';
  window.mapTmdb = (item, type) => ({
    id: `${type}-${item.id}`, tmdbId: item.id, tmdbType: type,
    title: `Title ${item.id}`, poster: '', rating: '', year: 2026
  });
  window.buildCard = item => `<div class="card">${item.title}</div>`;
  const calls = [];
  window._fetch = async url => {
    calls.push(url);
    const parsed = new URL(url);
    const page = Number(parsed.searchParams.get('page') || 1);
    return { page, total_results: 8, total_pages: 4, results: [{ id: page * 10 + 1 }, { id: page * 10 + 2 }] };
  };
  // Manual timers make the prefetch race deterministic and avoid waiting on
  // unrelated logo/feed retry watchers.
  let timerId = 0;
  const timers = new Map();
  window.setTimeout = (fn, delay) => { const id = ++timerId; timers.set(id, { fn, delay }); return id; };
  window.clearTimeout = id => { timers.delete(id); };
  async function flushPrefetch() {
    const pending = [...timers.entries()].filter(([, timer]) => timer.delay === 700);
    pending.forEach(([id]) => timers.delete(id));
    for (const [, timer] of pending) await timer.fn();
    await new Promise(resolve => setImmediate(resolve));
  }
  try {
    window.eval(fs.readFileSync('js/studios-ui.js', 'utf8'));
    window.MXStudios.init();
    window.TMDB_API_KEY = 'test-key';
    const state = window.MXStudios._state;
    await window.MXStudios.selectStudio('ary', 'tv');
    await flushPrefetch();
    assert.equal(state.prefetched.page, 2, 'page 2 was prefetched initially');

    await window.MXStudios.goToPage(3);
    assert.equal(state.activePage, 3);
    await flushPrefetch();
    const page2Requests = calls.filter(url => new URL(url).searchParams.get('page') === '2');
    assert.equal(page2Requests.length, 2, 'direct navigation must not suppress the missing page-2 prefetch');
    assert.equal(state.prefetched.page, 2);

    await window.MXStudios.loadNextPage();
    assert.equal(state.activePage, 0);
    assert.deepEqual(Object.keys(state.pageCache).sort(), ['1', '2', '3']);
    assert.equal(state.items.length, 6);
    await flushPrefetch();
    assert.equal(state.prefetched.page, 4, 'prefetch advances after the direct-navigation gap is filled');
    await window.MXStudios.loadNextPage();
    assert.equal(state.items.length, 8);
    assert.deepEqual(Object.keys(state.pageCache).sort(), ['1', '2', '3', '4']);
    assert.equal(new Set(state.items.map(item => item.id)).size, 8, 'no duplicate titles in the accumulated pool');
  } finally {
    window.close();
  }
});
