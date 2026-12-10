'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Drive, DriveError, md5, quoted, ONE_REQUEST_LIMIT } = require('../src/main/drive');
const { GoogleSignIn, tokenSource } = require('../src/main/google');
const { FakeGoogle, FOLDER_TYPE } = require('./fake-google');

// A Google with one person signed in, and a Drive client for them.
async function signedIn(run, { withoutDrive = false } = {}) {
  const google = new FakeGoogle();
  await google.start();
  try {
    google.withoutDrive = withoutDrive;
    const auth = new GoogleSignIn({ client: { id: google.clientId, secret: google.secret }, endpoints: google.endpoints });
    const { refresh } = await auth.signIn({ open: (url) => { fetch(url).catch(() => {}); } });
    const waits = [];
    const drive = new Drive({ token: tokenSource({ auth, refreshToken: refresh }), base: google.url, wait: async (ms) => { waits.push(ms); } });
    await run({ google, drive, auth, refresh, waits });
  } finally {
    google.stop();
  }
}

test('a folder and files in it: made, found again, changed, read back, binned', async () => {
  await signedIn(async ({ google, drive }) => {
    const folder = await drive.createFolder({ name: 'Koode App Data', appProperties: { koode: 'root' } });
    assert.equal(folder.mimeType, FOLDER_TYPE);
    assert.deepEqual(folder.parents, ['root']);

    const text = JSON.stringify({ title: 'വിളി', lines: 3 });
    const made = await drive.upload({ name: 'A session.json', parent: folder.id, appProperties: { koode: 'item', k: 'session/s-1', u: '10' }, content: text });
    assert.equal(made.name, 'A session.json');
    assert.equal(made.md5Checksum, md5(Buffer.from(text)));
    assert.deepEqual(made.parents, [folder.id]);
    assert.equal((await drive.download(made.id)).toString('utf8'), text, 'Malayalam comes back as it went');

    const found = await drive.list(`appProperties has { key='koode' and value='item' } and trashed = false`);
    assert.deepEqual(found.map((f) => [f.id, f.appProperties.k]), [[made.id, 'session/s-1']]);
    assert.deepEqual((await drive.list(`appProperties has { key='koode' and value='root' } and trashed = false`)).map((f) => f.id), [folder.id]);

    const changed = await drive.upload({ id: made.id, name: 'Renamed.json', appProperties: { u: '20' }, content: 'new contents' });
    assert.equal(changed.id, made.id);
    assert.equal(changed.name, 'Renamed.json');
    assert.deepEqual(changed.appProperties, { koode: 'item', k: 'session/s-1', u: '20' });
    assert.equal(changed.md5Checksum, md5('new contents'));
    assert.ok(changed.modifiedTime > made.modifiedTime);

    await drive.trash(made.id);
    assert.deepEqual(await drive.list(`appProperties has { key='koode' and value='item' } and trashed = false`), []);
    assert.equal((await drive.about(made.id)).trashed, true, 'in the bin, not gone');
    assert.equal(google.files().length, 1);
  });
});

test('a long list comes in pages, and a large file goes up in a session of its own', async () => {
  await signedIn(async ({ google, drive }) => {
    const folder = await drive.createFolder({ name: 'F' });
    for (let i = 0; i < 5; i += 1) await drive.upload({ name: `n${i}.json`, parent: folder.id, appProperties: { koode: 'item' }, content: `{"n":${i}}` });
    google.pageLimit = 2;
    const all = await drive.list(`'${folder.id}' in parents and trashed = false`);
    assert.deepEqual(all.map((f) => f.name).sort(), ['n0.json', 'n1.json', 'n2.json', 'n3.json', 'n4.json']);

    const big = Buffer.alloc(ONE_REQUEST_LIMIT + 1234, 'ക');
    google.requests.length = 0;
    const made = await drive.upload({ name: 'big.json', parent: folder.id, appProperties: { koode: 'item', k: 'mode/big' }, content: big });
    assert.equal(made.md5Checksum, md5(big));
    assert.deepEqual(google.requests, ['POST /upload/drive/v3/files', `PUT ${new URL(google.url).pathname.replace(/\/$/, '')}/upload/session/${google.requests[1].split('/').pop()}`]);
    assert.ok((await drive.download(made.id)).equals(big));
    // And new contents for it the same way.
    const again = await drive.upload({ id: made.id, name: 'big.json', content: Buffer.concat([big, Buffer.from('!')]) });
    assert.equal(again.id, made.id);
    assert.equal(Number((await drive.about(made.id)).size || again.size), big.length + 1);
  });
});

test('an access token that ran out is renewed without anyone noticing', async () => {
  await signedIn(async ({ google, drive }) => {
    const folder = await drive.createFolder({ name: 'F' });
    google.expireAccessTokens();
    const made = await drive.upload({ name: 'after.json', parent: folder.id, content: '{}' });
    assert.equal(made.name, 'after.json');
  });
});

test('trouble on Google’s side is tried again; trouble that will not pass is named', async () => {
  await signedIn(async ({ google, drive, waits }) => {
    const folder = await drive.createFolder({ name: 'F' });
    google.failures.push({ status: 503 }, { status: 403, reason: 'userRateLimitExceeded' });
    assert.equal((await drive.list(`'${folder.id}' in parents`)).length, 0);
    assert.deepEqual(waits, [500, 1000], 'it waited longer each time');

    google.failures.push({ status: 500 }, { status: 500 }, { status: 500 }, { status: 500 });
    await assert.rejects(drive.list(`'${folder.id}' in parents`), (error) => error instanceof DriveError && error.code === 'busy');

    google.full = true;
    await assert.rejects(drive.upload({ name: 'x', parent: folder.id, content: 'x' }), (error) => error.code === 'full' && /Drive is full/.test(error.message));
    google.full = false;

    await assert.rejects(drive.download('no-such-file'), (error) => error.code === 'gone');
    google.failures.push({ status: 403, reason: 'accessNotConfigured' });
    await assert.rejects(drive.list('x'), (error) => error.code === 'setup' && /Drive API is not turned on/.test(error.message));
    await assert.rejects(drive.upload({ id: 'no-such-file', name: 'x', content: 'x' }), (error) => error.code === 'gone');

    google.revoked = true;
    google.expireAccessTokens();
    await assert.rejects(drive.list(`'${folder.id}' in parents`), (error) => error.code === 'expired', 'the sign-in itself has ended');

    const offline = new Drive({ token: async () => 't', base: google.url, fetchImpl: async () => { throw new Error('down'); }, wait: async () => {} });
    await assert.rejects(offline.list('x'), (error) => error.code === 'offline');
  });
});

test('without leave to use Drive, the answer says what to do', async () => {
  await signedIn(async ({ drive }) => {
    await assert.rejects(drive.createFolder({ name: 'F' }), (error) => error.code === 'scope' && /Google Drive box ticked/.test(error.message));
  }, { withoutDrive: true });
});

test('a name with a quote in it cannot break a search', () => {
  assert.equal(quoted("it's"), "'it\\'s'");
  assert.equal(quoted('a\\b'), "'a\\\\b'");
});
