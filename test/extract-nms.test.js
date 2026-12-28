'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  humanize, parseMobsYaml, parseRegionsYaml, parseKind, parseWindow, cleanGrid, buildZoneNms,
  eventFromScript,
} = require('../scripts/extract-nms');

const MOBS = `
templates:

  Valkurm_Emperor:
    id:         4124
    species:    fly
    type:       [notorious]
    loot:
      drops:
        - chance: always
          item:   insect_wing
        - chance: common
          item:   empress_hairpin

  Damselfly:
    id:         4000
    species:    fly
    type:       [normal]

spawns:
  17199437:
    template: Damselfly
    region:   w_325
    level:    [21, 22]
  17199438:
    template: Valkurm_Emperor
    region:   w_325
    level:    [29, 30]
`;

const REGIONS = `
regions:

  w_325:
    poly:
      - [100.0, -1.0, 200.0]
      - [140.0, -1.0, 200.0]
      - [140.0, -1.0, 260.0]
      - [100.0, -1.0, 260.0]
    holes:
      -   - [110.0, -1.0, 210.0]
          - [111.0, -1.0, 210.0]
`;

test('humanize turns consts into display names', () => {
  assert.equal(humanize('empress_hairpin'), 'Empress Hairpin');
  assert.equal(humanize('Valkurm_Emperor'), 'Valkurm Emperor');
});

test('parseMobsYaml reads templates, drops and spawns', () => {
  const { templates, spawns } = parseMobsYaml(MOBS);
  const emp = templates.get('Valkurm_Emperor');
  assert.deepEqual(emp.types, ['notorious']);
  assert.equal(emp.species, 'fly');
  assert.deepEqual(emp.drops, ['insect_wing', 'empress_hairpin']);
  assert.equal(spawns.length, 2);
  assert.equal(spawns[1].region, 'w_325');
  assert.deepEqual(spawns[1].level, [29, 30]);
});

test('parseRegionsYaml reads the first poly ring and ignores holes', () => {
  const regions = parseRegionsYaml(REGIONS);
  assert.equal(regions.get('w_325').length, 4);
});

test('parseKind classifies wiki spawn conditions', () => {
  assert.equal(parseKind('Lottery: Damselfly'), 'lottery');
  assert.equal(parseKind('Timed:'), 'timed');
  assert.equal(parseKind('Quest: Yomi Okuri'), 'quest');
  assert.equal(parseKind(''), null);
});

test('eventFromScript detects xi.events delegation in mob scripts', () => {
  assert.equal(
    eventFromScript('entity.onMobInitialize = function(mob) xi.events.strangeHappenings.onMobInitialize(mob) end'),
    'Strange Happenings'
  );
  assert.equal(eventFromScript('entity.onMobDeath = function(mob) end'), null);
  assert.equal(eventFromScript(''), null);
  assert.equal(eventFromScript(null), null);
});

test('buildZoneNms flags event NMs from their spawn scripts', () => {
  const mobs = [
    'templates:',
    '  Kirin_Strange_Happenings:',
    '    displayName: Kirin',
    '    species: legendary_manticore',
    '    type: [notorious]',
    'spawns:',
    '  17000001:',
    '    template: Kirin_Strange_Happenings',
    '    script:   Kirin',
    '    at:       [-1.689, -40.000, -364.978]',
    '    level:    [119, 119]',
  ].join('\n');
  const withEvents = buildZoneNms(mobs, '', [], new Map([['Kirin', 'Strange Happenings']]));
  assert.equal(withEvents.length, 1);
  assert.equal(withEvents[0].event, 'Strange Happenings');
  const without = buildZoneNms(mobs, '', [], null);
  assert.equal(without[0].event, null);
});

test('parseWindow extracts respawn windows in minutes (issue #46)', () => {
  assert.deepEqual(parseWindow('Timed: 21-24 hrs.'), { min: 1260, max: 1440 });
  assert.deepEqual(parseWindow('Timed: 10-15 min.'), { min: 10, max: 15 });
  assert.deepEqual(parseWindow('Timed: 90-120 min.'), { min: 90, max: 120 });
  assert.deepEqual(
    parseWindow('Timed: 21-24 hours, open window every 30 minutes'),
    { min: 1260, max: 1440, interval: 30 }
  );
  // The range after "every" is the window itself, not an interval.
  assert.deepEqual(parseWindow('Lottery: Orcish Panzer every 21-24 hours'), { min: 1260, max: 1440 });
  assert.equal(parseWindow('Lottery: Damselfly'), null);
  assert.equal(parseWindow('Forced: trade Beastly Shank to ???'), null);
  assert.equal(parseWindow('Timed: 24-21 hrs.'), null); // reversed range is junk
  assert.equal(parseWindow(''), null);
});

test('parseWindow models lottery minimum waits as open-ended windows', () => {
  // Charybdis: minimum 8 h after the TOD, then the Devil Manta
  // lottery stays open until it pops — no closing time.
  assert.deepEqual(parseWindow('Lottery: Devil Manta every 8 Hr.', 'lottery'), { min: 480, max: null });
  // The Shadows: only the range's minimum is an eligibility bound.
  assert.deepEqual(parseWindow('Lottery: Specter every 16-32 Hr.', 'lottery'), { min: 960, max: null });
  assert.deepEqual(parseWindow('Lottery: Rampaging Ram every 21-24 Hr.', 'lottery'), { min: 1260, max: null });
  // Short "every X" figures are the placeholder's own cycle, not
  // a lockout: not modelled.
  assert.equal(parseWindow('Lottery: Tundra Tiger every 20 Min.', 'lottery'), null);
  assert.equal(parseWindow('Lottery: Huge Spider every 1-8 Hr.', 'lottery'), null);
  assert.equal(parseWindow('Lottery: Ghast and 1 Hr. minimum', 'lottery'), null);
  assert.equal(parseWindow('Lottery: Damselfly', 'lottery'), null);
});

test('cleanGrid extracts a grid ref and rejects junk', () => {
  assert.equal(cleanGrid('(E/F-8/9) Map 1'), '(E/F-8/9)');
  assert.equal(cleanGrid('() Map'), null);
});

test('buildZoneNms merges LSB spawns with wiki kind/placeholders', () => {
  const wiki = [{
    name: 'Valkurm Emperor', level: '29-30', family: 'Fly',
    spawnCondition: 'Lottery: Damselfly', placeholders: ['Damselfly'],
    position: '(E/F-8/9) Map 1',
  }, {
    name: 'Capricious Nobody', level: '', family: 'Morbol',
    spawnCondition: 'Lottery: Morbol', placeholders: ['Morbol'],
    position: '(G-9) Map 1',
  }];
  const nms = buildZoneNms(MOBS, REGIONS, wiki);
  const emp = nms.find((n) => n.name === 'Valkurm Emperor');
  assert.equal(emp.kind, 'lottery');
  assert.deepEqual(emp.placeholders, ['Damselfly']);
  assert.deepEqual(emp.level, [29, 30]);
  assert.deepEqual(emp.drops, ['Insect Wing', 'Empress Hairpin']);
  assert.equal(emp.spawns.length, 1);
  assert.equal(emp.spawns[0].area.poly.length, 4);
  assert.deepEqual(emp.spawns[0].area.center, [120, -1, 230]);
  assert.equal(emp.confidence, 'lsb');
  const nobody = nms.find((n) => n.name === 'Capricious Nobody');
  assert.equal(nobody.confidence, 'wiki');
  assert.equal(nobody.grid, '(G-9)');
  assert.equal(nobody.spawns.length, 0);
});
