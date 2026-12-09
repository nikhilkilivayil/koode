'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { claudeCost, claudeTokens, audioCost, priceFor, CLAUDE_PRICES, ELEVENLABS_PER_HOUR } = require('../src/main/prices');
const { MODELS } = require('../src/main/defaults');
const { REPAIR_MODEL } = require('../src/main/script');

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);

test('every model Koode can be set to, and the one that fixes scripts, has a price', () => {
  for (const { id } of MODELS) assert.ok(priceFor(id), id);
  assert.ok(priceFor(REPAIR_MODEL));
  assert.equal(ELEVENLABS_PER_HOUR, 0.22);
  // The list prices of 9 December 2026, per million tokens.
  assert.deepEqual(CLAUDE_PRICES['claude-sonnet-5-5'], { input: 2, output: 10, cacheWrite5m: 2.5, cacheWrite1h: 4, cacheRead: 0.1 });
  assert.deepEqual(CLAUDE_PRICES['claude-opus-5-5'], { input: 4, output: 20, cacheWrite5m: 5, cacheWrite1h: 8, cacheRead: 0.2 });
  assert.deepEqual(CLAUDE_PRICES['claude-fable-5-2'], { input: 8, output: 40, cacheWrite5m: 10, cacheWrite1h: 16, cacheRead: 0.2 });
});

test('a request is priced by what was sent, what was written to and read from the cache, and what came back', () => {
  // As the API reports an answer that also stored its prompt for five minutes.
  const written = {
    input_tokens: 2088, cache_creation_input_tokens: 6738, cache_read_input_tokens: 0,
    cache_creation: { ephemeral_5m_input_tokens: 6738, ephemeral_1h_input_tokens: 0 },
    output_tokens: 1200, output_tokens_details: { thinking_tokens: 409 }, inference_geo: 'global',
  };
  near(claudeCost('claude-sonnet-5-5', written).usd, (2088 * 2 + 6738 * 2.5 + 1200 * 10) / 1e6);
  // The next question reads that prompt back at a twentieth of the price.
  near(claudeCost('claude-sonnet-5-5', { input_tokens: 13, cache_read_input_tokens: 6803, output_tokens: 6870 }).usd, (13 * 2 + 6803 * 0.1 + 6870 * 10) / 1e6);
  // Thinking is part of what came back; it is not added a second time.
  assert.equal(claudeTokens(written).output, 1200);
  // Hour-long cache writes cost more than five-minute ones.
  const mixed = { input_tokens: 0, cache_creation_input_tokens: 1500, cache_creation: { ephemeral_5m_input_tokens: 500, ephemeral_1h_input_tokens: 1000 }, output_tokens: 0 };
  assert.deepEqual(claudeTokens(mixed), { input: 0, output: 0, cacheRead: 0, cacheWrite5m: 500, cacheWrite1h: 1000 });
  near(claudeCost('claude-sonnet-5-5', mixed).usd, (500 * 2.5 + 1000 * 4) / 1e6);
  near(claudeCost('claude-opus-5-5', { input_tokens: 1e6, output_tokens: 1e6 }).usd, 24);
  near(claudeCost('claude-fable-5-2', { input_tokens: 1e6, output_tokens: 1e6, cache_read_input_tokens: 1e6 }).usd, 48.2);
  near(claudeCost('claude-sonnet-5-5-20261014', { input_tokens: 1e6 }).usd, 2);
});

test('Haiku pays more for all of a request once its prompt is over 100,000 tokens', () => {
  near(claudeCost('claude-haiku-5-5', { input_tokens: 100000, output_tokens: 1000 }).usd, (100000 * 0.1 + 1000 * 0.5) / 1e6);
  // What is read from the cache counts towards the length of the prompt.
  near(claudeCost('claude-haiku-5-5', { input_tokens: 60000, cache_read_input_tokens: 40001, output_tokens: 1000 }).usd,
    (60000 * 0.5 + 40001 * 0.05 + 1000 * 2.5) / 1e6);
  near(claudeCost('claude-haiku-5-5', { input_tokens: 300, output_tokens: 120 }).usd, (300 * 0.1 + 120 * 0.5) / 1e6);
});

test('a model with no price is counted in tokens and left out of the money', () => {
  const cost = claudeCost('claude-next-9', { input_tokens: 500, output_tokens: 50 });
  assert.equal(cost.usd, null);
  assert.equal(cost.tokens.input, 500);
  assert.equal(claudeCost('claude-sonnet-5-5', null).usd, 0);
  assert.deepEqual(claudeTokens({ input_tokens: -5, output_tokens: 'x' }), { input: 0, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 });
});

test('requests kept inside the United States cost a tenth more', () => {
  near(claudeCost('claude-sonnet-5-5', { input_tokens: 1e6, inference_geo: 'us' }).usd, 2.2);
});

test('audio is priced by the hour', () => {
  near(audioCost(3600), 0.22);
  near(audioCost(90), 0.0055);
  assert.equal(audioCost(0), 0);
  assert.equal(audioCost(-10), 0);
  assert.equal(audioCost('x'), 0);
});
