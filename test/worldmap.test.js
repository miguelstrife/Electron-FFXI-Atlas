'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createStore, sanitizeHotspot } = require('../src/worldmap');

const GOOD = {
  image: 'assets/world-map.png',
  hotspots: [
    { zoneId: 100, name: 'west ronfaure', x: 24, y: 31.5, w: 6, h: 5 },
    { zoneId: 245, name: 'lower jeuno', x: 48.75, y: 36.5, w: 3.5, h: 3 },
  ],
};

test('a well-formed world map yields an available store (issue #61)', () => {
  const store = createStore(GOOD);
  assert.equal(store.available, true);
  assert.equal(store.image, 'assets/world-map.png');
  assert.equal(store.hotspots.length, 2);
  assert.equal(store.forZone(100).name, 'west ronfaure');
  assert.equal(store.forZone(999), null);
});

test('unusable input yields an unavailable store, never a throw', () => {
  for (const raw of [null, undefined, 42, 'map', [], {}, { hotspots: [] }, { image: 'x.png' }]) {
    const store = createStore(raw);
    assert.equal(store.available, false);
    assert.deepEqual(store.hotspots, []);
  }
});

test('malformed hotspots are skipped individually; duplicates collapse', () => {
  const store = createStore({
    image: 'assets/world-map.png',
    hotspots: [
      { zoneId: 100, name: 'ok', x: 10, y: 10, w: 5, h: 5 },
      { zoneId: -3, name: 'bad id', x: 10, y: 10, w: 5, h: 5 },
      { zoneId: 101, name: 'zero width', x: 10, y: 10, w: 0, h: 5 },
      { zoneId: 102, name: 'off image', x: 120, y: 10, w: 5, h: 5 },
      { zoneId: 100, name: 'duplicate', x: 20, y: 20, w: 5, h: 5 },
      'garbage',
    ],
  });
  assert.equal(store.available, true);
  assert.equal(store.hotspots.length, 1);
  assert.equal(store.hotspots[0].zoneId, 100);
});

test('rectangles are clamped to the image edges instead of dropped', () => {
  const spot = sanitizeHotspot({ zoneId: 100, x: 97, y: -2, w: 9, h: 5 });
  assert.equal(spot.x, 97);
  assert.equal(spot.w, 3);
  assert.equal(spot.y, 0);
  assert.equal(spot.h, 5);
});

test('regions are sanitized: valid kept, malformed dropped, defaults applied', () => {
  const store = createStore({
    image: 'assets/world-map.png',
    hotspots: [{ zoneId: 100, name: 'ok', x: 10, y: 10, w: 5, h: 5 }],
    regions: [
      { name: 'Ronfaure', label: [34.5, 35.5], color: '#6ebe6e', polygon: [[25, 25], [40, 26], [39, 40]] },
      { name: 'NoLabel', polygon: [[0, 0], [10, 0], [10, 10]] },
      { name: 'BadColor', color: 'green', polygon: [[0, 0], [10, 0], [10, 10]] },
      { name: 'TooFewPoints', polygon: [[0, 0], [10, 10]] },
      { name: 'BadPoint', polygon: [[0, 0], [10, 0], ['x', 5]] },
      { name: '', polygon: [[0, 0], [10, 0], [10, 10]] },
      'garbage',
    ],
  });
  assert.equal(store.regions.length, 3);
  assert.equal(store.regions[0].name, 'Ronfaure');
  assert.deepEqual(store.regions[0].label, [34.5, 35.5]);
  // Missing label falls back to the polygon centroid.
  assert.deepEqual(store.regions[1].label, [20 / 3, 10 / 3]);
  // Invalid color falls back to the neutral grey.
  assert.equal(store.regions[2].color, '#888888');
});

test('a store without regions still works and reports none', () => {
  const store = createStore(GOOD);
  assert.deepEqual(store.regions, []);
});

test('a region can be made of several polygons (island chains)', () => {
  const store = createStore({
    image: 'assets/world-map.png',
    hotspots: [{ zoneId: 100, name: 'ok', x: 10, y: 10, w: 5, h: 5 }],
    regions: [
      {
        name: 'Tavnazian Archipelago',
        polygons: [
          [[10, 43], [16, 43], [15, 48]],
          [[5, 34], [10, 35], [8, 44]],
          [[0, 0], [1, 1]],
        ],
      },
    ],
  });
  assert.equal(store.regions.length, 1);
  // The malformed third piece is dropped; the two valid ones stay.
  assert.equal(store.regions[0].polygons.length, 2);
});
