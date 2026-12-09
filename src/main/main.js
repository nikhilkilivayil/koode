'use strict';

const {
  app, BrowserWindow, Tray, Menu, globalShortcut, ipcMain, dialog, shell, session,
  desktopCapturer, screen, nativeImage, safeStorage, systemPreferences, clipboard,
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { execFile } = require('node:child_process');

const defaults = require('./defaults');
const { Store } = require('./store');
const { Engine } = require('./engine');
const { streamMessage, testAnthropicKey } = require('./llm');
const { SttStream, testElevenLabsKey, readElevenLabsPlan } = require('./stt');
const { UsageLedger } = require('./usage');
const { PRICES_AS_OF, CLAUDE_PRICES, ELEVENLABS_PER_HOUR } = require('./prices');
const { captureScreen } = require('./capture');
const { extractFile, SUPPORTED } = require('./extract');
const { formatClock } = require('./context');
const { placeBar, overNothing, miniSpot } = require('./placement');
const { sealPreset, buildPayload, takePreset } = require('./preset');
const { makeInstaller, chipName, MIN_MACOS } = require('./copy');

const isMac = process.platform === 'darwin';
// The Koode folder: where the program is. Normally that is the folder Koode
// was set up in. In a copy installed on another Mac it is inside the app, and
// the copy says so when it starts (see copy.js).
const ROOT = path.join(__dirname, '..', '..');
const STANDALONE = process.env.KOODE_STANDALONE === '1';
const PAD = 14; // transparent margin around the bar, room for its shadow
const BAR_W = 760;
const WIN_W = BAR_W + PAD * 2;
const MIN_H = 56 + PAD * 2;
const MAX_H = 680;
const MOST_ROOM = MAX_H - MIN_H; // the tallest everything under the bar gets
const MOVE_STEP = 64;
const MINI_BOX = 48 + PAD * 2; // the window when the bar is tucked away: the icon and its clear margin

const RENDERER = path.join(__dirname, '..', 'renderer');
const PRELOAD = path.join(__dirname, '..', 'preload', 'preload.js');
const ASSETS = path.join(__dirname, '..', '..', 'assets');
// The packaged app is a shell that runs this folder, so the version comes from here.
const APP_VERSION = require('../../package.json').version;

// ---- diagnostics log ---------------------------------------------------------
// Technical events only (connections, permissions, errors, counts), kept in
// logs/koode.log in the Koode folder. Never what was said, asked or answered,
// and never a key. An installed copy has no Koode folder to write in (an app
// does not change itself), so it keeps the log where macOS keeps logs.

function logDir() {
  if (process.env.KOODE_DATA_DIR) return path.join(process.env.KOODE_DATA_DIR, 'logs');
  if (!STANDALONE) return path.join(ROOT, 'logs');
  return isMac ? path.join(os.homedir(), 'Library', 'Logs', defaults.APP_NAME) : path.join(app.getPath('userData'), 'logs');
}

const LOG_DIR = logDir();
const LOG_FILE = path.join(LOG_DIR, 'koode.log');
const LOG_MAX_BYTES = 512 * 1024;
let logState = 'new'; // 'new' | 'on' | 'off'

function diag(event, data = {}) {
  if (logState === 'off') return;
  try {
    if (logState === 'new') {
      fs.mkdirSync(LOG_DIR, { recursive: true });
      try {
        if (fs.statSync(LOG_FILE).size > LOG_MAX_BYTES) fs.renameSync(LOG_FILE, `${LOG_FILE}.1`);
      } catch { /* no log yet */ }
      logState = 'on';
    }
    fs.appendFileSync(LOG_FILE, `${JSON.stringify({ t: new Date().toISOString(), event, ...data })}\n`);
  } catch {
    logState = 'off'; // the folder cannot be written: go without a log
  }
}

function permissionStatus() {
  if (!isMac) return {};
  const read = (kind) => {
    try {
      return systemPreferences.getMediaAccessStatus(kind);
    } catch {
      return 'unknown';
    }
  };
  return { microphone: read('microphone'), screen: read('screen') };
}

let store;
let engine;
let overlay = null;
let settingsWin = null;
let tray = null;
let shortcutFailures = [];
let quitting = false;

if (process.env.KOODE_DATA_DIR) app.setPath('userData', process.env.KOODE_DATA_DIR);
app.setName(defaults.APP_NAME);

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

// ---- windows ---------------------------------------------------------------

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

function defaultOverlayPosition() {
  const area = screen.getPrimaryDisplay().workArea;
  return { x: Math.round(area.x + (area.width - WIN_W) / 2), y: area.y + 10 };
}

// The screen the bar is on, by where its middle is.
function displayOfBar(x, y) {
  return screen.getDisplayNearestPoint({ x: Math.round(x + WIN_W / 2), y: Math.round(y + MIN_H / 2) });
}

// Where the bar itself sits: the top-left corner of its own box (the window's
// corner while only the bar shows and panels open under it). This is what is
// remembered between runs.
let barAt = null;
// Which way panels open from there and how tall they may get (placement.js).
let place = { up: false, room: MOST_ROOM };
// How tall the bar's page says it is: the bar plus whatever is open.
let pageHeight = MIN_H;
// How tall the page is with nothing open: the bar and the clear margin around
// it. The page reports the bar's real height, which depends on the fonts.
let barBox = MIN_H;
let barBoxSeen = false;
// Tucked away: only a small round icon shows, in a window of its own size that
// can be put anywhere. A click on it brings the bar back where it was.
let mini = false;
let miniAt = null; // top-left corner of that small window

function decidePlace(at) {
  const display = displayOfBar(at.x, at.y);
  return placeBar({
    y: at.y,
    barHeight: barBox,
    pad: PAD,
    screenTop: display.workArea.y,
    // The whole screen counts, Dock included: the bar floats above the Dock anyway.
    screenBottom: display.bounds.y + display.bounds.height,
    most: MOST_ROOM,
  });
}

// The window for the bar where it is now.
//
// Panels under the bar: the window starts at the bar and is as tall as the
// page, growing downwards. Its top edge never moves, so the bar stays still.
//
// Panels over the bar: the window ends at the bar and always has the full room
// above it; the page hangs from its bottom edge. A window that grew upwards
// would show the bar jumping for a moment at every change, because the picture
// of the page is tied to the window's top edge. The part of this taller window
// that shows nothing lets the mouse through (see checkPointer).
function overlayBounds() {
  if (mini) return { x: miniAt.x, y: miniAt.y, width: MINI_BOX, height: MINI_BOX };
  if (place.up) return { x: barAt.x, y: barAt.y - place.room, width: WIN_W, height: barBox + place.room };
  return { x: barAt.x, y: barAt.y, width: WIN_W, height: clamp(Math.round(pageHeight), MIN_H, barBox + place.room) };
}

function layoutOverlay() {
  if (!overlay || overlay.isDestroyed() || !barAt) return;
  const want = overlayBounds();
  const have = overlay.getBounds();
  if (have.x !== want.x || have.y !== want.y || have.width !== want.width || have.height !== want.height) {
    overlay.setResizable(true);
    overlay.setBounds(want);
    overlay.setResizable(false);
  }
  syncPointerWatch();
}

// The page got taller or shorter. With panels under the bar the window follows,
// in place: it may be in the middle of a drag, so its position is left alone.
// With panels over the bar the window already has the full room.
function fitOverlay() {
  if (!overlay || overlay.isDestroyed() || !barAt) return;
  if (!place.up && !mini) {
    const have = overlay.getBounds();
    const { height } = overlayBounds();
    if (have.height !== height || have.width !== WIN_W) {
      overlay.setResizable(true);
      overlay.setBounds({ x: have.x, y: have.y, width: WIN_W, height });
      overlay.setResizable(false);
    }
  }
  syncPointerWatch();
}

// After the bar has moved or the screens changed: remember the place, decide
// again which way panels open, and put the window where that needs it.
function settleBar({ save = true } = {}) {
  if (!overlay || overlay.isDestroyed() || !barAt) return;
  const saved = store.getSettings().overlayPosition;
  if (save && (!saved || saved.x !== barAt.x || saved.y !== barAt.y)) store.setSettings({ overlayPosition: { ...barAt } });
  const next = decidePlace(barAt);
  if (next.up === place.up && next.room === place.room) {
    layoutOverlay();
    return;
  }
  // Logged when the panels change sides or the bar is let go, not at every
  // step of a drag: that filled the log and pushed older events out of it.
  const note = next.up !== place.up || save;
  const apply = () => {
    place = next;
    if (note) diag('overlay:place', { up: place.up, room: place.room });
    broadcastState();
    layoutOverlay();
  };
  // Panels changing sides makes the window jump; a change of room alone does not.
  if (next.up !== place.up && !mini) jump(apply);
  else apply();
}

// The picture of the page is tied to the window's top-left corner and takes a
// few frames to catch up after the window changes. When the window jumps to a
// different place or size, it is hidden for that moment, so nothing is seen in
// the wrong spot.
let jumpTimer = null;

function jump(change) {
  if (!overlay || overlay.isDestroyed()) return;
  clearTimeout(jumpTimer);
  overlay.setOpacity(0);
  try {
    change();
  } finally {
    jumpTimer = setTimeout(() => {
      if (overlay && !overlay.isDestroyed()) overlay.setOpacity(1);
    }, 120);
  }
}

// A place for the small icon that is still on a screen.
function miniOnScreen(position) {
  if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) return false;
  return screen.getAllDisplays().some((d) => {
    const b = d.bounds;
    return position.x + MINI_BOX > b.x + PAD && position.x < b.x + b.width - PAD
      && position.y + MINI_BOX > b.y + PAD && position.y < b.y + b.height - PAD;
  });
}

