'use strict';

// What an installed copy of Koode brings along from the Mac it was made on:
// API keys, chosen modes with their reference files, and the general settings.
// It travels inside the copy as one sealed file (preset.bin) and is taken in
// once, the first time the copy runs there.
//
// The seal keeps the keys from being read by simply opening the file. It does
// not protect them from someone who has the copy and wants the keys: the copy
// must open the file by itself, so everything needed to open it is in the copy
// too. That is why the Settings page says who the installer may be given to.
//
// This module has no Electron dependency so that it can be tested with plain Node.

const crypto = require('node:crypto');

const FORMAT = 'koode-preset';
const VERSION = 1;
const PEPPER = 'koode preset v1 (not a secret: see the note at the top of preset.js)';
const KEY_NAMES = ['anthropic', 'elevenlabs'];

// Settings that say how Koode behaves. Where its windows sit, which microphone
// it uses and the user's name belong to one Mac and stay there.
const CARRIED_SETTINGS = [
  'model', 'transcriptionLanguage', 'outputLanguage', 'useScreen', 'captureSystemAudio',
  'autoSummary', 'repairScript', 'panelOpacity', 'shortcuts', 'usdToInr',
];

function sealKey(salt) {
  return crypto.scryptSync(PEPPER, salt, 32);
}

// payload -> Buffer (the contents of preset.bin)
function sealPreset(payload) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', sealKey(salt), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  return Buffer.from(JSON.stringify({
    format: FORMAT,
    v: VERSION,
    id: crypto.randomBytes(8).toString('hex'),
    madeAt: new Date().toISOString(),
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  }), 'utf8');
}

// Buffer -> { id, madeAt, payload }. Throws when the file is not a preset or
// was changed after it was made.
function openPreset(buffer) {
  let file;
  try {
    file = JSON.parse(Buffer.from(buffer).toString('utf8'));
  } catch {
    throw new Error('Not a Koode preset.');
  }
  if (!file || file.format !== FORMAT) throw new Error('Not a Koode preset.');
  if (file.v !== VERSION) throw new Error('This preset was made by a newer Koode.');
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', sealKey(Buffer.from(file.salt, 'base64')), Buffer.from(file.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(file.tag, 'base64'));
    const text = Buffer.concat([decipher.update(Buffer.from(file.data, 'base64')), decipher.final()]).toString('utf8');
    return { id: String(file.id), madeAt: String(file.madeAt || ''), payload: JSON.parse(text) };
  } catch {
    throw new Error('The preset is damaged.');
  }
}

// What to carry. `keys` are the keys to put in (none, this Mac's, or others
// made for the other Mac); `modeIds` are the modes that go along.
function buildPayload(store, { keys = {}, modeIds = [] } = {}) {
  const payload = { keys: {}, settings: {}, modes: [] };
  for (const name of KEY_NAMES) {
    const value = String(keys[name] || '').trim();
    if (value) payload.keys[name] = value;
  }
  const settings = store.getSettings();
  for (const name of CARRIED_SETTINGS) {
    if (settings[name] !== undefined) payload.settings[name] = settings[name];
  }
  const wanted = new Set(Array.isArray(modeIds) ? modeIds.map(String) : []);
  for (const mode of store.listModes()) {
    if (wanted.has(mode.id)) payload.modes.push(store.exportMode(mode.id));
  }
  // The copy opens in the mode in use here when that mode goes along.
  if (wanted.has(settings.activeModeId)) payload.settings.activeModeId = settings.activeModeId;
  return payload;
}

// Takes a preset into the store of the Mac the copy runs on.
//
// Keys and modes are taken from every new preset: installing a newer copy is
// how changed keys and scripts reach that Mac. Settings are taken only from the
// first one, so what was changed on that Mac afterwards is not undone by an
// update. Returns counts and yes/no answers only, fit for the diagnostics log.
function applyPreset(store, payload, { first = true } = {}) {
  const result = { keys: { anthropic: false, elevenlabs: false }, modes: 0, files: 0, settings: false };
  const given = payload && typeof payload === 'object' ? payload : {};

  const keys = {};
  for (const name of KEY_NAMES) {
    const value = given.keys && typeof given.keys[name] === 'string' ? given.keys[name].trim() : '';
    if (value) {
      keys[name] = value;
      result.keys[name] = true;
    }
  }
  if (Object.keys(keys).length) store.setKeys(keys);

  for (const mode of Array.isArray(given.modes) ? given.modes : []) {
    if (!mode || typeof mode.id !== 'string' || !mode.id) continue;
    const saved = store.putMode(mode);
    result.modes += 1;
    result.files += saved.files.length;
  }

  if (first && given.settings && typeof given.settings === 'object') {
    const patch = {};
    for (const name of CARRIED_SETTINGS) {
      if (given.settings[name] !== undefined) patch[name] = given.settings[name];
    }
    const active = given.settings.activeModeId;
    if (typeof active === 'string' && store.getMode(active)) {
      patch.activeModeId = active;
      patch.focusFileId = null;
    }
    if (Object.keys(patch).length) {
      store.setSettings(patch);
      result.settings = true;
    }
  }
  return result;
}

// What a copy does with its preset each time it starts: takes it in if it has
// not seen this one before. Returns what was taken, or null when there was
// nothing new.
function takePreset(store, buffer) {
  const { id, payload } = openPreset(buffer);
  const seen = store.getSettings().presetApplied;
  if (seen === id) return null;
  const result = applyPreset(store, payload, { first: !seen });
  store.setSettings({ presetApplied: id });
  return result;
}

module.exports = { sealPreset, openPreset, buildPayload, applyPreset, takePreset, CARRIED_SETTINGS };
