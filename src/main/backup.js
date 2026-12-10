'use strict';

// Keeps a person's Koode data in a folder of their own Google Drive, and
// brings it back on any Mac they sign in on.
//
//   Koode App Data/
//     Read me.txt
//     Settings.json           the settings that follow the person
//     Removed.json            what the person removed, so that it stays removed
//     Sessions/<when> <title>.json    one file a session: transcript, chat, notes
//     Modes/<name>.json               one file a mode, with the text of its files
//     Usage/<this Mac>.json           what was used on each Mac (usage.js)
//
// API keys are never part of it. Nothing here reads them: they are in the
// Mac's own keychain-backed file (store.js, device.js) and stay there.
//
// How the two sides are kept alike. For every item Koode remembers how it
// looked here and in Drive when the two last agreed. Whichever side has
// changed since is copied over the other; when both have, the one changed
// last wins. An item on one side only is copied to the other. Nothing is ever
// removed because it is missing: only what the person removed in Koode is
// removed elsewhere, and that is written down (Removed.json). So a folder
// emptied by mistake in Drive is simply filled again, and a file lost on the
// Mac comes back.
//
// No Electron here, so that it can be tested with plain Node.

const fs = require('node:fs');
const path = require('node:path');
const { md5, FOLDER_TYPE } = require('./drive');

const ROOT_NAME = 'Koode App Data';
const FOLDER_NAMES = { session: 'Sessions', mode: 'Modes', usage: 'Usage' };
const ALL = "appProperties has { key='koode' and value='1' } and trashed = false";
const KEEP_REMOVALS_MS = 400 * 24 * 3600 * 1000;
const README = [
  'This folder is kept by Koode, the call companion on your Mac.',
  '',
  'It holds a copy of your sessions (transcripts, questions and answers, notes), your modes',
  'with their reference files, your settings, and the count of what was used. Koode brings',
  'all of it back when you sign in with this Google account on a Mac.',
  '',
  'Your API keys are not here, and never will be.',
  '',
  'Please leave the files as they are. To remove a session or a mode, remove it in Koode:',
  'it then goes to the bin here too.',
  '',
].join('\n');

const pad = (n) => String(n).padStart(2, '0');

// A file name a person can read, from words that may hold anything.
function fileName(words, ext = '.json') {
  const clean = String(words).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100).trim();
  return `${clean || 'Untitled'}${ext}`;
}

