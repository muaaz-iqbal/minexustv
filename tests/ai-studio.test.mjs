import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('Gemini core uses Google free models and never a deprecated 2.5 model', () => {
  const src = read('lib/ai.js');
  assert.match(src, /DEFAULT_AI_MODEL = FAST_AI_MODEL/, 'fast Lite must be the default model');
  assert.match(src, /FAST_AI_MODEL = 'gemini-3\.5-flash-lite'/, 'default must be Gemini 3.5 Flash-Lite');
  assert.match(src, /gemini-3\.8-flash/, 'balanced Flash model must remain offered');
  assert.match(src, /gemini-4-hydrogen/, 'newest free model must be offered');
  for (const m of ['gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']) {
    assert.ok(src.includes(m), `missing free model ${m}`);
  }
  assert.ok(!/gemini-2\.5/.test(src), 'deprecated gemini-2.5 models must not appear');
});

test('Gemini core calls the official generativelanguage endpoint and parses structured JSON', () => {
  const src = read('lib/ai.js');
  assert.match(src, /https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models/);
  assert.match(src, /responseFormat/);
  assert.match(src, /APPLICATION_JSON/);
  assert.match(src, /schema/);
  assert.ok(!/generationConfig\.responseMimeType\s*=/.test(src), 'deprecated responseMimeType must not be used');
  assert.match(src, /SEARCH_SCHEMA/);
  assert.match(src, /EXPLAIN_SCHEMA/);
  assert.ok(/x-goog-api-key|[?&]key=\$\{encodeURIComponent\(key\)\}/.test(src), 'Gemini key must be transmitted (header or query param)');
  assert.match(src, /aiSearch/, 'must expose aiSearch');
  assert.match(src, /aiExplain/, 'must expose aiExplain');
  assert.match(src, /aiStatus/, 'must expose aiStatus');
});

test('API key is resolved from env first, then the admin-only RTDB node', () => {
  const src = read('lib/ai.js');
  assert.match(src, /process\.env\.GEMINI_API_KEY/);
  assert.match(src, /process\.env\.GOOGLE_AI_API_KEY/);
  assert.match(src, /private_config\/ai\.json/);
  assert.match(src, /geminiKey/);
  // never write the key into the public config node
  assert.ok(!/app_config\/ai\.json[^\n]*geminiKey/.test(src), 'key must not be written to the public app_config node');
});

