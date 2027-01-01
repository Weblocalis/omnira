import { cleanText, jsonResponse, sanitizePublicUrl } from './http.js';
export { sanitizePublicUrl };

const ICY_TIMEOUT_MS = 3500;
const MAX_REDIRECTS = 2;
const MAX_METAINT_BYTES = 262144;
const MAX_READ_BYTES = 300 * 1024;
const CACHE_TTL_MS = 15 * 1000;
const CACHE_MAX = 60;

const metaCache = new Map();

export function clearNowPlayingCache() {
  metaCache.clear();
}

export function parseIcyStreamTitle(rawMeta) {
  const text = String(rawMeta || '').replace(/\0+$/g, '');
  if (!text) return '';
  const quoted = text.match(/StreamTitle\s*=\s*(['"])(.*?)\1\s*(?:;|$)/i);
  const rawValue = quoted ? quoted[2] : (text.match(/StreamTitle\s*=\s*([^;]+)/i)?.[1] || '');
  const title = cleanText(rawValue, 140);
  if (!title || /^(-+|unknown|none|live|stream|unspecified)$/i.test(title)) {
    return '';
  }
  return title;
}

function decodeMetadataBytes(bytes) {
  try {
    const utf8 = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return utf8;
  } catch (e) {
    try {
      return new TextDecoder('iso-8859-1').decode(bytes);
    } catch (err) {
      return '';
    }
  }
}

function setCached(url, payload) {
  if (metaCache.size >= CACHE_MAX) {
    const oldest = metaCache.keys().next().value;
    if (oldest !== undefined) metaCache.delete(oldest);
  }
  metaCache.set(url, { ts: Date.now(), payload });
}

async function fetchIcyResponse(startUrl, fetcher, signal) {
  let currentUrl = startUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await fetcher(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'Icy-MetaData': '1',
        'User-Agent': 'OmniraRadio/1.0 (+https://omnira-88c.pages.dev)'
      },
      signal
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (res.body && typeof res.body.cancel === 'function') {
        res.body.cancel().catch(() => {});
      }
      if (!loc || hop === MAX_REDIRECTS) return null;
      let resolved;
      try {
        resolved = new URL(loc, currentUrl).href;
      } catch (e) {
        return null;
      }
      const safeNext = sanitizePublicUrl(resolved, { httpsOnly: false });
      if (!safeNext) return null;
      // A secure stream must not be redirected to an unencrypted transport.
      if (new URL(currentUrl).protocol === 'https:' && new URL(safeNext).protocol !== 'https:') return null;
      currentUrl = safeNext;
      continue;
    }
    return res;
  }
  return null;
}

export async function handleNowPlayingRequest(request, options = {}) {
  const fetcher = options.fetch || fetch;
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : ICY_TIMEOUT_MS;
  const reqUrl = new URL(request.url);
  const target = sanitizePublicUrl(reqUrl.searchParams.get('url'), { httpsOnly: false });

  if (!target) {
    return jsonResponse({ error: 'invalid_url', title: '' }, 400);
  }
  if (/\.(m3u8|m3u|pls)(\?|#|$)/i.test(target)) {
    return jsonResponse({ title: '' }, 200, 15);
  }

  const cached = metaCache.get(target);
  if (cached && (Date.now() - cached.ts) < CACHE_TTL_MS) {
    return jsonResponse(cached.payload, 200, 15);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let reader = null;

  try {
    const res = await fetchIcyResponse(target, fetcher, controller.signal);
    if (!res || !res.ok || !res.body) {
      if (res?.body && typeof res.body.cancel === 'function') {
        res.body.cancel().catch(() => {});
      }
      const empty = { title: '' };
      setCached(target, empty);
      return jsonResponse(empty, 200, 15);
    }

    const station = cleanText(res.headers.get('icy-name'), 90);
    const genre = cleanText(res.headers.get('icy-genre'), 60);
    const description = cleanText(res.headers.get('icy-description'), 180);
    const stationInfo = { station, genre, description };
    const metaint = Number.parseInt(res.headers.get('icy-metaint') || '', 10);
    if (!Number.isFinite(metaint) || metaint < 256 || metaint > MAX_METAINT_BYTES) {
      if (typeof res.body.cancel === 'function') res.body.cancel().catch(() => {});
      const payload = { title: '', ...stationInfo };
      setCached(target, payload);
      return jsonResponse(payload, 200, 15);
    }

    reader = res.body.getReader();
    const chunks = [];
    let totalBytes = 0;
    let neededBytes = metaint + 1;
    let headerParsed = false;

    const combine = () => {
      const out = new Uint8Array(totalBytes);
      let pos = 0;
      for (const chunk of chunks) {
        out.set(chunk, pos);
        pos += chunk.length;
      }
      return out;
    };

    while (totalBytes < neededBytes && totalBytes < MAX_READ_BYTES) {
      const { value, done } = await reader.read();
      if (done || !value || value.length === 0) break;
      // Never retain an upstream chunk larger than the endpoint's read budget.
      const availableBytes = MAX_READ_BYTES - totalBytes;
      const boundedChunk = value.length > availableBytes ? value.slice(0, availableBytes) : value;
      if (boundedChunk.length === 0) break;
      chunks.push(boundedChunk);
      totalBytes += boundedChunk.length;

      if (!headerParsed && totalBytes >= metaint + 1) {
        const snapshot = combine();
        const metaBytesLen = snapshot[metaint] * 16;
        neededBytes = Math.min(MAX_READ_BYTES, metaint + 1 + metaBytesLen);
        headerParsed = true;
        if (metaBytesLen === 0) {
          const payload = { title: '', ...stationInfo };
          setCached(target, payload);
          return jsonResponse(payload, 200, 15);
        }
      }
      if (boundedChunk.length < value.length) {
        try { reader.cancel().catch(() => {}); } catch (e) { /* stream already closed */ }
        break;
      }
    }

    const combined = combine();
    let title = '';
    if (combined.length >= neededBytes && neededBytes > metaint + 1) {
      const metaSlice = combined.subarray(metaint + 1, neededBytes);
      title = parseIcyStreamTitle(decodeMetadataBytes(metaSlice));
    }

    const payload = { title, ...stationInfo };
    setCached(target, payload);
    return jsonResponse(payload, 200, 15);
  } catch (err) {
    return jsonResponse({ title: '' }, 200, 10);
  } finally {
    clearTimeout(timer);
    if (reader) {
      try { reader.cancel().catch(() => {}); } catch (e) { /* already closed */ }
    }
  }
}