function whenName(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}`;
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

class Backup {
  // store: the signed-in account's Store. drive: a Drive for that account.
  // dir: the account's data folder (the memory of the last agreement, and the
  //   usage counts of the person's other Macs, are kept in it).
  // device: { id, name } of this Mac. usageFile: this Mac's usage count.
  // isBusy(): true while a call is being listened to; nothing is sent then.
  constructor({ store, drive, dir, device, usageFile = null, isBusy = () => false, now = Date.now, log = () => {} }) {
    this.store = store;
    this.drive = drive;
    this.dir = dir;
    this.device = device;
    this.usageFile = usageFile;
    this.isBusy = isBusy;
    this.now = now;
    this.log = log;
    this.stateFile = path.join(dir, 'backup.json');
    this.othersDir = path.join(dir, 'usage-other-macs');
    const saved = readJson(this.stateFile, null);
    this.state = saved && saved.v === 1 ? saved : { v: 1 };
    for (const name of ['folders', 'items', 'removed', 'others']) {
      if (!this.state[name] || typeof this.state[name] !== 'object') this.state[name] = {};
    }
    this.running = null;
    this.following = false;
  }

  _save() {
    try {
      const draft = `${this.stateFile}.${process.pid}.tmp`;
      fs.writeFileSync(draft, JSON.stringify(this.state));
      fs.renameSync(draft, this.stateFile);
    } catch { /* remembered again at the next run */ }
  }

  // The person removed a session or a mode in Koode. It is written down, so
  // that the next run removes it from Drive, and other Macs follow.
  forget(kind, id) {
    if (this.following) return; // a removal made elsewhere and only followed here is already written down
    this.state.removed[`${kind}/${id}`] = this.now();
    this._save();
  }

  status() {
    const keys = Object.keys(this.state.items);
    return {
      running: Boolean(this.running),
      lastAt: this.state.lastAt || null,
      error: this.state.lastError || null,
      sessions: keys.filter((key) => key.startsWith('session/')).length,
      modes: keys.filter((key) => key.startsWith('mode/')).length,
      folderId: this.state.root || null,
    };
  }

  // The usage counts of the person's other Macs, as last fetched:
  // [{ id, name, file }].
  otherMacs() {
    return Object.entries(this.state.others)
      .map(([id, other]) => ({ id, name: other.name || 'Another Mac', file: path.join(this.othersDir, `${path.basename(id)}.json`) }))
      .filter((other) => fs.existsSync(other.file));
  }

  // One run. Resolves to a count of what was done; a second call while one is
  // going on gets the same answer.
  sync() {
    if (!this.running) {
      this.running = this._sync().finally(() => {
        this.running = null;
      });
    }
    return this.running;
  }

  async _sync() {
    const report = { ok: true, at: this.now(), sent: 0, fetched: 0, removedHere: 0, removedThere: 0, skipped: 0 };
    if (this.isBusy()) return { ...report, ok: false, waiting: true };
    try {
      await this._run(report);
      this.state.lastAt = report.at;
      delete this.state.lastError;
    } catch (error) {
      report.ok = false;
      report.code = (error && error.code) || 'error';
      report.message = String((error && error.message) || error).slice(0, 300);
      this.state.lastError = { code: report.code, message: report.message, at: report.at };
    }
    this._save();
    this.log('backup', {
      ok: report.ok, code: report.code || null, sent: report.sent, fetched: report.fetched, removedHere: report.removedHere,
      removedThere: report.removedThere, skipped: report.skipped, ms: this.now() - report.at,
    });
    return report;
  }

  // ---- what is here ------------------------------------------------------------

  _local() {
    const items = new Map();
    const known = this.state.items;
    const metas = new Map(this.store.listSessions({ limit: Infinity }).items.map((meta) => [meta.id, meta]));
    for (const id of this.store.listSessionIds()) {
      const key = `session/${id}`;
      const file = this.store.sessionPath(id);
      let stat;
      try {
        stat = fs.statSync(file);
      } catch {
        continue;
      }
      const meta = metas.get(id) || {};
      const before = known[key];
      const same = before && before.mtime === stat.mtimeMs && before.size === stat.size;
      const item = {
        name: fileName(`${whenName(meta.startedAt || stat.mtimeMs)} ${meta.title || 'Untitled session'}`),
        folder: 'session',
        mtime: stat.mtimeMs,
        size: stat.size,
        read: () => fs.readFileSync(file),
        at: () => {
          const record = readJson(file, {});
          return Number(record.updatedAt) || Number(record.endedAt) || Number(record.startedAt) || 0;
        },
      };
      // A file that looks untouched is not read again just to learn that.
      item.md5 = same ? before.local : md5(item.read());
      items.set(key, item);
    }
    for (const mode of this.store.listModes()) {
      const content = Buffer.from(JSON.stringify(this.store.exportMode(mode.id)), 'utf8');
      items.set(`mode/${mode.id}`, {
        name: fileName(mode.name), folder: 'mode', md5: md5(content), read: () => content, at: () => Number(mode.updatedAt) || 0,
      });
    }
    const settings = this.store.accountSettings();
    const settingsContent = Buffer.from(JSON.stringify(settings, null, 2), 'utf8');
    items.set('settings/account', { name: 'Settings.json', folder: null, md5: md5(settingsContent), read: () => settingsContent, at: () => settings.changedAt });
    if (this.usageFile && fs.existsSync(this.usageFile)) {
      const content = fs.readFileSync(this.usageFile);
      items.set(`usage/${this.device.id}`, { name: fileName(this.device.name || 'This Mac'), folder: 'usage', md5: md5(content), read: () => content, at: () => this.now() });
    }
    return items;
  }

  // Puts what came from Drive in its place here. Returns how the item now
  // looks here ({ md5, mtime?, size? }), or null when it could not be taken.
  _take(key, content) {
    const [kind, id] = [key.slice(0, key.indexOf('/')), key.slice(key.indexOf('/') + 1)];
    if (kind === 'session') {
      const meta = this.store.importSession(content);
      if (!meta || meta.id !== id) return null;
      const stat = fs.statSync(this.store.sessionPath(id));
      return { md5: md5(content), mtime: stat.mtimeMs, size: stat.size };
    }
    let value;
    try {
      value = JSON.parse(content.toString('utf8'));
    } catch {
      return null;
    }
    if (kind === 'mode') {
      if (!value || value.id !== id) return null;
      this.store.putMode(value);
      return { md5: md5(Buffer.from(JSON.stringify(this.store.exportMode(id)), 'utf8')) };
    }
    if (kind === 'settings') {
      if (!value || typeof value.values !== 'object') return null;
      this.store.putAccountSettings(value);
      return { md5: md5(Buffer.from(JSON.stringify(this.store.accountSettings(), null, 2), 'utf8')) };
    }
    return null;
  }

  _dropHere(key) {
    const [kind, id] = [key.slice(0, key.indexOf('/')), key.slice(key.indexOf('/') + 1)];
    this.following = true;
    try {
      if (kind === 'session') return this.store.trashSession(id);
      if (kind === 'mode') return this.store.deleteMode(id);
      return false;
    } finally {
      this.following = false;
    }
  }

  // ---- one run -------------------------------------------------------------------

  async _run(report) {
    const { drive, state } = this;
    const listed = await drive.list(ALL);
    const kindOf = (file) => (file.appProperties || {}).kind || '';

    // The folder. If the one Koode remembers is no longer there (removed or
    // binned in Drive), this is a new beginning: nothing is taken as agreed,
    // and so everything here goes up again.
    const roots = listed.filter((file) => kindOf(file) === 'root' && file.mimeType === FOLDER_TYPE);
    let root = roots.find((file) => file.id === state.root) || null;
    if (state.root && !root) {
      state.items = {};
      state.folders = {};
      state.others = {};
      delete state.root;
    }
    if (!root) root = roots[0] || await drive.createFolder({ name: ROOT_NAME, appProperties: { koode: '1', kind: 'root' } });
    state.root = root.id;
    for (const [kind, name] of Object.entries(FOLDER_NAMES)) {
      const found = listed.find((file) => kindOf(file) === 'folder' && file.appProperties.k === kind && (file.parents || []).includes(root.id));
      const folder = found || await drive.createFolder({ name, parent: root.id, appProperties: { koode: '1', kind: 'folder', k: kind } });
      state.folders[kind] = folder.id;
    }
    if (!listed.some((file) => kindOf(file) === 'readme')) {
      await drive.upload({ name: 'Read me.txt', parent: root.id, appProperties: { koode: '1', kind: 'readme' }, content: README, mimeType: 'text/plain' });
    }

    // What is in Drive, by item. Should two files stand for one item (two Macs
    // made it in the same moment), the newer stays and the other goes to the bin.
    const remote = new Map();
    for (const file of listed.filter((entry) => kindOf(entry) === 'item' && entry.appProperties.k && entry.md5Checksum)) {
      const key = file.appProperties.k;
      const other = remote.get(key);
      if (!other) {
        remote.set(key, file);
        continue;
      }
      const newer = (Number(file.appProperties.u) || 0) > (Number(other.appProperties.u) || 0)
        || ((Number(file.appProperties.u) || 0) === (Number(other.appProperties.u) || 0) && file.modifiedTime > other.modifiedTime);
      remote.set(key, newer ? file : other);
      await drive.trash((newer ? other : file).id).catch(() => {});
    }

    // What was removed, here or on another Mac.
    const removedFile = listed.find((file) => kindOf(file) === 'removed') || null;
    let removedThere = {};
    if (removedFile) {
      const text = (await drive.download(removedFile.id)).toString('utf8');
      try {
        removedThere = (JSON.parse(text) || {}).items || {};
      } catch { /* a list that cannot be read is written again below */ }
    }
    const removed = {};
    for (const [key, at] of [...Object.entries(removedThere), ...Object.entries(state.removed)]) {
      const time = Number(at) || 0;
      if (/^(session|mode)\/[\w-]{1,80}$/.test(key) && report.at - time < KEEP_REMOVALS_MS) removed[key] = Math.max(removed[key] || 0, time);
    }
    state.removed = removed;

    const local = this._local();
    const keys = new Set([...local.keys(), ...remote.keys(), ...Object.keys(state.items)]);
    for (const key of keys) {
      const kind = key.slice(0, key.indexOf('/'));
      const id = key.slice(key.indexOf('/') + 1);
      const here = local.get(key) || null;
      const there = remote.get(key) || null;
      const agreed = state.items[key] || null;

      // The count of another of the person's Macs: only ever read.
      if (kind === 'usage' && id !== this.device.id) {
        if (there && (state.others[id] || {}).md5 !== there.md5Checksum) {
          const content = await drive.download(there.id);
          fs.mkdirSync(this.othersDir, { recursive: true });
          fs.writeFileSync(path.join(this.othersDir, `${path.basename(id)}.json`), content);
          state.others[id] = { md5: there.md5Checksum, name: String(there.name || '').replace(/\.json$/i, '') };
          report.fetched += 1;
        }
        continue;
      }

      if (removed[key]) {
        if (here && this._dropHere(key)) report.removedHere += 1;
        if (there) {
          await drive.trash(there.id);
          report.removedThere += 1;
        }
        delete state.items[key];
        continue;
      }

      if (!here && !there) {
        delete state.items[key];
        continue;
      }

      const send = async () => {
        const meta = { name: here.name, appProperties: { koode: '1', kind: 'item', k: key, u: String(here.at()) }, content: here.read() };
        const parent = here.folder ? state.folders[here.folder] : root.id;
        const file = there ? await drive.upload({ id: there.id, ...meta }) : await drive.upload({ parent, ...meta });
        state.items[key] = { file: file.id, local: here.md5, remote: file.md5Checksum, mtime: here.mtime, size: here.size };
        report.sent += 1;
      };
      const fetch = async () => {
        const now = this._take(key, await drive.download(there.id));
        if (!now) {
          report.skipped += 1; // not something Koode wrote; left alone on both sides
          return;
        }
        state.items[key] = { file: there.id, local: now.md5, remote: there.md5Checksum, mtime: now.mtime, size: now.size };
        report.fetched += 1;
      };

      if (here && !there) {
        await send();
      } else if (!here && there) {
        if (kind === 'usage') continue; // this Mac's own count is never taken from elsewhere
        await fetch();
      } else {
        const changedHere = !agreed || agreed.local !== here.md5;
        const changedThere = !agreed || agreed.remote !== there.md5Checksum;
        if (!changedHere && !changedThere) {
          agreed.file = there.id;
          if (here.mtime !== undefined) Object.assign(agreed, { mtime: here.mtime, size: here.size });
        } else if (here.md5 === there.md5Checksum) {
          state.items[key] = { file: there.id, local: here.md5, remote: there.md5Checksum, mtime: here.mtime, size: here.size };
        } else if (kind === 'usage' || (changedHere && !changedThere)) {
          await send();
        } else if (changedThere && !changedHere) {
          await fetch();
        } else if (here.at() > (Number(there.appProperties.u) || 0)) {
          await send(); // both changed: the one changed last wins
        } else {
          await fetch();
        }
      }
    }

    // The list of what was removed goes up when this Mac knows more than Drive.
    const known = JSON.stringify(Object.fromEntries(Object.entries(removed).sort()));
    if (known !== JSON.stringify(Object.fromEntries(Object.entries(removedThere).sort())) || (!removedFile && Object.keys(removed).length)) {
      const content = JSON.stringify({ v: 1, items: removed }, null, 2);
      const meta = { name: 'Removed.json', appProperties: { koode: '1', kind: 'removed' }, content };
      if (removedFile) await drive.upload({ id: removedFile.id, ...meta });
      else await drive.upload({ parent: root.id, ...meta });
    }
  }
}

module.exports = { Backup, ROOT_NAME, fileName, whenName };
