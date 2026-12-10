'use strict';

// Signing in with Google, the way Google asks desktop apps to do it: the
// person's own browser opens Google's page, and Google sends them back to a
// listener that Koode opens on this computer for that one sign-in. Koode never
// sees a password, and no sign-in page is shown inside Koode.
// (developers.google.com/identity/protocols/oauth2/native-app)
//
// What comes back: who signed in, and a token with which Koode can reach the
// files it has itself put in that person's Google Drive (drive.js).
//
// No Electron here, so that it can be tested with plain Node.

const http = require('node:http');
const crypto = require('node:crypto');

const ENDPOINTS = {
  auth: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
};
// "See, edit, create and delete only the specific Google Drive files you use
// with this app": the folder Koode makes and what it puts there, nothing else
// in the person's Drive.
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const SCOPES = ['openid', 'email', 'profile', DRIVE_SCOPE];
const SIGN_IN_TIMEOUT_MS = 5 * 60 * 1000;
const ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);

// code: client_file | client_type | busy | browser | timeout | denied |
//       cancelled | client | expired | offline | answer
class SignInError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'SignInError';
    this.code = code;
  }
}

function base64url(buffer) {
  return Buffer.from(buffer).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// PKCE: a secret made for one sign-in, and what Google is shown of it.
function newVerifier() {
  return base64url(crypto.randomBytes(48));
}

function challengeOf(verifier) {
  return base64url(crypto.createHash('sha256').update(verifier).digest());
}

// The file Google offers to download when an OAuth client of the type
// "Desktop app" is made: { "installed": { "client_id": …, "client_secret": … } }.
// The secret in it is not one that can be kept (Google says as much: a desktop
// app is a public client), but Koode still keeps it out of sight, with the keys.
function readClientFile(text) {
  let file;
  try {
    file = JSON.parse(String(text));
  } catch {
    throw new SignInError('That is not the file Google gives for an OAuth client. It is a .json file, downloaded from the Clients page.', 'client_file');
  }
  if (file && file.web && !file.installed) {
    throw new SignInError('This file is for a client of the type “Web application”. Koode needs one of the type “Desktop app”.', 'client_type');
  }
  const client = file && (file.installed || file);
  const id = client && typeof client.client_id === 'string' ? client.client_id.trim() : '';
  const secret = client && typeof client.client_secret === 'string' ? client.client_secret.trim() : '';
  if (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(id)) {
    throw new SignInError('There is no Google client ID in that file. Download the .json file of the “Desktop app” client again.', 'client_file');
  }
  return { id, secret };
}

function buildAuthUrl({ endpoint = ENDPOINTS.auth, clientId, redirectUri, scopes = SCOPES, state, challenge, loginHint = '' }) {
  const url = new URL(endpoint);
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', scopes.join(' '));
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', state);
  if (loginHint) url.searchParams.set('login_hint', loginHint);
  return url.toString();
}

// Who signed in, read from the ID token. It came straight from Google's token
// endpoint over TLS, which is what vouches for it; what is checked here is
// that it was made for this client and has not run out.
function decodeIdToken(idToken, clientId, now = Date.now()) {
  let claims;
  try {
    claims = JSON.parse(Buffer.from(String(idToken).split('.')[1], 'base64url').toString('utf8'));
  } catch {
    throw new SignInError('Google did not say who signed in.', 'answer');
  }
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!claims.sub || !ISSUERS.has(claims.iss) || !audience.includes(clientId)) {
    throw new SignInError('Google’s answer was not meant for this copy of Koode.', 'answer');
  }
  if (Number(claims.exp) * 1000 < now - 5 * 60 * 1000) throw new SignInError('Google’s answer had already run out. Check the clock of this Mac.', 'answer');
  return {
    sub: String(claims.sub),
    email: typeof claims.email === 'string' ? claims.email : '',
    name: typeof claims.name === 'string' ? claims.name : '',
  };
}

