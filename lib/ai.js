/* Mizanflix Cinema — AI Studio core (Google Gemini)
 * ---------------------------------------------------------------------------
 * Server-side only. The Gemini API key NEVER reaches the browser.
 *
 * Key resolution order:
 *   1. process.env.GEMINI_API_KEY / GOOGLE_AI_API_KEY / GEMINI_KEY
 *   2. Firebase RTDB `private_config/ai.json` -> `geminiKey`
 *      (that node is admin-only in database.rules.json, so it is read with a
 *       short-lived OAuth token minted from the project service account)
 *
 * Non-secret settings live in the public `app_config/ai.json` node so the
 * client can render the right UI without an extra round trip.
 * ---------------------------------------------------------------------------
 */
import crypto from 'node:crypto';
import { RTDB_BASE } from './domain.js';

/* Stable model IDs verified against Google's model catalogue (2026-12).
 * Flash-Lite is the default for this short, structured JSON workload. */
export const FAST_AI_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_AI_MODEL = FAST_AI_MODEL;

export const AI_MODELS = [
  { id: FAST_AI_MODEL, label: 'Gemini 3.5 Flash-Lite', note: 'Recommended · fastest, low-latency structured responses' },
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', note: 'Balanced quality and speed' },
  { id: 'gemini-4-hydrogen', label: 'Gemini Hydrogen', note: 'High quality · 1M context · more thinking tokens' },
  { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash', note: 'Balanced speed and capability' },
  { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite', note: 'Stable legacy Flash-Lite' }
];

/**
 * Gemini 3.6 and newer silently ignore `temperature` in GenerateContent.
 * Keep the admin setting for older Flash-Lite models, but never send a field
 * that the selected model will ignore and report as though it were applied.
 */
export function modelSupportsTemperature(model) {
  const match = /^gemini-(\d+)\.(\d+)-/.exec(String(model || ''));
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return major < 3 || (major === 3 && minor < 6);
}

/* thinkingLevel is a Gemini 3+ generation setting. Use the lowest level
   supported by each model: MINIMAL is supported by Flash-Lite and Gemini
   3.6, but is deliberately NOT sent to Gemini 3.8 or Gemini 4. */
export function modelSupportsThinkingLevel(model) {
  const match = /^gemini-(\d+)(?:\.|-)/.exec(String(model || ''));
  return Boolean(match && Number(match[1]) >= 3);
}

export function thinkingLevelForModel(model) {
  const id = String(model || '');
  if (/^gemini-3\.(?:5|6)-/.test(id) || /^gemini-3\.1-flash-lite/.test(id)) return 'MINIMAL';
  return modelSupportsThinkingLevel(id) ? 'LOW' : '';
}

/* max_output_tokens includes thinking tokens. These floors keep short JSON
   responses from being cut off while still allowing the admin to cap cost. */
export const MIN_AI_OUTPUT_TOKENS = 1024;
export const MAX_AI_OUTPUT_TOKENS = 2048;
const DEFAULT_AI_OUTPUT_TOKENS = 1024;

export const DEFAULT_PERSONA =
  'You are the Mizanflix Cinema AI concierge. You help viewers find movies and web series to watch. ' +
  'You are warm, concise and never invent titles that do not exist. You answer in the same language ' +
  'the visitor writes in (Urdu, Roman Urdu, Hindi or English).';

export const DEFAULT_AI_CONFIG = {
  enabled: true,
  allowSearch: true,
  model: DEFAULT_AI_MODEL,
  persona: DEFAULT_PERSONA,
  temperature: 0.35,
  maxTokens: DEFAULT_AI_OUTPUT_TOKENS,
  maxResults: 5,
  allowExplain: true
};

const CONFIG_TTL_MS = 15_000;
const TOKEN_TTL_MS = 55 * 60_000;

const _cache = { config: null, configAt: 0, token: null, tokenExp: 0 };

function b64url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function clampNum(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function outputTokenLimit(value, fallback = DEFAULT_AI_OUTPUT_TOKENS) {
  return Math.round(clampNum(value, MIN_AI_OUTPUT_TOKENS, MAX_AI_OUTPUT_TOKENS, fallback));
}

function cleanText(value, max = 500) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function parseYear(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1888 || n > 2100) return null;
  return n;
}

function stringArray(value, max = 5) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v) => typeof v === 'string' && v.trim())
    .map((v) => v.trim().slice(0, 160))
    .slice(0, max);
}

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

