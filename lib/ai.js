/* Mizanflix Cinema — AI Studio core (Gemini)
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

/* Free-tier models Google recommends for new projects (checked 2026-12). */
export const AI_MODELS = [
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', note: 'Recommended · most capable free Flash' },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', note: 'Newest free · 1M token context' },
  { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash', note: 'Previous-generation Flash' },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', note: 'Fastest · lightest quota use' },
  { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite', note: 'Legacy Flash-Lite' }
];

export const DEFAULT_AI_MODEL = 'gemini-3.8-flash';

export const DEFAULT_PERSONA =
  'You are the Mizanflix Cinema AI concierge. You help viewers find movies and web series to watch. ' +
  'You are warm, concise and never invent titles that do not exist. You answer in the same language ' +
  'the visitor writes in (Urdu, Roman Urdu, Hindi or English).';

export const DEFAULT_AI_CONFIG = {
  enabled: true,
  model: DEFAULT_AI_MODEL,
  persona: DEFAULT_PERSONA,
  temperature: 0.4,
  maxTokens: 900,
  maxResults: 8,
  allowExplain: true
};

const CONFIG_TTL_MS = 60_000;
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

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

/** Public, non-secret AI settings from app_config/ai.json. */
export async function getAiConfig() {
  const now = Date.now();
  if (_cache.config && now - _cache.configAt < CONFIG_TTL_MS) return _cache.config;

  const cfg = { ...DEFAULT_AI_CONFIG };
  try {
    const r = await fetch(`${RTDB_BASE}/app_config/ai.json`, { signal: AbortSignal.timeout(3000) });
    if (r.ok) {
      const j = await r.json();
      if (j && typeof j === 'object') {
        if (typeof j.enabled === 'boolean') cfg.enabled = j.enabled;
        if (typeof j.allowExplain === 'boolean') cfg.allowExplain = j.allowExplain;
        if (AI_MODELS.some((m) => m.id === j.model)) cfg.model = j.model;
        if (typeof j.persona === 'string' && j.persona.trim()) cfg.persona = j.persona.trim().slice(0, 2000);
        cfg.temperature = clampNum(j.temperature, 0, 1, cfg.temperature);
        cfg.maxTokens = Math.round(clampNum(j.maxTokens, 256, 2048, cfg.maxTokens));
        cfg.maxResults = Math.round(clampNum(j.maxResults, 1, 20, cfg.maxResults));
      }
    }
  } catch (_) {
    /* fall back to defaults — the feature simply stays on its safe defaults */
  }

  _cache.config = cfg;
  _cache.configAt = now;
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

  const raw = process.env.FCM_SERVICE_ACCOUNT_JSON;
  if (!raw) return null;

  let sa;
  try {
    sa = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch (_) {
    return null;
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
      signal: AbortSignal.timeout(8000)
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
  if (!token) return { key: null, source: null };
  try {
    const r = await fetch(`${RTDB_BASE}/private_config/ai.json?auth=${encodeURIComponent(token)}`, {
      signal: AbortSignal.timeout(6000)
    });
    if (!r.ok) return { key: null, source: null };
    const j = await r.json();
    if (j && typeof j.geminiKey === 'string' && j.geminiKey.trim()) {
      return { key: j.geminiKey.trim(), source: 'rtdb' };
    }
    return { key: null, source: null };
  } catch (_) {
    return { key: null, source: null };
  }
}

/* ------------------------------------------------------------------ */
/* Gemini transport                                                    */
/* ------------------------------------------------------------------ */

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

/**
 * Call Gemini generateContent. Returns the model's text, or throws.
 */
export async function callGemini({ key, model, system, prompt, json, schema, temperature, maxTokens }) {
  const url = `${GEMINI_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
  const body = {
    contents: [{ role: 'user', parts: [{ text: String(prompt || '').slice(0, 8000) }] }],
    generationConfig: {
      temperature: clampNum(temperature, 0, 1, 0.4),
      maxOutputTokens: Math.round(clampNum(maxTokens, 256, 2048, 900))
    }
  };
  if (json) body.generationConfig.responseMimeType = 'application/json';
  if (json && schema) body.generationConfig.responseSchema = schema;
  if (system) body.systemInstruction = { parts: [{ text: String(system).slice(0, 4000) }] };

  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(28_000)
  });

  if (!r.ok) {
    const detail = await r.text().catch(() => '');
    const err = new Error(`Gemini HTTP ${r.status}`);
    err.status = r.status;
    err.detail = detail.slice(0, 400);
    /* Distinguish the failures an admin can actually act on, so the UI can
       say "your key was rejected" instead of a vague generic error. */
    err.code = r.status === 401 || r.status === 403
      ? 'ai_auth'
      : r.status === 429
        ? 'ai_quota'
        : r.status === 404
          ? 'ai_model'
          : 'ai_error';
    throw err;
  }

  const data = await r.json();
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) {
    const block = data?.promptFeedback?.blockReason;
    const err = new Error(block ? `Blocked: ${block}` : 'Empty Gemini response');
    err.status = 502;
    throw err;
  }
  return parts.map((p) => (p && typeof p.text === 'string' ? p.text : '')).join('').trim();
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
  "yearMin": number or null,
  "yearMax": number or null,
  "keywords": ["2-5 search keywords"],
  "mood": "short phrase describing the vibe, or empty string",
  "suggestions": ["up to 5 real, well-known titles that match"]
}

Rules:
- "genres" must use real TMDB genre names in English: Action, Adventure, Animation, Comedy, Crime, Documentary, Drama, Family, Fantasy, History, Horror, Music, Mystery, Romance, Science Fiction, Thriller, War, Western.
- Set yearMin/yearMax only when the request implies an era or decade; otherwise null.
- "suggestions" must be real titles that actually exist. Never invent one. Use the most likely English title.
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
  const cfg = await getAiConfig();
  const { key, source } = await getGeminiKey();
  return {
    ok: true,
    enabled: cfg.enabled,
    configured: Boolean(key),
    keySource: source || 'none',
    model: cfg.model,
    models: AI_MODELS,
    allowExplain: cfg.allowExplain,
    provider: 'Google Gemini'
  };
}


/* ------------------------------------------------------------------ */
/* Diagnostics — proves whether the configured key is actually usable  */
/* ------------------------------------------------------------------ */

/**
 * Resolve the key the same way the live endpoint does, then probe Google's
 * read-only model-list endpoint with it. Returns the reason Google gave,
 * never the key itself. This is what turns "it does not work" into a
 * specific, actionable answer (invalid key / restricted key / no quota).
 */
export async function diagnoseAi() {
  const cfg = await getAiConfig();
  const { key, source } = await getGeminiKey();
  const out = {
    ok: true,
    enabled: cfg.enabled,
    model: cfg.model,
    keySource: source || 'none',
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
    const r = await fetch(`${GEMINI_BASE}?key=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(15000) });
    const text = await r.text();
    if (r.ok) {
      let ids = [];
      try {
        const j = JSON.parse(text);
        ids = (j.models || []).map((m) => m && m.name).filter(Boolean).slice(0, 60);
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
      out.probe = { ok: false, status: r.status, message: msg };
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
  type: 'OBJECT',
  properties: {
    answer: { type: 'STRING' },
    type: { type: 'STRING', enum: ['movie', 'series', 'mixed'] },
    genres: { type: 'ARRAY', items: { type: 'STRING' } },
    keywords: { type: 'ARRAY', items: { type: 'STRING' } },
    mood: { type: 'STRING' },
    yearMin: { type: 'INTEGER' },
    yearMax: { type: 'INTEGER' },
    suggestions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          title: { type: 'STRING' },
          year: { type: 'INTEGER' },
          type: { type: 'STRING', enum: ['movie', 'series'] }
        },
        required: ['title']
      }
    }
  },
  required: ['answer', 'type', 'suggestions']
};

