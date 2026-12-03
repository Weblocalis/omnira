const MIRRORS = [
  'https://de1.api.radio-browser.info',
  'https://de2.api.radio-browser.info',
  'https://fi1.api.radio-browser.info',
  'https://at1.api.radio-browser.info'
];

const FETCH_TIMEOUT_MS = 8000;
const COUNTRIES_TTL_MS = 12 * 60 * 60 * 1000;
const STATS_TTL_MS = 60 * 60 * 1000;
const SEARCH_TTL_MS = 5 * 60 * 1000;
const SEARCH_CACHE_MAX = 80;

const cache = {
  countries: null,
  stats: null,
  searches: new Map()
};

function json(data, status = 200, maxAgeSec = 0) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': maxAgeSec > 0 ? `public, max-age=${maxAgeSec}` : 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

function cleanText(value, maxLen = 100) {
  return String(value || '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function isPrivateOrLocalHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }
  if (host === '::1' || host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) {
    return true;
  }
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  }
  return false;
}

function sanitizePublicUrl(raw, { httpsOnly = false } = {}) {
  const s = String(raw || '').trim();
  if (!s || s.length > 500) return '';
  try {
    const u = new URL(s);
    if (httpsOnly ? u.protocol !== 'https:' : (u.protocol !== 'http:' && u.protocol !== 'https:')) {
      return '';
    }
    if (isPrivateOrLocalHost(u.hostname)) return '';
    return u.href;
  } catch (e) {
    return '';
  }
}

function formatTags(rawTags) {
  if (!rawTags) return '';
  const list = String(rawTags)
    .split(',')
    .map((t) => cleanText(t, 32))
    .filter(Boolean)
    .slice(0, 4)
    .map((t) => t.charAt(0).toUpperCase() + t.slice(1));
  return list.join(', ');
}

function formatLanguages(rawLang) {
  if (!rawLang) return '';
  const list = String(rawLang)
    .split(/[,/]/)
    .map((l) => cleanText(l, 28))
    .filter(Boolean)
    .slice(0, 3)
    .map((l) => l.charAt(0).toUpperCase() + l.slice(1));
  return list.join(' / ');
}