function defaultMiniSpot() {
  const area = displayOfBar(barAt.x, barAt.y).workArea;
  return miniSpot({ barY: barAt.y, barHeight: barBox, size: MINI_BOX, pad: PAD, area });
}

// Tucks the bar away as a small icon, or brings it back.
function setMini(on) {
  if (!overlay || overlay.isDestroyed() || !barAt || mini === on) return;
  jump(() => {
    drag = null;
    armed = null;
    if (on) {
      const saved = store.getSettings().miniPosition;
      miniAt = miniOnScreen(saved) ? { x: saved.x, y: saved.y } : defaultMiniSpot();
    } else {
      place = decidePlace(barAt);
    }
    mini = on;
    store.setSettings({ overlayMini: on });
    broadcastState();
    layoutOverlay();
  });
  diag('overlay:mini', { on });
}

// Dragging the bar. The page says when a drag starts, moves and ends; the bar
// then follows the pointer from here. macOS could drag the window by itself,
// but it will not let the top of a window pass the menu bar, and with panels
// over the bar the window reaches far above the bar: the bar would get stuck
// low on the screen. Moved from here, the bar goes anywhere on its screen and
// panels switch sides on the way.
let drag = null;
let armed = null; // where the pointer and the bar were when the button went down

function dragBar(phase) {
  if (!overlay || overlay.isDestroyed() || !barAt) return;
  const pointer = screen.getCursorScreenPoint();
  if (phase === 'arm') {
    armed = { pointer, from: { ...(mini ? miniAt : barAt) } };
    return;
  }
  if (phase === 'start') {
    // A press becomes a drag only after the pointer has travelled a little.
    // The drag is still measured from where the button went down, so the bar
    // stays under the pointer exactly where it was grabbed.
    drag = armed || { pointer, from: { ...(mini ? miniAt : barAt) } };
    armed = null;
    setPassing(false);
    return;
  }
  if (!drag) return;
  const display = screen.getDisplayNearestPoint(pointer);
  const area = display.workArea;
  const bottom = display.bounds.y + display.bounds.height;
  if (mini) {
    // The small icon goes anywhere on the screen, Dock included.
    miniAt = {
      x: clamp(Math.round(drag.from.x + pointer.x - drag.pointer.x), area.x - PAD, area.x + area.width - MINI_BOX + PAD),
      y: clamp(Math.round(drag.from.y + pointer.y - drag.pointer.y), area.y, bottom - MINI_BOX + PAD),
    };
    if (phase === 'end') {
      drag = null;
      store.setSettings({ miniPosition: { ...miniAt } });
    }
    layoutOverlay();
    return;
  }
  barAt = {
    x: clamp(Math.round(drag.from.x + pointer.x - drag.pointer.x), area.x - PAD, area.x + area.width - WIN_W + PAD),
    y: clamp(Math.round(drag.from.y + pointer.y - drag.pointer.y), area.y - PAD, bottom - barBox + PAD),
  };
  if (phase === 'end') drag = null;
  settleBar({ save: phase === 'end' });
}

