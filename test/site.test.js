'use strict';

// The two public pages in site/ (home page and privacy policy) tell people what
// Koode does with their data, and Google links to them from its sign-in page.
// These checks hold the pages to the app: when the app starts talking to a new
// service, asks Google for more, or renames a setting the policy quotes, a test
// fails until the policy says so too.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const home = read('site/index.html');
const policy = read('site/privacy/index.html');
const css = read('site/styles.css');

function filesUnder(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? filesUnder(full) : [full];
  });
}

test('the pages load nothing from another site', () => {
  for (const [name, page] of [['home page', home], ['privacy policy', policy]]) {
    assert.ok(!/<script\b/i.test(page), `${name}: no scripts`);
    assert.ok(!/<(?:link|img|iframe|source|video|audio|object|embed)\b[^>]*\b(?:href|src)="(?:[a-z]+:)?\/\//i.test(page), `${name}: every file it loads is its own`);
    assert.ok(!/\sstyle="/i.test(page), `${name}: no inline styles, which the page's own policy header refuses`);
    assert.match(page, /<meta name="robots" content="noindex"/, `${name}: kept out of search results`);
  }
  assert.ok(!/url\(\s*["']?(?:[a-z]+:)?\/\//i.test(css) && !/@import/i.test(css), 'the stylesheet takes nothing from elsewhere');
  const fonts = new Set([...css.matchAll(/url\("\/fonts\/([^"]+)"\)/g)].map((m) => m[1]));
  assert.ok(fonts.size >= 5, 'the typefaces are served from the site itself');
  for (const font of fonts) assert.ok(fs.existsSync(path.join(root, 'site/fonts', font)), `${font} is in site/fonts`);
  assert.ok(read('site/fonts/LICENSE.txt').includes('SIL OPEN FONT LICENSE'), 'the typefaces come with their licence');
  // The header that makes the browser hold the pages to this.
  assert.match(read('site/_headers'), /Content-Security-Policy: default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'/);
});

test('the home page is what Google asks of an app home page', () => {
  assert.match(home, /<h1>Koode sits beside you on a call\.<\/h1>/, 'it names the app');
  assert.match(home, /<h2>What Koode does<\/h2>/, 'it says what the app does');
  assert.match(home, /<h2>Why Koode asks you to sign in with Google<\/h2>/, 'it says why Google data is asked for');
  assert.match(home, /Your name and email address/);
  assert.match(home, /files Koode itself creates in your Google Drive/);
  assert.ok((home.match(/href="\/privacy\/"/g) || []).length >= 2, 'it links the privacy policy');
  assert.match(policy, /<a href="\/">About Koode<\/a>/, 'and the policy links back');
});

test('the policy names what Koode asks of Google, and the rule it keeps to', () => {
  const { SCOPES, DRIVE_SCOPE } = require('../src/main/google');
  assert.deepEqual(SCOPES, ['openid', 'email', 'profile', DRIVE_SCOPE], 'a new permission needs a new line in the policy first');
  assert.ok(DRIVE_SCOPE.endsWith('/auth/drive.file'));
  assert.match(policy, /Google calls that permission drive\.file/);
  assert.match(policy, /keeps three things from what Google sends about you: your name, your email address\s+and an ID for your Google account/);
  // What the app keeps of the Google profile is those three things and no more.
  assert.match(read('src/main/device.js'), /this\.data\.account = \{ sub: String\(profile\.sub\), email: String\(profile\.email \|\| ''\), name: String\(profile\.name \|\| ''\) \};/);
  assert.match(policy, /Google API Services User Data Policy/);
  assert.match(policy, /Limited Use requirements/);
});

test('what the policy quotes from the app is what the app says', () => {
  const settings = read('src/renderer/settings.js');
  for (const label of ['Hear the other side', 'Send a screenshot with questions', 'Write English in English letters']) {
    assert.ok(policy.includes(`“${label}”`), `the policy names the setting “${label}”`);
    assert.ok(settings.includes(`'${label}'`), `Settings has a switch called “${label}”`);
  }
  const { ROOT_NAME } = require('../src/main/backup');
  assert.ok(policy.includes(`“${ROOT_NAME}”`) && home.includes(`“${ROOT_NAME}”`), 'the Drive folder goes by the name the app gives it');
  const { PRIVACY_URL } = require('../src/main/defaults');
  assert.match(PRIVACY_URL, /^https:\/\/[a-z0-9.-]+\/privacy\/$/, 'the app opens the policy page of the site');
});

test('the app talks only to the services the policy names', () => {
  // host -> the name the policy uses for whoever is behind it
  const accountedFor = new Map([
    ['api.anthropic.com', 'Anthropic'],
    ['platform.claude.com', 'Anthropic'], // the billing page a button in Settings opens
    ['api.elevenlabs.io', 'ElevenLabs'],
    ['elevenlabs.io', 'ElevenLabs'], // the usage page a button in Settings opens
    ['accounts.google.com', 'Google'],
    ['oauth2.googleapis.com', 'Google'],
    ['www.googleapis.com', 'Google'],
    ['drive.google.com', 'Google'],
    ['koode-mac.netlify.app', 'Netlify'], // the policy itself, opened in the browser
    ['127.0.0.1', null], // the Mac itself: where Google's answer to a sign-in arrives
  ]);
  const hosts = new Set();
  for (const file of filesUnder(path.join(root, 'src'))) {
    if (!/\.(?:js|html|css)$/.test(file)) continue;
    for (const match of fs.readFileSync(file, 'utf8').matchAll(/\b(?:https?|wss?):\/\/([A-Za-z0-9.-]+)/g)) hosts.add(match[1].toLowerCase());
  }
  assert.ok(hosts.has('api.anthropic.com') && hosts.has('api.elevenlabs.io'), 'the scan finds the services the app is built on');
  for (const host of hosts) {
    assert.ok(accountedFor.has(host), `the app names ${host}, which the privacy policy does not account for`);
    const who = accountedFor.get(host);
    if (who) assert.ok(policy.includes(who), `the policy names ${who}`);
  }
});
