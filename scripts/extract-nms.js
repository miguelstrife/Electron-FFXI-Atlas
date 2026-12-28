#!/usr/bin/env node
/**
 * extract-nms.js — builds data/nms.json for the Atlas (issue #45).
 *
 * Sources, merged per zone:
 *   - LandSandBoat (pinned checkout, GPL-3.0): data/zones/<zone>/
 *     mobs.yaml (templates flagged `notorious`, their loot, and the
 *     static spawn entries: exact `at` points or `region` references)
 *     and regions.yaml (spawn-area polygons, exact game coordinates).
 *   - The NM wiki research crawl (BG Wiki zone tables): spawn kind
 *     (lottery / timed / quest / …), lottery placeholders, levels and
 *     grid references for NMs LandSandBoat spawns only by script
 *     (e.g. Capricious Cassie has no static spawn entry at all).
 *
 * The YAML files are machine-generated with a stable layout, so a
 * small indentation-based parser is used instead of a YAML library
 * (same approach as extract-treasure.js for Lua/SQL). Anything the
 * parser cannot understand is skipped, never guessed.
 *
 * Output shape (data/nms.json):
 *   { _meta: {...},
 *     "<zoneId>": { "nms": [ {
 *       name, species, level: [min, max] | null,
 *       kind: "lottery" | "timed" | "quest" | ... | null,
 *       placeholders: [names], drops: [names],
 *       spawns: [ { point: [x, height, z] }
 *               | { area: { poly: [[x, z], ...], center: [x, height, z] } } ],
 *       grid: "(E/F-8/9)" | null,
 *       confidence: "lsb" | "wiki"
 *     } ] } }
 *
 * Usage:
 *   node scripts/extract-nms.js --lsb <landSandBoat dir> \
 *       [--wiki <research nms.json>] [--out data/nms.json]
 */
'use strict';

const fs = require('fs');
const path = require('path');

