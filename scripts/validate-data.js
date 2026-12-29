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

/**
 * Validates data/nms.json (issue #45), extracted from LandSandBoat +
 * the BG Wiki research by scripts/extract-nms.js. Per zone an `nms`
 * array of records; each record needs a name and well-formed spawns
 * (point [x, y, z] or area {poly: [[x, z], ...>=3], center}). The
 * range cross-check lives in nmRangeWarnings below.
 */
function validateNms(data, zonesData) {
  const errors = [];
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    return ['nm data must be an object keyed by zone id'];
  }
  for (const [zoneId, entry] of Object.entries(data)) {
    if (zoneId === '_meta') continue;
    const where = `nm zone ${zoneId}`;
    if (entry === null || typeof entry !== 'object' || !Array.isArray(entry.nms)) {
      errors.push(`${where}: entry must be an object with an nms array`);
      continue;
    }
    entry.nms.forEach((nm, i) => {
      if (nm === null || typeof nm !== 'object' || typeof nm.name !== 'string' || nm.name.length === 0) {
        errors.push(`${where}: nms[${i}] must have a non-empty name`);
        return;
      }
      if (!Array.isArray(nm.spawns)) {
        errors.push(`${where}: ${nm.name} spawns must be an array`);
        return;
      }
      if (nm.event !== undefined && nm.event !== null &&
        (typeof nm.event !== 'string' || nm.event.length === 0 || nm.event.length > 60)) {
      err(`nm zone ${zoneId}: ${nm.name} has a malformed event`);
    }
    if (nm.window !== undefined && nm.window !== null) {
        const w = nm.window;
        if (typeof w !== 'object' || !isFiniteNumber(w.min) || w.min <= 0) {
          errors.push(`${where}: ${nm.name} window must have a positive min (minutes)`);
        } else if (w.max !== null && (!isFiniteNumber(w.max) || w.max <= w.min)) {
          errors.push(`${where}: ${nm.name} window.max must be null (open-ended) or greater than min`);
        } else if (w.max !== null && w.interval !== undefined && (!isFiniteNumber(w.interval) || w.interval <= 0 || w.interval > w.max - w.min)) {
          errors.push(`${where}: ${nm.name} window.interval must be within the window span`);
        }
      }
      nm.spawns.forEach((spawn, j) => {
        if (spawn && Array.isArray(spawn.point)) {
          if (spawn.point.length < 3 || !spawn.point.slice(0, 3).every(isFiniteNumber)) {
            errors.push(`${where}: ${nm.name} spawns[${j}].point must be [x, y, z] finite numbers`);
          }
        } else if (spawn && spawn.area) {
          const poly = spawn.area.poly;
          if (!Array.isArray(poly) || poly.length < 3 || !poly.every((p) => Array.isArray(p) && p.length >= 2 && p.slice(0, 2).every(isFiniteNumber))) {
            errors.push(`${where}: ${nm.name} spawns[${j}].area.poly must be >=3 [x, z] points`);
          }
          if (!Array.isArray(spawn.area.center) || spawn.area.center.length < 3 || !spawn.area.center.slice(0, 3).every(isFiniteNumber)) {
            errors.push(`${where}: ${nm.name} spawns[${j}].area.center must be [x, y, z] finite numbers`);
          }
        } else {
          errors.push(`${where}: ${nm.name} spawns[${j}] must have a point or an area`);
        }
      });
    });
  }
  return errors;
}

/**
 * Structural check of the pop-chain data (issue #58): an object
 * keyed by zone id -> NM name -> { steps: [...] }, where each step
 * names an item and a source (an NM reference or a text note).
 */
