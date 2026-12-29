'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  parseSettings,
  loadSettings,
  saveSettings,
  effectiveMapsDir,
  resolveMapFile,
} = require('../src/settings');

function makeDirs() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-settings-'));
  const defaultDir = path.join(root, 'default-maps');
  const customDir = path.join(root, 'custom-maps');
  fs.mkdirSync(defaultDir);
  fs.mkdirSync(customDir);
  fs.writeFileSync(path.join(defaultDir, 'no_map.png'), 'default-nomap');
  fs.writeFileSync(path.join(defaultDir, 'shared.png'), 'default-shared');
  fs.writeFileSync(path.join(customDir, 'shared.png'), 'custom-shared');
  fs.writeFileSync(path.join(customDir, 'only_custom.png'), 'custom-only');
  return { root, defaultDir, customDir };
}

test('parseSettings keeps an absolute mapsDir and drops anything else', () => {
  const abs = path.resolve('/somewhere/maps');
  assert.equal(parseSettings({ mapsDir: abs }).mapsDir, abs);
  assert.equal(parseSettings({ mapsDir: 'relative/maps' }).mapsDir, null);
  assert.equal(parseSettings({ mapsDir: 42 }).mapsDir, null);
  assert.equal(parseSettings({}).mapsDir, null);
  assert.equal(parseSettings(null).mapsDir, null);
  assert.equal(parseSettings('junk').mapsDir, null);
});

test('settings survive a save/load round-trip; corrupt files give defaults', () => {
  const { root, customDir } = makeDirs();
  saveSettings(root, { mapsDir: customDir });
  assert.equal(loadSettings(root).mapsDir, customDir);

  fs.writeFileSync(path.join(root, 'atlas-settings.json'), '{not json');
  assert.equal(loadSettings(root).mapsDir, null);
  assert.equal(loadSettings(path.join(root, 'missing-dir')).mapsDir, null);
});

test('effectiveMapsDir uses the custom folder only while it is a directory', () => {
  const { root, defaultDir, customDir } = makeDirs();
  assert.equal(effectiveMapsDir({ mapsDir: customDir }, defaultDir), customDir);
  assert.equal(effectiveMapsDir({ mapsDir: path.join(root, 'gone') }, defaultDir), defaultDir);
  assert.equal(effectiveMapsDir({ mapsDir: path.join(defaultDir, 'no_map.png') }, defaultDir), defaultDir);
  assert.equal(effectiveMapsDir({ mapsDir: null }, defaultDir), defaultDir);
});

test('resolveMapFile prefers the custom folder, then the default, then no_map', () => {
  const { defaultDir, customDir } = makeDirs();
  const settings = { mapsDir: customDir };
  assert.equal(resolveMapFile(settings, defaultDir, 'shared.png'), path.join(customDir, 'shared.png'));
  assert.equal(resolveMapFile(settings, defaultDir, 'only_custom.png'), path.join(customDir, 'only_custom.png'));
  assert.equal(resolveMapFile(settings, defaultDir, 'no_map.png'), path.join(defaultDir, 'no_map.png'));
  assert.equal(resolveMapFile(settings, defaultDir, 'missing.png'), path.join(defaultDir, 'no_map.png'));
  assert.equal(resolveMapFile({ mapsDir: null }, defaultDir, 'shared.png'), path.join(defaultDir, 'shared.png'));
});

test('resolveMapFile rejects traversal and non-png names', () => {
  const { defaultDir, customDir } = makeDirs();
  const settings = { mapsDir: customDir };
  assert.equal(resolveMapFile(settings, defaultDir, '../secret.png'), null);
  assert.equal(resolveMapFile(settings, defaultDir, 'sub/dir.png'), null);
  assert.equal(resolveMapFile(settings, defaultDir, 'notes.txt'), null);
  assert.equal(resolveMapFile(settings, defaultDir, ''), null);
  assert.equal(resolveMapFile(settings, defaultDir, null), null);
});

test('resolveMapFile tries the _1 pack naming before the placeholder (issue #70)', () => {
  const { defaultDir, customDir } = makeDirs();
  fs.writeFileSync(path.join(customDir, 'ro_maeve_1.png'), 'numbered');
  fs.writeFileSync(path.join(customDir, 'exact.png'), 'exact');
  fs.writeFileSync(path.join(customDir, 'exact_1.png'), 'numbered-exact');
  const settings = { mapsDir: customDir };
  // Only the _1 variant exists: it wins over the placeholder.
  assert.equal(resolveMapFile(settings, defaultDir, 'ro_maeve.png'),
    path.join(customDir, 'ro_maeve_1.png'));
  // Both exist: the exact name wins.
  assert.equal(resolveMapFile(settings, defaultDir, 'exact.png'),
    path.join(customDir, 'exact.png'));
  // An already-numbered name gets no extra _1: placeholder.
  assert.equal(resolveMapFile(settings, defaultDir, 'missing_2.png'),
    path.join(defaultDir, 'no_map.png'));
});
