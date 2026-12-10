'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {
  GoogleSignIn, SignInError, tokenSource, readClientFile, buildAuthUrl, decodeIdToken, newVerifier, challengeOf, SCOPES, DRIVE_SCOPE,
} = require('../src/main/google');
const { FakeGoogle } = require('./fake-google');

// Stands in for the browser: goes to Google's page, which sends it back to Koode.
const browser = (url) => {
  fetch(url).catch(() => {});
};

async function withGoogle(run) {
  const google = new FakeGoogle();
  await google.start();
  try {
    await run(google, new GoogleSignIn({ client: { id: google.clientId, secret: google.secret }, endpoints: google.endpoints }));
  } finally {
    google.stop();
  }
}

test('the file Google gives for a desktop client is read, and other files are refused in plain words', () => {
  const file = JSON.stringify({ installed: { client_id: '123-abc.apps.googleusercontent.com', client_secret: 'shh', redirect_uris: ['http://localhost'] } });
  assert.deepEqual(readClientFile(file), { id: '123-abc.apps.googleusercontent.com', secret: 'shh' });
  assert.throws(() => readClientFile('not json'), (error) => error instanceof SignInError && error.code === 'client_file');
  assert.throws(() => readClientFile(JSON.stringify({ web: { client_id: '1.apps.googleusercontent.com' } })), (error) => error.code === 'client_type' && /Desktop app/.test(error.message));
  assert.throws(() => readClientFile(JSON.stringify({ installed: { client_id: 'something else' } })), (error) => error.code === 'client_file');
});

test('the sign-in address asks for the person and Koode’s own Drive files only, with PKCE', () => {
  const verifier = newVerifier();
  assert.match(verifier, /^[A-Za-z0-9_-]{43,128}$/);
  assert.equal(challengeOf(verifier), crypto.createHash('sha256').update(verifier).digest('base64url'));
  const url = new URL(buildAuthUrl({ clientId: 'c.apps.googleusercontent.com', redirectUri: 'http://127.0.0.1:5000', state: 'st', challenge: 'ch', loginHint: 'a@b.c' }));
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  const q = Object.fromEntries(url.searchParams);
  assert.deepEqual(q, {
    client_id: 'c.apps.googleusercontent.com', redirect_uri: 'http://127.0.0.1:5000', response_type: 'code',
    scope: `openid email profile ${DRIVE_SCOPE}`, code_challenge: 'ch', code_challenge_method: 'S256', state: 'st', login_hint: 'a@b.c',
  });
  assert.ok(!SCOPES.includes('https://www.googleapis.com/auth/drive'), 'never the whole Drive');
});

test('signing in through the browser gives who it is and a lasting sign-in', async () => {
  await withGoogle(async (google, auth) => {
    const result = await auth.signIn({ open: browser });
    assert.deepEqual(result.profile, { sub: '1001', email: 'asha@example.com', name: 'Asha Menon' });
    assert.match(result.refresh, /^refresh-/);
    assert.match(result.access, /^access-/);
    assert.equal(result.drive, true);
    assert.ok(result.expiresAt > Date.now() + 50 * 60 * 1000);
    assert.equal(auth.pending, null);

    // Later: a new access token from the lasting sign-in.
    const again = await auth.refresh(result.refresh);
    assert.match(again.access, /^access-/);
    assert.notEqual(again.access, result.access);
    assert.equal(again.drive, true);
  });
});

test('a sign-in that is refused, cancelled or left unfinished says so and leaves nothing waiting', async () => {
  await withGoogle(async (google, auth) => {
    google.denyNext = true;
    await assert.rejects(auth.signIn({ open: browser }), (error) => error.code === 'denied' && /cancelled in the browser/.test(error.message));

    const waiting = auth.signIn({ open: () => {} });
    await assert.rejects(auth.signIn({ open: () => {} }), (error) => error.code === 'busy');
    auth.cancel();
    await assert.rejects(waiting, (error) => error.code === 'cancelled');

    // Google turns away an address that is not a tester on its own page and never answers Koode, so
    // the wait running out is also where Koode has to say what to do about that.
    await assert.rejects(auth.signIn({ open: () => {}, timeoutMs: 30 }), (error) => error.code === 'timeout' && /still being tested/.test(error.message) && /Test users/.test(error.message));
    await assert.rejects(auth.signIn({ open: () => { throw new Error('no browser'); } }), (error) => error.code === 'browser');
    assert.equal(auth.pending, null);

    // After all that, a sign-in still goes through.
    assert.equal((await auth.signIn({ open: browser })).profile.sub, '1001');
  });
});

