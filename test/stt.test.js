'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { SttStream, variantsFor, buildUrl, readElevenLabsPlan, SAMPLE_RATE } = require('../src/main/stt');

// A stand-in for the `ws` WebSocket: records what is sent, lets the test play the server.
function fakeSocketClass() {
  const sockets = [];
  class FakeSocket extends EventEmitter {
    constructor(url, options) {
      super();
      this.url = url;
      this.options = options;
      this.sent = [];
      this.closed = false;
      sockets.push(this);
    }
    send(data) { this.sent.push(JSON.parse(data)); }
    close() { this.closed = true; }
    server(message) { this.emit('message', Buffer.from(JSON.stringify(message))); }
  }
  return { FakeSocket, sockets };
}

const pcm = (n = 8) => Buffer.alloc(n, 1);
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

test('Malayalam + English asks for the multilingual live model first', () => {
  const variants = variantsFor('ml-en');
  const url = new URL(buildUrl(variants[0]));
  assert.equal(url.origin + url.pathname, 'wss://api.elevenlabs.io/v1/speech-to-text/realtime');
  assert.equal(url.searchParams.get('model_id'), 'scribe_v3_live');
  assert.equal(url.searchParams.get('multilang_mode'), 'true');
  // No main language: with one, spoken English came back in Malayalam letters.
  assert.equal(url.searchParams.get('language_code'), null);
  assert.deepEqual(url.searchParams.getAll('secondary_languages'), ['ml', 'en']);
  assert.equal(url.searchParams.get('audio_format'), 'pcm_16000');
  assert.equal(url.searchParams.get('commit_strategy'), 'vad');
  assert.equal(variants.at(-1).model_id, 'scribe_v2_realtime');
  assert.equal(new URL(buildUrl(variantsFor('en')[0])).searchParams.get('language_code'), 'en');
});

test('opens on first audio, queues until the session starts, then streams text events', async () => {
  const { FakeSocket, sockets } = fakeSocketClass();
  const stream = new SttStream({ apiKey: 'el-key', language: 'en', WebSocketImpl: FakeSocket });
  const events = [];
  stream.on('open', (info) => events.push(['open', info.model]));
  stream.on('partial', (t) => events.push(['partial', t]));
  stream.on('final', (t) => events.push(['final', t]));

  stream.send(pcm());
  assert.equal(sockets.length, 0, 'nothing happens before start()');
  stream.start();
  stream.send(pcm());
  stream.send(pcm());
  assert.equal(sockets.length, 1);
  assert.equal(sockets[0].options.headers['xi-api-key'], 'el-key');
  assert.equal(sockets[0].sent.length, 0, 'audio waits for session_started');

  sockets[0].server({ message_type: 'session_started', session_id: 's1' });
  assert.equal(sockets[0].sent.length, 2);
  assert.equal(sockets[0].sent[0].message_type, 'input_audio_chunk');
  assert.equal(sockets[0].sent[0].sample_rate, 16000);
  assert.equal(sockets[0].sent[0].commit, false);
  assert.equal(Buffer.from(sockets[0].sent[0].audio_base_64, 'base64').length, 8);

  sockets[0].server({ message_type: 'partial_transcript', text: '' });
  sockets[0].server({ message_type: 'partial_transcript', text: 'hello th' });
  sockets[0].server({ message_type: 'committed_transcript', text: ' hello there ' });
  sockets[0].server({ message_type: 'committed_transcript', text: '' });
  assert.deepEqual(events, [['open', 'scribe_v3_live'], ['partial', 'hello th'], ['final', 'hello there']]);

  let closed = false;
  stream.on('closed', () => { closed = true; });
  stream.stop();
  assert.equal(sockets[0].sent.at(-1).commit, true, 'stop commits the last words');
  sockets[0].server({ message_type: 'committed_transcript', text: 'last words' });
  assert.deepEqual(events.at(-1), ['final', 'last words']);
  await tick(750);
  assert.ok(closed && sockets[0].closed);
});

test('a rejected setting falls back to the next variant; a bad key is fatal', async () => {
  const { FakeSocket, sockets } = fakeSocketClass();
  const stream = new SttStream({ apiKey: 'k', language: 'ta', WebSocketImpl: FakeSocket });
  let fatal = '';
  stream.on('fatal', (m) => { fatal = m; });
  stream.start();
  stream.send(pcm());
  sockets[0].server({ message_type: 'invalid_request', error: 'unknown model' });
  assert.equal(sockets.length, 2);
  assert.ok(sockets[1].url.includes('scribe_v2_realtime'));
  sockets[1].server({ message_type: 'session_started' });
  assert.equal(sockets[1].sent.length, 1, 'queued audio is not lost in the fallback');
  assert.equal(fatal, '');

  const again = new SttStream({ apiKey: 'k', language: 'ta', WebSocketImpl: FakeSocket });
  again.start();
  again.send(pcm());
  assert.ok(sockets[2].url.includes('scribe_v2_realtime'), 'the working variant is remembered');

  const bad = new SttStream({ apiKey: 'bad', language: 'hi', WebSocketImpl: FakeSocket });
  let badFatal = '';
  bad.on('fatal', (m) => { badFatal = m; });
  bad.start();
  bad.send(pcm());
  sockets.at(-1).emit('unexpected-response', {}, { statusCode: 401 });
  assert.match(badFatal, /key was rejected/);
  const before = sockets.length;
  bad.send(pcm());
  assert.equal(sockets.length, before, 'a dead stream does not reconnect');
});

