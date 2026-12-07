'use strict';

// The floating bar: ask box, live-session controls, and the panel below it
// (answers, transcript, history, a session, mode and script picker).

(function initOverlay() {
  const { h, icon, mark, markdown, clock, duration, keyCaps, eventToAccel } = window.K;
  const api = window.koode;
  const root = document.getElementById('root');

  const S = {
    app: {},
    settings: {},
    keys: {},
    modes: [],
    shortcuts: [],
    view: 'none', // none | chat | transcript | history | detail | modes
    chat: [],
    session: { state: 'idle', lines: [], partial: {}, elapsedMs: 0, at: 0, mixed: false },
    history: { query: '', items: [], total: 0, sel: 0, limit: 30, flash: '' },
    detail: null,
    detailTab: 'summary',
    fileFilter: '',
    notice: null,
    levels: { me: 0, them: 0 },
  };

  // replaceChildren would print "null" for an empty slot; this skips them.
  function put(el, ...kids) {
    el.replaceChildren(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false));
  }

  const inCall = () => ['listening', 'paused', 'stopping'].includes(S.session.state);
  const activeMode = () => S.modes.find((m) => m.id === S.settings.activeModeId) || S.modes[0] || { name: 'General', files: [] };
  const mac = () => S.app.platform !== 'win32' && S.app.platform !== 'linux';

  // A short name for a script file on the chip: words shared by most of the
  // mode's files ("Call", "Script") are dropped so the distinctive part shows.
  function shortFileLabel(file, files) {
    const words = (name) => name.replace(/\.[^.]+$/, '').split(/[_\-\s]+/).filter(Boolean);
    const mine = words(file.name);
    if (files.length < 3) return mine.join(' ');
    const seen = new Map();
    for (const other of files) {
      for (const word of new Set(words(other.name).map((w) => w.toLowerCase()))) {
        seen.set(word, (seen.get(word) || 0) + 1);
      }
    }
    const kept = mine.filter((word) => seen.get(word.toLowerCase()) / files.length <= 0.4);
    return (kept.length ? kept : mine).join(' ');
  }

  function caps(id) {
    const shortcut = S.shortcuts.find((s) => s.id === id);
    if (!shortcut || !shortcut.accel) return null;
    return h('span', { class: 'kbds' }, keyCaps(shortcut.accel, mac()).map((c) => h('kbd', {}, c)));
  }

  // ---- static skeleton (kept across renders so the input keeps its focus) ----

  const input = h('textarea', { rows: '1', spellcheck: 'false', 'aria-label': 'Question' });
  const screenBtn = h('button', { class: 'mini', type: 'button', html: icon('screen', 17) });
  const sendBtn = h('button', { class: 'mini send', type: 'button' });
  const modeChip = h('button', { class: 'chip', type: 'button' });
  const recSlot = h('div', {});
  const hideBtn = h('button', { class: 'tool', type: 'button' });
  const historyBtn = h('button', { class: 'tool', type: 'button', title: 'History', 'aria-label': 'History', html: icon('history', 17) });
  const settingsBtn = h('button', { class: 'tool', type: 'button', title: 'Settings', 'aria-label': 'Settings', html: icon('sliders', 17) });
  const bar = h('div', { class: 'bar' },
    h('div', { class: 'grip', title: 'Click to tuck Koode away · drag to move it', html: mark(24) }),
    h('div', { class: 'ask' }, screenBtn, input, sendBtn),
    modeChip, recSlot, hideBtn, historyBtn, settingsBtn);
  const noticeSlot = h('div', {});
  const panel = h('div', { class: 'panel', hidden: true });
  // What is left on screen when the bar is tucked away: a small round icon.
  const orb = h('button', { class: 'orb', type: 'button', title: 'Show Koode · drag to move', 'aria-label': 'Show Koode' },
    h('span', { html: mark(24) }), h('span', { class: 'live' }));
  root.append(bar, noticeSlot, panel, orb);

  // The window is fitted to the page; the bar's own height tells where the bar
  // is inside it when panels open over the bar.
  new ResizeObserver(() => {
    api.send('overlay:height', Math.ceil(root.getBoundingClientRect().height), Math.ceil(bar.getBoundingClientRect().height));
  }).observe(root);

  // With panels over the bar the window is taller than what it shows and lets
  // clicks through its clear part. The moment the pointer comes onto the bar, a
  // notice or a panel, the main process is told so the window takes the click.
  let onSurface = null;
  const reportPointer = (on) => {
    if (on === onSurface) return;
    onSurface = on;
    api.send('overlay:pointer', on);
  };
  window.addEventListener('mousemove', (event) => {
    const el = event.target;
    reportPointer(Boolean(el && el.closest && el.closest('.bar, .panel, .notice, .orb')));
  }, { passive: true });
  document.addEventListener('mouseleave', () => reportPointer(false));

  // Moving and tucking away.
  //
  // The bar and its panels are moved by pressing on any part that is not a
  // control and not text: the bar's mark and gaps, a panel's title, its footer,
  // the space around its content. The main process moves the window after the
  // pointer; from here it only learns that a drag has started, that the pointer
  // moved, and that the button was let go.
  //
  // A press that goes nowhere is a click. On the bar's mark it tucks the bar
  // away as a small round icon; on that icon it brings the bar back.
  const NOT_A_HANDLE = 'button:not(.orb), a, input, textarea, select, summary, [role="tab"], [role="switch"], .ask';
  const TEXT_TO_SELECT = '.md, .q .bubble, .tl .text, .err, .notice .msg';
  const DRAG_AFTER = 5; // points the pointer travels before a press counts as a drag
  let press = null; // { id, x, y, click, dragging }

  // True when the press is right on a letter, where a text selection starts.
  function onLetters(event) {
    const caret = document.caretRangeFromPoint ? document.caretRangeFromPoint(event.clientX, event.clientY) : null;
    if (!caret || caret.startContainer.nodeType !== Node.TEXT_NODE) return false;
    const node = caret.startContainer;
    const range = document.createRange();
    for (const [from, to] of [[caret.startOffset - 1, caret.startOffset], [caret.startOffset, caret.startOffset + 1]]) {
      if (from < 0 || to > node.length) continue;
      range.setStart(node, from);
      range.setEnd(node, to);
      for (const r of range.getClientRects()) {
        if (event.clientX >= r.left - 2 && event.clientX <= r.right + 2 && event.clientY >= r.top - 2 && event.clientY <= r.bottom + 2) return true;
      }
    }
    return false;
  }

  // True when the press is on the scrollbar of a list that scrolls.
  function onScrollbar(event) {
    for (let el = event.target; el && el !== root; el = el.parentElement) {
      if (el.scrollHeight <= el.clientHeight + 1) continue;
      const overflow = getComputedStyle(el).overflowY;
      if (overflow !== 'auto' && overflow !== 'scroll') continue;
      if (event.clientX >= el.getBoundingClientRect().right - 12) return true;
    }
    return false;
  }

  function endPress(clicked) {
    if (!press) return;
    const done = press;
    press = null;
    root.classList.remove('dragging');
    if (done.dragging) {
      try { root.releasePointerCapture(done.id); } catch { /* already released */ }
      api.send('overlay:drag', 'end');
    } else if (clicked && done.click === 'tuck') {
      api.send('overlay:mini', true);
    } else if (clicked && done.click === 'show') {
      api.send('overlay:mini', false);
    }
  }

  root.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || press) return;
    const target = event.target;
    let click = null;
    if (target.closest('.orb')) click = 'show';
    else if (target.closest('.grip')) click = 'tuck';
    else if (!target.closest('.bar, .panel, .notice')) return; // the clear margin around them
    else if (target.closest(NOT_A_HANDLE)) return;
    else if (target.closest(TEXT_TO_SELECT) && onLetters(event)) return;
    else if (onScrollbar(event)) return;
    press = { id: event.pointerId, x: event.screenX, y: event.screenY, click, dragging: false };
    api.send('overlay:drag', 'arm'); // the main process notes where the press began
    // From here every move of this pointer comes to the page, also once it has
    // left the window, so a quick pull is not lost. A History row is left out:
    // holding the pointer would take its click away. There the hold starts
    // with the drag itself.
    if (!target.closest('.row')) root.setPointerCapture(event.pointerId);
  });
  // A press that may become a drag must not start a text selection or take the
  // keyboard away from the question field.
  root.addEventListener('mousedown', (event) => {
    if (press && event.button === 0) event.preventDefault();
  });
  window.addEventListener('pointermove', (event) => {
    if (!press || event.pointerId !== press.id) return;
    if (!(event.buttons & 1)) {
      endPress(false);
      return;
    }
    if (!press.dragging) {
      if (Math.abs(event.screenX - press.x) + Math.abs(event.screenY - press.y) < DRAG_AFTER) return;
      press.dragging = true;
      if (!root.hasPointerCapture(press.id)) root.setPointerCapture(press.id);
      root.classList.add('dragging');
      api.send('overlay:drag', 'start');
    }
    api.send('overlay:drag', 'move');
  });
  window.addEventListener('pointerup', (event) => {
    if (press && event.pointerId === press.id) endPress(true);
  });
  window.addEventListener('pointercancel', () => endPress(false));
  root.addEventListener('lostpointercapture', () => {
    if (press && press.dragging) endPress(false);
  });
  window.addEventListener('blur', () => endPress(false));

  // ---- notices ----------------------------------------------------------------

  const ACTIONS = {
    'settings:keys': { label: 'Open settings', run: () => api.send('settings:open', 'keys') },
    'settings:modes': { label: 'Edit modes', run: () => api.send('settings:open', 'modes') },
    'settings:shortcuts': { label: 'See shortcuts', run: () => api.send('settings:open', 'shortcuts') },
    'permission:screen': { label: 'Open System Settings', run: () => api.invoke('permission:open', 'screen') },
    'permission:mic': { label: 'Open System Settings', run: () => api.invoke('permission:open', 'mic') },
  };
  let noticeTimer = null;
  const waiting = []; // notices held back while another one is on screen

  // One notice shows at a time. A new one normally replaces the current one;
  // with later: true it waits its turn instead (used for start-up reminders).
  function showNotice(level, message, action, { later = false } = {}) {
    const notice = { level, message, action };
    if (later && S.notice) {
      waiting.push(notice);
      return;
    }
    S.notice = notice;
    clearTimeout(noticeTimer);
    if (level === 'info') noticeTimer = setTimeout(clearNotice, 7000);
    renderNotice();
  }

  function clearNotice() {
    clearTimeout(noticeTimer);
    S.notice = null;
    const next = waiting.shift();
    if (next) showNotice(next.level, next.message, next.action);
    else renderNotice();
  }

  function renderNotice() {
    noticeSlot.replaceChildren();
    const n = S.notice;
    if (!n) return;
    const action = n.action && ACTIONS[n.action];
    noticeSlot.append(h('div', { class: `notice ${n.level}`, role: 'status' },
      h('span', { class: 'msg' }, n.message),
      action && h('button', { class: 'act', type: 'button', onclick: () => { action.run(); clearNotice(); } }, action.label),
      h('button', { class: 'tool', type: 'button', 'aria-label': 'Dismiss', html: icon('close', 15), onclick: clearNotice })));
  }

  // ---- bar --------------------------------------------------------------------

  function placeholder() {
    if (S.view === 'history') return 'Search sessions or ask';
    if (inCall()) return S.chat.length ? 'Ask a follow-up' : 'Ask about the call';
    if (S.chat.length && S.view === 'chat') return 'Ask a follow-up';
    return S.settings.useScreen ? 'Ask about your screen' : 'Ask anything';
  }

  function busy() {
    return S.chat.some((t) => !t.done);
  }

  function renderBar() {
    input.placeholder = placeholder();
    const useScreen = Boolean(S.settings.useScreen);
    screenBtn.setAttribute('aria-pressed', String(useScreen));
    screenBtn.title = useScreen ? 'A screenshot goes with each question' : 'Questions go without a screenshot';
    screenBtn.setAttribute('aria-label', screenBtn.title);

    const isBusy = busy();
    sendBtn.className = `mini send ${isBusy ? 'busy' : input.value.trim() ? 'ready' : ''}`;
    sendBtn.innerHTML = icon(isBusy ? 'stop' : 'enter', 16);
    sendBtn.title = isBusy ? 'Stop the answer' : 'Send';
    sendBtn.setAttribute('aria-label', sendBtn.title);

    const mode = activeMode();
    const focus = (mode.files || []).find((f) => f.id === S.settings.focusFileId);
    put(modeChip,
      focus ? h('span', { class: 'pin' }) : null,
      h('span', { class: 'name' }, focus ? shortFileLabel(focus, mode.files) : mode.name),
      h('span', { html: icon('chevron', 13) }),
    );
    modeChip.className = `chip ${S.view === 'modes' ? 'open' : ''}`;
    modeChip.title = focus ? `Mode: ${mode.name} · Script: ${focus.name}` : `Mode: ${mode.name}`;

    const hidden = Boolean(S.settings.hideFromCapture);
    hideBtn.innerHTML = icon(hidden ? 'eyeOff' : 'eye', 17);
    hideBtn.setAttribute('aria-pressed', String(hidden));
    hideBtn.title = hidden ? 'Hidden from screen sharing' : 'Visible in screen sharing';
    hideBtn.setAttribute('aria-label', hideBtn.title);
    historyBtn.className = `tool ${S.view === 'history' || S.view === 'detail' ? 'open' : ''}`;

    renderRec();
  }

  let timeEl = null;
  let recEl = null;

  function renderRec() {
    // The small icon shows a dot while a call is being listened to.
    orb.classList.toggle('listening', S.session.state === 'listening');
    orb.classList.toggle('paused', S.session.state === 'paused');
    recSlot.replaceChildren();
    timeEl = null;
    recEl = null;
    if (!inCall()) {
      recSlot.append(h('button', {
        class: 'listen', type: 'button', title: 'Start listening to the call', onclick: startSession,
      }, h('span', { html: icon('mic', 15) }), 'Listen'));
      return;
    }
    const paused = S.session.state === 'paused';
    timeEl = h('time', { title: 'Show answers' }, clock(elapsed() / 1000));
    timeEl.addEventListener('click', () => setView(S.view === 'chat' ? 'none' : 'chat'));
    recEl = h('div', { class: `rec ${paused ? 'paused' : ''}` },
      h('span', { class: 'dot' }),
      timeEl,
      h('button', {
        type: 'button',
        title: paused ? 'Resume listening' : 'Pause listening',
        'aria-label': paused ? 'Resume listening' : 'Pause listening',
        html: icon(paused ? 'play' : 'pause', 15),
        onclick: () => api.invoke(paused ? 'session:resume' : 'session:pause'),
      }),
      h('button', {
        class: 'stopbtn', type: 'button', title: 'Stop and save the session', 'aria-label': 'Stop and save the session',
        html: icon('stop', 14), onclick: stopSession,
      }));
    recSlot.append(recEl);
  }

  function elapsed() {
    const s = S.session;
    return s.elapsedMs + (s.state === 'listening' ? performance.now() - s.at : 0);
  }

  setInterval(() => {
    if (!timeEl) return;
    timeEl.textContent = clock(elapsed() / 1000);
    const level = Math.max(S.levels.me, S.levels.them);
    recEl.style.setProperty('--level', String(Math.min(1.9, 1 + level * 9)));
  }, 250);

  // ---- panel ------------------------------------------------------------------

  function setView(view) {
    const leavingHistory = S.view === 'history' && view !== 'history';
    const backToHistory = S.view === 'detail' && view === 'history';
    S.view = view;
    if (leavingHistory && input.value.trim() === S.history.query) {
      input.value = '';
      autosize();
    } else if (backToHistory) {
      input.value = S.history.query;
      autosize();
    }
    render();
  }

  function render() {
    renderBar();
    panel.replaceChildren();
    panel.hidden = S.view === 'none';
    if (S.view === 'chat') renderChat();
    else if (S.view === 'transcript') renderTranscript();
    else if (S.view === 'history') renderHistory();
    else if (S.view === 'detail') renderDetail();
    else if (S.view === 'modes') renderModes();
  }

  function linkBtn(label, iconName, onclick, extraClass = '') {
    return h('button', { class: `linkbtn ${extraClass}`, type: 'button', onclick },
      iconName ? h('span', { html: icon(iconName, 14) }) : null, label);
  }

  function copyBtn(getText, label = 'Copy') {
    const button = linkBtn(label, 'copy', async () => {
      await api.invoke('clipboard:write', getText());
      button.lastChild.textContent = 'Copied';
      setTimeout(() => { button.lastChild.textContent = label; }, 1200);
    });
    return button;
  }

  // -- chat --

  const turnEls = new Map(); // turn id -> { node, body }
  let chatScroll = null;
  let captionEl = null;

  function speakerOf(source) {
    if (S.session.mixed) return 'call';
    return source === 'them' ? 'them' : source === 'call' ? 'call' : 'me';
  }
  const WHO = { me: 'Me', them: 'Them', call: 'Call' };

  function latestSaid() {
    const partial = S.session.partial || {};
    for (const source of ['them', 'me']) {
      if (partial[source]) return { speaker: speakerOf(source), text: partial[source], live: true };
    }
    const last = S.session.lines[S.session.lines.length - 1];
    return last ? { speaker: last.speaker, text: last.text, live: false } : null;
  }

  // The end of a long caption, cut between words: a cut inside a Malayalam
  // letter cluster would leave half a letter at the front.
  function tailOf(text, max) {
    if (text.length <= max) return text;
    const cut = text.length - max;
    const space = text.indexOf(' ', cut);
    return `…${text.slice(space >= 0 && space < text.length - 12 ? space + 1 : cut)}`;
  }

  function fillCaption() {
    if (!captionEl) return;
    const said = latestSaid();
    const tail = said ? tailOf(said.text, 96) : '';
    put(captionEl,
      said ? h('span', { class: `who ${said.speaker}` }, WHO[said.speaker]) : null,
      h('span', { class: `said ${said && said.live ? 'live' : ''}` },
        said ? tail : S.session.state === 'paused' ? 'Paused. Nothing is being heard.' : 'Listening… what is said will show here.'),
      linkBtn('Transcript', 'file', () => setView('transcript')),
    );
  }

  function turnBody(turn) {
    if (turn.error) {
      const action = /Settings/.test(turn.error) ? linkBtn('Open settings', 'sliders', () => api.send('settings:open', 'keys')) : null;
      return [h('div', { class: 'err' }, turn.error), action && h('div', { class: 'a-tools' }, action)];
    }
    if (!turn.text) {
      if (turn.done) return [h('div', { class: 'status' }, 'Stopped.')];
      return [h('div', { class: 'status' }, h('span', { class: 'pulse' }), turn.status || 'Thinking…')];
    }
    const body = h('div', { class: 'md', html: markdown(turn.text) });
    const cut = turn.done && turn.cut ? h('div', { class: 'again' },
      h('span', { class: 'why' }, 'This answer reached the length limit and stops here.'),
      turn === S.chat[S.chat.length - 1] ? linkBtn('Continue', 'spark', continueAnswer) : null) : null;
    return [body, cut, turn.done ? h('div', { class: 'a-tools' }, copyBtn(() => turn.text)) : null];
  }

  // Asks for the rest of an answer that was cut. The screen has nothing to add.
  function continueAnswer() {
    S.view = 'chat';
    api.invoke('ask', { text: 'Continue exactly where you stopped.', useScreen: false });
    render();
  }

  function turnEl(turn) {
    const shotSlot = h('div', {});
    const question = turn.kind === 'assist'
      ? h('div', { class: 'bubble assist' }, h('span', { html: icon('spark', 14) }), 'Assist')
      : h('div', { class: 'bubble' }, turn.question);
    const shotBtn = turn.hasScreenshot ? h('button', {
      class: 'shot',
      type: 'button',
      onclick: async () => {
        if (shotSlot.firstChild) {
          shotSlot.replaceChildren();
          return;
        }
        const url = await api.invoke('turn:screenshot', turn.id);
        if (url) shotSlot.append(h('img', { class: 'shot-preview', src: url, alt: 'Screenshot sent with this question' }));
      },
    }, h('span', { html: icon('screen', 12) }), 'Screenshot sent') : null;
    const body = h('div', {}, turnBody(turn));
    const node = h('div', { class: 'turn' }, h('div', { class: 'q' }, question, shotBtn, shotSlot), body);
    turnEls.set(turn.id, { node, body });
    return node;
  }

  // Where the chat rests when Koode places it: at its end, as long as that
  // still shows the newest answer from its first line. An answer taller than
  // the panel rests at its own start instead, to be read from the top and
  // scrolled down. Once the reader has scrolled, the place is theirs.
  let chatRest = -1; // where Koode last put the chat; -1 until it has

  function restChat() {
    if (!chatScroll) return;
    const end = chatScroll.scrollHeight - chatScroll.clientHeight;
    const last = S.chat.length ? turnEls.get(S.chat[S.chat.length - 1].id) : null;
    const start = last
      ? last.node.getBoundingClientRect().top - chatScroll.getBoundingClientRect().top + chatScroll.scrollTop - 10
      : end;
    chatScroll.scrollTop = Math.max(0, Math.min(end, start));
    chatRest = chatScroll.scrollTop;
  }

  function renderChat() {
    turnEls.clear();
    captionEl = null;
    if (inCall()) {
      captionEl = h('div', { class: 'caption' });
      panel.append(captionEl);
      fillCaption();
    }
    chatScroll = h('div', { class: 'scroll' });
    if (S.chat.length) {
      chatScroll.append(...S.chat.map(turnEl));
    } else if (inCall()) {
      chatScroll.append(h('div', { class: 'empty' },
        h('strong', {}, 'Koode is following the call.'),
        'Press ', caps('assist') || 'the assist shortcut', ' for what to say next, or type a question above.'));
    } else {
      chatScroll.append(h('div', { class: 'status' }, h('span', { class: 'pulse' }), 'Sending…'));
    }
    panel.append(chatScroll);
    panel.append(h('div', { class: 'foot' },
      h('div', { class: 'group' },
        inCall() ? h('span', { class: 'hint' }, caps('assist'), 'Assist') : null,
        h('button', { class: 'linkbtn', type: 'button', onclick: newChat }, 'New chat', caps('newChat'))),
      h('div', { class: 'group' }, h('span', { class: 'hint' }, 'Esc', ' to close'))));
    chatRest = -1;
    requestAnimationFrame(restChat);
  }

  function updateTurn(turn) {
    const els = turnEls.get(turn.id);
    if (!els || S.view !== 'chat') return;
    const follow = chatRest < 0 || Math.abs(chatScroll.scrollTop - chatRest) < 4;
    els.body.replaceChildren(...turnBody(turn).filter(Boolean));
    if (follow) restChat();
  }

  // -- transcript --

  let transcriptScroll = null;

  function lineEl(line, partial = false) {
    return h('div', { class: `tl ${partial ? 'partial' : ''}` },
      h('time', {}, partial ? 'now' : clock(line.t)),
      h('span', { class: `who ${line.speaker}` }, WHO[line.speaker] || 'Call'),
      h('span', { class: 'text' }, line.text));
  }

  function transcriptText(lines) {
    return lines.map((l) => `[${clock(l.t)}] ${WHO[l.speaker] || 'Call'}: ${l.text}`).join('\n');
  }

  function fillTranscript() {
    if (!transcriptScroll) return;
    const stick = transcriptScroll.scrollHeight - transcriptScroll.scrollTop - transcriptScroll.clientHeight < 60;
    const rows = S.session.lines.map((l) => lineEl(l));
    for (const source of ['them', 'me']) {
      const text = (S.session.partial || {})[source];
      if (text) rows.push(lineEl({ speaker: speakerOf(source), text }, true));
    }
    if (!rows.length) {
      rows.push(h('div', { class: 'empty' }, S.session.state === 'paused'
        ? 'Paused. Nothing is being heard.'
        : 'Listening… the transcript will build up here as people speak.'));
    }
    transcriptScroll.replaceChildren(...rows);
    if (stick) transcriptScroll.scrollTop = transcriptScroll.scrollHeight;
  }

  function renderTranscript() {
    panel.append(h('div', { class: 't-head' },
      h('span', { class: 'label' }, 'Live transcript'),
      copyBtn(() => transcriptText(S.session.lines), 'Copy transcript')));
    transcriptScroll = h('div', { class: 'scroll' });
    panel.append(transcriptScroll);
    fillTranscript();
    panel.append(h('div', { class: 'foot' },
      h('div', { class: 'group' }, linkBtn('Answers', 'back', () => setView('chat'))),
      h('div', { class: 'group' }, h('span', { class: 'hint' }, caps('assist'), 'Assist'))));
    requestAnimationFrame(() => { transcriptScroll.scrollTop = transcriptScroll.scrollHeight; });
  }

  // -- history --

  async function loadHistory({ keepSelection = false } = {}) {
    const result = await api.invoke('history:list', { query: S.history.query, limit: S.history.limit });
    S.history.items = result.items;
    S.history.total = result.total;
    if (!keepSelection) S.history.sel = 0;
    S.history.sel = Math.min(S.history.sel, Math.max(0, historyRowCount() - 1));
    if (S.view === 'history') render();
  }

  function historyRowCount() {
    return S.history.items.length + (S.history.query ? 1 : 0);
  }

  function dayLabel(timestamp) {
    const date = new Date(timestamp);
    const today = new Date();
    const yesterday = new Date(Date.now() - 86400000);
    const same = (a, b) => a.toDateString() === b.toDateString();
    if (same(date, today)) return 'Today';
    if (same(date, yesterday)) return 'Yesterday';
    return date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  }

  function openHistory() {
    S.history.query = '';
    S.history.limit = 30;
    S.history.flash = '';
    input.value = '';
    setView('history');
    loadHistory();
  }

  async function openSession(id) {
    const record = await api.invoke('history:get', id);
    if (!record) {
      loadHistory();
      return;
    }
    S.detail = record;
    S.detailTab = record.summary || !(record.transcript || []).length ? 'summary' : 'transcript';
    setView('detail');
  }

  async function trashSession(id) {
    await api.invoke('history:trash', id);
    S.history.flash = 'Moved to trash';
    if (S.view === 'detail') S.view = 'history';
    await loadHistory({ keepSelection: true });
    render();
  }

  function renderHistory() {
    const list = h('div', { class: 'list' });
    let index = 0;
    if (S.history.query) {
      const mine = index;
      list.append(h('div', {
        class: `row ${S.history.sel === mine ? 'sel' : ''}`,
        onclick: () => ask(S.history.query),
      }, h('div', { class: 'ico', html: icon('spark', 15) }), h('div', { class: 'title' }, `Ask “${S.history.query}”`)));
      index += 1;
    }
    let lastDay = '';
    for (const item of S.history.items) {
      const day = dayLabel(item.startedAt);
      if (day !== lastDay) {
        list.append(h('div', { class: 'groupname' }, day));
        lastDay = day;
      }
      const mine = index;
      list.append(h('div', {
        class: `row ${S.history.sel === mine ? 'sel' : ''}`,
        dataset: { id: item.id },
        onclick: () => openSession(item.id),
      },
      h('div', { class: 'ico', html: icon('file', 15) }),
      h('div', { class: 'title' }, item.title),
      h('button', {
        class: 'del', type: 'button', title: 'Move to trash', 'aria-label': 'Move to trash', html: icon('trash', 14),
        onclick: (event) => { event.stopPropagation(); trashSession(item.id); },
      }),
      h('span', { class: 'badge' }, duration(item.durationSec)),
      h('span', { class: 'meta' }, new Date(item.startedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }))));
      index += 1;
    }
    if (!S.history.items.length) {
      list.append(h('div', { class: 'empty' }, S.history.query
        ? 'No session matches that. Press Enter to ask it instead.'
        : [h('strong', {}, 'No sessions yet.'), 'Press Listen at the start of a call. Its transcript and notes are kept here.']));
    }
    if (S.history.total > S.history.items.length) {
      list.append(h('button', {
        class: 'more', type: 'button', onclick: () => { S.history.limit += 30; loadHistory({ keepSelection: true }); },
      }, `Show more (${S.history.total - S.history.items.length})`));
    }
    panel.append(list);
    panel.append(h('div', { class: 'foot' },
      h('div', { class: 'group' }, h('span', { class: 'hint' },
        S.history.flash || `${S.history.total} session${S.history.total === 1 ? '' : 's'}`)),
      h('div', { class: 'group' }, h('span', { class: 'hint' }, h('kbd', {}, '↵'), 'Open'), h('span', { class: 'hint' }, 'Esc', ' to close'))));
    const selected = list.querySelector('.row.sel');
    if (selected) selected.scrollIntoView({ block: 'nearest' });
  }

  // -- session detail --

  function renderDetail() {
    const record = S.detail;
    const lines = record.transcript || [];
    const chat = record.chat || [];
    const started = new Date(record.startedAt);
    panel.append(h('div', { class: 'd-head' },
      h('div', { class: 'd-title' }, record.title || 'Untitled session'),
      h('div', { class: 'd-chips' },
        h('span', { class: 'badge' }, started.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })),
        h('span', { class: 'badge' }, started.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })),
        h('span', { class: 'badge' }, duration(record.durationSec)),
        record.modeName ? h('span', { class: 'badge' }, record.modeName) : null)));

    const tabs = [['summary', 'Summary'], ['transcript', `Transcript (${lines.length})`]];
    if (chat.length) tabs.push(['questions', `Questions (${chat.length})`]);
    panel.append(h('div', { class: 'tabs', role: 'tablist' }, tabs.map(([id, label]) => h('button', {
      class: `tab ${S.detailTab === id ? 'on' : ''}`, type: 'button', role: 'tab', onclick: () => { S.detailTab = id; render(); },
    }, label))));

    const scroll = h('div', { class: 'scroll' });
    // Has the notes written from the saved transcript, the first time or again.
    const writeNotes = async (event) => {
      const button = event.currentTarget;
      if (button.disabled) return;
      button.disabled = true;
      button.lastChild.textContent = 'Writing…';
      const updated = await api.invoke('history:summarise', record.id);
      if (updated && S.detail && S.detail.id === updated.id) {
        S.detail = updated;
        render();
      } else {
        button.disabled = false;
      }
    };
    if (S.detailTab === 'summary') {
      if (record.summary) {
        scroll.append(h('div', { class: 'md', html: markdown(record.summary) }));
        const why = record.summaryError ? `Writing the notes again did not work. ${record.summaryError}`
          : record.summaryCut ? 'These notes stop early: they ran past the length limit.'
            : '';
        if (lines.length) {
          scroll.append(h('div', { class: 'again' },
            why ? h('span', { class: 'why' }, why) : null,
            linkBtn('Write again', 'spark', writeNotes)));
        }
      } else {
        const canWrite = lines.length > 0;
        scroll.append(h('div', { class: 'empty' },
          h('strong', {}, record.title === 'Summarising…' ? 'Writing the summary…' : 'No summary for this session.'),
          record.summaryError || (canWrite ? 'The transcript is saved. You can have the summary written now.' : 'Nothing was said, so there is nothing to summarise.'),
          canWrite && record.title !== 'Summarising…' ? h('div', {}, linkBtn('Write summary', 'spark', writeNotes, 'accent')) : null));
      }
    } else if (S.detailTab === 'transcript') {
      if (lines.length) scroll.append(...lines.map((l) => lineEl(l)));
      else scroll.append(h('div', { class: 'empty' }, 'Nothing was said in this session.'));
    } else {
      scroll.append(...chat.map((turn) => h('div', { class: 'qa' },
        h('div', { class: 'ask-line' }, turn.question || 'Assist'),
        h('div', { class: 'md', html: markdown(turn.text) }))));
    }
    panel.append(scroll);

    const copyText = () => (S.detailTab === 'transcript' ? transcriptText(lines)
      : S.detailTab === 'questions' ? chat.map((t) => `${t.question || 'Assist'}\n${t.text}`).join('\n\n')
        : record.summary || '');
    panel.append(h('div', { class: 'foot' },
      h('div', { class: 'group' }, linkBtn('History', 'back', () => { setView('history'); loadHistory({ keepSelection: true }); })),
      h('div', { class: 'group' },
        copyBtn(copyText),
        linkBtn('Export', 'export', () => api.invoke('history:export', record.id)),
        inCall() ? null : linkBtn('Resume', 'resume', () => startSession({ resumeId: record.id })),
        linkBtn('Trash', 'trash', () => trashSession(record.id), 'danger'))));
  }

  // -- modes and script picker --

  function renderModes() {
    const mode = activeMode();
    const files = mode.files || [];
    const modesCol = h('div', { class: 'col' }, h('div', { class: 'label' }, 'Mode'));
    for (const m of S.modes) {
      const on = m.id === mode.id;
      modesCol.append(h('button', {
        class: `opt ${on ? 'on' : ''}`, type: 'button', onclick: () => api.invoke('modes:activate', m.id),
      },
      h('span', { class: 'name' }, m.name),
      (m.files || []).length ? h('span', { class: 'count' }, `${m.files.length} file${m.files.length === 1 ? '' : 's'}`) : null,
      on ? h('span', { class: 'tick', html: icon('check', 15) }) : null));
    }

    const filesCol = h('div', { class: 'col' }, h('div', { class: 'label' }, 'Script for this call'));
    if (!files.length) {
      filesCol.append(h('div', { class: 'note' },
        `“${mode.name}” has no reference files. Add call scripts, notes or documents in Settings, and pick one here before a call.`));
    } else {
      const listEl = h('div', {});
      const fill = () => {
        const q = S.fileFilter.trim().toLowerCase();
        const focusId = S.settings.focusFileId;
        const rows = [];
        if (!q) {
          rows.push(h('button', {
            class: `opt ${!focusId ? 'on' : ''}`, type: 'button', onclick: () => api.invoke('modes:focus', null),
          }, h('span', { class: 'name' }, `All files (${files.length})`), !focusId ? h('span', { class: 'tick', html: icon('check', 15) }) : null));
        }
        for (const file of files) {
          if (q && !file.name.toLowerCase().includes(q)) continue;
          const on = file.id === focusId;
          rows.push(h('button', {
            class: `opt ${on ? 'on' : ''}`, type: 'button', title: file.name, onclick: () => api.invoke('modes:focus', file.id),
          },
          h('span', { html: icon('file', 14) }),
          h('span', { class: 'name' }, file.name),
          on ? h('span', { class: 'tick', html: icon('check', 15) }) : null));
        }
        if (q && rows.length === 0) rows.push(h('div', { class: 'note' }, 'No file name matches.'));
        listEl.replaceChildren(...rows);
      };
      if (files.length > 6) {
        const filter = h('input', { type: 'text', placeholder: 'Find a script by name', value: S.fileFilter, 'aria-label': 'Find a script by name' });
        filter.addEventListener('input', () => { S.fileFilter = filter.value; fill(); });
        filesCol.append(h('div', { class: 'filter' }, h('span', { html: icon('search', 14) }), filter));
      }
      fill();
      filesCol.append(listEl);
    }
    panel.append(h('div', { class: 'cols' }, modesCol, filesCol));
    panel.append(h('div', { class: 'foot' },
      h('div', { class: 'group' }, h('span', { class: 'hint' },
        S.settings.focusFileId ? 'Only the picked script is read, in full.' : 'All files are read. When they are long, only the passages that match the call.')),
      h('div', { class: 'group' }, linkBtn('Edit modes', 'sliders', () => api.send('settings:open', 'modes')))));
  }

  // ---- actions ----------------------------------------------------------------

  function autosize() {
    input.style.height = '30px';
    input.style.height = `${Math.min(84, Math.max(30, input.scrollHeight))}px`;
  }

  function ask(text) {
    input.value = '';
    autosize();
    S.view = 'chat';
    api.invoke('ask', { text, useScreen: Boolean(S.settings.useScreen) });
    render();
  }

  function submit() {
    const text = input.value.trim();
    if (S.view === 'history') {
      const offset = S.history.query ? 1 : 0;
      const item = S.history.items[S.history.sel - offset];
      if (item && S.history.sel >= offset) {
        openSession(item.id);
        return;
      }
      if (!text) return;
    }
    if (!text && !inCall() && !S.settings.useScreen) return;
    ask(text);
  }

  function newChat() {
    api.invoke('chat:new');
    input.value = '';
    autosize();
    setView(inCall() ? 'chat' : 'none');
    input.focus();
  }

  async function startSession(options) {
    const result = await api.invoke('session:start', options && options.resumeId ? { resumeId: options.resumeId } : {});
    if (result && result.ok) setView('chat');
  }

  function stopSession() {
    api.invoke('session:stop');
  }

  function escape() {
    if (S.view === 'detail') {
      setView('history');
      loadHistory({ keepSelection: true });
    } else if (S.view === 'transcript') setView('chat');
    else if (S.view !== 'none') setView('none');
    else api.send('overlay:blur');
  }

  // ---- audio capture follows the session state ------------------------------------

  const capture = new window.KAudio.Capture({
    onChunk: (source, pcm) => api.send('audio', source, pcm),
    onLevel: (source, rms) => { S.levels[source] = rms; },
    onInfo: (name, data) => api.send('diag', name, data),
    onProblem: ({ source }) => {
      if (source === 'me') {
        showNotice('error', 'Koode could not open the microphone, so your side is not being transcribed.', 'permission:mic');
      } else {
        api.send('audio:system-unavailable');
        showNotice('warn', S.app.packaged
          ? 'Koode cannot hear this computer’s sound, so only your microphone is transcribed. Allow Koode under “Screen & System Audio Recording”.'
          : 'System sound capture needs the built Koode app (run Start.command). For now only your microphone is transcribed.',
        S.app.packaged ? 'permission:screen' : null);
      }
    },
  });

  let captureState = 'idle';
  let statsTimer = null;
  function syncAudio() {
    const state = S.session.state;
    if (state === 'listening' || state === 'paused') {
      if (captureState === 'idle') {
        captureState = 'running';
        capture.start({
          micDeviceId: S.settings.micDeviceId,
          systemAudio: S.session.wantsSystemAudio !== false,
        }).catch((error) => {
          api.send('diag', 'audio:start-failed', { error: `${error && error.name}: ${error && error.message}` });
          showNotice('error', 'Audio capture could not start.');
        });
        // Every 15 s: how much sound each side produced (levels and counts, no audio).
        statsTimer = setInterval(() => api.send('diag', 'audio:levels', capture.takeStats()), 15000);
      }
      capture.setSending(state === 'listening');
      capture.setMixed(Boolean(S.session.mixed));
    } else if (captureState !== 'idle') {
      captureState = 'idle';
      clearInterval(statsTimer);
      statsTimer = null;
      api.send('diag', 'audio:levels', capture.takeStats());
      S.levels = { me: 0, them: 0 };
      capture.stop();
    }
  }

  // ---- events from the main process ---------------------------------------------

  function applySession(snapshot) {
    S.session = {
      state: snapshot.state || 'idle',
      lines: snapshot.lines || [],
      partial: snapshot.partial || {},
      elapsedMs: snapshot.elapsedMs || 0,
      at: performance.now(),
      mixed: Boolean(snapshot.mixed),
      wantsSystemAudio: snapshot.wantsSystemAudio,
    };
    syncAudio();
  }

  function onEngine(event) {
    switch (event.type) {
      case 'chat:reset':
        S.chat = [];
        if (S.view === 'chat' && !inCall()) S.view = 'none';
        render();
        break;
      case 'turn:start':
        S.chat.push({ ...event.turn, status: event.status });
        S.view = 'chat';
        render();
        break;
      case 'turn:status': {
        const turn = S.chat.find((t) => t.id === event.id);
        if (!turn) break;
        turn.status = event.status;
        if (event.hasScreenshot && !turn.hasScreenshot) {
          turn.hasScreenshot = true;
          if (S.view === 'chat') render();
        } else updateTurn(turn);
        break;
      }
      case 'turn:delta': {
        const turn = S.chat.find((t) => t.id === event.id);
        if (!turn) break;
        turn.text = event.text;
        updateTurn(turn);
        break;
      }
      case 'turn:done':
      case 'turn:error': {
        const turn = S.chat.find((t) => t.id === event.id);
        if (!turn) break;
        turn.done = true;
        if (event.type === 'turn:error') turn.error = event.message;
        else {
          turn.text = event.text;
          turn.cut = Boolean(event.cut);
        }
        updateTurn(turn);
        renderBar();
        break;
      }
      case 'session:state': {
        const before = S.session.state;
        applySession(event.session);
        if (before === 'idle' && inCall()) S.view = 'chat';
        render();
        break;
      }
      case 'transcript:partial':
        S.session.partial[event.source] = event.text;
        fillCaption();
        if (S.view === 'transcript') fillTranscript();
        break;
      case 'transcript:line':
        S.session.partial[event.source] = '';
        S.session.lines.push(event.line);
        S.session.lines.sort((a, b) => a.t - b.t);
        fillCaption();
        if (S.view === 'transcript') fillTranscript();
        break;
      case 'transcript:line-updated': {
        const line = S.session.lines.find((l) => l.id === event.id);
        if (line) {
          line.text = event.text;
          fillCaption();
          if (S.view === 'transcript') fillTranscript();
        }
        break;
      }
      case 'session:mix':
        S.session.mixed = event.on;
        capture.setMixed(event.on);
        break;
      case 'session:ended':
        openHistory();
        break;
      case 'session:updated':
        if (S.view === 'history') loadHistory({ keepSelection: true });
        if (S.view === 'detail' && S.detail && S.detail.id === event.id) openSession(event.id);
        break;
      case 'notice':
        showNotice(event.level || 'info', event.message, event.action);
        break;
      default:
    }
  }

  function onState(state) {
    const wasHidden = Boolean(S.settings.hideFromCapture);
    S.app = state.app;
    S.settings = state.settings;
    S.keys = state.keys;
    S.modes = state.modes;
    S.shortcuts = state.shortcuts;
    // Where the bar is on the screen decides whether panels open under it or
    // over it, and how tall everything may get, so nothing runs off the screen.
    const lay = (state.app && state.app.overlay) || {};
    root.classList.toggle('tucked', Boolean(lay.mini));
    root.classList.toggle('up', Boolean(lay.up) && !lay.mini);
    if (Number(lay.max) > 0) root.style.setProperty('--win-max', `${Math.round(lay.max)}px`);
    else root.style.removeProperty('--win-max');
    // How solid the bar and panels are; the rest shows the screen behind.
    const see = Number(state.settings.panelOpacity);
    document.documentElement.style.setProperty('--see', String(Number.isFinite(see) ? Math.min(1, Math.max(0.3, see)) : 0.62));
    if (!wasHidden && state.settings.hideFromCapture) {
      const toggle = S.shortcuts.find((s) => s.id === 'toggleOverlay');
      const keys = toggle && toggle.accel ? keyCaps(toggle.accel, mac()).join(' ') : '';
      showNotice('info', `Hidden from screen sharing and recordings. The Dock and menu bar icons are hidden too${keys ? `; ${keys} shows or hides this bar` : ''}.`);
    }
    render();
  }

  function onCommand(command) {
    switch (command.name) {
      case 'focusInput':
        input.focus();
        break;
      case 'assist':
        ask(input.value.trim());
        break;
      case 'toggleSession':
        if (inCall()) stopSession();
        else startSession();
        break;
      case 'newChat':
        newChat();
        break;
      case 'showHistory':
        openHistory();
        break;
      case 'scroll': {
        const target = panel.querySelector('.scroll, .list');
        if (target) target.scrollBy({ top: command.direction * 180, behavior: 'smooth' });
        break;
      }
      default:
    }
  }

  // ---- wiring -----------------------------------------------------------------

  let searchTimer = null;
  input.addEventListener('input', () => {
    autosize();
    renderBar();
    if (S.view === 'history') {
      S.history.query = input.value.trim();
      S.history.flash = '';
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => loadHistory(), 140);
    }
  });

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      submit();
    } else if (S.view === 'history' && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      const count = historyRowCount();
      if (!count) return;
      S.history.sel = (S.history.sel + (event.key === 'ArrowDown' ? 1 : -1) + count) % count;
      render();
    } else if (event.key === 'ArrowDown' && S.view === 'none' && !input.value) {
      event.preventDefault();
      if (S.chat.length || inCall()) setView('chat');
      else openHistory();
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      escape();
      return;
    }
    if (event.key === 'Tab' && document.activeElement !== input && !event.shiftKey && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      input.focus();
      return;
    }
    const accel = eventToAccel(event);
    if (!accel) return;
    const shortcut = S.shortcuts.find((s) => s.scope === 'focused' && s.accel === accel);
    if (!shortcut) return;
    event.preventDefault();
    if (shortcut.id === 'newChat') newChat();
    else if (shortcut.id === 'openSettings') api.send('settings:open', 'general');
  });

  // Links in answers open in the browser, never inside the bar.
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[data-href]');
    if (!link) return;
    event.preventDefault();
    api.invoke('open:external', link.dataset.href);
  });

  screenBtn.addEventListener('click', () => api.invoke('settings:set', { useScreen: !S.settings.useScreen }));
  hideBtn.addEventListener('click', () => api.invoke('settings:set', { hideFromCapture: !S.settings.hideFromCapture }));
  sendBtn.addEventListener('click', () => {
    if (busy()) api.invoke('ask:cancel');
    else submit();
    input.focus();
  });
  modeChip.addEventListener('click', () => {
    S.fileFilter = '';
    setView(S.view === 'modes' ? 'none' : 'modes');
  });
  historyBtn.addEventListener('click', () => {
    if (S.view === 'history' || S.view === 'detail') setView('none');
    else openHistory();
  });
  settingsBtn.addEventListener('click', () => api.send('settings:open', 'general'));

  window.KDebug = { state: S, capture }; // read by the automated checks

  api.on('state', onState);
  api.on('engine', onEngine);
  api.on('command', onCommand);

  api.invoke('state:get').then((state) => {
    S.chat = (state.engine.chat || []).map((t) => ({ ...t }));
    onState(state);
    applySession(state.engine.session || { state: 'idle' });
    if (inCall() || S.chat.length) S.view = 'chat';
    render();
    if (state.app.keysLocked) {
      showNotice('warn', 'Your saved keys could not be read because the Keychain question was not allowed. Quit Koode, open it again and choose Always Allow, or paste the keys again.',
        'settings:keys', { later: true });
    } else if (!state.keys.anthropic || !state.keys.elevenlabs) {
      showNotice('warn', !state.keys.anthropic
        ? 'Add your Anthropic API key to get answers, and your ElevenLabs key for live transcripts.'
        : 'Add your ElevenLabs API key to get live transcripts.', 'settings:keys', { later: true });
    }
    const taken = state.shortcuts.filter((s) => s.failed);
    if (taken.length) {
      showNotice('warn', `${taken.length} keyboard shortcut${taken.length === 1 ? ' is' : 's are'} in use by another app, so ${taken.length === 1 ? 'it does' : 'they do'} not work here. Quit that app, or pick other keys.`,
        'settings:shortcuts', { later: true });
    }
  });
}());
