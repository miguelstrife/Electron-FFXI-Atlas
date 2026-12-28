'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createStore, createHunt, toPosition } = require('../src/treasure');

const RAW = {
  _meta: { source: 'test', lsbCommit: 'abc' },
  '174': {
    chest: [],
    coffer: [[103.708, -11.326, 208.367], [127.993, -11.318, 96.5]],
    keys: {
      chest: null,
      coffer: { name: 'Kuftal Coffer Key', itemId: 1051, droppedBy: [{ mob: 'Robber Crab' }], soldBy: [] },
    },
    levels: { chest: 0, coffer: 60 },
  },
  '147': {
    chest: [[1, 2, 3], 'garbage', [4, 5]],
    coffer: [[-10, 0, 20]],
    keys: { chest: { name: 'Beadeaux Chest Key', itemId: 1034 }, coffer: null },
    levels: { chest: 40, coffer: 60 },
  },
  '999': { chest: 'not-an-array' },
  '998': null,
};

test('store: unavailable for unusable input, never throws', () => {
  for (const bad of [null, undefined, 42, 'x', [], {}, { _meta: {} }]) {
    const store = createStore(bad);
    assert.equal(store.available, false);
    assert.deepEqual(store.zoneIds(), []);
    assert.equal(store.forZone(174), null);
    assert.deepEqual(store.pointsForZone(174), []);
  }
});

test('store: valid zones survive, malformed entries are skipped', () => {
  const store = createStore(RAW);
  assert.equal(store.available, true);
  assert.deepEqual(store.zoneIds().sort(), ['147', '174']);
  assert.equal(store.forZone(999), null);
  assert.equal(store.forZone(998), null);
  // The garbage points of zone 147 are dropped individually.
  assert.deepEqual(store.forZone(147).chest, [[1, 2, 3]]);
  assert.deepEqual(store.forZone(147).coffer, [[-10, 0, 20]]);
});

test('store: keys are sanitized and keep their drop data', () => {
  const store = createStore(RAW);
  const kuftal = store.forZone('174');
  assert.equal(kuftal.keys.chest, null);
  assert.equal(kuftal.keys.coffer.name, 'Kuftal Coffer Key');
  assert.equal(kuftal.keys.coffer.itemId, 1051);
  assert.equal(kuftal.keys.coffer.droppedBy.length, 1);
  assert.equal(kuftal.levels.coffer, 60);
  const beadeaux = store.forZone(147);
  assert.deepEqual(beadeaux.keys.chest.droppedBy, []);
  assert.deepEqual(beadeaux.keys.chest.soldBy, []);
});

test('store: pointsForZone flattens with stable type+index keys', () => {
  const store = createStore(RAW);
  const records = store.pointsForZone(174);
  assert.equal(records.length, 2);
  assert.deepEqual(records[0], { type: 'coffer', index: 0, point: [103.708, -11.326, 208.367] });
  assert.deepEqual(records[1], { type: 'coffer', index: 1, point: [127.993, -11.318, 96.5] });
});

test('toPosition: stored [x, height, z] becomes packet shape {x, y: z, z: height}', () => {
  assert.deepEqual(toPosition([10, 16, -30]), { x: 10, y: -30, z: 16 });
});

test('hunt: toggle, count per map, reset map, reset zone', () => {
  const hunt = createHunt();
  const records = [
    { type: 'coffer', index: 0 },
    { type: 'coffer', index: 1 },
    { type: 'chest', index: 0 },
  ];
  assert.equal(hunt.toggle(174, 2, 'coffer', 0), true);
  assert.equal(hunt.isChecked(174, 2, 'coffer', 0), true);
  // Same point on another map is a different mark (per-map state).
  assert.equal(hunt.isChecked(174, 1, 'coffer', 0), false);
  hunt.toggle(174, 2, 'chest', 0);
  assert.equal(hunt.countForMap(174, 2, records), 2);
  // Toggling again un-checks.
  assert.equal(hunt.toggle(174, 2, 'coffer', 0), false);
  assert.equal(hunt.countForMap(174, 2, records), 1);
  // Reset map clears only that map.
  hunt.toggle(174, 1, 'coffer', 0);
  hunt.resetMap(174, 2);
  assert.equal(hunt.countForMap(174, 2, records), 0);
  assert.equal(hunt.isChecked(174, 1, 'coffer', 0), true);
  // Reset zone clears the whole hunt in that zone only.
  hunt.toggle(147, 1, 'chest', 0);
  hunt.resetZone(174);
  assert.equal(hunt.isChecked(174, 1, 'coffer', 0), false);
  assert.equal(hunt.isChecked(147, 1, 'chest', 0), true);
  assert.equal(hunt.size(), 1);
});

test('hunt resets can be scoped to a single type', () => {
  const hunt = createHunt();
  hunt.toggle(200, 2, 'chest', 0);
  hunt.toggle(200, 2, 'coffer', 1);
  hunt.toggle(200, 3, 'chest', 0);
  hunt.resetMap(200, 2, 'chest');
  assert.equal(hunt.isChecked(200, 2, 'chest', 0), false);
  assert.equal(hunt.isChecked(200, 2, 'coffer', 1), true, 'coffer marks survive a chest reset');
  assert.equal(hunt.isChecked(200, 3, 'chest', 0), true, 'other maps survive');
  hunt.resetZone(200, 'coffer');
  assert.equal(hunt.isChecked(200, 2, 'coffer', 1), false);
  assert.equal(hunt.isChecked(200, 3, 'chest', 0), true, 'chest hunt survives a coffer reset');
});
