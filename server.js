import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleStationsRequest } from './functions/_shared/radio-directory.js';
import { handleNowPlayingRequest } from './functions/_shared/now-playing.js';
import { handlePodcastsRequest } from './functions/_shared/podcasts.js';
import {
  generateAiMix,
  resolveByokKeyForRequest,
  verifyGeminiApiKey
} from './functions/_shared/ai-recommendations.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '128kb' }));

// Security and cache headers compatible with iframe embedding in AI Studio
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader(
    'Permissions-Policy',
    'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()'
  );
  next();
});

async function sendWebResponse(res, responsePromise) {
  try {
    const response = await responsePromise;
    response.headers.forEach((value, key) => res.setHeader(key, value));
    res.status(response.status).send(await response.text());
  } catch (err) {
    console.error('API route error:', err?.message || err);
    res.status(500).json({ error: 'internal_error' });
  }
}

// Local development proxies; production uses Cloudflare Pages Functions in functions/api/.
app.get('/api/stations', (req, res) => {
  const request = new Request(new URL(req.originalUrl, 'http://localhost'));
  return sendWebResponse(res, handleStationsRequest(request));
});

app.get('/api/now-playing', (req, res) => {
  const request = new Request(new URL(req.originalUrl, 'http://localhost'));
  return sendWebResponse(res, handleNowPlayingRequest(request));
});

app.get('/api/podcasts', (req, res) => {
  const request = new Request(new URL(req.originalUrl, 'http://localhost'));
  return sendWebResponse(res, handlePodcastsRequest(request));
});

app.post('/api/ai/recommendations', async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const byok = await resolveByokKeyForRequest(req.headers, {
      projectId: process.env.FIREBASE_PROJECT_ID
    });
    if (byok.errorStatus) {
      return res.status(byok.errorStatus).json(byok.errorBody);
    }
    const effectiveKey = byok.provided ? byok.key : process.env.GEMINI_API_KEY;
    const result = await generateAiMix(req.body, effectiveKey, { isByok: byok.provided });
    return res.status(result.status).json(result.body);
  } catch (err) {
    console.error('AI recommendation error:', err?.message || err);
    return res.status(500).json({ error: 'ai_failed' });
  }
});

app.post('/api/ai/verify-key', async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const rawKey = String(req.get('x-gemini-api-key') || '').trim();
    if (!rawKey) {
      return res.status(400).json({ error: 'byok_key_invalid' });
    }
    const byok = await resolveByokKeyForRequest(req.headers, {
      projectId: process.env.FIREBASE_PROJECT_ID
    });
    if (byok.errorStatus) {
      return res.status(byok.errorStatus).json(byok.errorBody);
    }
    const result = await verifyGeminiApiKey(byok.key);
    return res.status(result.status).json(result.body);
  } catch (err) {
    console.error('AI verify key error:', err?.message || err);
    return res.status(500).json({ error: 'ai_failed' });
  }
});

// Serve ads.txt for Google AdSense verification
app.get('/ads.txt', (req, res) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.sendFile(path.join(ROOT, 'ads.txt'));
});

// Serve Android Digital Asset Links for TWA verification
app.get('/.well-known/assetlinks.json', (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.sendFile(path.join(ROOT, '.well-known', 'assetlinks.json'), { dotfiles: 'allow' });
});

// Service worker must never be aggressively cached
app.get('/service-worker.js', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(ROOT, 'service-worker.js'));
});

// Block access to server/config/tooling/lock/doc files that should not be exposed as static assets
app.use([
  '/server.js',
  '/package.json',
  '/package-lock.json',
  '/bun.lock',
  '/_headers',
  '/site.config.json',
  '/README.md',
  '/.env',
  '/.env.example',
  '/node_modules',
  '/tools',
  '/tests',
  '/functions',
  '/firestore.rules',
  '/firebase-blueprint.json'
], (req, res) => {
  res.status(404).sendFile(path.join(ROOT, '404.html'));
});

// Serve static site files (extensionless HTML supported to match Cloudflare Pages routing)
app.use(
  express.static(ROOT, {
    extensions: ['html'],
    dotfiles: 'ignore',
    setHeaders(res, filePath) {
      if (filePath.includes(`${path.sep}assets${path.sep}vendor${path.sep}`)) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      } else if (filePath.includes(`${path.sep}assets${path.sep}logos${path.sep}`)) {
        res.setHeader('Cache-Control', 'public, max-age=604800');
      }
    }
  })
);

// 404 fallback matching Cloudflare Pages behavior
app.use((req, res) => {
  res.status(404).sendFile(path.join(ROOT, '404.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`Omnira server listening on http://${HOST}:${PORT}`);
});