/** "valkurm_emperor" / "Valkurm_Emperor" -> "Valkurm Emperor". */
function humanize(raw) {
  return String(raw)
    .replace(/[_-]+/g, ' ')
    .trim()
    .split(/\s+/)
    .map((w) => (w.length ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ');
}

/** Name matching across sources: case/punctuation-insensitive. */
function normalizeName(name) {
  return String(name).toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Parses a flow list like "[29, 30]" or "[notorious, event]". */
function parseFlowList(text) {
  const m = /\[([^\]]*)\]/.exec(text);
  if (!m) return [];
  return m[1].split(',').map((s) => s.trim()).filter(Boolean);
}

function parseFlowNumbers(text) {
  return parseFlowList(text).map(Number).filter(Number.isFinite);
}

/**
 * Parses one zone's mobs.yaml (templates + spawns sections only).
 * Returns { templates: Map, spawns: [] }.
 */
function parseMobsYaml(text) {
  const templates = new Map();
  const spawns = [];
  let section = null;
  let current = null; // current template object
  let currentSpawn = null;
  let inDrops = false;

  for (const line of text.split('\n')) {
    if (/^\S/.test(line)) {
      section = line.startsWith('templates:') ? 'templates' : line.startsWith('spawns:') ? 'spawns' : null;
      current = null;
      currentSpawn = null;
      inDrops = false;
      continue;
    }
    if (section === 'templates') {
      const block = /^  ([^\s:][^:]*):\s*$/.exec(line);
      if (block) {
        current = { key: block[1].trim(), displayName: null, species: null, types: [], drops: [] };
        templates.set(current.key, current);
        inDrops = false;
        continue;
      }
      if (!current) continue;
      const field = /^    ([a-z_]+):\s*(.*)$/.exec(line);
      if (field) {
        const [, key, value] = field;
        if (key === 'display_name') current.displayName = value.replace(/^["']|["']$/g, '');
        else if (key === 'species') current.species = value.trim();
        else if (key === 'type') current.types = parseFlowList(value);
        continue;
      }
      if (/^      drops:\s*$/.test(line)) { inDrops = true; continue; }
      if (/^      [a-z_]+:/.test(line)) { inDrops = false; }
      if (inDrops) {
        const item = /^\s+item:\s+(\S+)\s*$/.exec(line);
        if (item) current.drops.push(item[1]);
      }
    } else if (section === 'spawns') {
      const block = /^  (\d+):\s*$/.exec(line);
      if (block) {
        currentSpawn = { template: null, script: null, at: null, region: null, level: null };
        spawns.push(currentSpawn);
        continue;
      }
      if (!currentSpawn) continue;
      const field = /^    ([a-z_]+):\s*(.*)$/.exec(line);
      if (!field) continue;
      const [, key, value] = field;
      if (key === 'template') currentSpawn.template = value.trim();
      else if (key === 'script') currentSpawn.script = value.trim();
      else if (key === 'at') {
        const nums = parseFlowNumbers(value);
        if (nums.length >= 3) currentSpawn.at = [nums[0], nums[1], nums[2]];
      } else if (key === 'region') currentSpawn.region = value.trim();
      else if (key === 'level') {
        const nums = parseFlowNumbers(value);
        if (nums.length >= 1) currentSpawn.level = [nums[0], nums.length > 1 ? nums[1] : nums[0]];
      }
    }
  }
  return { templates, spawns };
}

/**
 * Parses one zone's regions.yaml: name -> first poly ring [[x,y,z],...].
 * Holes are ignored (they are sub-areas to exclude, not spawn space
 * the outline needs).
 */
function parseRegionsYaml(text) {
  const regions = new Map();
  let current = null;
  let inPoly = false;
  for (const line of text.split('\n')) {
    const block = /^  ([^\s:][^:]*):\s*$/.exec(line);
    if (block) {
      current = block[1].trim();
      if (!regions.has(current)) regions.set(current, []);
      inPoly = false;
      continue;
    }
    if (!current) continue;
    if (/^    poly:\s*$/.test(line)) { inPoly = true; continue; }
    if (/^    [a-z_]+:/.test(line)) { inPoly = false; continue; }
    if (inPoly) {
      const point = /^      - \[([^\]]*)\]\s*$/.exec(line);
      if (point) {
        const nums = point[1].split(',').map(Number);
        if (nums.length >= 3 && nums.every(Number.isFinite)) regions.get(current).push(nums);
      }
    }
  }
  return regions;
}

/** Centroid of a polygon ring (average of vertices). */
function polyCenter(poly) {
  let x = 0, y = 0, z = 0;
  for (const p of poly) { x += p[0]; y += p[1]; z += p[2]; }
  const n = Math.max(1, poly.length);
  return [x / n, y / n, z / n];
}

/** Evenly downsamples a ring to at most `max` vertices. */
function downsample(poly, max = 24) {
  if (poly.length <= max) return poly;
  const step = poly.length / max;
  const out = [];
  for (let i = 0; i < max; i++) out.push(poly[Math.floor(i * step)]);
  return out;
}

/** Classifies a wiki spawn-condition string. */
function parseKind(spawnCondition) {
  const raw = String(spawnCondition || '');
  const clean = raw.replace(/^[:\s]+/, '').replace(/Category:[^#]*/g, '').trim();
  if (/lottery/i.test(clean)) return 'lottery';
  if (/timed/i.test(clean)) return 'timed';
  if (/quest/i.test(clean)) return 'quest';
  if (/mission/i.test(clean)) return 'mission';
  if (/unity/i.test(clean)) return 'unity';
  if (/voidwatch/i.test(clean)) return 'voidwatch';
  if (/bcnm|ksnm|battlefield/i.test(clean)) return 'battlefield';
  return clean ? 'other' : null;
}

const TIME_RANGE_RE = /(\d+(?:\.\d+)?)\s*[-–~]\s*(\d+(?:\.\d+)?)\s*(minutes?|mins?|hours?|hrs?)\b/i;
const EVERY_TIME_RE = /every\s+(\d+(?:\.\d+)?)\s*(minutes?|mins?|hours?|hrs?)\b/i;
const MINIMUM_TIME_RE = /(?:(\d+(?:\.\d+)?)\s*(minutes?|mins?|hours?|hrs?)\.?\s+minimum|minimum\s+(?:of\s+)?(\d+(?:\.\d+)?)\s*(minutes?|mins?|hours?|hrs?))/i;

function toMinutes(value, unit) {
  return Math.round(Number(value) * (/^min/i.test(unit) ? 1 : 60));
}

/**
 * Parses a respawn window out of a wiki spawn condition (issue
 * #46). All values are minutes.
 *
 * Timed NMs get a hard window: "Timed: 21-24 hrs." ->
 * { min: 1260, max: 1440 }; "Timed: 10-15 min." -> { min: 10,
 * max: 15 }. An "open window every N minutes/hours" phrase adds
 * `interval` (the kings' sub-windows).
 *
 * Lottery NMs are different: many carry a minimum wait after the
 * TOD before the placeholder can produce the NM again, and the
 * lottery then stays open until it pops — there is no closing
 * time. Those parse to an open-ended window { min, max: null }:
 * "Lottery: Devil Manta every 8 Hr." (Charybdis) -> { min: 480,
 * max: null }; "Lottery: Specter every 16-32 Hr." (the Shadows)
 * -> { min: 960, max: null }. Only minimums of 8 hours or more
 * are modelled: shorter "every X" figures on lottery NMs are the
 * placeholder's own cycle, not an eligibility lockout, and
 * presenting them as a countdown would mislead.
 *
 * Returns null when nothing sane is present — most NMs have no
 * documented window, and the TOD tracker treats those as
 * elapsed-time only.
 */
function parseWindow(spawnCondition, kind) {
  const raw = String(spawnCondition || '');
  const range = TIME_RANGE_RE.exec(raw);
  if (kind === 'lottery') {
    let min = null;
    if (range) {
      min = toMinutes(range[1], range[3]);
    } else {
      const every = EVERY_TIME_RE.exec(raw);
      const minimum = MINIMUM_TIME_RE.exec(raw);
      if (every) min = toMinutes(every[1], every[2]);
      else if (minimum) min = toMinutes(minimum[1] ?? minimum[3], minimum[2] ?? minimum[4]);
    }
    return min !== null && min >= 480 ? { min, max: null } : null;
  }
  if (!range) return null;
  const win = { min: toMinutes(range[1], range[3]), max: toMinutes(range[2], range[3]) };
  if (!(win.min > 0 && win.max > win.min)) return null;
  const iv = EVERY_TIME_RE.exec(raw);
  if (iv) {
    const ivMin = toMinutes(iv[1], iv[2]);
    if (ivMin > 0 && ivMin <= win.max - win.min) win.interval = ivMin;
  }
  return win;
}

/** Cleans the wiki placeholder list (drops template junk entries). */
function cleanPlaceholders(list) {
  if (!Array.isArray(list)) return [];
  return list
    .map((s) => String(s).trim())
    .filter((s) => s && s.length <= 40 && !/[:#{}]/.test(s));
}

/** "(E/F-8/9) Map 1" -> "(E/F-8/9)"; junk -> null. */
function cleanGrid(position) {
  const m = /\(([^)]*)\)/.exec(String(position || ''));
  if (!m) return null;
  const inner = m[1].trim();
  return /^[A-Za-z0-9][A-Za-z0-9\-/, ]*$/.test(inner) && /\d/.test(inner) ? `(${inner})` : null;
}

/** "29-30" -> [29, 30]; "52" -> [52, 52]; junk -> null. */
function parseWikiLevel(level) {
  const m = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(String(level || '').trim());
  if (!m) return null;
  return [Number(m[1]), m[2] ? Number(m[2]) : Number(m[1])];
}

/** zone_settings.sql: sql name (lowercased) -> zone id. */
function parseZoneSettings(sql) {
  const map = new Map();
  const re = /VALUES\s*\(\s*(\d+)\s*,\s*'[^']*'\s*,\s*\d+\s*,\s*'([^']+)'\s*\)/g;
  let m;
  while ((m = re.exec(sql)) !== null) {
    map.set(m[2].toLowerCase(), Number(m[1]));
  }
  return map;
}

/**
 * Builds one zone's NM list from its LSB files plus the wiki rows
 * for that zone (may be empty). Pure function — unit tested.
 */
/**
 * An NM whose mob script delegates to a server event system
 * (xi.events.<name>) is event-spawned — it is neither popped nor
 * roaming, and confusing it with a same-named regular NM is easy
 * (Kirin: Sky's in the Shrine vs the Strange Happenings one in
 * Ru'Aun). Returns the humanized event name, or null.
 */
function eventFromScript(luaText) {
  const m = /xi\.events\.([A-Za-z][A-Za-z0-9]*)/.exec(luaText || '');
  if (!m) return null;
  return m[1]
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/^./, (c) => c.toUpperCase());
}

function buildZoneNms(mobsText, regionsText, wikiNms, scriptEvents) {
  const { templates, spawns } = parseMobsYaml(mobsText);
  const regions = parseRegionsYaml(regionsText || '');

  const wikiByName = new Map();
  for (const w of wikiNms || []) {
    if (w && w.name) wikiByName.set(normalizeName(w.name), w);
  }

  const records = new Map(); // normalized name -> record
  const recordFor = (name) => {
    const key = normalizeName(name);
    if (!records.has(key)) {
      records.set(key, {
        name, species: null, level: null, kind: null, event: null,
        placeholders: [], drops: [], spawns: [], grid: null,
        confidence: 'lsb',
      });
    }
    return records.get(key);
  };

  // LSB notorious templates and their static spawns.
  for (const [key, tpl] of templates) {
    if (!tpl.types.includes('notorious')) continue;
    const name = tpl.displayName || humanize(key);
    const rec = recordFor(name);
    rec.species = tpl.species || rec.species;
    rec.drops = [...new Set(tpl.drops.map(humanize))].slice(0, 6);
    for (const spawn of spawns) {
      if (spawn.template !== key) continue;
      if (!rec.event && spawn.script && scriptEvents && scriptEvents.has(spawn.script)) {
        rec.event = scriptEvents.get(spawn.script);
      }
      if (spawn.level) {
        rec.level = rec.level
          ? [Math.min(rec.level[0], spawn.level[0]), Math.max(rec.level[1], spawn.level[1])]
          : spawn.level;
      }
      if (spawn.at) {
        if (!(spawn.at[0] === 1 && spawn.at[1] === 1 && spawn.at[2] === 1)) {
          rec.spawns.push({ point: spawn.at });
        }
      } else if (spawn.region && regions.has(spawn.region)) {
        const poly = regions.get(spawn.region);
        if (poly.length >= 3) {
          rec.spawns.push({
            area: {
              poly: downsample(poly).map((p) => [p[0], p[2]]),
              center: polyCenter(poly),
            },
          });
        }
      }
    }
  }

  // Wiki merge: kind/placeholders/grid/level for known NMs, and
  // wiki-only records for script-spawned NMs LSB has no template for.
  const matched = new Set();
  for (const [norm, w] of wikiByName) {
    const kind = parseKind(w.spawnCondition);
    const placeholders = cleanPlaceholders(w.placeholders);
    const grid = cleanGrid(w.position);
    if (records.has(norm)) {
      matched.add(norm);
      const rec = records.get(norm);
      rec.kind = kind;
      rec.placeholders = placeholders;
      rec.grid = grid;
      const win = parseWindow(w.spawnCondition, kind);
      if (win && (kind === 'timed' || kind === 'lottery')) rec.window = win;
      if (!rec.level) rec.level = parseWikiLevel(w.level);
      if (!rec.species && w.family) rec.species = String(w.family).toLowerCase();
    }
  }
  for (const [norm, w] of wikiByName) {
    if (matched.has(norm)) continue;
    if (/{{|}}/.test(w.name)) continue;
    const rec = recordFor(w.name);
    rec.confidence = 'wiki';
    rec.kind = parseKind(w.spawnCondition);
    const win = parseWindow(w.spawnCondition, rec.kind);
    if (win && (rec.kind === 'timed' || rec.kind === 'lottery')) rec.window = win;
    rec.placeholders = cleanPlaceholders(w.placeholders);
    rec.grid = cleanGrid(w.position);
    rec.level = parseWikiLevel(w.level);
    if (w.family) rec.species = String(w.family).toLowerCase();
  }

  return [...records.values()]
    .filter((r) => r.name && !/{{|}}/.test(r.name))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function main(argv) {
  const args = { lsb: null, wiki: null, out: path.join(__dirname, '..', 'data', 'nms.json') };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--lsb') args.lsb = argv[++i];
    else if (argv[i] === '--wiki') args.wiki = argv[++i];
    else if (argv[i] === '--out') args.out = argv[++i];
  }
  if (!args.lsb) {
    console.error('Usage: extract-nms.js --lsb <landSandBoat dir> [--wiki <nms.json>] [--out <file>]');
    process.exit(1);
  }

  const zoneIds = parseZoneSettings(fs.readFileSync(path.join(args.lsb, 'sql', 'zone_settings.sql'), 'utf8'));
  const appZonesPath = path.join(__dirname, '..', 'data', 'zonesWithMaps.json');
  const appZones = JSON.parse(fs.readFileSync(appZonesPath, 'utf8'));
  const wiki = args.wiki ? JSON.parse(fs.readFileSync(args.wiki, 'utf8')) : { zones: {} };

  // LSB commit, for provenance.
  let lsbCommit = 'unknown';
  try {
    lsbCommit = require('child_process')
      .execSync('git rev-parse HEAD', { cwd: args.lsb, encoding: 'utf8' })
      .trim();
  } catch { /* provenance only */ }

  const out = {
    _meta: {
      description: 'Notorious Monster spawns for the Atlas (issue #45). Exact points/areas from LandSandBoat; spawn kind, placeholders and grid refs curated from BG Wiki research.',
      source: 'LandSandBoat (GPL-3.0) + BG Wiki research crawl',
      lsbCommit,
      generatedAt: new Date().toISOString().slice(0, 10),
    },
  };

  let zonesWithData = 0;
  let nmTotal = 0;
  let withSpawns = 0;
  // Mob scripts live under scripts/zones/<Title_Case>/mobs while
  // the data uses snake_case dirs; index them case-insensitively.
  const scriptsZonesDir = path.join(args.lsb, 'scripts', 'zones');
  const scriptDirByLower = new Map();
  if (fs.existsSync(scriptsZonesDir)) {
    for (const d of fs.readdirSync(scriptsZonesDir)) scriptDirByLower.set(d.toLowerCase(), d);
  }
  const zonesDir = path.join(args.lsb, 'data', 'zones');
  for (const dir of fs.readdirSync(zonesDir).sort()) {
    const zoneId = zoneIds.get(dir.toLowerCase());
    if (zoneId === undefined || !appZones[String(zoneId)]) continue;
    const mobsPath = path.join(zonesDir, dir, 'mobs.yaml');
    if (!fs.existsSync(mobsPath)) continue;
    const regionsPath = path.join(zonesDir, dir, 'regions.yaml');
    const wikiZone = wiki.zones[String(zoneId)];
    let scriptEvents = null;
    const scriptDir = scriptDirByLower.get(dir.toLowerCase());
    if (scriptDir) {
      const mobsScriptDir = path.join(scriptsZonesDir, scriptDir, 'mobs');
      if (fs.existsSync(mobsScriptDir)) {
        scriptEvents = new Map();
        for (const f of fs.readdirSync(mobsScriptDir)) {
          if (!f.endsWith('.lua')) continue;
          const event = eventFromScript(fs.readFileSync(path.join(mobsScriptDir, f), 'utf8'));
          if (event) scriptEvents.set(f.slice(0, -4), event);
        }
      }
    }
    const nms = buildZoneNms(
      fs.readFileSync(mobsPath, 'utf8'),
      fs.existsSync(regionsPath) ? fs.readFileSync(regionsPath, 'utf8') : '',
      wikiZone ? wikiZone.nms : [],
      scriptEvents
    );
    if (nms.length === 0) continue;
    out[String(zoneId)] = { nms };
    zonesWithData++;
    nmTotal += nms.length;
    withSpawns += nms.filter((n) => n.spawns.length > 0).length;
  }

  fs.writeFileSync(args.out, JSON.stringify(out, null, 1) + '\n');
  console.log(`Wrote ${args.out}: ${zonesWithData} zones, ${nmTotal} NMs, ${withSpawns} with exact spawns.`);
}

if (require.main === module) {
  main(process.argv.slice(2));
}

module.exports = {
  humanize, normalizeName, parseMobsYaml, parseRegionsYaml,
  parseKind, parseWindow, cleanGrid, parseWikiLevel, buildZoneNms,
  eventFromScript,
};
