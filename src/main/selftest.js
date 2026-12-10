'use strict';

// A copy of Koode checks itself with this file before it is packed as an
// installer (see copy.js). It is run by the copy's own app, as plain Node,
// from the copy's own program folder:
//
//   ELECTRON_RUN_AS_NODE=1 Koode.app/Contents/MacOS/Koode <this file> [--preset <file>]
//
// It answers one question: does the copy hold everything the program loads?
// A package left behind in node_modules would otherwise show up only on the
// other Mac. Nothing is opened on screen, and no permission, key store or
// network is touched. The last line printed is one line of JSON.

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');

// Files the app opens by path.
const FILES = [
  'package.json',
  'src/main/main.js',
  'src/main/capture.js',
  'src/preload/preload.js',
  'src/renderer/overlay.html',
  'src/renderer/overlay.js',
  'src/renderer/overlay.css',
  'src/renderer/settings.html',
  'src/renderer/settings.js',
  'src/renderer/settings.css',
  'src/renderer/signin.html',
  'src/renderer/signin.js',
  'src/renderer/signin.css',
  'src/renderer/shared.js',
  'src/renderer/theme.css',
  'src/renderer/audio.js',
  'src/renderer/pcm-worklet.js',
  'assets/trayTemplate.png',
  'assets/trayTemplate@2x.png',
];

// Parts of the program that load without Electron, and the packages they use.
const MODULES = [
  './defaults', './store', './context', './placement', './script', './llm', './stt', './engine',
  './extract', './preset', './copy', './prices', './usage', './google', './drive', './device', './backup',
  'ws', 'jszip', 'mammoth',
];

async function main() {
  const failed = [];
  let checked = 0;
  const check = (name, ok) => {
    checked += 1;
    if (!ok) failed.push(name);
  };

  for (const file of FILES) check(file, fs.existsSync(path.join(ROOT, file)));
  for (const name of MODULES) {
    let ok = true;
    try {
      require(name);
    } catch {
      ok = false;
    }
    check(name, ok);
  }
  // The PDF reader is loaded the way extract.js loads it. It warns on stderr
  // that it cannot draw pages here; reading text does not need that.
  let pdf = true;
  try {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    pdf = typeof pdfjs.getDocument === 'function';
  } catch {
    pdf = false;
  }
  check('pdfjs-dist', pdf);
  // What is only needed to build Koode stays behind.
  check('no build tools inside', !fs.existsSync(path.join(ROOT, 'node_modules', 'electron')));

  const report = { ok: true, checked };
  const at = process.argv.indexOf('--preset');
  if (at > 0 && process.argv[at + 1]) {
    try {
      const { openPreset } = require('./preset');
      const { payload } = openPreset(fs.readFileSync(process.argv[at + 1]));
      // Yes or no, and counts. Never the keys themselves.
      report.preset = {
        anthropic: Boolean(payload.keys && payload.keys.anthropic),
        elevenlabs: Boolean(payload.keys && payload.keys.elevenlabs),
        modes: Array.isArray(payload.modes) ? payload.modes.length : 0,
      };
      checked += 1;
    } catch {
      check('preset.bin', false);
    }
    report.checked = checked;
  }
  if (failed.length) {
    report.ok = false;
    report.failed = failed;
  }
  process.stdout.write(`\n${JSON.stringify(report)}\n`);
  process.exitCode = failed.length ? 1 : 0;
}

main().catch((error) => {
  process.stdout.write(`\n${JSON.stringify({ ok: false, failed: [String((error && error.message) || error).slice(0, 200)] })}\n`);
  process.exitCode = 1;
});
