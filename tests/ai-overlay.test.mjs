import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';

const matcherSource = fs.readFileSync('js/catalog-match.js', 'utf8');
const overlaySource = fs.readFileSync('js/ai-search.js', 'utf8');

function response(value) {
  return { ok: true, json: async () => value };
}

async function waitFor(fn, timeout = 2500) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const value = fn();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('Timed out waiting for overlay state');
}

async function harness({ status = {}, search, explain } = {}) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    runScripts: 'outside-only', url: 'https://example.test/'
  });
  const w = dom.window;
  const calls = [];
  const currentStatus = { ok: true, enabled: true, configured: true, allowExplain: true, ...status };
  w.fetch = async (url) => {
    const action = new URL(url, 'https://example.test').searchParams.get('action');
    calls.push({ action, url: String(url) });
    if (action === 'status') return response(currentStatus);
    if (action === 'search') return search ? search(url) : response({ ok: true, answer: 'No suggestions', suggestions: [] });
    if (action === 'explain') return explain ? explain(url) : response({ ok: true, answer: 'A spoiler-free explanation.' });
    throw new Error(`Unexpected action ${action}`);
  };
  w.eval(matcherSource);
  w.eval(overlaySource);
  w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
  await w.MX_AI.status();
  return { dom, w, calls, currentStatus };
}

test('overlay resolves typed suggestions exactly and opens the stored player item', async () => {
  const { dom, w } = await harness({
    search: () => response({
      ok: true, answer: 'Found Dune', intent: { type: 'movie' }, suggestions: ['Dune'],
      suggestionDetails: [{ title: 'Dune', year: 2021, type: 'movie' }]
    })
  });
  const exact = { id: 'tt0000002', title: 'Dune', type: 'movie', year: '2021' };
  let options;
  w.API = {
    search: async (_query, received) => {
      options = received;
      return {
        movies: [{ id: 'wrong', title: 'Dune: Part Two', type: 'movie', year: '2024' }, exact],
        series: [{ id: 'wrong-series', title: 'Dune', type: 'series', year: '2021' }]
      };
    }
  };
  w.openPlayer = (item) => { w.played = item; return Promise.resolve(); };
  try {
    w.MX_AI.open('Dune');
    await waitFor(() => w.document.querySelector('.mxai-result'));
    assert.equal(options.ai, false);
    assert.deepEqual(Object.keys(options), ['ai']);
    assert.equal(w.document.querySelectorAll('.mxai-result').length, 1);
    assert.match(w.document.querySelector('.mxai-result').textContent, /Dune/);
    assert.doesNotMatch(w.document.querySelector('.mxai-result').textContent, /Part Two/);
    w.document.querySelector('.mxai-result').click();
    await waitFor(() => w.played);
    assert.equal(w.played, exact);
  } finally { dom.window.close(); }
});

test('overlay rejects same-title results with the wrong year or media type', async () => {
  const { dom, w } = await harness({
    search: () => response({
      ok: true, answer: 'Checking', intent: { type: 'movie' }, suggestions: ['Dune'],
      suggestionDetails: [{ title: 'Dune', year: 2021, type: 'movie' }]
    })
  });
  w.API = {
    search: async () => ({
      movies: [{ id: 'wrong-year', title: 'Dune', type: 'movie', year: '2024' }],
      series: [{ id: 'wrong-type', title: 'Dune', type: 'series', year: '2021' }]
    })
  };
  try {
    w.MX_AI.open('Dune');
    await waitFor(() => w.document.getElementById('mxAiBody').textContent.includes('no exact title/year/type match'));
    assert.equal(w.document.querySelectorAll('.mxai-result').length, 0);
  } finally { dom.window.close(); }
});

test('enabled=false prevents opening AI Search and issuing a search request', async () => {
  const { dom, w, calls } = await harness({ status: { enabled: false } });
  try {
    w.MX_AI.open('Dune');
    assert.equal(w.document.getElementById('mxAiOverlay').hidden, true);
    assert.equal(calls.filter((call) => call.action === 'search').length, 0);
    assert.ok(w.document.documentElement.classList.contains('mx-ai-search-disabled'));
  } finally { dom.window.close(); }
});

test('allowExplain=false prevents the Explain request', async () => {
  const { dom, w, calls } = await harness({ status: { allowExplain: false } });
  try {
    await w.MX_AI.explain({ title: 'Dune', year: 2021, type: 'movie' });
    assert.equal(w.document.getElementById('mxAiExplain').hidden, true);
    assert.equal(calls.filter((call) => call.action === 'explain').length, 0);
    assert.ok(w.document.documentElement.classList.contains('mx-ai-explain-disabled'));
  } finally { dom.window.close(); }
});

test('allowSearch=false blocks Search without blocking independent Explain', async () => {
  const { dom, w, calls } = await harness({ status: { allowSearch: false } });
  try {
    w.MX_AI.open('Dune');
    assert.equal(w.document.getElementById('mxAiOverlay').hidden, true);
    assert.equal(calls.filter((call) => call.action === 'search').length, 0);
    assert.ok(w.document.documentElement.classList.contains('mx-ai-search-disabled'));
    assert.ok(!w.document.documentElement.classList.contains('mx-ai-explain-disabled'));
    await w.MX_AI.explain({ title: 'Dune', year: 2021, type: 'movie' });
    await waitFor(() => w.document.getElementById('mxAiExplainBody').textContent.includes('spoiler-free'));
    assert.equal(calls.filter((call) => call.action === 'explain').length, 1);
  } finally { dom.window.close(); }
});

test('clearing the overlay query invalidates an older response', async () => {
  let releaseSearch;
  const { dom, w } = await harness({
    search: () => new Promise((resolve) => {
      releaseSearch = () => resolve(response({ ok: true, answer: 'Old answer', suggestions: ['Old title'] }));
    })
  });
  try {
    w.MX_AI.open('old query');
    await waitFor(() => typeof releaseSearch === 'function');
    const input = w.document.getElementById('mxAiInput');
    input.value = '';
    input.dispatchEvent(new w.Event('input', { bubbles: true }));
    releaseSearch();
    await new Promise((resolve) => setTimeout(resolve, 75));
    assert.ok(!w.document.getElementById('mxAiBody').textContent.includes('Old answer'));
    assert.ok(w.document.getElementById('mxAiBody').textContent.includes('Ask anything'));
  } finally { dom.window.close(); }
});
