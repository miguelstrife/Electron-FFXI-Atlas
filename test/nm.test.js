'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createStore, nmAnchor, toPosition } = require('../src/nm');

const RAW = {
  _meta: { description: 'fixture' },
  103: {
    nms: [
      {
        name: 'Valkurm Emperor', species: 'fly', level: [29, 30], kind: 'lottery',
        placeholders: ['Damselfly'], drops: ['Empress Hairpin'],
        spawns: [{ area: { poly: [[0, 0], [10, 0], [10, 10]], center: [5, -1, 5] } }],
        grid: '(E/F-8/9)', confidence: 'lsb',
      },
      {
        name: 'Golden Bat', species: 'bat', level: [26, 27], kind: 'lottery',
        placeholders: ['Giant Bat'], drops: [],
        spawns: [{ point: [100, 2, -50] }, { point: [200, 2, -80] }],
        grid: null, confidence: 'lsb',
      },
      { name: '', spawns: [] }, // dropped: no name
      { name: 'Broken', spawns: [{ point: ['x', 1, 2] }, { area: { poly: [[0, 0]], center: [0, 0, 0] } }] },
    ],
  },
  174: { nms: [{ name: 'Guivre', species: 'wyvern', level: [84, 84], kind: null, spawns: [{ point: [119, 0, 38] }] }] },
  bogus: { nms: [{ name: 'Nope' }] },
};

test('store sanitizes records and skips malformed input', () => {
  const store = createStore(RAW);
  assert.equal(store.available, true);
  const valkurm = store.forZone(103);
  assert.equal(valkurm.length, 3); // empty-name record dropped
  const broken = valkurm.find((n) => n.name === 'Broken');
  assert.equal(broken.spawns.length, 0); // both malformed spawns skipped
  assert.deepEqual(store.forZone(999), []);
  assert.equal(createStore(null).available, false);
  assert.equal(createStore('junk').available, false);
});

test('store keeps a sane event name and drops malformed ones', () => {
  const store = createStore({
    '130': {
      nms: [
        { name: 'Kirin', species: 'legendary_manticore', level: [119, 119], event: 'Strange Happenings', spawns: [{ point: [-1, -40, -364] }] },
        { name: 'Bad Event', event: 42, spawns: [] },
        { name: 'Empty Event', event: '   ', spawns: [] },
      ],
    },
  });
  const kirin = store.forZone(130).find((n) => n.name === 'Kirin');
  assert.equal(kirin.event, 'Strange Happenings');
  assert.equal(store.forZone(130).find((n) => n.name === 'Bad Event').event, null);
  assert.equal(store.forZone(130).find((n) => n.name === 'Empty Event').event, null);
});

test('search matches across zones, prefix first', () => {
  const store = createStore(RAW);
  const hits = store.search('valkurm');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].zoneId, 103);
  assert.equal(store.search('a').length, 0); // too short
  const bat = store.search('bat');
  assert.equal(bat[0].nm.name, 'Golden Bat');
  assert.equal(store.search('zzz').length, 0);
});

test('anchors and position conversion', () => {
  const store = createStore(RAW);
  const emp = store.forZone(103)[0];
  assert.deepEqual(nmAnchor(emp), [5, -1, 5]);
  const guivre = store.forZone(174)[0];
  assert.deepEqual(nmAnchor(guivre), [119, 0, 38]);
  assert.deepEqual(toPosition([119, 0, 38]), { x: 119, y: 38, z: 0 });
});