/** Public, non-secret AI settings from app_config/ai.json. */
export async function getAiConfig(force = false) {
  const now = Date.now();
  if (!force && _cache.config && now - _cache.configAt < CONFIG_TTL_MS) return _cache.config;

  const cfg = { ...DEFAULT_AI_CONFIG };
  try {
    const r = await fetch(`${RTDB_BASE}/app_config/ai.json`, { signal: AbortSignal.timeout(2500) });
    if (r.ok) {
      const j = await r.json();
      if (j && typeof j === 'object' && !Array.isArray(j)) {
        if (typeof j.enabled === 'boolean') cfg.enabled = j.enabled;
        if (typeof j.allowSearch === 'boolean') cfg.allowSearch = j.allowSearch;
        if (typeof j.allowExplain === 'boolean') cfg.allowExplain = j.allowExplain;
        if (AI_MODELS.some((m) => m.id === j.model)) cfg.model = j.model;
        if (typeof j.persona === 'string' && j.persona.trim()) cfg.persona = j.persona.trim().slice(0, 2000);
        cfg.temperature = clampNum(j.temperature, 0, 1, cfg.temperature);
        /* A small cap can be consumed entirely by Gemini's internal thinking
           tokens, producing an empty/truncated JSON response. Keep a safe
           floor; the admin UI uses the same range. */
        cfg.maxTokens = outputTokenLimit(j.maxTokens, cfg.maxTokens);
        cfg.maxResults = Math.round(clampNum(j.maxResults, 1, 8, cfg.maxResults));
      }
    }
  } catch (_) {
    /* fall back to defaults — the feature simply stays on its safe defaults */
  }

  _cache.config = cfg;
  _cache.configAt = Date.now();
  return cfg;
}

/* ------------------------------------------------------------------ */
/* Key plumbing                                                        */
/* ------------------------------------------------------------------ */

/**
 * Mint a short-lived Google OAuth token from the project service account so
 * the function can read the admin-only `private_config` node.
 * Returns null when no usable service account is configured.
 */
async function getRtdbAccessToken() {
  const now = Date.now();
  if (_cache.token && now < _cache.tokenExp) return _cache.token;

  const raw = process.env.FCM_SERVICE_ACCOUNT_JSON ||
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON ||
    process.env.FIREBASE_SERVICE_ACCOUNT_MINEXUSTVS;
  if (!raw) return null;

  let sa;
  try {
    sa = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch (_) {
    /* Some deployment platforms base64-encode the JSON environment value. */
    try {
      sa = JSON.parse(Buffer.from(String(raw), 'base64').toString('utf8'));
    } catch (_) {
      return null;
    }
  }
  if (!sa || !sa.client_email || !sa.private_key) return null;

  try {
    const iat = Math.floor(now / 1000);
    const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claim = b64url(
      JSON.stringify({
        iss: sa.client_email,
        scope: 'https://www.googleapis.com/auth/firebase.database',
        aud: 'https://oauth2.googleapis.com/token',
        iat,
        exp: iat + 3600
      })
    );
    const input = `${header}.${claim}`;
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(input);
    const assertion = `${input}.${b64url(signer.sign(sa.private_key))}`;

    const r = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion
      }),
      signal: AbortSignal.timeout(6000)
    });
    if (!r.ok) return null;
    const j = await r.json();
    if (!j || !j.access_token) return null;
    _cache.token = j.access_token;
    _cache.tokenExp = now + Math.max(60_000, (Number(j.expires_in) || 3600) * 1000 - 300_000);
    return _cache.token;
  } catch (_) {
    return null;
  }
}

