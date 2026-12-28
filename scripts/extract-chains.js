#!/usr/bin/env node
'use strict';

/**
 * Pop-chain extractor (issue #58): builds data/chains.json for
 * every force-popped NM the server data can substantiate, not
 * just the hand-curated routes.
 *
 * Sources (all LandSandBoat, pinned checkout):
 *   - scripts/zones/<Zone>/npcs/*.lua — the ??? trade handlers:
 *     the items a pop takes (npcUtil.tradeHas / tradeHasExactly /
 *     tradeMatches / trade:hasItemQty) and the mob it spawns
 *     (npcUtil.popFromQM / SpawnMob with an ID.mob reference,
 *     including one level of `local x = ID.mob.Y` indirection).
 *   - data/zones/<zone>/mobs.yaml — loot tables: which mobs drop
 *     each pop item. Notorious droppers become navigable NM
 *     steps; regular-mob droppers become text sources.
 *   - scripts/enum/item.lua — item ids for the consts.
 *   - sql/zone_settings.sql — zone directory -> zone id.
 *
 * Merge rule: hand-curated chains (the existing data/chains.json,
 * e.g. the verified Sky route) always win; generated chains only
 * fill targets that have none. A generated chain whose target has
 * no record in data/nms.json is dropped (the panel could never
 * show it), as is a pop whose trade or spawn the parser cannot
 * resolve — every skip is counted in the report.
 *
 * Known gaps (counted or structural, never silently invented):
 * Voidwatch progression (clears and key items, not item trades),
 * pops scripted inside mob files rather than npc files, pops
 * gated on key items, and SpawnMob offset references.
 *
 * Usage:
 *   extract-chains.js --lsb <landSandBoat dir>
 *                     [--nms <data/nms.json>] [--curated <data/chains.json>]
 *                     [--out <file>] [--report <file>]
 */

const fs = require('fs');
const path = require('path');
const { parseMobsYaml, humanize, normalizeName } = require('./extract-nms');

