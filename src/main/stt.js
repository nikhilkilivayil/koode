'use strict';

// Live speech-to-text over the ElevenLabs realtime WebSocket API.
// One SttStream carries one audio source (the microphone, or the system audio).
// Audio in: 16 kHz mono 16-bit PCM. Text out: 'partial' and 'final' events.

const { EventEmitter } = require('node:events');

const WS_URL = 'wss://api.elevenlabs.io/v1/speech-to-text/realtime';
const SAMPLE_RATE = 16000;
const MAX_QUEUE = 48; // chunks kept while the socket is opening (~12 s)
// The audio that went out is reported for counting (usage.js) whenever a
// session with the service ends, and at least once for every minute of it.
const REPORT_BYTES = 60 * SAMPLE_RATE * 2;
const IDLE_CLOSE_MS = 30000; // close the socket after this long without audio
const MAX_RETRIES = 4;
const RECENT_MS = 1000; // how long sent audio is remembered
const CARRY_MS = 600; // how much of it a new session hears again
const NOT_LATIN = /(?!\p{Script=Latin})\p{L}/u; // a letter of any other script

const V3 = 'scribe_v3_live';
const V2 = 'scribe_v2_realtime';

// Ways to ask for a language, best first. If the service rejects one as an
// invalid request, the next is tried, so an API change does not break capture.
function variantsFor(language) {
  if (language === 'ml-en') {
    // Multilingual mode writes each language in its own script. It is asked for
    // WITHOUT a main language: with language_code=ml the service wrote spoken
    // English in Malayalam letters (seen on a real call, 7 Dec 2026).
    return [
      { model_id: V3, multilang_mode: 'true', secondary_languages: ['ml', 'en'] },
      { model_id: V3, multilang_mode: 'true' },
      { model_id: V3, multilang_mode: 'true', language_code: 'ml', secondary_languages: ['en'] },
      { model_id: V2, language_code: 'ml' },
    ];
  }
  if (!language || language === 'auto') {
    return [{ model_id: V3, multilang_mode: 'true' }, { model_id: V3 }, { model_id: V2 }];
  }
  return [{ model_id: V3, language_code: language }, { model_id: V2, language_code: language }];
}

function buildUrl(variant) {
  const params = new URLSearchParams();
  params.set('model_id', variant.model_id);
  params.set('audio_format', `pcm_${SAMPLE_RATE}`);
  params.set('commit_strategy', 'vad');
  params.set('vad_silence_threshold_secs', '0.9');
  if (variant.multilang_mode) params.set('multilang_mode', variant.multilang_mode);
  if (variant.language_code) params.set('language_code', variant.language_code);
  for (const code of variant.secondary_languages || []) params.append('secondary_languages', code);
  return `${WS_URL}?${params.toString()}`;
}

const FATAL = {
  auth_error: 'The ElevenLabs API key was rejected. Check it in Settings › AI & keys.',
  quota_exceeded: 'Your ElevenLabs quota is used up, so transcription has stopped.',
  unaccepted_terms: 'Accept the Scribe terms in your ElevenLabs account, then start listening again.',
};
const BUSY = new Set(['rate_limited', 'queue_overflow', 'resource_exhausted']);

const lastGoodVariant = new Map(); // language -> index that worked

// A live caption can end in half a letter, which arrives as U+FFFD; drop those.
function cleanText(text) {
  return String(text || '').replace(/\uFFFD+/g, '').trim();
}

class SttStream extends EventEmitter {
  // log(event, data): optional sink for technical events (never transcript text).
  // freshPerUtterance: start a new session after an utterance that was not in
  // Latin letters. The service keeps writing in the script of what came before
  // (spoken English right after Malayalam came back in Malayalam letters, seen
  // on real calls); a new session judges the language afresh.
  // onAudio(seconds): told how much audio went to the service, a stretch at a time.
  constructor({ apiKey, language = 'auto', WebSocketImpl, label = '', log = null, onAudio = null, freshPerUtterance = false }) {
    super();
    this.apiKey = apiKey;
    this.language = language;
    this.label = label;
    this.log = typeof log === 'function' ? log : () => {};
    this.onAudio = typeof onAudio === 'function' ? onAudio : () => {};
    this.unreported = 0; // bytes of audio sent to the service and not yet reported
    this.freshPerUtterance = Boolean(freshPerUtterance);
    this.recent = []; // the last second of audio sent, kept for a session change
    this.stats = { chunks: 0, bytes: 0, sockets: 0, partials: 0, finals: 0, rotations: 0 };
    this.seenTypes = new Set();
    this.WebSocketImpl = WebSocketImpl || require('ws');
    this.variants = variantsFor(language);
    this.variantIndex = Math.min(lastGoodVariant.get(language) || 0, this.variants.length - 1);
    this.ws = null;
    this.ready = false;
    this.armed = false;
    this.dead = false;
    this.queue = [];
    this.retries = 0;
    this.lastDetail = ''; // the service's own words about the last problem
    this.idleTimer = null;
    this.retryTimer = null;
  }