function validateChains(data) {
  const errors = [];
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    return ['chain data must be an object keyed by zone id'];
  }
  for (const [zoneId, entry] of Object.entries(data)) {
    if (zoneId === '_meta') continue;
    const where = `chain zone ${zoneId}`;
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      errors.push(`${where}: entry must be an object keyed by NM name`);
      continue;
    }
    for (const [name, chain] of Object.entries(entry)) {
      if (chain === null || typeof chain !== 'object' || !Array.isArray(chain.steps) || chain.steps.length === 0) {
        errors.push(`${where}: ${name} must have a non-empty steps array`);
        continue;
      }
      chain.steps.forEach((step, i) => {
        if (step === null || typeof step !== 'object' || typeof step.item !== 'string' || step.item.length === 0) {
          errors.push(`${where}: ${name} steps[${i}] must name an item`);
          return;
        }
        const from = step.from;
        const nmRef = from && isFiniteNumber(from.zoneId) && typeof from.name === 'string' && from.name.length > 0;
        const textRef = from && typeof from.text === 'string' && from.text.length > 0;
        if (!nmRef && !textRef) {
          errors.push(`${where}: ${name} steps[${i}] (${step.item}) needs a source: { zoneId, name } or { text }`);
        }
        if (step.qty !== undefined && (!isFiniteNumber(step.qty) || step.qty < 1)) {
          errors.push(`${where}: ${name} steps[${i}] (${step.item}) qty must be a positive number`);
        }
      });
    }
  }
  return errors;
}

/**
 * Cross-checks chain targets and step sources against the NM
 * data: a chain for an NM that does not exist, or a step pointing
 * at an NM that does not exist, is a WARNING (the panel hides the
 * chain / the jump simply no-ops) rather than a hard error.
 */
function chainRefWarnings(data, nmsData) {
  const warnings = [];
  if (data === null || typeof data !== 'object' || !nmsData) return warnings;
  const hasNm = (zoneId, name) => {
    const entry = nmsData[String(zoneId)];
    return Boolean(entry && Array.isArray(entry.nms) && entry.nms.some((n) => n.name === name));
  };
  for (const [zoneId, entry] of Object.entries(data)) {
    if (zoneId === '_meta' || entry === null || typeof entry !== 'object') continue;
    for (const [name, chain] of Object.entries(entry)) {
      if (!hasNm(zoneId, name)) {
        warnings.push(`chain zone ${zoneId}: ${name} has a chain but no NM record`);
      }
      if (chain && Array.isArray(chain.steps)) {
        for (const step of chain.steps) {
          if (step && step.from && isFiniteNumber(step.from.zoneId) && typeof step.from.name === 'string'
              && !hasNm(step.from.zoneId, step.from.name)) {
            warnings.push(`chain zone ${zoneId}: ${name} step "${step.item}" points at unknown NM ${step.from.name} (zone ${step.from.zoneId})`);
          }
        }
      }
    }
  }
  return warnings;
}

/**
 * Cross-checks NM spawn anchors against the zone's map ranges, with
 * the same semantics as treasureRangeWarnings: an anchor outside
 * every range is a WARNING (the renderer's map lookup falls back to
 * the zone's first map). Zones whose maps carry no ranges accept
 * any anchor.
 */
function nmRangeWarnings(data, zonesData) {
  const warnings = [];
  if (data === null || typeof data !== 'object' || !zonesData) {
    return warnings;
  }
  for (const [zoneId, entry] of Object.entries(data)) {
    if (zoneId === '_meta' || entry === null || typeof entry !== 'object' || !Array.isArray(entry.nms)) continue;
    const zone = zonesData[zoneId];
    if (!zone || !Array.isArray(zone.maps) || zone.maps.length === 0) continue;
    const rangedMaps = zone.maps.filter((m) => Array.isArray(m.ranges) && m.ranges.length > 0);
    if (rangedMaps.length === 0) continue;
    for (const nm of entry.nms) {
      if (!nm || !Array.isArray(nm.spawns)) continue;
      for (const spawn of nm.spawns) {
        const anchor = spawn && (spawn.point || (spawn.area && spawn.area.center));
        if (!Array.isArray(anchor) || anchor.length < 3) continue;
        const pos = { x: anchor[0], y: anchor[2], z: anchor[1] };
        const inside = rangedMaps.some((m) => m.ranges.some((r) =>
          pos.x >= r.x1 && pos.x <= r.x2 && pos.y >= r.y1 && pos.y <= r.y2 && pos.z >= r.z1 && pos.z <= r.z2));
        if (!inside) {
          warnings.push(`nm zone ${zoneId}: ${nm.name} anchor [${anchor}] falls outside every map range (renderer will use the zone's first map)`);
        }
      }
    }
  }
  return warnings;
}

/**
 * Structural check of the world-map home screen data (issue #61):
 * an artwork path plus rectangular hotspots in percentages of the
 * image, one per zone, every one pointing at a zone that exists in
 * zonesWithMaps.json.
 */
