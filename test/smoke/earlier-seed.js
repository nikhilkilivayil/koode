'use strict';

// Leaves, in the folder given, the diagnostics log of a Mac where an earlier
// version of Koode has been in use: a part that was put aside some time ago,
// and a current part that has grown long enough for the next start to put it
// aside in turn. Run by test/smoke/earlier.sh before the app is started.

const fs = require('node:fs');
const path = require('node:path');

const dir = process.argv[2];
if (!dir) {
  console.error('usage: node test/smoke/earlier-seed.js <log folder>');
  process.exit(1);
}
const DAY = 24 * 3600 * 1000;
const now = Date.now();
const line = (at, event, data = {}) => JSON.stringify({ t: new Date(at).toISOString(), event, ...data });
const usage = (input, output) => ({ input_tokens: input, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: output });

// Forty days ago: a question to Opus and half an hour of the user's own side.
const first = now - 40 * DAY;
const older = [
  line(first, 'app:start', { version: '0.1.0' }),
  line(first + 60000, 'ask', { kind: 'ask', model: 'claude-opus-5-5' }),
  line(first + 65000, 'ask:done', { stopReason: 'end_turn', cut: false, usage: usage(1000, 200) }),
  line(first + 1800000, 'stt:stop', { source: 'me', chunks: 7200, bytes: 32000 * 1800 }),
];

// Three days ago: ten minutes of the other side and the notes of that call,
// among enough other lines to take the log past the size a start allows.
const second = now - 3 * DAY;
const newer = [line(second, 'app:start', { version: '0.1.0' })];
for (let i = 0; newer.join('\n').length < 560 * 1024; i += 1) {
  newer.push(line(second + i * 50, 'ui:audio:levels', { mic: { rms: 0.0123, peak: 0.0456 }, system: { rms: 0.0234, peak: 0.0567 }, filler: 'x'.repeat(400) }));
}
newer.push(line(second + 600000, 'stt:stop', { source: 'them', chunks: 2400, bytes: 32000 * 600 }));
newer.push(line(second + 605000, 'summary:done', { stopReason: 'end_turn', cut: false, usage: usage(20000, 1000) }));

fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'koode.log.1'), `${older.join('\n')}\n`);
fs.writeFileSync(path.join(dir, 'koode.log'), `${newer.join('\n')}\n`);
fs.writeFileSync(path.join(dir, 'expect.json'), JSON.stringify({
  since: new Date(first + 65000).toISOString(),
  until: new Date(second + 605000).toISOString(),
  claudeUsd: (1000 * 4 + 200 * 20 + 20000 * 4 + 1000 * 20) / 1e6,
  audioUsd: ((1800 + 600) / 3600) * 0.22,
  longLogBytes: fs.statSync(path.join(dir, 'koode.log')).size,
}));
