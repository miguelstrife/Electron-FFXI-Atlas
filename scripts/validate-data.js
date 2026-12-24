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
}

if (require.main === module) {
  main();
}

module.exports = { validateZones };
