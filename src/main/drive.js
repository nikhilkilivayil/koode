'use strict';

// The part of Google Drive that Koode uses: folders and files it makes itself
// in the Drive of whoever is signed in. With the permission Koode asks for
// (drive.file, see google.js) nothing else in that Drive can be seen or
// touched from here.
//
// No Electron here, so that it can be tested with plain Node.

const crypto = require('node:crypto');

const BASE = 'https://www.googleapis.com';
const FOLDER_TYPE = 'application/vnd.google-apps.folder';
const FILE_FIELDS = 'id,name,mimeType,md5Checksum,modifiedTime,appProperties,parents';
// Up to this size a file goes up in one request; above it, in a session of its own.
const ONE_REQUEST_LIMIT = 4 * 1024 * 1024;
const RETRY_REASONS = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'backendError', 'internalError']);

// code: offline | signin | scope | setup | full | gone | busy | refused
class DriveError extends Error {
  constructor(message, code, status = 0) {
    super(message);
    this.name = 'DriveError';
    this.code = code;
    this.status = status;
  }
}

function md5(content) {
  return crypto.createHash('md5').update(content).digest('hex');
}

// A value inside a search query.
function quoted(value) {
  return `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

async function problemOf(response) {
  try {
    const body = await response.json();
    const error = (body && body.error) || {};
    const first = Array.isArray(error.errors) && error.errors[0] ? error.errors[0] : {};
    return { reason: String(first.reason || error.status || ''), message: String(error.message || '') };
  } catch {
    return { reason: '', message: '' };
  }
}

function errorFor(status, problem) {
  const { reason } = problem;
  if (status === 401) return new DriveError('Google asks for the sign-in again.', 'signin', status);
  if (reason === 'storageQuotaExceeded' || reason === 'teamDriveFileLimitExceeded') {
    return new DriveError('Your Google Drive is full, so nothing more can be backed up until there is room.', 'full', status);
  }
  if (status === 404 || reason === 'notFound' || reason === 'appNotAuthorizedToFile') return new DriveError('That is no longer in Google Drive.', 'gone', status);
  if (reason === 'accessNotConfigured' || reason === 'SERVICE_DISABLED') {
    return new DriveError('The Google Drive API is not turned on in the Google Cloud project behind this sign-in. Turn it on there, under APIs & Services › Library.', 'setup', status);
  }
  if (status === 403 && /insufficient|ACCESS_TOKEN_SCOPE|PERMISSION_DENIED|forbidden/i.test(reason)) {
    return new DriveError('Koode was not given leave to use Google Drive. Sign in again and leave the Google Drive box ticked.', 'scope', status);
  }
  if (status === 429 || RETRY_REASONS.has(reason) || status >= 500) return new DriveError('Google Drive is busy. Koode will try again later.', 'busy', status);
  return new DriveError(`Google Drive refused the request (${status}${reason ? `, ${reason}` : ''}).`, 'refused', status);
}

class Drive {
  // token({ fresh }) -> an access token; `fresh` asks for a newly made one.
  constructor({ token, fetchImpl = globalThis.fetch, base = BASE, retries = 3, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
    this.token = token;
    this.fetch = fetchImpl;
    this.base = base.replace(/\/$/, '');
    this.retries = retries;
    this.wait = wait;
  }

  async _send(method, url, { headers = {}, body } = {}) {
    let fresh = false;
    for (let attempt = 0; ; attempt += 1) {
      const token = await this.token({ fresh });
      let response;
      try {
        response = await this.fetch(url, { method, headers: { Authorization: `Bearer ${token}`, ...headers }, body });
      } catch {
        if (attempt < this.retries) {
          await this.wait(500 * 2 ** attempt);
          continue;
        }
        throw new DriveError('Could not reach Google Drive. Check the internet connection.', 'offline');
      }
      if (response.ok) return response;
      // The token ran out on the way: once more, with a new one.
      if (response.status === 401 && !fresh) {
        fresh = true;
        continue;
      }
      const error = errorFor(response.status, await problemOf(response));
      if (error.code === 'busy' && attempt < this.retries) {
        await this.wait(500 * 2 ** attempt);
        continue;
      }
      throw error;
    }
  }

  // Every file that matches, however many pages that takes.
  async list(query) {
    const files = [];
    let pageToken = '';
    do {
      const url = new URL(`${this.base}/drive/v3/files`);
      url.searchParams.set('q', query);
      url.searchParams.set('spaces', 'drive');
      url.searchParams.set('pageSize', '1000');
      url.searchParams.set('fields', `nextPageToken,files(${FILE_FIELDS})`);
      if (pageToken) url.searchParams.set('pageToken', pageToken);
      const page = await (await this._send('GET', url.toString())).json();
      files.push(...(page.files || []));
      pageToken = page.nextPageToken || '';
    } while (pageToken);
    return files;
  }

  async createFolder({ name, parent = 'root', appProperties = {} }) {
    const response = await this._send('POST', `${this.base}/drive/v3/files?fields=${encodeURIComponent(FILE_FIELDS)}`, {
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({ name, mimeType: FOLDER_TYPE, parents: [parent], appProperties }),
    });
    return response.json();
  }

  // Puts a file in Drive: a new one in `parent`, or new contents (and name)
  // for the one with `id`. Returns what Drive now says about it.
  async upload({ id = null, name, parent = null, appProperties = {}, content, mimeType = 'application/json' }) {
    const bytes = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    const meta = id ? { name, appProperties } : { name, parents: [parent], appProperties };
    const method = id ? 'PATCH' : 'POST';
    const where = `${this.base}/upload/drive/v3/files${id ? `/${encodeURIComponent(id)}` : ''}`;
    const fields = `fields=${encodeURIComponent(FILE_FIELDS)}`;
    if (bytes.length <= ONE_REQUEST_LIMIT) {
      const boundary = `koode-${crypto.randomBytes(12).toString('hex')}`;
      const body = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`, 'utf8'),
        bytes,
        Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'),
      ]);
      const response = await this._send(method, `${where}?uploadType=multipart&${fields}`, {
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body,
      });
      return response.json();
    }
    const opened = await this._send(method, `${where}?uploadType=resumable&${fields}`, {
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': mimeType,
        'X-Upload-Content-Length': String(bytes.length),
      },
      body: JSON.stringify(meta),
    });
    const session = opened.headers.get('location');
    if (!session) throw new DriveError('Google Drive did not open an upload for a large file.', 'refused');
    const response = await this._send('PUT', session, { headers: { 'Content-Type': mimeType }, body: bytes });
    return response.json();
  }

  async download(id) {
    const response = await this._send('GET', `${this.base}/drive/v3/files/${encodeURIComponent(id)}?alt=media`);
    return Buffer.from(await response.arrayBuffer());
  }

  // What Drive says about one file or folder, with whether it is in the bin.
  async about(id) {
    const response = await this._send('GET', `${this.base}/drive/v3/files/${encodeURIComponent(id)}?fields=${encodeURIComponent(`${FILE_FIELDS},trashed`)}`);
    return response.json();
  }

  // Into Drive's bin, where the person can still get it back for a while.
  async trash(id) {
    await this._send('PATCH', `${this.base}/drive/v3/files/${encodeURIComponent(id)}?fields=id`, {
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({ trashed: true }),
    });
    return true;
  }
}

module.exports = { Drive, DriveError, md5, quoted, FOLDER_TYPE, ONE_REQUEST_LIMIT };
