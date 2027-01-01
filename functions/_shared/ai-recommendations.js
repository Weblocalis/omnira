/*
 * Shared AI Mood Mix recommendation engine.
 * Uses @google/genai Interactions API (`gemini-helium`) strictly server-side
 * and validates every returned recommendation ID against the real playable
 * Omnira stations/podcasts catalog supplied in the request.
 */
import { GoogleGenAI } from '@google/genai';
import { verifyFirebaseGoogleToken } from './firebase-auth.js';

const MAX_CANDIDATES = 80;
const MAX_HISTORY = 16;
const MAX_FAVORITES = 24;
const MAX_MOOD_LEN = 160;
const MAX_RESULTS = 6;
const ALLOWED_MOODS = new Set(['focus', 'relax', 'energy', 'night', 'news', 'discover']);

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

function cleanText(val, maxLen = 120) {
  return String(val || '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function redactSecrets(text) {
  return String(text || '').replace(/AIza[A-Za-z0-9_-]{8,}/g, '[REDACTED_KEY]');
}

export function sanitizeUserApiKey(raw) {
  const val = String(raw || '').trim();
  if (!val) return '';
  if (!/^[A-Za-z0-9_-]{20,200}$/.test(val)) return null;
  return val;
}

function sanitizeCandidates(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const id = cleanText(item.id, 120);
    const kind = item.kind === 'podcast' ? 'podcast' : 'radio';
    const name = cleanText(item.name, 100);
    if (!id || !name) continue;
    const key = `${kind}:${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id,
      kind,
      name,
      genre: cleanText(item.genre, 60),
      country: cleanText(item.country, 40),
      language: cleanText(item.language, 24),
      description: cleanText(item.description, 120)
    });
    if (out.length >= MAX_CANDIDATES) break;
  }
  return out;
}

function sanitizeStringList(raw, maxItems, maxLen = 80) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((v) => cleanText(v, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

function mapGeminiError(err, isByok) {
  const status = Number(err && (err.status || err.statusCode)) || 500;
  const message = redactSecrets(String((err && err.message) || err || ''));
  console.error('AI recommendations error:', message);
  if (status === 429 || message.includes('RESOURCE_EXHAUSTED')) {
    return { status: 429, body: { error: 'ai_rate_limited' } };
  }
  if (
    status === 400 && message.includes('API_KEY_INVALID')
    || status === 401
    || status === 403
    || message.includes('API_KEY_INVALID')
    || message.includes('PERMISSION_DENIED')
  ) {
    return isByok
      ? { status: 400, body: { error: 'byok_key_invalid' } }
      : { status: 503, body: { error: 'ai_unavailable' } };
  }
  return { status: 502, body: { error: 'ai_failed' } };
}

export async function verifyGeminiApiKey(apiKey) {
  const cleanKey = sanitizeUserApiKey(apiKey);
  if (!cleanKey) {
    return { status: 400, body: { error: 'byok_key_invalid' } };
  }
  try {
    const ai = new GoogleGenAI({
      apiKey: cleanKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
    });
    await ai.interactions.create({
      model: 'gemini-helium',
      input: 'Reply with OK.',
      generation_config: { thinking_level: 'minimal' },
      store: false
    });
    return { status: 200, body: { ok: true } };
  } catch (err) {
    return mapGeminiError(err, true);
  }
}

export async function generateAiMix(payload, apiKey, options = {}) {
  const isByok = Boolean(options.isByok);
  const key = apiKey || (!isByok && typeof process !== 'undefined' && process.env ? process.env.GEMINI_API_KEY : '');
  if (!key) {
    return { status: 503, body: { error: 'ai_unavailable' } };
  }

  const body = payload && typeof payload === 'object' ? payload : {};
  const moodPreset = cleanText(body.moodPreset, 24).toLowerCase();
  const customMood = cleanText(body.moodText, MAX_MOOD_LEN);
  const mood = customMood || (ALLOWED_MOODS.has(moodPreset) ? moodPreset : 'discover');
  const language = body.language === 'fr' ? 'fr' : 'en';
  const candidates = sanitizeCandidates(body.candidates);
  const recentHistory = sanitizeStringList(body.recentHistory, MAX_HISTORY, 90);
  const favorites = sanitizeStringList(body.favorites, MAX_FAVORITES, 90);

  if (candidates.length === 0) {
    return { status: 400, body: { error: 'no_candidates' } };
  }

  const candidateMap = new Map(candidates.map((c) => [`${c.kind}:${c.id}`, c]));
  const ai = new GoogleGenAI({
    apiKey: key,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
  });

  const systemInstruction = language === 'fr'
    ? 'Tu es le programmateur musical d’Omnira (radios internationales et podcasts). Choisis entre 4 et 6 éléments UNIQUEMENT parmi la liste de candidats fournie. Réponds en français avec un titre de mix court et évocateur, un résumé d’une phrase, et pour chaque élément son id exact, son kind exact ("radio" ou "podcast") et une raison courte et naturelle.'
    : 'You are Omnira’s radio and podcast curator. Select 4 to 6 items ONLY from the provided candidate list. Respond in English with a short evocative mixTitle, a one-sentence mixSummary, and for each item its exact id, exact kind ("radio" or "podcast"), and a brief natural reason.';

  const input = JSON.stringify({
    mood,
    userFavorites: favorites,
    recentListening: recentHistory,
    candidates
  });

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: systemInstruction,
      input,
      generation_config: { thinking_level: 'low' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            mixTitle: { type: 'string' },
            mixSummary: { type: 'string' },
            items: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  kind: { type: 'string', enum: ['radio', 'podcast'] },
                  reason: { type: 'string' }
                },
                required: ['id', 'kind', 'reason']
              }
            }
          },
          required: ['mixTitle', 'mixSummary', 'items']
        }
      }
    });

    const rawOutput = String(
      interaction.output_text
        || (Array.isArray(interaction.outputs)
          ? interaction.outputs.map((o) => (o && typeof o.text === 'string' ? o.text : '')).join('')
          : '')
        || '{}'
    ).trim();
    const cleanedJson = rawOutput.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    const parsed = JSON.parse(cleanedJson || '{}');
    const seen = new Set();
    const matched = [];
    for (const entry of Array.isArray(parsed.items) ? parsed.items : []) {
      if (!entry || typeof entry !== 'object') continue;
      const id = cleanText(entry.id, 120);
      const kind = entry.kind === 'podcast' ? 'podcast' : 'radio';
      const lookupKey = `${kind}:${id}`;
      const match = candidateMap.get(lookupKey)
        || candidateMap.get(`radio:${id}`)
        || candidateMap.get(`podcast:${id}`);
      if (!match) continue;
      const realKey = `${match.kind}:${match.id}`;
      if (seen.has(realKey)) continue;
      seen.add(realKey);
      matched.push({
        id: match.id,
        kind: match.kind,
        reason: cleanText(entry.reason, 140)
      });
      if (matched.length >= MAX_RESULTS) break;
    }

    return {
      status: 200,
      body: {
        mixTitle: cleanText(parsed.mixTitle, 80),
        mixSummary: cleanText(parsed.mixSummary, 180),
        items: matched,
        usedByok: isByok
      }
    };
  } catch (err) {
    return mapGeminiError(err, isByok);
  }
}

export async function resolveByokKeyForRequest(headers, options = {}) {
  const rawByok = headers && typeof headers.get === 'function'
    ? headers.get('x-gemini-api-key')
    : (headers && (headers['x-gemini-api-key'] || headers['X-Gemini-Api-Key']));
  if (rawByok === undefined || rawByok === null || String(rawByok).trim() === '') {
    return { provided: false, key: '' };
  }

  const sanitized = sanitizeUserApiKey(rawByok);
  if (!sanitized) {
    return { provided: true, errorStatus: 400, errorBody: { error: 'byok_key_invalid' } };
  }

  const authHeader = headers && typeof headers.get === 'function'
    ? headers.get('authorization')
    : (headers && (headers.authorization || headers.Authorization));
  const verifier = options.verifyToken || verifyFirebaseGoogleToken;
  const user = await verifier(authHeader, {
    projectId: options.projectId,
    fetch: options.fetch
  });
  if (!user) {
    return { provided: true, errorStatus: 401, errorBody: { error: 'google_auth_required' } };
  }

  return { provided: true, key: sanitized, user };
}

export async function handleAiRecommendationsRequest(request, env, options = {}) {
  let payload = null;
  try {
    payload = await request.json();
  } catch (e) {
    return jsonResponse({ error: 'invalid_json' }, 400);
  }

  const byok = await resolveByokKeyForRequest(request.headers, {
    projectId: env && env.FIREBASE_PROJECT_ID,
    verifyToken: options.verifyToken,
    fetch: options.fetch
  });
  if (byok.errorStatus) {
    return jsonResponse(byok.errorBody, byok.errorStatus);
  }

  const envKey = env && env.GEMINI_API_KEY ? env.GEMINI_API_KEY : undefined;
  const effectiveKey = byok.provided ? byok.key : envKey;
  const generateFn = options.generateMix || generateAiMix;
  const result = await generateFn(payload, effectiveKey, { isByok: byok.provided });
  return jsonResponse(result.body, result.status);
}

export async function handleAiVerifyKeyRequest(request, env, options = {}) {
  const rawByok = request.headers && typeof request.headers.get === 'function'
    ? request.headers.get('x-gemini-api-key')
    : '';
  if (!String(rawByok || '').trim()) {
    return jsonResponse({ error: 'byok_key_invalid' }, 400);
  }

  const byok = await resolveByokKeyForRequest(request.headers, {
    projectId: env && env.FIREBASE_PROJECT_ID,
    verifyToken: options.verifyToken,
    fetch: options.fetch
  });
  if (byok.errorStatus) {
    return jsonResponse(byok.errorBody, byok.errorStatus);
  }

  const verifyFn = options.verifyKey || verifyGeminiApiKey;
  const result = await verifyFn(byok.key);
  return jsonResponse(result.body, result.status);
}
