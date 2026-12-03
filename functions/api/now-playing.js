import { handleNowPlayingRequest } from '../_shared/now-playing.js';

export async function onRequest({ request }) {
  if (request.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'method_not_allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json; charset=utf-8', Allow: 'GET', 'Cache-Control': 'no-store' }
    });
  }

  return handleNowPlayingRequest(request);
}