/** Resolve the Gemini key without ever exposing it to a client. */
export async function getGeminiKey() {
  const env =
    process.env.GEMINI_API_KEY || process.env.GOOGLE_AI_API_KEY || process.env.GEMINI_KEY || '';
  if (env && String(env).trim()) return { key: String(env).trim(), source: 'env' };

  const token = await getRtdbAccessToken();
  if (!token) return { key: null, source: null, error: 'rtdb_key_unavailable' };
  try {
    const r = await fetch(`${RTDB_BASE}/private_config/ai.json?auth=${encodeURIComponent(token)}`, {
      signal: AbortSignal.timeout(5000)
    });
    if (!r.ok) return { key: null, source: null, error: 'rtdb_key_unavailable' };
    const j = await r.json();
    if (j && typeof j.geminiKey === 'string' && j.geminiKey.trim()) {
      return { key: j.geminiKey.trim(), source: 'database' };
    }
    return { key: null, source: null };
  } catch (_) {
    return { key: null, source: null, error: 'rtdb_key_unavailable' };
  }
}

/* ------------------------------------------------------------------ */
/* Gemini transport                                                    */
/* ------------------------------------------------------------------ */

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

function aiError(code, message, status = 502, detail = '') {
  const err = new Error(message);
  err.code = code;
  err.status = status;
  err.detail = cleanText(detail, 500);
  return err;
}

function classifyGeminiError(status, googleStatus, message) {
  const text = String(message || '').toLowerCase();
  if (/quota|rate limit|resource_exhausted|resource exhausted/.test(text)) return 'ai_quota';
  if (status === 429) return 'ai_quota';
  if (/model.*(not found|not available|unsupported)|not found.*model|unknown model/.test(text)) return 'ai_model';
  if (status === 404) return 'ai_model';
  if (status === 401 || status === 403 || /api key|api_key|unauthenticated|permission denied/.test(text)) return 'ai_auth';
  if (/thinking|schema|responseformat|response format|temperature|invalid.argument|invalid_argument/.test(text)) return 'ai_config';
  return 'ai_error';
}

function withoutKey(value, key) {
  let text = String(value || '');
  if (key) {
    text = text.split(String(key)).join('[redacted]');
    try { text = text.split(encodeURIComponent(key)).join('[redacted]'); } catch (_) {}
  }
  return cleanText(text, 500);
}

/**
 * Call Gemini generateContent. Returns the model's text, or throws a
 * actionable, non-secret error. The API key is sent in a header, not a URL.
 */
