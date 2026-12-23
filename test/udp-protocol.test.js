'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { parsePacket, createCharacterTracker } = require('../src/udp-protocol');

test('legacy CSV packet parses', () => {
  const packet = parsePacket('12.500000,-3.250000,0.000000,230');
  assert.deepEqual(packet, {
    version: 1, name: null, x: 12.5, y: -3.25, z: 0, zoneId: 230, heading: null,
  });
});

test('legacy CSV packet from a Buffer parses', () => {
  const packet = parsePacket(Buffer.from('1,2,3,100'));
  assert.equal(packet.zoneId, 100);
  assert.equal(packet.x, 1);
});

test('v2 JSON packet parses with name and heading', () => {
  const packet = parsePacket('{"v":2,"name":"Yohf","zone":230,"x":1.5,"y":-2.5,"z":3,"heading":1.5708}');
  assert.deepEqual(packet, {
    version: 2, name: 'Yohf', x: 1.5, y: -2.5, z: 3, zoneId: 230, heading: 1.5708,
  });
});

test('v2 JSON packet without optional fields parses', () => {
  const packet = parsePacket('{"v":2,"zone":100,"x":0,"y":0,"z":0}');
  assert.equal(packet.name, null);
  assert.equal(packet.heading, null);
});

test('garbage returns null instead of throwing', () => {
  assert.equal(parsePacket('hello world'), null);
  assert.equal(parsePacket(''), null);
  assert.equal(parsePacket('{not json'), null);
  assert.equal(parsePacket('{"v":3,"zone":1,"x":1,"y":2,"z":3}'), null);
  assert.equal(parsePacket(null), null);
  assert.equal(parsePacket(undefined), null);
});

test('NaN coordinates are rejected (the old listener forwarded them)', () => {
  assert.equal(parsePacket('NaN,2,3,230'), null);
  assert.equal(parsePacket('1,Infinity,3,230'), null);
  assert.equal(parsePacket('{"v":2,"zone":230,"x":"abc","y":0,"z":0}'), null);
});

test('missing or invalid zone is rejected', () => {
  assert.equal(parsePacket('1,2,3'), null); // CSV without zone
  assert.equal(parsePacket('1,2,3,'), null);
  assert.equal(parsePacket('1,2,3,2.5'), null); // zone must be an integer
  assert.equal(parsePacket('{"v":2,"x":1,"y":2,"z":3}'), null); // JSON without zone
});

test('tracker: the first character to transmit stays active', () => {
  const tracker = createCharacterTracker(() => 1000);
  const first = tracker.update(parsePacket('{"v":2,"name":"Yohf","zone":230,"x":1,"y":1,"z":1}'));
  assert.equal(first.name, 'Yohf');
  // A second character transmitting right after does not steal the view.
  const second = tracker.update(parsePacket('{"v":2,"name":"Nyanna","zone":100,"x":2,"y":2,"z":2}'));
  assert.equal(second.name, 'Yohf');
  assert.equal(tracker.getAll().size, 2);
});

test('tracker: activity switches when the active character goes silent', () => {
  let now = 1000;
  const tracker = createCharacterTracker(() => now);
  tracker.update(parsePacket('{"v":2,"name":"Yohf","zone":230,"x":1,"y":1,"z":1}'));
  now += 6000; // Yohf silent for > 5s
  const active = tracker.update(parsePacket('{"v":2,"name":"Nyanna","zone":100,"x":2,"y":2,"z":2}'));
  assert.equal(active.name, 'Nyanna');
});

test('tracker: legacy CSV packets share one key', () => {
  const tracker = createCharacterTracker(() => 1000);
  tracker.update(parsePacket('1,2,3,230'));
  tracker.update(parsePacket('4,5,6,230'));
  assert.equal(tracker.getAll().size, 1);
  assert.equal(tracker.getActive().x, 4);
});
