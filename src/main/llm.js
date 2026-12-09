'use strict';

// Minimal streaming client for the Anthropic Messages API.

const API_URL = 'https://api.anthropic.com/v1/messages';
const API_VERSION = '2023-06-01';

class LlmError extends Error {
  constructor(message, { status = 0, type = '' } = {}) {
    super(message);
    this.name = 'LlmError';
    this.status = status;
    this.type = type;
  }
}

function friendlyError(status, type, apiMessage) {
  if (status === 401 || type === 'authentication_error') {
    return 'The Anthropic API key was rejected. Check it in Settings › AI & keys.';
  }
  if (status === 403 || type === 'permission_error') {
    return 'This Anthropic key is not allowed to use that model. Pick another model in Settings › AI & keys.';
  }
  if (status === 404 || type === 'not_found_error') {
    return 'That model is not available for this key. Pick another model in Settings › AI & keys.';
  }
  if (status === 429 || type === 'rate_limit_error') {
    return 'Anthropic rate limit reached. Wait a few seconds and ask again.';
  }
  if (status === 529 || type === 'overloaded_error') {
    return 'Claude is overloaded right now. Ask again in a moment.';
  }
  if (status === 413 || type === 'request_too_large') {
    return 'The request was too large. Pick a single script for this call, or remove some reference files.';
  }
  if (apiMessage) return `Anthropic API: ${apiMessage}`;
  return `Anthropic API returned an error (${status || 'no status'}).`;
}

// Parses a server-sent-events byte stream into { event, data } objects.
async function* readSse(body) {
  const decoder = new TextDecoder();
  let buffer = '';
  const reader = body.getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let split;
      while ((split = buffer.search(/\r?\n\r?\n/)) >= 0) {
        const raw = buffer.slice(0, split);
        buffer = buffer.slice(split).replace(/^\r?\n\r?\n/, '');
        let event = 'message';
        const dataLines = [];
        for (const line of raw.split(/\r?\n/)) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).replace(/^ /, ''));
        }
        if (dataLines.length) yield { event, data: dataLines.join('\n') };
      }
    }
  } finally {
    reader.releaseLock();
  }
}

async function streamMessage({
  apiKey,
  model,
  system,
  messages,
  maxTokens = 1024,
  signal,
  onText = () => {},
  onUsage = null,
  fetchImpl = globalThis.fetch,
}) {
  if (!apiKey) {
    throw new LlmError('Add your Anthropic API key in Settings › AI & keys to get answers.', { type: 'no_key' });
  }
  let response;
  try {
    response = await fetchImpl(API_URL, {
      method: 'POST',
      signal,
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': API_VERSION,
      },
      body: JSON.stringify({ model, max_tokens: maxTokens, system, messages, stream: true }),
    });
  } catch (error) {
    if (error && error.name === 'AbortError') throw error;
    throw new LlmError('Could not reach the Anthropic API. Check the internet connection.', { type: 'network' });
  }

  if (!response.ok) {
    let type = '';
    let message = '';
    try {
      const parsed = JSON.parse(await response.text());
      type = (parsed.error && parsed.error.type) || '';
      message = (parsed.error && parsed.error.message) || '';
    } catch { /* body was not JSON */ }
    throw new LlmError(friendlyError(response.status, type, message), { status: response.status, type });
  }

  let text = '';
  let stopReason = null;
  const usage = {};
  try {
    for await (const { event, data } of readSse(response.body)) {
      let payload;
      try {
        payload = JSON.parse(data);
      } catch {
        continue;
      }
      if (event === 'content_block_delta' && payload.delta && payload.delta.type === 'text_delta') {
        text += payload.delta.text;
        onText(payload.delta.text, text);
      } else if (event === 'message_start' && payload.message && payload.message.usage) {
        Object.assign(usage, payload.message.usage);
      } else if (event === 'message_delta') {
        if (payload.delta && payload.delta.stop_reason) stopReason = payload.delta.stop_reason;
        if (payload.usage) Object.assign(usage, payload.usage);
      } else if (event === 'error') {
        const err = payload.error || {};
        throw new LlmError(friendlyError(0, err.type, err.message), { type: err.type });
      }
    }
  } finally {
    // What the request used is reported once, also when the answer was stopped
    // or broke off midway: it is billed all the same. (Then the count of what
    // was written is the last one Claude sent, which can be short of the end.)
    if (typeof onUsage === 'function' && Object.keys(usage).length) {
      try {
        onUsage({ ...usage });
      } catch { /* counting never gets in the way of an answer */ }
    }
  }
  return { text, stopReason, usage };
}

async function testAnthropicKey({ apiKey, model, fetchImpl, onUsage }) {
  const result = await streamMessage({
    apiKey,
    model,
    maxTokens: 8,
    system: 'Reply with the single word OK.',
    messages: [{ role: 'user', content: 'ping' }],
    fetchImpl,
    onUsage,
  });
  return Boolean(result.text.trim());
}

module.exports = { streamMessage, testAnthropicKey, readSse, friendlyError, LlmError };
