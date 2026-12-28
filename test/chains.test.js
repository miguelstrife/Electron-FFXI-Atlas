'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createStore, expandTree } = require('../src/chains');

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

test('expandTree expands the whole route recursively', () => {
  const store = createStore({
    1: {
      Top: {
        steps: [
          { item: 'Seal B', from: { zoneId: 2, name: 'Mid' } },
          { item: 'Loose Item', from: { text: 'Crafted' } },
        ],
      },
    },
    2: {
      Mid: { steps: [{ item: 'Deep Item', from: { zoneId: 3, name: 'Leaf' } }] },
    },
    3: {
      Leaf: { steps: [{ item: 'Root Item', from: { text: 'Aura Pot (same zone)' } }] },
    },
  });
  const tree = expandTree(store, 1, 'Top');
  assert.equal(tree.name, 'Top');
  assert.equal(tree.steps[0].source.name, 'Mid');
  assert.equal(tree.steps[0].source.tree.name, 'Mid');
  const deep = tree.steps[0].source.tree.steps[0];
  assert.equal(deep.source.name, 'Leaf');
  assert.equal(deep.source.tree.steps[0].text, 'Aura Pot (same zone)');
  assert.equal(tree.steps[1].text, 'Crafted');
  assert.equal(tree.steps[1].source, null);
});

test('expandTree returns null without a chain and stops at cycles', () => {
  const store = createStore({
    1: {
      A: { steps: [{ item: 'X', from: { zoneId: 1, name: 'B' } }] },
      B: { steps: [{ item: 'Y', from: { zoneId: 1, name: 'A' } }] },
    },
  });
  assert.equal(expandTree(store, 1, 'Nobody'), null);
  const tree = expandTree(store, 1, 'A');
  const back = tree.steps[0].source.tree.steps[0].source;
  assert.equal(back.name, 'A');
  assert.equal(back.cycle, true);
  assert.equal(back.tree, null);
});
