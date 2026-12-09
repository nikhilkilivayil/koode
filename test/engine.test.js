'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { Store } = require('../src/main/store');
const { Engine, looksLikeEcho, SUMMARY_MAX_TOKENS, ANSWER_MAX_TOKENS } = require('../src/main/engine');

function setup({ keys = { anthropic: 'a', elevenlabs: 'e' }, reply = 'Answer.', meter = null } = {}) {
  const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'koode-engine-')));
  store.setKeys(keys);
  const calls = [];
  const streams = [];
  class FakeStt extends EventEmitter {
    constructor(options) { super(); this.options = options; this.audio = []; streams.push(this); }
    start() { this.started = true; }
    send(pcm) { this.audio.push(pcm); }
    stop() { this.stopped = true; setImmediate(() => this.emit('closed')); }
  }
  let clock = 1_000_000;
  const engine = new Engine({
    store,
    SttStream: FakeStt,
    now: () => clock,
    meter,
    captureScreen: async () => ({ data: 'SHOT', mediaType: 'image/jpeg', width: 10, height: 10 }),
    streamMessage: async (request) => {
      calls.push(request);
      const text = typeof reply === 'function' ? reply(request) : reply;
      if (text instanceof Error) throw text;
      if (text && typeof text === 'object') {
        // As the real client does: what was used is reported as the answer ends.
        if (text.usage && request.onUsage) request.onUsage(text.usage);
        request.onText && request.onText(text.text, text.text);
        return text;
      }
      request.onText && request.onText(text, text);
      return { text };
    },
  });
  const events = [];
  engine.on('event', (e) => events.push(e));
  return { store, engine, calls, streams, events, advance: (ms) => { clock += ms; } };
}

test('an answer has room for a whole script, and one the limit still cuts is marked', async () => {
  const { engine, calls, events } = setup({ reply: { text: 'Half a script', stopReason: 'max_tokens' } });
  await engine.ask({ text: 'Show me the full script', useScreen: false });
  assert.equal(calls[0].maxTokens, ANSWER_MAX_TOKENS);
  assert.ok(ANSWER_MAX_TOKENS >= 32000, 'the limit holds the thinking as well as the answer');
  assert.equal(events.at(-1).type, 'turn:done');
  assert.equal(events.at(-1).cut, true);
  assert.equal(engine.getState().chat[0].cut, true);

  const whole = setup({ reply: { text: 'All of it', stopReason: 'end_turn' } });
  await whole.engine.ask({ text: 'Show me the full script', useScreen: false });
  assert.equal(whole.events.at(-1).cut, false);
  assert.ok(!whole.engine.getState().chat[0].cut);
});

test('ask sends the screenshot, the mode and its files, and streams the answer', async () => {
  const { store, engine, calls, events } = setup({ reply: 'Use the red button.' });
  const mode = store.saveMode({ name: 'Sales', context: 'Be brief.' });
  store.addModeFile(mode.id, { name: 'prices.md', text: 'Plan A costs 999.' });
  store.setSettings({ activeModeId: mode.id });

  await engine.ask({ text: 'What should I click?', useScreen: true });
  const request = calls[0];
  assert.equal(request.apiKey, 'a');
  assert.equal(request.model, 'claude-sonnet-5-5');
  assert.ok(request.system[1].text.includes('Be brief.') && request.system[1].text.includes('Plan A costs 999.'));
  const content = request.messages.at(-1).content;
  assert.equal(content[0].type, 'image');
  assert.equal(content[0].source.data, 'SHOT');
  assert.equal(content[1].text, 'What should I click?');

  const types = events.map((e) => e.type);
  assert.deepEqual(types, ['turn:start', 'turn:status', 'turn:delta', 'turn:done']);
  assert.equal(events.at(-1).text, 'Use the red button.');
  const turn = engine.getState().chat[0];
  assert.ok(turn.hasScreenshot && turn.done);
  assert.ok(engine.getScreenshot(turn.id).startsWith('data:image/jpeg;base64,SHOT'));

  await engine.ask({ text: 'And then?', useScreen: false });
  const second = calls[1];
  assert.deepEqual(second.messages.map((m) => m.role), ['user', 'assistant', 'user']);
  assert.equal(second.messages[0].content, 'What should I click?');
  assert.equal(second.messages.at(-1).content.length, 1, 'no screenshot when the screen toggle is off');

  engine.newChat();
  assert.equal(engine.getState().chat.length, 0);
});