// While panels open over the bar, the window is taller than what it shows.
// Electron windows take clicks on their clear parts too, so the window is told
// to let the mouse through whenever the pointer is over the part that shows
// nothing, and to take it again when the pointer comes near the bar or a panel.
// Two things watch for that: the page reports the pointer arriving on the bar
// or a panel at once (mouse moves still reach it while clicks go through), and
// a timer here checks where the pointer is, in case the page is busy.
let pointerTimer = null;
let passing = false;

function setPassing(on) {
  if (passing === on || !overlay || overlay.isDestroyed()) return;
  passing = on;
  if (on) overlay.setIgnoreMouseEvents(true, { forward: true });
  else overlay.setIgnoreMouseEvents(false);
}

function checkPointer() {
  if (!overlay || overlay.isDestroyed()) return;
  // During a drag the window keeps the mouse, or the drag would lose its end.
  if (drag || mini || !place.up || !overlay.isVisible()) {
    setPassing(false);
    return;
  }
  const win = overlay.getBounds();
  setPassing(overNothing({
    pointer: screen.getCursorScreenPoint(),
    win,
    shown: clamp(Math.round(pageHeight), MIN_H, win.height),
  }));
}

function syncPointerWatch() {
  const wanted = Boolean(overlay && !overlay.isDestroyed() && place.up && !mini && overlay.isVisible());
  if (wanted && !pointerTimer) pointerTimer = setInterval(checkPointer, 25);
  if (!wanted && pointerTimer) {
    clearInterval(pointerTimer);
    pointerTimer = null;
  }
  checkPointer();
}

function onScreen(position) {
  if (!position) return false;
  return screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    return position.x + WIN_W > a.x + 80 && position.x < a.x + a.width - 80
      && position.y >= a.y - PAD && position.y < a.y + a.height - 60;
  });
}

function webPreferences() {
  return {
    preload: PRELOAD,
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    backgroundThrottling: false,
    spellcheck: false,
  };
}

function lockDown(win) {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
}

function createOverlay() {
  const saved = store.getSettings().overlayPosition;
  barAt = { ...(onScreen(saved) ? saved : defaultOverlayPosition()) };
  place = decidePlace(barAt);
  pageHeight = MIN_H;
  barBox = MIN_H;
  barBoxSeen = false;
  passing = false;
  mini = Boolean(store.getSettings().overlayMini);
  if (mini) {
    const spot = store.getSettings().miniPosition;
    miniAt = miniOnScreen(spot) ? { x: spot.x, y: spot.y } : defaultMiniSpot();
  }
  overlay = new BrowserWindow({
    ...overlayBounds(),
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    title: defaults.APP_NAME,
    ...(isMac ? { type: 'panel' } : {}),
    webPreferences: webPreferences(),
  });
  overlay.setAlwaysOnTop(true, 'screen-saver');
  if (isMac) {
    overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  }
  lockDown(overlay);
  overlay.loadFile(path.join(RENDERER, 'overlay.html'));
  overlay.once('ready-to-show', () => showOverlay({ focus: false }));
  diag('overlay:place', { up: place.up, room: place.room });
  let moveTimer = null;
  // Dragging the bar moves the window; where the bar is follows from that.
  // A drag never changes the window's size, and a window that is where the bar
  // already says was put there by layoutOverlay: neither is a drag.
  const onMove = () => {
    if (!overlay || overlay.isDestroyed() || !barAt) return;
    const b = overlay.getBounds();
    const want = overlayBounds();
    if (b.width !== want.width || b.height !== want.height) return;
    if (b.x === want.x && b.y === want.y) return;
    barAt = { x: b.x, y: place.up ? b.y + b.height - barBox : b.y };
    clearTimeout(moveTimer);
    moveTimer = setTimeout(settleBar, 300);
  };
  overlay.on('moved', onMove);
  overlay.on('move', onMove);
  const onDisplays = () => {
    clearTimeout(moveTimer);
    moveTimer = setTimeout(settleBar, 300);
  };
  screen.on('display-metrics-changed', onDisplays);
  screen.on('display-removed', onDisplays);
  overlay.once('closed', () => {
    clearTimeout(moveTimer);
    clearInterval(pointerTimer);
    pointerTimer = null;
    clearTimeout(jumpTimer);
    passing = false;
    drag = null;
    screen.removeListener('display-metrics-changed', onDisplays);
    screen.removeListener('display-removed', onDisplays);
  });
  // Closing the bar only hides it; a running session keeps listening.
  overlay.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    hideOverlay();
  });
  overlay.on('closed', () => {
    overlay = null;
  });
  applyCapturePrivacy();
}

// The bar's page reports how tall it is whenever that changes, and how tall the
// bar itself is.
function setOverlayHeight(height, barHeight = 0) {
  if (!overlay || overlay.isDestroyed()) return;
  // Tucked away, the page is only the small icon; the height the bar had stays
  // as it was, so the window is right the moment the bar comes back.
  if (mini) return;
  if (barHeight > 0) {
    // The bar gets taller while a long question is typed; its usual height is
    // the smallest one seen.
    const box = Math.round(barHeight) + PAD * 2;
    if (!barBoxSeen || box < barBox) {
      const changed = box !== barBox;
      barBox = box;
      barBoxSeen = true;
      if (changed && barAt) {
        place = decidePlace(barAt);
        broadcastState();
        pageHeight = clamp(Math.round(height), MIN_H, MAX_H);
        layoutOverlay();
        return;
      }
    }
  }
  pageHeight = clamp(Math.round(height), MIN_H, MAX_H);
  fitOverlay();
}