export function normalizeRadioBrowserStation(item, { httpsOnly = true } = {}) {
  if (!item || typeof item !== 'object') return null;
  const uuid = cleanText(item.stationuuid, 64);
  const name = cleanText(item.name, 90);
  if (!uuid || !name || !/^[0-9a-zA-Z_-]{8,64}$/.test(uuid)) return null;

  const streamUrl = sanitizePublicUrl(item.url_resolved || item.url, { httpsOnly });
  if (!streamUrl) return null;

  const countryCode = /^[A-Za-z]{2}$/.test(String(item.countrycode || '').trim())
    ? String(item.countrycode).trim().toUpperCase()
    : '';
  const country = cleanText(item.country, 60) || 'International';
  const language = formatLanguages(item.language);
  const genre = formatTags(item.tags);
  const logoUrl = sanitizePublicUrl(item.favicon, { httpsOnly: true });
  const website = sanitizePublicUrl(item.homepage, { httpsOnly: false });
  const bitrate = Number.isFinite(Number(item.bitrate)) ? Math.max(0, Math.min(2000, Math.round(Number(item.bitrate)))) : 0;
  const votes = Number.isFinite(Number(item.votes)) ? Math.max(0, Math.round(Number(item.votes))) : 0;
  const clicks = Number.isFinite(Number(item.clickcount)) ? Math.max(0, Math.round(Number(item.clickcount))) : 0;

  return {
    id: 'rb:' + uuid,
    uuid,
    name,
    country,
    countryCode,
    language,
    genre,
    streamUrl,
    logoUrl,
    website,
    hls: item.hls === 1 || /\.m3u8(\?|#|$)/i.test(streamUrl),
    bitrate,
    codec: cleanText(item.codec, 16).toUpperCase(),
    votes,
    clicks,
    world: true
  };
}

async function fetchFromMirrors(pathWithQuery, fetcher = fetch) {
  let lastError = null;
  for (const base of MIRRORS) {
    const targetUrl = new URL(pathWithQuery, base);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetcher(targetUrl.toString(), {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'OmniraRadio/1.0 (+https://omnira-88c.pages.dev)'
        },
        signal: controller.signal
      });
      if (!res.ok) {
        lastError = new Error(`Upstream ${res.status}`);
        continue;
      }
      const data = await res.json();
      return data;
    } catch (err) {
      lastError = err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError || new Error('radio_directory_unreachable');
}

function setSearchCache(key, payload) {
  if (cache.searches.size >= SEARCH_CACHE_MAX) {
    const oldestKey = cache.searches.keys().next().value;
    if (oldestKey !== undefined) cache.searches.delete(oldestKey);
  }
  cache.searches.set(key, { ts: Date.now(), payload });
}

export function clearRadioDirectoryCache() {
  cache.countries = null;
  cache.stats = null;
  cache.searches.clear();
}

export async function handleStationsRequest(request, options = {}) {
  const fetcher = options.fetch || fetch;
  const url = new URL(request.url);
  const params = url.searchParams;
  const mode = cleanText(params.get('mode') || 'search', 20).toLowerCase();

  try {
    if (mode === 'stats') {
      if (cache.stats && (Date.now() - cache.stats.ts) < STATS_TTL_MS) {
        return json(cache.stats.payload, 200, 1800);
      }
      const raw = await fetchFromMirrors('/json/stats', fetcher);
      const payload = {
        stations: Math.max(0, Number(raw?.stations) || 0),
        countries: Math.max(0, Number(raw?.countries) || 0),
        languages: Math.max(0, Number(raw?.languages) || 0)
      };
      cache.stats = { ts: Date.now(), payload };
      return json(payload, 200, 1800);
    }

    if (mode === 'countries') {
      if (cache.countries && (Date.now() - cache.countries.ts) < COUNTRIES_TTL_MS) {
        return json(cache.countries.payload, 200, 3600);
      }
      const raw = await fetchFromMirrors('/json/countries?order=stationcount&reverse=true&hidebroken=true', fetcher);
      const seen = new Set();
      const countries = [];
      if (Array.isArray(raw)) {
        for (const row of raw) {
          const code = /^[A-Za-z]{2}$/.test(String(row?.iso_3166_1 || '').trim())
            ? String(row.iso_3166_1).trim().toUpperCase()
            : '';
          const name = cleanText(row?.name, 60);
          const count = Math.max(0, Number(row?.stationcount) || 0);
          if (!code || !name || count <= 0 || seen.has(code)) continue;
          seen.add(code);
          countries.push({ code, name, count });
        }
      }
      const payload = { countries };
      cache.countries = { ts: Date.now(), payload };
      return json(payload, 200, 3600);
    }

    if (mode === 'byuuid') {
      const rawUuid = cleanText(params.get('uuid'), 64).replace(/^rb:/i, '');
      if (!/^[0-9a-zA-Z_-]{8,64}$/.test(rawUuid)) {
        return json({ error: 'invalid_uuid' }, 400);
      }
      const raw = await fetchFromMirrors(`/json/stations/byuuid/${encodeURIComponent(rawUuid)}`, fetcher);
      const item = Array.isArray(raw) ? raw[0] : null;
      const station = normalizeRadioBrowserStation(item, { httpsOnly: false });
      if (!station) return json({ error: 'station_not_found' }, 404);
      return json({ station }, 200, 300);
    }

    if (mode !== 'search') {
      return json({ error: 'invalid_mode' }, 400);
    }

    const q = cleanText(params.get('q'), 80);
    const countryCode = /^[A-Za-z]{2}$/.test(cleanText(params.get('countrycode'), 8))
      ? cleanText(params.get('countrycode'), 8).toUpperCase()
      : '';
    const country = countryCode ? '' : cleanText(params.get('country'), 60);
    const tag = cleanText(params.get('tag'), 48).toLowerCase();
    const language = cleanText(params.get('language'), 48).toLowerCase();
    const sortParam = cleanText(params.get('sort') || 'popular', 16).toLowerCase();
    const httpsOnly = params.get('https') !== '0';

    const limitRaw = Number.parseInt(params.get('limit') || '36', 10);
    const limit = Number.isFinite(limitRaw) ? Math.min(60, Math.max(1, limitRaw)) : 36;
    const offsetRaw = Number.parseInt(params.get('offset') || '0', 10);
    const offset = Number.isFinite(offsetRaw) ? Math.min(5000, Math.max(0, offsetRaw)) : 0;

    let order = 'votes';
    let reverse = 'true';
    if (sortParam === 'alpha') {
      order = 'name';
      reverse = 'false';
    } else if (sortParam === 'recent') {
      order = 'changetimestamp';
      reverse = 'true';
    }

    const cacheKey = JSON.stringify({ q, countryCode, country, tag, language, order, reverse, limit, offset, httpsOnly });
    const cached = cache.searches.get(cacheKey);
    if (cached && (Date.now() - cached.ts) < SEARCH_TTL_MS) {
      return json(cached.payload, 200, 120);
    }

    const buildQuery = (overrides = {}) => {
      const sp = new URLSearchParams();
      sp.set('limit', String(limit));
      sp.set('offset', String(offset));
      sp.set('hidebroken', 'true');
      sp.set('order', order);
      sp.set('reverse', reverse);
      if (httpsOnly) sp.set('is_https', 'true');
      if (countryCode) sp.set('countrycode', countryCode);
      else if (country) sp.set('country', country);
      if (language) sp.set('language', language);
      const effectiveTag = overrides.tag !== undefined ? overrides.tag : tag;
      const effectiveName = overrides.name !== undefined ? overrides.name : q;
      if (effectiveTag) sp.set('tag', effectiveTag);
      if (effectiveName) sp.set('name', effectiveName);
      return '/json/stations/search?' + sp.toString();
    };

    const primaryRaw = await fetchFromMirrors(buildQuery(), fetcher);
    const merged = [];
    const seenIds = new Set();
    const seenStreams = new Set();

    const collect = (list) => {
      if (!Array.isArray(list)) return;
      for (const item of list) {
        if (item && item.lastcheckok === 0) continue;
        const st = normalizeRadioBrowserStation(item, { httpsOnly });
        if (!st || seenIds.has(st.id) || seenStreams.has(st.streamUrl)) continue;
        seenIds.add(st.id);
        seenStreams.add(st.streamUrl);
        merged.push(st);
      }
    };

    collect(primaryRaw);

    if (q && offset === 0 && merged.length < 8 && !tag) {
      try {
        const tagFallback = await fetchFromMirrors(buildQuery({ name: '', tag: q.toLowerCase() }), fetcher);
        collect(tagFallback);
      } catch (e) { /* secondary tag lookup is optional */ }
    }

    const payload = {
      stations: merged.slice(0, limit),
      offset,
      limit,
      hasMore: Array.isArray(primaryRaw) && primaryRaw.length >= limit
    };
    setSearchCache(cacheKey, payload);
    return json(payload, 200, 120);
  } catch (err) {
    console.error('World directory API error:', err?.message || err);
    return json({ error: 'directory_unavailable', stations: [] }, 502);
  }
}
