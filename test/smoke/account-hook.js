'use strict';

// Checks sign-in and backup in the running app, against a stand-in Google.
// Run twice by test/smoke/account.sh: as a first Mac ("first"), and as a
// second, empty one of the same person ("second").

const fs = require('node:fs');
const path = require('node:path');

const OUT = process.env.KOODE_SMOKE_OUT || '/tmp/koode-smoke-out';
const WORK = process.env.KOODE_SMOKE_WORK;
const STAGE = process.env.KOODE_SMOKE_STAGE;
const GOOGLE = process.env.KOODE_GOOGLE;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}
async function until(test, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await test()) return true;
    await wait(100);
  }
  return false;
}
// What is in the Drive of one person (the first to have signed in, unless told).
const drive = async (sub = '1001') => (await (await fetch(`${GOOGLE}/__state`)).json()).drives[sub] || [];
const tell = (patch) => fetch(`${GOOGLE}/__set`, { method: 'POST', body: JSON.stringify(patch) });
const snap = async (win, name) => fs.writeFileSync(path.join(OUT, `${name}.png`), (await win.webContents.capturePage()).toPNG());
// The browser: goes to Google's page, which sends it back to Koode.
const browser = (url) => {
  fetch(url).catch(() => {});
};
const KEYS = { anthropic: 'claude-key-that-stays-on-the-mac', elevenlabs: 'eleven-key-that-stays-on-the-mac' };