test('AI endpoint is folded into api/seo-verify.js so the 12-function cap still holds', () => {
  const files = fs.readdirSync(path.join(root, 'api')).filter((f) => f.endsWith('.js'));
  assert.ok(files.length <= 12, `Vercel Hobby allows 12 functions, found ${files.length}`);
  assert.ok(!fs.existsSync(path.join(root, 'api', 'ai-search.js')), 'no new api/ai-search.js file');

  const src = read('api/seo-verify.js');
  assert.match(src, /mode === 'ai'/);
  assert.match(src, /aiStatus\(\)/);
  assert.match(src, /aiSearch\(\{ query:/);
  assert.match(src, /aiExplain\(/);
  assert.match(src, /checkRateLimit\(/, 'AI endpoint must be rate limited');
  assert.match(src, /no_key/);
  assert.match(src, /unknown_action/);
  const core = read('lib/ai.js');
  assert.match(core, /ai_disabled/);
  assert.match(core, /empty_query/);
  assert.match(src, /ai_error/, 'endpoint must map upstream failures to ai_error');
});

test('AI status never leaks the API key', () => {
  const src = read('lib/ai.js');
  const statusBlock = src.slice(src.indexOf('export async function aiStatus'));
  assert.ok(statusBlock.length > 0, 'aiStatus must be exported');
  assert.ok(!/return\s*\{[^}]*\bkey\b\s*[,}]/.test(statusBlock), 'aiStatus must not return the raw key');
  assert.match(statusBlock, /keySource/);
});

test('frontend AI Search overlay is wired into the site', () => {
  const html = read('index.html');
  assert.match(html, /<script src="\/js\/ai-search\.js\?v=/, 'ai-search.js must be loaded');
  assert.match(html, /data-mxai-open-search/, 'visible AI entry point must exist');
  assert.match(html, /data-mxai-q=/, 'AI quick prompt chips must exist');
});

test('AI Explain hook is available for detail pages and admin control', () => {
  const src = read('js/ai-search.js');
  assert.match(src, /data-mxai-explain/);
  assert.match(src, /action=' \+ encodeURIComponent\(action\)/);
  assert.match(src, /'explain'/);
  assert.match(src, /MX_AI/);
  assert.match(src, /mxai-overlay/);
  assert.match(src, /mxai-shell/);
  assert.match(src, /mxai-answer/);
});

test('AI Studio settings are editable from the admin control room', () => {
  const html = read('admin.html');
  assert.match(html, /id="tab-ai"/);
  assert.match(html, /id="aiConfigForm"/);
  assert.match(html, /id="aiApiKey"/);
  assert.match(html, /id="aiModel"/);
  assert.match(html, /id="aiEnabled"/);
  assert.match(html, /app_config\/ai/);
  assert.match(html, /private_config\/ai/);
  for (const m of ['gemini-3.8-flash', 'gemini-4-hydrogen', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']) {
    assert.ok(html.includes(m), `admin model dropdown missing ${m}`);
  }
  assert.ok(!/gemini-2\.5/.test(html), 'admin must not offer deprecated models');
});

test('AI Explain is reachable from the hero spotlight', () => {
  const html = read('index.html');
  assert.match(html, /id="heroAiBtn"[^>]*data-mxai-explain/);
  assert.match(html, /MX_AI\.explain\(item\)/);
  const css = read('css/cinema-grade.css');
  assert.match(css, /\.mxai-hero-btn/);
});

test('AI styles are present with a reduced-motion fallback', () => {
  const css = read('css/cinema-grade.css');
  assert.match(css, /AI STUDIO/);
  assert.match(css, /\.mxai-fab/);
  assert.match(css, /\.mxai-shell/);
  assert.match(css, /\.mxai-aurora/);
  assert.match(css, /\.mxai-result/);
  assert.match(css, /\.mxai-explain-card/);
  assert.match(css, /prefers-reduced-motion/);
});

test('service worker cache was bumped for the AI Studio release', () => {
  const src = read('sw.js');
  assert.match(src, /mizanflix-cinema-v40-20261230perf/);
});

test('hidden AI layers never swallow clicks (the [hidden] display guard)', () => {
  const css = read('css/cinema-grade.css');
  // Both layers set display:flex, so an explicit [hidden] rule is required —
  // otherwise an invisible full-screen layer covers the page and blocks every click.
  assert.match(css, /\.mxai-overlay\[hidden\][\s\S]{0,80}display:\s*none/);
  assert.match(css, /\.mxai-explain\[hidden\][\s\S]{0,80}display:\s*none/);
});

test('the catalog API is exposed to external scripts', () => {
  const html = read('index.html');
  assert.match(html, /window\.API = API;/, 'js/ai-search.js resolves results through window.API');
});

test('home search row keeps the AI button beside the search box', () => {
  const html = read('index.html');
  assert.match(html, /class="mx-search-row"/);
  assert.match(html, /<div class="mx-search-row">\s*<div class="search-box-container">/);
  const css = read('css/cinema-grade.css');
  assert.match(css, /\.mx-search-row\{display:flex/);
  assert.match(css, /\.mx-search-row \.search-box-container\{flex:1/);
});

test('AI button styling follows the site theme, including light theme', () => {
  const css = read('css/cinema-grade.css');
  assert.match(css, /html\.light-theme \.mxai-inline/);
  assert.match(css, /html\.light-theme \.mxai-inline-hint-chip/);
  assert.match(css, /var\(--font/);
});

test('home prompt chips open the overlay before searching', () => {
  const src = read('js/ai-search.js');
  const chipBlock = src.slice(src.indexOf("var chip = t.closest('[data-mxai-q]')"));
  assert.match(chipBlock.slice(0, 500), /open\(chip\.getAttribute\('data-mxai-q'\)/);
});

test('AI Explain uses the element title, never the button label', () => {
  const src = read('js/ai-search.js');
  const explainBlock = src.slice(src.indexOf("var ex = t.closest('[data-mxai-explain]')"));
  const head = explainBlock.slice(0, 600);
  assert.match(head, /getAttribute\('data-mxai-explain'\)/);
  assert.match(head, /if \(!exTitle\) return;/);
  assert.ok(!/textContent\.trim\(\)/.test(head), 'must not fall back to the button label');
});

test('Gemini auth / quota / model failures are reported distinctly', () => {
  const core = read('lib/ai.js');
  assert.match(core, /'ai_auth'/);
  assert.match(core, /'ai_quota'/);
  assert.match(core, /'ai_model'/);
  const api = read('api/seo-verify.js');
  assert.match(api, /e\.code/);
  const ui = read('js/ai-search.js');
  for (const code of ['ai_auth', 'ai_quota', 'ai_model']) {
    assert.ok(ui.includes(`'${code}'`), `frontend must explain ${code}`);
  }
});

test('a diagnose action probes the key without ever returning it', () => {
  const core = read('lib/ai.js');
  assert.match(core, /export async function diagnoseAi/);
  assert.match(core, /keyLooksLike/);
  assert.match(core, /keyLength/);
  assert.match(core, /configuredModelAvailable/);
  // the raw key must never be part of the report
  const diag = core.slice(core.indexOf('export async function diagnoseAi'));
  assert.ok(!/key:\s*key/.test(diag), 'diagnose must not echo the raw key');
  assert.ok(!/key:\s*encodeURIComponent/.test(diag));

  const api = read('api/seo-verify.js');
  assert.match(api, /action === 'diagnose'/);
  assert.match(api, /ai-diagnose/, 'diagnose needs its own stricter rate-limit bucket');
});

test('the overlay surfaces Google\'s own error wording', () => {
  const src = read('js/ai-search.js');
  assert.match(src, /function errorHtml\(err, query, detail\)/);
  assert.match(src, /Google says:/);
  assert.match(src, /ai && \(ai\.detail \|\| ai\.message\)/);
});

test('the admin panel can run the key diagnosis', () => {
  const html = read('admin.html');
  assert.match(html, /id="aiDiagnoseBtn"/);
  assert.match(html, /action=diagnose/);
  assert.match(html, /Key source/);
});
