import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearRadioDirectoryCache,
  handleStationsRequest,
  normalizeRadioBrowserStation,
  scoreStationQuality
} from '../functions/_shared/radio-directory.js';

test('normalizes valid public HTTPS station and strips unsafe/private URLs', () => {
  const valid = normalizeRadioBrowserStation({
    stationuuid: '12345678-1234-1234-1234-1234567890ab',
    name: '  Radio Tokyo  ',
    country: 'Japan',
    countrycode: 'jp',
    language: 'japanese, english',
    tags: 'j-pop, anime, electronic',
    url_resolved: 'https://stream.example.jp/live.mp3',
    favicon: 'https://example.jp/logo.png',
    homepage: 'https://example.jp/',
    bitrate: 192,
    codec: 'mp3',
    votes: 420
  });
  assert.ok(valid);
  assert.equal(valid.id, 'rb:12345678-1234-1234-1234-1234567890ab');
  assert.equal(valid.countryCode, 'JP');
  assert.equal(valid.bitrate, 192);
  assert.equal(valid.codec, 'MP3');

  const blockedLocal = normalizeRadioBrowserStation({
    stationuuid: '12345678-1234-1234-1234-1234567890cd',
    name: 'Internal SSRF',
    url_resolved: 'http://127.0.0.1:8000/stream.mp3'
  }, { httpsOnly: false });
  assert.equal(blockedLocal, null);

  const blockedJs = normalizeRadioBrowserStation({
    stationuuid: '12345678-1234-1234-1234-1234567890ef',
    name: 'XSS Stream',
    url_resolved: 'javascript:alert(1)'
  }, { httpsOnly: false });
  assert.equal(blockedJs, null);

  for (const privateUrl of [
    'http://[::ffff:127.0.0.1]/live.mp3',
    'http://100.64.0.1/live.mp3',
    'http://0.0.0.0/live.mp3',
    'http://[::]/live.mp3',
    'http://169.254.169.254/latest/meta-data/'
  ]) {
    const blocked = normalizeRadioBrowserStation({
      stationuuid: '12345678-1234-1234-1234-1234567890aa',
      name: 'Blocked Host',
      url_resolved: privateUrl
    }, { httpsOnly: false });
    assert.equal(blocked, null, `Expected ${privateUrl} to be rejected`);
  }
});


