'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../src/main/store');
const { UsageLedger } = require('../src/main/usage');
const { Backup, ROOT_NAME, fileName, whenName } = require('../src/main/backup');
const { Drive } = require('../src/main/drive');
const { GoogleSignIn, tokenSource } = require('../src/main/google');
const { FakeGoogle, FOLDER_TYPE } = require('./fake-google');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const browser = (url) => { fetch(url).catch(() => {}); };

async function withGoogle(run) {
  const google = new FakeGoogle();
  await google.start();
  try {
    await run(google);
  } finally {
    google.stop();
  }
}

// One Mac of one person: a data folder, a store, a usage count, and a backup
// that talks to that person's Drive.
async function mac(google, name, { busy = () => false } = {}) {
  const auth = new GoogleSignIn({ client: { id: google.clientId, secret: google.secret }, endpoints: google.endpoints });
  const { refresh, profile } = await auth.signIn({ open: browser });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koode-backup-'));
  const store = new Store(dir);
  const usageFile = path.join(dir, 'usage.json');
  const ledger = new UsageLedger(usageFile, { saveDelay: -1 });
  const drive = new Drive({ token: tokenSource({ auth, refreshToken: refresh }), base: google.url, wait: async () => {} });
  const logged = [];
  const backup = new Backup({ store, drive, dir, device: { id: `device-${name}`, name: `${name}’s Mac` }, usageFile, isBusy: busy, log: (event, data) => logged.push({ event, ...data }) });
  store.onRemove = (kind, id) => backup.forget(kind, id);
  return { dir, store, ledger, backup, drive, logged, profile, name };
}

function addSession(store, title, lines = ['hello'], extra = {}) {
  const session = store.createSession({ modeId: 'general', modeName: 'General' });
  Object.assign(session, {
    startedAt: new Date(2026, 11, 9, 19, 14).getTime(), endedAt: new Date(2026, 11, 9, 19, 43).getTime(), durationSec: 1740, title,
    summary: `Notes of ${title}`, transcript: lines.map((text, i) => ({ id: i, source: i % 2 ? 'them' : 'me', text, t: i * 1000 })),
    chat: [{ question: 'What next?', kind: 'ask', text: 'Ask about timing.', at: 5 }], ...extra,
  });
  store.saveSession(session);
  return session;
}

const inDrive = (google, sub) => Object.fromEntries(google.files(sub).filter((f) => f.mimeType !== FOLDER_TYPE).map((f) => [f.name, f]));

