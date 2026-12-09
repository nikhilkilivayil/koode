'use strict';

// Makes an installer that puts Koode on another Mac.
//
// On the Mac where Koode was set up, the app is a small shell that runs the
// program from the Koode folder (see scripts/package.mjs). Another Mac has no
// such folder and no Node.js to build one. So the copy made here carries the
// program inside the app: the shell that is running now is copied, the program
// and what it needs from node_modules are put inside it, the result is signed
// again and checked, and it is packed as a disk image with a link to the
// Applications folder next to it.
//
// The commands that only exist on a Mac (ditto, codesign, hdiutil) are run
// through `run`, which the caller passes in; this module has no Electron
// dependency so that the rest can be tested with plain Node.

const fs = require('node:fs');
const path = require('node:path');

const APP_NAME = 'Koode';
const MIN_MACOS = '13';
const DITTO = '/usr/bin/ditto';
const CODESIGN = '/usr/bin/codesign';
const HDIUTIL = '/usr/bin/hdiutil';
const XATTR = '/usr/bin/xattr';

// Left out of the copy. The PDF reader loads this only to draw pages; text is
// read without it. It is code built for one kind of chip, and code like that
// inside the copy would have to be signed and approved by macOS on its own.
const LEAVE_OUT = [/^@napi-rs\//];

const STEPS = ['copy', 'program', 'sign', 'check', 'pack'];

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

// The packages the program loads while it runs: what package.json lists under
// "dependencies", and what those need in turn. What is only used to build or
// test Koode (Electron itself, the packager) is not among them.
function runtimePackages(root) {
  const found = new Map(); // path relative to root -> package name
  const locate = (name, from) => {
    for (let dir = from; ; dir = path.dirname(dir)) {
      const candidate = path.join(dir, 'node_modules', name);
      if (fs.existsSync(path.join(candidate, 'package.json'))) return candidate;
      if (dir === root || !dir.startsWith(root)) return null;
    }
  };
  const visit = (dir) => {
    const pkg = readJson(path.join(dir, 'package.json'));
    if (!pkg) return;
    const names = [...Object.keys(pkg.dependencies || {}), ...Object.keys(pkg.optionalDependencies || {})];
    for (const name of names) {
      if (LEAVE_OUT.some((rule) => rule.test(`${name}/`))) continue;
      const at = locate(name, dir);
      if (!at) continue; // an optional package that was not installed
      const rel = path.relative(root, at);
      if (found.has(rel)) continue;
      found.set(rel, name);
      visit(at);
    }
  };
  visit(root);
  return [...found.keys()].sort().map((rel) => ({ name: found.get(rel), rel }));
}

const keep = (source) => path.basename(source) !== '.DS_Store';

// Puts the program into `dest`: the source, the pictures, and the packages it runs on.
async function assembleProgram(root, dest) {
  await fs.promises.mkdir(dest, { recursive: true });
  await fs.promises.copyFile(path.join(root, 'package.json'), path.join(dest, 'package.json'));
  for (const folder of ['src', 'assets']) {
    await fs.promises.cp(path.join(root, folder), path.join(dest, folder), { recursive: true, filter: keep });
  }
  const packages = runtimePackages(root);
  for (const { rel } of packages) {
    await fs.promises.cp(path.join(root, rel), path.join(dest, rel), {
      recursive: true,
      // A package's own node_modules holds packages too; each is copied on its own turn.
      filter: (source) => keep(source) && path.basename(source) !== 'node_modules',
    });
  }
  return { packages: packages.length };
}

// What the copy runs first. It says that the program is inside the app, and
// where the preset is when there is one.
function loaderSource() {
  return `'use strict';
// Koode, installed copy: the program is inside this app.
const fs = require('node:fs');
const path = require('node:path');

process.env.KOODE_STANDALONE = '1';
const preset = path.join(__dirname, 'preset.bin');
if (fs.existsSync(preset)) process.env.KOODE_PRESET = preset;
require(path.join(__dirname, 'program', 'src', 'main', 'main.js'));
`;
}

// Fills the app's own folder (Koode.app/Contents/Resources/app) for a copy.
async function writeAppFolder({ root, appDir, preset = null, version, arch }) {
  await fs.promises.rm(appDir, { recursive: true, force: true });
  await fs.promises.mkdir(appDir, { recursive: true });
  await fs.promises.writeFile(path.join(appDir, 'package.json'), `${JSON.stringify({
    name: 'koode',
    productName: APP_NAME,
    version,
    main: 'main.js',
  }, null, 2)}\n`);
  await fs.promises.writeFile(path.join(appDir, 'main.js'), loaderSource());
  const programDir = path.join(appDir, 'program');
  const { packages } = await assembleProgram(root, programDir);
  await fs.promises.writeFile(path.join(programDir, 'build.json'), `${JSON.stringify({
    version,
    arch,
    madeAt: new Date().toISOString(),
  }, null, 2)}\n`);
  if (preset) await fs.promises.writeFile(path.join(appDir, 'preset.bin'), preset);
  return { programDir, packages };
}

// The version Finder shows for the copy: the program's, not the shell's.
function setBundleVersion(plist, version) {
  let text = plist;
  for (const key of ['CFBundleShortVersionString', 'CFBundleVersion']) {
    text = text.replace(new RegExp(`(<key>${key}</key>\\s*<string>)[^<]*(</string>)`), `$1${version}$2`);
  }
  return text;
}

function chipName(arch) {
  return arch === 'arm64' ? 'an Apple chip (M1 or newer)' : 'an Intel chip';
}

// A short note that sits next to the app in the disk image.
function installNote(arch) {
  return [
    'Koode: how to install',
    '',
    '1. Drag Koode onto the Applications folder in this window.',
    '2. Open Koode from Applications.',
    '   If macOS says it could not verify Koode: click Done, open System Settings,',
    '   go to Privacy & Security, scroll down and click "Open Anyway".',
    '   macOS asks this once. The button is there for about an hour after you',
    '   first tried to open Koode; if it is gone, open Koode again.',
    '3. The Koode bar appears at the top of the screen. The first time you press',
    '   Listen or ask about the screen, macOS asks for the Microphone and for',
    '   Screen & System Audio Recording. Allow both, then quit Koode and open it again.',
    '',
    `This copy needs a Mac with ${chipName(arch)} and macOS ${MIN_MACOS} or newer.`,
    '',
    '',
    'Koode: install ചെയ്യുന്ന വിധം',
    '',
    '1. ഈ window-ൽ Koode-നെ Applications ഫോൾഡറിലേക്ക് വലിച്ചിടുക.',
    '2. Applications-ൽ നിന്ന് Koode തുറക്കുക.',
    '   macOS "could not verify" എന്ന് പറഞ്ഞാൽ: Done അമർത്തുക, System Settings തുറന്ന്',
    '   Privacy & Security-ൽ താഴേക്ക് scroll ചെയ്ത് "Open Anyway" അമർത്തുക.',
    '   ഇത് ഒരു തവണ മാത്രം. Koode തുറക്കാൻ ശ്രമിച്ച ശേഷം ഏകദേശം ഒരു മണിക്കൂർ ആ ബട്ടൺ',
    '   അവിടെ കാണും; കാണുന്നില്ലെങ്കിൽ Koode ഒന്നുകൂടി തുറന്നു നോക്കുക.',
    '3. സ്ക്രീനിന് മുകളിൽ Koode bar വരും. ആദ്യമായി Listen അമർത്തുമ്പോഴോ സ്ക്രീനിനെ കുറിച്ച്',
    '   ചോദിക്കുമ്പോഴോ macOS Microphone-ഉം Screen & System Audio Recording-ഉം ചോദിക്കും.',
    '   രണ്ടും അനുവദിച്ച ശേഷം Koode quit ചെയ്ത് വീണ്ടും തുറക്കുക.',
    '',
  ].join('\n');
}

function failAt(step, error) {
  const detail = String((error && (error.stderr || error.message)) || error).trim().split('\n').slice(-3).join(' ');
  const wrapped = new Error(detail || 'The step did not finish.');
  wrapped.step = step;
  return wrapped;
}

// Builds the disk image in `workDir` and returns where it is.
//   bundle: the Koode.app that is running (the shell)
//   root:   the Koode folder the program runs from
//   preset: Buffer from sealPreset(), or null
//   run(command, args, options) -> Promise<{ stdout, stderr }>, rejecting when the command fails
async function makeInstaller({ root, bundle, workDir, preset = null, version, arch, run, onStep = () => {} }) {
  const stage = path.join(workDir, 'stage');
  const app = path.join(stage, `${APP_NAME}.app`);
  const appDir = path.join(app, 'Contents', 'Resources', 'app');
  const dmg = path.join(workDir, `${APP_NAME}.dmg`);
  let step = STEPS[0];
  const begin = (name) => {
    step = name;
    onStep(name);
  };
  try {
    begin('copy');
    await fs.promises.mkdir(stage, { recursive: true });
    await run(DITTO, [bundle, app]);

    begin('program');
    const { programDir, packages } = await writeAppFolder({ root, appDir, preset, version, arch });
    const plistFile = path.join(app, 'Contents', 'Info.plist');
    await fs.promises.writeFile(plistFile, setBundleVersion(await fs.promises.readFile(plistFile, 'utf8'), version));

    // The app's contents changed, so the signature made for the shell no longer
    // fits. It is signed again without a certificate ("ad hoc"), then verified.
    begin('sign');
    // Marks that macOS keeps on files (where a file came from, Finder notes) do
    // not belong in a signed app; signing can refuse to go on with them there.
    await run(XATTR, ['-cr', app]).catch(() => {});
    await run(CODESIGN, ['--force', '--deep', '--sign', '-', app]);
    await run(CODESIGN, ['--verify', '--deep', '--strict', app]);

    // The copy runs its own check with its own program (see selftest.js).
    begin('check');
    const selfTestArgs = [path.join(programDir, 'src', 'main', 'selftest.js')];
    if (preset) selfTestArgs.push('--preset', path.join(appDir, 'preset.bin'));
    let report = null;
    let trouble = null;
    try {
      const checked = await run(path.join(app, 'Contents', 'MacOS', APP_NAME), selfTestArgs, {
        env: { PATH: '/usr/bin:/bin', HOME: process.env.HOME || '', ELECTRON_RUN_AS_NODE: '1' },
      });
      report = readReport(checked.stdout);
    } catch (error) {
      // The check ends with an error when something is missing; its report says what.
      report = readReport(error && error.stdout);
      trouble = error;
    }
    if (!report || !report.ok) {
      if (report && Array.isArray(report.failed)) throw new Error(`The copy is missing: ${report.failed.join(', ')}`);
      throw trouble || new Error('The copy did not answer its check.');
    }

    begin('pack');
    await fs.promises.symlink('/Applications', path.join(stage, 'Applications'));
    await fs.promises.writeFile(path.join(stage, 'How to install.txt'), installNote(arch));
    const pack = (extra) => run(HDIUTIL, ['create', '-volname', APP_NAME, '-srcfolder', stage, '-ov', '-format', 'UDZO', ...extra, dmg]);
    try {
      await pack(['-fs', 'HFS+']);
    } catch {
      await pack([]); // let macOS choose the format of the disk
    }
    const { size } = await fs.promises.stat(dmg);
    return { dmg, bytes: size, packages, report };
  } catch (error) {
    throw failAt(step, error);
  }
}

// The check prints one line of JSON as its last line.
function readReport(stdout) {
  const lines = String(stdout || '').trim().split('\n');
  try {
    return JSON.parse(lines[lines.length - 1]);
  } catch {
    return null;
  }
}

module.exports = {
  runtimePackages, assembleProgram, loaderSource, writeAppFolder, setBundleVersion, installNote,
  makeInstaller, chipName, STEPS, MIN_MACOS, APP_NAME,
};
