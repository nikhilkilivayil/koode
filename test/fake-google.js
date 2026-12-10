'use strict';

// A stand-in for Google, for the tests: the sign-in page (which says yes at
// once), the token endpoint, and the part of the Drive API that Koode uses.
// Each account that signs in has a Drive of its own, kept in memory.
//
// It checks what the real one checks (client, PKCE, redirect address, token),
// so that a sign-in that passes here is put together the way Google wants it.

const http = require('node:http');
const crypto = require('node:crypto');

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const FOLDER_TYPE = 'application/vnd.google-apps.folder';
const b64url = (value) => Buffer.from(value).toString('base64url');

class FakeGoogle {
  constructor({ clientId = 'koode-test.apps.googleusercontent.com', secret = 'test-client-secret' } = {}) {
    this.clientId = clientId;
    this.secret = secret;
    // Who signs in next, and how the fake behaves; tests change these.
    this.account = { sub: '1001', email: 'asha@example.com', name: 'Asha Menon' };
    this.denyNext = false; // the person presses Cancel on Google's page
    this.withoutDrive = false; // the person unticks the Drive permission
    this.revoked = false; // Google no longer accepts the lasting sign-in
    this.full = false; // the Drive has no room
    this.failures = []; // [{ status, reason }] answered to the next Drive requests, in order
    this.pageLimit = 1000;
    this.codes = new Map();
    this.refreshTokens = new Map(); // token -> { sub, scope }
    this.accessTokens = new Map(); // token -> sub
    this.drives = new Map(); // sub -> Map(id -> file)
    this.uploads = new Map(); // resumable sessions
    this.requests = []; // 'METHOD /path' of every Drive request, for the tests to count
    this.counter = 0;
    this.server = null;
    this.url = '';
  }