test('a failed answer is reported on the turn, not thrown', async () => {
  const { engine, events } = setup({ reply: new Error('The Anthropic API key was rejected.') });
  await engine.ask({ text: 'hi', useScreen: false });
  assert.equal(events.at(-1).type, 'turn:error');
  assert.match(events.at(-1).message, /key was rejected/);
});

test('a session needs the transcription key', () => {
  const { engine, events } = setup({ keys: { anthropic: 'a' } });
  assert.equal(engine.startSession().ok, false);
  assert.equal(events[0].type, 'notice');
  assert.equal(events[0].action, 'settings:keys');
  assert.equal(engine.getState().session.state, 'idle');
});

test('live session: two streams, timed lines, echo dropped, pause excluded, assist reads the call', async () => {
  const { store, engine, calls, streams, events, advance } = setup({ reply: 'Say the fee is 12%.' });
  assert.equal(engine.startSession().ok, true);
  assert.equal(streams.length, 2);
  assert.equal(streams[0].options.language, 'ml-en');
  const [me, them] = streams;

  engine.onAudio('me', Buffer.from([1]));
  engine.onAudio('them', Buffer.from([2, 2]));
  assert.equal(me.audio.length, 1);
  assert.equal(them.audio.length, 1);

  advance(4000);
  them.emit('partial', 'What is the');
  advance(2000);
  them.emit('final', 'What is the fee for this engagement?');
  advance(500);
  me.emit('final', 'what is the fee for this engagement'); // the microphone heard the speakers
  advance(1500);
  me.emit('final', 'ഞങ്ങളുടെ fee പന്ത്രണ്ട് ശതമാനം ആണ്');

  let snapshot = engine.getState().session;
  assert.deepEqual(snapshot.lines.map((l) => [l.t, l.speaker]), [[4, 'them'], [8, 'me']]);

  engine.pauseSession();
  engine.onAudio('me', Buffer.from([9]));
  assert.equal(me.audio.length, 1, 'no audio is sent while paused');
  advance(60000);
  engine.resumeSession();
  advance(2000);
  assert.equal(Math.round(engine.getState().session.elapsedMs / 1000), 10);

  await engine.ask({ text: '', useScreen: false });
  const content = calls[0].messages.at(-1).content;
  assert.ok(content[0].text.includes('[0:04] Them: What is the fee for this engagement?'));
  assert.ok(content[1].text.startsWith('Assist me now.'));
  assert.ok(calls[0].system[0].text.includes('A call is in progress'));

  const result = await engine.stopSession();
  assert.ok(result.ok);
  assert.ok(me.stopped && them.stopped);
  assert.equal(engine.getState().session.state, 'idle');
  const ended = events.find((e) => e.type === 'session:ended');
  assert.equal(ended.summarising, true);

  await new Promise((resolve) => setTimeout(resolve, 20));
  const record = store.getSession(result.id);
  assert.equal(record.durationSec, 10);
  assert.equal(record.transcript.length, 2);
  assert.equal(record.chat.length, 1);
  assert.equal(record.chat[0].kind, 'assist');
  assert.ok(events.some((e) => e.type === 'session:updated' && e.id === result.id));
});