export async function callGemini({ key, model, system, prompt, json, schema, temperature, maxTokens, thinkingLevel } = {}) {
  if (!key) throw aiError('no_key', 'No Gemini API key is configured.', 503);
  const url = `${GEMINI_BASE}/${encodeURIComponent(model)}:generateContent`;
  const generationConfig = {
    /* The cap includes thought tokens. Never allow a legacy 256-token saved
       setting to truncate structured Search or Explain responses. */
    maxOutputTokens: outputTokenLimit(maxTokens)
  };
  const selectedThinkingLevel = thinkingLevel || thinkingLevelForModel(model);
  if (modelSupportsThinkingLevel(model) && selectedThinkingLevel) {
    /* Flash-Lite uses MINIMAL for near-off thinking and lowest latency.
       Gemini 3.8/4 use LOW because MINIMAL is not supported there. */
    generationConfig.thinkingConfig = { thinkingLevel: String(selectedThinkingLevel).toUpperCase() };
  }
  if (modelSupportsTemperature(model)) {
    /* Preserve an explicit zero: `value || fallback` would turn 0 into 0.35. */
    generationConfig.temperature = clampNum(temperature, 0, 1, 0.35);
  }
  const body = {
    contents: [{ role: 'user', parts: [{ text: String(prompt || '').slice(0, 8000) }] }],
    generationConfig
  };
  if (json && schema) {
    /* Current GenerateContent structured-output shape. The older
       responseMimeType + responseSchema fields are deprecated by Google. */
    generationConfig.responseFormat = {
      text: { mimeType: 'APPLICATION_JSON', schema }
    };
  }
  if (system) body.systemInstruction = { parts: [{ text: String(system).slice(0, 4000) }] };

  let r;
  try {
    r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': String(key) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(24_000)
    });
  } catch (e) {
    const timedOut = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
    throw aiError(timedOut ? 'ai_timeout' : 'ai_network', timedOut ? 'Gemini took too long to respond.' : 'Could not reach Gemini.', timedOut ? 504 : 502, String((e && e.message) || e));
  }

  if (!r.ok) {
    const detail = await r.text().catch(() => '');
    let googleMessage = '';
    let googleStatus = '';
    try {
      const j = JSON.parse(detail);
      googleMessage = (j.error && (j.error.message || j.error.status)) || '';
      googleStatus = (j.error && j.error.status) || '';
    } catch (_) { /* keep the raw response as detail */ }
    const message = withoutKey(googleMessage || `Gemini HTTP ${r.status}`, key);
    const err = aiError(
      classifyGeminiError(r.status, googleStatus, message),
      message || `Gemini HTTP ${r.status}`,
      r.status,
      withoutKey(detail || googleMessage, key)
    );
    throw err;
  }

  let data;
  try { data = await r.json(); } catch (_) {
    throw aiError('ai_bad_response', 'Gemini returned invalid JSON.', 502);
  }
  const candidate = data?.candidates?.[0];
  const finishReason = candidate?.finishReason || '';
  const parts = candidate?.content?.parts;
  const text = Array.isArray(parts)
    ? parts.map((p) => (p && typeof p.text === 'string' ? p.text : '')).join('').trim()
    : '';
  const block = data?.promptFeedback?.blockReason;

  if (block || finishReason === 'SAFETY') {
    throw aiError('ai_blocked', 'Gemini blocked this request.', 422, block || finishReason);
  }
  if (finishReason === 'MAX_TOKENS') {
    throw aiError(
      'ai_incomplete',
      'Gemini ran out of output tokens before finishing. Increase Max Output Tokens or choose a faster model.',
      502,
      `finishReason=${finishReason}`
    );
  }
  if (!text) {
    throw aiError('ai_empty', 'Gemini returned an empty response. Please try again.', 502, finishReason || 'no text parts');
  }
  return text;
}

const FAST_FALLBACK_ERROR_CODES = new Set(['ai_incomplete', 'ai_empty', 'ai_bad_response']);

/**
 * Run a generation request, then make one fast-Lite attempt when the model
 * returns a truncated, empty, or unreadable response. Authentication, quota,
 * safety, and configuration errors are never retried or hidden.
 *
 * `parseResponse` optionally validates/parses the text inside the same retry
 * boundary. It receives the model text and may return any value; without it,
 * this helper returns the text as before.
 */
export async function callGeminiWithFastFallback(options = {}) {
  const { parseResponse, ...generationOptions } = options;
  const model = generationOptions.model || DEFAULT_AI_MODEL;
  const maxTokens = outputTokenLimit(generationOptions.maxTokens);
  const thinkingLevel = generationOptions.thinkingLevel || thinkingLevelForModel(model);
  const request = { ...generationOptions, model, maxTokens, thinkingLevel };

  const run = async (requestOptions) => {
    const text = await callGemini(requestOptions);
    return parseResponse ? parseResponse(text) : text;
  };

  try {
    return await run(request);
  } catch (error) {
    if (!FAST_FALLBACK_ERROR_CODES.has(error && error.code)) throw error;

    const fallbackThinking = thinkingLevelForModel(FAST_AI_MODEL);
    const alreadyFastAndMaxed = model === FAST_AI_MODEL &&
      maxTokens === MAX_AI_OUTPUT_TOKENS && thinkingLevel === fallbackThinking;
    if (alreadyFastAndMaxed) throw error;

    return run({
      ...request,
      model: FAST_AI_MODEL,
      maxTokens: MAX_AI_OUTPUT_TOKENS,
      thinkingLevel: fallbackThinking
    });
  }
}

