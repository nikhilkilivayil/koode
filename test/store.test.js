'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../src/main/store');

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'koode-store-'));
}

test('settings persist across restarts and start from defaults', () => {
  const dir = tmp();
  const a = new Store(dir);
  assert.equal(a.getSettings().transcriptionLanguage, 'ml-en');
  a.setSettings({ outputLanguage: 'Malayalam' });
  const b = new Store(dir);
  assert.equal(b.getSettings().outputLanguage, 'Malayalam');
  assert.equal(b.getSettings().model, 'claude-sonnet-5-5');
});

test('keys are stored encrypted when a cipher is given, and never in clear text', () => {
  const dir = tmp();
  const cipher = {
    encrypt: (s) => Buffer.from(s.split('').reverse().join('')),
    decrypt: (b) => b.toString().split('').reverse().join(''),
  };
  const store = new Store(dir, cipher);
  store.setKeys({ anthropic: 'sk-ant-secret', elevenlabs: ' el-key ' });
  assert.deepEqual(store.hasKeys(), { anthropic: true, elevenlabs: true });
  assert.equal(store.getKeys().anthropic, 'sk-ant-secret');
  assert.equal(store.getKeys().elevenlabs, 'el-key');
  const raw = fs.readFileSync(path.join(dir, 'secrets.json'), 'utf8');
  assert.ok(!raw.includes('sk-ant-secret'));
  store.setKeys({ anthropic: '' });
  assert.deepEqual(new Store(dir, cipher).hasKeys(), { anthropic: false, elevenlabs: true });
});

test('modes: starter set, create, edit, files, delete', () => {
  const dir = tmp();
  const store = new Store(dir);
  const modes = store.listModes();
  assert.equal(modes[0].id, 'general');
  assert.ok(modes.length >= 4);
  const mode = store.saveMode({ name: 'Board calls', context: 'Follow the script.' });
  const file = store.addModeFile(mode.id, { name: 'Script_A.md', size: 10, text: 'hello script' });
  assert.equal(file.ext, 'md');
  assert.equal(store.getFileText(file.id), 'hello script');
  store.setSettings({ activeModeId: mode.id, focusFileId: file.id });
  store.removeModeFile(mode.id, file.id);
  assert.equal(store.getFileText(file.id), '');
  assert.equal(store.getSettings().focusFileId, null);
  assert.equal(store.deleteMode('general'), false, 'General cannot be deleted');
  assert.equal(store.deleteMode(mode.id), true);
  assert.equal(store.getSettings().activeModeId, 'general');
  const general = store.saveMode({ id: 'general', name: 'Renamed', context: 'x' });
  assert.equal(general.name, 'General');
  assert.equal(general.context, '');
});

test('sessions: save, list newest first, search title and transcript, trash, index rebuild', () => {
  const dir = tmp();
  const store = new Store(dir);
  const first = store.createSession({ modeId: 'general', modeName: 'General' });
  first.startedAt = 1000;
  first.title = 'Pricing review';
  first.transcript.push({ t: 1, speaker: 'me', text: 'ശമ്പളം discuss ചെയ്യാം' });
  store.saveSession(first);
  const second = store.createSession({});
  second.startedAt = 2000;
  second.title = 'Hiring call';
  store.saveSession(second);

  assert.deepEqual(store.listSessions().items.map((m) => m.title), ['Hiring call', 'Pricing review']);
  assert.equal(store.listSessions({ query: 'pricing' }).total, 1);
  assert.equal(store.listSessions({ query: 'ശമ്പളം' }).items[0].id, first.id);
  assert.equal(store.listSessions({ limit: 1, offset: 1 }).items[0].id, first.id);

  fs.unlinkSync(path.join(dir, 'sessions', 'index.json'));
  assert.equal(new Store(dir).listSessions().total, 2);

  assert.equal(store.trashSession(second.id), true);
  assert.equal(store.listSessions().total, 1);
  assert.ok(fs.existsSync(path.join(dir, 'sessions', 'trash', `${second.id}.json`)));
  assert.equal(store.getSession(second.id), null);
});

test('keysLocked is true only when saved keys cannot be read back', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koode-store-'));
  const good = {
    encrypt: (text) => Buffer.from(`x${text}`),
    decrypt: (buffer) => buffer.toString().slice(1),
  };
  const store = new Store(dir, good);
  assert.equal(store.keysLocked(), false);
  store.setKeys({ anthropic: 'sk-test', elevenlabs: 'el-test' });
  assert.equal(store.keysLocked(), false);
  // The same files opened when the keychain refuses to unlock them.
  const refused = new Store(dir, { encrypt: good.encrypt, decrypt: () => { throw new Error('denied'); } });
  assert.equal(refused.keysLocked(), true);
  assert.deepEqual(refused.hasKeys(), { anthropic: false, elevenlabs: false });
  // And with no keychain at all.
  assert.equal(new Store(dir, {}).keysLocked(), true);
});