test('summary lands as title and notes; without speech nothing is summarised', async () => {
  const { store, engine, calls, streams } = setup({
    reply: (request) => (request.maxTokens === SUMMARY_MAX_TOKENS
      ? '{"title": "Fee discussion", "summary": "## Action items\\n- Send the fee note"}'
      : 'ok'),
  });
  engine.startSession();
  streams[0].emit('final', 'We agreed to send the fee note by Friday.');
  const { id } = await engine.stopSession();
  await new Promise((resolve) => setTimeout(resolve, 20));
  const record = store.getSession(id);
  assert.equal(record.title, 'Fee discussion');
  assert.ok(record.summary.includes('Send the fee note'));
  assert.ok(calls[0].messages[0].content.includes('We agreed to send the fee note'));

  engine.startSession();
  const empty = await engine.stopSession();
  assert.equal(store.getSession(empty.id).title, 'No speech captured');
  assert.equal(calls.length, 1, 'no model call for an empty session');
});

test('notes cut off by the length limit are kept and marked; writing them again replaces them', async () => {
  let attempt = 0;
  const { store, engine, streams } = setup({
    reply: (request) => {
      if (request.maxTokens !== SUMMARY_MAX_TOKENS) return 'ok';
      attempt += 1;
      if (attempt === 1) {
        return { text: '{"title": "Long call", "summary": "## Action items\\n- Send the note\\n- Book the next ca', stopReason: 'max_tokens' };
      }
      if (attempt === 2) return new Error('Network down');
      return '{"title": "Long call, in full", "summary": "## Action items\\n- Send the note\\n- Book the next call"}';
    },
  });
  engine.startSession();
  streams[0].emit('final', 'We will send the note and book the next call.');
  const { id } = await engine.stopSession();
  await new Promise((resolve) => setTimeout(resolve, 20));
  let record = store.getSession(id);
  assert.equal(record.title, 'Long call');
  assert.equal(record.summary, '## Action items\n- Send the note', 'the half line at the end is dropped');
  assert.equal(record.summaryCut, true);

  // Writing again fails: the notes that were there stay.
  record = await engine.summarise(id);
  assert.equal(record.title, 'Long call');
  assert.equal(record.summary, '## Action items\n- Send the note');
  assert.equal(record.summaryError, 'Network down');

  record = store.getSession((await engine.summarise(id)).id);
  assert.equal(record.title, 'Long call, in full');
  assert.ok(record.summary.endsWith('Book the next call'));
  assert.equal(record.summaryCut, undefined);
  assert.equal(record.summaryError, undefined);
});

test('notes an older version saved as the raw cut-off reply are read again', () => {
  const { store, engine } = setup();
  const broken = store.createSession({ modeName: 'General' });
  broken.transcript.push({ id: 'l1', t: 1, speaker: 'me', text: 'Hello there, shall we start?' });
  broken.summary = '{"title": "Board call", "summary": "## Action items\\n- Send the note\\n- Book the ne';
  broken.title = broken.summary.slice(0, 80);
  store.saveSession(broken);
  const sound = store.createSession({ modeName: 'General' });
  sound.title = 'Fee call';
  sound.summary = '## Action items\n- {"title": is only an example in the notes';
  store.saveSession(sound);

  assert.equal(engine.healSavedNotes(), 1);
  const healed = store.getSession(broken.id);
  assert.equal(healed.title, 'Board call');
  assert.equal(healed.summary, '## Action items\n- Send the note');
  assert.equal(healed.summaryCut, true);
  assert.ok(store.listSessions({}).items.some((m) => m.title === 'Board call'));
  assert.deepEqual(store.getSession(sound.id), sound, 'sound notes are left alone');
  assert.equal(engine.healSavedNotes(), 0, 'nothing left to read again');

  // A session whose title was fine is read again when it is opened.
  const half = store.createSession({ modeName: 'General' });
  half.title = 'Kept title';
  half.summary = '```json\n{"title": "Other", "summary": "## Topics\\n- One\\n- Tw';
  store.saveSession(half);
  const opened = engine.healNotes(store.getSession(half.id));
  assert.equal(opened.title, 'Kept title');
  assert.equal(opened.summary, '## Topics\n- One');
});