test('after a normal server close, the next audio opens a fresh session', async () => {
  const { FakeSocket, sockets } = fakeSocketClass();
  const stream = new SttStream({ apiKey: 'k', language: 'ml', WebSocketImpl: FakeSocket });
  stream.start();
  stream.send(pcm());
  sockets[0].server({ message_type: 'session_started' });
  sockets[0].server({ message_type: 'insufficient_audio_activity', error: 'silence' });
  await tick(450);
  assert.equal(sockets.length, 1, 'no reconnect while there is nothing to send');
  stream.send(pcm());
  assert.equal(sockets.length, 2);
  sockets[1].server({ message_type: 'session_started' });
  assert.equal(sockets[1].sent.length, 1);
  stream.stop();
});

test('a refusal before the session starts tries the next variant and keeps the service\'s reason', () => {
  const { FakeSocket, sockets } = fakeSocketClass();
  const stream = new SttStream({ apiKey: 'k', language: 'pa', WebSocketImpl: FakeSocket });
  let fatal = '';
  stream.on('fatal', (m) => { fatal = m; });
  stream.start();
  stream.send(pcm());
  sockets[0].server({ message_type: 'error', error: 'language_code pa is not supported by this model' });
  assert.equal(sockets.length, 2, 'generic refusals also fall back');
  sockets[1].server({ message_type: 'input_error', error: 'unsupported language' });
  assert.match(fatal, /did not accept the transcription settings \(unsupported language\)/);
});

test('mixed-language streams start a new session after an utterance in another script', async () => {
  const { FakeSocket, sockets } = fakeSocketClass();
  const stream = new SttStream({ apiKey: 'k', language: 'ml-en', WebSocketImpl: FakeSocket, freshPerUtterance: true });
  const finals = [];
  stream.on('final', (t) => finals.push(t));
  stream.start();
  stream.send(pcm());
  sockets[0].server({ message_type: 'session_started' });

  // English keeps the session: switching into Malayalam works within one.
  sockets[0].server({ message_type: 'committed_transcript', text: 'I do not know.' });
  assert.equal(sockets.length, 1);

  // Malayalam ends it: the next words are judged afresh, and the audio of the
  // last moment goes to the new session too.
  stream.send(pcm(4));
  sockets[0].server({ message_type: 'committed_transcript', text: 'എനിക്ക് മലയാളത്തിൽ സംസാരിക്കാൻ പറ്റുമോ?' });
  assert.equal(sockets.length, 2);
  assert.equal(sockets[0].closed, true);
  stream.send(pcm(6));
  assert.equal(sockets[1].sent.length, 0, 'audio waits for the new session');
  sockets[1].server({ message_type: 'session_started' });
  assert.equal(sockets[1].sent.length, 2, 'the carried chunk and the new one');
  sockets[1].server({ message_type: 'committed_transcript', text: 'So now we continue in English.' });
  assert.deepEqual(finals, ['I do not know.', 'എനിക്ക് മലയാളത്തിൽ സംസാരിക്കാൻ പറ്റുമോ?', 'So now we continue in English.']);
  assert.equal(sockets.length, 2);
  stream.stop();
  await tick(5);
});

test('single-language streams keep one session', () => {
  const { FakeSocket, sockets } = fakeSocketClass();
  const stream = new SttStream({ apiKey: 'k', language: 'ml', WebSocketImpl: FakeSocket });
  stream.start();
  stream.send(pcm());
  sockets[0].server({ message_type: 'session_started' });
  sockets[0].server({ message_type: 'committed_transcript', text: 'ഞാൻ നാളെ വരാം.' });
  assert.equal(sockets.length, 1);
  stream.stop();
});

test('half a letter at the end of a live caption is dropped', () => {
  const { FakeSocket, sockets } = fakeSocketClass();
  const stream = new SttStream({ apiKey: 'k', language: 'ml', WebSocketImpl: FakeSocket });
  const partials = [];
  stream.on('partial', (t) => partials.push(t));
  stream.start();
  stream.send(pcm());
  sockets[0].server({ message_type: 'session_started' });
  sockets[0].server({ message_type: 'partial_transcript', text: 'ഇവിടെ പറഞ്ഞൊക്കെ. �' });
  assert.deepEqual(partials, ['ഇവിടെ പറഞ്ഞൊക്കെ.']);
  stream.stop();
});

