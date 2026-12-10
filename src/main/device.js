'use strict';

// What belongs to this Mac and this copy of Koode, not to one person's data:
//   - an id for the Mac, by which its share of the usage count is told apart;
//   - the Google sign-in setup (the OAuth client), when there is one;
//   - who is signed in, and the token that keeps them signed in.
// All of it is in device.json in the data folder. The client secret and the
// token are encrypted with the system keychain, like the API keys.
//
// When sign-in is set up, Koode asks for it before it opens ("the gate").
// Each Google account has its own data: the first account to sign in on a Mac
// gets the data folder as it is (what was made there before sign-in existed is
// theirs), every other account a folder of its own under accounts/.
//
// No Electron here, so that it can be tested with plain Node.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

class Device {
  // cipher: { encrypt(string) -> Buffer, decrypt(Buffer) -> string } or {}
  constructor(dir, cipher = {}) {
    this.dir = dir;
    this.cipher = cipher;
    this.file = path.join(dir, 'device.json');
    fs.mkdirSync(dir, { recursive: true });
    const saved = readJson(this.file);
    this.data = saved && saved.v === 1 ? saved : { v: 1 };
    if (!this.data.id) {
      this.data.id = crypto.randomUUID();
      this._save();
    }
  }

  _save() {
    const draft = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(draft, JSON.stringify(this.data, null, 2));
    fs.renameSync(draft, this.file);
  }

  _seal(value) {
    const text = JSON.stringify(value);
    return this.cipher.encrypt
      ? { enc: true, value: this.cipher.encrypt(text).toString('base64') }
      : { enc: false, value: text };
  }

  _open(entry) {
    if (!entry || !entry.value) return null;
    try {
      const text = entry.enc ? (this.cipher.decrypt ? this.cipher.decrypt(Buffer.from(entry.value, 'base64')) : null) : entry.value;
      return text ? JSON.parse(text) : null;
    } catch {
      return null;
    }
  }

  get id() {
    return this.data.id;
  }

  // ---- the Google sign-in setup ---------------------------------------------

  client() {
    const client = this._open(this.data.client);
    return client && client.id ? { id: String(client.id), secret: String(client.secret || '') } : null;
  }

  setClient({ id, secret = '' }) {
    this.data.client = this._seal({ id: String(id), secret: String(secret) });
    this._save();
  }

  // Takes the setup away, and with it the sign-in made through it.
  clearClient() {
    delete this.data.client;
    delete this.data.tokens;
    delete this.data.account;
    this._save();
  }

  // Whether Koode asks for sign-in before it opens.
  gate() {
    return Boolean(this.data.client && this.data.client.value);
  }

  // ---- who is signed in -----------------------------------------------------

  account() {
    const a = this.data.account;
    return a && a.sub ? { sub: String(a.sub), email: String(a.email || ''), name: String(a.name || '') } : null;
  }

  // { refresh, drive } or null. Null also when the keychain will not open it.
  tokens() {
    const tokens = this._open(this.data.tokens);
    return tokens && tokens.refresh ? { refresh: String(tokens.refresh), drive: Boolean(tokens.drive) } : null;
  }

  // True when Google has to be asked again: no token, one that cannot be read,
  // or one Google stopped accepting.
  needsSignIn() {
    return Boolean(this.account()) && (Boolean(this.data.stale) || !this.tokens());
  }

  signIn({ profile, refresh, drive }) {
    this.data.account = { sub: String(profile.sub), email: String(profile.email || ''), name: String(profile.name || '') };
    this.data.tokens = this._seal({ refresh: String(refresh), drive: Boolean(drive) });
    delete this.data.stale;
    // What was made on this Mac before anyone signed in belongs to the first who does.
    if (!this.data.owner) this.data.owner = this.data.account.sub;
    this._save();
    return this.account();
  }

  // Google no longer accepts the token: the person stays signed in here, and
  // is asked to sign in again for the backup to go on.
  markStale() {
    if (this.data.stale) return;
    this.data.stale = true;
    this._save();
  }

  signOut() {
    delete this.data.account;
    delete this.data.tokens;
    delete this.data.stale;
    this._save();
  }

  get owner() {
    return this.data.owner || null;
  }

  // The folder that holds the data of the account that is signed in (or of
  // whoever uses this Mac, while there is no sign-in).
  dataDir(sub = (this.account() || {}).sub) {
    if (!sub || !this.data.owner || sub === this.data.owner) return this.dir;
    return path.join(this.dir, 'accounts', String(sub).replace(/[^\w.-]/g, '_').slice(0, 80));
  }
}

module.exports = { Device };