async function first(k, errors) {
  const { store } = k;
  k.stand.open = browser;
  let restarts = 0;
  k.stand.restart = () => {
    restarts += 1;
  };
  const overlay = k.getOverlay();
  if (overlay.webContents.isLoading()) await new Promise((r) => overlay.webContents.once('did-finish-load', r));
  await wait(400);

  // A Mac in use, before sign-in is set up: it opens as it always did.
  let state = await overlay.webContents.executeJavaScript('window.koode.invoke("state:get")');
  check('without the setup Koode opens as before, with no sign-in', k.isBooted() && !k.getSignInWindow() && state.account.setUp === false && state.account.account === null && state.account.setupMac === true);

  store.setKeys(KEYS);
  store.setSettings({ userName: 'Asha', outputLanguage: 'Malayalam', usdToInr: 95 });
  const add = (title, lines) => {
    const session = store.createSession({ modeId: 'general', modeName: 'General' });
    Object.assign(session, {
      endedAt: session.startedAt + 600000, durationSec: 600, title, summary: `## Notes\n- ${title}`,
      transcript: lines.map((text, i) => ({ id: i, source: i % 2 ? 'them' : 'me', text, t: i * 2000 })),
      chat: [{ question: 'What should I ask next?', kind: 'ask', text: 'Ask about the fee.', at: 5 }],
    });
    store.saveSession(session);
    return session;
  };
  const kept = add('Admissions call with Vinod', ['നമസ്കാരം, എന്താണ് വിശേഷം?', 'I wanted to ask about the course fee.']);
  const dropped = add('A call to throw away', ['test']);
  const mode = store.saveMode({ name: 'Admissions call', context: 'Follow the script closely.' });
  store.addModeFile(mode.id, { name: 'Script.pdf', size: 1200, text: 'Opening: greet them by name. Then the fee.' });
  k.usage.addClaude({ kind: 'ask', model: 'claude-sonnet-5-5', usage: { input_tokens: 50000, output_tokens: 5000 } });
  k.usage.addAudio({ source: 'me', seconds: 1800 });
  k.usage.flush();

  k.openSettings('account');
  await wait(1200);
  const settings = k.getSettingsWindow();
  settings.webContents.on('console-message', (event) => {
    if (event.level === 'error' || event.level === 3) errors.push(event.message);
  });
  const js = (code) => settings.webContents.executeJavaScript(code, true);
  const text = () => js('document.querySelector(".main").textContent');
  check('Settings › Account says sign-in is off and how to turn it on', /Koode opens for anyone/.test(await text()) && /Desktop app/.test(await text())
    && await js('document.querySelector("[data-account=setup]").textContent') === 'Choose the file…');
  await snap(settings, '50-account-off');

  // The file Google gives. One of the wrong kind is refused in plain words.
  const webFile = path.join(WORK, 'web-client.json');
  fs.writeFileSync(webFile, JSON.stringify({ web: { client_id: 'x.apps.googleusercontent.com', client_secret: 's' } }));
  const refused = await js(`window.koode.invoke('account:setup', ${JSON.stringify(webFile)})`);
  check('a file for the wrong kind of client is refused, and nothing is set up', refused.ok === false && /Desktop app/.test(refused.message) && !k.device.gate(), refused.message);
  const clientFile = path.join(WORK, 'client_secret_koode.json');
  fs.writeFileSync(clientFile, JSON.stringify({ installed: { client_id: 'koode-test.apps.googleusercontent.com', client_secret: 'test-client-secret', redirect_uris: ['http://localhost'] } }));
  const setUp = await js(`window.koode.invoke('account:setup', ${JSON.stringify(clientFile)})`);
  await wait(300);
  check('the right file sets sign-in up, and the page offers to sign in', setUp.ok === true && k.device.gate() && /From its next start, Koode asks for it/.test(await text())
    && await js('document.querySelector("[data-account=signin]").textContent') === 'Sign in with Google');

  // Signing in: the page's own button, the browser, and back.
  await js('document.querySelector("[data-account=signin]").click()');
  const signedIn = await until(async () => (await js('window.koode.invoke("account:get")')).account !== null);
  state = await js('window.koode.invoke("state:get")');
  check('signing in through the browser signs the person in, here in the same data', signedIn && state.account.account.email === 'asha@example.com'
    && state.account.drive === true && state.account.needsSignIn === false && restarts === 0 && k.device.dataDir() === store.baseDir, JSON.stringify(state.account.account));

  // The backup: on its own a moment later; here it is asked for at once.
  const now = (await k.whenBooted());
  const report = await now.runBackup();
  const files = await drive();
  const named = (pattern) => files.find((file) => pattern.test(file.name) && !file.trashed);
  const root = named(/^Koode App Data$/);
  check('the first backup made the folder at the top of the Drive and sent everything', report && report.ok && report.fetched === 0 && report.sent >= 5
    && Boolean(root) && root.parents[0] === 'root' && ['Sessions', 'Modes', 'Usage'].every((name) => files.some((f) => f.name === name && f.parents[0] === root.id)),
  JSON.stringify(report));
  const sessionFile = named(/Admissions call with Vinod\.json$/);
  check('a session is there whole: transcript in both scripts, questions, notes', Boolean(sessionFile) && sessionFile.text.includes('നമസ്കാരം, എന്താണ് വിശേഷം?')
    && sessionFile.text.includes('course fee') && sessionFile.text.includes('Ask about the fee.') && sessionFile.text.includes('## Notes'), sessionFile && sessionFile.name);
  check('so are the mode with its script, the settings and the usage count', named(/^Admissions call\.json$/).text.includes('greet them by name')
    && JSON.parse(named(/^Settings\.json$/).text).values.outputLanguage === 'Malayalam' && files.some((f) => /"claude-sonnet-5-5"/.test(f.text) && f.parents[0] !== root.id));
  const everything = files.map((file) => `${file.name}\n${file.text}`).join('\n');
  check('no key, no token and no sign-in setup is in the Drive', !everything.includes('that-stays-on-the-mac') && !everything.includes('test-client-secret')
    && !/refresh-|access-\d/.test(everything) && !files.some((f) => /secret|device/i.test(f.name)));

  await wait(300);
  check('the Account page says who is signed in and that the backup is up to date', /Asha Menon/.test(await text()) && /asha@example\.com/.test(await text())
    && /Up to date just now: 2 sessions, \d+ modes, your settings and the usage count\./.test(await js('document.querySelector("#backup-line").textContent'))
    && await js('document.querySelector("#account-pill").textContent') === 'Signed in', await js('document.querySelector("#backup-line").textContent'));
  await snap(settings, '51-account-signed-in');

  // Removed in Koode: gone to the bin in Drive at the next backup.
  await overlay.webContents.executeJavaScript(`window.koode.invoke('history:trash', ${JSON.stringify(dropped.id)})`);
  const second = await now.runBackup();
  const after = await drive();
  check('a session removed in Koode goes to the bin in Drive', second.removedThere === 1 && after.some((f) => /throw away/.test(f.name) && f.trashed)
    && !after.some((f) => /throw away/.test(f.name) && !f.trashed) && after.some((f) => f.name === 'Removed.json' && !f.trashed));

  // An access token that has run out is renewed without a word.
  await tell({ expireAccessTokens: true });
  store.saveMode({ id: mode.id, name: 'Admissions call', context: 'Follow the script closely. Be brief.' });
  const renewed = await now.runBackup();
  check('a later change goes up, also after the hour of the access token is over', renewed.ok && renewed.sent === 1 && (await drive()).find((f) => f.name === 'Admissions call.json' && !f.trashed).text.includes('Be brief.'));

  // On disk and in the log.
  const log = fs.readFileSync(path.join(process.env.KOODE_DATA_DIR, 'logs', 'koode.log'), 'utf8');
  const events = log.trim().split('\n').map((line) => JSON.parse(line));
  check('the log has the events with counts, and no name, address, token or key', ['auth:setup', 'auth:signed-in', 'backup'].every((name) => events.some((e) => e.event === name))
    && !/asha|Vinod|refresh-|access-|test-client-secret|that-stays-on-the-mac/.test(log), events.filter((e) => e.event === 'backup').map((e) => `${e.sent}/${e.fetched}/${e.removedThere}`).join(' '));
  const onDisk = fs.readFileSync(path.join(store.baseDir, 'device.json'), 'utf8');
  check('the token and the client secret are with the keys, in the keychain’s care where there is one', state.app.keysEncrypted
    ? !/refresh-|test-client-secret/.test(onDisk) : /refresh-/.test(onDisk), state.app.keysEncrypted ? 'encrypted' : 'this test machine has no keychain');

  // What stage two will look for.
  fs.writeFileSync(path.join(WORK, 'expect.json'), JSON.stringify({ kept: kept.id, dropped: dropped.id, mode: mode.id, firstDevice: k.device.id }));

  // Signing out: Koode is started again, signed out; the data stays.
  await js('document.querySelector("[data-account=signout]").click()');
  await wait(200);
  check('Sign out asks to be pressed twice', await js('document.querySelector("[data-account=signout]").textContent') === 'Press again to sign out' && Boolean(k.device.account()));
  await js('document.querySelector("[data-account=signout]").click()');
  await until(() => restarts === 1, 3000);
  check('signing out starts Koode again signed out, with the setup and the data still there', restarts === 1 && k.device.account() === null && k.device.tokens() === null
    && k.device.gate() && store.listSessions().total === 1);
}