// The little page the browser shows when Google has sent the person back.
function answerPage(title, text) {
  const safe = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Koode</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#14111a;color:#ece8f3;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
main{max-width:30rem;padding:2rem;text-align:center}h1{font-size:1.4rem;margin:0 0 .6rem}p{margin:0;color:#b5aec2}</style></head>
<body><main><h1>${safe(title)}</h1><p>${safe(text)}</p></main></body></html>`;
}

function sendPage(res, status, title, text) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'close' });
  res.end(answerPage(title, text));
}

function listenOnLoopback() {
  return new Promise((resolve, reject) => {
    const server = http.createServer();
    server.once('error', reject);
    // A port of the system's choosing, reachable from this computer only.
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

class GoogleSignIn {
  // client: { id, secret } from readClientFile.
  constructor({ client, endpoints = {}, fetchImpl = globalThis.fetch, now = Date.now }) {
    this.client = client;
    this.endpoints = { ...ENDPOINTS, ...endpoints };
    this.fetch = fetchImpl;
    this.now = now;
    this.pending = null;
  }

  // Opens Google's page with `open(url)` and waits for the person to come
  // back. Resolves to { profile, refresh, access, expiresAt, scopes, drive }.
  async signIn({ open, loginHint = '', timeoutMs = SIGN_IN_TIMEOUT_MS } = {}) {
    if (this.pending) throw new SignInError('A sign-in is already going on. Finish it in the browser, or cancel it.', 'busy');
    // Taken at once, before anything is waited for, so that a second call
    // made in the same moment is told that one is going on.
    let cancelled = false;
    this.pending = { reject: () => { cancelled = true; } };
    const verifier = newVerifier();
    const state = base64url(crypto.randomBytes(24));
    let server;
    let port;
    try {
      ({ server, port } = await listenOnLoopback());
    } catch (error) {
      this.pending = null;
      throw new SignInError('Koode could not open a place on this Mac for Google to answer to.', 'browser');
    }
    const redirectUri = `http://127.0.0.1:${port}`;
    const url = buildAuthUrl({
      endpoint: this.endpoints.auth, clientId: this.client.id, redirectUri, state, challenge: challengeOf(verifier), loginHint,
    });
    let timer = null;
    const answered = new Promise((resolve, reject) => {
      this.pending = { reject };
      if (cancelled) reject(new SignInError('Sign-in was cancelled.', 'cancelled'));
      timer = setTimeout(() => reject(new SignInError('Nobody finished signing in. If Google said that Koode is still being tested, the person who set it up has to add that Google address in Google Cloud, under Audience › Test users.', 'timeout')), timeoutMs);
      server.on('request', (req, res) => {
        const at = new URL(req.url, redirectUri);
        const query = at.searchParams;
        if (at.pathname !== '/' || (!query.has('code') && !query.has('error'))) {
          res.writeHead(404, { Connection: 'close' });
          res.end();
          return;
        }
        if (query.get('state') !== state) {
          // Not the answer to the sign-in that was started here: left unanswered, and the wait goes on.
          sendPage(res, 400, 'This is not the sign-in Koode started', 'Go back to Koode and start signing in from there.');
          return;
        }
        if (query.has('error')) {
          sendPage(res, 200, 'Not signed in', 'Nothing was changed. You can go back to Koode and try again.');
          const denied = query.get('error') === 'access_denied';
          reject(new SignInError(denied ? 'Sign-in was cancelled in the browser.' : `Google would not sign in (${String(query.get('error')).slice(0, 60)}).`, 'denied'));
          return;
        }
        resolve({ code: query.get('code'), res });
      });
    });
    answered.catch(() => {}); // the wait below is what answers a refusal
    try {
      // The browser is opened and not waited for: what is waited for is Google
      // sending the person back. If no browser opens, that ends the wait.
      Promise.resolve().then(() => open(url)).catch(() => {
        if (this.pending) this.pending.reject(new SignInError('The browser could not be opened for the sign-in.', 'browser'));
      });
      const { code, res } = await answered;
      try {
        const result = await this._exchange({ code, verifier, redirectUri });
        sendPage(res, 200, 'You are signed in', 'Go back to Koode. This tab can be closed.');
        return result;
      } catch (error) {
        sendPage(res, 200, 'Not signed in', 'Something went wrong on the way back. Koode says what.');
        throw error;
      }
    } finally {
      clearTimeout(timer);
      this.pending = null;
      server.close();
      if (server.closeAllConnections) server.closeAllConnections();
    }
  }

  // Gives up the sign-in that is waiting for the browser, if there is one.
  cancel() {
    if (this.pending) this.pending.reject(new SignInError('Sign-in was cancelled.', 'cancelled'));
  }

  async _token(form) {
    const body = new URLSearchParams({ client_id: this.client.id, ...form });
    if (this.client.secret) body.set('client_secret', this.client.secret);
    let response;
    try {
      response = await this.fetch(this.endpoints.token, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });
    } catch {
      throw new SignInError('Could not reach Google. Check the internet connection.', 'offline');
    }
    let answer = {};
    try {
      answer = await response.json();
    } catch { /* an answer that is not JSON is treated as an error below */ }
    if (!response.ok || answer.error) {
      const error = String(answer.error || response.status);
      if (error === 'invalid_grant') throw new SignInError('This sign-in is no longer good. Sign in with Google again.', 'expired');
      if (error === 'invalid_client' || error === 'unauthorized_client') {
        throw new SignInError('Google does not accept the sign-in setup of this copy of Koode (the OAuth client). It has to be a “Desktop app” client that still exists.', 'client');
      }
      throw new SignInError(`Google would not finish the sign-in (${error.slice(0, 60)}).`, 'answer');
    }
    return answer;
  }

  _granted(answer) {
    const scopes = String(answer.scope || '').split(/\s+/).filter(Boolean);
    return {
      access: String(answer.access_token || ''),
      expiresAt: this.now() + Math.max(60, Number(answer.expires_in) || 3600) * 1000,
      scopes,
      // People can untick single permissions on Google's page.
      drive: scopes.includes(DRIVE_SCOPE),
    };
  }

  async _exchange({ code, verifier, redirectUri }) {
    const answer = await this._token({ code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: redirectUri });
    if (!answer.refresh_token || !answer.access_token) throw new SignInError('Google did not give Koode a lasting sign-in. Try once more.', 'answer');
    return {
      profile: decodeIdToken(answer.id_token, this.client.id, this.now()),
      refresh: String(answer.refresh_token),
      ...this._granted(answer),
    };
  }

  // A fresh access token for a sign-in made earlier. Throws SignInError with
  // code 'expired' when Google no longer accepts that sign-in.
  async refresh(refreshToken) {
    const answer = await this._token({ grant_type: 'refresh_token', refresh_token: refreshToken });
    if (!answer.access_token) throw new SignInError('Google did not renew the sign-in.', 'answer');
    return this._granted(answer);
  }
}

// Hands out access tokens for one sign-in, renewing them a little before they
// run out. `fresh` asks for a new one now (after Google refused the last).
function tokenSource({ auth, refreshToken, now = Date.now }) {
  let current = null;
  let renewing = null;
  return async ({ fresh = false } = {}) => {
    if (!fresh && current && current.expiresAt - now() > 60 * 1000) return current.access;
    if (!renewing) {
      renewing = auth.refresh(refreshToken).then((granted) => {
        current = granted;
        return granted.access;
      }).finally(() => {
        renewing = null;
      });
    }
    return renewing;
  };
}

module.exports = {
  GoogleSignIn, SignInError, tokenSource, readClientFile, buildAuthUrl, decodeIdToken, newVerifier, challengeOf,
  ENDPOINTS, SCOPES, DRIVE_SCOPE,
};
