'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { streamMessage, friendlyError, LlmError } = require('../src/main/llm');

function sseResponse(chunks, { status = 200 } = {}) {
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(body, { status, headers: { 'content-type': 'text/event-stream' } });
}

const ev = (event, data) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

test('streams text deltas, even when events are split across network chunks', async () => {
  const stream = ev('message_start', { message: { usage: { input_tokens: 12 } } })
    + ev('content_block_delta', { delta: { type: 'text_delta', text: 'Say: ' } })
    + ev('ping', {})
    + ev('content_block_delta', { delta: { type: 'text_delta', text: 'നമസ്കാരം' } })
    + ev('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } })
    + ev('message_stop', {});
  const pieces = [stream.slice(0, 37), stream.slice(37, 150), stream.slice(150)];
  let sent;
  const seen = [];
  const result = await streamMessage({
    apiKey: 'k',
    model: 'claude-sonnet-5-5',
    system: [{ type: 'text', text: 's' }],
    messages: [{ role: 'user', content: 'hi' }],
    onText: (delta) => seen.push(delta),
    fetchImpl: async (url, init) => {
      sent = { url, init };
      return sseResponse(pieces);
    },
  });
  assert.equal(result.text, 'Say: നമസ്കാരം');
  assert.deepEqual(seen, ['Say: ', 'നമസ്കാരം']);
  assert.equal(result.stopReason, 'end_turn');
  assert.equal(result.usage.output_tokens, 5);
  assert.equal(sent.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(sent.init.headers['x-api-key'], 'k');
  assert.equal(sent.init.headers['anthropic-version'], '2023-06-01');
  const body = JSON.parse(sent.init.body);
  assert.equal(body.stream, true);
  assert.equal(body.model, 'claude-sonnet-5-5');
});

test('API errors become messages a person can act on', async () => {
  const fail = (status, type, message) => streamMessage({
    apiKey: 'k', model: 'm', system: 's', messages: [],
    fetchImpl: async () => new Response(JSON.stringify({ type: 'error', error: { type, message } }), { status }),
  });
  await assert.rejects(fail(401, 'authentication_error', 'invalid x-api-key'), /key was rejected/);
  await assert.rejects(fail(429, 'rate_limit_error', 'slow down'), /rate limit/i);
  await assert.rejects(fail(400, 'invalid_request_error', 'Your credit balance is too low'), /credit balance is too low/);
  await assert.rejects(fail(529, 'overloaded_error', 'Overloaded'), /overloaded/i);
  assert.match(friendlyError(404, 'not_found_error', ''), /model is not available/);
});

test('missing key, network failure, mid-stream error and abort', async () => {
  await assert.rejects(streamMessage({ apiKey: '', model: 'm', messages: [] }), /Add your Anthropic API key/);
  await assert.rejects(
    streamMessage({ apiKey: 'k', model: 'm', messages: [], fetchImpl: async () => { throw new TypeError('fetch failed'); } }),
    (error) => error instanceof LlmError && /Could not reach/.test(error.message),
  );
  await assert.rejects(
    streamMessage({
      apiKey: 'k', model: 'm', messages: [],
      fetchImpl: async () => sseResponse([ev('error', { error: { type: 'overloaded_error', message: 'Overloaded' } })]),
    }),
    /overloaded/i,
  );
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(
    streamMessage({
      apiKey: 'k', model: 'm', messages: [], signal: abort.signal,
      fetchImpl: async (_url, init) => { init.signal.throwIfAborted(); },
    }),
    (error) => error.name === 'AbortError',
  );
});
