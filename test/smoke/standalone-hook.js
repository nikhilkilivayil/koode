'use strict';

// Checks Koode running as an installed copy: started by the copy's loader from
// the program inside the app folder, on a Mac that has never run Koode, with a
// preset to take in. Run by test/smoke/standalone.sh.

const fs = require('node:fs');
const path = require('node:path');

const OUT = process.env.KOODE_SMOKE_OUT || '/tmp/koode-smoke-out';
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}

module.exports = async function standalone(k) {
  fs.mkdirSync(OUT, { recursive: true });
  const { app, store } = k;
  const appDir = app.getAppPath();
  const expect = JSON.parse(fs.readFileSync(path.join(appDir, '..', 'expect.json'), 'utf8'));
  const overlay = k.getOverlay();
  const js = (code) => overlay.webContents.executeJavaScript(code, true);
  const consoleErrors = [];
  const watch = (win) => win.webContents.on('console-message', (event) => {
    if (event.level === 'error' || event.level === 3) consoleErrors.push(event.message);
  });
  watch(overlay);

  try {
    if (overlay.webContents.isLoading()) await new Promise((r) => overlay.webContents.once('did-finish-load', r));
    await wait(600);

    const mainFile = require.resolve(path.join(appDir, 'program', 'src', 'main', 'main.js'));
    check('the copy runs the program inside its own folder', Boolean(require.cache[mainFile]) && process.env.KOODE_STANDALONE === '1', appDir);
    check('nothing that builds Koode went into the copy', !fs.existsSync(path.join(appDir, 'program', 'node_modules', 'electron')) && !fs.existsSync(path.join(appDir, 'program', 'node_modules', '@napi-rs')) && !fs.existsSync(path.join(appDir, 'program', 'test')));

    const state = await js('window.koode.invoke("state:get")');
    check('the bar comes up through the real preload bridge', await js('Boolean(document.querySelector(".bar"))'));
    check('it knows it is an installed copy', state.app.standalone === true && Date.parse(state.app.madeAt) > 0 && state.app.copy.available === false, JSON.stringify(state.app.copy));

    // The preset: taken in before anything else, with nothing typed on this Mac.
    check('the keys are set, with nothing entered here', state.keys.anthropic && state.keys.elevenlabs
      && store.getKeys().anthropic === 'test-anthropic-from-preset' && store.getKeys().elevenlabs === 'test-elevenlabs-from-preset');
    const mode = store.getMode(expect.modeId);
    check('the ticked mode came along with its script', Boolean(mode) && mode.name === 'Carried mode' && mode.files.length === 1
      && store.getFileText(mode.files[0].id) === 'Opening line from the other Mac.');
    check('the mode that was not ticked stayed behind', !store.listModes().some((m) => m.name === 'Stays behind'));
    check('the copy opens in the mode that was in use, and the bar shows it', store.getSettings().activeModeId === expect.modeId
      && await js('document.querySelector(".chip .name").textContent === "Carried mode"'));
    check('settings came along, the name did not', store.getSettings().outputLanguage === 'Malayalam' && store.getSettings().userName === '');
    check('the preset is marked as taken', /^[0-9a-f]{16}$/.test(store.getSettings().presetApplied || ''));

    const log = fs.readFileSync(path.join(process.env.KOODE_DATA_DIR, 'logs', 'koode.log'), 'utf8');
    const events = log.trim().split('\n').map((line) => JSON.parse(line));
    const taken = events.find((e) => e.event === 'preset:applied');
    const start = events.find((e) => e.event === 'app:start');
    check('the log says what was taken, without the keys', Boolean(taken) && taken.keys.anthropic === true && taken.modes === 1 && taken.files === 1
      && !log.includes('from-preset') && !log.includes('Opening line'), JSON.stringify(taken));
    check('the log says this is an installed copy with keys', Boolean(start) && start.standalone === true && start.keys.anthropic === true);

    // Reading a PDF here goes without the drawing library the copy leaves out.
    k.openSettings('modes');
    await wait(1200);
    const settings = k.getSettingsWindow();
    watch(settings);
    const samples = process.env.KOODE_SMOKE_SAMPLES || '/tmp/samples';
    const added = await settings.webContents.executeJavaScript(`window.koode.invoke('modes:addFiles', ${JSON.stringify(expect.modeId)}, ${JSON.stringify(['sample.pdf', 'sample.docx', 'sample.pptx'].map((f) => path.join(samples, f)))}).then((r) => ({ added: r.added.map((f) => f.name), errors: r.errors }))`);
    check('PDF, Word and PowerPoint files are read inside the copy', added.added.length === 3 && added.errors.length === 0, JSON.stringify(added));

    const nav = await settings.webContents.executeJavaScript('[...document.querySelectorAll(".nav")].map((n) => n.textContent)');
    check('Settings has no “Another Mac” page in a copy', nav.length === 7 && nav.includes('Usage') && nav.includes('Account') && !nav.includes('Another Mac'), nav.join(', '));
    await settings.webContents.executeJavaScript('location.hash = "copy"');
    await wait(300);
    check('and asking for that page shows another one', await settings.webContents.executeJavaScript('document.querySelector("h1").textContent !== "Another Mac"'));
    await settings.webContents.executeJavaScript('[...document.querySelectorAll(".nav")].find((n) => n.textContent === "About").click()');
    await wait(300);
    check('About says when the copy was made', await settings.webContents.executeJavaScript('[...document.querySelectorAll(".footnote")].some((p) => /installed from a copy made on/.test(p.textContent))'));
    const image = await settings.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, '30-copy-about.png'), image.toPNG());

    // A copy counts what it uses itself; nothing of the first Mac's count came along.
    const counted = k.usage.summary();
    check('the copy starts its own count of what is used', counted.since === null && counted.periods.all.usd === 0 && store.getSettings().usdToInr === 93);

    const refused = await k.makeCopy({ keys: 'none' });
    check('a copy does not make installers', refused.ok === false && /where Koode was set up|on a Mac/.test(refused.message), JSON.stringify(refused));
    check('no page errors', consoleErrors.length === 0, consoleErrors.join(' | '));
  } catch (error) {
    check('standalone run completed', false, error.stack || String(error));
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\nSMOKE ${failed.length ? 'FAILED' : 'OK'}: ${results.length - failed.length}/${results.length} checks passed (installed copy)`);
  app.exit(failed.length ? 1 : 0);
};
