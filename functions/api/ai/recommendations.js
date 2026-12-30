import { handleAiRecommendationsRequest } from '../../_shared/ai-recommendations.js';

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'method_not_allowed' }), {
      status: 405,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        Allow: 'POST',
        'Cache-Control': 'no-store'
      }
    });
  }
  return handleAiRecommendationsRequest(request, env);
}