/** Best-effort JSON extraction from a model reply. */
export function parseJsonLoose(text) {
  if (!text) return null;
  const raw = String(text).trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try {
    return JSON.parse(raw);
  } catch (_) {}
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try {
      return JSON.parse(raw.slice(start, end + 1));
    } catch (_) {}
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Prompts                                                             */
/* ------------------------------------------------------------------ */

const SEARCH_INSTRUCTION = `Turn the visitor's natural-language request into a structured search plan for a movie and web-series catalog.

Return ONLY a JSON object with exactly these keys:
{
  "answer": "one short friendly sentence (max 18 words) describing what you understood",
  "type": "movie" | "series" | "mixed",
  "genres": ["TMDB genre names"],
  "yearMin": "2020" or "",
  "yearMax": "2020" or "",
  "keywords": ["2-5 search keywords"],
  "mood": "short phrase describing the vibe, or empty string",
  "suggestions": [{"title": "real title", "year": 2020, "type": "movie" | "series"}]
}

Rules:
- "genres" must use real TMDB genre names in English: Action, Adventure, Animation, Comedy, Crime, Documentary, Drama, Family, Fantasy, History, Horror, Music, Mystery, Romance, Science Fiction, Thriller, War, Western.
- Set yearMin/yearMax to a four-digit year string only when the request implies an era or decade; otherwise use an empty string.
- "suggestions" must contain real titles that actually exist. Never invent one. Use the most likely English title. Include the correct movie/series type and year when known.
- "answer" must be written in the same language the visitor used (Urdu, Roman Urdu, Hindi or English).
- If the request is vague, make a sensible best guess rather than refusing.`;

const EXPLAIN_INSTRUCTION = `Explain a movie or web series to a viewer who has NOT watched it.

Return ONLY a JSON object with exactly these keys:
{
  "answer": "2-3 sentence plain-language explanation of what this title is about, with no major spoilers",
  "vibe": "one short phrase describing the feel (e.g. 'slow-burn psychological thriller')",
  "whyWatch": "1-2 sentences on why someone should watch it",
  "similar": ["up to 3 real, well-known similar titles"]
}

Rules:
- No major spoilers: never reveal the ending or the central twist.
- Never invent plot facts. If you are unsure, stay general and honest.
- "answer", "vibe" and "whyWatch" must be in the same language the visitor used.
- "similar" must be real titles that actually exist.`;

/* ------------------------------------------------------------------ */
/* High-level actions                                                  */
/* ------------------------------------------------------------------ */

export async function aiStatus() {
  /* Status is also the admin's live settings read, so do not serve a stale
     config after Save AI Settings. */
  const cfg = await getAiConfig(true);
  const { key, source, error } = await getGeminiKey();
  return {
    ok: true,
    enabled: cfg.enabled,
    allowSearch: cfg.allowSearch,
    configured: Boolean(key),
    keySource: source || 'none',
    keyError: error || null,
    model: cfg.model,
    models: AI_MODELS,
    allowExplain: cfg.allowExplain,
    maxTokens: cfg.maxTokens,
    maxResults: cfg.maxResults,
    temperature: cfg.temperature,
    temperatureSupported: modelSupportsTemperature(cfg.model),
    thinkingLevel: thinkingLevelForModel(cfg.model) || null,
    fallbackModel: FAST_AI_MODEL,
    provider: 'Google Gemini'
  };
}

/* ------------------------------------------------------------------ */
/* Diagnostics — proves whether the configured key is actually usable  */
/* ------------------------------------------------------------------ */

/**
 * Resolve the key the same way the live endpoint does, then probe Google's
 * read-only model-list endpoint with it. Returns the reason Google gave,
 * never the key itself. This is admin-only at the HTTP boundary.
 */
export async function diagnoseAi() {
  const cfg = await getAiConfig(true);
  const { key, source, error } = await getGeminiKey();
  const out = {
    ok: true,
    enabled: cfg.enabled,
    model: cfg.model,
    keySource: source || 'none',
    keyError: error || null,
    keyLength: key ? key.length : 0,
    keyLooksLike: !key ? 'none'
      : /^AIza/.test(key) ? 'AIza… (standard Google API key)'
        : /^AQ\./.test(key) ? 'AQ.… (new-format Google API key)'
          : 'other',
    probe: null
  };

  if (!key) {
    out.probe = { ok: false, status: 0, message: 'No API key configured — set one in AI Studio or as GEMINI_API_KEY.' };
    return out;
  }

  try {
    const r = await fetch(GEMINI_BASE, {
      headers: { 'x-goog-api-key': String(key) },
      signal: AbortSignal.timeout(12_000)
    });
    const text = await r.text();
    if (r.ok) {
      let ids = [];
      try {
        const j = JSON.parse(text);
        ids = (j.models || []).map((m) => m && m.name).filter(Boolean).slice(0, 100);
      } catch (_) { /* keep ids empty */ }
      out.probe = {
        ok: true,
        status: r.status,
        message: 'Google accepted the key.',
        modelCount: ids.length,
        models: ids,
        configuredModelAvailable: ids.some((id) => String(id).indexOf(cfg.model) !== -1)
      };
    } else {
      let msg = text.slice(0, 400);
      try {
        const j = JSON.parse(text);
        msg = (j.error && (j.error.message || j.error.status)) || msg;
      } catch (_) { /* keep raw text */ }
      out.probe = { ok: false, status: r.status, message: withoutKey(msg, key) };
    }
  } catch (e) {
    out.probe = { ok: false, status: 0, message: 'Could not reach Google: ' + String((e && e.message) || e).slice(0, 200) };
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Structured-output schemas (keeps the model reply machine-readable) */
/* ------------------------------------------------------------------ */

const SEARCH_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    answer: { type: 'string' },
    type: { type: 'string', enum: ['movie', 'series', 'mixed'] },
    genres: { type: 'array', items: { type: 'string' } },
    keywords: { type: 'array', items: { type: 'string' } },
    mood: { type: 'string' },
    /* Empty strings are used instead of null because some structured-output
       implementations do not support nullable integer fields. */
    yearMin: { type: 'string' },
    yearMax: { type: 'string' },
    suggestions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          title: { type: 'string' },
          year: { type: 'integer' },
          type: { type: 'string', enum: ['movie', 'series'] }
        },
        required: ['title', 'type']
      }
    }
  },
  required: ['answer', 'type', 'suggestions']
};

