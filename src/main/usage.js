'use strict';

// How much of the two services Koode has used on this Mac, and what that cost.
//
// Every request to Claude reports its token counts, and every stretch of audio
// sent to ElevenLabs its length. Both are added up here, one bucket a day, and
// kept in usage.json in the data folder. Each addition is priced as it is made
// (prices.js), so a later change of price does not rewrite the past.
//
// The ledger knows this Mac only. A copy of Koode on another Mac that runs on
// the same keys keeps its own count; what an account was charged in all is on
// the service's own page.
//
// No Electron here, so that it can be tested with plain Node.

const fs = require('node:fs');
const path = require('node:path');
const { claudeCost, audioCost } = require('./prices');

// What Claude is asked for: an answer, the notes of a call, the rewriting of a
// transcript line into the right script, or the check of a key.
const KINDS = ['ask', 'summary', 'repair', 'test'];
const SOURCES = ['me', 'them'];
// Audio goes out as 16 kHz, 16-bit, one channel (stt.js).
const AUDIO_BYTES_PER_SECOND = 16000 * 2;

const pad = (n) => String(n).padStart(2, '0');

// The day a moment falls on, by this Mac's clock.
function dayKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function emptyTotals() {
  return {
    usd: 0,
    claude: { usd: 0, calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, unpriced: 0, kinds: {}, models: {} },
    audio: { usd: 0, seconds: 0, me: 0, them: 0 },
  };
}

