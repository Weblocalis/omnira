import test from 'node:test';
import assert from 'node:assert/strict';
import { handleWeatherRequest } from '../functions/_shared/weather.js';

test('returns 503 when the Google Maps API key is missing', async () => {
  const response = await handleWeatherRequest(new Request('https://example.test/api/weather?city=Paris'));
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'weather_unconfigured' });
});

test('rejects missing locations', async () => {
  const response = await handleWeatherRequest(
    new Request('https://example.test/api/weather'),
    { GOOGLE_MAPS_API_KEY: 'test-key' }
  );
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: 'missing_location' });
});

test('rejects invalid or incomplete coordinates before calling Google', async () => {
  const invalid = await handleWeatherRequest(
    new Request('https://example.test/api/weather?lat=91&lng=2'),
    { GOOGLE_MAPS_API_KEY: 'test-key' }
  );
  const incomplete = await handleWeatherRequest(
    new Request('https://example.test/api/weather?lat=48'),
    { GOOGLE_MAPS_API_KEY: 'test-key' }
  );
  assert.equal(invalid.status, 400);
  assert.equal(incomplete.status, 400);
});

test('returns normalized weather data for valid coordinates', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });

  globalThis.fetch = async (input) => {
    const url = new URL(input);
    if (url.hostname === 'weather.googleapis.com') {
      return new Response(JSON.stringify({
        isDaytime: true,
        temperature: { degrees: 18, unit: 'CELSIUS' },
        feelsLikeTemperature: { degrees: 17, unit: 'CELSIUS' },
        relativeHumidity: 60,
        weatherCondition: {
          type: 'CLOUDY',
          description: { text: 'Cloudy' },
          iconBaseUri: 'https://maps.gstatic.com/weather/cloudy'
        }
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.hostname === 'geocode.googleapis.com') {
      return new Response(JSON.stringify({
        results: [{
          formattedAddress: 'Paris, France',
          addressComponents: [
            { types: ['locality'], longText: 'Paris' },
            { types: ['country'], longText: 'France' }
          ]
        }]
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    throw new Error(`Unexpected host: ${url.hostname}`);
  };

  const response = await handleWeatherRequest(
    new Request('https://example.test/api/weather?lat=48.8566&lng=2.3522&lang=fr'),
    { GOOGLE_MAPS_API_KEY: 'test-key' }
  );
  const data = await response.json();

  assert.equal(response.status, 200);
  assert.equal(data.locationName, 'Paris, France');
  assert.equal(data.temperature.degrees, 18);
  assert.equal(data.condition.type, 'CLOUDY');
  assert.equal(data.condition.iconUrl, 'https://maps.gstatic.com/weather/cloudy.svg');
  assert.equal(response.headers.get('cache-control'), 'no-store');
});