test('an answer that does not belong to the sign-in that was started is not taken', async () => {
  await withGoogle(async (google, auth) => {
    let address = '';
    const signing = auth.signIn({
      open: (url) => {
        address = new URL(url).searchParams.get('redirect_uri');
        // Someone else calls the listener first, with a code of their own.
        fetch(`${address}/?code=stolen&state=guess`).then((response) => {
          assert.equal(response.status, 400);
          return fetch(url);
        }).catch(() => {});
      },
    });
    const result = await signing;
    assert.equal(result.profile.email, 'asha@example.com');
    // The listener is gone once the sign-in is done.
    await assert.rejects(fetch(`${address}/?code=x&state=y`));
  });
});

test('a person can leave out Drive, and Koode notices', async () => {
  await withGoogle(async (google, auth) => {
    google.withoutDrive = true;
    const result = await auth.signIn({ open: browser });
    assert.equal(result.drive, false);
    assert.equal(result.profile.sub, '1001');
  });
});

test('a wrong client and a sign-in that Google has ended are told apart', async () => {
  await withGoogle(async (google) => {
    const wrong = new GoogleSignIn({ client: { id: google.clientId, secret: 'not the secret' }, endpoints: google.endpoints });
    await assert.rejects(wrong.signIn({ open: browser }), (error) => error.code === 'client' && /Desktop app/.test(error.message));

    const auth = new GoogleSignIn({ client: { id: google.clientId, secret: google.secret }, endpoints: google.endpoints });
    const { refresh } = await auth.signIn({ open: browser });
    google.revoked = true;
    await assert.rejects(auth.refresh(refresh), (error) => error.code === 'expired' && /Sign in with Google again/.test(error.message));

    const offline = new GoogleSignIn({ client: { id: google.clientId, secret: google.secret }, endpoints: google.endpoints, fetchImpl: async () => { throw new Error('down'); } });
    await assert.rejects(offline.refresh(refresh), (error) => error.code === 'offline');
  });
});

test('who signed in is only believed when the answer was made for this client', () => {
  const token = (claims) => `${Buffer.from('{}').toString('base64url')}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;
  const good = { iss: 'https://accounts.google.com', aud: 'me.apps.googleusercontent.com', sub: '7', email: 'a@b.c', name: 'A', exp: Math.floor(Date.now() / 1000) + 600 };
  assert.deepEqual(decodeIdToken(token(good), 'me.apps.googleusercontent.com'), { sub: '7', email: 'a@b.c', name: 'A' });
  assert.throws(() => decodeIdToken(token({ ...good, aud: 'someone-else' }), 'me.apps.googleusercontent.com'), /not meant for this copy/);
  assert.throws(() => decodeIdToken(token({ ...good, iss: 'https://evil.example' }), 'me.apps.googleusercontent.com'), /not meant for this copy/);
  assert.throws(() => decodeIdToken(token({ ...good, exp: 1 }), 'me.apps.googleusercontent.com'), /run out/);
  assert.throws(() => decodeIdToken('garbage', 'me.apps.googleusercontent.com'), /did not say who/);
});

test('access tokens are handed out from one renewal until they are about to run out', async () => {
  let made = 0;
  let clock = 1_000_000;
  const auth = { refresh: async (token) => ({ access: `${token}-access-${(made += 1)}`, expiresAt: clock + 3600 * 1000 }) };
  const token = tokenSource({ auth, refreshToken: 'r', now: () => clock });
  const [a, b] = await Promise.all([token(), token()]);
  assert.equal(a, 'r-access-1');
  assert.equal(b, 'r-access-1', 'two askers share one renewal');
  assert.equal(await token(), 'r-access-1');
  clock += 3590 * 1000;
  assert.equal(await token(), 'r-access-2', 'renewed a minute before the end');
  assert.equal(await token({ fresh: true }), 'r-access-3');
});