const EXPLAIN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    answer: { type: 'string' },
    vibe: { type: 'string' },
    whyWatch: { type: 'string' },
    similar: { type: 'array', items: { type: 'string' } }
  },
  required: ['answer']
};

function normalizeSuggestion(value, fallbackType = 'movie') {
  const type = fallbackType === 'series' ? 'series' : 'movie';
  if (typeof value === 'string' && value.trim()) {
    return { title: value.trim().slice(0, 180), year: null, type };
  }
  if (!value || typeof value !== 'object') return null;
  const title = cleanText(value.title, 180);
  if (!title) return null;
  const suggestionType = ['movie', 'series'].includes(value.type) ? value.type : type;
  return { title, year: parseYear(value.year), type: suggestionType };
}

function badModelResponse(detail) {
  return aiError('ai_bad_response', 'Gemini returned an unreadable response. Please try again.', 502, detail);
}

function parseModelJson(text, answerLimit) {
  const parsed = parseJsonLoose(text);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw badModelResponse(String(text || '').slice(0, 300));
  }
  if (!cleanText(parsed.answer, answerLimit)) throw badModelResponse('missing answer');
  return parsed;
}

export async function aiSearch({ query, language }) {
  const cfg = await getAiConfig();
  if (!cfg.enabled) return { ok: false, error: 'ai_disabled' };
  if (!cfg.allowSearch) return { ok: false, error: 'search_disabled' };
  const q = String(query || '').trim().slice(0, 500);
  if (!q) return { ok: false, error: 'empty_query' };
  const { key } = await getGeminiKey();
  if (!key) return { ok: false, error: 'no_key' };

  const parsed = await callGeminiWithFastFallback({
    key,
    model: cfg.model,
    system: `${cfg.persona}\n\n${SEARCH_INSTRUCTION}\nReturn at most ${cfg.maxResults} suggestions.`,
    prompt: `Visitor request: ${q}${language ? `\nVisitor language hint: ${language}` : ''}`,
    json: true,
    schema: SEARCH_SCHEMA,
    temperature: cfg.temperature,
    maxTokens: cfg.maxTokens,
    parseResponse: (text) => parseModelJson(text, 300)
  });

  const answer = cleanText(parsed.answer, 300);

  /* A mixed request still needs a concrete type for every catalog lookup. */
  const fallbackType = parsed.type === 'series' ? 'series' : 'movie';
  const suggestionDetails = (Array.isArray(parsed.suggestions) ? parsed.suggestions : [])
    .map((s) => normalizeSuggestion(s, fallbackType))
    .filter(Boolean)
    .slice(0, cfg.maxResults);
  const genres = stringArray(parsed.genres, 5);
  const keywords = stringArray(parsed.keywords, 5);
  const yearMin = parseYear(parsed.yearMin);
  const parsedYearMax = parseYear(parsed.yearMax);
  const yearMax = yearMin && parsedYearMax && parsedYearMax < yearMin ? null : parsedYearMax;

  return {
    ok: true,
    answer,
    intent: {
      type: ['movie', 'series', 'mixed'].includes(parsed.type) ? parsed.type : 'mixed',
      genres,
      keywords,
      mood: cleanText(parsed.mood, 120),
      yearMin,
      yearMax
    },
    /* Keep the original string array for older clients, and add structured
       details so the browser can resolve the right movie/series/year. */
    suggestions: suggestionDetails.map((s) => s.title),
    suggestionDetails
  };
}

