const SOLUTION_ID = 'gmp_mcp_codeassist_v1_aistudio';
const FETCH_TIMEOUT_MS = 8000;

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

function isQuotaError(status, payload) {
  return status === 429 || payload?.error?.status === 'RESOURCE_EXHAUSTED';
}

function extractCityName(result) {
  if (!result || typeof result !== 'object') return '';
  const comps = Array.isArray(result.addressComponents) ? result.addressComponents : [];
  const pick = (type) => {
    const found = comps.find((c) => Array.isArray(c.types) && c.types.includes(type));
    return found ? String(found.longText || found.shortText || '').trim() : '';
  };
  const locality =
    pick('locality') ||
    pick('postal_town') ||
    pick('administrative_area_level_2') ||
    pick('administrative_area_level_1');
  const country = pick('country');
  if (locality && country && locality !== country) return `${locality}, ${country}`;
  if (locality) return locality;
  if (country) return country;
  return String(result.formattedAddress || '').trim();
}

async function fetchJsonWithTimeout(url, headers) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { method: 'GET', headers, signal: controller.signal });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return { status: res.status, ok: res.ok, data };
  } finally {
    clearTimeout(timer);
  }
}

async function forwardGeocode(city, lang, apiKey) {
  const url = new URL(`https://geocode.googleapis.com/v4/geocode/address/${encodeURIComponent(city)}`);
  url.searchParams.set('languageCode', lang);
  return fetchJsonWithTimeout(url.toString(), {
    'X-Goog-Api-Key': apiKey,
    'X-Goog-FieldMask': 'results.location,results.formattedAddress,results.addressComponents',
    'X-Goog-Maps-Solution-ID': SOLUTION_ID
  });
}

async function reverseGeocode(lat, lng, lang, apiKey) {
  const url = new URL('https://geocode.googleapis.com/v4/geocode/location');
  url.searchParams.set('location.latitude', String(lat));
  url.searchParams.set('location.longitude', String(lng));
  url.searchParams.set('languageCode', lang);
  return fetchJsonWithTimeout(url.toString(), {
    'X-Goog-Api-Key': apiKey,
    'X-Goog-FieldMask': 'results.formattedAddress,results.addressComponents',
    'X-Goog-Maps-Solution-ID': SOLUTION_ID
  });
}

async function fetchCurrentWeather(lat, lng, lang, units, apiKey) {
  const url = new URL('https://weather.googleapis.com/v1/currentConditions:lookup');
  url.searchParams.set('key', apiKey);
  url.searchParams.set('location.latitude', String(lat));
  url.searchParams.set('location.longitude', String(lng));
  url.searchParams.set('unitsSystem', units);
  url.searchParams.set('languageCode', lang);
  return fetchJsonWithTimeout(url.toString(), {
    'X-Goog-Maps-Solution-ID': SOLUTION_ID
  });
}

