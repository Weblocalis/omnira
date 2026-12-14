const DEFAULT_TIMEOUT_MS = 8000;

export function jsonResponse(data, status = 200, maxAgeSec = 0) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': maxAgeSec > 0 ? `public, max-age=${maxAgeSec}` : 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

async function readJsonWithLimit(response, maxBytes) {
  const declaredLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    if (response.body && typeof response.body.cancel === 'function') {
      response.body.cancel().catch(() => {});
    }
    return null;
  }

  if (!response.body) return null;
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
        return null;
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

  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch (error) {
    return null;
  }
}

export async function fetchJsonWithTimeout(url, options = {}) {
  const fetcher = options.fetch || fetch;
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : DEFAULT_TIMEOUT_MS;
  const maxBytes = Number.isFinite(options.maxBytes) ? Math.max(1, options.maxBytes) : 1024 * 1024;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetcher(String(url), {
      method: 'GET',
      headers: Object.assign({ Accept: 'application/json' }, options.headers || {}),
      signal: controller.signal
    });
    if (!response.ok) {
      if (response.body && typeof response.body.cancel === 'function') {
        response.body.cancel().catch(() => {});
      }
      return { ok: false, status: response.status, data: null };
    }
    const data = await readJsonWithLimit(response, maxBytes);
    return { ok: true, status: response.status, data };
  } finally {
    clearTimeout(timer);
  }
}

export function cleanText(value, maxLen = 100) {
  return String(value || '')
    .replace(/[\\u0000-\\u001f\\u007f]+/g, ' ')
    .replace(/\\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function isBlockedIpv4(a, b, c, d) {
  const ip = (((a * 256 + b) * 256 + c) * 256 + d) >>> 0;
  const ranges = [
    [0x00000000, 8],   // "This" network
    [0x0a000000, 8],   // Private
    [0x64400000, 10],  // Shared address space / CGNAT
    [0x7f000000, 8],   // Loopback
    [0xa9fe0000, 16],  // Link-local / cloud metadata
    [0xac100000, 12],  // Private
    [0xc0000000, 24],  // IETF protocol assignments
    [0xc0000200, 24],  // Documentation
    [0xc0586300, 24],  // Deprecated 6to4 relay anycast
    [0xc0a80000, 16],  // Private
    [0xc6120000, 15],  // Benchmarking
    [0xc6336400, 24],  // Documentation
    [0xcb007100, 24],  // Documentation
    [0xe0000000, 4],   // Multicast
    [0xf0000000, 4]    // Reserved / broadcast
  ];
  return ranges.some(([network, prefix]) => {
    const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
    return ((ip & mask) >>> 0) === network;
  });
}

function parseIpv6(host) {
  let value = host;
  if (value.includes('.')) {
    const lastColon = value.lastIndexOf(':');
    if (lastColon < 0) return null;
    const octets = value.slice(lastColon + 1).split('.').map(Number);
    if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    value = value.slice(0, lastColon + 1) +
      ((octets[0] << 8) | octets[1]).toString(16) + ':' +
      ((octets[2] << 8) | octets[3]).toString(16);
  }

  if ((value.match(/::/g) || []).length > 1) return null;
  const halves = value.split('::');
  const parseHalf = (part) => part ? part.split(':').map((group) => {
    if (!/^[0-9a-f]{1,4}$/i.test(group)) return NaN;
    return Number.parseInt(group, 16);
  }) : [];
  const left = parseHalf(halves[0]);
  const right = parseHalf(halves[1] || '');
  if (left.concat(right).some((n) => !Number.isInteger(n))) return null;
  const missing = 8 - left.length - right.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = left.concat(Array(Math.max(0, missing)).fill(0), right);
  if (groups.length !== 8) return null;
  return groups.reduce((result, group) => (result << 16n) | BigInt(group), 0n);
}

function inIpv6Range(address, network, prefix) {
  const shift = 128n - BigInt(prefix);
  return (address >> shift) === (network >> shift);
}

export function isPrivateOrLocalHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\\[|\\]$/g, '').replace(/\\.$/, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    ['.localhost', '.local', '.internal', '.home', '.lan', '.test', '.invalid', '.example', '.onion', '.arpa']
      .some((suffix) => host.endsWith(suffix))
  ) {
    return true;
  }

  if (host.includes(':')) {
    const address = parseIpv6(host);
    if (address === null) return true;
    // Permit only global unicast (2000::/3), excluding transition, documentation,
    // and special-purpose ranges that can tunnel or route to non-public networks.
    const globalUnicast = 0x20000000000000000000000000000000n;
    if (!inIpv6Range(address, globalUnicast, 3)) return true;
    const blockedRanges = [
      [0x20010000000000000000000000000000n, 23], // IETF special-purpose
      [0x20010db8000000000000000000000000n, 32], // Documentation
      [0x20020000000000000000000000000000n, 16], // 6to4 transition
      [0x3fff0000000000000000000000000000n, 20]  // Documentation
    ];
    return blockedRanges.some(([network, prefix]) => inIpv6Range(address, network, prefix));
  }

  const ipv4 = host.match(/^(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})$/);
  if (ipv4) {
    const octets = ipv4.slice(1).map(Number);
    if (octets.some((n) => n > 255)) return true;
    return isBlockedIpv4(...octets);
  }
  return false;
}

export function sanitizePublicUrl(raw, { httpsOnly = false } = {}) {
  const s = String(raw || '').trim();
  if (!s || s.length > 500) return '';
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
