import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchJsonWithTimeout } from '../functions/_shared/http.js';

test('parses valid JSON within the configured response-size limit', async () => {
  const result = await fetchJsonWithTimeout('https://upstream.example/data', {
    maxBytes: 64,
    fetch: async () => new Response(JSON.stringify({ stations: [1, 2, 3] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    })
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.data, { stations: [1, 2, 3] });
});

test('rejects a response whose declared content length exceeds the limit', async () => {
  const result = await fetchJsonWithTimeout('https://upstream.example/data', {
    maxBytes: 8,
    fetch: async () => new Response('{"stations":[]}', {
      status: 200,
      headers: { 'Content-Length': '15' }
    })
  });

  assert.equal(result.ok, true);
  assert.equal(result.data, null);
});

test('stops reading a streamed response when it exceeds the size limit', async () => {
  let cancelled = false;
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"data":'));
      controller.enqueue(new TextEncoder().encode('"too-large"}'));
    },
    cancel() {
      cancelled = true;
    }
  });

  const result = await fetchJsonWithTimeout('https://upstream.example/data', {
    maxBytes: 10,
    fetch: async () => new Response(body, { status: 200 })
  });

  assert.equal(result.ok, true);
  assert.equal(result.data, null);
  assert.equal(cancelled, true);
});

test('cancels bodies from non-successful upstream responses without parsing them', async () => {
  let cancelled = false;
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('failure'));
    },
    cancel() {
      cancelled = true;
    }
  });

  const result = await fetchJsonWithTimeout('https://upstream.example/data', {
    fetch: async () => new Response(body, { status: 503 })
  });

  assert.equal(result.ok, false);
  assert.equal(result.status, 503);
  assert.equal(result.data, null);
  assert.equal(cancelled, true);
});


test('aborts while reading a response body that stalls after headers', async () => {
  await assert.rejects(
    fetchJsonWithTimeout('https://upstream.example/slow-body', {
      timeoutMs: 15,
      fetch: async (_url, options) => {
        const signal = options.signal;
        const pendingBody = new ReadableStream({
          start(controller) {
            signal.addEventListener('abort', () => {
              controller.error(signal.reason);
            }, { once: true });
          }
        });
        return new Response(pendingBody, {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
    }),
    (error) => error?.name === 'AbortError'
  );
});
