import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearNowPlayingCache,
  handleNowPlayingRequest,
  parseIcyStreamTitle,
  sanitizePublicUrl
} from '../functions/_shared/now-playing.js';

test('parseIcyStreamTitle extracts valid titles and filters placeholder strings', () => {
  assert.equal(parseIcyStreamTitle("StreamTitle='Miles Davis - So What';StreamUrl='';"), 'Miles Davis - So What');
  assert.equal(parseIcyStreamTitle('StreamTitle="FIP - Live Session";'), 'FIP - Live Session');
  assert.equal(parseIcyStreamTitle("StreamTitle=' - ';"), '');
  assert.equal(parseIcyStreamTitle("StreamTitle='Unknown';"), '');
  assert.equal(parseIcyStreamTitle(''), '');
});

test('rejects invalid, private, and SSRF target URLs on /api/now-playing', async () => {
  clearNowPlayingCache();
  for (const badUrl of [
    'http://127.0.0.1:8000/live.mp3',
    'http://10.0.0.5/live.mp3',
    'http://169.254.169.254/latest/meta-data/',
    'http://192.0.2.10/stream.mp3',
    'http://198.18.0.1/stream.mp3',
    'http://224.0.0.1/stream.mp3',
    'http://255.255.255.255/stream.mp3',
    'http://[2001:db8::1]/stream.mp3',
    'http://[2002:7f00:1::1]/stream.mp3',
    'http://[::ffff:7f00:1]/stream.mp3',
    'http://router.internal/stream.mp3',
    'http://example.onion/stream.mp3',
    'http://user:pass@radio.example.org/stream.mp3',
    'javascript:alert(1)'
  ]) {
    const res = await handleNowPlayingRequest(
      new Request(`http://localhost/api/now-playing?url=${encodeURIComponent(badUrl)}`)
    );
    assert.equal(res.status, 400, `Expected 400 for ${badUrl}`);
  }
});

test('keeps valid public IPv4, IPv6, and radio hostnames available', () => {
  assert.equal(sanitizePublicUrl('https://8.8.8.8/live.mp3'), 'https://8.8.8.8/live.mp3');
  assert.equal(sanitizePublicUrl('https://[2606:4700:4700::1111]/live.mp3'), 'https://[2606:4700:4700::1111]/live.mp3');
  assert.equal(sanitizePublicUrl('https://radio.example.org/live.mp3'), 'https://radio.example.org/live.mp3');
});

test('bypasses HLS and playlist URLs without fetching upstream', async () => {
  clearNowPlayingCache();
  let fetched = false;
  const mockFetch = async () => {
    fetched = true;
    return new Response('', { status: 200 });
  };
  const res = await handleNowPlayingRequest(
    new Request('http://localhost/api/now-playing?url=' + encodeURIComponent('https://stream.example.org/live/playlist.m3u8')),
    { fetch: mockFetch }
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.title, '');
  assert.equal(fetched, false);
});

test('blocks unsafe redirect targets pointing to localhost/private network', async () => {
  clearNowPlayingCache();
  let calls = 0;
  const mockFetch = async () => {
    calls++;
    return new Response(null, {
      status: 302,
      headers: { location: 'http://127.0.0.1:9000/internal.mp3' }
    });
  };
  const res = await handleNowPlayingRequest(
    new Request('http://localhost/api/now-playing?url=' + encodeURIComponent('https://public-radio.example.com/redirect.mp3')),
    { fetch: mockFetch }
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.title, '');
  assert.equal(calls, 1);
});

test('blocks HTTPS-to-HTTP redirect downgrades before following them', async () => {
  clearNowPlayingCache();
  let calls = 0;
  const mockFetch = async () => {
    calls++;
    return new Response(null, {
      status: 302,
      headers: { location: 'http://radio.example.org/insecure.mp3' }
    });
  };
  const res = await handleNowPlayingRequest(
    new Request('http://localhost/api/now-playing?url=' + encodeURIComponent('https://radio.example.org/secure.mp3')),
    { fetch: mockFetch }
  );
  assert.equal(res.status, 200);
  assert.equal((await res.json()).title, '');
  assert.equal(calls, 1);
});

