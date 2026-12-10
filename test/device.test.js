'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Device } = require('../src/main/device');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'koode-device-'));
// A stand-in for the keychain: readable only with the same "key".
const cipher = (key = 'k') => ({
  encrypt: (text) => Buffer.from(`${key}:${Buffer.from(text).toString('hex')}`),
  decrypt: (buffer) => {
    const [k, hex] = buffer.toString().split(':');
    if (k !== key) throw new Error('locked');
    return Buffer.from(hex, 'hex').toString();
  },
});
const asha = { sub: '1001', email: 'asha@example.com', name: 'Asha Menon' };
const ben = { sub: '2002', email: 'ben@example.com', name: 'Ben' };

test('a Mac keeps one id, and has no sign-in until it is set up', () => {
  const dir = tmp();
  const device = new Device(dir, cipher());
  assert.match(device.id, /^[0-9a-f-]{36}$/);
  assert.equal(new Device(dir, cipher()).id, device.id);
  assert.equal(device.gate(), false);
  assert.equal(device.client(), null);
  assert.equal(device.account(), null);
  assert.equal(device.needsSignIn(), false);
  assert.equal(device.dataDir(), dir, 'without sign-in the data folder is used as it is');
});

test('the sign-in setup and the token are kept out of sight', () => {
  const dir = tmp();
  const device = new Device(dir, cipher());
  device.setClient({ id: 'abc.apps.googleusercontent.com', secret: 'client-secret-value' });
  device.signIn({ profile: asha, refresh: 'refresh-token-value', drive: true });
  const onDisk = fs.readFileSync(path.join(dir, 'device.json'), 'utf8');
  assert.ok(!onDisk.includes('client-secret-value') && !onDisk.includes('refresh-token-value') && !onDisk.includes('abc.apps'));
  assert.ok(onDisk.includes('asha@example.com'), 'who is signed in is not a secret');

  const again = new Device(dir, cipher());
  assert.equal(again.gate(), true);
  assert.deepEqual(again.client(), { id: 'abc.apps.googleusercontent.com', secret: 'client-secret-value' });
  assert.deepEqual(again.account(), asha);
  assert.deepEqual(again.tokens(), { refresh: 'refresh-token-value', drive: true });
  assert.equal(again.needsSignIn(), false);

  // A keychain that will not open: still signed in by name, asked to sign in again.
  const locked = new Device(dir, cipher('another key'));
  assert.equal(locked.gate(), true);
  assert.deepEqual(locked.account(), asha);
  assert.equal(locked.tokens(), null);
  assert.equal(locked.needsSignIn(), true);
});

test('the first account gets the data that is there; every other gets a folder of its own', () => {
  const dir = tmp();
  const device = new Device(dir, cipher());
  device.setClient({ id: 'abc.apps.googleusercontent.com' });
  device.signIn({ profile: asha, refresh: 'r1', drive: true });
  assert.equal(device.owner, '1001');
  assert.equal(device.dataDir(), dir);

  device.signOut();
  assert.equal(device.account(), null);
  assert.equal(device.tokens(), null);
  assert.equal(device.gate(), true, 'signing out does not take the setup away');

  device.signIn({ profile: ben, refresh: 'r2', drive: false });
  assert.equal(device.owner, '1001', 'the owner stays');
  assert.equal(device.dataDir(), path.join(dir, 'accounts', '2002'));
  assert.deepEqual(device.tokens(), { refresh: 'r2', drive: false });

  device.signOut();
  device.signIn({ profile: asha, refresh: 'r3', drive: true });
  assert.equal(device.dataDir(), dir, 'and finds their data again');
  assert.equal(device.dataDir('../../etc'), path.join(dir, 'accounts', '.._.._etc'));
});

test('a sign-in Google has ended is remembered until the person signs in again', () => {
  const dir = tmp();
  const device = new Device(dir, cipher());
  device.setClient({ id: 'abc.apps.googleusercontent.com' });
  device.signIn({ profile: asha, refresh: 'r1', drive: true });
  device.markStale();
  assert.equal(new Device(dir, cipher()).needsSignIn(), true);
  assert.deepEqual(device.account(), asha, 'they are not thrown out of Koode');
  device.signIn({ profile: asha, refresh: 'r2', drive: true });
  assert.equal(device.needsSignIn(), false);

  device.clearClient();
  assert.equal(device.gate(), false);
  assert.equal(device.account(), null);
  assert.equal(device.tokens(), null);
  assert.equal(device.owner, '1001', 'the data on this Mac is still theirs');
});

test('without a keychain it still works, and says nothing it should not', () => {
  const dir = tmp();
  const device = new Device(dir, {});
  device.setClient({ id: 'abc.apps.googleusercontent.com', secret: 's' });
  device.signIn({ profile: asha, refresh: 'r', drive: true });
  assert.deepEqual(new Device(dir, {}).tokens(), { refresh: 'r', drive: true });
  // Garbage in the file is a Mac that starts afresh, not a crash.
  fs.writeFileSync(path.join(dir, 'device.json'), '{ not json');
  const fresh = new Device(dir, {});
  assert.equal(fresh.gate(), false);
  assert.match(fresh.id, /^[0-9a-f-]{36}$/);
});