test('falls back to the next mirror when an upstream returns invalid JSON', async () => {
  clearRadioDirectoryCache();
  const seenUrls = [];
  const mockFetch = async (url) => {
    seenUrls.push(String(url));
    if (seenUrls.length === 1) {
      return new Response('not-json', { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    assert.match(String(url), /^https:\/\/de2\.api\.radio-browser\.info\//);
    return new Response(JSON.stringify([
      {
        stationuuid: 'dddddddd-eeee-ffff-0000-111111111111',
        name: 'Mirror Fallback Radio',
        country: 'France',
        countrycode: 'FR',
        url_resolved: 'https://fallback.example.fr/live.mp3',
        lastcheckok: 1
      }
    ]), { status: 200 });
  };

  const res = await handleStationsRequest(
    new Request('http://localhost/api/stations?limit=5'),
    { fetch: mockFetch }
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.stations.length, 1);
  assert.equal(body.stations[0].name, 'Mirror Fallback Radio');
  assert.equal(seenUrls.length, 2);
});

test('moves to the next mirror after a per-mirror timeout', async () => {
  clearRadioDirectoryCache();
  const seenUrls = [];
  const mockFetch = (url, init) => {
    seenUrls.push(String(url));
    if (seenUrls.length === 1) {
      return new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
      });
    }
    assert.equal(new URL(String(url)).hostname, 'de2.api.radio-browser.info');
    return Promise.resolve(new Response(JSON.stringify([{
      stationuuid: 'ffffffff-0000-1111-2222-333333333333',
      name: 'Timeout Fallback Radio',
      url_resolved: 'https://timeout-fallback.example.org/live.mp3',
      lastcheckok: 1
    }]), { status: 200 }));
  };

  const res = await handleStationsRequest(
    new Request('http://localhost/api/stations?limit=5'),
    { fetch: mockFetch, mirrorTimeoutMs: 15, mirrorTotalTimeoutMs: 250 }
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.stations[0].name, 'Timeout Fallback Radio');
  assert.equal(seenUrls.length, 2);
});

test('retries another mirror when the upstream JSON has the wrong endpoint shape', async () => {
  clearRadioDirectoryCache();
  const seenUrls = [];
  const mockFetch = async (url) => {
    seenUrls.push(String(url));
    if (seenUrls.length === 1) {
      return new Response(JSON.stringify({ unexpected: true }), { status: 200 });
    }
    assert.equal(new URL(String(url)).hostname, 'de2.api.radio-browser.info');
    return new Response(JSON.stringify([{
      stationuuid: 'eeeeeeee-ffff-0000-1111-222222222222',
      name: 'Shape Fallback Radio',
      url_resolved: 'https://shape-fallback.example.org/live.mp3',
      lastcheckok: 1
    }]), { status: 200 });
  };

  const res = await handleStationsRequest(
    new Request('http://localhost/api/stations?limit=5'),
    { fetch: mockFetch }
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.stations[0].name, 'Shape Fallback Radio');
  assert.equal(seenUrls.length, 2);
});

test('returns normalized stations from search endpoint and validates mode', async () => {
  clearRadioDirectoryCache();
  const seenUrls = [];
  const mockFetch = async (url) => {
    seenUrls.push(url);
    assert.match(url, /^https:\/\/de1\.api\.radio-browser\.info\/json\/stations\/search/);
    return new Response(JSON.stringify([
      {
        stationuuid: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
        name: 'FIP World Test',
        country: 'France',
        countrycode: 'FR',
        language: 'french',
        tags: 'eclectic, jazz',
        url_resolved: 'https://icecast.radiofrance.fr/fip-midfi.mp3',
        favicon: 'http://insecure-logo.example/logo.png',
        homepage: 'https://www.radiofrance.fr/fip',
        bitrate: 128,
        codec: 'MP3',
        votes: 900,
        lastcheckok: 1
      },
      {
        stationuuid: 'bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee',
        name: 'Broken Station',
        url_resolved: 'https://broken.example/stream.mp3',
        lastcheckok: 0
      }
    ]), { status: 200 });
  };

  const res = await handleStationsRequest(
    new Request('http://localhost/api/stations?tag=jazz&countrycode=fr&sort=popular&limit=10'),
    { fetch: mockFetch }
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.stations.length, 1);
  assert.equal(body.stations[0].name, 'FIP World Test');
  assert.equal(body.stations[0].logoUrl, '');

  await handleStationsRequest(
    new Request('http://localhost/api/stations?sort=alpha&limit=5'),
    { fetch: mockFetch }
  );
  assert.match(seenUrls[1], /order=name&reverse=false/);

  const badMode = await handleStationsRequest(new Request('http://localhost/api/stations?mode=unknown'), { fetch: mockFetch });
  assert.equal(badMode.status, 400);
});


test('uses the exact-country endpoint for a country-only catalogue request', async () => {
  clearRadioDirectoryCache();
  const seenUrls = [];
  const mockFetch = async (url) => {
    seenUrls.push(String(url));
    const upstream = new URL(url);
    assert.equal(upstream.pathname, '/json/stations/bycountrycodeexact/FR');
    assert.equal(upstream.searchParams.get('hidebroken'), 'true');
    assert.equal(upstream.searchParams.get('order'), 'votes');
    assert.equal(upstream.searchParams.get('reverse'), 'true');
    assert.equal(upstream.searchParams.has('countrycode'), false);
    assert.equal(upstream.searchParams.has('is_https'), false);

    return new Response(JSON.stringify([{
      stationuuid: 'cccccccc-dddd-eeee-ffff-000000000001',
      name: 'France Radio Test',
      country: 'France',
      countrycode: 'FR',
      language: 'french',
      tags: 'news',
      url_resolved: 'https://stream.example.fr/live.mp3',
      lastcheckok: 1
    }]), { status: 200 });
  };

  const request = () => new Request('http://localhost/api/stations?countrycode=fr&sort=popular&limit=10');
  const first = await handleStationsRequest(request(), { fetch: mockFetch });
  assert.equal(first.status, 200);
  const firstBody = await first.json();
  assert.equal(firstBody.stations.length, 1);
  assert.equal(firstBody.stations[0].name, 'France Radio Test');
  assert.equal(firstBody.stations[0].countryCode, 'FR');

  const cached = await handleStationsRequest(request(), { fetch: mockFetch });
  assert.equal(cached.status, 200);
  assert.equal(seenUrls.length, 1, 'the country result should be served from the directory cache');
});

test('returns deduplicated countries list', async () => {
  clearRadioDirectoryCache();
  const mockFetch = async () => new Response(JSON.stringify([
    { name: 'France', iso_3166_1: 'FR', stationcount: 3000 },
    { name: 'France Dup', iso_3166_1: 'FR', stationcount: 2 },
    { name: 'Invalid', iso_3166_1: '', stationcount: 50 }
  ]), { status: 200 });

  const res = await handleStationsRequest(new Request('http://localhost/api/stations?mode=countries'), { fetch: mockFetch });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.countries, [{ code: 'FR', name: 'France', count: 3000 }]);
});

test('scores station reliability and prioritizes lower bitrates when dataSaver is enabled', async () => {
  clearRadioDirectoryCache();
  const hqWithLogo = {
    bitrate: 192,
    codec: 'MP3',
    logoUrl: 'https://example.org/logo.png',
    genre: 'Jazz',
    website: 'https://example.org',
    votes: 120,
    clicks: 400
  };
  const ecoStation = {
    bitrate: 64,
    codec: 'AAC',
    logoUrl: 'https://example.org/eco.png',
    genre: 'Jazz',
    website: 'https://example.org',
    votes: 90,
    clicks: 300
  };
  const bareUnknown = {
    bitrate: 0,
    codec: '',
    logoUrl: '',
    genre: '',
    website: '',
    votes: 5,
    clicks: 10
  };

  assert.ok(scoreStationQuality(hqWithLogo) > scoreStationQuality(bareUnknown));
  assert.ok(
    scoreStationQuality(ecoStation, { dataSaver: true }) > scoreStationQuality(hqWithLogo, { dataSaver: true })
  );

  const mockFetch = async () => new Response(JSON.stringify([
    {
      stationuuid: '11111111-1111-1111-1111-111111111111',
      name: 'Heavy HiFi 320',
      url_resolved: 'https://stream.example.com/320.mp3',
      favicon: 'https://stream.example.com/320.png',
      tags: 'pop',
      codec: 'MP3',
      bitrate: 320,
      votes: 300,
      clickcount: 500,
      lastcheckok: 1
    },
    {
      stationuuid: '22222222-2222-2222-2222-222222222222',
      name: 'Mobile Eco 64',
      url_resolved: 'https://stream.example.com/64.aac',
      favicon: 'https://stream.example.com/64.png',
      tags: 'pop',
      codec: 'AAC',
      bitrate: 64,
      votes: 280,
      clickcount: 450,
      lastcheckok: 1
    }
  ]), { status: 200 });

  const ecoRes = await handleStationsRequest(
    new Request('http://localhost/api/stations?datasaver=1&limit=2'),
    { fetch: mockFetch }
  );
  assert.equal(ecoRes.status, 200);
  const ecoBody = await ecoRes.json();
  assert.equal(ecoBody.stations[0].name, 'Mobile Eco 64');
});


test('returns the upstream pagination cursor when popular results are over-fetched', async () => {
  clearRadioDirectoryCache();
  const mockFetch = async () => new Response(JSON.stringify(Array.from({ length: 50 }, (_, index) => ({
    stationuuid: `abababab-0000-0000-0000-${String(index).padStart(12, '0')}`,
    name: `Pagination Radio ${index}`,
    url_resolved: `https://pagination-${index}.example.org/live.mp3`,
    votes: 100 - index,
    lastcheckok: 1
  }))), { status: 200 });

  const res = await handleStationsRequest(
    new Request('http://localhost/api/stations?limit=36&sort=popular'),
    { fetch: mockFetch }
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.stations.length, 36);
  assert.equal(body.offset, 0);
  assert.equal(body.limit, 36);
  assert.equal(body.nextOffset, 50);
  assert.equal(body.hasMore, true);
});