  // Arm the stream. The socket itself opens when the first audio arrives.
  start() {
    if (this.dead) return;
    this.armed = true;
  }

  send(pcm) {
    if (!this.armed || this.dead || !pcm || !pcm.length) return;
    this.stats.chunks += 1;
    this.stats.bytes += pcm.length;
    const message = JSON.stringify({
      message_type: 'input_audio_chunk',
      audio_base_64: Buffer.from(pcm).toString('base64'),
      commit: false,
      sample_rate: SAMPLE_RATE,
    });
    if (this.ready && this.ws) {
      this.ws.send(message);
      this._sent(pcm.length);
      if (this.freshPerUtterance) {
        const now = Date.now();
        this.recent.push({ at: now, message, bytes: pcm.length });
        while (this.recent.length && now - this.recent[0].at > RECENT_MS) this.recent.shift();
      }
    } else {
      this.queue.push({ message, bytes: pcm.length });
      if (this.queue.length > MAX_QUEUE) this.queue.shift();
      if (!this.ws && !this.retryTimer) this._connect();
    }
    this._touchIdle();
  }

  // Audio that went out on the socket. What waited in the queue and was
  // dropped never reached the service and is not counted; what is sent a
  // second time after a session change is, because the service hears it twice.
  _sent(bytes) {
    this.unreported += bytes;
    if (this.unreported >= REPORT_BYTES) this._report();
  }

  _report() {
    if (!this.unreported) return;
    const seconds = this.unreported / (SAMPLE_RATE * 2);
    this.unreported = 0;
    try {
      this.onAudio(seconds);
    } catch { /* counting never gets in the way of a call */ }
  }

  // Close this session and open the next one now, while nobody is speaking.
  // The audio of the last moment is sent again, in case the next words had
  // already begun when the previous utterance was closed.
  _rotate() {
    this.stats.rotations += 1;
    this.log('rotate');
    const now = Date.now();
    const carry = this.recent.filter((entry) => now - entry.at <= CARRY_MS).map((entry) => ({ message: entry.message, bytes: entry.bytes }));
    this.recent = [];
    this._dropSocket();
    this.queue = carry;
    this._connect();
  }

  // Finish the current segment and close. Late 'final' events may still arrive
  // for a moment, then 'closed' fires.
  stop() {
    this.log('stop', { ...this.stats });
    this._report();
    this.armed = false;
    clearTimeout(this.idleTimer);
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.queue = [];
    const ws = this.ws;
    if (!ws) {
      this.emit('closed');
      return;
    }
    if (this.ready) {
      try {
        ws.send(JSON.stringify({
          message_type: 'input_audio_chunk', audio_base_64: '', commit: true, sample_rate: SAMPLE_RATE,
        }));
      } catch { /* socket already closing */ }
    }
    setTimeout(() => this._closeSocket(), this.ready ? 700 : 0);
  }