test('the first backup sends sessions, modes, settings and the usage count, and never a key', async () => {
  await withGoogle(async (google) => {
    const a = await mac(google, 'Asha');
    a.store.setKeys({ anthropic: 'claude-key-that-must-stay-here', elevenlabs: 'eleven-key-that-must-stay-here' });
    a.store.setSettings({ userName: 'Asha', model: 'claude-opus-5-5', usdToInr: 95, micDeviceId: 'usb-mic', overlayPosition: { x: 5, y: 6 } });
    const call = addSession(a.store, 'Call with വിനോദ്: pricing / next steps?', ['നമസ്കാരം', 'Hello there']);
    const mode = a.store.saveMode({ name: 'Admissions call', context: 'Follow the script.' });
    a.store.addModeFile(mode.id, { name: 'Script.pdf', size: 900, text: 'Opening line. Then the fee.' });
    a.ledger.addClaude({ kind: 'ask', model: 'claude-sonnet-5-5', usage: { input_tokens: 1000, output_tokens: 100 } });
    a.ledger.flush();

    const first = await a.backup.sync();
    assert.equal(first.ok, true);
    assert.equal(first.fetched, 0);
    assert.equal(first.sent, 1 + a.store.listModes().length + 1 + 1, 'one session, every mode, the settings, the usage count');

    const files = google.files();
    const root = files.find((f) => f.name === ROOT_NAME);
    assert.deepEqual(root.parents, ['root'], 'the folder is at the top of the person’s Drive');
    const folders = Object.fromEntries(files.filter((f) => f.mimeType === FOLDER_TYPE && f !== root).map((f) => [f.name, f]));
    assert.deepEqual(Object.keys(folders).sort(), ['Modes', 'Sessions', 'Usage']);
    assert.ok(Object.values(folders).every((f) => f.parents[0] === root.id));

    const byName = inDrive(google);
    const sessionFile = byName['2026-12-09 19.14 Call with വിനോദ് pricing next steps.json'];
    assert.ok(sessionFile, `a name a person can read: ${Object.keys(byName).join(' | ')}`);
    assert.deepEqual(sessionFile.parents, [folders.Sessions.id]);
    const saved = JSON.parse(sessionFile.content.toString('utf8'));
    assert.equal(saved.id, call.id);
    assert.deepEqual(saved.transcript.map((line) => line.text), ['നമസ്കാരം', 'Hello there']);
    assert.equal(saved.summary, call.summary);
    assert.equal(saved.chat[0].text, 'Ask about timing.');

    const modeFile = byName['Admissions call.json'];
    assert.deepEqual(modeFile.parents, [folders.Modes.id]);
    assert.equal(JSON.parse(modeFile.content.toString('utf8')).files[0].text, 'Opening line. Then the fee.');
    assert.deepEqual(byName['Asha’s Mac.json'].parents, [folders.Usage.id]);
    assert.equal(JSON.parse(byName['Asha’s Mac.json'].content.toString('utf8')).v, 1);
    const settings = JSON.parse(byName['Settings.json'].content.toString('utf8'));
    assert.equal(settings.values.model, 'claude-opus-5-5');
    assert.equal(settings.values.userName, 'Asha');
    assert.ok(!('micDeviceId' in settings.values) && !('overlayPosition' in settings.values), 'what belongs to one Mac stays there');
    assert.match(byName['Read me.txt'].content.toString('utf8'), /API keys are not here/);

    // Not a key anywhere, by content or by file.
    for (const file of files) {
      const text = file.content.toString('utf8');
      assert.ok(!text.includes('key-that-must-stay-here'), `${file.name} holds a key`);
      assert.ok(!/secrets|device\.json|refresh/i.test(file.name));
    }

    // Nothing changed: the next run sends nothing and asks Drive for the list only.
    google.requests.length = 0;
    const second = await a.backup.sync();
    assert.deepEqual([second.sent, second.fetched, second.removedHere, second.removedThere], [0, 0, 0, 0]);
    assert.deepEqual(google.requests, ['GET /drive/v3/files']);
    const status = a.backup.status();
    assert.equal(status.sessions, 1);
    assert.equal(status.modes, a.store.listModes().length);
    assert.equal(status.folderId, root.id);
    assert.equal(status.error, null);
    assert.ok(a.logged.every((entry) => !JSON.stringify(entry).includes('വിനോദ്')), 'the log has counts, not names');
  });
});

