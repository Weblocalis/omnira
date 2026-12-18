import { isPrivateOrLocalHost, jsonResponse } from './http.js';

const FETCH_TIMEOUT_MS = 8000;
const MAX_REDIRECTS = 3;
const MAX_FEED_BYTES = 2 * 1024 * 1024;
const MAX_EPISODES = 80;
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 40;
const MAX_URL_LEN = 2000;

const feedCache = new Map();

export function clearPodcastCache() {
  feedCache.clear();
}

const NAMED_ENTITIES = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', ' '],
  ['ndash', '–'],
  ['mdash', '—'],
  ['hellip', '…'],
  ['lsquo', '‘'],
  ['rsquo', '’'],
  ['ldquo', '“'],
  ['rdquo', '”'],
  ['laquo', '«'],
  ['raquo', '»'],
  ['copy', '©'],
  ['reg', '®'],
  ['trade', '™'],
  ['bull', '•'],
  ['middot', '·'],
  ['euro', '€'],
  ['pound', '£'],
  ['eacute', 'é'],
  ['egrave', 'è'],
  ['ecirc', 'ê'],
  ['agrave', 'à'],
  ['acirc', 'â'],
  ['ccedil', 'ç'],
  ['ocirc', 'ô'],
  ['ugrave', 'ù'],
  ['ucirc', 'û'],
  ['icirc', 'î'],
  ['iuml', 'ï'],
  ['oelig', 'œ'],
  ['Eacute', 'É'],
  ['Egrave', 'È'],
  ['Agrave', 'À'],
  ['Ccedil', 'Ç']
]);

function decodeEntities(raw) {
  return String(raw || '').replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (full, entity) => {
    if (entity[0] === '#') {
      const isHex = entity[1] === 'x' || entity[1] === 'X';
      const num = Number.parseInt(isHex ? entity.slice(2) : entity.slice(1), isHex ? 16 : 10);
      if (!Number.isFinite(num) || num < 0 || num > 0x10ffff) return '';
      if (num < 32 && num !== 9 && num !== 10 && num !== 13) return ' ';
      try {
        return String.fromCodePoint(num);
      } catch (e) {
        return '';
      }
    }
    return NAMED_ENTITIES.has(entity) ? NAMED_ENTITIES.get(entity) : full;
  });
}

function unwrapCdata(raw) {
  return String(raw || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
}

export function stripHtmlToText(raw, maxLen = 600) {
  let s = unwrapCdata(raw);
  // Decode once first so entity-encoded markup (e.g. &lt;script&gt;) is also stripped cleanly.
  s = decodeEntities(s);
  s = s
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|blockquote)>/gi, '\n')
    .replace(/<[^>]*>/g, ' ');
  s = decodeEntities(s)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+/g, ' ')
    .replace(/[ \t\f\r]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n')
    .trim();
  if (s.length <= maxLen) return s;
  return s.slice(0, Math.max(0, maxLen - 1)).trimEnd() + '…';
}

function cleanSingleLine(raw, maxLen = 200) {
  return stripHtmlToText(raw, maxLen).replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

export function sanitizePodcastUrl(raw, { httpsOnly = false } = {}) {
  const s = decodeEntities(unwrapCdata(raw)).trim();
  if (!s || s.length > MAX_URL_LEN) return '';
  try {
    const u = new URL(s);
    if (httpsOnly ? u.protocol !== 'https:' : (u.protocol !== 'http:' && u.protocol !== 'https:')) {
      return '';
    }
    if (u.username || u.password || isPrivateOrLocalHost(u.hostname)) return '';
    return u.href;
  } catch (e) {
    return '';
  }
}

export function parseDurationToSeconds(raw) {
  const s = cleanSingleLine(raw, 40);
  if (!s) return 0;
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    const sec = Math.floor(Number(s));
    return Number.isFinite(sec) && sec > 0 && sec < 86400 * 7 ? sec : 0;
  }
  const parts = s.split(':').map((p) => p.trim());
  if (parts.length < 2 || parts.length > 3 || parts.some((p) => !/^\d+$/.test(p))) return 0;
  const nums = parts.map(Number);
  const sec = nums.length === 3
    ? nums[0] * 3600 + nums[1] * 60 + nums[2]
    : nums[0] * 60 + nums[1];
  return Number.isFinite(sec) && sec > 0 && sec < 86400 * 7 ? sec : 0;
}

function parseDateToIso(raw) {
  const s = cleanSingleLine(raw, 80);
  if (!s) return '';
  const ts = Date.parse(s);
  if (!Number.isFinite(ts) || ts <= 0) return '';
  try {
    return new Date(ts).toISOString();
  } catch (e) {
    return '';
  }
}