  start() {
    return new Promise((resolve) => {
      this.server = http.createServer((req, res) => {
        const chunks = [];
        req.on('data', (chunk) => chunks.push(chunk));
        req.on('end', () => {
          this._route(req, res, Buffer.concat(chunks)).catch((error) => {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: { message: String(error && error.stack) } }));
          });
        });
      });
      this.server.listen(0, '127.0.0.1', () => {
        this.url = `http://127.0.0.1:${this.server.address().port}`;
        resolve(this.url);
      });
    });
  }

  stop() {
    if (!this.server) return;
    this.server.close();
    if (this.server.closeAllConnections) this.server.closeAllConnections();
  }

  get endpoints() {
    return { auth: `${this.url}/o/oauth2/v2/auth`, token: `${this.url}/token` };
  }

  // The Drive of one account (the one that signs in next, unless told).
  drive(sub = this.account.sub) {
    if (!this.drives.has(sub)) this.drives.set(sub, new Map());
    return this.drives.get(sub);
  }

  // What is in that Drive and not in its bin, for the tests to look at.
  files(sub = this.account.sub) {
    return [...this.drive(sub).values()].filter((file) => !file.trashed);
  }

  // Every access token handed out so far stops working, as after an hour.
  expireAccessTokens() {
    this.accessTokens.clear();
  }

  _json(res, status, body, headers = {}) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=UTF-8', ...headers });
    res.end(JSON.stringify(body));
  }

  _problem(res, status, reason, message = reason) {
    this._json(res, status, { error: { code: status, message, errors: [{ domain: 'global', reason, message }] } });
  }

  async _route(req, res, body) {
    const at = new URL(req.url, this.url);
    const route = `${req.method} ${at.pathname}`;
    if (route === 'GET /o/oauth2/v2/auth') return this._authorize(at, res);
    if (route === 'POST /token') return this._token(new URLSearchParams(body.toString('utf8')), res);
    if (at.pathname.startsWith('/__')) return this._control(req, at, res, body);
    if (at.pathname.startsWith('/drive/v3/') || at.pathname.startsWith('/upload/')) return this._drive(req, at, res, body);
    res.writeHead(404);
    return res.end();
  }

  // ---- sign-in ----------------------------------------------------------------

  _authorize(at, res) {
    const q = at.searchParams;
    const redirect = q.get('redirect_uri') || '';
    const bad = (why) => {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      res.end(`Error 400: ${why}`);
    };
    if (q.get('client_id') !== this.clientId) return bad('invalid_client');
    if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(redirect)) return bad('redirect_uri_mismatch');
    if (q.get('response_type') !== 'code') return bad('unsupported_response_type');
    if (q.get('code_challenge_method') !== 'S256' || !q.get('code_challenge')) return bad('pkce_required');
    const back = new URL(redirect);
    back.searchParams.set('state', q.get('state') || '');
    if (this.denyNext) {
      this.denyNext = false;
      back.searchParams.set('error', 'access_denied');
    } else {
      const code = `code-${(this.counter += 1)}-${crypto.randomBytes(6).toString('hex')}`;
      let scopes = (q.get('scope') || '').split(' ').filter(Boolean);
      if (this.withoutDrive) scopes = scopes.filter((scope) => scope !== DRIVE_SCOPE);
      this.codes.set(code, { challenge: q.get('code_challenge'), redirect, scope: scopes.join(' '), account: { ...this.account } });
      back.searchParams.set('code', code);
    }
    res.writeHead(302, { Location: back.toString() });
    return res.end();
  }

  _access(sub) {
    const token = `access-${(this.counter += 1)}-${crypto.randomBytes(6).toString('hex')}`;
    this.accessTokens.set(token, sub);
    return token;
  }

  _token(form, res) {
    const refuse = (error) => this._json(res, error === 'invalid_client' ? 401 : 400, { error });
    if (form.get('client_id') !== this.clientId || (this.secret && form.get('client_secret') !== this.secret)) return refuse('invalid_client');
    if (form.get('grant_type') === 'authorization_code') {
      const grant = this.codes.get(form.get('code'));
      this.codes.delete(form.get('code'));
      const challenge = b64url(crypto.createHash('sha256').update(form.get('code_verifier') || '').digest());
      if (!grant || grant.redirect !== form.get('redirect_uri') || grant.challenge !== challenge) return refuse('invalid_grant');
      const refresh = `refresh-${(this.counter += 1)}-${crypto.randomBytes(8).toString('hex')}`;
      this.refreshTokens.set(refresh, { sub: grant.account.sub, scope: grant.scope });
      const claims = {
        iss: 'https://accounts.google.com', aud: this.clientId, sub: grant.account.sub, email: grant.account.email, name: grant.account.name,
        exp: Math.floor(Date.now() / 1000) + 3600,
      };
      return this._json(res, 200, {
        access_token: this._access(grant.account.sub),
        expires_in: 3599,
        refresh_token: refresh,
        scope: grant.scope,
        token_type: 'Bearer',
        id_token: `${b64url('{"alg":"RS256"}')}.${b64url(JSON.stringify(claims))}.${b64url('signature')}`,
      });
    }
    if (form.get('grant_type') === 'refresh_token') {
      const known = this.refreshTokens.get(form.get('refresh_token'));
      if (!known || this.revoked) return refuse('invalid_grant');
      return this._json(res, 200, { access_token: this._access(known.sub), expires_in: 3599, scope: known.scope, token_type: 'Bearer' });
    }
    return refuse('unsupported_grant_type');
  }

  // ---- Drive --------------------------------------------------------------------

  _view(file) {
    const view = { id: file.id, name: file.name, mimeType: file.mimeType, modifiedTime: file.modifiedTime, appProperties: { ...file.appProperties }, parents: [...file.parents], trashed: file.trashed };
    if (file.mimeType !== FOLDER_TYPE) {
      view.md5Checksum = crypto.createHash('md5').update(file.content).digest('hex');
      view.size = String(file.content.length);
    }
    return view;
  }

  _matches(file, query) {
    let rest = query;
    const props = [];
    rest = rest.replace(/appProperties has \{ key='([^']*)' and value='([^']*)' \}/g, (_all, key, value) => {
      props.push([key, value]);
      return 'TRUE';
    });
    for (const clause of rest.split(' and ').map((part) => part.trim())) {
      let m;
      if (clause === 'TRUE' || clause === '') continue;
      if (clause === 'trashed = false') {
        if (file.trashed) return false;
      } else if ((m = clause.match(/^'([^']*)' in parents$/))) {
        if (!file.parents.includes(m[1])) return false;
      } else if ((m = clause.match(/^mimeType = '([^']*)'$/))) {
        if (file.mimeType !== m[1]) return false;
      } else {
        throw new Error(`fake Drive does not understand the query clause: ${clause}`);
      }
    }
    return props.every(([key, value]) => file.appProperties[key] === value);
  }

  _put(files, { id = null, meta = {}, content = null, mimeType = null }) {
    let file = id ? files.get(id) : null;
    if (id && !file) return null;
    if (!file) {
      file = {
        id: `file-${(this.counter += 1)}-${crypto.randomBytes(4).toString('hex')}`,
        name: 'Untitled', mimeType: 'application/octet-stream', parents: ['root'], appProperties: {}, content: Buffer.alloc(0), trashed: false,
      };
      files.set(file.id, file);
    }
    if (typeof meta.name === 'string') file.name = meta.name;
    if (meta.mimeType) file.mimeType = meta.mimeType;
    else if (mimeType) file.mimeType = mimeType;
    if (!id && Array.isArray(meta.parents)) file.parents = [...meta.parents];
    if (meta.appProperties) file.appProperties = { ...file.appProperties, ...meta.appProperties };
    if (typeof meta.trashed === 'boolean') file.trashed = meta.trashed;
    if (content) file.content = content;
    // Later than any time given out before, as on the real Drive.
    this.clock = Math.max(Date.now(), (this.clock || 0) + 1);
    file.modifiedTime = new Date(this.clock).toISOString();
    return file;
  }

  _drive(req, at, res, body) {
    const sub = this.accessTokens.get(String(req.headers.authorization || '').replace(/^Bearer /, ''));
    this.requests.push(`${req.method} ${at.pathname}`);
    if (!sub) return this._problem(res, 401, 'authError', 'Invalid Credentials');
    if (this.failures.length) {
      const failure = this.failures.shift();
      return this._problem(res, failure.status, failure.reason || 'backendError');
    }
    const grant = [...this.refreshTokens.values()].find((known) => known.sub === sub);
    if (!grant || !grant.scope.split(' ').includes(DRIVE_SCOPE)) return this._problem(res, 403, 'insufficientPermissions', 'Request had insufficient authentication scopes.');
    const files = this.drive(sub);
    const type = String(req.headers['content-type'] || '');
    const uploading = at.pathname.startsWith('/upload/');
    if (uploading && this.full) return this._problem(res, 403, 'storageQuotaExceeded', 'The user has exceeded their Drive storage quota.');

    // A large file: opened with its description, then sent to the address given.
    let m = at.pathname.match(/^\/upload\/session\/([\w-]+)$/);
    if (m && req.method === 'PUT') {
      const open = this.uploads.get(m[1]);
      this.uploads.delete(m[1]);
      if (!open || open.sub !== sub || Number(open.length) !== body.length) return this._problem(res, 400, 'badRequest');
      const file = this._put(files, { id: open.id, meta: open.meta, content: body, mimeType: open.mimeType });
      return file ? this._json(res, 200, this._view(file)) : this._problem(res, 404, 'notFound');
    }
    m = at.pathname.match(/^\/upload\/drive\/v3\/files(?:\/([\w-]+))?$/);
    if (m && (req.method === 'POST' || req.method === 'PATCH') && Boolean(m[1]) === (req.method === 'PATCH')) {
      if (m[1] && !files.has(m[1])) return this._problem(res, 404, 'notFound');
      if (at.searchParams.get('uploadType') === 'resumable') {
        const session = `up-${(this.counter += 1)}`;
        this.uploads.set(session, { sub, id: m[1] || null, meta: JSON.parse(body.toString('utf8')), mimeType: req.headers['x-upload-content-type'], length: req.headers['x-upload-content-length'] });
        res.writeHead(200, { Location: `${this.url}/upload/session/${session}` });
        return res.end();
      }
      const boundary = (type.match(/boundary=([^;]+)/) || [])[1];
      if (at.searchParams.get('uploadType') !== 'multipart' || !boundary) return this._problem(res, 400, 'badRequest');
      const text = body.toString('latin1');
      const parts = text.split(`--${boundary}`).slice(1, -1).map((part) => {
        const cut = part.indexOf('\r\n\r\n');
        return { head: part.slice(0, cut), data: Buffer.from(part.slice(cut + 4, part.length - 2), 'latin1') };
      });
      if (parts.length !== 2) return this._problem(res, 400, 'badRequest');
      const file = this._put(files, {
        id: m[1] || null,
        meta: JSON.parse(parts[0].data.toString('utf8')),
        content: parts[1].data,
        mimeType: (parts[1].head.match(/Content-Type: ([^\r\n]+)/i) || [])[1],
      });
      return this._json(res, 200, this._view(file));
    }

    if (at.pathname === '/drive/v3/files' && req.method === 'GET') {
      const found = [...files.values()].filter((file) => this._matches(file, at.searchParams.get('q') || ''));
      const from = Number(at.searchParams.get('pageToken') || 0);
      const size = Math.min(this.pageLimit, Number(at.searchParams.get('pageSize')) || 100);
      const page = { files: found.slice(from, from + size).map((file) => this._view(file)) };
      if (from + size < found.length) page.nextPageToken = String(from + size);
      return this._json(res, 200, page);
    }
    if (at.pathname === '/drive/v3/files' && req.method === 'POST') {
      return this._json(res, 200, this._view(this._put(files, { meta: JSON.parse(body.toString('utf8')) })));
    }
    m = at.pathname.match(/^\/drive\/v3\/files\/([\w-]+)$/);
    if (m) {
      const file = files.get(m[1]);
      if (!file) return this._problem(res, 404, 'notFound', `File not found: ${m[1]}.`);
      if (req.method === 'GET' && at.searchParams.get('alt') === 'media') {
        res.writeHead(200, { 'Content-Type': file.mimeType });
        return res.end(file.content);
      }
      if (req.method === 'GET') return this._json(res, 200, this._view(file));
      if (req.method === 'PATCH') return this._json(res, 200, this._view(this._put(files, { id: file.id, meta: JSON.parse(body.toString('utf8')) })));
      if (req.method === 'DELETE') {
        files.delete(file.id);
        res.writeHead(204);
        return res.end();
      }
    }
    return this._problem(res, 404, 'notFound');
  }

  // ---- for a test that runs the whole app in another process --------------------

  _control(req, at, res, body) {
    if (at.pathname === '/__state') {
      const drives = {};
      for (const [sub, files] of this.drives) {
        drives[sub] = [...files.values()].map((file) => ({ ...this._view(file), text: file.mimeType === FOLDER_TYPE ? '' : file.content.toString('utf8') }));
      }
      return this._json(res, 200, { drives, requests: this.requests.length });
    }
    if (at.pathname === '/__set' && req.method === 'POST') {
      const patch = JSON.parse(body.toString('utf8') || '{}');
      for (const name of ['account', 'denyNext', 'withoutDrive', 'revoked', 'full']) {
        if (Object.prototype.hasOwnProperty.call(patch, name)) this[name] = patch[name];
      }
      if (patch.expireAccessTokens) this.expireAccessTokens();
      if (patch.trash) {
        for (const files of this.drives.values()) {
          for (const file of files.values()) {
            if (file.id === patch.trash) file.trashed = true;
          }
        }
      }
      return this._json(res, 200, { ok: true });
    }
    res.writeHead(404);
    return res.end();
  }
}

module.exports = { FakeGoogle, DRIVE_SCOPE, FOLDER_TYPE };
