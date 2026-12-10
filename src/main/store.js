'use strict';

// Local persistence. Everything lives in one folder on this computer:
//   settings.json   app settings
//   secrets.json    API keys (encrypted with the OS keychain when available)
//   modes.json      modes and the list of their reference files
//   files/<id>.txt  extracted text of each reference file
//   sessions/       one JSON file per session + index.json
// When people sign in (device.js), each account has such a folder of its own;
// the API keys stay with the Mac, in the folder given as `keysDir`.
// This module has no Electron dependency so that it can be tested with plain Node.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DEFAULT_SETTINGS, STARTER_MODES, GENERAL_MODE_ID, ACCOUNT_SETTINGS } = require('./defaults');

function newId(prefix = '') {
  return prefix + Date.now().toString(36) + crypto.randomBytes(4).toString('hex');
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(file, value) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}

class Store {
  constructor(baseDir, cipher = {}, { keysDir = baseDir } = {}) {
    this.baseDir = baseDir;
    this.cipher = cipher; // { encrypt(string) -> Buffer, decrypt(Buffer) -> string } or {}
    // Told when the user removes something for good: onRemove('session' | 'mode', id).
    // The backup needs to know, so that it does not bring the thing back.
    this.onRemove = null;
    this.filesDir = path.join(baseDir, 'files');
    this.sessionsDir = path.join(baseDir, 'sessions');
    this.trashDir = path.join(this.sessionsDir, 'trash');
    for (const dir of [baseDir, this.filesDir, this.sessionsDir, this.trashDir]) {
      fs.mkdirSync(dir, { recursive: true });
    }
    this.settingsFile = path.join(baseDir, 'settings.json');
    this.secretsFile = path.join(keysDir, 'secrets.json');
    this.modesFile = path.join(baseDir, 'modes.json');
    this.indexFile = path.join(this.sessionsDir, 'index.json');

    this.settings = { ...DEFAULT_SETTINGS, ...readJson(this.settingsFile, {}) };
    this.modes = readJson(this.modesFile, null);
    if (!Array.isArray(this.modes) || this.modes.length === 0) {
      this.modes = STARTER_MODES.map((m) => ({ files: [], ...m }));
      this._saveModes();
    }
    if (!this.modes.some((m) => m.id === GENERAL_MODE_ID)) {
      this.modes.unshift({ files: [], ...STARTER_MODES[0] });
      this._saveModes();
    }
    if (!this.modes.some((m) => m.id === this.settings.activeModeId)) {
      this.settings.activeModeId = GENERAL_MODE_ID;
      this.settings.focusFileId = null;
    }
    this.index = readJson(this.indexFile, null);
    if (!Array.isArray(this.index)) this._rebuildIndex();
  }

  // ---- settings -----------------------------------------------------------

  getSettings() {
    return { ...this.settings };
  }

  setSettings(patch) {
    // When one of the settings that follow the person from Mac to Mac changes,
    // the moment is noted: the newer set wins where two Macs differ.
    const followed = ACCOUNT_SETTINGS.some((name) => (
      Object.prototype.hasOwnProperty.call(patch, name) && JSON.stringify(patch[name]) !== JSON.stringify(this.settings[name])
    ));
    this.settings = { ...this.settings, ...patch };
    if (followed && !Object.prototype.hasOwnProperty.call(patch, 'changedAt')) this.settings.changedAt = Date.now();
    writeJsonAtomic(this.settingsFile, this.settings);
    return this.getSettings();
  }

  // The settings that follow the person, as they are backed up, and the same
  // taken back in from a backup (with the moment they were last changed).
  accountSettings() {
    const values = {};
    for (const name of ACCOUNT_SETTINGS) {
      if (this.settings[name] !== undefined) values[name] = this.settings[name];
    }
    return { changedAt: Number(this.settings.changedAt) || 0, values };
  }

  putAccountSettings({ changedAt = 0, values = {} } = {}) {
    const patch = { changedAt: Number(changedAt) || 0 };
    for (const name of ACCOUNT_SETTINGS) {
      if (values && values[name] !== undefined && typeof values[name] === typeof DEFAULT_SETTINGS[name]) patch[name] = values[name];
    }
    return this.setSettings(patch);
  }

  // ---- API keys -----------------------------------------------------------

  _readSecrets() {
    return readJson(this.secretsFile, {});
  }

  getKeys() {
    const raw = this._readSecrets();
    const out = { anthropic: '', elevenlabs: '' };
    for (const name of Object.keys(out)) {
      const entry = raw[name];
      if (!entry || !entry.value) continue;
      try {
        out[name] = entry.enc && this.cipher.decrypt
          ? this.cipher.decrypt(Buffer.from(entry.value, 'base64'))
          : entry.enc ? '' : entry.value;
      } catch {
        out[name] = '';
      }
    }
    return out;
  }