test('signing in on another Mac brings everything back', async () => {
  await withGoogle(async (google) => {
    const a = await mac(google, 'Asha');
    a.store.setKeys({ anthropic: 'k1', elevenlabs: 'k2' });
    a.store.setSettings({ userName: 'Asha', outputLanguage: 'Malayalam', panelOpacity: 0.5 });
    const one = addSession(a.store, 'First call');
    const two = addSession(a.store, 'Second call', ['a', 'b', 'c']);
    const mode = a.store.saveMode({ name: 'Admissions call', context: 'Follow the script.' });
    a.store.addModeFile(mode.id, { name: 'Script.pdf', size: 900, text: 'Opening line.' });
    a.store.saveMode({ id: 'starter-sales-call', name: 'Sales, my way', context: 'Short answers.' });
    a.ledger.addAudio({ source: 'me', seconds: 3600 });
    a.ledger.flush();
    await a.backup.sync();

    const b = await mac(google, 'Second');
    assert.equal(b.store.listSessions().total, 0);
    const report = await b.backup.sync();
    assert.equal(report.ok, true);
    assert.equal(report.fetched, 2 + 2 + 1 + 1, 'two sessions, the two modes that differ from a fresh Mac’s, the settings, the other Mac’s usage');

    assert.deepEqual(b.store.listSessions().items.map((m) => m.title).sort(), ['First call', 'Second call']);
    assert.deepEqual(b.store.getSession(two.id).transcript.map((l) => l.text), ['a', 'b', 'c']);
    assert.ok(fs.readFileSync(b.store.sessionPath(one.id)).equals(fs.readFileSync(a.store.sessionPath(one.id))), 'the very same file');
    const brought = b.store.getMode(mode.id);
    assert.equal(brought.name, 'Admissions call');
    assert.equal(b.store.getFileText(brought.files[0].id), 'Opening line.');
    assert.equal(b.store.getMode('starter-sales-call').name, 'Sales, my way', 'a changed starter mode replaces the fresh one');
    const settings = b.store.getSettings();
    assert.deepEqual([settings.userName, settings.outputLanguage, settings.panelOpacity], ['Asha', 'Malayalam', 0.5]);
    assert.deepEqual(b.store.hasKeys(), { anthropic: false, elevenlabs: false }, 'keys do not travel');

    const others = b.backup.otherMacs();
    assert.deepEqual(others.map((o) => [o.id, o.name]), [['device-Asha', 'Asha’s Mac']]);
    assert.equal(new UsageLedger(others[0].file).summary().periods.all.audio.me, 3600);

    // The second Mac then adds its own count beside the first, and nothing else changes.
    b.ledger.addAudio({ source: 'them', seconds: 60 });
    b.ledger.flush();
    const next = await b.backup.sync();
    assert.deepEqual([next.sent, next.fetched], [1, 0]);
    assert.equal(Object.keys(inDrive(google)).filter((name) => /Mac\.json$/.test(name)).length, 2);
    const again = await a.backup.sync();
    assert.deepEqual([again.sent, again.fetched], [0, 1], 'and the first Mac learns of the second’s');
    assert.deepEqual(a.backup.otherMacs().map((o) => o.name), ['Second’s Mac']);
  });
});

test('a change on one Mac reaches the other, and when both changed the later one stays', async () => {
  await withGoogle(async (google) => {
    const a = await mac(google, 'A');
    const b = await mac(google, 'B');
    const call = addSession(a.store, 'Call');
    await a.backup.sync();
    await b.backup.sync();

    // Notes rewritten on A.
    a.store.saveSession({ ...a.store.getSession(call.id), summary: 'Better notes', title: 'Call, renamed' });
    assert.deepEqual((await a.backup.sync()).sent, 1);
    assert.ok(inDrive(google)['2026-12-09 19.14 Call, renamed.json'], 'the file in Drive follows the title');
    assert.equal((await b.backup.sync()).fetched, 1);
    assert.equal(b.store.getSession(call.id).summary, 'Better notes');
    assert.equal(b.store.listSessions().items[0].title, 'Call, renamed');

    // A mode changed on B.
    const mode = b.store.saveMode({ name: 'From B', context: 'B wrote this.' });
    await b.backup.sync();
    await a.backup.sync();
    assert.equal(a.store.getMode(mode.id).context, 'B wrote this.');

    // The same session changed on both before either backed up: B was later.
    a.store.saveSession({ ...a.store.getSession(call.id), summary: 'A’s version' });
    await sleep(5);
    b.store.saveSession({ ...b.store.getSession(call.id), summary: 'B’s version' });
    await a.backup.sync();
    const settle = await b.backup.sync();
    assert.equal(settle.sent, 1, 'B’s later change goes over A’s');
    await a.backup.sync();
    assert.equal(a.store.getSession(call.id).summary, 'B’s version');
    assert.equal(b.store.getSession(call.id).summary, 'B’s version');

    // Settings follow the same rule.
    a.store.setSettings({ model: 'claude-haiku-5-5' });
    await a.backup.sync();
    await b.backup.sync();
    assert.equal(b.store.getSettings().model, 'claude-haiku-5-5');
    // And then nothing moves any more.
    assert.deepEqual([(await a.backup.sync()).sent, (await b.backup.sync()).sent, (await a.backup.sync()).fetched], [0, 0, 0]);
  });
});