const EXPLAIN_SCHEMA = {
  type: 'OBJECT',
  properties: {
    answer: { type: 'STRING' },
    vibe: { type: 'ARRAY', items: { type: 'STRING' } },
    whyWatch: { type: 'STRING' },
    similar: { type: 'ARRAY', items: { type: 'STRING' } }
  },
  required: ['answer']
};

export async function aiSearch({ query, language }) {
  const cfg = await getAiConfig();
  if (!cfg.enabled) return { ok: false, error: 'ai_disabled' };
  const { key } = await getGeminiKey();
  if (!key) return { ok: false, error: 'no_key' };

  const q = String(query || '').trim().slice(0, 500);
  if (!q) return { ok: false, error: 'empty_query' };

  const text = await callGemini({
    key,
    model: cfg.model,
    system: `${cfg.persona}\n\n${SEARCH_INSTRUCTION}`,
    prompt: `Visitor request: ${q}${language ? `\nVisitor language hint: ${language}` : ''}`,
    json: true,
    schema: SEARCH_SCHEMA,
    temperature: cfg.temperature,
    maxTokens: Math.min(cfg.maxTokens, 700)
  });

  const parsed = parseJsonLoose(text) || {};
  const genres = Array.isArray(parsed.genres)
    ? parsed.genres.filter((g) => typeof g === 'string').slice(0, 5)
    : [];
  const keywords = Array.isArray(parsed.keywords)
    ? parsed.keywords.filter((k) => typeof k === 'string').slice(0, 5)
    : [];
  const suggestions = Array.isArray(parsed.suggestions)
    ? parsed.suggestions.filter((s) => typeof s === 'string' && s.trim()).slice(0, cfg.maxResults)
    : [];

  const type = ['movie', 'series', 'mixed'].includes(parsed.type) ? parsed.type : 'mixed';

  return {
    ok: true,
    answer: typeof parsed.answer === 'string' ? parsed.answer.slice(0, 300) : '',
    intent: {
      type,
      genres,
      keywords,
      mood: typeof parsed.mood === 'string' ? parsed.mood.slice(0, 120) : '',
      yearMin: Number.isFinite(Number(parsed.yearMin)) ? Math.round(Number(parsed.yearMin)) : null,
      yearMax: Number.isFinite(Number(parsed.yearMax)) ? Math.round(Number(parsed.yearMax)) : null
    },
    suggestions
  };
}

