'use strict';

/**
 * Validates data/zonesWithMaps.json, the single source of truth for zone data.
 *
 * Every zone entry must look like:
 *   {
 *     mapName: string,
 *     maps: [
 *       {
 *         mapId: number,
 *         scale: number, offsetX: number, offsetY: number,
 *         ranges: [ { x1, x2, y1, y2, z1, z2 } ]  // with x1<x2, y1<y2, z1<z2
 *       }
 *     ]
 *   }
 *
 * Two empty-collection cases are legitimate in the real data and allowed:
 *   - `maps: []`   — the zone has no map at all (e.g. unused / lobby zones).
 *   - `ranges: []` — the map has no range restriction; the renderer falls
 *                    back to the zone's first map.
 *
 * Exits with code 1 and a clear message per problem when the data is invalid.
 * Can also be required as a module: validateZones(data) -> string[] of errors.
 */

const fs = require('fs');
const path = require('path');

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function validateRange(range, where, errors) {
  if (range === null || typeof range !== 'object' || Array.isArray(range)) {
    errors.push(`${where}: range must be an object`);
    return;
  }
  for (const axis of ['x', 'y', 'z']) {
    const lo = range[`${axis}1`];
    const hi = range[`${axis}2`];
    if (!isFiniteNumber(lo) || !isFiniteNumber(hi)) {
      errors.push(`${where}: range ${axis}1/${axis}2 must be finite numbers`);
    } else if (!(lo < hi)) {
      errors.push(`${where}: range requires ${axis}1 < ${axis}2 (got ${lo} >= ${hi})`);
    }
  }
}

function validateMap(map, where, errors) {
  if (map === null || typeof map !== 'object' || Array.isArray(map)) {
    errors.push(`${where}: map must be an object`);
    return;
  }
  if (!isFiniteNumber(map.mapId)) {
    errors.push(`${where}: mapId must be a finite number`);
  }
  for (const field of ['scale', 'offsetX', 'offsetY']) {
    if (!isFiniteNumber(map[field])) {
      errors.push(`${where}: ${field} must be a finite number`);
    }
  }
  if (!Array.isArray(map.ranges)) {
    errors.push(`${where}: ranges must be an array`);
    return;
  }
  map.ranges.forEach((range, i) => validateRange(range, `${where}.ranges[${i}]`, errors));
}

function validateZones(data) {
  const errors = [];
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    return ['zones data must be an object keyed by zone id'];
  }
  const zoneIds = Object.keys(data);
  if (zoneIds.length === 0) {
    errors.push('zones data is empty');
  }
  for (const zoneId of zoneIds) {
    const zone = data[zoneId];
    const where = `zone ${zoneId}`;
    if (zone === null || typeof zone !== 'object' || Array.isArray(zone)) {
      errors.push(`${where}: entry must be an object`);
      continue;
    }
    if (typeof zone.mapName !== 'string' || zone.mapName.length === 0) {
      errors.push(`${where}: mapName must be a non-empty string`);
    }
    if (!Array.isArray(zone.maps)) {
      errors.push(`${where}: maps must be an array`);
      continue;
    }
    zone.maps.forEach((map, i) => validateMap(map, `${where}.maps[${i}]`, errors));
  }
  return errors;
}

/**
 * Validates data/treasure.json (issue #44), extracted from
 * LandSandBoat by scripts/extract-treasure.js. Structure per zone:
 * chest/coffer point arrays ([x, y, z] finite numbers), a keys object
 * and a levels object. Structural problems are errors. The range
 * cross-check lives in treasureRangeWarnings below.
 */
function validateTreasure(data, zonesData) {
  const errors = [];
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    return ['treasure data must be an object keyed by zone id'];
  }
  for (const [zoneId, entry] of Object.entries(data)) {
    if (zoneId === '_meta') continue;
    const where = `treasure zone ${zoneId}`;
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      errors.push(`${where}: entry must be an object`);
      continue;
    }
    for (const type of ['chest', 'coffer']) {
      if (entry[type] === undefined) continue;
      if (!Array.isArray(entry[type])) {
        errors.push(`${where}: ${type} must be an array of points`);
        continue;
      }
      entry[type].forEach((point, i) => {
        if (!Array.isArray(point) || point.length < 3 || !point.slice(0, 3).every(isFiniteNumber)) {
          errors.push(`${where}: ${type}[${i}] must be [x, y, z] finite numbers`);
        }
      });
    }
    if (entry.keys === null || typeof entry.keys !== 'object' || Array.isArray(entry.keys)) {
      errors.push(`${where}: keys must be an object`);
    }
  }
  return errors;
}

