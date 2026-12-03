import { handleStationsRequest } from '../_shared/radio-directory.js';

export async function onRequest({ request }) {
  if (request.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'method_not_allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json; charset=utf-8', Allow: 'GET', 'Cache-Control': 'no-store' }
    });
  }

  return handleStationsRequest(request, { countryCode: request.cf?.country || '' });
}