  setKeys(patch) {
    const raw = this._readSecrets();
    for (const name of ['anthropic', 'elevenlabs']) {
      if (!Object.prototype.hasOwnProperty.call(patch, name)) continue;
      const value = String(patch[name] || '').trim();
      if (!value) {
        delete raw[name];
      } else if (this.cipher.encrypt) {
        raw[name] = { enc: true, value: this.cipher.encrypt(value).toString('base64') };
      } else {
        raw[name] = { enc: false, value };
      }
    }
    writeJsonAtomic(this.secretsFile, raw);
    return this.hasKeys();
  }

  hasKeys() {
    const keys = this.getKeys();
    return { anthropic: Boolean(keys.anthropic), elevenlabs: Boolean(keys.elevenlabs) };
  }

  // True when keys are saved but cannot be read back: the system keychain
  // refused to unlock them (for instance its question was answered "Deny").
  keysLocked() {
    const raw = this._readSecrets();
    const keys = this.getKeys();
    return ['anthropic', 'elevenlabs'].some((name) => Boolean(raw[name] && raw[name].enc && raw[name].value && !keys[name]));
  }

  // ---- modes --------------------------------------------------------------

  _saveModes() {
    writeJsonAtomic(this.modesFile, this.modes);
  }

  listModes() {
    return this.modes.map((m) => ({ ...m, files: [...(m.files || [])] }));
  }

  getMode(id) {
    const mode = this.modes.find((m) => m.id === id);
    return mode ? { ...mode, files: [...(mode.files || [])] } : null;
  }

  saveMode(input) {
    const name = String(input.name || '').trim() || 'Untitled mode';
    const context = String(input.context || '');
    let mode = input.id ? this.modes.find((m) => m.id === input.id) : null;
    if (mode) {
      if (!mode.locked) mode.name = name;
      mode.context = mode.locked ? '' : context;
    } else {
      mode = { id: newId('mode-'), name, context, files: [] };
      this.modes.push(mode);
    }
    mode.updatedAt = Date.now();
    this._saveModes();
    return this.getMode(mode.id);
  }

  deleteMode(id) {
    const mode = this.modes.find((m) => m.id === id);
    if (!mode || mode.locked) return false;
    for (const file of mode.files || []) this._deleteFileText(file.id);
    this.modes = this.modes.filter((m) => m.id !== id);
    this._saveModes();
    if (this.settings.activeModeId === id) {
      this.setSettings({ activeModeId: GENERAL_MODE_ID, focusFileId: null });
    }
    if (this.onRemove) this.onRemove('mode', id);
    return true;
  }

  addModeFile(modeId, { name, size, text }) {
    const mode = this.modes.find((m) => m.id === modeId);
    if (!mode) throw new Error('Mode not found');
    const id = newId('file-');
    fs.writeFileSync(path.join(this.filesDir, `${id}.txt`), text, 'utf8');
    const meta = {
      id,
      name,
      ext: path.extname(name).replace('.', '').toLowerCase(),
      size: size || Buffer.byteLength(text),
      chars: text.length,
      addedAt: Date.now(),
    };
    mode.files = [...(mode.files || []), meta];
    mode.updatedAt = Date.now();
    this._saveModes();
    return meta;
  }

  removeModeFile(modeId, fileId) {
    const mode = this.modes.find((m) => m.id === modeId);
    if (!mode) return false;
    mode.files = (mode.files || []).filter((f) => f.id !== fileId);
    mode.updatedAt = Date.now();
    this._deleteFileText(fileId);
    this._saveModes();
    if (this.settings.focusFileId === fileId) this.setSettings({ focusFileId: null });
    return true;
  }

  // A mode as one object, with the text of its files: what an installed copy
  // of Koode takes along to another Mac (see preset.js), and what is backed up
  // (backup.js). updatedAt is when it was last changed by hand, on any Mac.
  exportMode(id) {
    const mode = this.getMode(id);
    if (!mode) return null;
    return {
      id: mode.id,
      name: mode.name,
      context: mode.context || '',
      updatedAt: Number(mode.updatedAt) || 0,
      files: mode.files.map((file) => ({ ...file, text: this.getFileText(file.id) })),
    };
  }

  // Takes in a mode made by exportMode. A mode with the same id is replaced,
  // files and all; other modes are left alone.
  putMode(input) {
    const id = String(input.id || '');
    if (!id) throw new Error('Mode has no id');
    let mode = this.modes.find((m) => m.id === id);
    if (mode) {
      for (const file of mode.files || []) this._deleteFileText(file.id);
    } else {
      mode = { id, name: '', context: '', files: [] };
      this.modes.push(mode);
    }
    if (!mode.locked) {
      mode.name = String(input.name || '').trim() || 'Untitled mode';
      mode.context = String(input.context || '');
    }
    // Taking a mode in is not changing it: it keeps the time it came with.
    mode.updatedAt = Number(input.updatedAt) || 0;
    mode.files = [];
    for (const file of Array.isArray(input.files) ? input.files : []) {
      const text = String(file.text || '');
      const name = String(file.name || 'file');
      const fileId = /^[\w-]{1,80}$/.test(String(file.id || '')) ? String(file.id) : newId('file-');
      fs.writeFileSync(path.join(this.filesDir, `${fileId}.txt`), text, 'utf8');
      mode.files.push({
        id: fileId,
        name,
        ext: path.extname(name).replace('.', '').toLowerCase(),
        size: Number(file.size) || Buffer.byteLength(text),
        chars: text.length,
        addedAt: Number(file.addedAt) || Date.now(),
      });
    }
    this._saveModes();
    const focus = this.settings.focusFileId;
    if (focus && !this.modes.some((m) => (m.files || []).some((f) => f.id === focus))) this.setSettings({ focusFileId: null });
    return this.getMode(id);
  }

