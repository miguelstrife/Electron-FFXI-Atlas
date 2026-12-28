'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseItemEnum, itemDisplayName, extractTradeItems, extractPops, tradeBlocks, buildSteps,
} = require('../scripts/extract-chains');

const ID_TO_CONST = new Map([[1872, 'GHRAH_M_CHIP'], [1186, 'BOMB_QUEEN_CORE'], [1187, 'BOMB_QUEEN_FRAGMENT']]);

test('parseItemEnum reads const = id lines', () => {
  const map = parseItemEnum('  GEM_OF_THE_NORTH = 1424,\n  WINTERSTONE      = 1425,\n');
  assert.equal(map.get('GEM_OF_THE_NORTH'), 1424);
  assert.equal(map.get('WINTERSTONE'), 1425);
});

test('itemDisplayName title-cases and lowers small words', () => {
  assert.equal(itemDisplayName('GEM_OF_THE_NORTH'), 'Gem of the North');
  assert.equal(itemDisplayName('CHUNK_OF_DARKSTEEL_ORE'), 'Chunk of Darksteel Ore');
  assert.equal(itemDisplayName('FLASK_OF_ROMAEVE_SPRING_WATER'), "Flask of Ro'Maeve Spring Water");
});

test('extractTradeItems covers the const forms', () => {
  assert.deepEqual(
    extractTradeItems('npcUtil.tradeHasExactly(trade, { xi.item.GEM_OF_THE_NORTH, xi.item.WINTERSTONE })', ID_TO_CONST),
    [{ const: 'GEM_OF_THE_NORTH', qty: 1 }, { const: 'WINTERSTONE', qty: 1 }]
  );
  assert.deepEqual(
    extractTradeItems('npcUtil.tradeHas(trade, xi.item.QUUS)', ID_TO_CONST),
    [{ const: 'QUUS', qty: 1 }]
  );
  assert.deepEqual(
    extractTradeItems('npcUtil.tradeMatches(trade, { { xi.item.CHUNK_OF_DARKSTEEL_ORE, 1 } })', ID_TO_CONST),
    [{ const: 'CHUNK_OF_DARKSTEEL_ORE', qty: 1 }]
  );
  assert.deepEqual(
    extractTradeItems('trade:hasItemQty(xi.item.SEAL_OF_GENBU, 3)', ID_TO_CONST),
    [{ const: 'SEAL_OF_GENBU', qty: 3 }]
  );
});

test('extractTradeItems resolves raw numeric ids and quantities', () => {
  // Jailer of Fortitude form: 12x of item 1872.
  assert.deepEqual(
    extractTradeItems('npcUtil.tradeHas(trade, { { 1872, 12 } })', ID_TO_CONST),
    [{ const: 'GHRAH_M_CHIP', qty: 12 }]
  );
  // Bomb Queen form: one standalone id plus an { id, qty } pair.
  assert.deepEqual(
    extractTradeItems('npcUtil.tradeHas(trade, { 1186, { 1187, 3 } })', ID_TO_CONST),
    [{ const: 'BOMB_QUEEN_CORE', qty: 1 }, { const: 'BOMB_QUEEN_FRAGMENT', qty: 3 }]
  );
  // Unknown ids are ignored, not invented.
  assert.deepEqual(extractTradeItems('npcUtil.tradeHas(trade, { { 9999, 2 } })', ID_TO_CONST), []);
});

test('extractPops pairs each trade with its own spawn (one ???, two kings)', () => {
  const block = `
    if not GetMobByID(ID.mob.BEHEMOTH):isSpawned() then
      if npcUtil.tradeHasExactly(trade, xi.item.BEASTLY_SHANK) and
         npcUtil.popFromQM(player, npc, ID.mob.BEHEMOTH, { hide = 30 }) then
        player:confirmTrade()
      elseif npcUtil.tradeHasExactly(trade, xi.item.SAVORY_SHANK) and
         npcUtil.popFromQM(player, npc, ID.mob.KING_BEHEMOTH, { hide = 30 }) then
        player:confirmTrade()
      end
    end`;
  const pops = extractPops(block, block, ID_TO_CONST);
  assert.equal(pops.length, 2);
  assert.deepEqual(pops[0], { items: [{ const: 'BEASTLY_SHANK', qty: 1 }], mob: 'BEHEMOTH' });
  assert.deepEqual(pops[1], { items: [{ const: 'SAVORY_SHANK', qty: 1 }], mob: 'KING_BEHEMOTH' });
});

test('extractPops takes the first mob of a table spawn (the NM, not its pets)', () => {
  const block = `
    npcUtil.tradeHas(trade, { { 1872, 12 } }) and
    npcUtil.popFromQM(player, npc, { ID.mob.JAILER_OF_FORTITUDE, ID.mob.KFGHRAH_WHM, ID.mob.KFGHRAH_BLM }, { radius = 1 })`;
  const pops = extractPops(block, block, ID_TO_CONST);
  assert.equal(pops.length, 1);
  assert.equal(pops[0].mob, 'JAILER_OF_FORTITUDE');
  assert.deepEqual(pops[0].items, [{ const: 'GHRAH_M_CHIP', qty: 12 }]);
});

test('extractPops resolves a local mob variable', () => {
  const file = 'local mobId = ID.mob.CANCER\nentity.onTrade = function(player, npc, trade)\n'
    + '  if npcUtil.tradeHas(trade, xi.item.QUUS) and npcUtil.popFromQM(player, npc, mobId) then end\nend';
  const blocks = tradeBlocks(file);
  assert.equal(blocks.length, 1);
  const pops = extractPops(blocks[0], file, ID_TO_CONST);
  assert.deepEqual(pops, [{ items: [{ const: 'QUUS', qty: 1 }], mob: 'CANCER' }]);
});

test('buildSteps prefers an NM dropper, then a regular mob, then an honest unknown', () => {
  const report = { ambiguousDroppers: [] };
  const itemIds = new Map([['GEM_OF_THE_NORTH', 1424], ['WINTERSTONE', 1425], ['MYSTERY', 1]]);
  const loot = new Map([
    ['GEM_OF_THE_NORTH', [{ zoneId: 177, name: 'Zipacna', notorious: true, hasRecord: true }]],
    ['WINTERSTONE', [{ zoneId: 178, name: 'Aura Statue', notorious: false, hasRecord: false }]],
    ['MYSTERY', []],
  ]);
  const steps = buildSteps(
    [{ const: 'GEM_OF_THE_NORTH', qty: 1 }, { const: 'WINTERSTONE', qty: 1 }, { const: 'MYSTERY', qty: 2 }],
    { zoneId: 130, name: 'Genbu' },
    loot,
    itemIds,
    report,
    () => 'the shrine of ruavitau'
  );
  assert.deepEqual(steps[0].from, { zoneId: 177, name: 'Zipacna' });
  assert.equal(steps[0].itemId, 1424);
  assert.deepEqual(steps[1].from, { text: 'Dropped by Aura Statue (regular mob, the shrine of ruavitau)' });
  assert.match(steps[2].from.text, /No mob drop/);
  assert.equal(steps[2].qty, 2);
});