test('the audio that goes out is reported by its length: what was sent, when a session ends, and each minute', async () => {
  const { FakeSocket, sockets } = fakeSocketClass();
  const heard = [];
  const stream = new SttStream({ apiKey: 'k', language: 'en', WebSocketImpl: FakeSocket, onAudio: (seconds) => heard.push(seconds) });
  const second = SAMPLE_RATE * 2; // bytes in one second of audio
  stream.start();

  // Audio that waits for the session is counted when it goes out, not before.
  stream.send(pcm(second));
  stream.send(pcm(second / 2));
  assert.deepEqual(heard, []);
  sockets[0].server({ message_type: 'session_started' });
  assert.equal(sockets[0].sent.length, 2);
  stream.send(pcm(second * 2));
  assert.deepEqual(heard, [], 'nothing is reported while under a minute has gone out');

  // A long stretch is reported as it passes a minute.
  for (let i = 0; i < 57; i += 1) stream.send(pcm(second));
  assert.deepEqual(heard, [60.5]);
  stream.send(pcm(second * 3));
  stream.stop();
  assert.deepEqual(heard, [60.5, 3]);
  await tick(750);
  assert.deepEqual(heard, [60.5, 3], 'closing the socket adds nothing more');
  const sent = sockets[0].sent.filter((m) => m.audio_base_64).reduce((sum, m) => sum + Buffer.from(m.audio_base_64, 'base64').length, 0);
  assert.equal(sent / second, 63.5, 'what was reported is what went to the service');
});

test('audio dropped before it could be sent is not counted, and audio sent twice is counted twice', async () => {
  const { FakeSocket, sockets } = fakeSocketClass();
  const heard = [];
  const stream = new SttStream({ apiKey: 'k', language: 'ml-en', WebSocketImpl: FakeSocket, freshPerUtterance: true, onAudio: (seconds) => heard.push(seconds) });
  const second = SAMPLE_RATE * 2;
  stream.start();
  // The socket never opens while 60 chunks arrive: only the last 48 are kept.
  for (let i = 0; i < 60; i += 1) stream.send(pcm(second / 4));
  sockets[0].server({ message_type: 'session_started' });
  assert.equal(sockets[0].sent.length, 48);
  // A Malayalam utterance ends: the session is changed, and the last moment is sent again to the new one.
  stream.send(pcm(second / 4));
  sockets[0].server({ message_type: 'committed_transcript', text: 'ശരി, നമുക്ക് തുടങ്ങാം.' });
  assert.deepEqual(heard, [12.25], 'the first session: 48 kept chunks and one more');
  assert.equal(sockets.length, 2);
  sockets[1].server({ message_type: 'session_started' });
  const again = sockets[1].sent.length;
  assert.ok(again >= 1, 'the last moment went out again');
  stream.stop();
  assert.deepEqual(heard, [12.25, again / 4]);
});

test('the ElevenLabs plan is read from the account when the key may read it', async () => {
  let asked;
  const plan = await readElevenLabsPlan({
    apiKey: 'el-key',
    fetchImpl: async (url, init) => {
      asked = { url, key: init.headers['xi-api-key'] };
      return new Response(JSON.stringify({
        tier: 'creator', character_count: 41200, character_limit: 100000, status: 'active', currency: 'usd',
        next_character_count_reset_unix: 1798848000, current_overage: { amount: '0', currency: 'usd' },
      }), { status: 200 });
    },
  });
  assert.deepEqual(asked, { url: 'https://api.elevenlabs.io/v1/user/subscription', key: 'el-key' });
  assert.deepEqual(plan, { tier: 'creator', status: 'active', used: 41200, limit: 100000, resetAt: 1798848000000, overage: null });

  const over = await readElevenLabsPlan({
    apiKey: 'k',
    fetchImpl: async () => new Response(JSON.stringify({ tier: 'pro', character_count: 5, character_limit: 0, current_overage: { amount: '3.50', currency: 'usd' } }), { status: 200 }),
  });
  assert.deepEqual(over, { tier: 'pro', status: '', used: 5, limit: 0, resetAt: null, overage: { amount: 3.5, currency: 'USD' } });

  // A key limited to transcription is told so, in words that say what to do.
  const limited = () => readElevenLabsPlan({
    apiKey: 'k',
    fetchImpl: async () => new Response(JSON.stringify({ detail: { status: 'missing_permissions', message: 'The API key you used is missing the permission user_read' } }), { status: 401 }),
  });
  await assert.rejects(limited, /is not allowed to read the account/);
  await assert.rejects(() => readElevenLabsPlan({ apiKey: 'k', fetchImpl: async () => new Response('{"detail":{"status":"invalid_api_key"}}', { status: 401 }) }), /key/i);
  await assert.rejects(() => readElevenLabsPlan({ apiKey: 'k', fetchImpl: async () => { throw new Error('offline'); } }), /Could not reach ElevenLabs/);
  await assert.rejects(() => readElevenLabsPlan({ apiKey: 'k', fetchImpl: async () => new Response('', { status: 500 }) }), /error \(500\)/);
});
