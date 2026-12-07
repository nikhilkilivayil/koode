'use strict';

// Which way panels open from the bar, and how tall they may get.
//
// Panels (answers, transcript, History) normally open under the bar. With the
// bar low on the screen they would run off the bottom edge, where nobody can
// read them. So where the bar is decides two things: whether panels open under
// it or over it, and how much room they have on that side.
//
// All numbers are screen points. `pad` is the clear margin of the window around
// the bar; under the bar the window may hang over the screen edge by that much
// without hiding anything.

// The least room a panel is given, even on a screen too small for it.
const MIN_ROOM = 170;

// Space under a bar whose box starts at `y`, down to the bottom of the screen.
function roomUnder({ y, barHeight, pad, screenBottom, most }) {
  const free = Math.floor(screenBottom - (y + barHeight) + pad);
  return Math.max(0, Math.min(most, free));
}

// Space over the bar, up to `screenTop` (the lower edge of the menu bar). The
// window stays clear of the menu bar, so its margin is not counted here.
function roomOver({ y, screenTop, most }) {
  return Math.max(0, Math.min(most, Math.floor(y - screenTop)));
}

// Panels open under the bar unless the tallest panel would not fit there and
// there is more space over the bar than under it.
function placeBar({ y, barHeight, pad, screenTop, screenBottom, most, least = MIN_ROOM }) {
  const under = roomUnder({ y, barHeight, pad, screenBottom, most });
  const over = roomOver({ y, screenTop, most });
  const up = under < most && over > under;
  return { up, room: Math.max(least, up ? over : under) };
}

// With panels over the bar the window is taller than what it shows: the page
// hangs from its bottom edge and is `shown` tall, clear margin included. True
// when the pointer is over the part of the window that shows nothing. There
// the mouse has to go through to whatever is behind the window.
//
// A strip of `runway` points above the page stays with the window. The window
// is told to take the mouse again a moment after the pointer arrives, and a
// pointer coming down onto the bar crosses this strip first, so the window is
// ready before the pointer is on the bar.
const RUNWAY = 28;

function overNothing({ pointer, win, shown, runway = RUNWAY }) {
  const inWindow = pointer.x >= win.x && pointer.x < win.x + win.width
    && pointer.y >= win.y && pointer.y < win.y + win.height;
  return inWindow && pointer.y < win.y + win.height - shown - runway;
}

// Where the small icon goes the first time the bar is tucked away: at the right
// edge of the bar's screen, level with the bar. `size` is the icon's window,
// clear margin included, so the window may hang over the edge by `pad`; `gap`
// is what stays between the icon itself and the edge of the screen.
function miniSpot({ barY, barHeight, size, pad, area, gap = 8 }) {
  const x = area.x + area.width - size + pad - gap;
  const y = Math.round(barY + (barHeight - size) / 2);
  return { x, y: Math.max(area.y, Math.min(y, area.y + area.height - size + pad)) };
}

module.exports = { MIN_ROOM, RUNWAY, roomUnder, roomOver, placeBar, overNothing, miniSpot };
