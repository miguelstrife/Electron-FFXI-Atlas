'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHistory } = require('../src/history.js');

const A = { zoneId: 100, mapId: 1 };
const B = { zoneId: 130, mapId: 1 };
const C = { zoneId: 178, mapId: 6 };

test('push/back/forward walk the stack like a browser (issue #60)', () => {
  const h = createHistory();
  assert.equal(h.current(), null);
  assert.equal(h.canBack(), false);
  h.push(A);
  h.push(B);
  h.push(C);
  assert.deepEqual(h.current(), C);
  assert.deepEqual(h.back(), B);
  assert.deepEqual(h.back(), A);
  assert.equal(h.back(), null);
  assert.equal(h.canBack(), false);
  assert.deepEqual(h.forward(), B);
  assert.deepEqual(h.forward(), C);
  assert.equal(h.forward(), null);
  assert.equal(h.canForward(), false);
});

test('home entries act as the bottom of the stack (issues #60, #61)', () => {
  const h = createHistory();
  const HOME = { home: true };
  h.push(HOME);
  h.push(HOME); // duplicate home collapses like any repeat
  assert.equal(h.length, 1);
  h.push(A);
  assert.deepEqual(h.current(), A);
  assert.deepEqual(h.back(), HOME);
  assert.equal(h.canBack(), false);
  assert.deepEqual(h.forward(), A);
  // A zone entry never equals a home entry, even with no ids set.
  const h2 = createHistory();
  h2.push(HOME);
  h2.replace(A); // tracking follow rewrites home into the live zone
  assert.deepEqual(h2.current(), A);
});

test('consecutive duplicates collapse into one entry', () => {
  const h = createHistory();
  h.push(A);
  h.push({ ...A });
  h.push(B);
  h.push({ ...B });
  assert.equal(h.length, 2);
  assert.deepEqual(h.back(), A);
});

test('a push after going back truncates the forward entries', () => {
  const h = createHistory();
  h.push(A);
  h.push(B);
  h.push(C);
  h.back();
  h.push({ zoneId: 50, mapId: 2 });
  assert.equal(h.canForward(), false);
  assert.deepEqual(h.back(), B);
  assert.deepEqual(h.back(), A);
});

test('replace rewrites the current entry and seeds an empty stack', () => {
  const h = createHistory();
  h.replace(A); // first tracking packet seeds the history
  assert.deepEqual(h.current(), A);
  h.push(B);
  h.replace(C); // tracking followed the player: B's entry becomes C
  assert.deepEqual(h.current(), C);
  assert.equal(h.length, 2);
  assert.deepEqual(h.back(), A); // the user's own navigation is intact
});

test('the stack is capped, dropping the oldest entries', () => {
  const h = createHistory(3);
  h.push(A);
  h.push(B);
  h.push(C);
  h.push({ zoneId: 1, mapId: 1 });
  assert.equal(h.length, 3);
  assert.deepEqual(h.current(), { zoneId: 1, mapId: 1 });
  assert.deepEqual(h.back(), C);
  assert.deepEqual(h.back(), B);
  assert.equal(h.back(), null);
});
