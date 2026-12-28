'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { validateZones, validateChains, chainRefWarnings } = require('../scripts/validate-data');

const validZone = {
  mapName: 'example_zone',
  maps: [
    {
      mapId: 1,
      scale: 0.1,
      offsetX: 128,
      offsetY: 128,
      ranges: [{ x1: -100, y1: -100, z1: -100, x2: 100, y2: 100, z2: 100 }],
    },
  ],
};

test('validateChains accepts the Sky shape and reports bad steps', () => {
  const good = {
    130: { Genbu: { steps: [{ item: 'Gem of the North', itemId: 1424, from: { zoneId: 177, name: 'Zipacna' } }] } },
    178: { 'Olla Grande': { steps: [{ item: 'Flask', from: { text: 'Aura Pot (same zone)' } }] } },
  };
  assert.deepEqual(validateChains(good), []);
  const bad = { 130: { Genbu: { steps: [{ item: 'Gem of the North' }] } } };
  assert.ok(validateChains(bad).some((e) => /source/.test(e)));
  assert.ok(validateChains({ 130: { Genbu: { steps: [] } } }).length > 0);
  assert.ok(validateChains(null).length > 0);
});

test('chainRefWarnings flags references to NMs that do not exist', () => {
  const nms = { 130: { nms: [{ name: 'Genbu' }] }, 177: { nms: [{ name: 'Zipacna' }] } };
  const chains = {
    130: {
      Genbu: { steps: [{ item: 'Gem of the North', from: { zoneId: 177, name: 'Zipacna' } }] },
      Ghost: { steps: [{ item: 'Nothing', from: { zoneId: 177, name: 'Nobody' } }] },
    },
  };
  const warnings = chainRefWarnings(chains, nms);
  assert.ok(warnings.some((w) => /Ghost has a chain but no NM record/.test(w)));
  assert.ok(warnings.some((w) => /unknown NM Nobody/.test(w)));
  assert.equal(chainRefWarnings({ 130: { Genbu: chains[130].Genbu } }, nms).length, 0);
});

test('the real zonesWithMaps.json passes validation', () => {
  const file = path.join(__dirname, '..', 'data', 'zonesWithMaps.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf-8'));
  assert.deepEqual(validateZones(data), []);
});

test('a well-formed zone passes', () => {
  assert.deepEqual(validateZones({ 1: validZone }), []);
});

test('missing mapName is reported', () => {
  const bad = { 1: { maps: validZone.maps } };
  const errors = validateZones(bad);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /mapName/);
});

test('non-numeric scale is reported', () => {
  const bad = JSON.parse(JSON.stringify({ 1: validZone }));
  bad['1'].maps[0].scale = 'wide';
  const errors = validateZones(bad);
  assert.ok(errors.some((e) => /scale/.test(e)));
});

test('inverted range is reported', () => {
  const bad = JSON.parse(JSON.stringify({ 1: validZone }));
  bad['1'].maps[0].ranges[0].x1 = 500; // x1 >= x2
  const errors = validateZones(bad);
  assert.ok(errors.some((e) => /x1 < x2/.test(e)));
});

test('empty maps array is allowed (zone without a map)', () => {
  assert.deepEqual(validateZones({ 1: { mapName: 'x', maps: [] } }), []);
});

test('empty ranges array is allowed (map without range restriction)', () => {
  const zone = JSON.parse(JSON.stringify({ 1: validZone }));
  zone['1'].maps[0].ranges = [];
  assert.deepEqual(validateZones(zone), []);
});

test('non-array maps is reported', () => {
  const errors = validateZones({ 1: { mapName: 'x', maps: {} } });
  assert.ok(errors.some((e) => /maps/.test(e)));
});

test('non-object root is reported', () => {
  assert.ok(validateZones([1, 2, 3]).length > 0);
  assert.ok(validateZones(null).length > 0);
});
