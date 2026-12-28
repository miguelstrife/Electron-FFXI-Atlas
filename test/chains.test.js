'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createStore, routePlan, parseTextSource } = require('../src/chains');

const SKY = {
  130: {
    Genbu: {
      steps: [
        { item: 'Gem of the North', itemId: 1424, from: { zoneId: 177, name: 'Zipacna' } },
        { item: 'Winterstone', itemId: 1425, from: { zoneId: 178, name: 'Olla Grande' } },
      ],
    },
  },
  178: {
    'Olla Grande': {
      steps: [
        { item: "Flask of Ro'Maeve Spring Water", itemId: 1195, from: { text: 'Aura Pot (same zone)' } },
      ],
    },
  },
};

test('store looks chains up by zone and name', () => {
  const store = createStore(SKY);
  assert.equal(store.available, true);
  const genbu = store.forNm(130, 'Genbu');
  assert.equal(genbu.steps.length, 2);
  assert.deepEqual(genbu.steps[0].from, { zoneId: 177, name: 'Zipacna' });
  assert.equal(store.forNm('130', 'Genbu').steps[1].item, 'Winterstone'); // string zone ids work
  assert.equal(store.forNm(178, 'Olla Grande').steps[0].from.text, 'Aura Pot (same zone)');
  assert.equal(store.forNm(130, 'Kirin'), null);
  assert.equal(store.forNm(999, 'Genbu'), null);
});

test('unusable input yields an unavailable store, never a throw', () => {
  for (const bad of [null, undefined, 42, 'nope', [], { 130: 'x' }]) {
    const store = createStore(bad);
    assert.equal(store.available, false);
    assert.equal(store.forNm(130, 'Genbu'), null);
  }
});

test('malformed steps are dropped; a chain of only bad steps disappears', () => {
  const store = createStore({
    1: {
      Good: {
        steps: [
          { item: 'Real Item', from: { zoneId: 2, name: 'Source NM' } },
          { item: '', from: { zoneId: 2, name: 'Source NM' } },
          { item: 'No Source' },
          { item: 'Bad Ref', from: { zoneId: 'x', name: 'Source NM' } },
          'junk',
        ],
      },
      Hopeless: { steps: [{ item: 'No Source' }] },
      Empty: { steps: [] },
      NotAChain: { nope: true },
    },
  });
  assert.deepEqual(store.forNm(1, 'Good').steps.map((s) => s.item), ['Real Item']);
  assert.equal(store.forNm(1, 'Hopeless'), null);
  assert.equal(store.forNm(1, 'Empty'), null);
  assert.equal(store.forNm(1, 'NotAChain'), null);
});

test('itemId is kept only when a positive number', () => {
  const store = createStore({
    1: {
      A: { steps: [{ item: 'X', itemId: 1424, from: { text: 'somewhere' } }] },
      B: { steps: [{ item: 'Y', itemId: 'soon', from: { text: 'somewhere' } }] },
    },
  });
  assert.equal(store.forNm(1, 'A').steps[0].itemId, 1424);
  assert.equal(store.forNm(1, 'B').steps[0].itemId, null);
});

test('routePlan assembles the whole route into stages, farm-first', () => {
  const store = createStore({
    178: {
      Kirin: {
        steps: [
          { item: 'Seal of Genbu', from: { zoneId: 130, name: 'Genbu' } },
        ],
      },
      'Olla Grande': {
        steps: [
          { item: "Flask of Ro'Maeve Spring Water", from: { text: 'Aura Pot (same zone)' } },
        ],
      },
    },
    130: {
      Genbu: {
        steps: [
          { item: 'Gem of the North', itemId: 1424, from: { zoneId: 177, name: 'Zipacna' } },
          { item: 'Winterstone', itemId: 1425, from: { zoneId: 178, name: 'Olla Grande' } },
        ],
      },
    },
  });
  const plan = routePlan(store, 178, 'Kirin');
  assert.equal(plan.totalMobs, 5); // Kirin, Genbu, Zipacna, Olla Grande, Aura Pot
  assert.equal(plan.zoneCount, 3);
  const names = plan.stages.map((stage) => stage.map((n) => n.name));
  assert.deepEqual(names, [['Aura Pot', 'Zipacna'], ['Olla Grande'], ['Genbu'], ['Kirin']]);
  const genbu = plan.stages[2][0];
  assert.deepEqual(genbu.needs, ['Gem of the North', 'Winterstone']);
  assert.deepEqual(genbu.drops, ['Seal of Genbu']);
  const auraPot = plan.stages[0][0];
  assert.equal(auraPot.isMob, true);
  assert.deepEqual(auraPot.drops, ["Flask of Ro'Maeve Spring Water"]);
  assert.equal(plan.stages[3][0].isTarget, true);
});

test('routePlan returns null without a chain and survives cycles', () => {
  const store = createStore({
    1: {
      A: { steps: [{ item: 'X', from: { zoneId: 1, name: 'B' } }] },
      B: { steps: [{ item: 'Y', from: { zoneId: 1, name: 'A' } }] },
      Solo: { steps: [{ item: 'Z', from: { text: 'No mob drop in the server data (quest, craft or vendor)' } }] },
    },
  });
  assert.equal(routePlan(store, 1, 'Nobody'), null);
  const cyclic = routePlan(store, 1, 'A');
  assert.equal(cyclic.totalMobs, 2);
  const solo = routePlan(store, 1, 'Solo');
  assert.equal(solo.totalMobs, 1); // the no-drop text makes no pseudo-node
  assert.deepEqual(solo.stages.map((s) => s.map((n) => n.name)), [['Solo']]);
});

test('parseTextSource reads generated and curated source texts', () => {
  assert.deepEqual(
    parseTextSource('Dropped by Antican Antesignanus (regular mob, quicksand caves)'),
    { name: 'Antican Antesignanus', zoneLabel: 'quicksand caves' }
  );
  assert.deepEqual(parseTextSource('Aura Pot (same zone)'), { name: 'Aura Pot', zoneLabel: null });
  assert.equal(parseTextSource('No mob drop in the server data (quest, craft or vendor)'), null);
});
