import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resetFirebaseJwkCache,
  verifyFirebaseGoogleToken
} from '../functions/_shared/firebase-auth.js';
import {
  handleAiRecommendationsRequest,
  handleAiVerifyKeyRequest,
  sanitizeUserApiKey
} from '../functions/_shared/ai-recommendations.js';

function toBase64Url(input) {
  const bytes = typeof input === 'string'
    ? new TextEncoder().encode(input)
    : new Uint8Array(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function createSignedJwt(claims, privateKey, headerOverrides = {}) {
  const header = { alg: 'RS256', typ: 'JWT', kid: 'test-kid-1', ...headerOverrides };
  const signingInput = `${toBase64Url(JSON.stringify(header))}.${toBase64Url(JSON.stringify(claims))}`;
  const sig = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    privateKey,
    new TextEncoder().encode(signingInput)
  );
  return `${signingInput}.${toBase64Url(sig)}`;
}

test('verifyFirebaseGoogleToken validates RS256 Google ID tokens and rejects invalid ones', async () => {
  resetFirebaseJwkCache();
  const { publicKey, privateKey } = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256'
    },
    true,
    ['sign', 'verify']
  );
  const publicJwk = await crypto.subtle.exportKey('jwk', publicKey);
  publicJwk.kid = 'test-kid-1';

  let jwkFetches = 0;
  const mockFetch = async () => {
    jwkFetches += 1;
    return new Response(JSON.stringify({ keys: [publicJwk] }), {
      status: 200,
      headers: { 'Cache-Control': 'public, max-age=600' }
    });
  };

  const nowSec = 1800000000;
  const validClaims = {
    aud: 'valid-vortex-5c62s',
    iss: 'https://securetoken.google.com/valid-vortex-5c62s',
    sub: 'google-uid-123',
    email: 'listener@example.org',
    iat: nowSec - 60,
    exp: nowSec + 3600,
    auth_time: nowSec - 60,
    firebase: { sign_in_provider: 'google.com' }
  };

  const validJwt = await createSignedJwt(validClaims, privateKey);
  const verified = await verifyFirebaseGoogleToken(`Bearer ${validJwt}`, { fetch: mockFetch, nowSec });
  assert.deepEqual(verified, {
    uid: 'google-uid-123',
    email: 'listener@example.org',
    provider: 'google.com'
  });

  // Second verification should hit cached JWK
  const verifiedCached = await verifyFirebaseGoogleToken(`Bearer ${validJwt}`, { fetch: mockFetch, nowSec });
  assert.ok(verifiedCached);
  assert.equal(jwkFetches, 1);

  // Rejects non-Google provider
  const passwordJwt = await createSignedJwt({
    ...validClaims,
    firebase: { sign_in_provider: 'password' }
  }, privateKey);
  assert.equal(await verifyFirebaseGoogleToken(`Bearer ${passwordJwt}`, { fetch: mockFetch, nowSec }), null);

  // Rejects expired token
  const expiredJwt = await createSignedJwt({
    ...validClaims,
    exp: nowSec - 120
  }, privateKey);
  assert.equal(await verifyFirebaseGoogleToken(`Bearer ${expiredJwt}`, { fetch: mockFetch, nowSec }), null);

  // Rejects wrong audience
  const wrongAudJwt = await createSignedJwt({
    ...validClaims,
    aud: 'other-project'
  }, privateKey);
  assert.equal(await verifyFirebaseGoogleToken(`Bearer ${wrongAudJwt}`, { fetch: mockFetch, nowSec }), null);

  // Rejects tampered payload
  const parts = validJwt.split('.');
  const tamperedClaims = toBase64Url(JSON.stringify({ ...validClaims, sub: 'attacker-uid' }));
  assert.equal(
    await verifyFirebaseGoogleToken(`Bearer ${parts[0]}.${tamperedClaims}.${parts[2]}`, { fetch: mockFetch, nowSec }),
    null
  );
});