function addDay(totals, day) {
  for (const [model, kinds] of Object.entries((day && day.claude) || {})) {
    for (const [kind, c] of Object.entries(kinds)) {
      const into = totals.claude;
      const byKind = into.kinds[kind] || (into.kinds[kind] = { usd: 0, calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
      const byModel = into.models[model] || (into.models[model] = { usd: 0, calls: 0 });
      for (const field of ['usd', 'calls', 'input', 'output', 'cacheRead', 'cacheWrite']) {
        into[field] += c[field] || 0;
        byKind[field] += c[field] || 0;
      }
      into.unpriced += c.unpriced || 0;
      byModel.usd += c.usd || 0;
      byModel.calls += c.calls || 0;
    }
  }
  const audio = (day && day.audio) || {};
  for (const source of SOURCES) {
    totals.audio[source] += audio[source] || 0;
    totals.audio.seconds += audio[source] || 0;
  }
  totals.audio.usd += audio.usd || 0;
  totals.usd = totals.claude.usd + totals.audio.usd;
  return totals;
}

class UsageLedger {
  // onChange() is called, at most once per saveDelay, after something was added.
  constructor(file, { now = Date.now, onChange = () => {}, saveDelay = 1500 } = {}) {
    this.file = file;
    this.now = now;
    this.onChange = onChange;
    this.saveDelay = saveDelay;
    this.timer = null;
    this.dirty = false;
    this.isNew = true; // nothing was kept before this run
    this.data = { v: 1, since: null, imported: null, days: {} };
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (saved && saved.v === 1 && saved.days && typeof saved.days === 'object') {
        this.data = { v: 1, since: saved.since || null, imported: saved.imported || null, days: saved.days };
        this.isNew = false;
      }
    } catch { /* no file yet, or one that cannot be read: start counting afresh */ }
  }

  _day(at) {
    const key = dayKey(at);
    return this.data.days[key] || (this.data.days[key] = { claude: {}, audio: { me: 0, them: 0, usd: 0 } });
  }

  _touch(at) {
    const iso = new Date(at).toISOString();
    if (!this.data.since || iso < this.data.since) this.data.since = iso;
    this.dirty = true;
    if (this.timer || this.saveDelay < 0) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush();
      try {
        this.onChange();
      } catch { /* a listener's trouble is not the ledger's */ }
    }, this.saveDelay);
    if (this.timer.unref) this.timer.unref();
  }

  // One request to Claude. `usage` is the object the API sends with its answer.
  addClaude({ kind = 'ask', model, usage, at = this.now() } = {}) {
    if (!usage || typeof usage !== 'object') return;
    const { usd, tokens } = claudeCost(model, usage);
    const name = String(model || 'unknown');
    const models = this._day(at).claude;
    const kinds = models[name] || (models[name] = {});
    const key = KINDS.includes(kind) ? kind : 'ask';
    const c = kinds[key] || (kinds[key] = { calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, usd: 0, unpriced: 0 });
    c.calls += 1;
    c.input += tokens.input;
    c.output += tokens.output;
    c.cacheRead += tokens.cacheRead;
    c.cacheWrite += tokens.cacheWrite5m + tokens.cacheWrite1h;
    if (usd === null) c.unpriced += 1;
    else c.usd += usd;
    this._touch(at);
  }

  // Audio sent to ElevenLabs for one side of a call.
  addAudio({ source = 'me', seconds, at = this.now() } = {}) {
    const length = Number(seconds);
    if (!Number.isFinite(length) || length <= 0) return;
    const audio = this._day(at).audio;
    const side = SOURCES.includes(source) ? source : 'me';
    audio[side] = (audio[side] || 0) + length;
    audio.usd = (audio.usd || 0) + audioCost(length);
    this._touch(at);
  }

  // Today, this month and everything, as of `at`.
  summary(at = this.now()) {
    const today = dayKey(at);
    const month = today.slice(0, 7);
    const periods = { today: emptyTotals(), month: emptyTotals(), all: emptyTotals() };
    for (const [key, day] of Object.entries(this.data.days)) {
      addDay(periods.all, day);
      if (key.startsWith(month)) addDay(periods.month, day);
      if (key === today) addDay(periods.today, day);
    }
    return { since: this.data.since, imported: this.data.imported, periods };
  }

  // Koode's diagnostics log already noted token counts and audio sizes before
  // this ledger existed. A new ledger takes in what the log still holds, so
  // that it does not start from nothing. Only a question names its model in
  // the log; the notes of a call are taken to be by the model of the last
  // question before them, and `model`, the one in use now, stands in until
  // the log names one. Rewritten transcript lines are not in the log with
  // their counts and stay out.
  importLog(text, { model } = {}) {
    let asked = model;
    let claude = 0;
    let audio = 0;
    let from = null;
    let to = null;
    // A line that is there twice (a log that was copied, or put aside twice) is
    // one event, counted once.
    const counted = new Set();
    const seen = (at) => {
      const iso = new Date(at).toISOString();
      if (!from || iso < from) from = iso;
      if (!to || iso > to) to = iso;
    };
    for (const line of String(text || '').split('\n')) {
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      const at = entry && Date.parse(entry.t);
      if (!Number.isFinite(at)) continue;
      if (entry.event === 'ask' && entry.model) {
        asked = entry.model;
        continue;
      }
      if (counted.has(line)) continue;
      if ((entry.event === 'ask:done' || entry.event === 'summary:done') && entry.usage) {
        counted.add(line);
        this.addClaude({ kind: entry.event === 'ask:done' ? 'ask' : 'summary', model: asked, usage: entry.usage, at });
        claude += 1;
        seen(at);
      } else if (entry.event === 'stt:stop' && entry.bytes > 0) {
        counted.add(line);
        this.addAudio({ source: entry.source, seconds: entry.bytes / AUDIO_BYTES_PER_SECOND, at });
        audio += 1;
        seen(at);
      }
    }
    if (claude || audio) {
      this.data.imported = { from, to, claude, audio };
      this.dirty = true;
    }
    return { claude, audio, from, to };
  }

  // Writes the ledger now. Called before the app quits.
  flush() {
    if (!this.dirty) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const draft = `${this.file}.tmp`;
      fs.writeFileSync(draft, JSON.stringify(this.data));
      fs.renameSync(draft, this.file);
      this.dirty = false;
    } catch { /* counting must never get in the way of a call */ }
  }
}

module.exports = { UsageLedger, dayKey, AUDIO_BYTES_PER_SECOND, KINDS };
