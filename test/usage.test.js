'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { UsageLedger, dayKey } = require('../src/main/usage');

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'koode-usage-')), 'data', 'usage.json');
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);
// Moments by this computer's own clock, as the ledger files them.
const at = (month, day, hour = 12) => new Date(2026, month - 1, day, hour).getTime();
const ledger = (file = tmpFile(), options = {}) => new UsageLedger(file, { saveDelay: -1, ...options });

test('what is used is added up by day: today, this month, and everything', () => {
  const book = ledger();
  book.addClaude({ kind: 'ask', model: 'claude-sonnet-5-5', usage: { input_tokens: 1000, output_tokens: 200 }, at: at(11, 28) });
  book.addClaude({ kind: 'summary', model: 'claude-sonnet-5-5', usage: { input_tokens: 50000, output_tokens: 2000 }, at: at(12, 8) });
  book.addClaude({ kind: 'ask', model: 'claude-sonnet-5-5', usage: { input_tokens: 13, cache_read_input_tokens: 6803, output_tokens: 6870 }, at: at(12, 9, 9) });
  book.addClaude({ kind: 'repair', model: 'claude-haiku-5-5', usage: { input_tokens: 300, output_tokens: 120 }, at: at(12, 9, 10) });
  book.addClaude({ kind: 'repair', model: 'claude-haiku-5-5', usage: { input_tokens: 280, output_tokens: 100 }, at: at(12, 9, 10) });
  book.addAudio({ source: 'me', seconds: 1800, at: at(12, 8) });
  book.addAudio({ source: 'them', seconds: 900, at: at(12, 9, 10) });
  book.addAudio({ source: 'me', seconds: 2700, at: at(12, 9, 11) });

  const { since, periods } = book.summary(at(12, 9, 20));
  assert.equal(since, new Date(at(11, 28)).toISOString());

  const today = periods.today;
  const askToday = (13 * 2 + 6803 * 0.1 + 6870 * 10) / 1e6;
  const repairToday = (580 * 0.1 + 220 * 0.5) / 1e6;
  near(today.claude.usd, askToday + repairToday);
  assert.equal(today.claude.calls, 3);
  assert.deepEqual(today.claude.kinds.ask, { usd: today.claude.kinds.ask.usd, calls: 1, input: 13, output: 6870, cacheRead: 6803, cacheWrite: 0 });
  assert.equal(today.claude.kinds.repair.calls, 2);
  assert.equal(today.claude.kinds.summary, undefined);
  near(today.claude.models['claude-haiku-5-5'].usd, repairToday);
  assert.deepEqual([today.audio.me, today.audio.them, today.audio.seconds], [2700, 900, 3600]);
  near(today.audio.usd, 0.22);
  near(today.usd, askToday + repairToday + 0.22);

  const month = periods.month;
  assert.equal(month.claude.calls, 4, 'November is not this month');
  assert.equal(month.audio.seconds, 5400);
  near(month.audio.usd, 0.33);
  assert.equal(month.claude.kinds.summary.input, 50000);

  const all = periods.all;
  assert.equal(all.claude.calls, 5);
  assert.equal(all.claude.input, 1000 + 50000 + 13 + 580);
  near(all.usd, all.claude.usd + all.audio.usd);
  // On another day nothing is "today", and the rest stands.
  assert.equal(book.summary(at(12, 10)).periods.today.usd, 0);
  assert.equal(book.summary(at(12, 10)).periods.month.claude.calls, 4);
  assert.equal(book.summary(at(1, 1) + 365 * 86400000).periods.month.usd, 0);
});

test('a day is the day on this computer\'s clock', () => {
  assert.equal(dayKey(new Date(2026, 11, 9, 0, 0, 1).getTime()), '2026-12-09');
  assert.equal(dayKey(new Date(2026, 11, 9, 23, 59, 59).getTime()), '2026-12-09');
  assert.equal(dayKey(new Date(2026, 0, 1, 0, 0, 0).getTime()), '2026-01-01');
});

test('the count is kept in a file and read again', () => {
  const file = tmpFile();
  const first = ledger(file);
  assert.equal(first.isNew, true);
  first.flush();
  assert.equal(fs.existsSync(file), false, 'nothing to keep yet');
  first.addClaude({ model: 'claude-sonnet-5-5', usage: { input_tokens: 1e6 }, at: at(12, 9) });
  first.addAudio({ seconds: 3600, at: at(12, 9) });
  first.flush();
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['usage.json'], 'no half-written file is left behind');

  const again = ledger(file);
  assert.equal(again.isNew, false);
  near(again.summary(at(12, 9)).periods.all.usd, 2.22);
  again.addAudio({ source: 'them', seconds: 3600, at: at(12, 10) });
  again.flush();
  near(ledger(file).summary(at(12, 10)).periods.all.usd, 2.44);

  // A file that cannot be read does not stop Koode; counting starts afresh.
  fs.writeFileSync(file, '{ not json');
  const fresh = ledger(file);
  assert.equal(fresh.isNew, true);
  assert.equal(fresh.summary().since, null);
});

