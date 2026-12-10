'use strict';

// Settings window: General, Account, AI & keys, Usage, Modes, Shortcuts, Another Mac, About.

(function initSettings() {
  const { h, icon, mark, keyCaps, eventToAccel } = window.K;
  const api = window.koode;
  const side = document.getElementById('side');
  const main = document.getElementById('main');

  const PAGES = [
    ['general', 'General', 'sliders'],
    ['account', 'Account', 'user'],
    ['keys', 'AI & keys', 'key'],
    ['usage', 'Usage', 'chart'],
    ['modes', 'Modes', 'layers'],
    ['shortcuts', 'Shortcuts', 'keyboard'],
    ['copy', 'Another Mac', 'laptop'],
    ['about', 'About', 'info'],
  ];

  let state = null;
  let page = (location.hash || '#general').slice(1);
  if (!PAGES.some(([id]) => id === page)) page = 'general';
  let selectedModeId = null;
  let recordingId = null;
  let micDevices = [];
  let fileErrors = [];
  const keyStatus = {}; // name -> { ok, message }
  // Another Mac: what goes into the installer, and how making it is going.
  const copyWants = { keys: null, other: { anthropic: '', elevenlabs: '' }, modes: new Set() };
  const copyRun = { busy: false, step: null, result: null };
  // Usage: what was counted (asked for when the page opens, sent again as it
  // changes), the stretch of time whose detail is shown, and the plan check.
  let usage = null;
  let usagePeriod = 'all';
  const planCheck = { busy: false, result: null };
  // Account: what a button on that page is doing or last said, and which of
  // the two-step buttons ("signout", "remove") has been pressed once.
  const accountRun = { busy: '', message: '', asked: '' };

  const mac = () => state.app.platform === 'darwin';
  // A copy installed on another Mac does not make installers itself.
  const pages = () => PAGES.filter(([id]) => id !== 'copy' || !state.app.standalone);

  // ---- small builders ---------------------------------------------------------

  function toggle(checked, onchange, { disabled = false, label = '' } = {}) {
    const button = h('button', {
      class: 'switch', type: 'button', role: 'switch', 'aria-checked': String(Boolean(checked)), 'aria-label': label, disabled,
    });
    button.addEventListener('click', () => {
      const next = button.getAttribute('aria-checked') !== 'true';
      button.setAttribute('aria-checked', String(next));
      onchange(next);
    });
    return button;
  }

  function select(options, value, onchange, label) {
    const el = h('select', { 'aria-label': label }, options.map((o) => h('option', { value: o.id, selected: o.id === value }, o.label)));
    el.addEventListener('change', () => onchange(el.value));
    return el;
  }

  // A slider from min to max; onchange gets the number while it is dragged.
  function slider(value, { min, max, step, label, format }, onchange) {
    const input = h('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(value), 'aria-label': label });
    const readout = h('span', { class: 'readout' }, format(value));
    input.addEventListener('input', () => {
      readout.textContent = format(Number(input.value));
      onchange(Number(input.value));
    });
    return h('div', { class: 'slider' }, input, readout);
  }

  function item(name, desc, control) {
    return h('div', { class: 'item' },
      h('div', { class: 'text' }, h('div', { class: 'name' }, name), desc ? h('div', { class: 'desc' }, desc) : null),
      control);
  }

  function setSetting(patch) {
    return api.invoke('settings:set', patch);
  }

  function capsEl(accel) {
    return keyCaps(accel, mac()).map((c) => h('kbd', {}, c));
  }

  // ---- sidebar ------------------------------------------------------------------

  function renderSide() {
    side.replaceChildren(
      h('div', { class: 'brand' }, h('span', { html: mark(24) }), 'Koode'),
      ...pages().map(([id, label, iconName]) => h('button', {
        class: `nav ${page === id ? 'on' : ''}`, type: 'button', onclick: () => show(id),
      }, h('span', { html: icon(iconName, 17) }), label)),
      h('div', { class: 'spacer' }),
      h('div', { class: 'ver' }, `Version ${state.app.version}`),
    );
  }

  function show(id) {
    page = id;
    recordingId = null;
    accountRun.asked = '';
    accountRun.message = '';
    render();
    main.scrollTop = 0;
    if (id === 'usage') refreshUsage();
  }

  // ---- General ------------------------------------------------------------------

  async function refreshMics() {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      micDevices = devices.filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default');
    } catch {
      micDevices = [];
    }
  }

  function micTestButton() {
    const meter = h('div', { class: 'meter', hidden: true }, h('i', {}));
    const button = h('button', { class: 'btn', type: 'button' }, 'Test');
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        const id = state.settings.micDeviceId;
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: id && id !== 'default' ? { deviceId: { ideal: id } } : true,
        });
        const ctx = new AudioContext();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        ctx.createMediaStreamSource(stream).connect(analyser);
        const data = new Float32Array(analyser.fftSize);
        meter.hidden = false;
        button.textContent = 'Speak now…';
        const timer = setInterval(() => {
          analyser.getFloatTimeDomainData(data);
          let sum = 0;
          for (const v of data) sum += v * v;
          const rms = Math.sqrt(sum / data.length);
          meter.firstChild.style.width = `${Math.min(100, Math.round(rms * 600))}%`;
        }, 80);
        setTimeout(async () => {
          clearInterval(timer);
          for (const track of stream.getTracks()) track.stop();
          await ctx.close();
          meter.hidden = true;
          button.textContent = 'Test';
          button.disabled = false;
          await refreshMics();
          if (page === 'general') render();
        }, 6000);
      } catch {
        button.textContent = 'No access';
        button.disabled = false;
      }
    });
    return h('div', { class: 'row-actions' }, meter, button);
  }

  function renderGeneral() {
    const s = state.settings;
    const micOptions = [{ id: 'default', label: 'System default' },
      ...micDevices.map((d, i) => ({ id: d.deviceId, label: d.label || `Microphone ${i + 1}` }))];
    const nameInput = h('input', { type: 'text', value: s.userName || '', placeholder: 'Your name', 'aria-label': 'Your name' });
    nameInput.addEventListener('change', () => setSetting({ userName: nameInput.value.trim() }));

    return h('div', { class: 'page' },
      h('h1', {}, 'General'),
      h('p', { class: 'lead' }, 'How Koode shows up on screen, what it listens to, and how it answers.'),

      h('h2', {}, 'On screen'),
      h('div', { class: 'card' },
        item('Hide from screen sharing',
          'Leaves Koode out of screen shares, recordings and screenshots. Its Dock and menu bar icons are hidden too.',
          toggle(s.hideFromCapture, (v) => setSetting({ hideFromCapture: v }), { label: 'Hide from screen sharing' })),
        item('See-through',
          'How much of the screen stays visible behind the bar and its panels, such as the people on a call. 0% is solid.',
          slider(100 - Math.round((Number(s.panelOpacity) || 0.62) * 100), {
            min: 0, max: 70, step: 2, label: 'How see-through the bar and panels are', format: (v) => `${v}%`,
          }, (v) => setSetting({ panelOpacity: (100 - v) / 100 }))),
        item('Send a screenshot with questions',
          'Lets Koode see what you are looking at. The screenshot goes to Anthropic with the question.',
          toggle(s.useScreen, (v) => setSetting({ useScreen: v }), { label: 'Send a screenshot with questions' })),
        item('Open at login',
          state.app.packaged ? 'Starts Koode when you sign in to this Mac.' : 'Available in the built app (run Start.command once).',
          toggle(s.openAtLogin, (v) => setSetting({ openAtLogin: v }), { disabled: !state.app.packaged, label: 'Open at login' }))),

      h('h2', {}, 'Listening'),
      h('div', { class: 'card' },
        item('Spoken language', 'The language of your calls. Mixed Malayalam and English is written in both scripts.',
          select(state.options.transcriptionLanguages, s.transcriptionLanguage, (v) => setSetting({ transcriptionLanguage: v }), 'Spoken language')),
        item('Write English in English letters',
          'In a mixed call the transcriber can put spoken English in Malayalam letters. Koode has Claude rewrite those lines a moment later.',
          toggle(s.repairScript !== false, (v) => setSetting({ repairScript: v }), { label: 'Write English in English letters' })),
        item('Hear the other side',
          'Transcribes this computer’s sound as “Them”, separate from your microphone. Headphones give the cleanest result.',
          toggle(s.captureSystemAudio, (v) => setSetting({ captureSystemAudio: v }), { label: 'Hear the other side' })),
        item('Microphone', 'Used for your side of the call.',
          h('div', { class: 'row-actions' },
            select(micOptions, s.micDeviceId || 'default', (v) => setSetting({ micDeviceId: v }), 'Microphone'),
            micTestButton()))),

      h('h2', {}, 'Answers and notes'),
      h('div', { class: 'card' },
        item('Answer language', 'Language of answers and session notes.',
          select(state.options.outputLanguages, s.outputLanguage, (v) => setSetting({ outputLanguage: v }), 'Answer language')),
        item('Your name', 'Lets notes tell you apart from the other side.', nameInput),
        item('Write notes when a session ends', 'A title and a summary with action items, written from the transcript.',
          toggle(s.autoSummary !== false, (v) => setSetting({ autoSummary: v }), { label: 'Write notes when a session ends' }))),

      h('h2', {}, 'App'),
      h('div', { class: 'card' },
        item('Quit Koode', 'Stops listening and closes the bar.',
          h('button', { class: 'btn danger', type: 'button', onclick: () => api.invoke('app:quit') }, 'Quit'))));
  }

  // ---- AI & keys ---------------------------------------------------------------

  function keyBlock(name, title, purpose, hint) {
    const saved = state.keys[name];
    const status = keyStatus[name];
    const input = h('input', {
      type: 'password', autocomplete: 'off', spellcheck: 'false', 'aria-label': `${title} API key`,
      placeholder: saved ? 'A key is saved. Paste a new one to replace it.' : 'Paste the API key',
    });
    const save = h('button', { class: 'btn primary', type: 'button' }, 'Save');
    const test = h('button', { class: 'btn', type: 'button', disabled: !saved }, 'Test');
    const remove = saved ? h('button', { class: 'btn danger', type: 'button' }, 'Remove') : null;
    save.addEventListener('click', async () => {
      const value = input.value.trim();
      if (!value) return;
      delete keyStatus[name];
      await api.invoke('keys:set', { [name]: value });
    });
    input.addEventListener('keydown', (event) => { if (event.key === 'Enter') save.click(); });
    test.addEventListener('click', async () => {
      test.disabled = true;
      test.textContent = 'Testing…';
      keyStatus[name] = await api.invoke('keys:test', name);
      if (page === 'keys') render();
    });
    if (remove) {
      remove.addEventListener('click', async () => {
        delete keyStatus[name];
        await api.invoke('keys:set', { [name]: '' });
      });
    }
    return h('div', { class: 'block' },
      h('div', { class: 'item', }, h('div', { class: 'text' },
        h('div', { class: 'name' }, title, ' ', h('span', { class: `pill ${saved ? 'ok' : 'warn'}` }, saved ? 'Saved' : 'Not set')),
        h('div', { class: 'desc' }, purpose))),
      h('div', { class: 'keyline' }, input, save, test, remove),
      h('div', { class: 'help' }, status
        ? h('span', { class: status.ok ? 'desc good' : 'desc bad' }, status.message)
        : hint));
  }

  function renderKeys() {
    const page2 = h('div', { class: 'page' },
      h('h1', {}, 'AI & keys'),
      h('p', { class: 'lead' }, 'Koode runs on your own accounts. Each service bills you directly for what you use.'),
      h('div', { class: 'card' },
        keyBlock('anthropic', 'Anthropic (Claude)', 'Answers, assist during calls, and session notes.',
          'Create a key in the Claude Console, under API keys.'),
        keyBlock('elevenlabs', 'ElevenLabs', 'Live transcription of calls (Scribe).',
          'Create a key in ElevenLabs under Developers › API keys, with Speech to Text allowed.')),
      h('h2', {}, 'Model'),
      h('div', { class: 'card' },
        item('Claude model', 'Sonnet is a good default. Haiku answers fastest; Opus and Fable think longer.',
          select(state.options.models, state.settings.model, (v) => setSetting({ model: v }), 'Claude model'))),
      h('p', { class: 'footnote' }, state.app.keysEncrypted
        ? 'Keys are kept on this computer, encrypted with the system keychain. They are sent only to the service they belong to.'
        : 'Keys are kept on this computer. The system keychain is not available here, so they are stored without encryption.'));
    // Blocks carry their own padding; drop the inner item padding for alignment.
    for (const el of page2.querySelectorAll('.block > .item')) el.style.padding = '0';
    return page2;
  }

  // ---- Modes ---------------------------------------------------------------------

  function fileSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }

  let saveTimer = null;
  function queueModeSave(mode) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => api.invoke('modes:save', { id: mode.id, name: mode.name, context: mode.context }), 450);
  }

  function renderModes() {
    const modes = state.modes;
    if (!modes.some((m) => m.id === selectedModeId)) selectedModeId = state.settings.activeModeId;
    const mode = modes.find((m) => m.id === selectedModeId) || modes[0];
    const active = mode.id === state.settings.activeModeId;

    const list = h('div', { class: 'card modelist' },
      modes.map((m) => h('button', {
        class: `modeitem ${m.id === mode.id ? 'on' : ''}`, type: 'button',
        onclick: () => { selectedModeId = m.id; fileErrors = []; render(); },
      },
      h('span', { class: 'name' }, m.name),
      m.id === state.settings.activeModeId ? h('span', { class: 'live', title: 'In use' }) : null)),
      h('button', {
        class: 'modeitem', type: 'button',
        onclick: async () => {
          const created = await api.invoke('modes:save', { name: 'New mode', context: '' });
          selectedModeId = created.id;
          fileErrors = [];
          render();
          const nameField = main.querySelector('#mode-name');
          if (nameField) {
            nameField.focus();
            nameField.select();
          }
        },
      }, h('span', { html: icon('plus', 15) }), h('span', { class: 'name' }, 'New mode')));

    const name = h('input', { type: 'text', id: 'mode-name', value: mode.name, disabled: Boolean(mode.locked), 'aria-label': 'Mode name' });
    const context = h('textarea', {
      id: 'mode-context',
      disabled: Boolean(mode.locked),
      'aria-label': 'Instructions',
      placeholder: 'Who you are on this call, what you want from it, and how Koode should help. For example: “I am interviewing a candidate for a board seat. Follow my script in order and give me the next line.”',
    }, mode.context || '');
    name.addEventListener('input', () => { mode.name = name.value; queueModeSave(mode); });
    context.addEventListener('input', () => { mode.context = context.value; queueModeSave(mode); });

    const files = (mode.files || []).map((file) => h('div', { class: 'filecard' },
      h('span', { class: 'ext' }, file.ext || 'file'),
      h('span', { class: 'fname', title: file.name }, file.name),
      h('span', { class: 'fsize' }, fileSize(file.size)),
      h('button', {
        class: 'iconbtn', type: 'button', title: `Remove ${file.name}`, 'aria-label': `Remove ${file.name}`, html: icon('close', 14),
        onclick: () => api.invoke('modes:removeFile', mode.id, file.id),
      })));

    const add = h('button', { class: 'btn', type: 'button' }, h('span', { html: icon('plus', 14) }), 'Add reference files');
    add.addEventListener('click', async () => {
      add.disabled = true;
      const result = await api.invoke('modes:addFiles', mode.id);
      fileErrors = result.errors || [];
      add.disabled = false;
      render();
    });

    const editor = h('div', { class: 'card editor' },
      h('label', { for: 'mode-name' }, 'Name'),
      name,
      h('label', { for: 'mode-context' }, 'Instructions'),
      context,
      h('div', { class: 'help' }, mode.locked
        ? 'General has no instructions of its own. Create a mode for a specific kind of call.'
        : 'Saved as you type. Koode follows these in every answer while this mode is in use.'),
      h('label', {}, `Reference files (${(mode.files || []).length})`),
      files.length ? h('div', { class: 'files' }, files) : null,
      h('div', { class: 'help' }, 'PDF, Word, PowerPoint, text, Markdown and code files, up to 20 MB each. The text is read on this computer. Before a call, pick one script from the bar to have it read in full.'),
      h('div', { style: null }, add),
      fileErrors.length ? h('div', { class: 'errors' }, fileErrors.map((e) => h('div', {}, e))) : null,
      h('div', { class: 'editor-foot' },
        active
          ? h('span', { class: 'pill ok' }, 'In use')
          : h('button', { class: 'btn primary', type: 'button', onclick: () => api.invoke('modes:activate', mode.id) }, 'Use this mode'),
        mode.locked ? h('span', {}) : h('button', {
          class: 'btn danger', type: 'button',
          onclick: async (event) => {
            const button = event.currentTarget;
            if (button.dataset.armed !== '1') {
              button.dataset.armed = '1';
              button.textContent = 'Delete mode and its files?';
              setTimeout(() => { button.dataset.armed = ''; button.textContent = 'Delete mode'; }, 3500);
              return;
            }
            selectedModeId = null;
            await api.invoke('modes:delete', mode.id);
          },
        }, 'Delete mode')));
    add.parentElement.style.marginTop = '10px';

    return h('div', { class: 'page' },
      h('h1', {}, 'Modes'),
      h('p', { class: 'lead' }, 'A mode is a set of instructions and reference files for one kind of call. One mode is in use at a time.'),
      h('div', { class: 'modes' }, list, editor));
  }

  // ---- Shortcuts -----------------------------------------------------------------

  const SCOPE_TEXT = {
    always: 'Works anywhere',
    visible: 'Works anywhere while the bar is showing',
    focused: 'Works while typing in the bar',
  };

  function renderShortcuts() {
    const rows = state.shortcuts.map((s) => {
      const recording = recordingId === s.id;
      const button = h('button', {
        class: `hotkey ${recording ? 'recording' : ''}`, type: 'button', 'aria-label': `Change shortcut: ${s.label}`,
      }, recording ? 'Press keys…' : s.accel ? capsEl(s.accel) : 'None');
      button.addEventListener('click', () => {
        recordingId = recording ? null : s.id;
        render();
      });
      const reset = !s.isDefault ? h('button', {
        class: 'iconbtn', type: 'button', title: 'Back to the default', 'aria-label': 'Back to the default', html: icon('reset', 14),
        onclick: () => api.invoke('shortcuts:set', { id: s.id }),
      }) : h('span', { class: 'iconbtn' });
      return h('div', { class: 'item' },
        h('div', { class: 'text' },
          h('div', { class: 'name' }, s.label),
          h('div', { class: `desc ${s.failed ? 'bad' : ''}` }, s.failed
            ? 'Could not be registered. Another app may be using these keys.'
            : SCOPE_TEXT[s.scope])),
        button, reset);
    });
    return h('div', { class: 'page' },
      h('h1', {}, 'Shortcuts'),
      h('p', { class: 'lead' }, 'Koode is built to be driven from the keyboard while you stay in your call.'),
      h('div', { class: 'card' }, rows),
      h('p', { class: 'footnote' }, 'Click a shortcut, then press the new keys. Esc cancels. Delete clears it.'));
  }

  document.addEventListener('keydown', (event) => {
    if (!recordingId || page !== 'shortcuts') return;
    event.preventDefault();
    event.stopPropagation();
    const id = recordingId;
    if (event.key === 'Escape') {
      recordingId = null;
      render();
      return;
    }
    if (event.key === 'Backspace' || event.key === 'Delete') {
      recordingId = null;
      api.invoke('shortcuts:set', { id, accel: '' });
      return;
    }
    const accel = eventToAccel(event);
    if (!accel) return;
    recordingId = null;
    api.invoke('shortcuts:set', { id, accel });
  }, true);

  // ---- Usage -----------------------------------------------------------------------

  async function refreshUsage() {
    usage = await api.invoke('usage:get');
    if (page === 'usage') render();
  }

  // Both services charge in US dollars. Rupees are shown first, at the rate set on this page.
  const rupeeRate = () => Number(state.settings.usdToInr) || 93;

  // Amounts are rounded to the paisa once, so that a total is the sum of the
  // lines shown above it.
  const paise = (usd) => Math.round(usd * rupeeRate() * 100);
  const showPaise = (amount) => `₹${(amount / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  function rupees(usd) {
    return usd > 0 && paise(usd) === 0 ? 'under ₹0.01' : showPaise(paise(usd));
  }

  function dollars(usd) {
    if (usd > 0 && usd < 0.01) return 'under $0.01';
    return `$${usd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  function tokenCount(n) {
    if (n >= 1e6) return `${(n / 1e6).toFixed(2).replace(/\.?0+$/, '')}M`;
    if (n >= 1000) return `${Math.round(n / 1000)}K`;
    return String(n);
  }

  function audioLength(seconds) {
    if (seconds < 60) return `${Math.round(seconds)} s`;
    const minutes = Math.round(seconds / 60);
    return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  }

  const many = (n, one, more) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : more}`;
  const longDate = (ms) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
  // "Claude Sonnet 5.5" for claude-sonnet-5-5, from the list the model is chosen from.
  const modelName = (id) => {
    const known = (state.options.models || []).find((m) => m.id === id);
    return known ? known.label.replace(/\s*\(.*$/, '') : id;
  };

  // What Claude was asked for, in the order shown.
  const CLAUDE_KINDS = [
    ['ask', 'Answers', 'question', 'questions'],
    ['summary', 'Call notes', 'set of notes', 'sets of notes'],
    ['repair', 'Script fixing', 'line', 'lines'],
    ['test', 'Key checks', 'check', 'checks'],
  ];

  async function checkPlan() {
    if (planCheck.busy) return;
    planCheck.busy = true;
    planCheck.result = null;
    render();
    planCheck.result = await api.invoke('usage:plan');
    planCheck.busy = false;
    if (page === 'usage') render();
  }

  function planLine() {
    const result = planCheck.result;
    if (planCheck.busy) return 'Asking ElevenLabs…';
    if (!result) return 'What the plan has left for this period, for everything done on the account.';
    if (!result.ok) return result.message;
    const plan = result.plan;
    const name = plan.tier ? `${plan.tier.charAt(0).toUpperCase()}${plan.tier.slice(1).replace(/_/g, ' ')} plan` : 'Plan';
    const parts = [];
    if (plan.used !== null && plan.limit) {
      parts.push(`${plan.used.toLocaleString('en-IN')} of ${plan.limit.toLocaleString('en-IN')} credits used (${Math.round((plan.used / plan.limit) * 100)}%)`);
    } else if (plan.used !== null) {
      parts.push(`${plan.used.toLocaleString('en-IN')} credits used`);
    }
    if (plan.resetAt) parts.push(`starts afresh on ${longDate(plan.resetAt)}`);
    if (plan.overage) parts.push(`extra use so far ${plan.overage.currency} ${plan.overage.amount}`);
    return `${name}: ${parts.join(', ') || 'no figures given'}.`;
  }

  function renderUsage() {
    if (!usage) {
      return h('div', { class: 'page' }, h('h1', {}, 'Usage'), h('p', { class: 'lead' }, 'Adding it up…'));
    }
    const { periods, since, imported, prices } = usage;
    const counted = Boolean(since);
    const columns = [
      ['today', 'Today'],
      ['month', 'This month'],
      ['all', counted ? `Since ${new Date(since).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : 'So far'],
    ];
    const line = (label, pick) => h('tr', {},
      h('td', {}, label),
      columns.map(([id]) => h('td', { 'data-period': id }, rupees(pick(periods[id])))));
    const spend = h('div', { class: 'card' }, h('table', { class: 'spend' },
      h('thead', {}, h('tr', {}, h('th', {}, ''), columns.map(([, label]) => h('th', {}, label)))),
      h('tbody', {},
        line('Claude', (p) => p.claude.usd),
        line('ElevenLabs', (p) => p.audio.usd),
        h('tr', { class: 'total' },
          h('td', {}, 'Total'),
          columns.map(([id]) => h('td', { 'data-period': id },
            showPaise(paise(periods[id].claude.usd) + paise(periods[id].audio.usd)),
            h('span', { class: 'usd' }, dollars(periods[id].usd))))))));

    const p = periods[usagePeriod];
    const models = Object.entries(p.claude.models).sort((a, b) => b[1].usd - a[1].usd);
    const claudeRows = CLAUDE_KINDS.filter(([kind]) => p.claude.kinds[kind]).map(([kind, label, one, more]) => {
      const k = p.claude.kinds[kind];
      return item(label, `${many(k.calls, one, more)}: ${tokenCount(k.input + k.cacheRead + k.cacheWrite)} tokens in, ${tokenCount(k.output)} out`,
        h('span', { class: 'amount' }, rupees(k.usd)));
    });
    const audioRow = p.audio.seconds > 0 ? item('Live transcription',
      `${audioLength(p.audio.seconds)} of audio: your side ${audioLength(p.audio.me)}, the other side ${audioLength(p.audio.them)}`,
      h('span', { class: 'amount' }, rupees(p.audio.usd))) : null;
    const detail = claudeRows.length || audioRow ? [
      claudeRows.length ? h('h3', {}, 'Claude', models.length ? h('span', { class: 'models' },
        models.map(([id, m]) => `${modelName(id)} ${rupees(m.usd)}`).join('  ·  ')) : null) : null,
      claudeRows.length ? h('div', { class: 'card' }, claudeRows) : null,
      audioRow ? h('h3', {}, 'ElevenLabs') : null,
      audioRow ? h('div', { class: 'card' }, audioRow) : null,
    ] : [h('div', { class: 'card' }, item(counted ? 'Nothing in this stretch of time' : 'Nothing counted yet',
      'Ask a question or listen to a call, and it shows here.'))];

    const rate = h('input', {
      type: 'number', class: 'rate', min: '1', max: '1000', step: '0.01', value: String(rupeeRate()), 'aria-label': 'Rupees for one US dollar',
    });
    rate.addEventListener('change', () => {
      // Out of the field first, so that the page is drawn again with the new rate.
      rate.blur();
      setSetting({ usdToInr: Number(rate.value) });
    });

    // Other Macs the person is signed in on: each counts for itself, and the
    // backup brings their counts here.
    const others = (usage.others || []).filter((other) => other.periods && other.periods.all.usd > 0);
    const elsewhere = others.length ? [
      h('h2', {}, 'Your other Macs'),
      h('div', { class: 'card', id: 'other-macs' },
        others.map((other) => item(other.name, `This month ${rupees(other.periods.month.usd)}`, h('span', { class: 'amount' }, rupees(other.periods.all.usd)))),
        item('All your Macs', 'This one and the others, since counting began on each.',
          h('span', { class: 'amount' }, showPaise(paise(periods.all.claude.usd) + paise(periods.all.audio.usd) + others.reduce((sum, other) => sum + paise(other.periods.all.usd), 0))))),
    ] : null;

    const notes = [
      `Worked out from the list prices of ${longDate(Date.parse(prices.asOf))}, before tax and bank charges: Claude by the tokens of each request, ElevenLabs at $${prices.audioPerHour} for an hour of audio sent.`,
      others.length
        ? 'The table at the top is this Mac. A Mac where someone else is signed in keeps its own count, so what the accounts were charged in all is on their own pages, below.'
        : 'Counted on this Mac only. A copy of Koode on another Mac keeps its own count, so what the accounts were charged in all is on their own pages, below.',
    ];
    if (imported) notes.push(`What was used up to ${new Date(imported.to).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })} comes from Koode's log, which did not record script fixing.`);
    if (periods.all.claude.unpriced) notes.push(`${many(periods.all.claude.unpriced, 'request', 'requests')} used a model Koode has no price for. They are in the token counts, not in the amounts.`);

    return h('div', { class: 'page' },
      h('h1', {}, 'Usage'),
      h('p', { class: 'lead' }, counted
        ? `What Koode has used on your keys, and what that costs. Counted on this Mac since ${longDate(Date.parse(since))}.`
        : 'What Koode uses on your keys, and what that costs.'),
      spend,
      h('div', { class: 'headrow' }, h('h2', {}, 'What it went on'),
        select(columns.map(([id, label]) => ({ id, label })), usagePeriod, (value) => { usagePeriod = value; render(); }, 'Stretch of time')),
      detail,
      elsewhere,
      h('h2', {}, 'Rupees'),
      h('div', { class: 'card' },
        item('Rupees for one US dollar', 'Both services charge in dollars. Set this to the rate your card gets, and every amount here follows.', rate)),
      h('h2', {}, 'What the accounts were charged'),
      h('div', { class: 'card' },
        item('Claude (Anthropic)', 'Every request made on the key, from any Mac.',
          h('button', { class: 'btn', type: 'button', onclick: () => api.invoke('open:external', 'https://platform.claude.com/spending/billing') }, 'Open billing page')),
        item('ElevenLabs', planLine(), h('div', { class: 'btnrow' },
          h('button', { class: 'btn', type: 'button', disabled: planCheck.busy || !state.keys.elevenlabs, onclick: checkPlan }, 'Check plan'),
          h('button', { class: 'btn', type: 'button', onclick: () => api.invoke('open:external', 'https://elevenlabs.io/app/usage') }, 'Open usage page')))),
      notes.map((text) => h('p', { class: 'footnote' }, text)));
  }

  // ---- Account ------------------------------------------------------------------------

  function ago(ms) {
    const seconds = Math.max(0, (Date.now() - ms) / 1000);
    if (seconds < 90) return 'just now';
    if (seconds < 3600) return `${Math.round(seconds / 60)} minutes ago`;
    const then = new Date(ms);
    const time = then.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    if (then.toDateString() === new Date().toDateString()) return `today at ${time}`;
    return `on ${then.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} at ${time}`;
  }

  // Runs one of the page's buttons and shows what it answered.
  async function accountDo(name, channel) {
    if (accountRun.busy) return;
    accountRun.busy = name;
    accountRun.asked = '';
    accountRun.message = '';
    render();
    let result = null;
    try {
      result = await api.invoke(channel);
    } catch (error) {
      result = { ok: false, message: String((error && error.message) || error) };
    }
    accountRun.busy = '';
    if (result && result.ok === false && result.message && !result.canceled && !result.cancelled) accountRun.message = result.message;
    if (page === 'account') render();
  }

  // A button that does something not easily undone asks to be pressed twice.
  function twice(name, label, again, channel, cls = 'btn') {
    const armed = accountRun.asked === name;
    return h('button', {
      class: armed ? 'btn danger' : cls, type: 'button', 'data-account': name, disabled: Boolean(accountRun.busy),
      onclick: () => {
        if (!armed) {
          accountRun.asked = name;
          render();
          return;
        }
        accountDo(name, channel);
      },
    }, armed ? again : label);
  }

  function backupLine(account) {
    const backup = account.backup;
    if (!backup) return 'Starts when you are signed in.';
    if (backup.running) return 'Backing up…';
    if (backup.error) return `${backup.error.message}${backup.lastAt ? ` The last backup was ${ago(backup.lastAt)}.` : ''}`;
    if (!backup.lastAt) return 'The first backup starts in a moment.';
    return `Up to date ${ago(backup.lastAt)}: ${many(backup.sessions, 'session', 'sessions')}, ${many(backup.modes, 'mode', 'modes')}, your settings and the usage count.`;
  }

  function renderAccount() {
    const account = state.account;
    const who = account.account;
    const signInButton = (label) => h('button', {
      class: 'btn primary', type: 'button', 'data-account': 'signin', disabled: account.signingIn || Boolean(accountRun.busy),
      onclick: () => accountDo('signin', 'account:signin'),
    }, account.signingIn ? 'Waiting for Google in your browser…' : label);
    const problem = accountRun.message || (account.error && !who ? account.error : '');
    const said = problem ? h('p', { class: 'footnote caution', role: 'alert', id: 'account-said' }, problem) : null;

    // Not set up: what it is, and on the Mac where Koode was set up, how to turn it on.
    if (!account.setUp) {
      return h('div', { class: 'page' },
        h('h1', {}, 'Account'),
        h('p', { class: 'lead' }, 'Koode opens for anyone who uses this Mac, and nothing is backed up.'),
        h('div', { class: 'card' },
          item('Sign in with Google', 'With this on, Koode asks whoever opens it to sign in with Google. Their sessions, modes, settings and usage count are then kept in a folder of their own Google Drive, and come back on any Mac they sign in on. API keys are never backed up.',
            h('span', { class: 'pill' }, 'Off'))),
        account.setupMac ? [
          h('h2', {}, 'Turn it on'),
          h('div', { class: 'card' },
            h('div', { class: 'item' }, h('div', { class: 'text' },
              h('div', { class: 'name' }, 'Google asks every app with sign-in to be registered with it, once'),
              h('ol', { class: 'steps-list' },
                h('li', {}, 'In Google Cloud (console.cloud.google.com), make a project and turn on the Google Drive API.'),
                h('li', {}, 'Under Google Auth Platform, fill in Branding and choose the audience External.'),
                h('li', {}, 'Under Audience, add the Google address of each person who will sign in as a test user. Or press Publish app there, for which Google first asks for a home page and a privacy policy link in Branding.'),
                h('li', {}, 'Under Data Access there, add the scope that ends in /auth/drive.file.'),
                h('li', {}, 'Under Clients, create a client of the type Desktop app and download its .json file.'),
                h('li', {}, 'Choose that file here.')))),
            item('The file from Google', 'It is kept on this Mac with the API keys, and goes along in the installers made here.',
              h('button', { class: 'btn primary', type: 'button', 'data-account': 'setup', disabled: Boolean(accountRun.busy), onclick: () => accountDo('setup', 'account:setup') }, 'Choose the file…'))),
          said,
        ] : h('p', { class: 'footnote' }, 'This copy of Koode was made without Google sign-in. It is turned on on the Mac where Koode was set up, and comes with a new installer.'));
    }

    const setup = account.setupMac ? [
      h('h2', {}, 'Sign-in setup'),
      h('div', { class: 'card' },
        item('Koode asks for sign-in on this Mac', 'So does every installer made here from now on: whoever installs Koode from one signs in with Google first.',
          twice('remove', 'Take sign-in off…', 'Press again to take it off', 'account:removeSetup'))),
      accountRun.asked === 'remove' ? h('p', { class: 'footnote caution' }, 'Koode will open without sign-in again, and the backup stops. What is on this Mac and in Google Drive stays where it is.') : null,
    ] : null;

    // Set up a moment ago on this Mac, nobody signed in yet.
    if (!who) {
      return h('div', { class: 'page' },
        h('h1', {}, 'Account'),
        h('p', { class: 'lead' }, 'Google sign-in is set up. From its next start, Koode asks for it before it opens.'),
        h('div', { class: 'card' },
          item('Sign in now', 'Opens Google in your browser. What is on this Mac already becomes yours, and is backed up to your Google Drive.',
            h('div', { class: 'btnrow' },
              account.signingIn ? h('button', { class: 'btn', type: 'button', onclick: () => api.invoke('account:cancel') }, 'Cancel') : null,
              signInButton('Sign in with Google')))),
        said,
        setup);
    }

    const trouble = account.needsSignIn
      ? item('Google asks for the sign-in again', 'Until then nothing is backed up. What is on this Mac is not touched.', signInButton('Sign in with Google'))
      : (!account.drive ? item('The backup is off', 'Koode was not given leave to use Google Drive. Sign in again and leave the Google Drive box ticked.', signInButton('Sign in again')) : null);
    const backing = account.drive && !account.needsSignIn;
    return h('div', { class: 'page' },
      h('h1', {}, 'Account'),
      h('p', { class: 'lead' }, 'Who is using Koode on this Mac, and where their data is kept safe.'),
      h('div', { class: 'card' },
        item(who.name || who.email, who.name ? who.email : 'Signed in with Google',
          h('span', { class: `pill ${trouble ? 'warn' : 'ok'}`, id: 'account-pill' }, trouble ? 'Needs attention' : 'Signed in')),
        trouble,
        item('Sign out', 'Koode starts again and asks for sign-in. Your data stays in your Google Drive and on this Mac, and is there when you sign in again.',
          twice('signout', 'Sign out', 'Press again to sign out', 'account:signout'))),
      said,
      h('h2', {}, 'Backup'),
      h('div', { class: 'card' },
        item(`Google Drive › ${account.folderName}`, h('span', { id: 'backup-line' }, backing ? backupLine(account) : 'Off until the sign-in above is put right.'),
          h('div', { class: 'btnrow' },
            h('button', { class: 'btn', type: 'button', 'data-account': 'backup', disabled: !backing || Boolean(accountRun.busy) || Boolean(account.backup && account.backup.running), onclick: () => accountDo('backup', 'backup:now') },
              accountRun.busy === 'backup' ? 'Backing up…' : 'Back up now'),
            h('button', { class: 'btn', type: 'button', disabled: !(account.backup && account.backup.folderId), onclick: () => api.invoke('backup:open') }, 'Open in Google Drive')))),
      h('p', { class: 'footnote' }, 'Kept there: your sessions with their transcripts, questions and notes, your modes with their files, your settings, and the usage count. Never the API keys.'),
      h('p', { class: 'footnote' }, 'It is brought up to date a little after anything changes, and not while Koode is listening to a call. What you remove in Koode goes to the bin in Drive too. In your Drive, Koode can reach this one folder and nothing else.'),
      setup);
  }

  // ---- Another Mac -----------------------------------------------------------------

  const COPY_STEPS = [
    ['copy', 'Copying Koode'],
    ['program', 'Putting the program inside'],
    ['sign', 'Signing the copy'],
    ['check', 'Checking the copy'],
    ['pack', 'Packing the installer'],
  ];

  // The steps and the result appear under the button, which can be at the
  // very bottom of the window: they are brought into view.
  function showEndOfPage() {
    requestAnimationFrame(() => { main.scrollTop = main.scrollHeight; });
  }

  async function makeInstaller() {
    if (copyRun.busy) return;
    copyRun.busy = true;
    copyRun.step = null;
    copyRun.result = null;
    render();
    showEndOfPage();
    const wanted = { keys: copyWants.keys, modeIds: [...copyWants.modes] };
    if (copyWants.keys === 'other') wanted.otherKeys = { ...copyWants.other };
    const result = await api.invoke('copy:make', wanted);
    copyRun.busy = false;
    copyRun.step = null;
    // Closing the save window without choosing a place is not a failure.
    copyRun.result = result && result.canceled ? null : result;
    if (result && result.ok) copyWants.other = { anthropic: '', elevenlabs: '' };
    if (page === 'copy') {
      render();
      if (copyRun.result) showEndOfPage();
    }
  }

  function otherKeyInput(name, label) {
    const input = h('input', {
      type: 'password', autocomplete: 'off', spellcheck: 'false', 'data-copy-key': name,
      'aria-label': `${label} key for the other Mac`, placeholder: `${label} key for the other Mac`,
    });
    input.value = copyWants.other[name];
    input.addEventListener('input', () => { copyWants.other[name] = input.value; });
    return input;
  }

  function renderCopy() {
    const info = state.app.copy || { available: false, reason: '' };
    const anySaved = state.keys.anthropic || state.keys.elevenlabs;
    if (!copyWants.keys) copyWants.keys = anySaved ? 'mine' : 'none';
    // A mode that was deleted since it was ticked no longer goes along.
    for (const id of [...copyWants.modes]) {
      if (!state.modes.some((m) => m.id === id)) copyWants.modes.delete(id);
    }
    // General is on every Mac already; it goes along only for the files it holds.
    const modes = state.modes.filter((m) => !m.locked || (m.files || []).length);
    const busy = copyRun.busy;
    const result = copyRun.result;

    const keyChoice = select([
      { id: 'mine', label: 'The keys saved on this Mac' },
      { id: 'other', label: 'Other keys, made for that Mac' },
      { id: 'none', label: 'No keys' },
    ], copyWants.keys, (value) => { copyWants.keys = value; render(); }, 'Keys for the other Mac');
    keyChoice.disabled = busy;

    const keysCard = h('div', { class: 'card' },
      item('API keys', copyWants.keys === 'none'
        ? 'Koode on the other Mac will ask for keys in Settings › AI & keys.'
        : 'Koode on the other Mac works at once, on these keys. What it uses is billed to the account the keys belong to.',
      keyChoice),
      copyWants.keys === 'other' ? h('div', { class: 'block otherkeys' },
        otherKeyInput('anthropic', 'Anthropic (Claude)'),
        otherKeyInput('elevenlabs', 'ElevenLabs'),
        h('div', { class: 'help' }, 'These go into the installer only. The keys this Mac uses stay as they are.')) : null);

    const modesCard = h('div', { class: 'card' },
      modes.length ? modes.map((m) => {
        const count = (m.files || []).length;
        const control = toggle(copyWants.modes.has(m.id), (on) => {
          if (on) copyWants.modes.add(m.id);
          else copyWants.modes.delete(m.id);
        }, { disabled: busy, label: `Send the mode ${m.name}` });
        return item(m.name, count ? `Instructions and ${count} reference ${count === 1 ? 'file' : 'files'}` : 'Instructions', control);
      }) : item('No modes of your own yet', 'The other Mac starts with the same starter modes this one did.'));

    const button = h('button', { class: 'btn primary', type: 'button', disabled: busy || !info.available, onclick: makeInstaller },
      h('span', { html: icon('export', 14) }), busy ? 'Making the installer…' : 'Make installer…');

    const progress = busy ? h('div', { class: 'card steps' }, COPY_STEPS.map(([id, label], index) => {
      const at = COPY_STEPS.findIndex(([step]) => step === copyRun.step);
      const done = at > index;
      return h('div', { class: `step ${done ? 'done' : ''} ${at === index ? 'now' : ''}`, 'data-step': id },
        h('span', { class: 'dot', html: done ? icon('check', 12) : '' }), label);
    })) : null;

    let outcome = null;
    if (result && result.ok) {
      // Counted the way Finder counts, in millions of bytes.
      const size = result.bytes ? ` (${Math.round(result.bytes / 1e6)} MB)` : '';
      const holdsKeys = result.keys && (result.keys.anthropic || result.keys.elevenlabs);
      outcome = h('div', { class: 'card done' },
        item(`${result.name}${size} is ready`,
          holdsKeys ? 'It holds the keys. Delete the file once Koode is on the other Mac.' : 'It holds no keys.',
          h('button', { class: 'btn', type: 'button', onclick: () => api.invoke('copy:reveal') }, h('span', { html: icon('folder', 14) }), 'Show in Finder')),
        h('div', { class: 'block' },
          h('div', { class: 'name' }, 'On the other Mac'),
          h('ol', { class: 'todo' },
            h('li', {}, 'Get the file there (AirDrop or a USB drive), open it, and drag Koode onto Applications.'),
            h('li', {}, 'Open Koode from Applications. If macOS says it could not verify Koode, click Done, then open System Settings › Privacy & Security, scroll down and click Open Anyway. It asks once; the button is there for about an hour after Koode was first opened.'),
            h('li', {}, 'Press Listen. Allow the Microphone and Screen & System Audio Recording when macOS asks, then quit Koode and open it again.'))));
    } else if (result && !result.ok) {
      // Which step stopped, in the words the steps are shown in, then what the Mac said.
      const stopped = COPY_STEPS.find(([id]) => id === result.step);
      outcome = h('div', { class: 'errors' },
        stopped ? `${stopped[1]} did not finish. ` : '',
        result.message || 'The installer could not be made.');
    }

    return h('div', { class: 'page' },
      h('h1', {}, 'Another Mac'),
      h('p', { class: 'lead' }, 'Make an installer that puts Koode on another Mac like any other app, set up and ready.'),
      h('h2', {}, 'Keys'),
      keysCard,
      copyWants.keys !== 'none' ? h('p', { class: 'footnote caution' },
        'The installer holds these keys. Anyone who gets the file can use them, and the account they belong to pays. Give it only to people you trust and never put it online. Keys made just for the other Mac, with a spending limit, are the safer choice: they can be cancelled without touching this Mac.') : null,
      h('h2', {}, 'Modes that go along'),
      modesCard,
      h('p', { class: 'footnote' }, 'The settings under General and AI & keys go along too. History, your name and the microphone choice stay on this Mac.'),
      state.account.setUp ? h('p', { class: 'footnote', id: 'copy-signin' },
        'Google sign-in is set up, and goes along: on the other Mac, Koode asks whoever opens it to sign in, and keeps their data in their own Google Drive.') : null,
      h('div', { class: 'make' }, button,
        h('span', { class: 'help' }, info.available
          ? `For a Mac with ${info.chip} and macOS ${info.minMacOS} or newer. Takes about a minute.`
          : info.reason)),
      progress,
      outcome);
  }

  // ---- About ------------------------------------------------------------------------

  function renderAbout() {
    return h('div', { class: 'page' },
      h('h1', {}, 'About Koode'),
      h('p', { class: 'lead' }, 'A private companion for calls: it sees your screen when you ask, follows the conversation, and tells you what to say next.'),
      h('h2', {}, 'Where your data goes'),
      h('div', { class: 'card' },
        item('Questions and screenshots', 'Sent to Anthropic when you ask, together with the mode instructions, the chosen reference text and the recent transcript.'),
        item('Call audio', 'Sent to ElevenLabs for transcription while a session is running. Silence is not sent.'),
        item('Sessions, modes and files', state.account && state.account.account && state.account.drive
          ? `Kept on this computer, in the folder below, and backed up to the “${state.account.folderName}” folder in your own Google Drive.`
          : 'Kept only on this computer, in the folder below.',
          h('button', { class: 'btn', type: 'button', onclick: () => api.invoke('data:open') }, h('span', { html: icon('folder', 14) }), 'Open folder')),
        item('Diagnostics log', 'Technical events only: connections, permissions and errors. Never what was said, asked or answered.',
          h('button', { class: 'btn', type: 'button', onclick: () => api.invoke('log:show') }, 'Show')),
        item('Privacy policy', 'The whole account, on the web: what Koode keeps, what it sends and to whom, and how to take it back.',
          h('button', { class: 'btn', type: 'button', 'data-about': 'privacy', onclick: () => api.invoke('account:privacy') }, 'Open'))),
      h('p', { class: 'path' }, state.app.dataDir),
      h('h2', {}, 'Permissions on this Mac'),
      h('div', { class: 'card' },
        item('Microphone', 'Needed to transcribe your side of a call.',
          h('button', { class: 'btn', type: 'button', onclick: () => api.invoke('permission:open', 'mic') }, 'Open')),
        item('Screen & System Audio Recording', 'Needed for screenshots and to hear the other side.',
          h('button', { class: 'btn', type: 'button', onclick: () => api.invoke('permission:open', 'screen') }, 'Open'))),
      h('h2', {}, 'A note on recording'),
      h('p', { class: 'footnote' }, 'Tell the people on a call that it is being transcribed where the law or your agreement with them requires it.'),
      h('p', { class: 'footnote' }, state.app.standalone && state.app.madeAt
        ? `Koode ${state.app.version}, installed from a copy made on ${new Date(state.app.madeAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}`
        : `Koode ${state.app.version}`));
  }

  // ---- render -----------------------------------------------------------------------

  function render() {
    if (!state) return;
    renderSide();
    if (!pages().some(([id]) => id === page)) page = 'general';
    const builders = {
      general: renderGeneral, account: renderAccount, keys: renderKeys, usage: renderUsage, modes: renderModes, shortcuts: renderShortcuts,
      copy: renderCopy, about: renderAbout,
    };
    main.replaceChildren(builders[page]());
  }

  function onState(next) {
    const first = !state;
    state = next;
    // While an instruction box is being typed in, a full re-render would move
    // the caret; the text is already what the user typed.
    const active = document.activeElement;
    const typing = !first && page === 'modes' && active && (active.id === 'mode-name' || active.id === 'mode-context');
    // A slider saves on every step. Rebuilding the page would take it out from
    // under the pointer in the middle of a drag.
    const sliding = !first && active && active.tagName === 'INPUT' && active.type === 'range';
    // A key being pasted for the other Mac stays under the caret too.
    const pasting = !first && page === 'copy' && active && active.dataset && Boolean(active.dataset.copyKey);
    // So does the rupee rate while it is being typed.
    const rating = !first && page === 'usage' && active && active.classList && active.classList.contains('rate');
    if (typing || sliding || pasting || rating) {
      renderSide();
      return;
    }
    render();
  }

  window.addEventListener('hashchange', () => {
    const id = location.hash.slice(1);
    if (state && id !== page && PAGES.some(([p]) => p === id)) show(id);
  });

  api.on('state', onState);
  api.on('command', (command) => {
    if (command.name === 'showPage' && PAGES.some(([id]) => id === command.page)) show(command.page);
  });
  api.on('usage', (next) => {
    usage = next;
    const active = document.activeElement;
    if (page === 'usage' && !(active && active.classList && active.classList.contains('rate'))) render();
  });
  api.on('copy', (event) => {
    if (!copyRun.busy || !event || !event.step) return;
    copyRun.step = event.step;
    if (page === 'copy') render();
  });
  api.invoke('state:get').then(async (initial) => {
    onState(initial);
    // Opened straight on the Usage page: its figures are asked for as when it is clicked.
    if (page === 'usage') refreshUsage();
    await refreshMics();
    if (page === 'general') render();
  });
}());