function overlayVisible() {
  return Boolean(overlay && !overlay.isDestroyed() && overlay.isVisible());
}

function showOverlay({ focus = true } = {}) {
  if (!overlay || overlay.isDestroyed()) createOverlay();
  if (focus) {
    overlay.show();
    overlay.webContents.send('command', { name: 'focusInput' });
  } else {
    overlay.showInactive();
  }
  syncPointerWatch();
  registerShortcuts();
  refreshTray();
}

function hideOverlay() {
  if (!overlayVisible()) return;
  overlay.hide();
  syncPointerWatch();
  registerShortcuts();
  refreshTray();
}

// Moves the bar itself by a step, keeping it on its screen.
function moveOverlay(dx, dy) {
  if (!overlayVisible() || !barAt || mini) return;
  const area = displayOfBar(barAt.x, barAt.y).workArea;
  barAt = {
    x: clamp(barAt.x + dx, area.x - PAD, area.x + area.width - WIN_W + PAD),
    y: clamp(barAt.y + dy, area.y - PAD, area.y + area.height - MIN_H + PAD),
  };
  settleBar();
}

function openSettings(page = 'general') {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show();
    settingsWin.focus();
    settingsWin.webContents.send('command', { name: 'showPage', page });
    return;
  }
  settingsWin = new BrowserWindow({
    width: 940,
    height: 680,
    minWidth: 780,
    minHeight: 540,
    title: `${defaults.APP_NAME} Settings`,
    backgroundColor: '#14111a',
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    acceptFirstMouse: true,
    show: false,
    webPreferences: webPreferences(),
  });
  lockDown(settingsWin);
  settingsWin.setMenuBarVisibility(false);
  settingsWin.loadFile(path.join(RENDERER, 'settings.html'), { hash: page });
  settingsWin.once('ready-to-show', () => settingsWin && settingsWin.show());
  settingsWin.on('closed', () => {
    settingsWin = null;
  });
  applyCapturePrivacy();
}

function allWindows() {
  return [overlay, settingsWin].filter((w) => w && !w.isDestroyed());
}

// "Hide from screen sharing": windows are left out of screen capture, and the
// Dock and menu bar icons go away so nothing shows on a shared screen.
function applyCapturePrivacy() {
  const hide = Boolean(store.getSettings().hideFromCapture);
  for (const win of allWindows()) win.setContentProtection(hide);
  if (isMac && app.dock) {
    if (hide) app.dock.hide();
    else app.dock.show().catch(() => {});
  }
  if (hide) destroyTray();
  else ensureTray();
}

// ---- menu bar icon -----------------------------------------------------------

function ensureTray() {
  if (tray || process.env.KOODE_NO_TRAY) return;
  try {
    const icon = nativeImage.createFromPath(path.join(ASSETS, 'trayTemplate.png'));
    icon.setTemplateImage(true);
    tray = new Tray(icon);
    tray.setToolTip(defaults.APP_NAME);
    refreshTray();
  } catch {
    tray = null;
  }
}

function destroyTray() {
  if (tray) tray.destroy();
  tray = null;
}

function refreshTray() {
  if (!tray) return;
  const state = engine.sessionSnapshot().state;
  const listening = state === 'listening' || state === 'paused';
  tray.setContextMenu(Menu.buildFromTemplate([
    {
      label: listening ? 'Stop Listening' : 'Start Listening',
      click: () => runCommand('toggleSession'),
    },
    {
      label: overlayVisible() ? 'Hide Koode' : 'Show Koode',
      click: () => runCommand('toggleOverlay'),
    },
    {
      label: 'Hide from Screen Sharing',
      type: 'checkbox',
      checked: Boolean(store.getSettings().hideFromCapture),
      click: (item) => updateSettings({ hideFromCapture: item.checked }),
    },
    { type: 'separator' },
    { label: 'History', click: () => { showOverlay(); sendCommand('showHistory'); } },
    { label: 'Settings…', click: () => openSettings('general') },
    { type: 'separator' },
    { label: 'Quit Koode', click: () => app.quit() },
  ]));
}

