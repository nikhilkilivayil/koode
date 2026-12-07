'use strict';

// Settings window: General, AI & keys, Modes, Shortcuts, About.

(function initSettings() {
  const { h, icon, mark, keyCaps, eventToAccel } = window.K;
  const api = window.koode;
  const side = document.getElementById('side');
  const main = document.getElementById('main');

  const PAGES = [
    ['general', 'General', 'sliders'],
    ['keys', 'AI & keys', 'key'],
    ['modes', 'Modes', 'layers'],
    ['shortcuts', 'Shortcuts', 'keyboard'],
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

  const mac = () => state.app.platform === 'darwin';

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
      ...PAGES.map(([id, label, iconName]) => h('button', {
        class: `nav ${page === id ? 'on' : ''}`, type: 'button', onclick: () => show(id),
      }, h('span', { html: icon(iconName, 17) }), label)),
      h('div', { class: 'spacer' }),
      h('div', { class: 'ver' }, `Version ${state.app.version}`),
    );
  }

  function show(id) {
    page = id;
    recordingId = null;
    render();
    main.scrollTop = 0;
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

  // ---- About ------------------------------------------------------------------------

  function renderAbout() {
    return h('div', { class: 'page' },
      h('h1', {}, 'About Koode'),
      h('p', { class: 'lead' }, 'A private companion for calls: it sees your screen when you ask, follows the conversation, and tells you what to say next.'),
      h('h2', {}, 'Where your data goes'),
      h('div', { class: 'card' },
        item('Questions and screenshots', 'Sent to Anthropic when you ask, together with the mode instructions, the chosen reference text and the recent transcript.'),
        item('Call audio', 'Sent to ElevenLabs for transcription while a session is running. Silence is not sent.'),
        item('Sessions, modes and files', 'Kept only on this computer, in the folder below.',
          h('button', { class: 'btn', type: 'button', onclick: () => api.invoke('data:open') }, h('span', { html: icon('folder', 14) }), 'Open folder'))),
      h('p', { class: 'path' }, state.app.dataDir),
      h('h2', {}, 'Permissions on this Mac'),
      h('div', { class: 'card' },
        item('Microphone', 'Needed to transcribe your side of a call.',
          h('button', { class: 'btn', type: 'button', onclick: () => api.invoke('permission:open', 'mic') }, 'Open')),
        item('Screen & System Audio Recording', 'Needed for screenshots and to hear the other side.',
          h('button', { class: 'btn', type: 'button', onclick: () => api.invoke('permission:open', 'screen') }, 'Open'))),
      h('h2', {}, 'A note on recording'),
      h('p', { class: 'footnote' }, 'Tell the people on a call that it is being transcribed where the law or your agreement with them requires it.'),
      h('p', { class: 'footnote' }, `Koode ${state.app.version}`));
  }

  // ---- render -----------------------------------------------------------------------

  function render() {
    if (!state) return;
    renderSide();
    const builders = { general: renderGeneral, keys: renderKeys, modes: renderModes, shortcuts: renderShortcuts, about: renderAbout };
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
    if (typing || sliding) {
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
  api.invoke('state:get').then(async (initial) => {
    onState(initial);
    await refreshMics();
    if (page === 'general') render();
  });
}());
