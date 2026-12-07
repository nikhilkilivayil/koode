'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { SttStream, variantsFor, buildUrl } = require('../src/main/stt');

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