function buildAppMenu() {
  const template = [
    ...(isMac ? [{
      label: defaults.APP_NAME,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { label: 'Settings…', click: () => openSettings('general') },
        ...(STANDALONE ? [] : [{ label: 'Install on Another Mac…', click: () => openSettings('copy') }]),
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    }] : []),
    { role: 'editMenu' },
    { label: 'Window', submenu: [{ role: 'close' }, { role: 'minimize' }] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---- shortcuts ---------------------------------------------------------------

function sendCommand(name, extra = {}) {
  if (overlay && !overlay.isDestroyed()) overlay.webContents.send('command', { name, ...extra });
}

function runCommand(id) {
  switch (id) {
    case 'toggleOverlay':
      if (overlayVisible()) hideOverlay();
      else showOverlay();
      break;
    case 'assist':
      showOverlay({ focus: false });
      setMini(false); // the answer has to be seen
      sendCommand('assist');
      break;
    case 'toggleSession':
      if (!overlayVisible()) showOverlay({ focus: false });
      sendCommand('toggleSession');
      break;
    case 'newChat':
      sendCommand('newChat');
      break;
    case 'openSettings':
      openSettings('general');
      break;
    case 'moveUp': moveOverlay(0, -MOVE_STEP); break;
    case 'moveDown': moveOverlay(0, MOVE_STEP); break;
    case 'moveLeft': moveOverlay(-MOVE_STEP, 0); break;
    case 'moveRight': moveOverlay(MOVE_STEP, 0); break;
    case 'scrollUp': sendCommand('scroll', { direction: -1 }); break;
    case 'scrollDown': sendCommand('scroll', { direction: 1 }); break;
    default:
  }
}

function registerShortcuts() {
  globalShortcut.unregisterAll();
  shortcutFailures = [];
  const visible = overlayVisible();
  for (const shortcut of defaults.mergedShortcuts(store.getSettings().shortcuts)) {
    if (!shortcut.accel || shortcut.scope === 'focused') continue;
    if (shortcut.scope === 'visible' && !visible) continue;
    let ok = false;
    try {
      ok = globalShortcut.register(shortcut.accel, () => runCommand(shortcut.id));
    } catch {
      ok = false;
    }
    if (!ok) shortcutFailures.push(shortcut.id);
  }
}

// ---- state shared with the pages ---------------------------------------------

function publicState() {
  const settings = store.getSettings();
  return {
    app: {
      name: defaults.APP_NAME,
      version: APP_VERSION,
      platform: process.platform,
      dataDir: store.baseDir,
      packaged: app.isPackaged,
      // A copy installed on another Mac, and when it was made.
      standalone: STANDALONE,
      madeAt: BUILD.madeAt || null,
      // Whether an installer for another Mac can be made from here.
      copy: copyInfo(),
      keysEncrypted: Boolean(store.cipher.encrypt),
      keysLocked: store.keysLocked(),
      // Where panels open from the bar and how tall the bar's page may get
      // there (see placement.js).
      overlay: { up: place.up && !mini, max: barBox + place.room, mini },
    },
    settings,
    keys: store.hasKeys(),
    modes: store.listModes(),
    shortcuts: defaults.mergedShortcuts(settings.shortcuts).map((s) => ({
      ...s,
      failed: shortcutFailures.includes(s.id),
    })),
    options: {
      models: defaults.MODELS,
      transcriptionLanguages: defaults.TRANSCRIPTION_LANGUAGES,
      outputLanguages: defaults.OUTPUT_LANGUAGES,
      supportedFiles: SUPPORTED,
    },
  };
}

function broadcastState() {
  const state = publicState();
  for (const win of allWindows()) win.webContents.send('state', state);
  refreshTray();
}

const SETTING_KEYS = new Set([
  'userName', 'model', 'transcriptionLanguage', 'outputLanguage', 'useScreen', 'hideFromCapture',
  'openAtLogin', 'captureSystemAudio', 'micDeviceId', 'autoSummary', 'repairScript', 'panelOpacity', 'usdToInr',
]);

function updateSettings(patch) {
  const clean = {};
  for (const [key, value] of Object.entries(patch || {})) {
    if (SETTING_KEYS.has(key)) clean[key] = value;
  }
  if ('panelOpacity' in clean) {
    const value = Number(clean.panelOpacity);
    clean.panelOpacity = Number.isFinite(value) ? Math.min(1, Math.max(0.3, Math.round(value * 100) / 100)) : 0.62;
  }
  if ('usdToInr' in clean) {
    // Rupees for one US dollar. Something that is not a sensible rate goes back to the usual one.
    const value = Number(clean.usdToInr);
    clean.usdToInr = Number.isFinite(value) && value >= 1 && value <= 1000 ? Math.round(value * 100) / 100 : defaults.DEFAULT_SETTINGS.usdToInr;
  }
  store.setSettings(clean);
  if ('hideFromCapture' in clean) applyCapturePrivacy();
  if ('openAtLogin' in clean && app.isPackaged) {
    app.setLoginItemSettings({ openAtLogin: Boolean(clean.openAtLogin) });
  }
  broadcastState();
  return publicState();
}

function sessionMarkdown(record) {
  const date = new Date(record.startedAt);
  const lines = [
    `# ${record.title || 'Untitled session'}`,
    '',
    `- Date: ${date.toLocaleString()}`,
    `- Length: ${formatClock(record.durationSec || 0)}`,
    record.modeName ? `- Mode: ${record.modeName}` : null,
    '',
  ].filter((l) => l !== null);
  if (record.summary) lines.push('## Summary', '', record.summary, '');
  if ((record.chat || []).length) {
    lines.push('## Questions asked during the call', '');
    for (const turn of record.chat) {
      lines.push(`**${turn.question || 'Assist'}**`, '', turn.text, '');
    }
  }
  lines.push('## Transcript', '');
  const names = { me: 'Me', them: 'Them', call: 'Call' };
  for (const line of record.transcript || []) {
    lines.push(`- [${formatClock(line.t)}] **${names[line.speaker] || 'Call'}:** ${line.text}`);
  }
  return `${lines.join('\n')}\n`;
}

// ---- usage -------------------------------------------------------------------
// What Koode has used of Claude and ElevenLabs on this Mac, shown under
// Settings › Usage (usage.js keeps the count, prices.js the prices).

let usage = null;

function usageState() {
  return {
    ...usage.summary(),
    prices: { asOf: PRICES_AS_OF, audioPerHour: ELEVENLABS_PER_HOUR, known: Object.keys(CLAUDE_PRICES) },
  };
}

function startUsage() {
  usage = new UsageLedger(path.join(store.baseDir, 'usage.json'), {
    onChange: () => {
      if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('usage', usageState());
    },
  });
  if (!usage.isNew) return null;
  // Counting starts with this run. What the diagnostics log still holds from
  // before is taken in once, so that the page does not open on zero: the log
  // itself and whatever was put aside from it, oldest first.
  //
  // This has to come before the first line of this run goes into the log.
  // Writing that line puts a long log aside (diag), over the one put aside
  // before it, and with that the older part would be gone unread.
  let names = [];
  try {
    names = fs.readdirSync(LOG_DIR).filter((name) => /^koode\.log(\.\d+)?$/.test(name));
  } catch { /* no log folder yet */ }
  const age = (name) => Number(name.split('.')[2] || 0);
  let text = '';
  for (const name of names.sort((a, b) => age(b) - age(a))) {
    try {
      text += `${fs.readFileSync(path.join(LOG_DIR, name), 'utf8')}\n`;
    } catch { /* gone, or not to be read */ }
  }
  const taken = usage.importLog(text, { model: store.getSettings().model });
  usage.flush();
  return taken.claude || taken.audio ? taken : null;
}

function meter(event) {
  if (!usage || !event) return;
  if (event.service === 'claude') usage.addClaude(event);
  else if (event.service === 'elevenlabs') usage.addAudio(event);
}

// ---- another Mac -------------------------------------------------------------
// Settings › Another Mac makes an installer: this app with the program inside
// it, and the keys, modes and settings chosen there (copy.js, preset.js).

const BUILD = (() => {
  if (!STANDALONE) return {};
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'build.json'), 'utf8'));
  } catch {
    return {};
  }
})();

