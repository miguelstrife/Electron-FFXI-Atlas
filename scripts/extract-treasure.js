'use strict';

/**
 * Extracts data/treasure.json from a LandSandBoat checkout (issue #44).
 *
 * The Lua source NEVER enters this repo. This script reads LSB's
 * scripts/globals/treasure.lua (posTable: candidate spawn points,
 * keyTable: which key item opens each zone's chest/coffer, levelTable:
 * lockpicking levels), scripts/enum/item.lua (item const -> id) and
 * sql/zone_settings.sql (zone name -> zone id), and emits our own JSON
 * keyed by zone id:
 *
 *   {
 *     "_meta": { source, lsbCommit, generatedAt, ... },
 *     "<zoneId>": {
 *       "chest":  [[x, y, z], ...],   // candidate points (may be absent)
 *       "coffer": [[x, y, z], ...],
 *       "keys":   { "chest": { name, itemId, droppedBy, soldBy } | null,
 *                   "coffer": { ... } | null },
 *       "levels": { "chest": n, "coffer": n }
 *     }
 *   }
 *
 * Points are [x, y, z] in game coordinates, y being the height (the
 * map plane is x/z), exactly as LSB stores them.
 *
 * Optionally merges the wiki drop research (--keys keys.json, produced
 * by the BG Wiki / FFXIclopedia crawl of 2026-12-27): per zone and key
 * type it carries the verified item name/id plus droppedBy/soldBy
 * lists, ready for the panel and the future "who drops this key"
 * hover. Without --keys, key entries fall back to the LSB data alone
 * (name derived from the item const, empty drop/seller lists).
 *
 * Usage:
 *   node scripts/extract-treasure.js --lsb <path-to-lsb-checkout> \
 *       [--keys <path-to-keys.json>] [--out data/treasure.json]
 *
 * The LSB checkout is expected at the pinned commit recorded in
 * _meta.lsbCommit; the script warns when the checkout is elsewhere.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const PINNED_LSB_COMMIT = 'd3f10a43de8c21bb4b86a75c9010ba0d0cd0cfec';

function parseArgs(argv) {
  const args = { lsb: null, keys: null, out: path.join(__dirname, '..', 'data', 'treasure.json') };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--lsb') args.lsb = argv[++i];
    else if (argv[i] === '--keys') args.keys = argv[++i];
    else if (argv[i] === '--out') args.out = argv[++i];
  }
  return args;
}

/** Splits a Lua file into its top-level `local <name> = { ... }` sections. */
function luaSections(source) {
  const sections = {};
  const re = /local\s+(\w+)\s*=\s*\{/g;
  let match;
  const starts = [];
  while ((match = re.exec(source)) !== null) {
    starts.push({ name: match[1], index: match.index });
  }
  for (let i = 0; i < starts.length; i++) {
    const end = i + 1 < starts.length ? starts[i + 1].index : source.length;
    sections[starts[i].name] = source.slice(starts[i].index, end);
  }
  return sections;
}

/** zone const name (e.g. KUFTAL_TUNNEL) -> zone id, from zone_settings.sql. */
function parseZoneIds(sql) {
  const map = {};
  const re = /VALUES\s*\((\d+),'[^']*',\d+,'([^']+)'\)/g;
  let m;
  while ((m = re.exec(sql)) !== null) {
    const constName = m[2].replace(/\\'/g, "'").toUpperCase().replace(/'/g, '').replace(/[\s-]+/g, '_');
    map[constName] = parseInt(m[1], 10);
  }
  return map;
}

/** item const name -> item id, from scripts/enum/item.lua. */
function parseItemIds(lua) {
  const map = {};
  const re = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(\d+),/gm;
  let m;
  while ((m = re.exec(lua)) !== null) {
    map[m[1]] = parseInt(m[2], 10);
  }
  return map;
}

/** keyTable: zone const -> { chest: itemConst|null, coffer: itemConst|null }. */
function parseKeyTable(section) {
  const out = {};
  const re = /\[xi\.zone\.([A-Z0-9_]+)\s*\]\s*=\s*\{\s*([^,]+),\s*([^}]+)\}/g;
  let m;
  while ((m = re.exec(section)) !== null) {
    const pick = (token) => {
      const t = token.trim();
      if (t === '0') return null;
      const im = /xi\.item\.([A-Z0-9_]+)/.exec(t);
      return im ? im[1] : null;
    };
    out[m[1]] = { chest: pick(m[2]), coffer: pick(m[3]) };
  }
  return out;
}

/** levelTable: zone const -> { chest: number, coffer: number }. */
function parseLevelTable(section) {
  const out = {};
  const re = /\[xi\.zone\.([A-Z0-9_]+)\s*\]\s*=\s*\{\s*(\d+),\s*(\d+)\s*\}/g;
  let m;
  while ((m = re.exec(section)) !== null) {
    out[m[1]] = { chest: parseInt(m[2], 10), coffer: parseInt(m[3], 10) };
  }
  return out;
}

/** posTable: zone const -> { chest: [[x,y,z]..], coffer: [[x,y,z]..] }. */
function parsePosTable(section) {
  const out = {};
  const zoneRe = /\[xi\.zone\.([A-Z0-9_]+)\]/g;
  const zones = [];
  let m;
  while ((m = zoneRe.exec(section)) !== null) {
    zones.push({ name: m[1], index: m.index });
  }
  for (let i = 0; i < zones.length; i++) {
    const end = i + 1 < zones.length ? zones[i + 1].index : section.length;
    const block = section.slice(zones[i].index, end);
    const entry = {};
    const typeRe = /\[treasureType\.(CHEST|COFFER)\]\s*=\s*\{([\s\S]*?)\n\s*\},/g;
    let tm;
    while ((tm = typeRe.exec(block)) !== null) {
      const points = [];
      const pointRe = /\{\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,\s*-?\d+\s*\}/g;
      let pm;
      while ((pm = pointRe.exec(tm[2])) !== null) {
        points.push([parseFloat(pm[1]), parseFloat(pm[2]), parseFloat(pm[3])]);
      }
      entry[tm[1].toLowerCase()] = points;
    }
    out[zones[i].name] = entry;
  }
  return out;
}

function titleFromConst(itemConst) {
  return itemConst
    .split('_')
    .map((w) => w.charAt(0) + w.slice(1).toLowerCase())
    .join(' ');
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.lsb) {
    console.error('extract-treasure: --lsb <path-to-lsb-checkout> is required');
    process.exit(1);
  }
  const warnings = [];

  let lsbCommit = 'unknown';
  try {
    lsbCommit = execFileSync('git', ['-C', args.lsb, 'rev-parse', 'HEAD'], { encoding: 'utf-8' }).trim();
  } catch { /* not a git checkout: commit stays unknown */ }
  if (lsbCommit !== PINNED_LSB_COMMIT) {
    warnings.push(`LSB checkout is at ${lsbCommit}, pinned commit is ${PINNED_LSB_COMMIT}`);
  }

  const treasureLua = fs.readFileSync(path.join(args.lsb, 'scripts', 'globals', 'treasure.lua'), 'utf-8');
  const itemLua = fs.readFileSync(path.join(args.lsb, 'scripts', 'enum', 'item.lua'), 'utf-8');
  const zoneSql = fs.readFileSync(path.join(args.lsb, 'sql', 'zone_settings.sql'), 'utf-8');

  const sections = luaSections(treasureLua);
  const zoneIds = parseZoneIds(zoneSql);
  const itemIds = parseItemIds(itemLua);
  const keyTable = parseKeyTable(sections.keyTable || '');
  const levelTable = parseLevelTable(sections.levelTable || '');
  const posTable = parsePosTable(sections.posTable || '');

  let research = null;
  if (args.keys) {
    research = JSON.parse(fs.readFileSync(args.keys, 'utf-8'));
  }

  const data = {
    _meta: {
      description: 'Treasure chest/coffer candidate spawn points, key items and lockpick levels per zone.',
      source: 'LandSandBoat scripts/globals/treasure.lua (GPL-3.0), extracted by scripts/extract-treasure.js; the Lua source is not part of this repo.',
      lsbCommit,
      keysSource: research ? 'BG Wiki / FFXIclopedia crawl (2026-12-27), item ids cross-verified' : 'LandSandBoat keyTable only',
      generatedAt: new Date().toISOString().slice(0, 10),
    },
  };

  let pointCount = 0;
  for (const [zoneConst, points] of Object.entries(posTable)) {
    const zoneId = zoneIds[zoneConst];
    if (zoneId === undefined) {
      warnings.push(`posTable zone ${zoneConst} not found in zone_settings.sql — skipped`);
      continue;
    }
    const entry = {};
    for (const type of ['chest', 'coffer']) {
      if (Array.isArray(points[type]) && points[type].length > 0) {
        entry[type] = points[type];
        pointCount += points[type].length;
      }
    }
    if (Object.keys(entry).length === 0) continue;

    const keys = { chest: null, coffer: null };
    const lsbKeys = keyTable[zoneConst] || { chest: null, coffer: null };
    const researchZone = research && research.zones ? research.zones[String(zoneId)] : null;
    for (const type of ['chest', 'coffer']) {
      const researched = researchZone ? researchZone[type] : null;
      if (researched) {
        keys[type] = {
          // BG Wiki files classic keys under their abbreviated log
          // names ("Bdx. Coffer Key"); the item const always expands
          // to the full proper name, so prefer it in that case.
          name: /[._]/.test(researched.title) && researched.itemConst
            ? titleFromConst(researched.itemConst)
            : researched.title,
          itemId: researched.itemId,
          droppedBy: researched.droppedBy || [],
          soldBy: researched.soldBy || [],
        };
        if (researched.possibleTreasure) keys[type].possibleTreasure = researched.possibleTreasure;
        if (researched.dropNote) keys[type].dropNote = researched.dropNote;
        const lsbId = lsbKeys[type] ? itemIds[lsbKeys[type]] : undefined;
        if (lsbId !== undefined && lsbId !== researched.itemId) {
          warnings.push(`zone ${zoneId} ${type}: research itemId ${researched.itemId} != LSB ${lsbId}`);
        }
      } else if (lsbKeys[type]) {
        keys[type] = {
          name: titleFromConst(lsbKeys[type]),
          itemId: itemIds[lsbKeys[type]] ?? null,
          droppedBy: [],
          soldBy: [],
        };
      }
    }
    entry.keys = keys;
    const levels = levelTable[zoneConst];
    entry.levels = levels ? { chest: levels.chest, coffer: levels.coffer } : { chest: 0, coffer: 0 };
    data[String(zoneId)] = entry;
  }

  const zoneKeys = Object.keys(data).filter((k) => k !== '_meta').sort((a, b) => Number(a) - Number(b));
  const sorted = { _meta: data._meta };
  for (const k of zoneKeys) sorted[k] = data[k];

  fs.writeFileSync(args.out, JSON.stringify(sorted, null, 1) + '\n');
  console.log(`extract-treasure: wrote ${args.out} — ${zoneKeys.length} zones, ${pointCount} points, LSB ${lsbCommit.slice(0, 7)}`);
  for (const w of warnings) {
    console.warn(`  warning: ${w}`);
  }
}

if (require.main === module) {
  main();
}

module.exports = { parseZoneIds, parseItemIds, parseKeyTable, parseLevelTable, parsePosTable, PINNED_LSB_COMMIT };