test('what is removed in Koode goes to Drive’s bin and is removed on the other Macs too', async () => {
  await withGoogle(async (google) => {
    const a = await mac(google, 'A');
    const b = await mac(google, 'B');
    const keep = addSession(a.store, 'Keep');
    const drop = addSession(a.store, 'Drop');
    const mode = a.store.saveMode({ name: 'Short-lived', context: 'x' });
    await a.backup.sync();
    await b.backup.sync();
    assert.equal(b.store.listSessions().total, 2);

    a.store.trashSession(drop.id);
    a.store.deleteMode(mode.id);
    a.store.deleteMode('starter-class');
    const report = await a.backup.sync();
    assert.equal(report.removedThere, 3);
    const names = Object.keys(inDrive(google));
    assert.ok(!names.some((name) => /Drop|Short-lived|Class or talk/.test(name)), names.join(' | '));
    assert.ok(names.includes('Removed.json'));
    assert.equal([...google.drive().values()].filter((f) => f.trashed).length, 3, 'in the bin, where they can still be got back');

    const follow = await b.backup.sync();
    assert.equal(follow.removedHere, 3);
    assert.deepEqual(b.store.listSessions().items.map((m) => m.id), [keep.id]);
    assert.ok(fs.existsSync(path.join(b.dir, 'sessions', 'trash', `${drop.id}.json`)), 'on that Mac it is in Koode’s own trash folder');
    assert.equal(b.store.getMode(mode.id), null);
    assert.equal(b.store.getMode('starter-class'), null);

    // A Mac that signs in later never sees them, starter mode included.
    const c = await mac(google, 'C');
    await c.backup.sync();
    assert.deepEqual(c.store.listSessions().items.map((m) => m.id), [keep.id]);
    assert.equal(c.store.getMode('starter-class'), null);
    assert.ok(c.store.getMode('starter-sales-call'));
    // And it all stays that way.
    for (const each of [a, b, c]) {
      const quiet = await each.backup.sync();
      assert.deepEqual([quiet.sent, quiet.fetched, quiet.removedHere, quiet.removedThere], [0, 0, 0, 0], each.name);
    }
  });
});

test('nothing is removed because it is missing: an emptied Drive is filled again, a lost file comes back', async () => {
  await withGoogle(async (google) => {
    const a = await mac(google, 'A');
    const one = addSession(a.store, 'One');
    const two = addSession(a.store, 'Two');
    await a.backup.sync();

    // The person bins the whole folder in Drive.
    const root = google.files().find((f) => f.name === ROOT_NAME);
    for (const file of google.drive().values()) file.trashed = true;
    const refill = await a.backup.sync();
    assert.equal(refill.ok, true);
    assert.deepEqual([refill.removedHere, refill.fetched], [0, 0]);
    assert.equal(a.store.listSessions().total, 2, 'nothing was taken off the Mac');
    const names = Object.keys(inDrive(google));
    assert.ok(names.some((n) => /One\.json$/.test(n)) && names.some((n) => /Two\.json$/.test(n)));
    assert.notEqual(google.files().find((f) => f.name === ROOT_NAME).id, root.id, 'in a new folder');

    // One file binned by hand in Drive: it is put back.
    const file = google.files().find((f) => /One\.json$/.test(f.name));
    file.trashed = true;
    assert.equal((await a.backup.sync()).sent, 1);
    assert.ok(google.files().some((f) => /One\.json$/.test(f.name)));

    // A session file lost on the Mac (not removed in Koode): it comes back.
    fs.unlinkSync(a.store.sessionPath(two.id));
    const again = new Store(a.dir);
    again._rebuildIndex();
    assert.equal(again.listSessions().total, 1);
    const b = new Backup({ store: again, drive: a.drive, dir: a.dir, device: { id: 'device-A', name: 'A’s Mac' } });
    const healed = await b.sync();
    assert.equal(healed.fetched, 1);
    assert.equal(again.getSession(two.id).title, 'Two');
    assert.equal(again.getSession(one.id).title, 'One');
  });
});