test('enforces the maximum number of public redirects', async () => {
  clearNowPlayingCache();
  let calls = 0;
  const mockFetch = async (url) => {
    calls++;
    const next = new URL(url);
    next.pathname = `/redirect-${calls}.mp3`;
    return new Response(null, { status: 302, headers: { location: next.href } });
  };
  const res = await handleNowPlayingRequest(
    new Request('http://localhost/api/now-playing?url=' + encodeURIComponent('https://radio.example.org/start.mp3')),
    { fetch: mockFetch }
  );
  assert.equal(res.status, 200);
  assert.equal((await res.json()).title, '');
  assert.equal(calls, 3);
});

test('handles oversized upstream chunks without retaining bytes beyond the read budget', async () => {
  clearNowPlayingCache();
  const metaint = 512;
  const meta = new TextEncoder().encode("StreamTitle='Bounded Stream';");
  const paddedLength = Math.ceil(meta.length / 16) * 16;
  const frame = new Uint8Array(400 * 1024);
  frame[metaint] = paddedLength / 16;
  frame.set(meta, metaint + 1);
  const mockFetch = async () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(frame);
      controller.close();
    }
  }), { headers: { 'icy-metaint': String(metaint) } });
  const res = await handleNowPlayingRequest(
    new Request('http://localhost/api/now-playing?url=' + encodeURIComponent('https://radio.example.org/large-chunk.mp3')),
    { fetch: mockFetch }
  );
  assert.equal((await res.json()).title, 'Bounded Stream');
});

test('aborts an upstream request when the now-playing timeout expires', async () => {
  clearNowPlayingCache();
  let signal;
  const mockFetch = (_url, init) => new Promise((resolve, reject) => {
    signal = init.signal;
    signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
  });
  const res = await handleNowPlayingRequest(
    new Request('http://localhost/api/now-playing?url=' + encodeURIComponent('https://radio.example.org/slow.mp3')),
    { fetch: mockFetch, timeoutMs: 5 }
  );
  assert.equal(signal.aborted, true);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).title, '');
});

test('reads ICY StreamTitle from icy-metaint audio stream and caches result', async () => {
  clearNowPlayingCache();
  const metaint = 512;
  const metaString = "StreamTitle='Daft Punk - Veridis Quo';";
  const encodedMeta = new TextEncoder().encode(metaString);
  const paddedLen = Math.ceil(encodedMeta.length / 16) * 16;
  const lenByte = paddedLen / 16;

  const frame = new Uint8Array(metaint + 1 + paddedLen + 64);
  frame[metaint] = lenByte;
  frame.set(encodedMeta, metaint + 1);

  let fetchCount = 0;
  const mockFetch = async (url, init) => {
    fetchCount++;
    assert.equal(init.headers['Icy-MetaData'], '1');
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(frame.subarray(0, 300));
        controller.enqueue(frame.subarray(300));
        controller.close();
      }
    });
    return new Response(stream, {
      status: 200,
      headers: {
        'icy-metaint': String(metaint),
        'icy-name': 'Test Electro FM',
        'icy-genre': 'Electronic',
        'icy-description': 'A test station description'
      }
    });
  };

  const target = 'https://radio.example.org/electro.mp3';
  const res1 = await handleNowPlayingRequest(
    new Request('http://localhost/api/now-playing?url=' + encodeURIComponent(target)),
    { fetch: mockFetch }
  );
  assert.equal(res1.status, 200);
  const body1 = await res1.json();
  assert.equal(body1.title, 'Daft Punk - Veridis Quo');
  assert.equal(body1.station, 'Test Electro FM');
  assert.equal(body1.genre, 'Electronic');
  assert.equal(body1.description, 'A test station description');
  assert.equal(fetchCount, 1);

  const res2 = await handleNowPlayingRequest(
    new Request('http://localhost/api/now-playing?url=' + encodeURIComponent(target)),
    { fetch: mockFetch }
  );
  const body2 = await res2.json();
  assert.equal(body2.title, 'Daft Punk - Veridis Quo');
  assert.equal(fetchCount, 1);
});