// The app that is running: Koode.app/Contents/MacOS/Koode.
function runningBundle() {
  return path.resolve(process.execPath, '..', '..', '..');
}

function copyInfo() {
  const info = { available: false, reason: '', chip: chipName(process.arch), minMacOS: MIN_MACOS };
  if (!isMac) info.reason = 'Installers are made on a Mac.';
  else if (STANDALONE) info.reason = 'Installers are made on the Mac where Koode was set up.';
  else if (path.basename(runningBundle()) !== `${defaults.APP_NAME}.app`) info.reason = 'Open Koode with Start.command first. The installer is made from the built app.';
  else info.available = true;
  return info;
}

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { maxBuffer: 16 * 1024 * 1024, timeout: 15 * 60 * 1000, ...options }, (error, stdout, stderr) => {
      if (error) {
        error.stdout = String(stdout || '');
        error.stderr = String(stderr || '');
        reject(error);
      } else {
        resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
      }
    });
  });
}

let copyBusy = false;
let lastCopy = null;

async function makeCopy(options = {}) {
  const info = copyInfo();
  // The test driver stands in for the commands that only a Mac has.
  const test = process.env.KOODE_TEST_HOOK && options.test ? options.test : null;
  if (!info.available && !test) return { ok: false, message: info.reason };
  if (copyBusy) return { ok: false, message: 'An installer is already being made.' };
  if (engine.sessionSnapshot().state !== 'idle') {
    return { ok: false, message: 'Stop listening first. Making the installer keeps this Mac busy for about a minute.' };
  }

  const choice = ['mine', 'other', 'none'].includes(options.keys) ? options.keys : 'none';
  let keys = {};
  if (choice === 'mine') keys = store.getKeys();
  if (choice === 'other') {
    const given = options.otherKeys || {};
    keys = { anthropic: String(given.anthropic || '').trim(), elevenlabs: String(given.elevenlabs || '').trim() };
  }
  if (choice === 'mine' && !keys.anthropic && !keys.elevenlabs) return { ok: false, message: 'No keys are saved on this Mac yet.' };
  if (choice === 'other' && !keys.anthropic && !keys.elevenlabs) return { ok: false, message: 'Paste at least one key, or choose “No keys”.' };

  let target = test ? test.savePath : null;
  if (!target) {
    const result = await dialog.showSaveDialog(settingsWin || overlay, {
      title: 'Save the installer',
      defaultPath: path.join(app.getPath('desktop'), `${defaults.APP_NAME} Installer.dmg`),
      filters: [{ name: 'Disk image', extensions: ['dmg'] }],
    });
    if (result.canceled || !result.filePath) return { ok: false, canceled: true };
    target = result.filePath;
  }

  copyBusy = true;
  const started = Date.now();
  const modeIds = Array.isArray(options.modeIds) ? options.modeIds.map(String) : [];
  const tell = (step) => {
    if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('copy', { step });
  };
  diag('copy:start', { keys: choice, modes: modeIds.length });
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'koode-copy-'));
  try {
    const payload = buildPayload(store, { keys, modeIds });
    const made = await makeInstaller({
      root: ROOT,
      bundle: test ? test.bundle : runningBundle(),
      workDir,
      preset: sealPreset(payload),
      version: APP_VERSION,
      arch: process.arch,
      run: test ? test.run : run,
      onStep: tell,
    });
    // The image is made where nothing asks for permission and moved from
    // there to the place that was chosen in the save window.
    try {
      await fs.promises.copyFile(made.dmg, target);
    } catch (error) {
      const refused = new Error(`The installer could not be saved in that place (${(error && error.code) || 'not allowed'}). Choose another folder.`);
      refused.step = 'save';
      throw refused;
    }
    lastCopy = target;
    const summary = {
      keys: { anthropic: Boolean(payload.keys.anthropic), elevenlabs: Boolean(payload.keys.elevenlabs) },
      modes: payload.modes.length,
      files: payload.modes.reduce((sum, mode) => sum + mode.files.length, 0),
    };
    diag('copy:done', { ms: Date.now() - started, bytes: made.bytes, packages: made.packages, checked: made.report.checked, ...summary });
    return { ok: true, path: target, name: path.basename(target), bytes: made.bytes, ...summary };
  } catch (error) {
    const message = String((error && error.message) || error).slice(0, 300);
    diag('copy:error', { step: (error && error.step) || null, message });
    return { ok: false, step: (error && error.step) || null, message };
  } finally {
    // The working folder held a copy of the keys; it does not outlive the job.
    await fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => {});
    copyBusy = false;
  }
}

// A copy takes in what it was given, once (preset.js says what and when).
function readPreset() {
  const file = process.env.KOODE_PRESET;
  if (!file) return;
  try {
    const taken = takePreset(store, fs.readFileSync(file));
    if (taken) diag('preset:applied', taken);
  } catch (error) {
    diag('preset:error', { message: String((error && error.message) || error).slice(0, 200) });
  }
}

// ---- IPC ---------------------------------------------------------------------