test('if the second stream dies, both sides fold into one stream labelled Call', () => {
  const { engine, streams, events } = setup();
  engine.startSession();
  const [me, them] = streams;
  them.emit('fatal', 'ElevenLabs is refusing more live transcription right now (rate limit).');
  assert.ok(events.some((e) => e.type === 'session:mix' && e.on));
  engine.onAudio('them', Buffer.from([5]));
  assert.equal(me.audio.length, 1, 'system audio is routed to the working stream');
  me.emit('final', 'hello from either side');
  assert.equal(engine.getState().session.lines[0].speaker, 'call');
});

test('resuming continues the same record and its clock', async () => {
  const { store, engine, streams, advance } = setup({ keys: { elevenlabs: 'e' } });
  engine.startSession();
  advance(30000);
  streams[0].emit('final', 'first part of the call');
  const { id } = await engine.stopSession();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(store.getSession(id).title, 'first part of the call');

  engine.startSession({ resumeId: id });
  assert.equal(Math.round(engine.getState().session.elapsedMs / 1000), 30);
  advance(5000);
  streams.at(-2).emit('final', 'second part');
  await engine.stopSession();
  const record = store.getSession(id);
  assert.deepEqual(record.transcript.map((l) => l.t), [30, 35]);
  assert.equal(store.listSessions().total, 1);
});

test('looksLikeEcho only fires on real repeats', () => {
  assert.equal(looksLikeEcho('what is the fee for this', ['What is the fee for this engagement?']), true);
  assert.equal(looksLikeEcho('yes', ['yes yes']), false, 'very short lines are never treated as echo');
  assert.equal(looksLikeEcho('our fee is twelve percent', ['What is the fee for this engagement?']), false);
});

test('English that arrives in Malayalam letters is rewritten, and only when the rewrite is safe', async () => {
  const replies = {
    'Line: സോ, നൗ വി വിൽ കണ്ടിന്യൂ ഇൻ ഇംഗ്ലീഷ്.': 'So, now we will continue in English.',
    'Line: സോ യു ക്യാൻ ചെക്ക് ദാറ്റ്.': 'അതെ, നിങ്ങൾക്ക് അത് പരിശോധിക്കാം.', // a translation: must be refused
  };
  const { store, engine, calls, streams, events } = setup({
    reply: (request) => replies[request.messages.at(-1).content] || 'Summary.',
  });
  store.setSettings({ transcriptionLanguage: 'ml-en', autoSummary: false });
  engine.startSession();
  assert.equal(streams[0].options.freshPerUtterance, true);
  const [me] = streams;

  me.emit('final', 'എനിക്ക് മലയാളത്തിൽ സംസാരിക്കാൻ പറ്റുമോ?'); // plain Malayalam: no request
  me.emit('final', 'സോ, നൗ വി വിൽ കണ്ടിന്യൂ ഇൻ ഇംഗ്ലീഷ്.');
  me.emit('final', 'സോ യു ക്യാൻ ചെക്ക് ദാറ്റ്.');
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(calls.length, 2);
  assert.equal(calls[0].model, 'claude-haiku-5-5');
  const lines = engine.sessionSnapshot().lines;
  assert.equal(lines[0].text, 'എനിക്ക് മലയാളത്തിൽ സംസാരിക്കാൻ പറ്റുമോ?');
  assert.equal(lines[1].text, 'So, now we will continue in English.');
  assert.equal(lines[1].raw, 'സോ, നൗ വി വിൽ കണ്ടിന്യൂ ഇൻ ഇംഗ്ലീഷ്.');
  assert.equal(lines[2].text, 'സോ യു ക്യാൻ ചെക്ക് ദാറ്റ്.', 'a rewrite that brings in new Malayalam words is not used');
  const updates = events.filter((e) => e.type === 'transcript:line-updated');
  assert.deepEqual(updates.map((e) => e.text), ['So, now we will continue in English.']);

  const stopped = await engine.stopSession();
  assert.equal(store.getSession(stopped.id).transcript[1].text, 'So, now we will continue in English.');
});

