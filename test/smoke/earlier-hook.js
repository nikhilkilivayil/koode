'use strict';

// Checks the first start of this version on a Mac where an earlier one has
// been in use: what the diagnostics log holds of earlier use is taken into the
// count, including the part of the log that this very start puts aside.
// Run by test/smoke/earlier.sh, after test/smoke/earlier-seed.js.

const fs = require('node:fs');
const path = require('node:path');

const OUT = process.env.KOODE_SMOKE_OUT || '/tmp/koode-smoke-out';
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}

module.exports = async function earlier(k) {
  fs.mkdirSync(OUT, { recursive: true });
  const { app } = k;
  const logs = path.join(process.env.KOODE_DATA_DIR, 'logs');
  const expect = JSON.parse(fs.readFileSync(path.join(logs, 'expect.json'), 'utf8'));
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  const inr = (usd) => `₹${(Math.round(usd * 9300) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const consoleErrors = [];

  try {
    const overlay = k.getOverlay();
    if (overlay.webContents.isLoading()) await new Promise((r) => overlay.webContents.once('did-finish-load', r));
    await wait(400);

    const counted = k.usage.summary();
    const all = counted.periods.all;
    check('both parts of the earlier log were taken into the count', counted.imported && counted.imported.claude === 2 && counted.imported.audio === 2
      && counted.since === expect.since && counted.imported.to === expect.until, JSON.stringify(counted.imported));
    check('the notes are priced on the model of the question before them', near(all.claude.usd, expect.claudeUsd)
      && Object.keys(all.claude.models).join() === 'claude-opus-5-5' && all.claude.kinds.ask.calls === 1 && all.claude.kinds.summary.calls === 1, `$${all.claude.usd}`);
    check('the audio of both sides is in it', all.audio.me === 1800 && all.audio.them === 600 && near(all.audio.usd, expect.audioUsd), `$${all.audio.usd}`);
    check('none of it counts as today', counted.periods.today.usd === 0);

    // The long log was put aside by this start, over the part put aside before:
    // that older part is in the count only because it was read first.
    const aside = fs.readFileSync(path.join(logs, 'koode.log.1'), 'utf8');
    const log = fs.readFileSync(path.join(logs, 'koode.log'), 'utf8');
    const events = log.trim().split('\n').map((line) => JSON.parse(line));
    check('this start put the long log aside, over the older part', Buffer.byteLength(aside) === expect.longLogBytes
      && !aside.includes('claude-opus-5-5') && Buffer.byteLength(log) < 20000, `${Buffer.byteLength(aside)} bytes aside, ${Buffer.byteLength(log)} in the new log`);
    const noted = events.find((e) => e.event === 'usage:import');
    check('the new log says what was taken in, after saying that Koode started', events[0].event === 'app:start' && Boolean(noted)
      && noted.claude === 2 && noted.audio === 2 && noted.from === expect.since, JSON.stringify(noted));
    const kept = JSON.parse(fs.readFileSync(path.join(process.env.KOODE_DATA_DIR, 'data', 'usage.json'), 'utf8'));
    check('the count is kept, so the log is not read for it again', kept.v === 1 && kept.imported.claude === 2 && Object.keys(kept.days).length === 2);

    k.openSettings('usage');
    await wait(1200);
    const settings = k.getSettingsWindow();
    settings.webContents.on('console-message', (event) => {
      if (event.level === 'error' || event.level === 3) consoleErrors.push(event.message);
    });
    const page = await settings.webContents.executeJavaScript(`({
      title: document.querySelector('h1').textContent,
      lead: document.querySelector('.lead').textContent,
      rows: [...document.querySelectorAll('.spend tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent)),
      head: [...document.querySelectorAll('.spend thead th')].map((th) => th.textContent),
      notes: [...document.querySelectorAll('.footnote')].map((p) => p.textContent),
    })`);
    const since = new Date(expect.since);
    check('Settings › Usage opens on what was used before', page.title === 'Usage'
      && page.head[3] === `Since ${since.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`
      && page.rows[0][3] === inr(expect.claudeUsd) && page.rows[1][3] === inr(expect.audioUsd)
      && page.rows[0][1] === '₹0.00' && page.rows[2][1] === '₹0.00$0.00', JSON.stringify(page.rows));
    check('and says that it comes from the log', page.notes.some((text) => /comes from Koode's log/.test(text)), page.notes.join(' | '));
    const image = await settings.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, '40-usage-from-earlier-log.png'), image.toPNG());
    check('no page errors', consoleErrors.length === 0, consoleErrors.join(' | '));
  } catch (error) {
    check('run on an earlier log completed', false, error.stack || String(error));
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\nSMOKE ${failed.length ? 'FAILED' : 'OK'}: ${results.length - failed.length}/${results.length} checks passed (earlier use)`);
  app.exit(failed.length ? 1 : 0);
};
