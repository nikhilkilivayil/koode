'use strict';

// The app's brain: chat turns, the live session, transcript assembly and the
// end-of-call summary. It talks to the outside through injected functions, so
// it runs the same under Electron and in plain Node tests.

const { EventEmitter } = require('node:events');
const { newId } = require('./store');
const {
  buildReference, buildSystem, buildMessages, retrievalQuery, buildSummaryRequest, parseSummary, tokenize,
} = require('./context');
const { REPAIR_MODEL, needsScriptRepair, buildScriptRepairRequest, acceptRepair } = require('./script');

const ECHO_WINDOW_SEC = 8;

// True when `text` is mostly a repeat of something the other side just said:
// the microphone picked up the speakers.
function looksLikeEcho(text, recentTexts) {
  const words = new Set(tokenize(text));
  if (words.size < 3) return false;
  for (const other of recentTexts) {
    const otherWords = new Set(tokenize(other));
    if (!otherWords.size) continue;
    let shared = 0;
    for (const w of words) if (otherWords.has(w)) shared += 1;
    if (shared / words.size >= 0.7) return true;
  }
  return false;
}

// Language settings under which speakers may switch language mid-call.
const MIXED_LANGUAGES = new Set(['ml-en', 'auto']);
// A session left on by mistake is stopped after this long without any speech.
const IDLE_STOP_MS = 10 * 60 * 1000;
// Room for the notes. Malayalam takes several tokens a word, so the notes of a
// long call need far more than the same notes in English would.
const SUMMARY_MAX_TOKENS = 6000;
// The most an answer may run to. The model's own thinking is counted in it, and
// an answer can be a whole script written out, so it is set far above any
// normal answer: the model stops by itself when it is done, and only what it
// writes is paid for. At 1200 a long script came out half, with a third of the
// room gone on thinking.
const ANSWER_MAX_TOKENS = 64000;

class Engine extends EventEmitter {
  // log(event, data): optional sink for technical events (never what was said or asked).
  // meter(event): optional sink for what was used of the two services, so that
  //   it can be added up (usage.js): { service: 'claude', kind, model, usage }
  //   or { service: 'elevenlabs', source, seconds }.
  constructor({ store, streamMessage, SttStream, captureScreen, now = Date.now, log = null, meter = null }) {
    super();
    this.log = typeof log === 'function' ? log : () => {};
    this.meter = typeof meter === 'function' ? meter : () => {};
    this.store = store;
    this.streamMessage = streamMessage;
    this.SttStream = SttStream;
    this.captureScreen = captureScreen;
    this.now = now;
    this.chat = []; // [{ id, kind, question, text, error, hasScreenshot, done }]
    this.screenshots = new Map(); // turn id -> data URL (kept in memory only)
    this.pending = null; // { id, abort }
    this.session = null;
    this.saveTimer = null;
  }

  send(event) {
    this.emit('event', event);
  }

  // Every request to Claude goes through here, so that none goes uncounted.
  // kind: 'ask' (an answer), 'summary' (the notes of a call) or 'repair' (a
  // transcript line rewritten in the right script).
  _claude(kind, request) {
    return this.streamMessage({
      ...request,
      onUsage: (usage) => this.meter({ service: 'claude', kind, model: request.model, usage }),
    });
  }

  // ---- state snapshots ----------------------------------------------------

  sessionSnapshot() {
    const s = this.session;
    if (!s) return { state: 'idle' };
    return {
      state: s.state,
      id: s.record.id,
      elapsedMs: this._elapsedMs(),
      lines: s.record.transcript,
      partial: { ...s.partial },
      mixed: s.mixed,
      wantsSystemAudio: s.wantsSystemAudio,
    };
  }

  getState() {
    return { chat: this.chat, session: this.sessionSnapshot() };
  }

  _elapsedMs() {
    const s = this.session;
    if (!s) return 0;
    const pausedNow = s.state === 'paused' ? this.now() - s.pausedAt : 0;
    return Math.max(0, this.now() - s.startedMs - s.pausedMs - pausedNow);
  }

  // ---- chat ---------------------------------------------------------------

  newChat() {
    this.cancel();
    this.chat = [];
    this.screenshots.clear();
    this.send({ type: 'chat:reset' });
  }

  cancel() {
    if (this.pending) {
      this.pending.abort.abort();
      this.pending = null;
    }
  }

  getScreenshot(turnId) {
    return this.screenshots.get(turnId) || null;
  }

