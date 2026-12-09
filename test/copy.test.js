'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const {
  runtimePackages, assembleProgram, loaderSource, setBundleVersion, installNote, makeInstaller, STEPS,
} = require('../src/main/copy');
const { sealPreset, openPreset } = require('../src/main/preset');

const root = path.join(__dirname, '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'koode-copy-test-'));
const has = (dir, ...parts) => fs.existsSync(path.join(dir, ...parts));

function runNode(args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, args, options, (error, stdout, stderr) => {
      if (error) {
        error.stdout = String(stdout);
        error.stderr = String(stderr);
        reject(error);
      } else resolve({ stdout: String(stdout), stderr: String(stderr) });
    });
  });
}
const lastLine = (text) => JSON.parse(text.trim().split('\n').pop());

test('the copy takes what the program runs on, not what builds or tests it', () => {
  const names = runtimePackages(root).map((p) => p.name);
  for (const needed of ['ws', 'jszip', 'mammoth', 'pdfjs-dist', 'pako', 'underscore', '@xmldom/xmldom']) {
    assert.ok(names.includes(needed), needed);
  }
  assert.ok(!names.includes('electron') && !names.includes('@electron/packager'));
  assert.ok(!names.some((name) => name.startsWith('@napi-rs/')), 'code built for one chip stays out');
  assert.equal(new Set(names).size, names.length);
});

test('the program put together for a copy passes its own check, and the check names what is missing', async () => {
  const dest = path.join(tmp(), 'program');
  const { packages } = await assembleProgram(root, dest);
  assert.ok(packages >= 20);
  for (const file of ['package.json', 'src/main/main.js', 'src/preload/preload.js', 'src/renderer/overlay.html', 'assets/trayTemplate.png',
    'node_modules/ws/package.json', 'node_modules/@xmldom/xmldom/package.json', 'node_modules/pdfjs-dist/legacy/build/pdf.mjs']) {
    assert.ok(has(dest, file), file);
  }
  for (const absent of ['test', 'scripts', 'logs', 'dist', 'README.md', 'Start.command', '.git', 'node_modules/electron', 'node_modules/@napi-rs', 'node_modules/@electron']) {
    assert.ok(!has(dest, absent), absent);
  }

  const preset = path.join(dest, '..', 'preset.bin');
  fs.writeFileSync(preset, sealPreset({ keys: { anthropic: 'sk-ant-check' }, settings: {}, modes: [{ id: 'm1', name: 'M', files: [] }] }));
  const good = await runNode([path.join(dest, 'src', 'main', 'selftest.js'), '--preset', preset]);
  const report = lastLine(good.stdout);
  assert.equal(report.ok, true);
  assert.ok(report.checked > 30);
  assert.deepEqual(report.preset, { anthropic: true, elevenlabs: false, modes: 1 });
  assert.ok(!good.stdout.includes('sk-ant-check'), 'the check never prints a key');

  fs.rmSync(path.join(dest, 'node_modules', 'pako'), { recursive: true });
  fs.rmSync(path.join(dest, 'src', 'renderer', 'theme.css'));
  fs.writeFileSync(preset, 'spoiled');
  const bad = await runNode([path.join(dest, 'src', 'main', 'selftest.js'), '--preset', preset]).catch((error) => error);
  assert.equal(bad.code, 1);
  const failed = lastLine(bad.stdout);
  assert.equal(failed.ok, false);
  for (const name of ['jszip', 'src/renderer/theme.css', 'preset.bin']) assert.ok(failed.failed.includes(name), name);
});

test('the copy starts the program inside it and points at its preset', () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'program', 'src', 'main'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'program', 'src', 'main', 'main.js'),
    'process.stdout.write(JSON.stringify({ alone: process.env.KOODE_STANDALONE, preset: process.env.KOODE_PRESET || null }));');
  fs.writeFileSync(path.join(dir, 'main.js'), loaderSource());
  const env = { PATH: process.env.PATH };
  return runNode([path.join(dir, 'main.js')], { env }).then(async (first) => {
    assert.deepEqual(JSON.parse(first.stdout), { alone: '1', preset: null });
    fs.writeFileSync(path.join(dir, 'preset.bin'), 'x');
    const second = await runNode([path.join(dir, 'main.js')], { env });
    assert.deepEqual(JSON.parse(second.stdout), { alone: '1', preset: path.join(dir, 'preset.bin') });
  });
});

test('Finder shows the program\'s version for the copy', () => {
  const plist = '<dict>\n  <key>CFBundleShortVersionString</key>\n    <string>1.0.0</string>\n  <key>CFBundleVersion</key>\n  <string>1.0.0</string>\n  <key>LSMinimumSystemVersion</key>\n  <string>13.0</string>\n</dict>';
  const next = setBundleVersion(plist, '0.1.0');
  assert.equal(next.match(/<string>0\.1\.0<\/string>/g).length, 2);
  assert.ok(next.includes('<string>13.0</string>'));
  assert.equal(setBundleVersion('<dict/>', '0.1.0'), '<dict/>');
});

test('the note in the installer says which Macs the copy is for, in both languages', () => {
  assert.ok(installNote('arm64').includes('an Apple chip (M1 or newer) and macOS 13 or newer'));
  assert.ok(installNote('x64').includes('an Intel chip'));
  assert.ok(installNote('arm64').includes('Open Anyway') && installNote('arm64').includes('വലിച്ചിടുക'));
});

