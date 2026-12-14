import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = fs.readFileSync(path.join(ROOT, 'assets/js/stations.js'), 'utf8');
const window = {};
vm.runInNewContext(source, { window, Object, Array, String, URL });

const stations = window.STATIONS;

test('built-in station catalog has unique stable IDs and required fields', () => {
  assert.ok(Array.isArray(stations) && stations.length > 0, 'Catalog must be a non-empty array');

  const ids = new Set();
  for (const station of stations) {
    assert.equal(typeof station.id, 'string', 'Every station needs an ID');
    assert.ok(station.id.trim(), 'Station ID cannot be empty');
    assert.ok(!ids.has(station.id), 'Duplicate station ID: ' + station.id);
    ids.add(station.id);

    for (const field of ['name', 'country', 'language', 'genre', 'streamUrl']) {
      assert.equal(typeof station[field], 'string', station.id + ' needs ' + field);
      assert.ok(station[field].trim(), station.id + ' has an empty ' + field);
    }
  }
});

test('built-in station streams use public HTTPS URLs', () => {
  for (const station of stations) {
    let url;
    assert.doesNotThrow(() => { url = new URL(station.streamUrl); }, station.id + ' has an invalid stream URL');
    assert.equal(url.protocol, 'https:', station.id + ' must use HTTPS');
    assert.equal(url.username, '', station.id + ' stream URL must not contain credentials');
    assert.equal(url.password, '', station.id + ' stream URL must not contain credentials');
  }
});

test('station logos use HTTPS or existing local assets', () => {
  for (const station of stations) {
    if (!station.logoUrl) continue;

    if (/^https:\/\//i.test(station.logoUrl)) {
      const url = new URL(station.logoUrl);
      assert.equal(url.username, '', station.id + ' logo URL must not contain credentials');
      assert.equal(url.password, '', station.id + ' logo URL must not contain credentials');
      continue;
    }

    assert.ok(!station.logoUrl.startsWith('/') && !station.logoUrl.split('/').includes('..'),
      station.id + ' local logo path must stay inside the site');
    const logoPath = path.resolve(ROOT, station.logoUrl);
    assert.ok(logoPath.startsWith(path.resolve(ROOT, 'assets/logos') + path.sep),
      station.id + ' local logo must be inside assets/logos');
    assert.ok(fs.existsSync(logoPath), station.id + ' local logo file is missing: ' + station.logoUrl);
  }
});
