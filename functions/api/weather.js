import { handleWeatherRequest } from '../_shared/weather.js';

export async function onRequest({ request, env }) {
  if (request.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'method_not_allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Allow': 'GET', 'Cache-Control': 'no-store' }
    });
  }

  return handleWeatherRequest(request, { apiKey: env?.OPEN_METEO_API_KEY });
}