export async function aiExplain({ title, year, type, language }) {
  const cfg = await getAiConfig();
  if (!cfg.enabled || !cfg.allowExplain) return { ok: false, error: 'ai_disabled' };
  const { key } = await getGeminiKey();
  if (!key) return { ok: false, error: 'no_key' };

  const t = String(title || '').trim().slice(0, 200);
  if (!t) return { ok: false, error: 'empty_title' };

  const kind = type === 'series' ? 'web series' : 'movie';
  const text = await callGemini({
    key,
    model: cfg.model,
    system: `${cfg.persona}\n\n${EXPLAIN_INSTRUCTION}`,
    prompt: `Title: ${t}${year ? ` (${year})` : ''}\nFormat: ${kind}${language ? `\nVisitor language hint: ${language}` : ''}`,
    json: true,
    schema: EXPLAIN_SCHEMA,
    temperature: Math.min(0.7, cfg.temperature + 0.1),
    maxTokens: Math.min(cfg.maxTokens, 800)
  });

  const parsed = parseJsonLoose(text) || {};
  const similar = Array.isArray(parsed.similar)
    ? parsed.similar.filter((s) => typeof s === 'string' && s.trim()).slice(0, 3)
    : [];

  return {
    ok: true,
    answer: typeof parsed.answer === 'string' ? parsed.answer.slice(0, 900) : '',
    vibe: typeof parsed.vibe === 'string' ? parsed.vibe.slice(0, 160) : '',
    whyWatch: typeof parsed.whyWatch === 'string' ? parsed.whyWatch.slice(0, 500) : '',
    similar
  };
}
