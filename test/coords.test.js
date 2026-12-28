'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { gameToPixels, pixelsToGame, gridLinePositions, panToCenter } = require('../src/coords');

// The formula the renderer used before issue #11: a flat x4 with no
// regard for the texture size. Issue #11 made the factor relative to
// the texture width but assumed a 512-unit reference space, which
// halved every position on the 1024px maps the app is actually used
// with. The calibration check in issue #44 (LandSandBoat NPCs vs BG
// Wiki grid cells and drawn map features) proved the flat x4 was the
// correct one for 1024px textures — i.e. the data's reference space
// is 256 units, and the factor is textureWidth / 256.
function oldGameToPixels(x, y, map) {
  const posX = 2 * (map.offsetX + map.scale * x);
  const posY = 2 * (map.offsetY - map.scale * y);
  return { x: posX * 2, y: posY * 2 };
}

const maps = [
  { scale: 0.1, offsetX: 128, offsetY: 128 },   // phanauet_channel
  { scale: 3.2, offsetX: 128, offsetY: 128 },   // manaclipper
  { scale: 0.2, offsetX: 36, offsetY: 20 },     // nyzul_isle map 1
  { scale: 0.025, offsetX: 100, offsetY: 340 }, // arbitrary fractional case
];

const points = [
  { x: 0, y: 0 },
  { x: 100.5, y: -42.25 },
  { x: -1280, y: 1280 },
  { x: 7.75, y: 999.1 },
];

test('with a 1024px texture the result is identical to the old x4 formula', () => {
  for (const map of maps) {
    for (const p of points) {
      assert.deepEqual(gameToPixels(p.x, p.y, map, 1024), oldGameToPixels(p.x, p.y, map));
    }
  }
});

test('with a 1024px texture every result is exactly half of the 2048px one', () => {
  for (const map of maps) {
    for (const p of points) {
      const full = gameToPixels(p.x, p.y, map, 2048);
      const half = gameToPixels(p.x, p.y, map, 1024);
      assert.equal(half.x, full.x / 2);
      assert.equal(half.y, full.y / 2);
    }
  }
});

test('pixelsToGame is the inverse of gameToPixels', () => {
  for (const map of maps) {
    for (const p of points) {
      const px = gameToPixels(p.x, p.y, map, 2048);
      const back = pixelsToGame(px.x, px.y, map, 2048);
      assert.ok(Math.abs(back.x - p.x) < 1e-9, `x roundtrip: ${back.x} vs ${p.x}`);
      assert.ok(Math.abs(back.y - p.y) < 1e-9, `y roundtrip: ${back.y} vs ${p.y}`);
    }
  }
});

test('invalid input falls back safely', () => {
  assert.deepEqual(gameToPixels(1, 2, undefined, 2048), { x: 0, y: 0 });
  assert.deepEqual(gameToPixels(1, 2, { scale: 1 }, 2048), { x: 0, y: 0 });
  assert.equal(pixelsToGame(1, 2, { scale: 0, offsetX: 0, offsetY: 0 }, 2048), null);
  assert.equal(pixelsToGame(1, 2, maps[0], 0), null);
});

test('panToCenter centers the point exactly at the given scale', () => {
  const baseOffset = { x: 40, y: 20 }; // base fit position of the container
  const viewport = { width: 1024, height: 768 };
  const point = { x: 700, y: 300 };    // player position, container-local px

  // Base fit 0.5 with a user zoom of 3 -> total scale 1.5.
  const totalScale = 0.5 * 3;
  const pan = panToCenter(point, baseOffset, totalScale, viewport);
  // screen = base + pan + local * scale must be the viewport center.
  assert.equal(baseOffset.x + pan.x + point.x * totalScale, viewport.width / 2);
  assert.equal(baseOffset.y + pan.y + point.y * totalScale, viewport.height / 2);

  // The scale is an input, not something the function picks: the same
  // point at zoom 1 (total scale 0.5) needs a different pan, and that
  // pan also centers exactly at that scale.
  const panZoom1 = panToCenter(point, baseOffset, 0.5, viewport);
  assert.notDeepEqual(panZoom1, pan);
  assert.equal(baseOffset.x + panZoom1.x + point.x * 0.5, viewport.width / 2);
  assert.equal(baseOffset.y + panZoom1.y + point.y * 0.5, viewport.height / 2);
});

test('panToCenter rejects invalid input', () => {
  const base = { x: 0, y: 0 };
  const view = { width: 100, height: 100 };
  assert.equal(panToCenter(null, base, 1, view), null);
  assert.equal(panToCenter({ x: 0, y: 0 }, base, 0, view), null);
  assert.equal(panToCenter({ x: 0, y: 0 }, base, -1, view), null);
  assert.equal(panToCenter({ x: 0, y: 0 }, base, 1, { width: 0, height: 100 }), null);
  assert.equal(panToCenter({ x: NaN, y: 0 }, base, 1, view), null);
});

test('grid lines are spaced by the game-coordinate step', () => {
  const map = maps[0]; // scale 0.1 -> 10 game units = 1 reference unit = 8px @2048
  const grid = gridLinePositions(map, 2048, 2048, 10);
  assert.ok(grid.vertical.length > 1);
  assert.ok(grid.horizontal.length > 1);
  for (let i = 1; i < grid.vertical.length; i++) {
    assert.equal(grid.vertical[i].game - grid.vertical[i - 1].game, 10);
    assert.ok(Math.abs(grid.vertical[i].px - grid.vertical[i - 1].px - 8) < 1e-9);
  }
  // Every line must agree with gameToPixels.
  for (const line of grid.vertical) {
    assert.equal(line.px, gameToPixels(line.game, 0, map, 2048).x);
  }
  for (const line of grid.horizontal) {
    assert.equal(line.py, gameToPixels(0, line.game, map, 2048).y);
  }
});