/**
 * Cross-checks treasure points against the zone's map ranges (points
 * are converted with the same axis convention as position packets —
 * stored [x, height, z] is tested as {x, y: z, z: height}). A point
 * outside every range is a WARNING, not an error: the renderer's
 * getMapIdFromPlayerPosition falls back to the zone's first map for
 * unmatched positions, so the marker still displays — the warning
 * exists so a human can eyeball whether that fallback map is the
 * right one (e.g. Ordelle's Caves has one point ~10 units past a
 * range edge, at the same height as its map-1 neighbours). Zones
 * whose maps carry no ranges accept any point.
 */
function treasureRangeWarnings(data, zonesData) {
  const warnings = [];
  if (data === null || typeof data !== 'object' || !zonesData) {
    return warnings;
  }
  for (const [zoneId, entry] of Object.entries(data)) {
    if (zoneId === '_meta' || entry === null || typeof entry !== 'object') continue;
    const zone = zonesData[zoneId];
    if (!zone || !Array.isArray(zone.maps) || zone.maps.length === 0) continue;
    const rangedMaps = zone.maps.filter((m) => Array.isArray(m.ranges) && m.ranges.length > 0);
    if (rangedMaps.length === 0) continue;
    for (const type of ['chest', 'coffer']) {
      if (!Array.isArray(entry[type])) continue;
      for (const point of entry[type]) {
        if (!Array.isArray(point) || point.length < 3) continue;
        const pos = { x: point[0], y: point[2], z: point[1] };
        const inside = rangedMaps.some((m) => m.ranges.some((r) =>
          pos.x >= r.x1 && pos.x <= r.x2 && pos.y >= r.y1 && pos.y <= r.y2 && pos.z >= r.z1 && pos.z <= r.z2));
        if (!inside) {
          warnings.push(`treasure zone ${zoneId}: point [${point}] falls outside every map range (renderer will use the zone's first map)`);
        }
      }
    }
  }
  return warnings;
}

function main() {
  const file = process.argv[2]
    ? path.resolve(process.argv[2])
    : path.join(__dirname, '..', 'data', 'zonesWithMaps.json');

  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch (err) {
    console.error(`validate-data: cannot read/parse ${file}: ${err.message}`);
    process.exit(1);
  }

  const errors = validateZones(data);
  if (errors.length > 0) {
    console.error(`validate-data: ${file} is INVALID (${errors.length} problem(s)):`);
    for (const error of errors) {
      console.error(`  - ${error}`);
    }
    process.exit(1);
  }

  console.log(`validate-data: ${file} OK (${Object.keys(data).length} zones)`);

  // Treasure data (issue #44) is validated alongside, when present.
  const treasureFile = path.join(path.dirname(file), 'treasure.json');
  if (fs.existsSync(treasureFile)) {
    let treasure;
    try {
      treasure = JSON.parse(fs.readFileSync(treasureFile, 'utf-8'));
    } catch (err) {
      console.error(`validate-data: cannot read/parse ${treasureFile}: ${err.message}`);
      process.exit(1);
    }
    const treasureErrors = validateTreasure(treasure, data);
    if (treasureErrors.length > 0) {
      console.error(`validate-data: ${treasureFile} is INVALID (${treasureErrors.length} problem(s)):`);
      for (const error of treasureErrors) {
        console.error(`  - ${error}`);
      }
      process.exit(1);
    }
    const zoneCount = Object.keys(treasure).filter((k) => k !== '_meta').length;
    console.log(`validate-data: ${treasureFile} OK (${zoneCount} zones)`);
    for (const warning of treasureRangeWarnings(treasure, data)) {
      console.warn(`validate-data: warning: ${warning}`);
    }
  }
}

if (require.main === module) {
  main();
}

module.exports = { validateZones, validateTreasure, treasureRangeWarnings };
