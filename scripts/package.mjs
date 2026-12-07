// Builds the Koode app shell into dist/. Run with: npm run package
//
// The shell is a small signed app that carries Koode's name, icon and the
// permission descriptions, and runs the program from this folder (src/).
// macOS ties the microphone, screen and keychain permissions to the exact
// signed app. Keeping the program outside the shell means a change to the
// program does not make macOS ask for those permissions again: the shell is
// rebuilt only when the shell itself changes (see `fingerprint` below).

import { packager } from '@electron/packager';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const sha = (value) => crypto.createHash('sha256').update(value).digest('hex');

const pkg = readJson(path.join(root, 'package.json'));
const platform = process.env.KOODE_PLATFORM || process.platform;
const arch = process.env.KOODE_ARCH || process.arch;
const force = process.argv.includes('--force');
const onMac = platform === 'darwin' && process.platform === 'darwin';

// Raise this only when the shell has to be rebuilt for a reason the
// fingerprint cannot see.
const SHELL_VERSION = '1.0.0';
const BUNDLE_ID = 'in.koode.app';
const electronVersion = readJson(path.join(root, 'node_modules', 'electron', 'package.json')).version;

const outDir = path.join(root, 'dist');
const appDir = path.join(outDir, `${pkg.productName}-${platform}-${arch}`);
const bundle = platform === 'darwin' ? path.join(appDir, `${pkg.productName}.app`) : appDir;
const stampFile = path.join(outDir, `.shell-${platform}-${arch}.json`);
const iconFile = path.join(root, 'assets', platform === 'darwin' ? 'icon.icns' : 'icon.png');

const extendInfo = {
  NSMicrophoneUsageDescription: 'Koode listens to your microphone to transcribe your side of a call.',
  NSAudioCaptureUsageDescription: 'Koode listens to this computer’s sound to transcribe the other side of a call.',
  NSScreenCaptureUsageDescription: 'Koode takes a screenshot when you ask a question about your screen.',
  LSMinimumSystemVersion: '13.0',
};

// What the shell runs. It looks for the Koode folder where the shell was
// built, then in the folders above the shell (which covers a moved folder).
const loader = `'use strict';
// Koode's app shell: finds the Koode folder and runs the program from it.
const fs = require('node:fs');
const path = require('node:path');
const { app, dialog } = require('electron');

const BUILT_IN = ${JSON.stringify(root)};

function isKoodeFolder(dir) {
  return fs.existsSync(path.join(dir, 'src', 'main', 'main.js'))
    && fs.existsSync(path.join(dir, 'node_modules', 'ws'));
}

function findFolder() {
  if (isKoodeFolder(BUILT_IN)) return BUILT_IN;
  let dir = process.resourcesPath;
  for (let i = 0; i < 6; i += 1) {
    dir = path.dirname(dir);
    if (isKoodeFolder(dir)) return dir;
  }
  return null;
}

const folder = findFolder();
if (folder) {
  require(path.join(folder, 'src', 'main', 'main.js'));
} else {
  app.whenReady().then(() => {
    dialog.showErrorBox(
      'Koode cannot find its files',
      'The Koode folder was moved or deleted. Open Start.command inside the Koode folder to set Koode up again.',
    );
    app.quit();
  });
}
`;

// The folder path is left out on purpose: a moved folder is found by the
// shell itself, so it should not cause a rebuild.
const fingerprint = sha([
  SHELL_VERSION,
  electronVersion,
  platform,
  arch,
  BUNDLE_ID,
  loader.replace(JSON.stringify(root), '"<folder>"'),
  fs.existsSync(iconFile) ? sha(fs.readFileSync(iconFile)) : 'no-icon',
  JSON.stringify(extendInfo),
].join('\n'));

function upToDate() {
  if (force || !fs.existsSync(bundle)) return false;
  try {
    return readJson(stampFile).fingerprint === fingerprint;
  } catch {
    return false;
  }
}

if (upToDate()) {
  process.exit(0);
}

console.log('Building the Koode app…');

if (onMac) {
  // Replacing an app that is running leaves it half alive; ask it to quit
  // (a plain terminate signal, which Koode treats like Quit).
  try {
    execFileSync('pkill', ['-x', pkg.productName], { stdio: 'ignore' });
  } catch { /* not running */ }
  for (let i = 0; i < 12; i += 1) {
    try {
      execFileSync('pgrep', ['-x', pkg.productName], { stdio: 'ignore' });
    } catch {
      break; // no such process: it has quit
    }
    execFileSync('sleep', ['0.5']);
  }
}

const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'koode-shell-'));
fs.writeFileSync(path.join(stage, 'package.json'), `${JSON.stringify({
  name: pkg.name,
  productName: pkg.productName,
  version: SHELL_VERSION,
  main: 'main.js',
}, null, 2)}\n`);
fs.writeFileSync(path.join(stage, 'main.js'), loader);

try {
  await packager({
    dir: stage,
    out: outDir,
    name: pkg.productName,
    platform,
    arch,
    electronVersion,
    appVersion: SHELL_VERSION,
    buildVersion: SHELL_VERSION,
    overwrite: true,
    asar: false,
    prune: false,
    quiet: true,
    icon: path.join(root, 'assets', 'icon'),
    appBundleId: BUNDLE_ID,
    appCategoryType: 'public.app-category.productivity',
    appCopyright: 'Private build',
    extendInfo,
  });
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}

if (onMac) {
  // The bundle was renamed and its Info.plist changed, so it is signed again
  // (ad hoc: no certificate needed).
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', bundle], { stdio: 'inherit' });
}

fs.writeFileSync(stampFile, `${JSON.stringify({ fingerprint, electronVersion, builtAt: new Date().toISOString() }, null, 2)}\n`);
console.log(`Built ${bundle}`);
