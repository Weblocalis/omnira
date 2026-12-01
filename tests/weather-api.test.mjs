import test from 'node:test';
import assert from 'node:assert/strict';
import { handleWeatherRequest } from '../functions/_shared/weather.js';

test('rejects missing locations', async () => {
  const response = await handleWeatherRequest(new Request('https://example.test/api/weather'));
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: 'missing_location' });
});

test('rejects invalid or incomplete coordinates before calling external APIs', async () => {
  const invalid = await handleWeatherRequest(new Request('https://example.test/api/weather?lat=91&lng=2'));
  const incomplete = await handleWeatherRequest(new Request('https://example.test/api/weather?lat=48'));
  assert.equal(invalid.status, 400);
  assert.equal(incomplete.status, 400);
});

test('returns normalized weather data for GPS coordinates without an API key', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async (input) => {
    const url = new URL(input);
    assert.equal(url.hostname, 'api.open-meteo.com');
    return new Response(JSON.stringify({
      timezone: 'Europe/Paris',
      current: {
        time: '2026-12-01T12:00', temperature_2m: 12.5, relative_humidity_2m: 70,
        apparent_temperature: 11.2, is_day: 1, weather_code: 3,
        wind_speed_10m: 14, wind_direction_10m: 180
      },
      daily: { temperature_2m_min: [8], temperature_2m_max: [14] }
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const response = await handleWeatherRequest(new Request('https://example.test/api/weather?lat=48.85&lng=2.35&lang=fr'));
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.locationName, 'Position actuelle');
  assert.equal(data.temperature.degrees, 12.5);
  assert.equal(data.condition.text, 'Couvert');
  assert.equal(data.wind.cardinal, 'S');
  assert.equal(data.minTemperature.degrees, 8);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('geocodes a city and returns localized weather without an API key', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async (input) => {
    const url = new URL(input);
    if (url.hostname === 'geocoding-api.open-meteo.com') {
      assert.equal(url.searchParams.get('name'), 'Paris');
      return new Response(JSON.stringify({ results: [{ name: 'Paris', country: 'France', latitude: 48.8566, longitude: 2.3522 }] }), { status: 200 });
    }
    if (url.hostname === 'api.open-meteo.com') {
      return new Response(JSON.stringify({
        timezone: 'Europe/Paris',
        current: { temperature_2m: 18, apparent_temperature: 17, relative_humidity_2m: 60, is_day: 1, weather_code: 0, wind_speed_10m: 9, wind_direction_10m: 90 },
        daily: { temperature_2m_min: [12], temperature_2m_max: [20] }
      }), { status: 200 });
    }
    throw new Error('Unexpected host: ' + url.hostname);
  };
  const response = await handleWeatherRequest(new Request('https://example.test/api/weather?city=Paris&lang=fr'));
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.locationName, 'Paris, France');
  assert.equal(data.condition.text, 'Ciel dégagé');
  assert.equal(data.attribution, 'Open-Meteo');
});