function validateWorldMap(data, zonesData) {
  const errors = [];
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    return ['world map data must be an object with image + hotspots'];
  }
  if (typeof data.image !== 'string' || data.image.length === 0) {
    errors.push('world map image must be a non-empty string');
  }
  if (!Array.isArray(data.hotspots) || data.hotspots.length === 0) {
    errors.push('world map hotspots must be a non-empty array');
    return errors;
  }
  const seen = new Set();
  data.hotspots.forEach((spot, i) => {
    const where = `world map hotspots[${i}]`;
    if (spot === null || typeof spot !== 'object') {
      errors.push(`${where}: hotspot must be an object`);
      return;
    }
    if (!Number.isInteger(spot.zoneId) || spot.zoneId <= 0) {
      errors.push(`${where}: zoneId must be a positive integer`);
      return;
    }
    if (zonesData && !zonesData[String(spot.zoneId)]) {
      errors.push(`${where}: zone ${spot.zoneId} does not exist in zonesWithMaps.json`);
    }
    if (seen.has(spot.zoneId)) {
      errors.push(`${where}: duplicate hotspot for zone ${spot.zoneId}`);
    }
    seen.add(spot.zoneId);
    for (const field of ['x', 'y', 'w', 'h']) {
      if (!isFiniteNumber(spot[field])) {
        errors.push(`${where} (zone ${spot.zoneId}): ${field} must be a finite number`);
      }
    }
    if (isFiniteNumber(spot.w) && spot.w <= 0) errors.push(`${where} (zone ${spot.zoneId}): w must be positive`);
    if (isFiniteNumber(spot.h) && spot.h <= 0) errors.push(`${where} (zone ${spot.zoneId}): h must be positive`);
    if (isFiniteNumber(spot.x) && isFiniteNumber(spot.w) && (spot.x < 0 || spot.x + spot.w > 100)) {
      errors.push(`${where} (zone ${spot.zoneId}): rectangle overflows the image horizontally`);
    }
    if (isFiniteNumber(spot.y) && isFiniteNumber(spot.h) && (spot.y < 0 || spot.y + spot.h > 100)) {
      errors.push(`${where} (zone ${spot.zoneId}): rectangle overflows the image vertically`);
    }
  });
  // Regions (issue #61 follow-up) are optional, but when present
  // each needs a name and an in-range label point; the color, when
  // given, must be #rrggbb. A hotspot's `region`, when given, must
  // name one of them (it drives the hotspot outline color).
  const regionNames = new Set();
  if (data.regions !== undefined) {
    if (!Array.isArray(data.regions)) {
      errors.push('world map regions must be an array');
    } else {
      data.regions.forEach((region, i) => {
        const where = `world map regions[${i}]`;
        if (region === null || typeof region !== 'object') {
          errors.push(`${where}: region must be an object`);
          return;
        }
        if (typeof region.name !== 'string' || region.name.length === 0) {
          errors.push(`${where}: name must be a non-empty string`);
        } else {
          regionNames.add(region.name);
        }
        if (region.color !== undefined
          && (typeof region.color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(region.color))) {
          errors.push(`${where} (${region.name}): color must be a #rrggbb string`);
        }
        const labelOk = Array.isArray(region.label) && region.label.length === 2
          && region.label.every((v) => isFiniteNumber(v) && v >= 0 && v <= 100);
        if (!labelOk) {
          errors.push(`${where} (${region.name}): label must be an [x, y] pair in 0..100`);
        }
      });
    }
  }
  if (regionNames.size > 0) {
    data.hotspots.forEach((spot, i) => {
      if (spot && typeof spot === 'object' && spot.region !== undefined
        && !regionNames.has(spot.region)) {
        errors.push(`world map hotspots[${i}] (zone ${spot.zoneId}): region "${spot.region}" is not in regions`);
      }
    });
  }
  // Nations (optional): each needs a name, an in-range capital
  // point, and a flag path inside assets/flags/.
  if (data.nations !== undefined) {
    if (!Array.isArray(data.nations)) {
      errors.push('world map nations must be an array');
    } else {
      data.nations.forEach((nation, i) => {
        const where = `world map nations[${i}]`;
        if (nation === null || typeof nation !== 'object') {
          errors.push(`${where}: nation must be an object`);
          return;
        }
        if (typeof nation.name !== 'string' || nation.name.length === 0) {
          errors.push(`${where}: name must be a non-empty string`);
        }
        const capitalOk = Array.isArray(nation.capital) && nation.capital.length === 2
          && nation.capital.every((v) => isFiniteNumber(v) && v >= 0 && v <= 100);
        if (!capitalOk) {
          errors.push(`${where} (${nation.name}): capital must be an [x, y] pair in 0..100`);
        }
        if (typeof nation.flag !== 'string' || !/^assets\/flags\/[a-z0-9-]+\.png$/.test(nation.flag)) {
          errors.push(`${where} (${nation.name}): flag must be an assets/flags/*.png path`);
        }
      });
    }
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

  // NM data (issue #45) is validated alongside, when present.
  const nmsFile = path.join(path.dirname(file), 'nms.json');
  if (fs.existsSync(nmsFile)) {
    let nms;
    try {
      nms = JSON.parse(fs.readFileSync(nmsFile, 'utf-8'));
    } catch (err) {
      console.error(`validate-data: cannot read/parse ${nmsFile}: ${err.message}`);
      process.exit(1);
    }
    const nmErrors = validateNms(nms, data);
    if (nmErrors.length > 0) {
      console.error(`validate-data: ${nmsFile} is INVALID (${nmErrors.length} problem(s)):`);
      for (const error of nmErrors) {
        console.error(`  - ${error}`);
      }
      process.exit(1);
    }
    const zoneCount = Object.keys(nms).filter((k) => k !== '_meta').length;
    console.log(`validate-data: ${nmsFile} OK (${zoneCount} zones)`);
    for (const warning of nmRangeWarnings(nms, data)) {
      console.warn(`validate-data: warning: ${warning}`);
    }

    // Pop chains (issue #58) are validated against the NM data.
    const chainsFile = path.join(path.dirname(file), 'chains.json');
    if (fs.existsSync(chainsFile)) {
      let chains;
      try {
        chains = JSON.parse(fs.readFileSync(chainsFile, 'utf-8'));
      } catch (err) {
        console.error(`validate-data: cannot read/parse ${chainsFile}: ${err.message}`);
        process.exit(1);
      }
      const chainErrors = validateChains(chains);
      if (chainErrors.length > 0) {
        console.error(`validate-data: ${chainsFile} is INVALID (${chainErrors.length} problem(s)):`);
        for (const error of chainErrors) {
          console.error(`  - ${error}`);
        }
        process.exit(1);
      }
      const chainCount = Object.entries(chains)
        .filter(([zoneId, entry]) => zoneId !== '_meta' && entry && typeof entry === 'object')
        .reduce((sum, [, entry]) => sum + Object.keys(entry).length, 0);
      console.log(`validate-data: ${chainsFile} OK (${chainCount} chains)`);
      for (const warning of chainRefWarnings(chains, nms)) {
        console.warn(`validate-data: warning: ${warning}`);
      }
    }
  }

  // World-map home screen data (issue #61) is validated alongside,
  // when present.
  const worldMapFile = path.join(path.dirname(file), 'world-map.json');
  if (fs.existsSync(worldMapFile)) {
    let worldMap;
    try {
      worldMap = JSON.parse(fs.readFileSync(worldMapFile, 'utf-8'));
    } catch (err) {
      console.error(`validate-data: cannot read/parse ${worldMapFile}: ${err.message}`);
      process.exit(1);
    }
    const worldMapErrors = validateWorldMap(worldMap, data);
    if (worldMapErrors.length > 0) {
      console.error(`validate-data: ${worldMapFile} is INVALID (${worldMapErrors.length} problem(s)):`);
      for (const error of worldMapErrors) {
        console.error(`  - ${error}`);
      }
      process.exit(1);
    }
    console.log(`validate-data: ${worldMapFile} OK (${worldMap.hotspots.length} hotspots${Array.isArray(worldMap.regions) ? `, ${worldMap.regions.length} regions` : ''}${Array.isArray(worldMap.nations) ? `, ${worldMap.nations.length} nations` : ''})`);
  }
}

if (require.main === module) {
  main();
}

module.exports = { validateZones, validateTreasure, treasureRangeWarnings, validateNms, nmRangeWarnings, validateChains, chainRefWarnings, validateWorldMap };