// Stands in for the Mac-only commands. `ditto` copies the stand-in app, the
// copy's own check runs for real (with Node in place of the app), and `hdiutil`
// lists what would be packed.
function fakeMac({ failOn = null, refuseHfs = false } = {}) {
  const calls = [];
  const run = async (command, args, options = {}) => {
    const tool = path.basename(command);
    calls.push([tool, ...args]);
    if (failOn === tool) {
      const error = new Error(`Command failed: ${tool}`);
      error.stderr = `${tool}: first line\n${tool}: it did not work`;
      throw error;
    }
    if (tool === 'ditto') {
      fs.cpSync(args[0], args[1], { recursive: true });
      return { stdout: '', stderr: '' };
    }
    if (tool === 'Koode') {
      assert.equal(options.env.ELECTRON_RUN_AS_NODE, '1');
      return runNode(args, { env: { PATH: process.env.PATH } });
    }
    if (tool === 'hdiutil') {
      if (refuseHfs && args.includes('HFS+')) throw new Error('no such file system');
      const source = args[args.indexOf('-srcfolder') + 1];
      fs.writeFileSync(args[args.length - 1], fs.readdirSync(source).sort().join('\n'));
    }
    return { stdout: '', stderr: '' };
  };
  return { calls, run };
}

function fakeShell() {
  const bundle = path.join(tmp(), 'Koode.app');
  fs.mkdirSync(path.join(bundle, 'Contents', 'MacOS'), { recursive: true });
  fs.mkdirSync(path.join(bundle, 'Contents', 'Resources', 'app'), { recursive: true });
  fs.writeFileSync(path.join(bundle, 'Contents', 'MacOS', 'Koode'), 'binary');
  fs.writeFileSync(path.join(bundle, 'Contents', 'Info.plist'), '<key>CFBundleShortVersionString</key>\n<string>1.0.0</string>\n<key>CFBundleVersion</key>\n<string>1.0.0</string>');
  fs.writeFileSync(path.join(bundle, 'Contents', 'Resources', 'app', 'main.js'), '// the shell: runs the Koode folder');
  fs.writeFileSync(path.join(bundle, 'Contents', 'Resources', 'app', 'package.json'), '{"version":"1.0.0"}');
  return bundle;
}

test('an installer is made in order: copy, program, sign, check, pack', async () => {
  const workDir = tmp();
  const mac = fakeMac();
  const steps = [];
  const preset = sealPreset({ keys: { elevenlabs: 'el-in-copy' }, settings: {}, modes: [] });
  const made = await makeInstaller({
    root, bundle: fakeShell(), workDir, preset, version: '0.1.0', arch: 'arm64', run: mac.run, onStep: (step) => steps.push(step),
  });
  assert.deepEqual(steps, STEPS);
  assert.deepEqual(mac.calls.map((c) => c[0]), ['ditto', 'xattr', 'codesign', 'codesign', 'Koode', 'hdiutil']);

  const app = path.join(workDir, 'stage', 'Koode.app');
  const appDir = path.join(app, 'Contents', 'Resources', 'app');
  assert.deepEqual(mac.calls[2], ['codesign', '--force', '--deep', '--sign', '-', app]);
  assert.deepEqual(mac.calls[3], ['codesign', '--verify', '--deep', '--strict', app]);
  assert.equal(fs.readFileSync(path.join(appDir, 'main.js'), 'utf8'), loaderSource());
  assert.equal(JSON.parse(fs.readFileSync(path.join(appDir, 'package.json'), 'utf8')).version, '0.1.0');
  assert.ok(has(appDir, 'program', 'src', 'main', 'main.js') && has(appDir, 'program', 'node_modules', 'ws'));
  assert.deepEqual(openPreset(fs.readFileSync(path.join(appDir, 'preset.bin'))).payload.keys, { elevenlabs: 'el-in-copy' });
  const build = JSON.parse(fs.readFileSync(path.join(appDir, 'program', 'build.json'), 'utf8'));
  assert.equal(build.version, '0.1.0');
  assert.equal(build.arch, 'arm64');
  assert.ok(Date.parse(build.madeAt) > 0);
  assert.equal(fs.readFileSync(path.join(app, 'Contents', 'Info.plist'), 'utf8').match(/<string>0\.1\.0<\/string>/g).length, 2);

  assert.equal(made.dmg, path.join(workDir, 'Koode.dmg'));
  assert.equal(fs.readFileSync(made.dmg, 'utf8'), ['Applications', 'How to install.txt', 'Koode.app'].join('\n'));
  assert.equal(fs.readlinkSync(path.join(workDir, 'stage', 'Applications')), '/Applications');
  assert.ok(made.bytes > 0 && made.packages >= 20);
  assert.deepEqual(made.report.preset, { anthropic: false, elevenlabs: true, modes: 0 });
});

test('a step that fails is named, and the installer is not made', async () => {
  const workDir = tmp();
  const mac = fakeMac({ failOn: 'codesign' });
  const error = await makeInstaller({ root, bundle: fakeShell(), workDir, version: '0.1.0', arch: 'arm64', run: mac.run }).catch((e) => e);
  assert.equal(error.step, 'sign');
  assert.match(error.message, /it did not work/);
  assert.ok(!has(workDir, 'Koode.dmg'));
  assert.ok(!mac.calls.some((c) => c[0] === 'hdiutil'));
});

test('a disk format macOS refuses is left for macOS to choose', async () => {
  const workDir = tmp();
  const mac = fakeMac({ refuseHfs: true });
  const made = await makeInstaller({ root, bundle: fakeShell(), workDir, version: '0.1.0', arch: 'arm64', run: mac.run });
  const packs = mac.calls.filter((c) => c[0] === 'hdiutil');
  assert.equal(packs.length, 2);
  assert.ok(packs[0].includes('HFS+') && !packs[1].includes('HFS+'));
  assert.ok(made.bytes > 0);
  // With no preset the copy has none, and its check says nothing about one.
  assert.ok(!has(workDir, 'stage', 'Koode.app', 'Contents', 'Resources', 'app', 'preset.bin'));
  assert.equal(made.report.preset, undefined);
});