  async ask({ text = '', useScreen = true } = {}) {
    this.cancel();
    const question = String(text).trim();
    const settings = this.store.getSettings();
    const inSession = Boolean(this.session);
    const turn = {
      id: newId('t-'),
      kind: question ? 'ask' : 'assist',
      question,
      text: '',
      error: '',
      hasScreenshot: false,
      done: false,
      at: this.now(),
    };
    const abort = new AbortController();
    this.pending = { id: turn.id, abort };
    const history = [];
    for (const past of this.chat) {
      if (!past.text) continue;
      history.push({ role: 'user', text: past.question || '(Assist)' });
      history.push({ role: 'assistant', text: past.text });
    }
    this.chat.push(turn);
    this.send({ type: 'turn:start', turn: { ...turn }, status: useScreen ? 'Looking at the screen…' : 'Thinking…' });

    let screenshot = null;
    if (useScreen) {
      try {
        screenshot = await this.captureScreen();
      } catch (error) {
        this.send({ type: 'notice', level: 'warn', message: error.message, action: error.action || null });
      }
      if (abort.signal.aborted) {
        turn.done = true;
        this.send({ type: 'turn:done', id: turn.id, text: '', stopped: true });
        return turn.id;
      }
      if (screenshot) {
        turn.hasScreenshot = true;
        this.screenshots.set(turn.id, `data:${screenshot.mediaType};base64,${screenshot.data}`);
        while (this.screenshots.size > 6) this.screenshots.delete(this.screenshots.keys().next().value);
      }
    }
    this.send({
      type: 'turn:status',
      id: turn.id,
      hasScreenshot: turn.hasScreenshot,
      status: inSession ? 'Reading the call…' : 'Thinking…',
    });

    const transcript = inSession ? this.session.record.transcript : [];
    const mode = this.store.getMode(settings.activeModeId);
    const files = ((mode && mode.files) || []).map((f) => ({ id: f.id, name: f.name, text: this.store.getFileText(f.id) }));
    const reference = buildReference({
      files,
      focusFileId: settings.focusFileId,
      query: retrievalQuery({ question, transcript }),
    });
    const system = buildSystem({ settings, mode, reference: reference.text, inSession });
    const messages = buildMessages({ question, history, transcript, screenshot, inSession });
    this.log('ask', {
      kind: turn.kind,
      model: settings.model,
      inSession,
      screenshot: Boolean(screenshot),
      files: files.length,
      referenceChars: (reference.text || '').length,
      transcriptLines: transcript.length,
    });

    try {
      const result = await this._claude('ask', {
        apiKey: this.store.getKeys().anthropic,
        model: settings.model,
        system,
        messages,
        maxTokens: ANSWER_MAX_TOKENS,
        signal: abort.signal,
        onText: (_delta, full) => {
          turn.text = full;
          this.send({ type: 'turn:delta', id: turn.id, text: full });
        },
      });
      turn.text = result.text;
      turn.done = true;
      // Stopped by the limit, not by the model: the page says so and offers to go on.
      if (result.stopReason === 'max_tokens') turn.cut = true;
      this.log('ask:done', { stopReason: result.stopReason || null, cut: Boolean(turn.cut), usage: result.usage || null });
      this.send({ type: 'turn:done', id: turn.id, text: turn.text, cut: Boolean(turn.cut) });
    } catch (error) {
      turn.done = true;
      if (error && error.name === 'AbortError') {
        this.send({ type: 'turn:done', id: turn.id, text: turn.text, stopped: true });
      } else {
        turn.error = (error && error.message) || 'Something went wrong.';
        this.log('ask:error', { message: turn.error });
        this.send({ type: 'turn:error', id: turn.id, message: turn.error });
      }
    } finally {
      if (this.pending && this.pending.id === turn.id) this.pending = null;
    }
    if (this.session && turn.text) {
      this.session.record.chat.push({ question: turn.question, kind: turn.kind, text: turn.text, at: turn.at, ...(turn.cut ? { cut: true } : {}) });
      this._saveSoon();
    }
    return turn.id;
  }

  // ---- live session -------------------------------------------------------