export async function handleWeatherRequest(request, env = {}) {
  const apiKey = String(env.GOOGLE_MAPS_API_KEY || '').trim();
  if (!apiKey) return json({ error: 'weather_unconfigured' }, 503);

  const url = new URL(request.url);
  const params = url.searchParams;
  const lang = params.get('lang')?.trim().toLowerCase() === 'fr' ? 'fr' : 'en';
  const units = params.get('units')?.trim().toUpperCase() === 'IMPERIAL' ? 'IMPERIAL' : 'METRIC';
  const city = (params.get('city') || '').trim().slice(0, 120);
  const hasLat = params.has('lat');
  const hasLng = params.has('lng');

  if (hasLat !== hasLng) return json({ error: 'invalid_coordinates' }, 400);

  const hasCoords = hasLat && hasLng;
  let lat = hasCoords ? Number(params.get('lat')) : NaN;
  let lng = hasCoords ? Number(params.get('lng')) : NaN;

  if (hasCoords) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return json({ error: 'invalid_coordinates' }, 400);
    }
  } else if (!city) {
    return json({ error: 'missing_location' }, 400);
  }

  try {
    let locationName = '';

    if (!hasCoords) {
      const geo = await forwardGeocode(city, lang, apiKey);
      if (isQuotaError(geo.status, geo.data)) {
        return json({ error: 'quota_exceeded', quotaExceeded: true }, 429);
      }
      if (!geo.ok) return json({ error: 'geocode_failed' }, 502);

      const first = Array.isArray(geo.data?.results) ? geo.data.results[0] : null;
      const gLat = Number(first?.location?.latitude);
      const gLng = Number(first?.location?.longitude);
      if (!first || !Number.isFinite(gLat) || !Number.isFinite(gLng)) {
        return json({ error: 'location_not_found' }, 404);
      }
      lat = gLat;
      lng = gLng;
      locationName = extractCityName(first) || city;
    }

    const weatherPromise = fetchCurrentWeather(lat, lng, lang, units, apiKey);
    const reversePromise = hasCoords
      ? reverseGeocode(lat, lng, lang, apiKey).catch(() => null)
      : Promise.resolve(null);
    const [weatherRes, reverseRes] = await Promise.all([weatherPromise, reversePromise]);

    if (isQuotaError(weatherRes.status, weatherRes.data) ||
        (reverseRes && isQuotaError(reverseRes.status, reverseRes.data))) {
      return json({ error: 'quota_exceeded', quotaExceeded: true }, 429);
    }
    if (!weatherRes.ok || !weatherRes.data || typeof weatherRes.data !== 'object') {
      return json({ error: 'weather_unavailable' }, 502);
    }

    if (hasCoords && reverseRes?.ok) {
      const firstRev = Array.isArray(reverseRes.data?.results) ? reverseRes.data.results[0] : null;
      locationName = extractCityName(firstRev);
    }

    const w = weatherRes.data;
    const rawIconBase = typeof w.weatherCondition?.iconBaseUri === 'string'
      ? w.weatherCondition.iconBaseUri
      : '';
    const safeIconUrl = rawIconBase.startsWith('https://maps.gstatic.com/')
      ? `${rawIconBase}.svg`
      : '';

    return json({
      locationName: locationName || `${lat.toFixed(2)}, ${lng.toFixed(2)}`,
      latitude: lat,
      longitude: lng,
      isDaytime: w.isDaytime !== false,
      currentTime: typeof w.currentTime === 'string' ? w.currentTime : '',
      timeZone: typeof w.timeZone?.id === 'string' ? w.timeZone.id : '',
      temperature: {
        degrees: Number.isFinite(w.temperature?.degrees) ? w.temperature.degrees : null,
        unit: w.temperature?.unit || 'CELSIUS'
      },
      feelsLike: {
        degrees: Number.isFinite(w.feelsLikeTemperature?.degrees) ? w.feelsLikeTemperature.degrees : null,
        unit: w.feelsLikeTemperature?.unit || 'CELSIUS'
      },
      minTemperature: {
        degrees: Number.isFinite(w.currentConditionsHistory?.minTemperature?.degrees)
          ? w.currentConditionsHistory.minTemperature.degrees
          : null,
        unit: w.currentConditionsHistory?.minTemperature?.unit || 'CELSIUS'
      },
      maxTemperature: {
        degrees: Number.isFinite(w.currentConditionsHistory?.maxTemperature?.degrees)
          ? w.currentConditionsHistory.maxTemperature.degrees
          : null,
        unit: w.currentConditionsHistory?.maxTemperature?.unit || 'CELSIUS'
      },
      humidity: Number.isFinite(w.relativeHumidity) ? w.relativeHumidity : null,
      wind: {
        speed: Number.isFinite(w.wind?.speed?.value) ? w.wind.speed.value : null,
        unit: w.wind?.speed?.unit || 'KILOMETERS_PER_HOUR',
        cardinal: typeof w.wind?.direction?.cardinal === 'string' ? w.wind.direction.cardinal : ''
      },
      precipitationProbability: Number.isFinite(w.precipitation?.probability?.percent)
        ? w.precipitation.probability.percent
        : null,
      uvIndex: Number.isFinite(w.uvIndex) ? w.uvIndex : null,
      condition: {
        type: typeof w.weatherCondition?.type === 'string' ? w.weatherCondition.type : '',
        text: typeof w.weatherCondition?.description?.text === 'string'
          ? w.weatherCondition.description.text
          : '',
        iconUrl: safeIconUrl
      }
    });
  } catch (error) {
    console.error('Weather API proxy error:', error?.message || error);
    return json({ error: 'weather_unavailable' }, 502);
  }
}
