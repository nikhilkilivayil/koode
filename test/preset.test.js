'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../src/main/store');
const { sealPreset, openPreset, buildPayload, applyPreset, takePreset } = require('../src/main/preset');
const { Device } = require('../src/main/device');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'koode-preset-'));

// A store set up the way a Mac in use is: keys, a mode with a script, changed settings.
function sourceStore() {
  const store = new Store(tmp());
  store.setKeys({ anthropic: 'sk-ant-source-key', elevenlabs: 'el-source-key' });
  const mode = store.saveMode({ name: 'Pricing calls', context: 'Follow the script.' });
  store.addModeFile(mode.id, { name: 'Script.md', size: 30, text: 'Opening: greet them by name.' });
  const other = store.saveMode({ name: 'Private notes', context: 'Not for anyone else.' });
  store.addModeFile(other.id, { name: 'Private.md', size: 12, text: 'Keep this here.' });
  store.setSettings({
    outputLanguage: 'Malayalam', model: 'claude-haiku-5-5', panelOpacity: 0.5, activeModeId: mode.id,
    userName: 'Owner', micDeviceId: 'usb-mic', overlayPosition: { x: 10, y: 20 },
  });
  return { store, mode, other };
}

test('a preset is sealed: it opens again, and its file does not show the keys', () => {
  const { store, mode } = sourceStore();
  const file = sealPreset(buildPayload(store, { keys: store.getKeys(), modeIds: [mode.id] }));
  const text = file.toString('utf8');
  assert.ok(!text.includes('sk-ant-source-key') && !text.includes('el-source-key') && !text.includes('greet them'));
  const opened = openPreset(file);
  assert.match(opened.id, /^[0-9a-f]{16}$/);
  assert.equal(opened.payload.keys.anthropic, 'sk-ant-source-key');
  assert.equal(opened.payload.modes[0].files[0].text, 'Opening: greet them by name.');
  // Two presets made from the same things are still two presets.
  assert.notEqual(openPreset(sealPreset(opened.payload)).id, opened.id);
});

test('a changed or foreign file is refused', () => {
  const file = sealPreset({ keys: { anthropic: 'k' }, settings: {}, modes: [] });
  const parsed = JSON.parse(file.toString('utf8'));
  const data = Buffer.from(parsed.data, 'base64');
  data[0] ^= 1;
  assert.throws(() => openPreset(Buffer.from(JSON.stringify({ ...parsed, data: data.toString('base64') }))), /damaged/);
  assert.throws(() => openPreset(Buffer.from('not json')), /Not a Koode preset/);
  assert.throws(() => openPreset(Buffer.from('{"format":"other"}')), /Not a Koode preset/);
  assert.throws(() => openPreset(Buffer.from(JSON.stringify({ ...parsed, v: 2 }))), /newer Koode/);
});

test('what goes along: the chosen keys and modes, and only the settings that are not about one Mac', () => {
  const { store, mode, other } = sourceStore();
  const payload = buildPayload(store, { keys: { anthropic: '  sk-ant-other  ', elevenlabs: '' }, modeIds: [mode.id] });
  assert.deepEqual(payload.keys, { anthropic: 'sk-ant-other' });
  assert.deepEqual(payload.modes.map((m) => m.name), ['Pricing calls']);
  assert.ok(!JSON.stringify(payload).includes(other.id) && !JSON.stringify(payload).includes('Keep this here.'));
  assert.equal(payload.settings.outputLanguage, 'Malayalam');
  assert.equal(payload.settings.activeModeId, mode.id);
  for (const name of ['userName', 'micDeviceId', 'overlayPosition', 'overlayMini', 'hideFromCapture', 'openAtLogin', 'focusFileId']) {
    assert.ok(!(name in payload.settings), name);
  }
  // No keys and no modes: the settings still go.
  const bare = buildPayload(store, {});
  assert.deepEqual(bare.keys, {});
  assert.deepEqual(bare.modes, []);
  assert.ok(!('activeModeId' in bare.settings));
  assert.equal(bare.settings.model, 'claude-haiku-5-5');
});

test('the first preset sets a new Mac up: keys, modes with their files, settings', () => {
  const { store, mode } = sourceStore();
  const payload = buildPayload(store, { keys: store.getKeys(), modeIds: [mode.id] });
  const fresh = new Store(tmp());
  const result = applyPreset(fresh, payload);
  assert.deepEqual(result, { keys: { anthropic: true, elevenlabs: true }, modes: 1, files: 1, settings: true, signIn: false });
  assert.deepEqual(fresh.getKeys(), { anthropic: 'sk-ant-source-key', elevenlabs: 'el-source-key' });
  const taken = fresh.getMode(mode.id);
  assert.equal(taken.name, 'Pricing calls');
  assert.equal(taken.context, 'Follow the script.');
  assert.equal(fresh.getFileText(taken.files[0].id), 'Opening: greet them by name.');
  assert.equal(taken.files[0].ext, 'md');
  assert.equal(fresh.getSettings().activeModeId, mode.id);
  assert.equal(fresh.getSettings().outputLanguage, 'Malayalam');
  assert.equal(fresh.getSettings().userName, '');
  // The starter modes of a new Mac are still there.
  assert.ok(fresh.listModes().some((m) => m.id === 'general') && fresh.listModes().length >= 5);
});

