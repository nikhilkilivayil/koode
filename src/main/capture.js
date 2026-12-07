'use strict';

// Screenshot of the display the pointer is on, sized for the model.

const { desktopCapturer, screen, systemPreferences } = require('electron');

const MAX_EDGE = 1568;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function permissionError() {
  const error = new Error(
    'Koode cannot see the screen yet. Allow it under System Settings › Privacy & Security › Screen & System Audio Recording, then ask again.',
  );
  error.action = 'permission:screen';
  return error;
}

// windows: Koode's own windows, kept out of the picture.
// keepHidden: whether those windows should stay hidden from capture afterwards.
async function captureScreen({ windows = [], keepHidden = false } = {}) {
  if (process.platform === 'darwin') {
    const status = systemPreferences.getMediaAccessStatus('screen');
    if (status === 'denied' || status === 'restricted') throw permissionError();
  }
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const scale = display.scaleFactor || 1;
  const pixelW = display.size.width * scale;
  const pixelH = display.size.height * scale;
  const ratio = Math.min(1, MAX_EDGE / Math.max(pixelW, pixelH));
  const thumbnailSize = { width: Math.round(pixelW * ratio), height: Math.round(pixelH * ratio) };

  const live = windows.filter((w) => w && !w.isDestroyed());
  if (!keepHidden) {
    for (const win of live) win.setContentProtection(true);
    await wait(70);
  }
  try {
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize });
    const source = sources.find((s) => s.display_id === String(display.id)) || sources[0];
    if (!source || source.thumbnail.isEmpty()) throw permissionError();
    const jpeg = source.thumbnail.toJPEG(80);
    const size = source.thumbnail.getSize();
    return { data: jpeg.toString('base64'), mediaType: 'image/jpeg', width: size.width, height: size.height };
  } finally {
    if (!keepHidden) {
      for (const win of live) if (!win.isDestroyed()) win.setContentProtection(false);
    }
  }
}

module.exports = { captureScreen };
