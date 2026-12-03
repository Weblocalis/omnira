const FETCH_TIMEOUT_MS = 8000;
const GEOCODING_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

async function fetchJsonWithTimeout(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal
    });
    const data = await response.json().catch(() => null);
    return { ok: response.ok, status: response.status, data };
  } finally {
    clearTimeout(timer);
  }
}

const WEATHER_TEXT = {
  fr: {
    0: 'Ciel dégagé', 1: 'Principalement dégagé', 2: 'Partiellement nuageux', 3: 'Couvert',
    45: 'Brouillard', 48: 'Brouillard givrant', 51: 'Bruine légère', 53: 'Bruine modérée',
    55: 'Bruine dense', 56: 'Bruine verglaçante légère', 57: 'Bruine verglaçante dense',
    61: 'Pluie faible', 63: 'Pluie modérée', 65: 'Forte pluie', 66: 'Pluie verglaçante faible',
    67: 'Forte pluie verglaçante', 71: 'Faibles chutes de neige', 73: 'Chutes de neige modérées',
    75: 'Fortes chutes de neige', 77: 'Grains de neige', 80: 'Averses faibles',
    81: 'Averses modérées', 82: 'Fortes averses', 85: 'Faibles averses de neige',
    86: 'Fortes averses de neige', 95: 'Orage', 96: 'Orage et grêle faible',
    99: 'Orage et forte grêle'
  },
  en: {
    0: 'Clear sky', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast',
    45: 'Fog', 48: 'Depositing rime fog', 51: 'Light drizzle', 53: 'Moderate drizzle',
    55: 'Dense drizzle', 56: 'Light freezing drizzle', 57: 'Dense freezing drizzle',
    61: 'Slight rain', 63: 'Moderate rain', 65: 'Heavy rain', 66: 'Light freezing rain',
    67: 'Heavy freezing rain', 71: 'Slight snow fall', 73: 'Moderate snow fall',
    75: 'Heavy snow fall', 77: 'Snow grains', 80: 'Slight rain showers',
    81: 'Moderate rain showers', 82: 'Violent rain showers', 85: 'Slight snow showers',
    86: 'Heavy snow showers', 95: 'Thunderstorm', 96: 'Thunderstorm with slight hail',
    99: 'Thunderstorm with heavy hail'
  }
};

function weatherType(code) {
  if (code >= 95) return 'THUNDERSTORM';
  if (code >= 80 && code <= 82) return 'RAIN_SHOWERS';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'SNOW';
  if (code >= 51 && code <= 67) return 'RAIN';
  if (code === 45 || code === 48) return 'FOG';
  if (code >= 1 && code <= 3) return 'CLOUDY';
  return 'CLEAR';
}