test('while a call is being listened to nothing is sent, and trouble is reported in plain words', async () => {
  await withGoogle(async (google) => {
    let listening = true;
    const a = await mac(google, 'A', { busy: () => listening });
    addSession(a.store, 'One');
    google.requests.length = 0;
    const held = await a.backup.sync();
    assert.deepEqual([held.ok, held.waiting], [false, true]);
    assert.deepEqual(google.requests, []);
    assert.equal(a.backup.status().lastAt, null);

    listening = false;
    google.full = true;
    const full = await a.backup.sync();
    assert.deepEqual([full.ok, full.code], [false, 'full']);
    assert.match(a.backup.status().error.message, /Drive is full/);
    google.full = false;
    const fine = await a.backup.sync();
    assert.equal(fine.ok, true);
    assert.equal(a.backup.status().error, null);
    assert.ok(a.backup.status().lastAt > 0);

    google.revoked = true;
    google.expireAccessTokens();
    const ended = await a.backup.sync();
    assert.deepEqual([ended.ok, ended.code], [false, 'expired']);

    // Two calls at once are one run.
    google.revoked = false;
    const [x, y] = await Promise.all([a.backup.sync(), a.backup.sync()]);
    assert.equal(x, y);
  });
});

test('each person has their own Drive: nothing of one reaches another', async () => {
  await withGoogle(async (google) => {
    const asha = await mac(google, 'Asha');
    addSession(asha.store, 'Asha’s call');
    await asha.backup.sync();

    google.account = { sub: '2002', email: 'ben@example.com', name: 'Ben' };
    const ben = await mac(google, 'Ben');
    assert.equal(ben.profile.email, 'ben@example.com');
    const report = await ben.backup.sync();
    assert.equal(report.fetched, 0);
    assert.equal(ben.store.listSessions().total, 0);
    assert.ok(google.files('2002').every((f) => !f.content.toString('utf8').includes('Asha')));
    assert.ok(google.files('1001').some((f) => /Asha’s call/.test(f.name)));
  });
});

test('two files for one item in Drive: the newer stays', async () => {
  await withGoogle(async (google) => {
    const a = await mac(google, 'A');
    const call = addSession(a.store, 'Call');
    await a.backup.sync();
    const file = google.files().find((f) => /Call\.json$/.test(f.name));
    // A second Mac made the same item at the same moment, with older contents.
    const twin = { ...file, id: 'twin-file', appProperties: { ...file.appProperties, u: '1' }, content: Buffer.from(JSON.stringify({ ...a.store.getSession(call.id), summary: 'old' })) };
    google.drive().set(twin.id, twin);
    const report = await a.backup.sync();
    assert.equal(report.ok, true);
    assert.equal(google.drive().get('twin-file').trashed, true);
    assert.equal(a.store.getSession(call.id).summary, 'Notes of Call');
  });
});

test('names for Drive are readable and safe', () => {
  assert.equal(fileName('  a/b\\c: d*e?f"g<h>i|j \n k  '), 'a b c d e f g h i j k.json');
  assert.equal(fileName(''), 'Untitled.json');
  assert.equal(fileName('x'.repeat(300)).length, 105);
  assert.equal(whenName(new Date(2026, 0, 5, 7, 3).getTime()), '2026-01-05 07.03');
});