function registerIpc() {
  const handle = (channel, fn) => ipcMain.handle(channel, (_event, ...args) => fn(...args));

  handle('state:get', () => ({ ...publicState(), engine: engine.getState() }));
  handle('settings:set', (patch) => updateSettings(patch));

  handle('keys:set', (patch) => {
    store.setKeys(patch || {});
    broadcastState();
    return store.hasKeys();
  });
  handle('keys:test', async (name) => {
    const keys = store.getKeys();
    try {
      if (name === 'anthropic') {
        if (!keys.anthropic) return { ok: false, message: 'No key saved yet.' };
        const model = store.getSettings().model;
        await testAnthropicKey({
          apiKey: keys.anthropic, model, onUsage: (used) => meter({ service: 'claude', kind: 'test', model, usage: used }),
        });
      } else {
        if (!keys.elevenlabs) return { ok: false, message: 'No key saved yet.' };
        await testElevenLabsKey({ apiKey: keys.elevenlabs });
      }
      return { ok: true, message: 'Key works.' };
    } catch (error) {
      return { ok: false, message: error.message };
    }
  });

  handle('modes:save', (mode) => {
    const saved = store.saveMode(mode || {});
    broadcastState();
    return saved;
  });
  handle('modes:delete', (id) => {
    const ok = store.deleteMode(id);
    broadcastState();
    return ok;
  });
  handle('modes:activate', (id) => {
    if (!store.getMode(id)) return false;
    store.setSettings({ activeModeId: id, focusFileId: null });
    broadcastState();
    return true;
  });
  handle('modes:focus', (fileId) => {
    store.setSettings({ focusFileId: fileId || null });
    broadcastState();
    return true;
  });
  handle('modes:addFiles', async (modeId, givenPaths) => {
    // Paths are chosen in the system file dialog; the test driver may pass them directly.
    let paths = process.env.KOODE_TEST_HOOK && Array.isArray(givenPaths) ? givenPaths : null;
    if (!paths) {
      const result = await dialog.showOpenDialog(settingsWin || overlay, {
        title: 'Add reference files',
        properties: ['openFile', 'multiSelections'],
        filters: [
          { name: 'Documents and text', extensions: SUPPORTED },
          { name: 'All files', extensions: ['*'] },
        ],
      });
      if (result.canceled) return { added: [], errors: [] };
      paths = result.filePaths;
    }
    const added = [];
    const errors = [];
    for (const filePath of paths) {
      try {
        const file = await extractFile(filePath);
        added.push(store.addModeFile(modeId, file));
      } catch (error) {
        errors.push(error.message);
      }
    }
    broadcastState();
    return { added, errors };
  });
  handle('modes:removeFile', (modeId, fileId) => {
    const ok = store.removeModeFile(modeId, fileId);
    broadcastState();
    return ok;
  });

  handle('ask', (payload) => {
    engine.ask(payload || {}).catch(() => {});
    return true;
  });
  handle('ask:cancel', () => engine.cancel());
  handle('chat:new', () => engine.newChat());
  handle('turn:screenshot', (id) => engine.getScreenshot(id));

  handle('session:start', async (options) => {
    diag('permissions', { when: 'listen', ...permissionStatus() });
    if (isMac) {
      const allowed = await systemPreferences.askForMediaAccess('microphone').catch(() => false);
      diag('permissions', { when: 'after-mic-ask', allowed, ...permissionStatus() });
      if (!allowed) {
        engine.send({
          type: 'notice',
          level: 'error',
          message: 'Koode cannot use the microphone. Allow it under System Settings › Privacy & Security › Microphone.',
          action: 'permission:mic',
        });
        return { ok: false, reason: 'no_mic' };
      }
    }
    return engine.startSession(options || {});
  });
  handle('session:pause', () => engine.pauseSession());
  handle('session:resume', () => engine.resumeSession());
  handle('session:stop', () => engine.stopSession());
  ipcMain.on('audio', (_event, source, chunk) => {
    if (source !== 'me' && source !== 'them') return;
    engine.onAudio(source, Buffer.from(chunk));
  });
  ipcMain.on('audio:system-unavailable', () => engine.systemAudioUnavailable());
  // Technical notes from the pages (audio set-up, levels). Kept small and flat.
  ipcMain.on('diag', (_event, name, data) => {
    const flat = {};
    if (data && typeof data === 'object') {
      for (const [key, value] of Object.entries(data).slice(0, 16)) {
        if (typeof value === 'string') flat[key] = value.slice(0, 200);
        else if (typeof value === 'number' || typeof value === 'boolean' || value === null) flat[key] = value;
        else {
          const json = JSON.stringify(value) || '';
          flat[key] = json.length <= 300 ? JSON.parse(json || 'null') : json.slice(0, 300);
        }
      }
    }
    diag(`ui:${String(name).slice(0, 40)}`, flat);
  });

  handle('history:list', (query) => store.listSessions(query || {}));
  handle('history:get', (id) => engine.healNotes(store.getSession(id)));
  handle('history:trash', (id) => store.trashSession(id));
  handle('history:summarise', (id) => engine.summarise(id));
  handle('history:export', async (id) => {
    const record = store.getSession(id);
    if (!record) return { ok: false };
    const safe = (record.title || 'session').replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 60) || 'session';
    const result = await dialog.showSaveDialog(overlay, {
      title: 'Export session',
      defaultPath: `${safe}.md`,
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    });
    if (result.canceled || !result.filePath) return { ok: false };
    fs.writeFileSync(result.filePath, sessionMarkdown(record), 'utf8');
    return { ok: true, path: result.filePath };
  });

  ipcMain.on('overlay:height', (_event, height, barHeight) => setOverlayHeight(Number(height) || MIN_H, Number(barHeight) || 0));
  // The pointer came onto the bar or a panel: take the mouse now. It left them:
  // look where it is.
  ipcMain.on('overlay:pointer', (_event, onSurface) => {
    if (onSurface) setPassing(false);
    else checkPointer();
  });
  ipcMain.on('overlay:drag', (_event, phase) => {
    if (phase === 'arm' || phase === 'start' || phase === 'move' || phase === 'end') dragBar(phase);
  });
  ipcMain.on('overlay:mini', (_event, on) => setMini(Boolean(on)));
  ipcMain.on('overlay:hide', () => hideOverlay());
  ipcMain.on('overlay:blur', () => {
    if (overlay && !overlay.isDestroyed()) overlay.blur();
  });
  ipcMain.on('settings:open', (_event, page) => openSettings(typeof page === 'string' ? page : 'general'));

  handle('shortcuts:set', ({ id, accel }) => {
    const known = defaults.SHORTCUTS.find((s) => s.id === id);
    if (!known) return publicState();
    const overrides = { ...(store.getSettings().shortcuts || {}) };
    if (accel === undefined) delete overrides[id]; // back to the default
    else overrides[id] = accel || ''; // '' clears the shortcut
    store.setSettings({ shortcuts: overrides });
    registerShortcuts();
    broadcastState();
    return publicState();
  });

  handle('clipboard:write', (text) => {
    clipboard.writeText(String(text || ''));
    return true;
  });
  handle('open:external', (url) => {
    if (typeof url === 'string' && /^https:\/\//i.test(url)) shell.openExternal(url);
    return true;
  });
  handle('permission:open', (kind) => {
    if (!isMac) return false;
    const pane = kind === 'mic' ? 'Privacy_Microphone' : 'Privacy_ScreenCapture';
    shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?${pane}`);
    return true;
  });
  handle('data:open', () => shell.openPath(store.baseDir));
  handle('log:show', () => {
    if (fs.existsSync(LOG_FILE)) shell.showItemInFolder(LOG_FILE);
    else shell.openPath(LOG_DIR);
    return true;
  });
  handle('usage:get', () => usageState());
  handle('usage:plan', async () => {
    const keys = store.getKeys();
    if (!keys.elevenlabs) return { ok: false, message: 'No ElevenLabs key saved yet.' };
    try {
      return { ok: true, plan: await readElevenLabsPlan({ apiKey: keys.elevenlabs }) };
    } catch (error) {
      return { ok: false, message: error.message };
    }
  });
  handle('copy:make', (options) => makeCopy(options || {}));
  handle('copy:reveal', () => {
    if (lastCopy && fs.existsSync(lastCopy)) shell.showItemInFolder(lastCopy);
    return Boolean(lastCopy);
  });
  handle('app:quit', () => app.quit());
}

// ---- lifecycle ---------------------------------------------------------------

app.on('second-instance', () => showOverlay());
app.on('activate', () => {
  // Dock icon clicked: bring the bar back unless a Koode window is already up.
  const settingsOpen = settingsWin && !settingsWin.isDestroyed() && settingsWin.isVisible();
  if (store && !overlayVisible() && !settingsOpen) showOverlay();
});
app.on('window-all-closed', () => { /* keep running in the menu bar */ });
app.on('before-quit', () => {
  quitting = true;
  if (engine && engine.session) engine._saveNow();
  if (usage) usage.flush();
});
app.on('will-quit', () => globalShortcut.unregisterAll());

app.whenReady().then(() => {
  const cipher = safeStorage.isEncryptionAvailable()
    ? { encrypt: (text) => safeStorage.encryptString(text), decrypt: (buffer) => safeStorage.decryptString(buffer) }
    : {};
  store = new Store(path.join(app.getPath('userData'), 'data'), cipher);
  // Before anything is written to the log; startUsage says why.
  const usedBefore = startUsage();
  readPreset();
  diag('app:start', {
    version: APP_VERSION,
    standalone: STANDALONE,
    electron: process.versions.electron,
    platform: process.platform,
    arch: process.arch,
    os: os.release(),
    packaged: app.isPackaged,
    keysEncrypted: Boolean(cipher.encrypt),
    keys: store.hasKeys(),
    keysLocked: store.keysLocked(),
    ...permissionStatus(),
  });
  if (usedBefore) diag('usage:import', usedBefore);

  engine = new Engine({
    store,
    streamMessage,
    SttStream,
    log: diag,
    meter,
    captureScreen: async () => {
      try {
        const shot = await captureScreen({
          windows: allWindows(),
          keepHidden: Boolean(store.getSettings().hideFromCapture),
        });
        diag('screenshot', { ok: true, width: shot.width, height: shot.height, bytes: Math.round(shot.data.length * 0.75) });
        return shot;
      } catch (error) {
        diag('screenshot', { ok: false, message: String((error && error.message) || error).slice(0, 200), ...permissionStatus() });
        throw error;
      }
    },
  });
  try {
    engine.healSavedNotes();
  } catch (error) {
    diag('summary:heal-error', { message: String((error && error.message) || error).slice(0, 200) });
  }
  engine.on('event', (event) => {
    if (overlay && !overlay.isDestroyed()) overlay.webContents.send('engine', event);
    if (event.type === 'session:state') refreshTray();
    if (event.type === 'notice') {
      diag('notice', { level: event.level, message: event.message, action: event.action || null });
      // A warning or an error is not left unseen behind the small icon.
      if (event.level === 'error' || event.level === 'warn') setMini(false);
    }
  });

  // Only Koode's own pages run here; they may use the microphone and screen audio.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(['media', 'display-capture', 'clipboard-sanitized-write'].includes(permission));
  });
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => (
    ['media', 'display-capture', 'clipboard-sanitized-write'].includes(permission)
  ));
  // getDisplayMedia() in the bar is answered here: the main screen plus the
  // computer's own sound ("loopback"), which is how the other side is heard.
  session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => {
    desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
      .then((sources) => {
        if (!sources.length) callback(null);
        else callback({ video: sources[0], audio: 'loopback' });
      })
      .catch(() => callback(null));
  });

  buildAppMenu();
  registerIpc();
  createOverlay();
  registerShortcuts();

  if (process.env.KOODE_TEST_HOOK) {
    // Test driver: gets the internals and exercises the app.
    require(process.env.KOODE_TEST_HOOK)({
      app, store, engine, openSettings, showOverlay, hideOverlay, runCommand, makeCopy, usage,
      getOverlay: () => overlay,
      getPlacement: () => ({ ...place, barAt: { ...barAt }, passing, watching: Boolean(pointerTimer), mini, miniAt: miniAt && { ...miniAt } }),
      getSettingsWindow: () => settingsWin,
      isQuitting: () => quitting,
    });
  }
});
