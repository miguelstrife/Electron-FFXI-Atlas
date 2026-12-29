'use strict';

/**
 * User settings for the atlas (issue #51): a small JSON file in the
 * app's userData directory. Today it only holds the optional custom
 * maps folder; the bundled assets/maps stays the default whenever it
 * is not set or no longer points at a real directory.
 */

const fs = require('fs');
const path = require('path');

const SETTINGS_FILE_NAME = 'atlas-settings.json';
const NO_MAP_FILE = 'no_map.png';

function defaultSettings() {
  return { mapsDir: null };
}

// Sanitizes parsed JSON into a settings object: mapsDir must be an
// absolute path string; anything else becomes null (use the default).
function parseSettings(data) {
  const settings = defaultSettings();
  if (data && typeof data === 'object'
      && typeof data.mapsDir === 'string' && path.isAbsolute(data.mapsDir)) {
    settings.mapsDir = data.mapsDir;
  }
  return settings;
}

function loadSettings(userDataDir) {
  try {
    const raw = fs.readFileSync(path.join(userDataDir, SETTINGS_FILE_NAME), 'utf-8');
    return parseSettings(JSON.parse(raw));
  } catch {
    return defaultSettings();
  }
}

function saveSettings(userDataDir, settings) {
  const file = path.join(userDataDir, SETTINGS_FILE_NAME);
  fs.writeFileSync(file, `${JSON.stringify(parseSettings(settings), null, 2)}\n`, 'utf-8');
  return file;
}

function isDirectory(dir) {
  try {
    return typeof dir === 'string' && fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

// The folder maps are actually read from: the custom one when it is
// set and still a directory, otherwise the bundled default.
function effectiveMapsDir(settings, defaultMapsDir) {
  return settings && isDirectory(settings.mapsDir) ? settings.mapsDir : defaultMapsDir;
}

// Resolves one map image inside the effective maps folder. The file
// name must be a plain .png name (no directories, no traversal).
// When the file is not in the effective folder, falls back to the
// same file in the default folder, and finally to the default
// folder's no_map.png so callers always get a real placeholder.
//
// One naming quirk of the map packs (issue #70): several zones the
// data treats as single-map ship their only file with a `_1`
// suffix (ro_maeve_1.png, the_sanctuary_of_zi_tah_1.png), so when
// the exact name is missing the `_1` variant is tried before
// giving up to the placeholder.
function resolveMapFile(settings, defaultMapsDir, fileName) {
  if (typeof fileName !== 'string' || path.basename(fileName) !== fileName
      || !fileName.toLowerCase().endsWith('.png')) {
    return null;
  }
  const fromDir = (dir) => {
    const candidate = path.join(dir, fileName);
    if (fs.existsSync(candidate)) return candidate;
    if (!/_\d+\.png$/i.test(fileName)) {
      const numbered = path.join(dir, fileName.replace(/\.png$/i, '_1.png'));
      if (fs.existsSync(numbered)) return numbered;
    }
    return null;
  };
  return fromDir(effectiveMapsDir(settings, defaultMapsDir))
    || fromDir(defaultMapsDir)
    || path.join(defaultMapsDir, NO_MAP_FILE);
}

module.exports = {
  SETTINGS_FILE_NAME,
  NO_MAP_FILE,
  defaultSettings,
  parseSettings,
  loadSettings,
  saveSettings,
  isDirectory,
  effectiveMapsDir,
  resolveMapFile,
};
