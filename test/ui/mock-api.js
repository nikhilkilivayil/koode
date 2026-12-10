// Stand-in for the preload bridge so the pages can be opened in a plain browser.
(() => {
  const listeners = { state: [], engine: [], command: [], copy: [], usage: [], account: [] };
  const now = Date.now();
  const files = [];
  const names = ['Asha_Menon', 'Ravi_Kumar', 'Meera_Nair', 'Arun_Das', 'Divya_Rao', 'Kiran_Thomas', 'Latha_Iyer', 'Manoj_Pillai', 'Priya_Varma', 'Suresh_Babu'];
  names.forEach((n, i) => files.push({ id: `f${i}`, name: `Call_Script_${n}_07Dec2026.md`, ext: 'md', size: 14000 + i * 300, chars: 14000 }));
  const state = {
    app: { name: 'Koode', version: '0.1.0', platform: 'darwin', dataDir: '/Users/you/Library/Application Support/Koode/data', packaged: true, keysEncrypted: true, standalone: false, madeAt: null, copy: { available: true, reason: '', chip: 'an Apple chip (M1 or newer)', minMacOS: '13' } },
    settings: { userName: 'Nikhil', model: 'claude-sonnet-5-5', transcriptionLanguage: 'ml-en', outputLanguage: 'English', useScreen: true, hideFromCapture: false, openAtLogin: false, captureSystemAudio: true, micDeviceId: 'default', autoSummary: true, usdToInr: 93, activeModeId: 'board', focusFileId: null, shortcuts: {} },
    keys: { anthropic: true, elevenlabs: true },
    // Google sign-in: not set up, on the Mac where Koode was set up.
    account: { setUp: false, setupMac: true, account: null, drive: false, needsSignIn: false, signingIn: false, error: '', folderName: 'Koode App Data', backup: null },
    modes: [
      { id: 'general', name: 'General', context: '', locked: true, files: [] },
      { id: 'board', name: 'Board recruitment', context: 'I am inviting senior people to a founding board. Follow the script for the person on the call.', files },
      { id: 'sales', name: 'Sales conversation', context: 'I am selling.', files: [files[0]] },
      { id: 'team', name: 'Team meeting', context: '', files: [] },
    ],
    shortcuts: [
      ['toggleOverlay', 'Show or hide Koode', 'CommandOrControl+\\', 'always'], ['assist', 'Ask about the screen or the call', 'CommandOrControl+Return', 'visible'],
      ['toggleSession', 'Start or stop listening', 'CommandOrControl+Shift+\\', 'always'], ['newChat', 'Start a new chat', 'CommandOrControl+R', 'focused'],
      ['openSettings', 'Open settings', 'CommandOrControl+,', 'focused'], ['moveUp', 'Move the bar up', 'CommandOrControl+Up', 'visible'],
      ['moveDown', 'Move the bar down', 'CommandOrControl+Down', 'visible'], ['moveLeft', 'Move the bar left', 'CommandOrControl+Left', 'visible'],
      ['moveRight', 'Move the bar right', 'CommandOrControl+Right', 'visible'], ['scrollUp', 'Scroll the answer up', 'CommandOrControl+Shift+Up', 'visible'],
      ['scrollDown', 'Scroll the answer down', 'CommandOrControl+Shift+Down', 'visible'],
    ].map(([id, label, accel, scope]) => ({ id, label, accel, scope, isDefault: true, failed: id === 'moveLeft' })),
    options: {
      models: [{ id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (balanced, recommended)' }, { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (fastest)' }],
      transcriptionLanguages: [{ id: 'ml-en', label: 'Malayalam + English (mixed)' }, { id: 'en', label: 'English' }],
      outputLanguages: [{ id: 'English', label: 'English' }, { id: 'Malayalam', label: 'Malayalam' }],
      supportedFiles: ['pdf', 'docx'],
    },
    engine: { chat: [], session: { state: 'idle' } },
  };
  // What Settings › Usage is given: three stretches of time, each with the two services.
  const kind = (calls, input, output, usd, cacheRead = 0, cacheWrite = 0) => ({ usd, calls, input, output, cacheRead, cacheWrite });
  const stretch = (claudeUsd, kinds, models, me, them) => {
    const audioUsd = ((me + them) / 3600) * 0.22;
    const sum = (field) => Object.values(kinds).reduce((total, k) => total + k[field], 0);
    return {
      usd: claudeUsd + audioUsd,
      claude: { usd: claudeUsd, calls: sum('calls'), input: sum('input'), output: sum('output'), cacheRead: sum('cacheRead'), cacheWrite: sum('cacheWrite'), unpriced: 0, kinds, models },
      audio: { usd: audioUsd, seconds: me + them, me, them },
    };
  };
  window.__usage = {
    since: '2026-12-07T19:35:50.000Z',
    imported: { from: '2026-12-07T19:35:50.000Z', to: '2026-12-09T08:54:22.000Z', claude: 10, audio: 10 },
    prices: { asOf: '2026-12-09', audioPerHour: 0.22, known: ['claude-sonnet-5-5', 'claude-haiku-5-5'] },
    periods: {
      today: stretch(0.2162, { summary: kind(2, 91179, 3189, 0.2142), repair: kind(14, 4100, 1500, 0.002) },
        { 'claude-sonnet-5-5': { usd: 0.2142, calls: 2 }, 'claude-haiku-5-5': { usd: 0.002, calls: 14 } }, 4611, 2990),
      month: stretch(0.7796, { ask: kind(5, 4567, 21287, 0.2572, 13606, 13541), summary: kind(5, 220295, 8014, 0.5207), repair: kind(14, 4100, 1500, 0.002), test: kind(1, 14, 2, 0.00005) },
        { 'claude-sonnet-5-5': { usd: 0.7776, calls: 11 }, 'claude-haiku-5-5': { usd: 0.002, calls: 14 } }, 12480, 9050),
      all: stretch(0.7796, { ask: kind(5, 4567, 21287, 0.2572, 13606, 13541), summary: kind(5, 220295, 8014, 0.5207), repair: kind(14, 4100, 1500, 0.002), test: kind(1, 14, 2, 0.00005) },
        { 'claude-sonnet-5-5': { usd: 0.7776, calls: 11 }, 'claude-haiku-5-5': { usd: 0.002, calls: 14 } }, 12480, 9050),
    },
  };
  const sessions = [
    { id: 's1', startedAt: now - 20 * 60000, durationSec: 430, title: 'Founding board call with an audit partner', lines: 62, modeName: 'Board recruitment' },
    { id: 's2', startedAt: now - 3 * 3600000, durationSec: 2180, title: 'പുതിയ office lease ചർച്ച', lines: 310, modeName: 'Board recruitment' },
    { id: 's3', startedAt: now - 27 * 3600000, durationSec: 55, title: 'No speech captured', lines: 0, modeName: 'General' },
    { id: 's4', startedAt: now - 3 * 86400000, durationSec: 3780, title: 'Advisory board discussion', lines: 540, modeName: 'Team meeting' },
  ];
  const record = {
    id: 's1', startedAt: now - 20 * 60000, durationSec: 430, title: 'Founding board call with an audit partner', modeName: 'Board recruitment',
    summaryCut: true,
    summary: '## Action items\n- Nikhil: send the two-page note by Friday\n- Candidate: share a detailed CV\n\n## Role and fit\n- Audit seat on the founding board; 8 to 12 hours a month at first\n- Equity of 1 to 2 percent was mentioned, not promised\n\n## Open questions\n- Whether the current firm allows an outside board seat',
    transcript: [
      { id: 'l1', t: 4, speaker: 'me', text: 'Good afternoon, thank you for taking the call. നിങ്ങൾ note വായിച്ചിരുന്നോ?' },
      { id: 'l2', t: 11, speaker: 'them', text: 'Yes, I went through it. I have a few questions on the structure.' },
      { id: 'l3', t: 19, speaker: 'me', text: 'Sure. ആദ്യം ഞാൻ ഒരു രണ്ട് മിനിറ്റ് overview തരാം.' },
    ],
    chat: [{ question: '', kind: 'assist', text: '> Thank you. Before the details, may I ask how much time you could give a board role this year?\n\nThen cover the hospital profile.', at: now }],
  };
  window.__calls = [];
  window.__audio = [];
  window.__state = state;
  window.__emit = (channel, payload) => { for (const fn of listeners[channel]) fn(payload); };
  window.koode = {
    invoke(channel, ...args) {
      window.__calls.push([channel, ...args]);
      if (channel === 'state:get') return Promise.resolve(JSON.parse(JSON.stringify(state)));
      if (channel === 'settings:set') { Object.assign(state.settings, args[0]); window.__emit('state', JSON.parse(JSON.stringify(state))); return Promise.resolve(state); }
      if (channel === 'modes:activate') { state.settings.activeModeId = args[0]; state.settings.focusFileId = null; window.__emit('state', JSON.parse(JSON.stringify(state))); return Promise.resolve(true); }
      if (channel === 'modes:focus') { state.settings.focusFileId = args[0]; window.__emit('state', JSON.parse(JSON.stringify(state))); return Promise.resolve(true); }
      if (channel === 'history:list') {
        const q = (args[0].query || '').toLowerCase();
        const items = sessions.filter((s) => !q || s.title.toLowerCase().includes(q));
        return Promise.resolve({ total: items.length + (q ? 0 : 40), items });
      }
      if (channel === 'history:get') return Promise.resolve(JSON.parse(JSON.stringify(record)));
      if (channel === 'history:summarise') {
        const next = JSON.parse(JSON.stringify(record));
        next.summary = '## Action items\n- Written again: send the two-page note by Friday';
        delete next.summaryCut;
        return new Promise((resolve) => setTimeout(() => resolve(next), 60));
      }
      if (channel === 'session:start') { setTimeout(() => window.__emit('engine', { type: 'session:state', session: { state: 'listening', id: 's9', elapsedMs: 0, lines: [], partial: {}, mixed: false, wantsSystemAudio: !window.__noSystemAudio } }), 10); return Promise.resolve({ ok: true }); }
      if (channel === 'turn:screenshot') return Promise.resolve('data:image/svg+xml;base64,' + btoa('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#345"/><text x="20" y="100" fill="#fff" font-size="20">screenshot</text></svg>'));
      if (channel === 'keys:test') return Promise.resolve({ ok: true, message: 'Key works.' });
      if (channel === 'usage:get') return Promise.resolve(JSON.parse(JSON.stringify(window.__usage)));
      // Sign-in and backup. Both windows hear of every change.
      const account = state.account;
      const told = () => { const copy = JSON.parse(JSON.stringify(state)); window.__emit('state', copy); window.__emit('account', copy.account); };
      if (channel === 'account:get') return Promise.resolve(JSON.parse(JSON.stringify(account)));
      if (channel === 'account:setup') {
        const answer = window.__setupAnswer || { ok: true };
        if (answer.ok) account.setUp = true;
        told();
        return Promise.resolve(answer);
      }
      if (channel === 'account:signin') {
        account.signingIn = true;
        account.error = '';
        told();
        return new Promise((resolve) => {
          window.__finishSignIn = () => {
            const answer = window.__signinAnswer || { ok: true, drive: true };
            account.signingIn = false;
            if (answer.ok) {
              Object.assign(account, { account: { sub: '1001', email: 'nikhil@example.com', name: 'Nikhil K' }, drive: answer.drive !== false, needsSignIn: false,
                backup: answer.drive === false ? null : { running: false, lastAt: Date.now() - 4 * 60000, error: null, sessions: 14, modes: 6, folderId: 'folder-1' } });
            } else if (!answer.cancelled) {
              account.error = answer.message;
            }
            told();
            resolve(answer);
          };
          if (!window.__holdSignIn) setTimeout(window.__finishSignIn, 80);
        });
      }
      if (channel === 'account:cancel') { window.__signinAnswer = { ok: false, cancelled: true, message: '' }; if (window.__finishSignIn) window.__finishSignIn(); window.__signinAnswer = null; return Promise.resolve(true); }
      if (channel === 'account:signout') { Object.assign(account, { account: null, drive: false, backup: null }); told(); return Promise.resolve({ ok: true }); }
      if (channel === 'account:removeSetup') { Object.assign(account, { setUp: false, account: null, drive: false, backup: null }); told(); return Promise.resolve({ ok: true }); }
      if (channel === 'backup:now') {
        account.backup.running = true;
        told();
        return new Promise((resolve) => setTimeout(() => {
          const answer = window.__backupAnswer || { ok: true };
          Object.assign(account.backup, { running: false }, answer.ok ? { lastAt: Date.now(), error: null } : { error: { code: answer.code, message: answer.message, at: Date.now() } });
          told();
          resolve(answer);
        }, 80));
      }
      if (channel === 'usage:plan') {
        const answer = window.__planAnswer || { ok: true, plan: { tier: 'creator', status: 'active', used: 41200, limit: 100000, resetAt: Date.UTC(2027, 0, 2), overage: null } };
        return new Promise((resolve) => setTimeout(() => resolve(answer), 60));
      }
      if (channel === 'copy:make') {
        // Steps arrive one after another, then the answer the test has set (or a finished installer).
        const answer = window.__copyAnswer || { ok: true, path: '/Users/you/Desktop/Koode Installer.dmg', name: 'Koode Installer.dmg', bytes: 142437862, keys: { anthropic: args[0].keys !== 'none', elevenlabs: args[0].keys !== 'none' }, modes: args[0].modeIds.length, files: 0 };
        const steps = window.__copySteps || ['copy', 'program', 'sign', 'check', 'pack'];
        return new Promise((resolve) => {
          steps.forEach((step, i) => setTimeout(() => window.__emit('copy', { step }), 40 * (i + 1)));
          setTimeout(() => resolve(answer), window.__copyHold || 40 * (steps.length + 1));
        });
      }
      if (channel === 'modes:save') { const m = { id: args[0].id || 'new1', name: args[0].name, context: args[0].context, files: [] }; if (!args[0].id) state.modes.push(m); else Object.assign(state.modes.find((x) => x.id === m.id), { name: m.name, context: m.context }); window.__emit('state', JSON.parse(JSON.stringify(state))); return Promise.resolve(m); }
      if (channel === 'shortcuts:set') { const s = state.shortcuts.find((x) => x.id === args[0].id); if (args[0].accel === undefined) { s.isDefault = true; } else { s.accel = args[0].accel; s.isDefault = false; } window.__emit('state', JSON.parse(JSON.stringify(state))); return Promise.resolve(state); }
      return Promise.resolve(true);
    },
    send(channel, ...args) {
      if (channel === 'audio') window.__audio.push([args[0], args[1].byteLength]);
      else window.__calls.push(['send:' + channel, ...args]);
    },
    on(channel, fn) { listeners[channel].push(fn); return () => {}; },
  };
})();