export async function aiExplain({ title, year, type, language }) {
  const cfg = await getAiConfig();
  if (!cfg.enabled) return { ok: false, error: 'ai_disabled' };
  if (!cfg.allowExplain) return { ok: false, error: 'explain_disabled' };
  const t = String(title || '').trim().slice(0, 200);
  if (!t) return { ok: false, error: 'empty_title' };
  const { key } = await getGeminiKey();
  if (!key) return { ok: false, error: 'no_key' };

  const kind = type === 'series' ? 'web series' : 'movie';
  const parsed = await callGeminiWithFastFallback({
    key,
    model: cfg.model,
    system: `${cfg.persona}\n\n${EXPLAIN_INSTRUCTION}`,
    prompt: `Title: ${t}${year ? ` (${year})` : ''}\nFormat: ${kind}${language ? `\nVisitor language hint: ${language}` : ''}`,
    json: true,
    schema: EXPLAIN_SCHEMA,
    temperature: cfg.temperature,
    maxTokens: cfg.maxTokens,
    parseResponse: (text) => parseModelJson(text, 900)
  });

  const answer = cleanText(parsed.answer, 900);
  const vibe = Array.isArray(parsed.vibe) ? parsed.vibe.filter((v) => typeof v === 'string').join(' · ') : parsed.vibe;

  return {
    ok: true,
    answer,
    vibe: cleanText(vibe, 160),
    whyWatch: cleanText(parsed.whyWatch, 500),
    similar: stringArray(parsed.similar, 3)
  };
}

/** A tiny, real generateContent request used by the admin Test Connection
 * button. A newly typed key is used only for this request and is never saved
 * or returned to the browser. */
export async function aiTest({ key: suppliedKey, model, temperature, maxTokens, persona } = {}) {
  const cfg = await getAiConfig(true);
  if (model && !AI_MODELS.some((m) => m.id === model)) {
    return { ok: false, error: 'invalid_model', message: 'Choose a model from the AI Studio list.' };
  }
  const selectedModel = model || cfg.model;
  let key = cleanText(suppliedKey, 300);
  let source = key ? 'supplied' : 'none';
  if (!key) {
    const resolved = await getGeminiKey();
    key = resolved.key;
    source = resolved.source || 'none';
  }
  if (!key) return { ok: false, error: 'no_key' };

  const answer = await callGemini({
    key,
    model: selectedModel,
    system: `${cleanText(persona, 2000) || cfg.persona}\nYou are a connectivity test for Mizanflix Cinema. Reply with one short confirmation only.`,
    prompt: 'Reply with exactly: Mizanflix AI connection OK.',
    temperature: temperature === undefined ? 0 : temperature,
    /* Thinking tokens share this cap; callGemini applies the safe floor and
       model-aware thinking level (MINIMAL on Flash-Lite). */
    maxTokens: maxTokens === undefined ? DEFAULT_AI_OUTPUT_TOKENS : maxTokens
  });
  return { ok: true, model: selectedModel, answer: cleanText(answer, 300), keySource: source };
}
