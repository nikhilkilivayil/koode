'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { MIN_ROOM, RUNWAY, roomUnder, roomOver, placeBar, overNothing, miniSpot } = require('../src/main/placement');

// The bar's box is 84 high with a 14 clear margin; a panel gets 596 at most.
const bar = { barHeight: 84, pad: 14, most: 596 };
// A 1372 x 891 screen with a 25-high menu bar.
const screen = { screenTop: 25, screenBottom: 891 };

test('room under and over the bar is the space left on the screen, up to the tallest panel', () => {
  assert.equal(roomUnder({ ...bar, y: 10, screenBottom: 1080 }), 596, 'more space than a panel needs');
  assert.equal(roomUnder({ ...bar, y: 648, screenBottom: 891 }), 173, '891 - (648 + 84) + 14');
  assert.equal(roomUnder({ ...bar, y: 900, screenBottom: 891 }), 0, 'never negative');
  assert.equal(roomOver({ y: 648, screenTop: 25, most: 596 }), 596);
  assert.equal(roomOver({ y: 300, screenTop: 25, most: 596 }), 275, 'stays clear of the menu bar');
  assert.equal(roomOver({ y: 10, screenTop: 25, most: 596 }), 0);
});

test('panels open under the bar when the tallest one fits there', () => {
  assert.deepEqual(placeBar({ ...bar, ...screen, y: 35 }), { up: false, room: 596 });
  // 891 - (211 + 84) + 14 = 610: still fits.
  assert.deepEqual(placeBar({ ...bar, ...screen, y: 211 }), { up: false, room: 596 });
});

test('panels open over a bar that sits low, with the room there is above it', () => {
  // Under: 173. Over: 623, capped at the tallest panel.
  assert.deepEqual(placeBar({ ...bar, ...screen, y: 648 }), { up: true, room: 596 });
  // At the very bottom of the screen nothing fits under the bar at all.
  assert.deepEqual(placeBar({ ...bar, ...screen, y: 800 }), { up: true, room: 596 });
});

test('in the middle of the screen the side with more space wins', () => {
  // Under: 891 - (300 + 84) + 14 = 521. Over: 275.
  assert.deepEqual(placeBar({ ...bar, ...screen, y: 300 }), { up: false, room: 521 });
  // Under: 891 - (450 + 84) + 14 = 371. Over: 425.
  assert.deepEqual(placeBar({ ...bar, ...screen, y: 450 }), { up: true, room: 425 });
});

test('a screen too small for any panel still gets the least room', () => {
  const tiny = placeBar({ ...bar, y: 100, screenTop: 25, screenBottom: 300 });
  assert.deepEqual(tiny, { up: false, room: MIN_ROOM });
});

test('over the clear part of a tall window the mouse goes through; near the bar or a panel it does not', () => {
  // Window 788 x 680 at (100, 50): it ends at y 730. The page shows the bar
  // only (84 high), so the page starts at y 646 and the bar is at y 660 to 716.
  const win = { x: 100, y: 50, width: 788, height: 680 };
  const at = (x, y, shown = 84) => overNothing({ pointer: { x, y }, win, shown });
  assert.equal(at(400, 300), true, 'far above the bar');
  assert.equal(at(400, 646 - RUNWAY - 1), true, 'just above the strip kept for the pointer to arrive');
  assert.equal(at(400, 646 - RUNWAY), false, 'inside that strip');
  assert.equal(at(400, 650), false, 'in the clear margin just above the bar');
  assert.equal(at(400, 690), false, 'on the bar');
  assert.equal(at(400, 725), false, 'in the margin under the bar');
  assert.equal(at(50, 300), false, 'left of the window');
  assert.equal(at(400, 20), false, 'above the window');
  assert.equal(at(400, 731), false, 'under the window');
  // A panel 300 high is open over the bar: the page is 84 + 8 + 300 = 392 tall.
  assert.equal(at(400, 200, 392), true, 'well above the panel');
  assert.equal(at(400, 400, 392), false, 'on the panel');
});

test('the small icon first goes to the right edge of the screen, level with the bar', () => {
  // A 1512 x 949 work area under a 33-high menu bar; the icon's window is 76
  // with a 14 clear margin, so the icon itself is 48 wide.
  const area = { x: 0, y: 33, width: 1512, height: 949 };
  const spot = miniSpot({ barY: 671, barHeight: 86, size: 76, pad: 14, area });
  assert.equal(spot.x + 76 - 14, 1512 - 8, 'the icon ends 8 from the edge');
  assert.equal(spot.y, 676, 'centred on the bar: 671 + (86 - 76) / 2');
  // A bar at the very top or bottom still leaves the icon on the screen.
  assert.equal(miniSpot({ barY: 10, barHeight: 86, size: 76, pad: 14, area }).y, 33);
  assert.equal(miniSpot({ barY: 980, barHeight: 86, size: 76, pad: 14, area }).y, 33 + 949 - 76 + 14);
  // On a second screen to the right, the icon goes to that screen's edge.
  const second = { x: 1512, y: 0, width: 1920, height: 1080 };
  assert.equal(miniSpot({ barY: 400, barHeight: 86, size: 76, pad: 14, area: second }).x, 1512 + 1920 - 76 + 14 - 8);
});
