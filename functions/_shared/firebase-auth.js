/*
 * Zero-dependency Firebase Auth ID Token verifier using Web Standard Crypto & Fetch.
 * Works identically on Node 20+ (Express dev/prod) and Cloudflare Pages Functions.
 */
const DEFAULT_PROJECT_ID = 'valid-vortex-5c62s';
const GOOGLE_JWK_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

let cachedJwks = { keys: new Map(), expiresAt: 0 };

export function resetFirebaseJwkCache() {
  cachedJwks = { keys: new Map(), expiresAt: 0 };
}

function base64UrlToUint8Array(str) {
  if (typeof str !== 'string' || !/^[A-Za-z0-9_-]+$/.test(str)) {
    throw new Error('Invalid base64url segment');
  }
  const padded = str.replace(/-/g, '+').replace(/_/g, '/')
    + '='.repeat((4 - (str.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function parseJsonSegment(b64) {
  const bytes = base64UrlToUint8Array(b64);
  const json = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  return JSON.parse(json);
}

function parseMaxAgeMs(cacheControl) {
  const match = String(cacheControl || '').match(/max-age=(\d+)/i);
  const secs = match ? Number.parseInt(match[1], 10) : 300;
  if (!Number.isFinite(secs) || secs <= 0) return 60 * 1000;
  return Math.min(secs, 86400) * 1000;
}

async function getGoogleJwk(kid, fetcher, nowMs) {
  if (cachedJwks.keys.has(kid) && cachedJwks.expiresAt > nowMs) {
    return cachedJwks.keys.get(kid);
  }
  const res = await fetcher(GOOGLE_JWK_URL, { headers: { Accept: 'application/json' } });
  if (!res || !res.ok) {
    throw new Error('Unable to load Firebase signing keys');
  }
  const data = await res.json();
  const keys = Array.isArray(data?.keys) ? data.keys : [];
  const nextMap = new Map();
  for (const jwk of keys) {
    if (jwk && typeof jwk.kid === 'string' && jwk.kty === 'RSA') {
      nextMap.set(jwk.kid, jwk);
    }
  }
  cachedJwks = {
    keys: nextMap,
    expiresAt: nowMs + parseMaxAgeMs(res.headers?.get?.('cache-control'))
  };
  return nextMap.get(kid) || null;
}

export function extractBearerToken(authHeader) {
  const raw = String(authHeader || '').trim();
  if (!raw.toLowerCase().startsWith('bearer ')) return '';
  const token = raw.slice(7).trim();
  if (!token || token.length > 8192) return '';
  return token;
}

export async function verifyFirebaseGoogleToken(authHeader, options = {}) {
  const token = extractBearerToken(authHeader);
  if (!token) return null;

  const parts = token.split('.');
  if (parts.length !== 3) return null;

  let header;
  let claims;
  let signature;
  try {
    header = parseJsonSegment(parts[0]);
    claims = parseJsonSegment(parts[1]);
    signature = base64UrlToUint8Array(parts[2]);
  } catch (e) {
    return null;
  }

  if (!header || header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return null;
  }

  const projectId = String(
    options.projectId
    || (typeof process !== 'undefined' && process.env && process.env.FIREBASE_PROJECT_ID)
    || DEFAULT_PROJECT_ID
  ).trim();
  if (!projectId) return null;

  const nowSec = typeof options.nowSec === 'number' ? options.nowSec : Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;

  if (!claims || typeof claims !== 'object') return null;
  if (claims.aud !== projectId) return null;
  if (claims.iss !== expectedIssuer) return null;
  if (typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 128) return null;
  if (!Number.isFinite(claims.exp) || claims.exp <= nowSec - 30) return null;
  if (!Number.isFinite(claims.iat) || claims.iat > nowSec + 60) return null;
  if (claims.auth_time !== undefined && (!Number.isFinite(claims.auth_time) || claims.auth_time > nowSec + 60)) {
    return null;
  }
  if (claims.firebase?.sign_in_provider !== 'google.com') {
    return null;
  }

  const fetcher = options.fetch || fetch;
  try {
    const jwk = options.jwk || await getGoogleJwk(header.kid, fetcher, nowSec * 1000);
    if (!jwk) return null;
    const cryptoKey = await globalThis.crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const signingInput = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    const valid = await globalThis.crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      cryptoKey,
      signature,
      signingInput
    );
    if (!valid) return null;
    return {
      uid: claims.sub,
      email: typeof claims.email === 'string' ? claims.email : '',
      provider: 'google.com'
    };
  } catch (e) {
    return null;
  }
}