  _makeStream(source) {
    const s = this.session;
    const settings = this.store.getSettings();
    const stream = new this.SttStream({
      apiKey: this.store.getKeys().elevenlabs,
      language: settings.transcriptionLanguage,
      label: source,
      log: (event, data) => this.log(`stt:${event}`, { source, ...data }),
      onAudio: (seconds) => this.meter({ service: 'elevenlabs', source, seconds }),
      // Mixed-language calls: see SttStream for why each utterance starts afresh.
      freshPerUtterance: MIXED_LANGUAGES.has(settings.transcriptionLanguage),
    });
    stream.on('partial', (text) => {
      if (this.session !== s || s.state !== 'listening') return;
      s.lastHeardMs = this.now();
      if (s.segmentStart[source] == null) s.segmentStart[source] = this._elapsedMs() / 1000;
      s.partial[source] = text;
      this.send({ type: 'transcript:partial', speaker: this._speakerFor(source), source, text });
    });
    stream.on('final', (text) => {
      if (this.session !== s) return;
      s.lastHeardMs = this.now();
      this._addLine(source, text);
    });
    stream.on('fatal', (message) => {
      if (this.session !== s) return;
      s.dead[source] = true;
      if (source === 'them' && !s.dead.me) {
        // Keep hearing the other side by folding system audio into the one working stream.
        s.mixed = true;
        this.send({ type: 'session:mix', on: true });
        this.send({
          type: 'notice',
          level: 'warn',
          message: `${message} Both sides now share one transcript stream, shown as "Call".`,
        });
      } else {
        this.send({ type: 'notice', level: 'error', message });
      }
    });
    stream.start();
    return stream;
  }

  _speakerFor(source) {
    if (this.session && this.session.mixed) return 'call';
    return source === 'them' ? 'them' : 'me';
  }

  _addLine(source, text) {
    const s = this.session;
    const speaker = this._speakerFor(source);
    const t = s.segmentStart[source] != null ? s.segmentStart[source] : this._elapsedMs() / 1000;
    s.segmentStart[source] = null;
    s.partial[source] = '';
    if (speaker === 'me') {
      const recent = s.record.transcript
        .filter((l) => l.speaker === 'them' && t - l.t <= ECHO_WINDOW_SEC)
        .map((l) => l.text)
        .concat(s.partial.them ? [s.partial.them] : []);
      if (looksLikeEcho(text, recent)) {
        this.send({ type: 'transcript:partial', speaker, source, text: '' });
        return;
      }
    }
    const line = { id: newId('l-'), t: Math.round(t * 10) / 10, speaker, text };
    s.record.transcript.push(line);
    s.record.transcript.sort((a, b) => a.t - b.t);
    this.send({ type: 'transcript:line', line, source });
    this._saveSoon();
    this._repairScript(line);
  }

  // Mixed Malayalam + English: when a line carries English written in
  // Malayalam letters, ask the small model to write those words in English.
  // The line shows at once as heard and is replaced when the rewrite lands.
  _repairScript(line) {
    const s = this.session;
    const settings = this.store.getSettings();
    if (settings.repairScript === false || !MIXED_LANGUAGES.has(settings.transcriptionLanguage)) return;
    if (!needsScriptRepair(line.text) || !this.store.hasKeys().anthropic) return;
    const original = line.text;
    const started = this.now();
    const job = (async () => {
      try {
        const request = buildScriptRepairRequest(original);
        const result = await this._claude('repair', {
          apiKey: this.store.getKeys().anthropic,
          model: REPAIR_MODEL,
          system: request.system,
          messages: [{ role: 'user', content: request.user }],
          maxTokens: Math.min(1200, 200 + original.length * 2),
        });
        const fixed = acceptRepair(original, result.text);
        this.log('repair', { ok: true, changed: Boolean(fixed), ms: this.now() - started, chars: original.length });
        // Only while the session is still open and the line is as it was.
        if (!fixed || this.session !== s || line.text !== original) return;
        line.raw = original;
        line.text = fixed;
        this.send({ type: 'transcript:line-updated', id: line.id, text: fixed });
        this._saveSoon();
      } catch (error) {
        this.log('repair', { ok: false, message: String((error && error.message) || error).slice(0, 200) });
      }
    })();
    s.repairs.add(job);
    job.finally(() => s.repairs.delete(job));
  }