test('each account can have its own data while the keys stay with the Mac', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'koode-store-'));
  const first = new Store(base);
  first.setKeys({ anthropic: 'key-one', elevenlabs: 'key-two' });
  const second = new Store(path.join(base, 'accounts', '2002'), {}, { keysDir: base });
  assert.deepEqual(second.getKeys(), { anthropic: 'key-one', elevenlabs: 'key-two' });
  assert.ok(!fs.existsSync(path.join(base, 'accounts', '2002', 'secrets.json')));
  first.createSession({ modeId: 'general', modeName: 'General' });
  assert.equal(second.listSessions().total, 0, 'what one account recorded the other does not see');
});

test('changes carry their time, and what is taken in from a backup keeps the time it came with', () => {
  const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'koode-store-')));
  const before = Date.now();
  const session = store.createSession({ modeId: 'general', modeName: 'General' });
  assert.ok(store.getSession(session.id).updatedAt >= before);
  const mode = store.saveMode({ name: 'M', context: 'c' });
  assert.ok(store.exportMode(mode.id).updatedAt >= before);
  store.putMode({ id: 'from-elsewhere', name: 'Old', context: '', updatedAt: 1234, files: [] });
  assert.equal(store.exportMode('from-elsewhere').updatedAt, 1234);

  // Settings that follow the person note when they changed; the others do not.
  assert.equal(store.accountSettings().changedAt, 0);
  store.setSettings({ overlayPosition: { x: 1, y: 2 }, micDeviceId: 'x' });
  assert.equal(store.accountSettings().changedAt, 0);
  store.setSettings({ model: 'claude-opus-5-5' });
  const stamped = store.accountSettings();
  assert.ok(stamped.changedAt >= before);
  assert.equal(stamped.values.model, 'claude-opus-5-5');
  assert.ok(!('micDeviceId' in stamped.values));
  store.setSettings({ model: 'claude-opus-5-5' });
  assert.equal(store.accountSettings().changedAt, stamped.changedAt, 'the same value again is not a change');

  // Taken back in: the values, the time they came with, and nothing that is not a setting of this kind.
  store.putAccountSettings({ changedAt: 99, values: { model: 'claude-haiku-5-5', usdToInr: 'not a number', micDeviceId: 'other', nonsense: 1 } });
  const taken = store.getSettings();
  assert.deepEqual([taken.model, taken.usdToInr, taken.micDeviceId, taken.changedAt, taken.nonsense], ['claude-haiku-5-5', 93, 'x', 99, undefined]);
});

test('a session from a backup is taken in as it is, and what is not a session is refused', () => {
  const a = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'koode-store-')));
  const b = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'koode-store-')));
  const session = a.createSession({ modeId: 'general', modeName: 'General' });
  a.saveSession({ ...a.getSession(session.id), title: 'Kept', transcript: [{ source: 'me', text: 'നമസ്കാരം' }] });
  const bytes = fs.readFileSync(a.sessionPath(session.id));
  assert.equal(b.importSession(bytes).title, 'Kept');
  assert.ok(fs.readFileSync(b.sessionPath(session.id)).equals(bytes));
  assert.deepEqual(b.listSessionIds(), [session.id]);
  assert.equal(new Store(b.baseDir).listSessions().items[0].title, 'Kept', 'and it is in the list after a restart');
  assert.equal(b.importSession(Buffer.from('not json')), null);
  assert.equal(b.importSession(Buffer.from(JSON.stringify({ id: '../../x', transcript: [], startedAt: 1 }))), null);
  assert.equal(b.importSession(Buffer.from(JSON.stringify({ id: 'ok', startedAt: 1 }))), null);

  // Removing tells whoever wants to know, once for each thing removed.
  const removed = [];
  b.onRemove = (kind, id) => removed.push(`${kind}/${id}`);
  b.trashSession(session.id);
  b.trashSession(session.id);
  const mode = b.saveMode({ name: 'M', context: '' });
  b.deleteMode(mode.id);
  b.deleteMode('general');
  assert.deepEqual(removed, [`session/${session.id}`, `mode/${mode.id}`]);
});