/** zone_settings.sql: sql name (lowercased) -> zone id. */
function parseZoneSettings(sql) {
  const map = new Map();
  const re = /VALUES\s*\((\d+),'[^']*',\d+,'([^']+)'\)/g;
  let m;
  while ((m = re.exec(sql)) !== null) {
    map.set(m[2].replace(/\\'/g, "'").toLowerCase(), parseInt(m[1], 10));
  }
  return map;
}

/** scripts/enum/item.lua: CONST -> numeric id. */
function parseItemEnum(lua) {
  const map = new Map();
  const re = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(\d+),/gm;
  let m;
  while ((m = re.exec(lua)) !== null) map.set(m[1], parseInt(m[2], 10));
  return map;
}

const ITEM_NAME_OVERRIDES = {
  FLASK_OF_ROMAEVE_SPRING_WATER: "Flask of Ro'Maeve Spring Water",
};
const SMALL_WORDS = new Set(['of', 'the', 'and']);

/** "GEM_OF_THE_NORTH" -> "Gem of the North". */
function itemDisplayName(itemConst) {
  if (ITEM_NAME_OVERRIDES[itemConst]) return ITEM_NAME_OVERRIDES[itemConst];
  return humanize(itemConst.toLowerCase())
    .split(' ')
    .map((word, i) => (i > 0 && SMALL_WORDS.has(word.toLowerCase()) ? word.toLowerCase() : word))
    .join(' ');
}

/** Captures the balanced-paren argument text of a call starting at `openIdx`. */
function callArguments(text, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')') {
      depth--;
      if (depth === 0) return text.slice(openIdx + 1, i);
    }
  }
  return text.slice(openIdx + 1);
}

/**
 * The items a trade handler takes: [{ const, qty }], deduped by
 * const (largest qty wins). Covers tradeHas / tradeHasExactly
 * (single const or a { ... } list), tradeMatches ({ { const, qty }
 * } entries), trade:hasItemQty(const, qty), and the raw numeric
 * item ids some scripts use instead of consts ({ { 1872, 12 } },
 * { 1186, { 1187, 3 } }) — ids resolve through idToConst and are
 * only accepted when the enum knows them.
 */
function extractTradeItems(block, idToConst) {
  const found = []; // { pos, itemConst, qty }
  const add = (pos, itemConst, qty) => found.push({ pos, itemConst, qty });
  const callRe = /(tradeHasExactly|tradeHas|tradeMatches|hasItemQty)\s*\(/g;
  let m;
  while ((m = callRe.exec(block)) !== null) {
    const args = callArguments(block, m.index + m[0].length - 1);
    const base = m.index + m[0].length;
    // { item, qty } pairs first (const or raw id); their spans are
    // remembered so the numbers inside are not re-read standalone.
    const pairSpans = [];
    const pairRe = /\{\s*(?:xi\.item\.([A-Z0-9_]+)|(\d{3,5}))\s*,\s*(\d+)\s*\}/g;
    let e;
    while ((e = pairRe.exec(args)) !== null) {
      pairSpans.push([e.index, e.index + e[0].length]);
      if (e[1]) add(base + e.index, e[1], parseInt(e[3], 10));
      else if (idToConst && idToConst.has(Number(e[2]))) add(base + e.index, idToConst.get(Number(e[2])), parseInt(e[3], 10));
    }
    const inPair = (pos) => pairSpans.some(([a, b]) => pos >= a && pos < b);
    if (m[1] === 'hasItemQty') {
      const single = /xi\.item\.([A-Z0-9_]+)\s*,\s*(\d+)/.exec(args);
      if (single) add(base + single.index, single[1], parseInt(single[2], 10));
    }
    const itemRe = /xi\.item\.([A-Z0-9_]+)/g;
    while ((e = itemRe.exec(args)) !== null) {
      if (!inPair(e.index)) add(base + e.index, e[1], 1);
    }
    if (idToConst) {
      const idRe = /(?<![\w.])(\d{3,5})(?![\w.])/g;
      while ((e = idRe.exec(args)) !== null) {
        const id = Number(e[1]);
        if (!inPair(e.index) && idToConst.has(id)) add(base + e.index, idToConst.get(id), 1);
      }
    }
  }
  // Document order, deduped by const (largest qty wins).
  found.sort((a, b) => a.pos - b.pos);
  const byConst = new Map();
  for (const { itemConst, qty } of found) {
    byConst.set(itemConst, Math.max(byConst.get(itemConst) || 1, qty));
  }
  return [...byConst.entries()].map(([itemConst, qty]) => ({ const: itemConst, qty }));
}

/** The target mob of one spawn call: the first ID.mob in its args. */
function spawnTarget(args, locals) {
  const direct = /ID\.mob\.([A-Z0-9_]+)/.exec(args);
  if (direct) return direct[1];
  const varName = /^\s*(?:[^,]*,\s*){2}([A-Za-z_]\w*)\s*(?:,|$)/.exec(args)
    || /^\s*([A-Za-z_]\w*)\s*(?:,|$)/.exec(args);
  if (varName && locals.has(varName[1])) return locals.get(varName[1]);
  return null;
}

/**
 * The pops inside one onTrade block: [{ items, mob }]. A block
 * may pop different mobs for different trades (Behemoth vs King
 * Behemoth on one ???), so the block is segmented at each spawn
 * call and each segment's trade items pair with its own spawn.
 * A spawn call whose mob argument is a table ({ NM, pets... })
 * targets the first entry — the rest are the NM's pets.
 */
function extractPops(block, fileText, idToConst) {
  const locals = new Map();
  const localRe = /local\s+(\w+)\s*=\s*ID\.mob\.([A-Z0-9_]+)/g;
  let m;
  while ((m = localRe.exec(fileText)) !== null) locals.set(m[1], m[2]);
  const pops = [];
  const spawnRe = /(?:popFromQM|SpawnMob)\s*\(/g;
  let prevEnd = 0;
  while ((m = spawnRe.exec(block)) !== null) {
    const args = callArguments(block, m.index + m[0].length - 1);
    const mob = spawnTarget(args, locals);
    if (!mob) continue;
    const segment = block.slice(prevEnd, m.index);
    pops.push({ items: extractTradeItems(segment, idToConst), mob });
    prevEnd = m.index + m[0].length + args.length;
  }
  return pops;
}

/** Splits a lua file into its onTrade handler blocks. */
function tradeBlocks(fileText) {
  const blocks = [];
  const re = /onTrade\s*=\s*function|function\s+\w*[:.]onTrade|function\s+onTrade\s*\(/g;
  let m;
  const starts = [];
  while ((m = re.exec(fileText)) !== null) starts.push(m.index);
  for (let i = 0; i < starts.length; i++) {
    const end = i + 1 < starts.length ? starts[i + 1] : fileText.length;
    blocks.push(fileText.slice(starts[i], end));
  }
  return blocks;
}

/**
 * Builds the steps for one pop from the loot index.
 * lootIndex: Map itemConst -> [{ zoneId, name, notorious, hasRecord }]
 * (name = the NM/mob display name; hasRecord = exists in nms.json).
 */
function buildSteps(items, target, lootIndex, itemIds, report, zoneNameOf) {
  const steps = [];
  for (const { const: itemConst, qty } of items) {
    const step = { item: itemDisplayName(itemConst) };
    const itemId = itemIds.get(itemConst);
    if (itemId !== undefined) step.itemId = itemId;
    if (qty > 1) step.qty = qty;
    const droppers = (lootIndex.get(itemConst) || []).filter((d) => d.name !== target.name || d.zoneId !== target.zoneId);
    const nmDroppers = droppers.filter((d) => d.notorious && d.hasRecord);
    if (nmDroppers.length > 0) {
      nmDroppers.sort((a, b) => a.name.localeCompare(b.name));
      const chosen = nmDroppers.find((d) => d.zoneId === target.zoneId) || nmDroppers[0];
      if (nmDroppers.length > 1) {
        report.ambiguousDroppers.push(
          `${target.name}: ${step.item} drops from ${nmDroppers.map((d) => d.name).join(', ')} — using ${chosen.name}`
        );
      }
      step.from = { zoneId: chosen.zoneId, name: chosen.name };
    } else if (droppers.length > 0) {
      const mob = droppers[0];
      const zoneName = zoneNameOf ? zoneNameOf(mob.zoneId) : null;
      step.from = { text: zoneName ? `Dropped by ${mob.name} (regular mob, ${zoneName})` : `Dropped by ${mob.name} (regular mob)` };
    } else {
      step.from = { text: 'No mob drop in the server data (quest, craft or vendor)' };
    }
    steps.push(step);
  }
  return steps;
}

function main(argv) {
  const args = { lsb: null, nms: null, curated: null, out: null, report: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--lsb') args.lsb = argv[++i];
    else if (argv[i] === '--nms') args.nms = argv[++i];
    else if (argv[i] === '--curated') args.curated = argv[++i];
    else if (argv[i] === '--out') args.out = argv[++i];
    else if (argv[i] === '--report') args.report = argv[++i];
  }
  if (!args.lsb) {
    console.error('Usage: extract-chains.js --lsb <landSandBoat dir> [--nms <file>] [--curated <file>] [--out <file>] [--report <file>]');
    process.exit(1);
  }
  const dataDir = path.join(__dirname, '..', 'data');
  args.nms = args.nms || path.join(dataDir, 'nms.json');
  args.curated = args.curated || path.join(dataDir, 'chains.json');
  args.out = args.out || path.join(dataDir, 'chains.json');

  const report = {
    npcFilesScanned: 0, tradeBlocks: 0, popsFound: 0,
    skippedNoRecord: [], skippedOffset: [],
    skippedNoItems: [], ambiguousDroppers: [], unresolvedItems: [],
    generated: 0, curatedKept: 0,
  };

  const zoneIds = parseZoneSettings(fs.readFileSync(path.join(args.lsb, 'sql', 'zone_settings.sql'), 'utf8'));
  const zonesWithMapsPath = path.join(dataDir, 'zonesWithMaps.json');
  const zonesWithMaps = fs.existsSync(zonesWithMapsPath) ? JSON.parse(fs.readFileSync(zonesWithMapsPath, 'utf8')) : {};
  const zoneNameOf = (zoneId) => {
    const zone = zonesWithMaps[String(zoneId)];
    return zone && zone.mapName ? zone.mapName.replace(/_/g, ' ') : null;
  };
  const itemIds = parseItemEnum(fs.readFileSync(path.join(args.lsb, 'scripts', 'enum', 'item.lua'), 'utf8'));
  const idToConst = new Map([...itemIds.entries()].map(([itemConst, id]) => [id, itemConst]));
  const nmsData = JSON.parse(fs.readFileSync(args.nms, 'utf8'));
  const nmRecordIn = (zoneId, displayName) => {
    const entry = nmsData[String(zoneId)];
    if (!entry || !Array.isArray(entry.nms)) return null;
    const norm = normalizeName(displayName);
    return entry.nms.find((n) => normalizeName(n.name) === norm) || null;
  };

  // Loot index from every zone's mobs.yaml.
  const lootIndex = new Map();
  const zonesDir = path.join(args.lsb, 'data', 'zones');
  for (const dir of fs.readdirSync(zonesDir)) {
    const zoneId = zoneIds.get(dir.toLowerCase());
    if (zoneId === undefined) continue;
    const file = path.join(zonesDir, dir, 'mobs.yaml');
    if (!fs.existsSync(file)) continue;
    const { templates } = parseMobsYaml(fs.readFileSync(file, 'utf8'));
    for (const [key, template] of templates) {
      const display = template.displayName || humanize(key);
      const notorious = Array.isArray(template.types) && template.types.includes('notorious');
      const record = nmRecordIn(zoneId, display);
      for (const drop of template.drops || []) {
        const rawItem = typeof drop === 'string' ? drop : drop.item;
        if (!rawItem) continue;
        const itemConst = /^\d+$/.test(String(rawItem))
          ? [...itemIds.entries()].find(([, id]) => id === Number(rawItem))?.[0]
          : String(rawItem).toUpperCase();
        if (!itemConst) continue;
        if (!lootIndex.has(itemConst)) lootIndex.set(itemConst, []);
        lootIndex.get(itemConst).push({ zoneId, name: record ? record.name : display, notorious, hasRecord: Boolean(record) });
      }
    }
  }

  // Pop scan over every zone's npc scripts.
  const generated = new Map(); // "zoneId" -> Map(name -> chain)
  const scriptsZones = path.join(args.lsb, 'scripts', 'zones');
  for (const dir of fs.readdirSync(scriptsZones)) {
    const zoneId = zoneIds.get(dir.toLowerCase());
    if (zoneId === undefined) continue;
    const npcDir = path.join(scriptsZones, dir, 'npcs');
    if (!fs.existsSync(npcDir)) continue;
    for (const file of fs.readdirSync(npcDir)) {
      if (!file.endsWith('.lua')) continue;
      const text = fs.readFileSync(path.join(npcDir, file), 'utf8');
      report.npcFilesScanned++;
      for (const block of tradeBlocks(text)) {
        report.tradeBlocks++;
        for (const pop of extractPops(block, text, idToConst)) {
          if (pop.mob.endsWith('_OFFSET')) {
            report.skippedOffset.push(`${dir}/${file} -> ${pop.mob}`);
            continue;
          }
          if (pop.items.length === 0) {
            report.skippedNoItems.push(`${dir}/${file} -> ${pop.mob}`);
            continue;
          }
          report.popsFound++;
          const targetRecord = nmRecordIn(zoneId, humanize(pop.mob));
          if (!targetRecord) {
            report.skippedNoRecord.push(`${humanize(pop.mob)} (zone ${zoneId})`);
            continue;
          }
          for (const item of pop.items) {
            if (!itemIds.has(item.const)) report.unresolvedItems.push(`${item.const} (${targetRecord.name})`);
          }
          const target = { zoneId, name: targetRecord.name };
          const steps = buildSteps(pop.items, target, lootIndex, itemIds, report, zoneNameOf);
          if (!generated.has(String(zoneId))) generated.set(String(zoneId), new Map());
          // First script wins for a target; later duplicates are
          // the same pop seen through another ??? in the same zone.
          if (!generated.get(String(zoneId)).has(target.name)) {
            generated.get(String(zoneId)).set(target.name, { steps });
          }
        }
      }
    }
  }

  // Merge: curated entries win per target. Entries a previous
  // run generated are listed in _meta.generated and are NOT
  // treated as curated — they regenerate (or drop out when
  // their pop no longer resolves).
  let curated = {};
  if (fs.existsSync(args.curated)) {
    try { curated = JSON.parse(fs.readFileSync(args.curated, 'utf8')); } catch { curated = {}; }
  }
  const regenerable = new Set(
    curated._meta && Array.isArray(curated._meta.generated) ? curated._meta.generated : []
  );
  const zoneEntries = {};
  const generatedKeys = [];
  const zoneKeys = new Set([...Object.keys(curated).filter((k) => k !== '_meta'), ...generated.keys()]);
  for (const zoneKey of [...zoneKeys].sort((a, b) => Number(a) - Number(b))) {
    zoneEntries[zoneKey] = {};
    const names = new Set([
      ...Object.keys(curated[zoneKey] || {}),
      ...(generated.get(zoneKey) ? [...generated.get(zoneKey).keys()] : []),
    ]);
    for (const name of [...names].sort()) {
      const key = `${zoneKey}:${name}`;
      if (curated[zoneKey] && curated[zoneKey][name] && !regenerable.has(key)) {
        zoneEntries[zoneKey][name] = curated[zoneKey][name];
        report.curatedKept++;
      } else if (generated.get(zoneKey) && generated.get(zoneKey).has(name)) {
        zoneEntries[zoneKey][name] = generated.get(zoneKey).get(name);
        generatedKeys.push(key);
        report.generated++;
      }
      // A previously generated entry whose pop no longer
      // resolves simply drops out.
    }
    if (Object.keys(zoneEntries[zoneKey]).length === 0) delete zoneEntries[zoneKey];
  }
  const out = {
    _meta: {
      source: 'Hand-curated entries plus scripts/extract-chains.js output (LandSandBoat). Entries listed in "generated" are regenerated on each run; everything else is curated and always wins.',
      generated: generatedKeys.sort(),
    },
    ...zoneEntries,
  };

  fs.writeFileSync(args.out, `${JSON.stringify(out, null, 2)}\n`, 'utf8');
  const total = report.generated + report.curatedKept;
  const lines = [
    `extract-chains: ${args.out}`,
    `  npc files scanned: ${report.npcFilesScanned}, trade blocks: ${report.tradeBlocks}, pops resolved: ${report.popsFound}`,
    `  chains written: ${total} (${report.generated} generated, ${report.curatedKept} curated kept)`,
    `  skipped — target has no NM record: ${report.skippedNoRecord.length}`,
    `  skipped — offset spawn reference: ${report.skippedOffset.length}`,
    `  skipped — handler with a spawn but no trade items: ${report.skippedNoItems.length}`,
    `  ambiguous droppers (first used, see report): ${report.ambiguousDroppers.length}`,
    `  trade items missing from the item enum: ${report.unresolvedItems.length}`,
  ];
  console.log(lines.join('\n'));
  if (args.report) {
    fs.writeFileSync(args.report, `${lines.join('\n')}\n\n${JSON.stringify(report, null, 2)}\n`, 'utf8');
    console.log(`  full report: ${args.report}`);
  }
  return report;
}

if (require.main === module) {
  main(process.argv.slice(2));
}

module.exports = {
  parseZoneSettings, parseItemEnum, itemDisplayName,
  extractTradeItems, extractPops, spawnTarget, tradeBlocks, buildSteps,
};