  _saveSoon() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this._saveNow();
    }, 2500);
    if (this.saveTimer.unref) this.saveTimer.unref();
  }

  _saveNow() {
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    const s = this.session;
    if (!s) return;
    s.record.durationSec = Math.round(this._elapsedMs() / 1000);
    this.store.saveSession(s.record);
  }

  startSession({ resumeId = null } = {}) {
    if (this.session) return { ok: true, already: true };
    const keys = this.store.hasKeys();
    if (!keys.elevenlabs) {
      this.send({
        type: 'notice',
        level: 'error',
        message: 'Add your ElevenLabs API key in Settings › AI & keys to get a live transcript.',
        action: 'settings:keys',
      });
      return { ok: false, reason: 'no_stt_key' };
    }
    const settings = this.store.getSettings();
    const mode = this.store.getMode(settings.activeModeId);
    let record = resumeId ? this.store.getSession(resumeId) : null;
    if (record) {
      record.endedAt = null;
    } else {
      record = this.store.createSession({ modeId: mode && mode.id, modeName: mode && mode.name });
    }
    this.cancel();
    this.chat = [];
    this.screenshots.clear();
    this.send({ type: 'chat:reset' });

    const session = {
      record,
      state: 'listening',
      startedMs: this.now() - (record.durationSec || 0) * 1000,
      pausedMs: 0,
      pausedAt: 0,
      partial: { me: '', them: '' },
      segmentStart: { me: null, them: null },
      dead: { me: false, them: false },
      mixed: false,
      wantsSystemAudio: settings.captureSystemAudio !== false,
      streams: {},
      repairs: new Set(), // rewrites of lines still on their way
      lastHeardMs: this.now(),
    };
    this.session = session;
    this.log('session:start', {
      language: settings.transcriptionLanguage,
      systemAudio: session.wantsSystemAudio,
      resumed: Boolean(resumeId),
    });
    session.streams.me = this._makeStream('me');
    if (session.wantsSystemAudio) session.streams.them = this._makeStream('them');
    this.send({ type: 'session:state', session: this.sessionSnapshot() });
    clearInterval(this.idleTimer);
    this.idleTimer = setInterval(() => this._checkIdle(), 30000);
    if (this.idleTimer.unref) this.idleTimer.unref();
    return { ok: true, id: record.id };
  }

  // Stops a session nobody is speaking in any more (left on after a call).
  _checkIdle() {
    const s = this.session;
    if (!s || s.state !== 'listening') return false;
    if (this.now() - s.lastHeardMs < IDLE_STOP_MS) return false;
    this.log('session:idle-stop');
    this.send({
      type: 'notice',
      level: 'warn',
      message: 'Koode stopped listening after 10 minutes without speech. The session is saved.',
    });
    this.stopSession().catch(() => {});
    return true;
  }

  // PCM audio from the capture page. source: 'me' (microphone) or 'them' (system audio).
  onAudio(source, pcm) {
    const s = this.session;
    if (!s || s.state !== 'listening') return;
    const target = s.mixed ? 'me' : source;
    const stream = s.streams[target];
    if (stream && !s.dead[target]) stream.send(pcm);
  }

  // The capture page could not get system audio (permission, old macOS).
  systemAudioUnavailable() {
    const s = this.session;
    if (!s) return;
    this.log('session:no-system-audio');
    s.wantsSystemAudio = false;
    if (s.streams.them) {
      s.streams.them.stop();
      delete s.streams.them;
    }
  }

  pauseSession() {
    const s = this.session;
    if (!s || s.state !== 'listening') return;
    s.state = 'paused';
    s.pausedAt = this.now();
    s.partial = { me: '', them: '' };
    this._saveNow();
    this.send({ type: 'session:state', session: this.sessionSnapshot() });
  }

  resumeSession() {
    const s = this.session;
    if (!s || s.state !== 'paused') return;
    s.pausedMs += this.now() - s.pausedAt;
    s.pausedAt = 0;
    s.lastHeardMs = this.now();
    s.state = 'listening';
    this.send({ type: 'session:state', session: this.sessionSnapshot() });
  }

  async stopSession() {
    const s = this.session;
    if (!s) return { ok: false };
    if (s.state === 'paused') {
      s.pausedMs += this.now() - s.pausedAt;
      s.pausedAt = 0;
    }
    const elapsed = this._elapsedMs();
    clearInterval(this.idleTimer);
    this.idleTimer = null;
    s.state = 'stopping';
    this.send({ type: 'session:state', session: { ...this.sessionSnapshot(), state: 'stopping' } });

    // Let the last spoken words arrive before closing the record.
    const closing = Object.values(s.streams).map((stream) => new Promise((resolve) => {
      const timer = setTimeout(resolve, 1500);
      stream.once('closed', () => {
        clearTimeout(timer);
        resolve();
      });
      stream.stop();
    }));
    await Promise.all(closing);
    // Give line rewrites that are on their way a moment to land in the record.
    if (s.repairs.size) {
      await Promise.race([
        Promise.allSettled([...s.repairs]),
        new Promise((resolve) => { const t = setTimeout(resolve, 3000); if (t.unref) t.unref(); }),
      ]);
    }

    const record = s.record;
    record.endedAt = this.now();
    record.durationSec = Math.round(elapsed / 1000);
    const hasSpeech = record.transcript.length > 0;
    this.log('session:stop', {
      durationSec: record.durationSec,
      lines: record.transcript.length,
      mixed: s.mixed,
      dead: { ...s.dead },
    });
    if (!record.title) record.title = hasSpeech ? 'Summarising…' : 'No speech captured';
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    this.store.saveSession(record);
    this.session = null;
    this.cancel();
    this.chat = [];
    this.send({ type: 'chat:reset' });
    this.send({ type: 'session:state', session: { state: 'idle' } });
    this.send({ type: 'session:ended', id: record.id, title: record.title, summarising: hasSpeech });

    if (hasSpeech) {
      // Runs after the UI has moved on; the session row updates when it lands.
      this.summarise(record.id).catch(() => {});
    }
    return { ok: true, id: record.id };
  }

  // Notes that were saved as the model's raw reply. That happened when the
  // reply stopped at the length limit before its JSON closed, which earlier
  // versions could not read. Reads them properly and saves the session; a
  // session with sound notes comes back untouched.
  healNotes(record) {
    const raw = /^\s*(```(json)?\s*)?\{\s*"(title|summary)"\s*:/;
    if (!record || typeof record.summary !== 'string' || !raw.test(record.summary)) return record;
    const parsed = parseSummary(record.summary);
    if (!parsed.summary || parsed.summary === record.summary.trim()) return record;
    record.summary = parsed.summary;
    if (/^\s*(```|\{)/.test(record.title || '')) record.title = parsed.title;
    if (parsed.cut) record.summaryCut = true;
    this.store.saveSession(record);
    this.log('summary:healed', { cut: Boolean(parsed.cut) });
    return record;
  }

  // The same for every saved session; run once when the app starts.
  healSavedNotes() {
    let healed = 0;
    for (const meta of this.store.listSessions({ limit: 100000 }).items) {
      if (!/^\s*(```|\{)/.test(meta.title || '')) continue;
      const before = meta.title;
      const record = this.healNotes(this.store.getSession(meta.id));
      if (record && record.title !== before) healed += 1;
    }
    return healed;
  }

  async summarise(sessionId) {
    const record = this.store.getSession(sessionId);
    if (!record) return null;
    const settings = this.store.getSettings();
    const fallbackTitle = () => {
      const first = record.transcript.find((l) => l.text.length > 12) || record.transcript[0];
      return first ? first.text.split(/\s+/).slice(0, 7).join(' ') : 'Untitled session';
    };
    if (settings.autoSummary === false || !this.store.hasKeys().anthropic || !record.transcript.length) {
      if (!record.title || record.title === 'Summarising…') record.title = fallbackTitle();
      this.store.saveSession(record);
      this.send({ type: 'session:updated', id: record.id, title: record.title });
      return record;
    }
    try {
      const request = buildSummaryRequest({ transcript: record.transcript, settings, modeName: record.modeName });
      const result = await this._claude('summary', {
        apiKey: this.store.getKeys().anthropic,
        model: settings.model,
        system: request.system,
        messages: [{ role: 'user', content: request.user }],
        maxTokens: SUMMARY_MAX_TOKENS,
      });
      const parsed = parseSummary(result.text);
      const cut = Boolean(parsed.cut) || result.stopReason === 'max_tokens';
      record.title = parsed.title;
      record.summary = parsed.summary;
      if (cut) record.summaryCut = true;
      else delete record.summaryCut;
      delete record.summaryError;
      this.log('summary:done', { stopReason: result.stopReason || null, cut, usage: result.usage || null });
    } catch (error) {
      // When notes are being written again, the ones already there stay.
      if (!record.title || record.title === 'Summarising…') record.title = fallbackTitle();
      if (!record.summary) record.summary = '';
      record.summaryError = (error && error.message) || 'The summary could not be written.';
      this.log('summary:error', { message: record.summaryError });
    }
    this.store.saveSession(record);
    this.send({ type: 'session:updated', id: record.id, title: record.title });
    return record;
  }
}

module.exports = { Engine, looksLikeEcho, SUMMARY_MAX_TOKENS, ANSWER_MAX_TOKENS };