  _touchIdle() {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      // Nothing to transcribe for a while: drop the socket, reopen on demand.
      if (this.ws) {
        this.log('idle-close');
        this._closeSocket();
      }
    }, IDLE_CLOSE_MS);
    if (this.idleTimer.unref) this.idleTimer.unref();
  }

  _closeSocket() {
    this._report();
    const ws = this.ws;
    this.ws = null;
    this.ready = false;
    if (ws) {
      ws.removeAllListeners();
      ws.on('error', () => {});
      try { ws.close(); } catch { /* ignore */ }
    }
    if (!this.armed) this.emit('closed');
  }

  _fail(message) {
    if (this.dead) return;
    this.log('fatal', { message });
    this._report();
    this.dead = true;
    this.armed = false;
    clearTimeout(this.idleTimer);
    clearTimeout(this.retryTimer);
    this.queue = [];
    const ws = this.ws;
    this.ws = null;
    this.ready = false;
    if (ws) {
      ws.removeAllListeners();
      ws.on('error', () => {});
      try { ws.close(); } catch { /* ignore */ }
    }
    this.emit('fatal', message);
  }

  _nextVariantOrFail(detail) {
    if (this.variantIndex < this.variants.length - 1) {
      this.variantIndex += 1;
      this.log('next-variant', { variant: this.variantIndex, detail });
      this._dropSocket();
      this._connect();
      return;
    }
    this._fail(`ElevenLabs did not accept the transcription settings${detail ? ` (${detail})` : ''}.`);
  }

  _dropSocket() {
    this._report();
    const ws = this.ws;
    this.ws = null;
    this.ready = false;
    if (ws) {
      ws.removeAllListeners();
      ws.on('error', () => {});
      try { ws.close(); } catch { /* ignore */ }
    }
  }

  _retry(reason) {
    this._dropSocket();
    if (!this.armed || this.dead) return;
    this.retries += 1;
    if (this.retries > MAX_RETRIES) {
      const why = this.lastDetail ? ` ElevenLabs said: ${this.lastDetail}` : ' Check the internet connection.';
      this._fail(reason || `Could not keep a connection to ElevenLabs.${why}`);
      return;
    }
    const delay = Math.min(4000, 400 * 2 ** (this.retries - 1));
    this.log('retry', { attempt: this.retries, delayMs: delay, detail: this.lastDetail });
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      // Reconnect only if there is audio waiting; otherwise wait for speech.
      if (this.armed && this.queue.length) this._connect();
    }, delay);
    if (this.retryTimer.unref) this.retryTimer.unref();
  }

  _connect() {
    if (this.dead || this.ws) return;
    const variant = this.variants[this.variantIndex];
    const url = buildUrl(variant);
    this.stats.sockets += 1;
    this.log('connect', { variant: this.variantIndex, query: url.slice(url.indexOf('?') + 1) });
    let ws;
    try {
      ws = new this.WebSocketImpl(url, { headers: { 'xi-api-key': this.apiKey } });
    } catch (error) {
      this.log('socket-error', { message: String((error && error.message) || error).slice(0, 200) });
      this._retry();
      return;
    }
    this.ws = ws;

    ws.on('message', (raw) => {
      if (ws !== this.ws) return;
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      const type = msg.message_type;
      if (type === 'session_started') {
        this.ready = true;
        this.retries = 0;
        lastGoodVariant.set(this.language, this.variantIndex);
        this.log('ready', { variant: this.variantIndex, config: msg.config || null });
        this.emit('open', { model: variant.model_id, multilingual: Boolean(variant.multilang_mode) });
        for (const queued of this.queue) {
          ws.send(queued.message);
          this._sent(queued.bytes);
        }
        this.queue = [];
      } else if (type === 'partial_transcript') {
        this.stats.partials += 1;
        const text = cleanText(msg.text);
        if (text) this.emit('partial', text);
      } else if (type === 'committed_transcript') {
        this.stats.finals += 1;
        const text = cleanText(msg.text);
        if (text) this.emit('final', text);
        if (text && this.freshPerUtterance && this.armed && NOT_LATIN.test(text)) this._rotate();
      } else if (FATAL[type]) {
        this.log('message', { type });
        this._fail(FATAL[type]);
      } else if (BUSY.has(type)) {
        this.log('message', { type });
        this.emit('busy', type);
        this._retry('ElevenLabs is refusing more live transcription right now (rate limit).');
      } else if (/invalid|error|exceeded|insufficient|throttled|overflow/.test(String(type))) {
        const said = msg.error || msg.message || msg.detail || type;
        this.lastDetail = String(typeof said === 'string' ? said : JSON.stringify(said)).slice(0, 240);
        this.log('message', { type, detail: this.lastDetail, ready: this.ready });
        if (!this.ready) {
          // Refused before the session began: the settings were not accepted.
          this._nextVariantOrFail(this.lastDetail);
        } else {
          // Session limits, a silent stretch, a transient fault: close quietly;
          // the next audio opens a fresh session.
          this._retry();
        }
      } else if (type && !this.seenTypes.has(type)) {
        // Something this client does not use (timestamps and the like): note the type once.
        this.seenTypes.add(type);
        this.log('message', { type, keys: Object.keys(msg).slice(0, 12) });
      }
    });

    ws.on('unexpected-response', (_req, res) => {
      if (ws !== this.ws) return;
      const status = res && res.statusCode;
      const decide = (body) => {
        if (ws !== this.ws) return;
        if (body) this.lastDetail = body.replace(/\s+/g, ' ').slice(0, 240);
        this.log('http', { status, detail: this.lastDetail });
        if (status === 401 || status === 403) this._fail(FATAL.auth_error);
        else if (status === 400 || status === 404 || status === 422) {
          this._nextVariantOrFail(this.lastDetail || `HTTP ${status}`);
        } else if (status === 429) {
          this.emit('busy', 'rate_limited');
          this._retry('ElevenLabs is refusing more live transcription right now (rate limit).');
        } else this._retry();
      };
      if (res && typeof res.on === 'function') {
        let body = '';
        res.on('data', (chunk) => { if (body.length < 600) body += chunk; });
        res.on('end', () => decide(body));
        res.on('error', () => decide(body));
      } else {
        decide('');
      }
    });

    ws.on('error', (error) => {
      if (ws !== this.ws) return;
      this.log('socket-error', { message: String((error && error.message) || error).slice(0, 200) });
      this._retry();
    });

    ws.on('close', (code) => {
      if (ws !== this.ws) return;
      const wasReady = this.ready;
      this.log('close', { code: code || null, wasReady });
      this.ws = null;
      this.ready = false;
      // A clean close after a working session is normal (silence, time limit).
      if (!wasReady) this._retry();
    });
  }
}

