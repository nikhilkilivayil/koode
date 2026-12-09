'use strict';

// What the two services charge, in US dollars, as their own price pages listed
// it on 9 December 2026:
//   Claude      https://platform.claude.com/docs/en/about-claude/pricing
//   ElevenLabs  https://elevenlabs.io/pricing/api
// Koode works out what it has cost from these. They are list prices before
// tax. When a price changes, this is the file to change; what was counted
// before keeps the price it was counted at.
//
// No Electron here, so that it can be tested with plain Node.

const PRICES_AS_OF = '2026-12-09';

// US dollars per million tokens.
const CLAUDE_PRICES = {
  'claude-sonnet-5-5': { input: 2, output: 10, cacheWrite5m: 2.5, cacheWrite1h: 4, cacheRead: 0.1 },
  'claude-opus-5-5': { input: 4, output: 20, cacheWrite5m: 5, cacheWrite1h: 8, cacheRead: 0.2 },
  'claude-fable-5-2': { input: 8, output: 40, cacheWrite5m: 10, cacheWrite1h: 16, cacheRead: 0.2 },
  // Haiku 5.5 is priced by the length of the prompt. A request whose prompt is
  // over 100,000 tokens (everything sent, cached or not) pays the higher prices
  // for all of its tokens.
  'claude-haiku-5-5': {
    input: 0.1, output: 0.5, cacheWrite5m: 0.125, cacheWrite1h: 0.2, cacheRead: 0.01,
    longPrompt: { over: 100000, input: 0.5, output: 2.5, cacheWrite5m: 0.625, cacheWrite1h: 1, cacheRead: 0.05 },
  },
};

// Live transcription (Scribe v3 Live, Scribe v2 Realtime): US dollars per hour of audio.
const ELEVENLABS_PER_HOUR = 0.22;

// Requests kept inside the United States cost a tenth more. Koode does not ask
// for that, but the answer says where a request ran, so it is honoured.
const US_ONLY_FACTOR = 1.1;

// A dated name ("claude-sonnet-5-5-20261014") is priced as the model it names.
function priceFor(model) {
  const id = String(model || '');
  if (CLAUDE_PRICES[id]) return CLAUDE_PRICES[id];
  const known = Object.keys(CLAUDE_PRICES).find((name) => id.startsWith(`${name}-`));
  return known ? CLAUDE_PRICES[known] : null;
}

const count = (value) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Math.round(Number(value)) : 0);

// The `usage` object of a Messages API answer, as plain counts.
function claudeTokens(usage) {
  const u = usage || {};
  const written = count(u.cache_creation_input_tokens);
  const split = u.cache_creation || {};
  const hour = Math.min(written, count(split.ephemeral_1h_input_tokens));
  return {
    input: count(u.input_tokens), // sent and not read from the cache
    output: count(u.output_tokens), // includes what the model thought before answering
    cacheRead: count(u.cache_read_input_tokens),
    cacheWrite5m: written - hour, // written with no word on how long counts as five minutes
    cacheWrite1h: hour,
  };
}

// What one request cost. `usd` is null for a model that has no price here.
function claudeCost(model, usage) {
  const tokens = claudeTokens(usage);
  let price = priceFor(model);
  if (!price) return { usd: null, tokens };
  const prompt = tokens.input + tokens.cacheRead + tokens.cacheWrite5m + tokens.cacheWrite1h;
  if (price.longPrompt && prompt > price.longPrompt.over) price = price.longPrompt;
  let usd = (tokens.input * price.input + tokens.output * price.output + tokens.cacheRead * price.cacheRead
    + tokens.cacheWrite5m * price.cacheWrite5m + tokens.cacheWrite1h * price.cacheWrite1h) / 1e6;
  if (usage && usage.inference_geo === 'us') usd *= US_ONLY_FACTOR;
  return { usd, tokens };
}

function audioCost(seconds) {
  return (Math.max(0, Number(seconds) || 0) / 3600) * ELEVENLABS_PER_HOUR;
}

module.exports = { PRICES_AS_OF, CLAUDE_PRICES, ELEVENLABS_PER_HOUR, priceFor, claudeTokens, claudeCost, audioCost };