test('a later preset brings new keys and scripts and leaves that Mac\'s settings alone', () => {
  const { store, mode } = sourceStore();
  const target = new Store(tmp());
  const firstFile = sealPreset(buildPayload(store, { keys: store.getKeys(), modeIds: [mode.id] }));
  assert.ok(takePreset(target, firstFile));
  assert.equal(takePreset(target, firstFile), null, 'the same preset is taken once');

  // On the other Mac: a setting is changed, a mode is made, the first file is focused.
  target.setSettings({ outputLanguage: 'English', focusFileId: target.getMode(mode.id).files[0].id });
  const local = target.saveMode({ name: 'Made there', context: '' });
  const oldFileId = target.getMode(mode.id).files[0].id;

  // Here: the key changes and the script is replaced.
  store.setKeys({ anthropic: 'sk-ant-rotated' });
  store.removeModeFile(mode.id, store.getMode(mode.id).files[0].id);
  store.addModeFile(mode.id, { name: 'Script v2.md', size: 20, text: 'Opening, second version.' });
  store.setSettings({ outputLanguage: 'match' });
  const taken = takePreset(target, sealPreset(buildPayload(store, { keys: store.getKeys(), modeIds: [mode.id] })));

  assert.deepEqual(taken, { keys: { anthropic: true, elevenlabs: true }, modes: 1, files: 1, settings: false, signIn: false });
  assert.equal(target.getKeys().anthropic, 'sk-ant-rotated');
  assert.equal(target.getSettings().outputLanguage, 'English');
  assert.deepEqual(target.getMode(mode.id).files.map((f) => f.name), ['Script v2.md']);
  assert.equal(target.getFileText(oldFileId), '', 'the replaced file is gone');
  assert.equal(target.getSettings().focusFileId, null);
  assert.ok(target.getMode(local.id), 'a mode made on that Mac stays');
});

test('a preset without keys leaves the keys on that Mac as they are', () => {
  const target = new Store(tmp());
  target.setKeys({ anthropic: 'their-own-key' });
  applyPreset(target, { keys: {}, settings: { model: 'claude-opus-5-5' }, modes: [] });
  assert.equal(target.getKeys().anthropic, 'their-own-key');
  assert.equal(target.getSettings().model, 'claude-opus-5-5');
  // Odd contents do no harm.
  assert.deepEqual(applyPreset(target, null), { keys: { anthropic: false, elevenlabs: false }, modes: 0, files: 0, settings: false, signIn: false });
  applyPreset(target, { keys: { anthropic: 42 }, modes: [{ name: 'no id' }, null], settings: 'x' });
  assert.equal(target.getKeys().anthropic, 'their-own-key');
});

test('modes carried over: General keeps its name, and file names cannot leave the files folder', () => {
  const target = new Store(tmp());
  target.putMode({ id: 'general', name: 'Renamed', context: 'x', files: [{ id: '../../escape', name: 'a.txt', text: 'hello' }] });
  const general = target.getMode('general');
  assert.equal(general.name, 'General');
  assert.equal(general.context, '');
  assert.match(general.files[0].id, /^file-/);
  assert.equal(target.getFileText(general.files[0].id), 'hello');
  assert.deepEqual(fs.readdirSync(target.filesDir), [`${general.files[0].id}.txt`]);
  assert.throws(() => target.putMode({ name: 'no id' }), /no id/);
});

test('the Google sign-in setup travels in the installer, and follows the newest one', () => {
  const { store, mode } = sourceStore();
  const google = { id: 'abc.apps.googleusercontent.com', secret: 'client-secret-value' };
  const withSignIn = buildPayload(store, { keys: store.getKeys(), modeIds: [mode.id], google });
  assert.deepEqual(withSignIn.google, google);
  assert.equal(buildPayload(store, { keys: {}, modeIds: [] }).google, undefined, 'no setup, nothing to carry');
  const sealed = sealPreset(withSignIn);
  assert.ok(!sealed.toString('utf8').includes('client-secret-value') && !sealed.toString('utf8').includes('abc.apps'));

  // On the other Mac: taken in with the rest, and Koode asks for sign-in from then on.
  const dir = tmp();
  const target = new Store(dir);
  const device = new Device(dir);
  assert.equal(device.gate(), false);
  const taken = takePreset(target, sealed, { device });
  assert.equal(taken.signIn, true);
  assert.equal(device.gate(), true);
  assert.deepEqual(device.client(), google);
  assert.equal(target.getSettings().changedAt || 0, 0, 'taking settings in does not count as the person changing them');

  // Someone signs in there. A newer installer with the same setup leaves them signed in.
  device.signIn({ profile: { sub: '1', email: 'a@b.c', name: 'A' }, refresh: 'r', drive: true });
  takePreset(target, sealPreset(withSignIn), { device });
  assert.deepEqual(device.account(), { sub: '1', email: 'a@b.c', name: 'A' });
  assert.deepEqual(device.tokens(), { refresh: 'r', drive: true });

  // An installer made after sign-in was taken off on the first Mac takes it off here too.
  const without = takePreset(target, sealPreset(buildPayload(store, { keys: {}, modeIds: [] })), { device });
  assert.equal(without.signIn, false);
  assert.equal(device.gate(), false);
  assert.equal(device.account(), null);

  // A Mac that is not told about its device (older callers) is left as it is.
  assert.equal(applyPreset(target, withSignIn).signIn, false);
});