test('the rewrite can be switched off, and is not used for single-language calls', async () => {
  const { store, engine, calls, streams } = setup({ reply: 'So you can check that.' });
  store.setSettings({ transcriptionLanguage: 'ml-en', repairScript: false, autoSummary: false });
  engine.startSession();
  streams[0].emit('final', 'സോ യു ക്യാൻ ചെക്ക് ദാറ്റ്.');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 0);
  await engine.stopSession();

  store.setSettings({ transcriptionLanguage: 'ml', repairScript: true });
  engine.startSession();
  assert.equal(streams.at(-1).options.freshPerUtterance, false);
  streams.at(-2).emit('final', 'സോ യു ക്യാൻ ചെക്ക് ദാറ്റ്.');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 0);
  await engine.stopSession();
});

test('a session with no speech for ten minutes is stopped and saved', async () => {
  const { store, engine, streams, events, advance } = setup();
  store.setSettings({ autoSummary: false });
  const started = engine.startSession();
  streams[0].emit('final', 'We will speak again next week.');
  advance(9 * 60 * 1000);
  assert.equal(engine._checkIdle(), false, 'not yet');
  streams[0].emit('partial', 'one more thing');
  advance(9 * 60 * 1000);
  assert.equal(engine._checkIdle(), false, 'speech restarts the count');
  advance(2 * 60 * 1000);
  assert.equal(engine._checkIdle(), true);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(engine.sessionSnapshot().state, 'idle');
  assert.ok(events.some((e) => e.type === 'notice' && /10 minutes/.test(e.message)));
  assert.equal(store.getSession(started.id).transcript.length, 1);
});

test('everything asked of Claude and all audio sent out is metered, with what it was for', async () => {
  const used = [];
  const { store, engine, streams } = setup({
    meter: (event) => used.push(event),
    reply: (request) => {
      const last = request.messages.at(-1).content;
      if (typeof last === 'string' && last.startsWith('Line: ')) return { text: 'So, now we will continue in English.', usage: { input_tokens: 300, output_tokens: 20 } };
      if (request.maxTokens === SUMMARY_MAX_TOKENS) return { text: '{"title": "A call", "summary": "- point"}', usage: { input_tokens: 5000, output_tokens: 400 } };
      return { text: 'Answer.', usage: { input_tokens: 1200, cache_read_input_tokens: 800, output_tokens: 90 } };
    },
  });
  store.setSettings({ transcriptionLanguage: 'ml-en', model: 'claude-opus-5-5' });

  await engine.ask({ text: 'What now?', useScreen: false });
  assert.deepEqual(used, [{ service: 'claude', kind: 'ask', model: 'claude-opus-5-5', usage: { input_tokens: 1200, cache_read_input_tokens: 800, output_tokens: 90 } }]);

  engine.startSession();
  const [me, them] = streams;
  // The transcription client says how much audio went out, a stretch at a time.
  me.options.onAudio(12.5);
  them.options.onAudio(3);
  me.emit('final', 'സോ, നൗ വി വിൽ കണ്ടിന്യൂ ഇൻ ഇംഗ്ലീഷ്.');
  const { id } = await engine.stopSession();
  await new Promise((resolve) => setTimeout(resolve, 30)); // the notes are written once the call has ended
  assert.equal(store.getSession(id).title, 'A call');

  assert.deepEqual(used.slice(1, 3), [
    { service: 'elevenlabs', source: 'me', seconds: 12.5 },
    { service: 'elevenlabs', source: 'them', seconds: 3 },
  ]);
  const claude = used.filter((event) => event.service === 'claude').map((event) => [event.kind, event.model, event.usage.input_tokens]);
  assert.deepEqual(claude.sort(), [
    ['ask', 'claude-opus-5-5', 1200],
    ['repair', 'claude-haiku-5-5', 300],
    ['summary', 'claude-opus-5-5', 5000],
  ]);
  // Without a meter the engine works as before.
  const plain = setup({ reply: { text: 'Fine.', usage: { input_tokens: 1 } } });
  await plain.engine.ask({ text: 'Hello?', useScreen: false });
  assert.equal(plain.events.at(-1).type, 'turn:done');
});