function validCoordinates(lat, lng) {
  return Number.isFinite(lat) && Number.isFinite(lng) &&
    lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

function openMeteoBaseUrls(apiKey) {
  if (apiKey) {
    return {
      geocoding: 'https://customer-geocoding-api.open-meteo.com/v1/search',
      forecast: 'https://customer-api.open-meteo.com/v1/forecast',
      apiKey
    };
  }
  return {
    geocoding: GEOCODING_URL,
    forecast: FORECAST_URL,
    apiKey: ''
  };
}

async function geocodeCity(city, lang, endpoints) {
  const url = new URL(endpoints.geocoding);
  url.searchParams.set('name', city);
  url.searchParams.set('count', '1');
  url.searchParams.set('language', lang);
  url.searchParams.set('format', 'json');
  if (endpoints.apiKey) url.searchParams.set('apikey', endpoints.apiKey);
  const result = await fetchJsonWithTimeout(url);
  if (!result.ok) return { error: result.status === 429 ? 'rate_limited' : 'geocode_failed', status: result.status };
  const place = result.data?.results?.[0];
  if (!place || !validCoordinates(Number(place.latitude), Number(place.longitude))) {
    return { error: 'location_not_found', status: 404 };
  }
  const parts = [place.name, place.admin1, place.country].filter(Boolean);
  return {
    latitude: Number(place.latitude),
    longitude: Number(place.longitude),
    locationName: [...new Set(parts)].join(', ')
  };
}

export async function handleWeatherRequest(request, options = {}) {
  const apiKey = String(options.apiKey || globalThis.process?.env?.OPEN_METEO_API_KEY || '').trim();
  const endpoints = openMeteoBaseUrls(apiKey);
  const url = new URL(request.url);
  const params = url.searchParams;
  const lang = params.get('lang')?.trim().toLowerCase() === 'fr' ? 'fr' : 'en';
  const city = (params.get('city') || '').trim().slice(0, 120);
  const hasLat = params.has('lat');
  const hasLng = params.has('lng');
  if (hasLat !== hasLng) return json({ error: 'invalid_coordinates' }, 400);

  let latitude;
  let longitude;
  let locationName;
  if (hasLat && hasLng) {
    latitude = Number(params.get('lat'));
    longitude = Number(params.get('lng'));
    if (!validCoordinates(latitude, longitude)) return json({ error: 'invalid_coordinates' }, 400);
    locationName = lang === 'fr' ? 'Position actuelle' : 'Current location';
  } else {
    if (!city) return json({ error: 'missing_location' }, 400);
    try {
      const place = await geocodeCity(city, lang, endpoints);
      if (place.error) return json({ error: place.error }, place.status === 404 ? 404 : place.status === 429 ? 429 : 502);
      ({ latitude, longitude, locationName } = place);
    } catch (error) {
      console.error('Weather geocoding error:', error?.message || error);
      return json({ error: 'weather_unavailable' }, 502);
    }
  }

  try {
    const forecastUrl = new URL(endpoints.forecast);
    if (endpoints.apiKey) forecastUrl.searchParams.set('apikey', endpoints.apiKey);
    forecastUrl.searchParams.set('latitude', String(latitude));
    forecastUrl.searchParams.set('longitude', String(longitude));
    forecastUrl.searchParams.set('current', 'temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,wind_speed_10m,wind_direction_10m');
    forecastUrl.searchParams.set('daily', 'temperature_2m_min,temperature_2m_max');
    forecastUrl.searchParams.set('forecast_days', '1');
    forecastUrl.searchParams.set('timezone', 'auto');
    forecastUrl.searchParams.set('temperature_unit', 'celsius');
    forecastUrl.searchParams.set('wind_speed_unit', 'kmh');

    const result = await fetchJsonWithTimeout(forecastUrl);
    if (!result.ok || !result.data?.current) {
      return json({ error: result.status === 429 ? 'rate_limited' : 'weather_unavailable' }, result.status === 429 ? 429 : 502);
    }

    const current = result.data.current;
    const daily = result.data.daily || {};
    const code = Number(current.weather_code);
    const safeCode = Number.isFinite(code) ? code : 0;
    const cardinal = (degrees) => {
      if (!Number.isFinite(degrees)) return '';
      return ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(degrees / 45) % 8];
    };

    return json({
      locationName,
      latitude,
      longitude,
      isDaytime: current.is_day !== 0,
      currentTime: typeof current.time === 'string' ? current.time : '',
      timeZone: typeof result.data.timezone === 'string' ? result.data.timezone : '',
      temperature: { degrees: Number.isFinite(current.temperature_2m) ? current.temperature_2m : null, unit: 'CELSIUS' },
      feelsLike: { degrees: Number.isFinite(current.apparent_temperature) ? current.apparent_temperature : null, unit: 'CELSIUS' },
      minTemperature: { degrees: Number.isFinite(daily.temperature_2m_min?.[0]) ? daily.temperature_2m_min[0] : null, unit: 'CELSIUS' },
      maxTemperature: { degrees: Number.isFinite(daily.temperature_2m_max?.[0]) ? daily.temperature_2m_max[0] : null, unit: 'CELSIUS' },
      humidity: Number.isFinite(current.relative_humidity_2m) ? current.relative_humidity_2m : null,
      wind: {
        speed: Number.isFinite(current.wind_speed_10m) ? current.wind_speed_10m : null,
        unit: 'KILOMETERS_PER_HOUR',
        cardinal: cardinal(current.wind_direction_10m)
      },
      precipitationProbability: null,
      uvIndex: null,
      condition: {
        type: weatherType(safeCode),
        text: WEATHER_TEXT[lang][safeCode] || (lang === 'fr' ? 'Conditions variables' : 'Variable conditions'),
        iconUrl: ''
      },
      attribution: 'Open-Meteo'
    });
  } catch (error) {
    console.error('Weather API error:', error?.message || error);
    return json({ error: 'weather_unavailable' }, 502);
  }
}