test('saving waits a moment, then tells whoever is watching, once', async () => {
  const file = tmpFile();
  let told = 0;
  const book = new UsageLedger(file, { saveDelay: 20, onChange: () => { told += 1; } });
  book.addAudio({ seconds: 5 });
  book.addAudio({ seconds: 5 });
  book.addClaude({ model: 'claude-haiku-5-5', usage: { input_tokens: 10 } });
  assert.equal(fs.existsSync(file), false);
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(told, 1);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).v, 1);
  book.addAudio({ seconds: 5 });
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(told, 2);
});

test('what cannot be counted is left out, and what has no price is counted without one', () => {
  const book = ledger();
  book.addAudio({ seconds: 0 });
  book.addAudio({ seconds: -3 });
  book.addAudio({ seconds: 'x' });
  book.addClaude({ model: 'claude-sonnet-5-5', usage: null });
  assert.equal(book.summary().since, null);

  book.addAudio({ source: 'call', seconds: 60, at: at(12, 9) }); // one stream for both sides
  book.addClaude({ kind: 'something-new', model: 'claude-next-9', usage: { input_tokens: 400, output_tokens: 40 }, at: at(12, 9) });
  book.addClaude({ kind: 'test', usage: { input_tokens: 9, output_tokens: 4 }, at: at(12, 9) });
  const all = book.summary(at(12, 9)).periods.all;
  assert.equal(all.audio.me, 60);
  assert.equal(all.claude.unpriced, 2);
  assert.equal(all.claude.usd, 0);
  assert.equal(all.claude.kinds.ask.input, 400);
  assert.equal(all.claude.kinds.test.calls, 1);
  assert.deepEqual(Object.keys(all.claude.models).sort(), ['claude-next-9', 'unknown']);
});

test('a new ledger takes in what the diagnostics log still holds', () => {
  const usage = (input, output, extra = {}) => ({ input_tokens: input, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: output, ...extra });
  const t = (hour, minute = 0) => new Date(2026, 11, 8, hour, minute).toISOString();
  const lines = [
    { t: t(9), event: 'app:start', version: '0.1.0' },
    { t: t(9, 1), event: 'session:start', language: 'ml-en' },
    { t: t(9, 5), event: 'repair', ok: true, changed: true, ms: 900, chars: 120 },
    { t: t(9, 6), event: 'summary:done', stopReason: 'end_turn', cut: false, usage: usage(10000, 500) },
    { t: t(9, 10), event: 'ask', kind: 'ask', model: 'claude-opus-5-5' },
    { t: t(9, 11), event: 'ask:done', stopReason: 'end_turn', usage: usage(2000, 300) },
    { t: t(9, 30), event: 'stt:stop', source: 'me', chunks: 10, bytes: 32000 * 600 },
    { t: t(9, 30), event: 'stt:stop', source: 'them', chunks: 0, bytes: 0 },
    { t: t(9, 31), event: 'summary:done', stopReason: 'end_turn', cut: false, usage: usage(50000, 2000) },
    { t: t(9, 40), event: 'ask:error', message: 'no usage here' },
    { t: 'not a time', event: 'ask:done', usage: usage(1, 1) },
  ].map((entry) => JSON.stringify(entry));
  const book = ledger();
  const taken = book.importLog(['', 'half a line {', ...lines, ''].join('\n'), { model: 'claude-sonnet-5-5' });
  assert.deepEqual(taken, { claude: 3, audio: 1, from: t(9, 6), to: t(9, 31) });

  const { since, imported, periods } = book.summary(new Date(2026, 11, 9, 8).getTime());
  assert.equal(since, t(9, 6));
  assert.deepEqual(imported, { from: t(9, 6), to: t(9, 31), claude: 3, audio: 1 });
  const all = periods.all;
  // An answer is priced on the model it was asked of, and so are the notes that
  // follow it. Until the log names a model, the one in use stands in.
  near(all.claude.models['claude-sonnet-5-5'].usd, (10000 * 2 + 500 * 10) / 1e6);
  near(all.claude.models['claude-opus-5-5'].usd, (2000 * 4 + 300 * 20 + 50000 * 4 + 2000 * 20) / 1e6);
  assert.equal(all.claude.kinds.summary.calls, 2);
  assert.equal(all.claude.kinds.repair, undefined, 'the log has no counts for rewritten lines');
  assert.deepEqual([all.audio.me, all.audio.them], [600, 0]);
  near(all.audio.usd, (600 / 3600) * 0.22);
  assert.equal(periods.today.usd, 0, 'it was yesterday');

  // The same lines a second time (a log that was copied) add nothing.
  const twice = ledger();
  assert.deepEqual(twice.importLog([...lines, ...lines].join('\n'), { model: 'claude-sonnet-5-5' }), taken);
  near(twice.summary().periods.all.usd, all.usd);

  // A log with nothing to count leaves the ledger as it was.
  const empty = ledger();
  assert.deepEqual(empty.importLog('{"t":"2026-12-08T10:00:00.000Z","event":"app:start"}\n'), { claude: 0, audio: 0, from: null, to: null });
  assert.equal(empty.summary().imported, null);
});