  getFileText(fileId) {
    try {
      return fs.readFileSync(path.join(this.filesDir, `${path.basename(fileId)}.txt`), 'utf8');
    } catch {
      return '';
    }
  }

  _deleteFileText(fileId) {
    try {
      fs.unlinkSync(path.join(this.filesDir, `${path.basename(fileId)}.txt`));
    } catch { /* already gone */ }
  }

  // ---- sessions -----------------------------------------------------------

  _sessionFile(id) {
    return path.join(this.sessionsDir, `${path.basename(id)}.json`);
  }

  _meta(session) {
    return {
      id: session.id,
      startedAt: session.startedAt,
      endedAt: session.endedAt || null,
      durationSec: session.durationSec || 0,
      title: session.title || 'Untitled session',
      lines: (session.transcript || []).length,
      modeName: session.modeName || '',
    };
  }

  _rebuildIndex() {
    const metas = [];
    for (const name of fs.readdirSync(this.sessionsDir)) {
      if (!name.endsWith('.json') || name === 'index.json') continue;
      const session = readJson(path.join(this.sessionsDir, name), null);
      if (session && session.id) metas.push(this._meta(session));
    }
    this.index = metas;
    this._saveIndex();
  }

  _saveIndex() {
    this.index.sort((a, b) => b.startedAt - a.startedAt);
    writeJsonAtomic(this.indexFile, this.index);
  }

  createSession({ modeId, modeName }) {
    const session = {
      id: newId('s-'),
      startedAt: Date.now(),
      endedAt: null,
      durationSec: 0,
      title: '',
      summary: '',
      modeId: modeId || GENERAL_MODE_ID,
      modeName: modeName || 'General',
      transcript: [],
      chat: [],
    };
    this.saveSession(session);
    return session;
  }

  saveSession(session) {
    session.updatedAt = Date.now();
    writeJsonAtomic(this._sessionFile(session.id), session);
    const meta = this._meta(session);
    const at = this.index.findIndex((m) => m.id === session.id);
    if (at >= 0) this.index[at] = meta;
    else this.index.push(meta);
    this._saveIndex();
    return meta;
  }

  getSession(id) {
    return readJson(this._sessionFile(id), null);
  }

  listSessions({ query = '', limit = 30, offset = 0 } = {}) {
    const q = query.trim().toLowerCase();
    let items = this.index;
    if (q) {
      items = items.filter((meta) => {
        if (meta.title.toLowerCase().includes(q)) return true;
        if (q.length < 3) return false;
        const session = this.getSession(meta.id);
        if (!session) return false;
        if ((session.summary || '').toLowerCase().includes(q)) return true;
        return (session.transcript || []).some((line) => line.text.toLowerCase().includes(q));
      });
    }
    return { total: items.length, items: items.slice(offset, offset + limit) };
  }

  trashSession(id) {
    const from = this._sessionFile(id);
    if (!fs.existsSync(from)) return false;
    fs.renameSync(from, path.join(this.trashDir, path.basename(from)));
    this.index = this.index.filter((m) => m.id !== id);
    this._saveIndex();
    if (this.onRemove) this.onRemove('session', id);
    return true;
  }

  // Where a session is kept, for the backup, which sends the file as it is.
  sessionPath(id) {
    return this._sessionFile(id);
  }

  listSessionIds() {
    return this.index.map((meta) => meta.id);
  }

  // Takes in a session exactly as it was saved on another Mac (the bytes of
  // its file). Returns its entry in the list, or null when it is not a session.
  importSession(buffer) {
    let session;
    try {
      session = JSON.parse(Buffer.from(buffer).toString('utf8'));
    } catch {
      return null;
    }
    if (!session || !/^[\w-]{1,80}$/.test(String(session.id || '')) || !Array.isArray(session.transcript) || !Number.isFinite(session.startedAt)) return null;
    const file = this._sessionFile(session.id);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, Buffer.from(buffer));
    fs.renameSync(tmp, file);
    const meta = this._meta(session);
    const at = this.index.findIndex((m) => m.id === session.id);
    if (at >= 0) this.index[at] = meta;
    else this.index.push(meta);
    this._saveIndex();
    return meta;
  }
}

module.exports = { Store, newId };
