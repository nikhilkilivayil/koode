'use strict';

// Puts together the app folder of an installed copy (what sits in
// Koode.app/Contents/Resources/app on another Mac), with a preset made from a
// Mac in use: keys, one mode with a script, changed settings.
// Used by test/smoke/standalone.sh:  node standalone-build.js <app folder>

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../../src/main/store');
const { sealPreset, buildPayload } = require('../../src/main/preset');
const { writeAppFolder } = require('../../src/main/copy');

const root = path.join(__dirname, '..', '..');
const appDir = path.resolve(process.argv[2]);

(async () => {
  const source = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'koode-source-')));
  source.setKeys({ anthropic: 'test-anthropic-from-preset', elevenlabs: 'test-elevenlabs-from-preset' });
  const mode = source.saveMode({ name: 'Carried mode', context: 'Follow the carried script.' });
  source.addModeFile(mode.id, { name: 'Carried script.md', size: 40, text: 'Opening line from the other Mac.' });
  source.saveMode({ name: 'Stays behind', context: 'Not ticked.' });
  source.setSettings({ outputLanguage: 'Malayalam', activeModeId: mode.id, userName: 'Owner of the first Mac' });

  // With KOODE_SMOKE_SIGNIN the first Mac had Google sign-in set up, and the copy carries it.
  const google = process.env.KOODE_SMOKE_SIGNIN ? { id: 'koode-test.apps.googleusercontent.com', secret: 'test-client-secret' } : null;
  const preset = sealPreset(buildPayload(source, { keys: source.getKeys(), modeIds: [mode.id], google }));
  const { packages } = await writeAppFolder({ root, appDir, preset, version: require('../../package.json').version, arch: process.arch });
  fs.writeFileSync(path.join(appDir, '..', 'expect.json'), JSON.stringify({ modeId: mode.id, packages }));
  console.log(`INFO  copy put together in ${appDir} (${packages} packages)`);
})().catch((error) => {
  console.error('Error:', error);
  process.exit(1);
});
