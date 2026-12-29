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
      { name: 'Ronfaure', label: [34.5, 35.5], color: '#6ebe6e' },
      { name: 'BadColor', label: [10, 10], color: 'green' },
      { name: 'NoLabel', color: '#123456' },
      { name: 'BadLabel', label: [140, 10] },
      { name: '', label: [1, 1] },
      'garbage',
    ],
  });
  assert.equal(store.regions.length, 3);
  assert.equal(store.regions[0].name, 'Ronfaure');
  assert.deepEqual(store.regions[0].label, [34.5, 35.5]);
  // Invalid color falls back to the neutral grey.
  assert.equal(store.regions[1].color, '#888888');
  // An out-of-range label is clamped to the image edge, not dropped.
  assert.deepEqual(store.regions[2].label, [100, 10]);
  assert.equal(store.regionColor('Ronfaure'), '#6ebe6e');
  assert.equal(store.regionColor('Nowhere'), null);
});

test('hotspots keep their region name; a store without regions still works', () => {
  const store = createStore({
    image: 'assets/world-map.png',
    hotspots: [
      { zoneId: 100, name: 'a', region: 'Ronfaure', x: 10, y: 10, w: 5, h: 5 },
      { zoneId: 101, name: 'b', x: 20, y: 20, w: 5, h: 5 },
    ],
  });
  assert.equal(store.forZone(100).region, 'Ronfaure');
  assert.equal(store.forZone(101).region, null);
  assert.deepEqual(store.regions, []);
  assert.deepEqual(createStore(GOOD).regions, []);
});

test('nations are sanitized: valid kept, bad flag or capital dropped (issue #61)', () => {
  const store = createStore({
    image: 'assets/world-map.png',
    hotspots: [{ zoneId: 100, name: 'a', x: 10, y: 10, w: 5, h: 5 }],
    nations: [
      { name: "Kingdom of San d'Oria", capital: [34.5, 31.7], flag: 'assets/flags/san-doria.png' },
      { name: 'Outside flags dir', capital: [10, 10], flag: 'assets/world-map.png' },
      { name: 'No capital', flag: 'assets/flags/x.png' },
      { name: '', capital: [1, 1], flag: 'assets/flags/x.png' },
      'garbage',
    ],
  });
  assert.equal(store.nations.length, 1);
  assert.equal(store.nations[0].name, "Kingdom of San d'Oria");
  assert.deepEqual(store.nations[0].capital, [34.5, 31.7]);
  assert.deepEqual(createStore(GOOD).nations, []);
});
