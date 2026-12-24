'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const { resolveWithinRoots } = require('../src/path-validation');

const BASE = path.resolve('/app/resources');
const ROOTS = [path.join('assets', 'maps'), path.join('assets', 'compass'), 'data'];

test('paths inside the allowed roots resolve', () => {
  assert.equal(
    resolveWithinRoots(BASE, ROOTS, 'assets/maps/west_ronfaure.png'),
    path.join(BASE, 'assets', 'maps', 'west_ronfaure.png'));
  assert.equal(
    resolveWithinRoots(BASE, ROOTS, 'data/zonesWithMaps.json'),
    path.join(BASE, 'data', 'zonesWithMaps.json'));
  assert.equal(
    resolveWithinRoots(BASE, ROOTS, 'assets/compass/playerNavigator_3.png'),
    path.join(BASE, 'assets', 'compass', 'playerNavigator_3.png'));
});

test('traversal outside the roots is rejected', () => {
  assert.equal(resolveWithinRoots(BASE, ROOTS, 'assets/maps/../../package.json'), null);
  assert.equal(resolveWithinRoots(BASE, ROOTS, '../secret.txt'), null);
  assert.equal(resolveWithinRoots(BASE, ROOTS, 'data/../../etc/passwd'), null);
  assert.equal(resolveWithinRoots(BASE, ROOTS, '/etc/passwd'), null);
});

test('paths outside the allowed roots are rejected even inside the base', () => {
  assert.equal(resolveWithinRoots(BASE, ROOTS, 'src/index.js'), null);
  assert.equal(resolveWithinRoots(BASE, ROOTS, 'assets/other/file.png'), null);
});

test('empty and non-string input is rejected', () => {
  assert.equal(resolveWithinRoots(BASE, ROOTS, ''), null);
  assert.equal(resolveWithinRoots(BASE, ROOTS, null), null);
  assert.equal(resolveWithinRoots(BASE, ROOTS, 42), null);
});
