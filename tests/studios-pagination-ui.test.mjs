import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('studio catalog loads every TMDB page and keeps counts/page guards synchronized', async (t) => {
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
    url: 'https://catalog.test/', runScripts: 'outside-only', pretendToBeVisual: true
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
    if (parsed.pathname.includes('/discover/')) {
      const page = Number(parsed.searchParams.get('page') || 1);
      return { page, total_results: 6, total_pages: 3, results: [{ id: page * 2 - 1 }, { id: page * 2 }] };
    }
    return { logo_path: null };
  };
  try {
    window.eval(fs.readFileSync('js/studios-ui.js', 'utf8'));
    window.MXStudios.init();
    window.TMDB_API_KEY = 'test-key';
    const state = window.MXStudios._state;
    await window.MXStudios.selectStudio('ary', 'tv');
    assert.equal(state.currentPage, 1);
    assert.equal(state.totalPages, 3);
    assert.equal(state.totalResults, 6);
    assert.equal(state.items.length, 2);

    await window.MXStudios.goToPage(2);
    assert.equal(state.activePage, 2);
    assert.equal(state.visibleList.length, 2);
    await window.MXStudios.loadNextPage();
    assert.equal(state.activePage, 0, 'Load More returns to the accumulated pool');
    assert.equal(state.items.length, 6);
    assert.deepEqual(Object.keys(state.pageCache).sort(), ['1', '2', '3']);

    await window.MXStudios.loadAllPages();
    assert.equal(state.items.length, 6, 'Load All does not duplicate the loaded pool');
    assert.equal(state.totalResults, 6);
    assert.equal(state.totalPages, 3);
    const discoverCalls = calls.filter(url => url.includes('/discover/'));
    assert.equal(discoverCalls.length, 3, 'only the three real TMDB pages are requested');
    assert.ok(discoverCalls.every(url => Number(new URL(url).searchParams.get('page')) <= 3));
    assert.match(document.getElementById('mxStudioPageStatus').textContent, /Page 3 of 3/);
  } finally {
    window.close();
  }
});