async function second(k, errors) {
  const expect = JSON.parse(fs.readFileSync(path.join(WORK, 'expect.json'), 'utf8'));
  k.stand.open = browser;
  await until(() => Boolean(k.getSignInWindow()), 5000);
  const gate = k.getSignInWindow();
  if (gate.webContents.isLoading()) await new Promise((r) => gate.webContents.once('did-finish-load', r));
  await wait(500);
  gate.webContents.on('console-message', (event) => {
    if (event.level === 'error' || event.level === 3) errors.push(event.message);
  });
  const g = (code) => gate.webContents.executeJavaScript(code, true);
  check('with the setup and nobody signed in, Koode opens on the sign-in window and nothing else', !k.isBooted() && !k.getOverlay() && !k.getSettingsWindow()
    && await g('document.querySelector("h1").textContent') === 'Sign in to Koode' && await g('document.querySelector("#go").textContent') === 'Sign in with Google'
    && !/null|undefined/.test(await g('document.body.textContent')));
  check('where Koode was set up, the sign-in window offers the way back to no sign-in', await g('Boolean(document.querySelector("#without"))'));
  await snap(gate, '52-sign-in');

  // The person presses Cancel on Google's page.
  await tell({ denyNext: true });
  await g('document.querySelector("#go").click()');
  const told = await until(async () => /cancelled in the browser/.test(await g('document.querySelector(".problem") ? document.querySelector(".problem").textContent : ""')));
  check('a sign-in cancelled at Google is said so, and Koode stays shut', told && !k.isBooted() && await g('document.querySelector("#go").disabled') === false);
  await snap(gate, '53-sign-in-cancelled');

  // Then signs in.
  await g('document.querySelector("#go").click()');
  const kit = await Promise.race([k.whenBooted(), wait(8000).then(() => null)]);
  check('signing in opens Koode: the bar comes up and the sign-in window goes', Boolean(kit) && k.isBooted() && Boolean(k.getOverlay()));
  if (!kit) return;
  await until(() => !k.getSignInWindow(), 3000);
  const { store } = kit;
  const overlay = k.getOverlay();
  if (overlay.webContents.isLoading()) await new Promise((r) => overlay.webContents.once('did-finish-load', r));
  overlay.webContents.on('console-message', (event) => {
    if (event.level === 'error' || event.level === 3) errors.push(event.message);
  });
  check('the sign-in window is closed, and this Mac’s data folder is now this person’s', !k.getSignInWindow() && kit.device.account().email === 'asha@example.com' && kit.device.dataDir() === store.baseDir);

  // Everything comes back, by the backup that runs on its own a moment after.
  const restored = await until(() => store.listSessions().total > 0 && Boolean(store.getMode(expect.mode)), 9000);
  const session = store.getSession(expect.kept);
  check('the sessions are back, with transcript, questions and notes', restored && Boolean(session) && session.title === 'Admissions call with Vinod'
    && session.transcript[0].text === 'നമസ്കാരം, എന്താണ് വിശേഷം?' && session.chat[0].text === 'Ask about the fee.' && /## Notes/.test(session.summary));
  check('what was removed on the first Mac did not come back', store.getSession(expect.dropped) === null && store.listSessions().total === 1);
  const mode = store.getMode(expect.mode);
  check('the mode is back with its script as last changed', Boolean(mode) && /Be brief\./.test(mode.context) && store.getFileText(mode.files[0].id).includes('greet them by name'));
  const settings = store.getSettings();
  check('the settings followed, the keys did not', settings.userName === 'Asha' && settings.outputLanguage === 'Malayalam' && settings.usdToInr === 95
    && !store.hasKeys().anthropic && !store.hasKeys().elevenlabs);
  await wait(500);
  const history = await overlay.webContents.executeJavaScript('window.koode.invoke("history:list", {})');
  check('History in the bar lists the session that came back', history.total === 1 && history.items[0].title === 'Admissions call with Vinod');
  await wait(600);
  check('the bar says that the data is back', await overlay.webContents.executeJavaScript('document.body.textContent.includes("back from Google Drive")'));

  // The usage of the first Mac is shown beside this one's.
  k.openSettings('usage');
  await wait(1300);
  const win = k.getSettingsWindow();
  win.webContents.on('console-message', (event) => {
    if (event.level === 'error' || event.level === 3) errors.push(event.message);
  });
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const others = await js('document.querySelector("#other-macs") ? [...document.querySelectorAll("#other-macs .item")].map((item) => item.textContent) : []');
  // 50,000 tokens in and 5,000 out on Sonnet, and half an hour of audio: 0.15 + 0.11 dollars, at 95 rupees.
  check('Usage shows the first Mac’s count as one of “your other Macs”', others.length === 2 && /₹24\.70/.test(others[0]) && /All your Macs/.test(others[1]) && /₹24\.70/.test(others[1]), others.join(' | '));
  await snap(win, '54-usage-other-macs');
  await js('[...document.querySelectorAll(".nav")].find((n) => n.textContent === "Account").click()');
  await wait(400);
  check('the Account page shows the backup up to date on this Mac too', /Up to date just now: 1 session, /.test(await js('document.querySelector("#backup-line").textContent'))
    && await js('document.querySelector("[data-account=setup]") === null'), await js('document.querySelector("#backup-line").textContent'));
  await snap(win, '55-account-second-mac');

  // This Mac's own count goes up beside the first's, and nothing else moves.
  kit.usage.addAudio({ source: 'them', seconds: 600 });
  kit.usage.flush();
  const again = await k.runBackup();
  const usageFiles = (await drive()).filter((f) => !f.trashed && /"days"/.test(f.text));
  check('each Mac keeps its own usage file in the Drive', again.ok && again.fetched === 0 && again.sent === 1 && usageFiles.length === 2, usageFiles.map((f) => f.name).join(' | '));
}

// A copy installed from an installer that carries the sign-in setup, opened by
// someone else on their own Mac.
async function copy(k, errors) {
  k.stand.open = browser;
  await until(() => Boolean(k.getSignInWindow()), 5000);
  const gate = k.getSignInWindow();
  if (gate.webContents.isLoading()) await new Promise((r) => gate.webContents.once('did-finish-load', r));
  await wait(500);
  gate.webContents.on('console-message', (event) => {
    if (event.level === 'error' || event.level === 3) errors.push(event.message);
  });
  const g = (code) => gate.webContents.executeJavaScript(code, true);
  check('a copy that came with the sign-in setup opens on the sign-in window', process.env.KOODE_STANDALONE === '1' && !k.isBooted() && !k.getOverlay()
    && await g('document.querySelector("#go").textContent') === 'Sign in with Google');
  check('in a copy there is no way round it: sign in, or quit', await g('document.querySelector("#without") === null && Boolean(document.querySelector("#quit"))'));
  const log = () => fs.readFileSync(path.join(process.env.KOODE_DATA_DIR, 'logs', 'koode.log'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  const taken = log().find((e) => e.event === 'preset:applied');
  check('the log says the setup came with the installer, and that Koode waits for sign-in', Boolean(taken) && taken.signIn === true && log().some((e) => e.event === 'auth:gate')
    && log().find((e) => e.event === 'app:start').signIn === true && !JSON.stringify(log()).includes('test-client-secret'));

  await tell({ account: { sub: '2002', email: 'ben@example.com', name: 'Ben Thomas' } });
  await g('document.querySelector("#go").click()');
  const kit = await Promise.race([k.whenBooted(), wait(8000).then(() => null)]);
  check('the other person signs in with their own Google account, and Koode opens', Boolean(kit) && kit.device.account().email === 'ben@example.com');
  if (!kit) return;
  const { store } = kit;
  check('what the installer brought is there: the keys and the mode with its script', store.hasKeys().anthropic && store.hasKeys().elevenlabs
    && store.listModes().some((mode) => mode.name === 'Carried mode') && store.listSessions().total === 0);

  const report = await k.runBackup();
  const theirs = await drive('2002');
  const firstPersons = await drive('1001');
  check('their data goes to their own Drive, in a folder of its own', report.ok && report.sent >= 5 && theirs.some((f) => f.name === 'Koode App Data' && f.parents[0] === 'root')
    && theirs.some((f) => f.name === 'Carried mode.json' && f.text.includes('Opening line from the other Mac.')), JSON.stringify(report));
  const all = theirs.map((f) => `${f.name}\n${f.text}`).join('\n');
  check('nothing of the first person is in it, and no key', !/Vinod|Asha|asha@/.test(all) && !all.includes('from-preset') && !all.includes('test-client-secret')
    && store.getSettings().userName === '', store.getSettings().userName);
  check('and nothing of theirs went to the first person’s Drive', firstPersons.length > 0 && !firstPersons.some((f) => /Carried mode|Ben/.test(`${f.name} ${f.text}`)));

  k.openSettings('account');
  await wait(1200);
  const win = k.getSettingsWindow();
  win.webContents.on('console-message', (event) => {
    if (event.level === 'error' || event.level === 3) errors.push(event.message);
  });
  const js = (code) => win.webContents.executeJavaScript(code, true);
  check('Settings › Account shows who is signed in, without the setup that belongs to the first Mac', /Ben Thomas/.test(await js('document.querySelector(".main").textContent'))
    && await js('document.querySelector("#account-pill").textContent') === 'Signed in'
    && await js('document.querySelector("[data-account=remove]") === null && document.querySelector("[data-account=setup]") === null'));
  await snap(win, '56-account-installed-copy');
}

module.exports = async function account(k) {
  fs.mkdirSync(OUT, { recursive: true });
  const errors = [];
  try {
    if (STAGE === 'first') await first(k, errors);
    else if (STAGE === 'second') await second(k, errors);
    else await copy(k, errors);
    check('no page errors', errors.length === 0, errors.join(' | '));
  } catch (error) {
    check(`run as the ${STAGE} Mac completed`, false, error.stack || String(error));
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\nSMOKE ${failed.length ? 'FAILED' : 'OK'}: ${results.length - failed.length}/${results.length} checks passed (${STAGE} Mac)`);
  k.app.exit(failed.length ? 1 : 0);
};
