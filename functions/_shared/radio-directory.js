import { cleanText, fetchJsonWithTimeout, jsonResponse, sanitizePublicUrl } from './http.js';

const MIRRORS = [
  'https://de1.api.radio-browser.info',
  'https://de2.api.radio-browser.info',
  'https://fi1.api.radio-browser.info',
  'https://at1.api.radio-browser.info'
];

const COUNTRIES_TTL_MS = 12 * 60 * 60 * 1000;
const STATS_TTL_MS = 60 * 60 * 1000;
const SEARCH_TTL_MS = 5 * 60 * 1000;
const SEARCH_CACHE_MAX = 80;
const MIRROR_TIMEOUT_MS = 3500;
const MIRROR_TOTAL_TIMEOUT_MS = 9000;

const cache = {
  countries: null,
  stats: null,
  searches: new Map()
};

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

async function fetchFromMirrors(pathWithQuery, fetcher = fetch, validateData = (data) => data && typeof data === 'object', timeoutOptions = {}) {
  let lastError = null;
  const perMirrorTimeoutMs = Number.isFinite(timeoutOptions.perMirrorTimeoutMs)
    ? Math.max(1, timeoutOptions.perMirrorTimeoutMs)
    : MIRROR_TIMEOUT_MS;
  const totalTimeoutMs = Number.isFinite(timeoutOptions.totalTimeoutMs)
    ? Math.max(1, timeoutOptions.totalTimeoutMs)
    : MIRROR_TOTAL_TIMEOUT_MS;
  const deadline = Number.isFinite(timeoutOptions.deadlineAt)
    ? timeoutOptions.deadlineAt
    : Date.now() + totalTimeoutMs;
  for (const base of MIRRORS) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) break;
    const targetUrl = new URL(pathWithQuery, base);
    try {
      const result = await fetchJsonWithTimeout(targetUrl.toString(), {
        fetch: fetcher,
        headers: { 'User-Agent': 'OmniraRadio/1.0 (+https://omnira-88c.pages.dev)' },
        timeoutMs: Math.min(perMirrorTimeoutMs, remainingMs)
      });
      if (!result.ok) {
        lastError = new Error(`Upstream ${result.status}`);
        continue;
      }
      if (!validateData(result.data)) {
        lastError = new Error('Upstream returned an unexpected response shape');
        continue;
      }
      return result.data;
    } catch (err) {
      lastError = err;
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

export function scoreStationQuality(st, { dataSaver = false } = {}) {
  if (!st || typeof st !== 'object') return 0;
  const votesScore = Math.log10(1 + Math.max(0, Number(st.votes) || 0)) * 20;
  const clicksScore = Math.log10(1 + Math.max(0, Number(st.clicks) || 0)) * 12;
  let score = votesScore + clicksScore;

  if (st.logoUrl) score += 18;
  if (st.genre) score += 10;
  if (st.codec) score += 8;
  if (st.website) score += 4;

  const bitrate = Math.max(0, Number(st.bitrate) || 0);
  if (dataSaver) {
    if (bitrate > 0 && bitrate <= 64) score += 28;
    else if (bitrate > 64 && bitrate <= 96) score += 20;
    else if (bitrate > 96 && bitrate <= 128) score += 4;
    else if (bitrate > 128) score -= 18;
    else score -= 4;
  } else {
    if (bitrate >= 96) score += 14;
    else if (bitrate >= 48) score += 8;
    else if (bitrate === 0) score -= 6;
  }

  return Math.round(score * 10) / 10;
}

export async function handleStationsRequest(request, options = {}) {
  const fetcher = options.fetch || fetch;
  const mirrorTimeoutOptions = {
    perMirrorTimeoutMs: options.mirrorTimeoutMs,
    totalTimeoutMs: options.mirrorTotalTimeoutMs,
    deadlineAt: Date.now() + (Number.isFinite(options.mirrorTotalTimeoutMs)
      ? Math.max(1, options.mirrorTotalTimeoutMs)
      : MIRROR_TOTAL_TIMEOUT_MS)
  };
  const fetchDirectory = (path, validate) => fetchFromMirrors(path, fetcher, validate, mirrorTimeoutOptions);
  const url = new URL(request.url);
  const params = url.searchParams;
  const mode = cleanText(params.get('mode') || 'search', 20).toLowerCase();

  try {
    if (mode === 'location') {
      const countryCode = /^[A-Z]{2}$/.test(String(options.countryCode || '').toUpperCase())
        ? String(options.countryCode).toUpperCase()
        : '';
      return new Response(JSON.stringify({ countryCode }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store'
        }
      });
    }

    if (mode === 'stats') {
      if (cache.stats && (Date.now() - cache.stats.ts) < STATS_TTL_MS) {
        return jsonResponse(cache.stats.payload, 200, 1800);
      }
      const raw = await fetchDirectory('/json/stats', (data) => data && typeof data === 'object' && !Array.isArray(data));
      const payload = {
        stations: Math.max(0, Number(raw?.stations) || 0),
        countries: Math.max(0, Number(raw?.countries) || 0),
        languages: Math.max(0, Number(raw?.languages) || 0)
      };
      cache.stats = { ts: Date.now(), payload };
      return jsonResponse(payload, 200, 1800);
    }

    if (mode === 'countries') {
      if (cache.countries && (Date.now() - cache.countries.ts) < COUNTRIES_TTL_MS) {
        return jsonResponse(cache.countries.payload, 200, 3600);
      }
      const raw = await fetchDirectory('/json/countries?order=stationcount&reverse=true&hidebroken=true', Array.isArray);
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
      return jsonResponse(payload, 200, 3600);
    }

    if (mode === 'byuuid') {
      const rawUuid = cleanText(params.get('uuid'), 64).replace(/^rb:/i, '');
      if (!/^[0-9a-zA-Z_-]{8,64}$/.test(rawUuid)) {
        return jsonResponse({ error: 'invalid_uuid' }, 400);
      }
      const raw = await fetchDirectory(`/json/stations/byuuid/${encodeURIComponent(rawUuid)}`, Array.isArray);
      const item = Array.isArray(raw) ? raw[0] : null;
      const station = normalizeRadioBrowserStation(item, { httpsOnly: false });
      if (!station) return jsonResponse({ error: 'station_not_found' }, 404);
      return jsonResponse({ station }, 200, 300);
    }

    if (mode !== 'search') {
      return jsonResponse({ error: 'invalid_mode' }, 400);
    }

    const q = cleanText(params.get('q'), 80);
    const countryCode = /^[A-Za-z]{2}$/.test(cleanText(params.get('countrycode'), 8))
      ? cleanText(params.get('countrycode'), 8).toUpperCase()
      : '';
    const country = countryCode ? '' : cleanText(params.get('country'), 60);
    const tag = cleanText(params.get('tag'), 48).toLowerCase();
    const language = cleanText(params.get('language'), 48).toLowerCase();
    const sortParam = cleanText(params.get('sort') || 'popular', 16).toLowerCase();
    const dataSaver = params.get('datasaver') === '1';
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

    const cacheKey = JSON.stringify({ q, countryCode, country, tag, language, order, reverse, limit, offset, httpsOnly, dataSaver });
    const cached = cache.searches.get(cacheKey);
    if (cached && (Date.now() - cached.ts) < SEARCH_TTL_MS) {
      return jsonResponse(cached.payload, 200, 120);
    }

    const fetchLimit = sortParam === 'popular' || dataSaver
      ? Math.min(80, Math.max(limit + 12, Math.round(limit * 1.4)))
      : limit;

    const buildQuery = (overrides = {}) => {
      const sp = new URLSearchParams();
      sp.set('limit', String(fetchLimit));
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

      // Use Radio Browser's dedicated exact-country endpoint for the default country view.
      // It avoids fuzzy country search behavior and supports paging/sorting directly.
      if (countryCode && !country && !language && !effectiveTag && !effectiveName) {
        sp.delete('countrycode');
        sp.delete('is_https');
        return '/json/stations/bycountrycodeexact/' + encodeURIComponent(countryCode) + '?' + sp.toString();
      }
      return '/json/stations/search?' + sp.toString();
    };

    const primaryRaw = await fetchDirectory(buildQuery(), Array.isArray);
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
        const tagFallback = await fetchDirectory(buildQuery({ name: '', tag: q.toLowerCase() }), Array.isArray);
        collect(tagFallback);
      } catch (e) { /* secondary tag lookup is optional */ }
    }

    if (sortParam === 'popular' || dataSaver) {
      merged.sort((a, b) =>
        (scoreStationQuality(b, { dataSaver }) - scoreStationQuality(a, { dataSaver })) ||
        (b.votes - a.votes) ||
        a.name.localeCompare(b.name, 'en')
      );
    }

    const payload = {
      stations: merged.slice(0, limit),
      offset,
      limit,
      nextOffset: offset + (Array.isArray(primaryRaw) ? primaryRaw.length : 0),
      hasMore: Array.isArray(primaryRaw) && primaryRaw.length >= fetchLimit
    };
    setSearchCache(cacheKey, payload);
    return jsonResponse(payload, 200, 120);
  } catch (err) {
    console.error('World directory API error:', err?.message || err);
    return jsonResponse({ error: 'directory_unavailable', stations: [] }, 502);
  }
}
