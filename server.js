import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleWeatherRequest } from './functions/_shared/weather.js';
import { handleStationsRequest } from './functions/_shared/radio-directory.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

const app = express();
app.disable('x-powered-by');

// Security and cache headers compatible with iframe embedding in AI Studio
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader(
    'Permissions-Policy',
    'camera=(), microphone=(), geolocation=(self), payment=(), usb=(), interest-cohort=()'
  );
  next();
});

// Local development proxies; production uses Cloudflare Pages Functions in functions/api/.
app.get('/api/weather', async (req, res) => {
  const request = new Request(new URL(req.originalUrl, 'http://localhost'));
  const response = await handleWeatherRequest(request);
  response.headers.forEach((value, key) => res.setHeader(key, value));
  res.status(response.status).send(await response.text());
});

app.get('/api/stations', async (req, res) => {
  const request = new Request(new URL(req.originalUrl, 'http://localhost'));
  const response = await handleStationsRequest(request);
  response.headers.forEach((value, key) => res.setHeader(key, value));
  res.status(response.status).send(await response.text());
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

// Block access to server/config/tooling/cache files that should not be exposed as static assets
app.use(['/server.js', '/package.json', '/package-lock.json', '/.env', '/.env.example', '/.gmp_cache', '/tools', '/tests', '/functions', '/lib'], (req, res) => {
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
