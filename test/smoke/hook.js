'use strict';

// Drives the real app (main process, preload bridge, pages) with stand-ins for
// the two network services, checks the main flows and saves window pictures.
// Run by test/smoke/run.sh.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { EventEmitter } = require('node:events');
const { SUMMARY_MAX_TOKENS } = require('../../src/main/engine');
const { openPreset } = require('../../src/main/preset');
const { STEPS } = require('../../src/main/copy');

const OUT = process.env.KOODE_SMOKE_OUT || '/tmp/koode-smoke-out';
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}

module.exports = async function smoke(k) {
  fs.mkdirSync(OUT, { recursive: true });
  const { app, store, engine } = k;
  const sttStreams = [];
  class FakeStt extends EventEmitter {
    constructor(options) { super(); this.options = options; this.bytes = 0; this.blocks = 0; sttStreams.push(this); }
    start() {}
    send(pcm) { this.bytes += pcm.length; this.blocks += 1; }
    // As the real client does, it says how much audio went out.
    stop() {
      if (this.options.onAudio && this.bytes) this.options.onAudio(this.bytes / 32000);
      setImmediate(() => this.emit('closed'));
    }
  }
  engine.SttStream = FakeStt;
  engine.captureScreen = async () => ({
    data: 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', mediaType: 'image/gif', width: 1, height: 1,
  });
  const llmCalls = [];
  engine.streamMessage = async (request) => {
    llmCalls.push(request);
    // What each request used is reported the way the real client reports it.
    if (request.maxTokens === SUMMARY_MAX_TOKENS) {
      request.onUsage && request.onUsage({ input_tokens: 5000, output_tokens: 300 });
      return { text: '{"title": "Smoke test call", "summary": "## Action items\\n- Check the build"}' };
    }
    const text = '> Say hello first.\n\nThen ask about **timing**.';
    for (let i = 8; i <= text.length; i += 8) {
      await wait(15);
      request.onText && request.onText('', text.slice(0, i));
    }
    request.onUsage && request.onUsage({ input_tokens: 1200, cache_read_input_tokens: 800, output_tokens: 90 });
    return { text };
  };
  store.setKeys({ anthropic: 'test-anthropic', elevenlabs: 'test-elevenlabs' });

  const overlay = k.getOverlay();
  const js = (code) => overlay.webContents.executeJavaScript(code, true);
  const snap = async (win, name) => {
    const image = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, `${name}.png`), image.toPNG());
  };
  const consoleErrors = [];
  overlay.webContents.on('console-message', (event) => {
    if (event.level === 'error' || event.level === 3) consoleErrors.push(event.message);
  });

  try {
    if (overlay.webContents.isLoading()) await new Promise((r) => overlay.webContents.once('did-finish-load', r));
    await wait(600);
    check('bar renders through the real preload bridge', await js('Boolean(document.querySelector(".bar") && window.KDebug.state.modes.length >= 4)'));
    check('keys are reported as saved', (await js('window.koode.invoke("state:get").then((s) => s.keys.anthropic && s.keys.elevenlabs)')));
    const bounds0 = overlay.getBounds();
    check('window starts as a compact bar', bounds0.width === 788 && bounds0.height <= 110, JSON.stringify(bounds0));
    await snap(overlay, '01-bar');

    // ask -> streamed answer in the page
    await js('(() => { const t = document.querySelector("textarea"); t.value = "What do I say first?"; t.dispatchEvent(new Event("input")); t.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); })()');
    await wait(900);
    check('answer is streamed into the panel', await js('document.querySelector(".md blockquote")?.textContent === "Say hello first."'));
    check('the model got the question and a screenshot', llmCalls.length === 1 && llmCalls[0].messages.at(-1).content.some((c) => c.type === 'image'));
    check('window grew to fit the answer', overlay.getBounds().height > 200, String(overlay.getBounds().height));
    await snap(overlay, '02-answer');

    // live session with the page's own audio capture (fake microphone)
    k.runCommand('toggleSession');
    await wait(3500);
    check('session is listening', engine.sessionSnapshot().state === 'listening');
    const engineName = await js('window.KDebug.capture.engine');
    const me = sttStreams[0];
    check('microphone audio reaches the transcriber as 16-bit blocks', me && me.blocks >= 2 && me.bytes % 8000 === 0, `${me && me.blocks} blocks, ${me && me.bytes} bytes, via ${engineName}`);
    check('audio worklet file loads inside the app', engineName === 'worklet', engineName);
    check('language setting is passed to the transcriber', me.options.language === 'ml-en' && me.options.apiKey === 'test-elevenlabs');
    me.emit('partial', 'നമസ്കാരം, can you');
    await wait(150);
    check('live caption shows what is being said', await js('document.querySelector(".caption .said")?.textContent.includes("നമസ്കാരം")'));
    me.emit('final', 'നമസ്കാരം, can you hear me?');
    if (sttStreams[1]) sttStreams[1].emit('final', 'Yes, I can hear you clearly.');
    await wait(150);
    k.runCommand('assist');
    await wait(900);
    check('assist reads the transcript', llmCalls.at(-1).messages.at(-1).content[0].text.includes('Me: നമസ്കാരം, can you hear me?'));
    check('assist answer shows with the Assist bubble', await js('Boolean(document.querySelector(".bubble.assist")) && document.querySelectorAll(".md blockquote").length === 1'));
    await snap(overlay, '03-session');

    k.runCommand('toggleSession');
    await wait(1200);
    check('session stopped and history opened', engine.sessionSnapshot().state === 'idle' && await js('document.querySelectorAll(".row").length >= 1'));
    await wait(600);
    const list = store.listSessions();
    check('session saved with the written title and notes', list.items[0].title === 'Smoke test call' && store.getSession(list.items[0].id).summary.includes('Check the build'), list.items[0].title);
    check('history row shows the new title', await js('document.querySelector(".row .title")?.textContent === "Smoke test call"'));
    await snap(overlay, '04-history');
    await js('document.querySelector(".row").click()');
    await wait(400);
    check('session opens with its summary', await js('document.querySelector(".d-title")?.textContent === "Smoke test call" && document.querySelector(".md h4")?.textContent === "Action items"'));
    await snap(overlay, '05-detail');

    // settings window + adding reference files through the real extractor
    k.openSettings('modes');
    await wait(1200);
    const settings = k.getSettingsWindow();
    check('settings window opens on the Modes page', await settings.webContents.executeJavaScript('document.querySelector("h1")?.textContent === "Modes"'));
    const samples = process.env.KOODE_SMOKE_SAMPLES || '/tmp/samples';
    const added = await settings.webContents.executeJavaScript(`window.koode.invoke('modes:save', { name: 'Smoke mode', context: 'Follow the script.' }).then((m) => window.koode.invoke('modes:addFiles', m.id, ${JSON.stringify(['sample.pdf', 'sample.docx', 'sample.pptx', 'notes.md', 'blob.bin'].map((f) => path.join(samples, f)))}).then((r) => ({ id: m.id, added: r.added.map((f) => f.name), errors: r.errors })))`);
    check('PDF, Word, PowerPoint and Markdown files are read; unsupported ones are refused with a reason', added.added.length === 4 && added.errors.length === 1, JSON.stringify(added));
    await settings.webContents.executeJavaScript(`window.koode.invoke('modes:activate', ${JSON.stringify(added.id)})`);
    await wait(300);
    check('the bar follows the mode change', await js('document.querySelector(".chip .name").textContent === "Smoke mode"'));
    await snap(settings, '06-settings-modes');
    await js('(() => { const t = document.querySelector("textarea"); t.value = "What is the fee?"; t.dispatchEvent(new Event("input")); t.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); })()');
    await wait(900);
    const system = llmCalls.at(-1).system;
    check('mode instructions and file text reach the model', system.length === 2 && system[1].text.includes('Follow the script.') && system[1].text.includes('Fee is 12 percent'));

    // Bar low on the screen: panels open over it, and the bar does not move
    // while they open and grow.
    await js('(() => { const t = document.querySelector("textarea"); t.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); })()');
    await wait(300);
    const high = overlay.getBounds();
    const barTop = async () => (await js('document.querySelector(".bar").getBoundingClientRect().top')) + overlay.getBounds().y;
    const barTopHigh = await barTop();
    for (let i = 0; i < 12; i += 1) k.runCommand('moveDown');
    await wait(500);
    const lay = (await js('window.koode.invoke("state:get")')).app.overlay;
    const low = overlay.getBounds();
    const barTopLow = await barTop();
    check('with the bar low, panels open over it', lay.up === true && await js('document.querySelector("#root").classList.contains("up")'), JSON.stringify({ lay, high, low }));
    check('the window ends at the bar and has the room above it', low.height === lay.max && Math.abs(barTopLow - (barTopHigh + 12 * 64)) <= 1, JSON.stringify({ low, barTopHigh, barTopLow }));
    check('the tall window is watched so its clear part lets the mouse through', k.getPlacement().watching === true, JSON.stringify(k.getPlacement()));
    await js('(() => { const t = document.querySelector("textarea"); t.value = "And after that?"; t.dispatchEvent(new Event("input")); t.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); })()');
    await wait(900);
    const over = await js('(() => { const r = (q) => document.querySelector(q).getBoundingClientRect(); return { panel: [r(".panel").top, r(".panel").bottom], bar: [r(".bar").top, r(".bar").bottom], view: window.innerHeight }; })()');
    const lowAfter = overlay.getBounds();
    check('the answer opens over the bar and the window stays as it was', over.panel[1] < over.bar[0] && over.panel[0] >= 0 && JSON.stringify(lowAfter) === JSON.stringify(low) && Math.abs((await barTop()) - barTopLow) <= 1, JSON.stringify({ over, lowAfter }));
    await snap(overlay, '07-answer-over-the-bar');
    await js('(() => { const t = document.querySelector("textarea"); t.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); })()');
    for (let i = 0; i < 12; i += 1) k.runCommand('moveUp');
    await wait(500);
    const back = overlay.getBounds();
    check('moved back up, panels open under the bar again', (await js('window.koode.invoke("state:get")')).app.overlay.up === false && back.y === high.y && back.height <= 110 && Math.abs((await barTop()) - barTopHigh) <= 1, JSON.stringify(back));
    check('and the window takes every click again', k.getPlacement().watching === false && k.getPlacement().passing === false, JSON.stringify(k.getPlacement()));

    // Dragging goes through the app, not the system: start, move, end. The
    // pointer does not move in this test, so the bar must stay where it is.
    const beforeDrag = k.getPlacement().barAt;
    await js('window.koode.send("overlay:drag", "arm"); window.koode.send("overlay:drag", "start"); window.koode.send("overlay:drag", "move"); window.koode.send("overlay:drag", "end");');
    await wait(200);
    check('a drag that goes nowhere leaves the bar in place', JSON.stringify(k.getPlacement().barAt) === JSON.stringify(beforeDrag) && store.getSettings().overlayPosition.y === beforeDrag.y, JSON.stringify(k.getPlacement()));

    // Tucked away: the window becomes the small icon at the right edge of the
    // screen; a drag that goes nowhere leaves it there; then the bar comes back.
    const barBounds = overlay.getBounds();
    await js('window.koode.send("overlay:mini", true)');
    await wait(400);
    const tucked = overlay.getBounds();
    const workArea = require('electron').screen.getPrimaryDisplay().workArea;
    check('tucked away, the window is the small icon at the right edge of the screen', tucked.width === 76 && tucked.height === 76 && tucked.x + 76 - 14 === workArea.x + workArea.width - 8 && k.getPlacement().mini === true && store.getSettings().overlayMini === true, JSON.stringify({ tucked, workArea }));
    check('the page shows only the icon', await js('document.querySelector("#root").classList.contains("tucked") && getComputedStyle(document.querySelector(".bar")).display === "none" && getComputedStyle(document.querySelector(".orb")).display === "grid"'));
    await snap(overlay, '08-tucked-away');
    await js('window.koode.send("overlay:drag", "start"); window.koode.send("overlay:drag", "move"); window.koode.send("overlay:drag", "end");');
    await wait(200);
    check('its place is remembered after a drag', JSON.stringify(store.getSettings().miniPosition) === JSON.stringify({ x: tucked.x, y: tucked.y }), JSON.stringify(store.getSettings().miniPosition));
    await js('window.koode.send("overlay:mini", false)');
    await wait(400);
    check('and the bar comes back where it was', JSON.stringify(overlay.getBounds()) === JSON.stringify(barBounds) && k.getPlacement().mini === false && await js('!document.querySelector("#root").classList.contains("tucked")'), JSON.stringify(overlay.getBounds()));

    // Another Mac: an installer made from the running app. The commands that
    // only a Mac has are stood in for; the copy's own check runs for real,
    // with this Electron in place of the copy's.
    const copyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'koode-smoke-copy-'));
    const shell = path.join(copyDir, 'shell', 'Koode.app');
    fs.mkdirSync(path.join(shell, 'Contents', 'MacOS'), { recursive: true });
    fs.mkdirSync(path.join(shell, 'Contents', 'Resources', 'app'), { recursive: true });
    fs.writeFileSync(path.join(shell, 'Contents', 'MacOS', 'Koode'), '');
    fs.writeFileSync(path.join(shell, 'Contents', 'Info.plist'), '<key>CFBundleVersion</key><string>1.0.0</string>');
    const tools = [];
    let packedPreset = null;
    const standIn = (command, args, options = {}) => new Promise((resolve, reject) => {
      const tool = path.basename(command);
      tools.push(tool);
      if (tool === 'Koode') {
        execFile(process.execPath, args, { env: { ...options.env, PATH: process.env.PATH } }, (error, stdout, stderr) => {
          if (error) reject(Object.assign(error, { stdout: String(stdout), stderr: String(stderr) }));
          else resolve({ stdout: String(stdout), stderr: String(stderr) });
        });
        return;
      }
      if (tool === 'ditto') fs.cpSync(args[0], args[1], { recursive: true });
      if (tool === 'hdiutil') {
        const stage = args[args.indexOf('-srcfolder') + 1];
        packedPreset = fs.readFileSync(path.join(stage, 'Koode.app', 'Contents', 'Resources', 'app', 'preset.bin'));
        fs.writeFileSync(args[args.length - 1], 'disk image');
      }
      resolve({ stdout: '', stderr: '' });
    });
    k.openSettings('copy');
    await wait(500);
    check('Settings has the Another Mac page', await settings.webContents.executeJavaScript('document.querySelector("h1")?.textContent === "Another Mac" && [...document.querySelectorAll(".nav")].length === 7'));
    await snap(settings, '07-settings-another-mac');
    await settings.webContents.executeJavaScript('window.__steps = []; window.koode.on("copy", (e) => window.__steps.push(e.step)); true');
    const empty = await k.makeCopy({ keys: 'other', otherKeys: { anthropic: '  ' }, test: { run: standIn, bundle: shell, savePath: path.join(copyDir, 'none.dmg') } });
    check('other keys have to be given before an installer is made', empty.ok === false && /Paste at least one key/.test(empty.message) && tools.length === 0, JSON.stringify(empty));
    const savePath = path.join(copyDir, 'Koode Installer.dmg');
    const workFolders = () => fs.readdirSync(os.tmpdir()).filter((name) => /^koode-copy-[A-Za-z0-9]{6}$/.test(name)).sort().join(' ');
    const workBefore = workFolders();
    const made = await k.makeCopy({ keys: 'mine', modeIds: [added.id, 'no-such-mode'], test: { run: standIn, bundle: shell, savePath } });
    check('an installer is made from the running app and saved where asked', made.ok === true && made.path === savePath && fs.readFileSync(savePath, 'utf8') === 'disk image'
      && made.keys.anthropic && made.keys.elevenlabs && made.modes === 1 && made.files === 4, JSON.stringify(made));
    check('the steps run in order and the copy checks itself', tools.join(' ') === 'ditto xattr codesign codesign Koode hdiutil', tools.join(' '));
    check('each step is reported to the Settings page', JSON.stringify(await settings.webContents.executeJavaScript('window.__steps')) === JSON.stringify(STEPS));
    const carried = packedPreset ? openPreset(packedPreset).payload : { keys: {}, modes: [] };
    check('the copy holds the keys and the ticked mode, sealed', carried.keys.anthropic === 'test-anthropic' && carried.keys.elevenlabs === 'test-elevenlabs'
      && carried.modes.length === 1 && carried.modes[0].name === 'Smoke mode' && carried.modes[0].files.length === 4
      && !packedPreset.toString('utf8').includes('test-anthropic'));
    const copyLog = fs.readFileSync(path.join(process.env.KOODE_DATA_DIR, 'logs', 'koode.log'), 'utf8');
    check('the log notes the installer without the keys', /"event":"copy:done"/.test(copyLog) && !copyLog.includes('test-anthropic') && !copyLog.includes('test-elevenlabs'));
    check('the working folder is cleared away', workFolders() === workBefore, workFolders());

    // Usage: what this run used was counted as it happened, and Settings shows it in rupees.
    const inr = (usd) => `₹${(usd * 93).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const usedToday = k.usage.summary().periods.today;
    const asked = usedToday.claude.kinds.ask || { calls: 0 };
    const noted = usedToday.claude.kinds.summary || { calls: 0 };
    check('answers, call notes and the audio of the call were counted as they were used',
      asked.calls >= 2 && asked.cacheRead === asked.calls * 800 && noted.calls >= 1 && usedToday.audio.me > 0
      && Math.abs(usedToday.claude.usd - (asked.calls * (1200 * 2 + 800 * 0.1 + 90 * 10) + noted.calls * (5000 * 2 + 300 * 10)) / 1e6) < 1e-9,
      `${asked.calls} answers, ${noted.calls} notes, ${usedToday.audio.me.toFixed(1)} s of audio, $${usedToday.usd.toFixed(5)}`);
    k.openSettings('usage');
    await wait(600);
    const spendRows = () => settings.webContents.executeJavaScript('[...document.querySelectorAll(".spend tbody tr")].map((tr) => [...tr.querySelectorAll("td")].map((td) => td.textContent))');
    let spend = await spendRows();
    check('Settings › Usage shows today, this month and everything, in rupees',
      await settings.webContents.executeJavaScript('document.querySelector("h1").textContent') === 'Usage'
      && spend.length === 3 && spend[0][0] === 'Claude' && spend[0][1] === inr(usedToday.claude.usd) && spend[0][3] === inr(usedToday.claude.usd)
      && spend[1][0] === 'ElevenLabs' && spend[1][1] === inr(usedToday.audio.usd)
      // The total is the sum of the two lines as they are shown, to the paisa.
      && spend[2][1] === `₹${((Math.round(usedToday.claude.usd * 9300) + Math.round(usedToday.audio.usd * 9300)) / 100).toFixed(2)}$${usedToday.usd.toFixed(2)}`, JSON.stringify(spend));
    await snap(settings, '08-settings-usage');
    // More is used while the page is open: an hour of the other side's audio, 22 cents.
    engine.meter({ service: 'elevenlabs', source: 'them', seconds: 3600 });
    await wait(2100);
    spend = await spendRows();
    check('the page follows what is used while it is open', spend[1][1] === inr(usedToday.audio.usd + 0.22), JSON.stringify(spend[1]));
    await settings.webContents.executeJavaScript(`(() => {
      const rate = document.querySelector('input.rate');
      rate.focus(); rate.value = '100'; rate.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await wait(400);
    spend = await spendRows();
    check('the rupee rate can be set, and is kept', store.getSettings().usdToInr === 100
      && spend[1][1] === `₹${((usedToday.audio.usd + 0.22) * 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, JSON.stringify(spend[1]));
    await settings.webContents.executeJavaScript('window.koode.invoke("settings:set", { usdToInr: "nonsense" })');
    check('a rate that is not a number goes back to the usual one', store.getSettings().usdToInr === 93);
    const usageFile = path.join(process.env.KOODE_DATA_DIR, 'data', 'usage.json');
    check('the count is kept in the data folder', fs.existsSync(usageFile) && JSON.parse(fs.readFileSync(usageFile, 'utf8')).v === 1);

    // privacy toggle and shortcuts
    await js('window.koode.invoke("settings:set", { hideFromCapture: true })');
    await wait(300);
    check('hide-from-sharing switches on without errors', store.getSettings().hideFromCapture === true);
    await js('window.koode.invoke("settings:set", { hideFromCapture: false })');
    const state = await js('window.koode.invoke("state:get")');
    const failed = state.shortcuts.filter((s) => s.failed).map((s) => s.id);
    console.log('INFO  shortcuts that could not be registered here:', failed.join(', ') || 'none');
    k.hideOverlay();
    check('bar hides', !overlay.isVisible());
    k.runCommand('toggleOverlay');
    check('bar shows again', overlay.isVisible());
    check('no page errors', consoleErrors.length === 0, consoleErrors.join(' | '));
  } catch (error) {
    check('smoke run completed', false, error.stack || String(error));
  }
  const failedChecks = results.filter((r) => !r.ok);
  console.log(`\nSMOKE ${failedChecks.length ? 'FAILED' : 'OK'}: ${results.length - failedChecks.length}/${results.length} checks passed`);
  app.exit(failedChecks.length ? 1 : 0);
};