// Speech-to-text keys can be checked without opening a socket.
async function testElevenLabsKey({ apiKey, fetchImpl = globalThis.fetch }) {
  let response;
  try {
    response = await fetchImpl('https://api.elevenlabs.io/v1/user', { headers: { 'xi-api-key': apiKey } });
  } catch {
    throw new Error('Could not reach ElevenLabs. Check the internet connection.');
  }
  if (response.status === 401 || response.status === 403) {
    // Restricted keys cannot read the user record; that is not proof the key is bad.
    let detail = '';
    try {
      const body = await response.json();
      detail = JSON.stringify(body.detail || body);
    } catch { /* ignore */ }
    if (/missing_permissions|permission/i.test(detail)) return true;
    throw new Error(FATAL.auth_error);
  }
  if (!response.ok) throw new Error(`ElevenLabs returned an error (${response.status}).`);
  return true;
}

// What the ElevenLabs account says about its plan: how much of this period's
// allowance is used. It covers everything done on the account, on any Mac and
// in any app, not Koode alone. A key limited to transcription may not read it.
async function readElevenLabsPlan({ apiKey, fetchImpl = globalThis.fetch }) {
  let response;
  try {
    response = await fetchImpl('https://api.elevenlabs.io/v1/user/subscription', { headers: { 'xi-api-key': apiKey } });
  } catch {
    throw new Error('Could not reach ElevenLabs. Check the internet connection.');
  }
  if (response.status === 401 || response.status === 403) {
    let detail = '';
    try {
      detail = JSON.stringify(await response.json());
    } catch { /* ignore */ }
    if (/missing_permissions|permission/i.test(detail)) {
      throw new Error('This key may transcribe, but it is not allowed to read the account. The usage page shows what it would have.');
    }
    throw new Error(FATAL.auth_error);
  }
  if (!response.ok) throw new Error(`ElevenLabs returned an error (${response.status}).`);
  const body = await response.json();
  const number = (value) => (value !== null && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null);
  const reset = number(body.next_character_count_reset_unix);
  const extra = body.current_overage ? number(body.current_overage.amount) : null;
  return {
    tier: String(body.tier || ''),
    status: String(body.status || ''),
    used: number(body.character_count),
    limit: number(body.character_limit),
    resetAt: reset ? reset * 1000 : null,
    overage: extra ? { amount: extra, currency: String(body.current_overage.currency || body.currency || 'usd').toUpperCase() } : null,
  };
}

module.exports = { SttStream, variantsFor, buildUrl, testElevenLabsKey, readElevenLabsPlan, SAMPLE_RATE };