function parseAttributes(attrText) {
  const attrs = Object.create(null);
  const re = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match;
  while ((match = re.exec(attrText)) !== null) {
    attrs[match[1].toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return attrs;
}

function escapeTagName(tag) {
  return tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractTagContent(block, tagNames) {
  for (const tag of tagNames) {
    const safe = escapeTagName(tag);
    const re = new RegExp(`<${safe}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${safe}>`, 'i');
    const match = block.match(re);
    if (match && match[1] !== undefined) return match[1];
  }
  return '';
}

function extractAllBlocks(xml, tagName) {
  const safe = escapeTagName(tagName);
  const re = new RegExp(`<${safe}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${safe}>`, 'gi');
  const out = [];
  let match;
  while ((match = re.exec(xml)) !== null) {
    out.push(match[1]);
  }
  return out;
}

function extractSelfOrOpenTagAttrs(block, tagNames) {
  const results = [];
  for (const tag of tagNames) {
    const safe = escapeTagName(tag);
    const re = new RegExp(`<${safe}(\\s[^>]*?)\\/?>`, 'gi');
    let match;
    while ((match = re.exec(block)) !== null) {
      results.push({ tag: tag.toLowerCase(), attrs: parseAttributes(match[1] || '') });
    }
  }
  return results;
}

function extractImageUrl(block) {
  for (const item of extractSelfOrOpenTagAttrs(block, ['itunes:image', 'media:thumbnail', 'media:content'])) {
    if (item.tag === 'media:content') {
      const medium = String(item.attrs.medium || '').toLowerCase();
      const type = String(item.attrs.type || '').toLowerCase();
      if (medium && medium !== 'image' && !type.startsWith('image/')) continue;
    }
    const candidate = item.attrs.href || item.attrs.url || '';
    const safe = sanitizePodcastUrl(candidate, { httpsOnly: true });
    if (safe) return safe;
  }
  const rssImageBlock = extractTagContent(block, ['image']);
  if (rssImageBlock) {
    const url = sanitizePodcastUrl(extractTagContent(rssImageBlock, ['url']), { httpsOnly: true });
    if (url) return url;
  }
  return '';
}

function extractAtomLink(block, relWanted) {
  for (const item of extractSelfOrOpenTagAttrs(block, ['link'])) {
    const rel = String(item.attrs.rel || 'alternate').toLowerCase();
    if (rel === relWanted && item.attrs.href) {
      return item.attrs;
    }
  }
  return null;
}

function hashId(value) {
  const str = String(value || '');
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function isAudioMimeOrUrl(type, url) {
  const t = String(type || '').toLowerCase();
  if (t.startsWith('audio/')) return true;
  if (t === 'application/ogg' || t === 'application/x-ogg' || t === 'video/mp4') return true;
  if (/\.(mp3|m4a|aac|ogg|oga|opus|wav|flac)(\?|#|$)/i.test(url)) return true;
  return false;
}

function normalizeAudioUrl(url) {
  try {
    const u = new URL(url);
    u.hash = '';
    return u.href;
  } catch (e) {
    return url;
  }
}

export function parsePodcastFeedXml(rawXml, feedUrl) {
  const safeFeedUrl = sanitizePodcastUrl(feedUrl, { httpsOnly: false });
  if (!safeFeedUrl) return null;

  const xml = String(rawXml || '')
    .replace(/^\uFEFF/, '')
    .replace(/<!--[\s\S]*?-->/g, '');
  if (!xml.trim()) return null;

  const isRss = /<channel(?:\s|>)/i.test(xml) && /<rss(?:\s|>)|<rdf:RDF(?:\s|>)/i.test(xml);
  const isChannelOnly = /<channel(?:\s|>)/i.test(xml) && /<item(?:\s|>)/i.test(xml);
  const isAtom = !isRss && !isChannelOnly && /<feed(?:\s|>)/i.test(xml);

  if (!isRss && !isChannelOnly && !isAtom) return null;

  const feedType = isAtom ? 'atom' : 'rss';
  let channelHeader = '';
  let rawEntries = [];

  if (feedType === 'rss') {
    const channelMatch = xml.match(/<channel(?:\s[^>]*)?>([\s\S]*?)<\/channel>/i);
    if (!channelMatch) return null;
    const channelBody = channelMatch[1];
    const firstItemIdx = channelBody.search(/<item(?:\s|>)/i);
    channelHeader = firstItemIdx >= 0 ? channelBody.slice(0, firstItemIdx) : channelBody;
    rawEntries = extractAllBlocks(channelBody, 'item');
  } else {
    const feedMatch = xml.match(/<feed(?:\s[^>]*)?>([\s\S]*?)<\/feed>/i);
    if (!feedMatch) return null;
    const feedBody = feedMatch[1];
    const firstEntryIdx = feedBody.search(/<entry(?:\s|>)/i);
    channelHeader = firstEntryIdx >= 0 ? feedBody.slice(0, firstEntryIdx) : feedBody;
    rawEntries = extractAllBlocks(feedBody, 'entry');
  }

  const title = cleanSingleLine(extractTagContent(channelHeader, ['title']), 160);
  if (!title) return null;

  const authorRaw = feedType === 'atom'
    ? extractTagContent(extractTagContent(channelHeader, ['author']), ['name']) || extractTagContent(channelHeader, ['itunes:author', 'author'])
    : extractTagContent(channelHeader, ['itunes:author', 'managingEditor', 'dc:creator', 'author']);
  const author = cleanSingleLine(authorRaw, 120);

  const description = stripHtmlToText(
    extractTagContent(channelHeader, ['itunes:summary', 'description', 'subtitle', 'itunes:subtitle']),
    700
  );

  const language = cleanSingleLine(extractTagContent(channelHeader, ['language', 'dc:language']), 20).toLowerCase();

  let category = '';
  const catAttrs = extractSelfOrOpenTagAttrs(channelHeader, ['itunes:category']);
  if (catAttrs.length && catAttrs[0].attrs.text) {
    category = cleanSingleLine(catAttrs[0].attrs.text, 60);
  }
  if (!category) {
    category = cleanSingleLine(extractTagContent(channelHeader, ['category']), 60);
  }

  const imageUrl = extractImageUrl(channelHeader)
    || sanitizePodcastUrl(extractTagContent(channelHeader, ['logo', 'icon']), { httpsOnly: true });

  let link = '';
  if (feedType === 'atom') {
    const alt = extractAtomLink(channelHeader, 'alternate');
    if (alt) link = sanitizePodcastUrl(alt.href, { httpsOnly: false });
  } else {
    link = sanitizePodcastUrl(extractTagContent(channelHeader, ['link']), { httpsOnly: false });
  }

  const seenKeys = new Set();
  const seenAudioUrls = new Set();
  const episodes = [];

  for (const entry of rawEntries) {
    const epTitle = cleanSingleLine(extractTagContent(entry, ['title']), 200);
    if (!epTitle) continue;

    let audioUrl = '';
    let mimeType = '';
    let fileSize = 0;

    if (feedType === 'rss') {
      const enclosures = extractSelfOrOpenTagAttrs(entry, ['enclosure', 'media:content']);
      for (const enc of enclosures) {
        const candidateUrl = sanitizePodcastUrl(enc.attrs.url, { httpsOnly: false });
        if (!candidateUrl) continue;
        if (enc.tag === 'enclosure' || isAudioMimeOrUrl(enc.attrs.type, candidateUrl)) {
          if (enc.attrs.type && /^image\//i.test(enc.attrs.type)) continue;
          audioUrl = candidateUrl;
          mimeType = cleanSingleLine(enc.attrs.type || 'audio/mpeg', 60).toLowerCase();
          const len = Number.parseInt(enc.attrs.length || enc.attrs.filesize || '', 10);
          if (Number.isFinite(len) && len > 0) fileSize = len;
          break;
        }
      }
    } else {
      const enc = extractAtomLink(entry, 'enclosure');
      if (enc) {
        const candidateUrl = sanitizePodcastUrl(enc.href, { httpsOnly: false });
        if (candidateUrl && isAudioMimeOrUrl(enc.type, candidateUrl)) {
          audioUrl = candidateUrl;
          mimeType = cleanSingleLine(enc.type || 'audio/mpeg', 60).toLowerCase();
          const len = Number.parseInt(enc.length || '', 10);
          if (Number.isFinite(len) && len > 0) fileSize = len;
        }
      }
    }

    if (!audioUrl) continue;

    const normalizedAudio = normalizeAudioUrl(audioUrl);
    if (seenAudioUrls.has(normalizedAudio)) continue;

    const rawGuid = cleanSingleLine(
      extractTagContent(entry, feedType === 'atom' ? ['id'] : ['guid', 'id']),
      300
    );
    const dedupeKey = rawGuid || normalizedAudio;
    if (seenKeys.has(dedupeKey)) continue;

    seenKeys.add(dedupeKey);
    seenAudioUrls.add(normalizedAudio);

    const epDesc = stripHtmlToText(
      extractTagContent(entry, ['itunes:summary', 'description', 'summary', 'content:encoded', 'content']),
      520
    );
    const pubDate = parseDateToIso(
      extractTagContent(entry, ['pubDate', 'published', 'updated', 'dc:date'])
    );
    const durationSec = parseDurationToSeconds(
      extractTagContent(entry, ['itunes:duration', 'duration'])
    );
    const epImage = extractImageUrl(entry) || imageUrl;
    const epLink = feedType === 'atom'
      ? sanitizePodcastUrl(extractAtomLink(entry, 'alternate')?.href || '', { httpsOnly: false })
      : sanitizePodcastUrl(extractTagContent(entry, ['link']), { httpsOnly: false });

    episodes.push({
      id: 'ep-' + hashId(safeFeedUrl + '|' + dedupeKey),
      title: epTitle,
      description: epDesc,
      audioUrl,
      mimeType,
      fileSize,
      pubDate,
      durationSec,
      imageUrl: epImage,
      link: epLink
    });
  }

  episodes.sort((a, b) => {
    const ta = a.pubDate ? Date.parse(a.pubDate) : 0;
    const tb = b.pubDate ? Date.parse(b.pubDate) : 0;
    return tb - ta;
  });

  return {
    id: 'pod-' + hashId(safeFeedUrl),
    title,
    author,
    description,
    imageUrl,
    link,
    language,
    category,
    feedUrl: safeFeedUrl,
    feedType,
    episodeCount: episodes.length,
    episodes: episodes.slice(0, MAX_EPISODES)
  };
}

async function readTextWithLimit(response, maxBytes) {
  const declaredLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    if (response.body && typeof response.body.cancel === 'function') {
      response.body.cancel().catch(() => {});
    }
    return { tooLarge: true, text: '' };
  }

  if (!response.body) return { tooLarge: false, text: '' };
  const reader = response.body.getReader();
  const chunks = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.length === 0) continue;
      totalBytes += value.length;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        return { tooLarge: true, text: '' };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }

  return { tooLarge: false, text: new TextDecoder('utf-8', { fatal: false }).decode(bytes) };
}

async function fetchFeedWithRedirects(startUrl, fetcher, signal) {
  let currentUrl = startUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await fetcher(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5',
        'User-Agent': 'OmniraPodcasts/1.0 (+https://omnira-88c.pages.dev)'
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
      const safeNext = sanitizePodcastUrl(resolved, { httpsOnly: false });
      if (!safeNext) return null;
      if (new URL(currentUrl).protocol === 'https:' && new URL(safeNext).protocol !== 'https:') return null;
      currentUrl = safeNext;
      continue;
    }

    return { res, finalUrl: currentUrl };
  }
  return null;
}

function setCached(url, payload) {
  if (feedCache.size >= CACHE_MAX) {
    const oldest = feedCache.keys().next().value;
    if (oldest !== undefined) feedCache.delete(oldest);
  }
  feedCache.set(url, { ts: Date.now(), payload });
}

export async function handlePodcastsRequest(request, options = {}) {
  const fetcher = options.fetch || fetch;
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : FETCH_TIMEOUT_MS;
  const reqUrl = new URL(request.url);
  const rawTarget = reqUrl.searchParams.get('url');
  const target = sanitizePodcastUrl(rawTarget, { httpsOnly: false });

  if (!target) {
    return jsonResponse({ error: 'invalid_url' }, 400);
  }

  const bypassCache = reqUrl.searchParams.get('refresh') === '1';
  const cached = feedCache.get(target);
  if (!bypassCache && cached && (Date.now() - cached.ts) < CACHE_TTL_MS) {
    return jsonResponse(cached.payload, 200, 300);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const outcome = await fetchFeedWithRedirects(target, fetcher, controller.signal);
    if (!outcome || !outcome.res) {
      return jsonResponse({ error: 'feed_unreachable' }, 502);
    }
    const { res } = outcome;
    if (!res.ok) {
      if (res.body && typeof res.body.cancel === 'function') {
        res.body.cancel().catch(() => {});
      }
      return jsonResponse({ error: 'feed_unreachable', status: res.status }, 502);
    }

    const { tooLarge, text } = await readTextWithLimit(res, MAX_FEED_BYTES);
    if (tooLarge) {
      return jsonResponse({ error: 'feed_too_large' }, 413);
    }

    const podcast = parsePodcastFeedXml(text, target);
    if (!podcast) {
      return jsonResponse({ error: 'invalid_feed' }, 422);
    }

    const payload = { podcast, fetchedAt: new Date().toISOString() };
    setCached(target, payload);
    return jsonResponse(payload, 200, 300);
  } catch (err) {
    if (err && err.name === 'AbortError') {
      return jsonResponse({ error: 'feed_timeout' }, 504);
    }
    return jsonResponse({ error: 'feed_unreachable' }, 502);
  } finally {
    clearTimeout(timer);
  }
}