test('sanitizeUserApiKey accepts valid Gemini key formats and rejects malformed input', () => {
  assert.equal(sanitizeUserApiKey(''), '');
  assert.equal(sanitizeUserApiKey('   '), '');
  assert.equal(sanitizeUserApiKey('short'), null);
  assert.equal(sanitizeUserApiKey('AIzaSyBzy6C5fH9QjGTqlrxHWhanciZnddBKfHE_123'), 'AIzaSyBzy6C5fH9QjGTqlrxHWhanciZnddBKfHE_123');
  assert.equal(sanitizeUserApiKey('AIzaInvalid Space Key 1234567890'), null);
});

test('BYOK AI routes require Google auth when user supplies X-Gemini-Api-Key', async () => {
  const samplePayload = {
    moodPreset: 'focus',
    candidates: [{ id: 'fip', kind: 'radio', name: 'FIP' }]
  };
  const userKey = 'AIzaUserCustomKeyExample1234567890';
  const serverKey = 'AIzaServerKeyExample0987654321';

  // 1. Unauthenticated BYOK call is rejected with 401
  const unauthRes = await handleAiRecommendationsRequest(
    new Request('http://localhost/api/ai/recommendations', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Gemini-Api-Key': userKey
      },
      body: JSON.stringify(samplePayload)
    }),
    { GEMINI_API_KEY: serverKey },
    { verifyToken: async () => null }
  );
  assert.equal(unauthRes.status, 401);
  assert.deepEqual(await unauthRes.json(), { error: 'google_auth_required' });

  // 2. Malformed BYOK key returns 400
  const badKeyRes = await handleAiVerifyKeyRequest(
    new Request('http://localhost/api/ai/verify-key', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer fake-token',
        'X-Gemini-Api-Key': 'bad key!'
      }
    }),
    {},
    { verifyToken: async () => ({ uid: 'u1', provider: 'google.com' }) }
  );
  assert.equal(badKeyRes.status, 400);
  assert.deepEqual(await badKeyRes.json(), { error: 'byok_key_invalid' });

  // 3. Authenticated Google user with valid BYOK uses user key (never server key)
  let capturedKey = '';
  let capturedIsByok = false;
  const okByokRes = await handleAiRecommendationsRequest(
    new Request('http://localhost/api/ai/recommendations', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-google-token',
        'X-Gemini-Api-Key': userKey
      },
      body: JSON.stringify(samplePayload)
    }),
    { GEMINI_API_KEY: serverKey },
    {
      verifyToken: async () => ({ uid: 'google-u1', provider: 'google.com' }),
      generateMix: async (_payload, apiKey, opts) => {
        capturedKey = apiKey;
        capturedIsByok = Boolean(opts?.isByok);
        return { status: 200, body: { mixTitle: 'Focus', mixSummary: 'Calm', items: [], usedByok: true } };
      }
    }
  );
  assert.equal(okByokRes.status, 200);
  assert.equal(capturedKey, userKey);
  assert.equal(capturedIsByok, true);

  // 4. Request without BYOK header still uses server key with no auth required
  const serverRes = await handleAiRecommendationsRequest(
    new Request('http://localhost/api/ai/recommendations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(samplePayload)
    }),
    { GEMINI_API_KEY: serverKey },
    {
      generateMix: async (_payload, apiKey, opts) => {
        capturedKey = apiKey;
        capturedIsByok = Boolean(opts?.isByok);
        return { status: 200, body: { mixTitle: 'Server Mix', mixSummary: 'OK', items: [], usedByok: false } };
      }
    }
  );
  assert.equal(serverRes.status, 200);
  assert.equal(capturedKey, serverKey);
  assert.equal(capturedIsByok, false);

  // 5. Verify-key succeeds when Google user + valid key verifier pass
  const verifyOkRes = await handleAiVerifyKeyRequest(
    new Request('http://localhost/api/ai/verify-key', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer valid-google-token',
        'X-Gemini-Api-Key': userKey
      }
    }),
    {},
    {
      verifyToken: async () => ({ uid: 'google-u1', provider: 'google.com' }),
      verifyKey: async (key) => {
        assert.equal(key, userKey);
        return { status: 200, body: { ok: true } };
      }
    }
  );
  assert.equal(verifyOkRes.status, 200);
  assert.deepEqual(await verifyOkRes.json(), { ok: true });
});
