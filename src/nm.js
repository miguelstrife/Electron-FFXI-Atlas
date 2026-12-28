'use strict';

/**
 * Notorious Monster data access for the Atlas (issue #45).
 *
 * Wraps data/nms.json (built by scripts/extract-nms.js from
 * LandSandBoat + the BG Wiki research) behind a small store so the
 * renderer never touches the raw file. The store is defensive by
 * design, like the treasure store (issue #44): unusable input yields
 * a store with `available === false`, malformed zones/records/spawns
 * are skipped individually, and nothing here ever throws — the NM
 * layer must never be able to take the app down.
 *
 * Record shape (sanitized):
 *   { name, species, level: [min, max] | null, kind,
 *     placeholders: [], drops: [],
 *     spawns: [ { point: [x, height, z] }
 *             | { area: { poly: [[x, z], ...], center: [x, height, z] } } ],
 *     grid, confidence }
 *
 * Loaded as a classic script in the renderer (window.AtlasNm) and
 * required directly by the Node tests, same pattern as coords.js.
 */
(function (global) {
  function isFiniteNumber(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  function isPoint(v) {
    return Array.isArray(v) && v.length >= 3 && v.slice(0, 3).every(isFiniteNumber);
  }

  function cleanStrings(list, max = 8) {
    if (!Array.isArray(list)) return [];
    return list
      .filter((s) => typeof s === 'string' && s.trim().length > 0 && s.length <= 60)
      .map((s) => s.trim())
      .slice(0, max);
  }

  function sanitizeSpawn(raw) {
    if (raw === null || typeof raw !== 'object') return null;
    if (isPoint(raw.point)) {
      return { point: [raw.point[0], raw.point[1], raw.point[2]] };
    }
    if (raw.area && typeof raw.area === 'object') {
      const poly = Array.isArray(raw.area.poly)
        ? raw.area.poly.filter((p) => Array.isArray(p) && p.length >= 2 && isFiniteNumber(p[0]) && isFiniteNumber(p[1]))
        : [];
      if (poly.length >= 3 && isPoint(raw.area.center)) {
        return {
          area: {
            poly: poly.map((p) => [p[0], p[1]]),
            center: [raw.area.center[0], raw.area.center[1], raw.area.center[2]],
          },
        };
      }
    }
    return null;
  }

  function sanitizeNm(raw) {
    if (raw === null || typeof raw !== 'object') return null;
    if (typeof raw.name !== 'string' || raw.name.trim().length === 0) return null;
    const level =
      Array.isArray(raw.level) && raw.level.length >= 2 && raw.level.slice(0, 2).every(isFiniteNumber)
        ? [raw.level[0], raw.level[1]]
        : null;
    return {
      name: raw.name.trim(),
      species: typeof raw.species === 'string' && raw.species ? raw.species : null,
      level,
      kind: typeof raw.kind === 'string' && /^[a-z]+$/.test(raw.kind) ? raw.kind : null,
      event: typeof raw.event === 'string' && raw.event.trim().length > 0 && raw.event.length <= 60
        ? raw.event.trim()
        : null,
      placeholders: cleanStrings(raw.placeholders, 4),
      drops: cleanStrings(raw.drops, 6),
      spawns: Array.isArray(raw.spawns) ? raw.spawns.map(sanitizeSpawn).filter(Boolean) : [],
      grid: typeof raw.grid === 'string' && raw.grid.length <= 20 ? raw.grid : null,
      confidence: raw.confidence === 'wiki' ? 'wiki' : 'lsb',
      window: sanitizeWindow(raw.window),
    };
  }

  /**
   * Respawn window in minutes (issue #46), parsed by the extractor
   * from the wiki spawn condition ("Timed: 21-24 hrs."). Only a
   * sane { min, max, interval? } survives; anything else is null,
   * which the TOD tracker reads as "no known window".
   */
  function sanitizeWindow(raw) {
    if (raw === null || typeof raw !== 'object') return null;
    const { min, max, interval } = raw;
    if (!isFiniteNumber(min) || min <= 0) return null;
    // Open-ended window (lottery eligibility, issue #46): a
    // minimum wait and no closing time — max is null.
    if (max === null) return { min, max: null };
    if (!isFiniteNumber(max) || max <= min) return null;
    const out = { min, max };
    if (isFiniteNumber(interval) && interval > 0 && interval <= max - min) out.interval = interval;
    return out;
  }

  /**
   * Builds the store from parsed nms.json content (or anything else —
   * unusable input simply yields an unavailable store).
   */
  function createStore(raw) {
    const zones = new Map();
    if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const [zoneId, entry] of Object.entries(raw)) {
        if (zoneId === '_meta') continue;
        if (!/^\d+$/.test(zoneId)) continue;
        if (entry === null || typeof entry !== 'object' || !Array.isArray(entry.nms)) continue;
        const nms = entry.nms.map(sanitizeNm).filter(Boolean);
        if (nms.length > 0) zones.set(Number(zoneId), nms);
      }
    }
    return {
      available: zones.size > 0,
      /** All NM records of a zone (empty array when none). */
      forZone(zoneId) {
        return zones.get(Number(zoneId)) || [];
      },
      zoneIds() {
        return [...zones.keys()];
      },
      /**
       * Case-insensitive substring search over every zone's NMs.
       * Prefix matches rank first, then alphabetical. Returns
       * [{ zoneId, nm }] up to `limit`.
       */
      search(query, limit = 8) {
        const q = String(query || '').trim().toLowerCase();
        if (q.length < 2) return [];
        const prefix = [];
        const partial = [];
        for (const [zoneId, nms] of zones) {
          for (const nm of nms) {
            const name = nm.name.toLowerCase();
            if (name.startsWith(q)) prefix.push({ zoneId, nm });
            else if (name.includes(q)) partial.push({ zoneId, nm });
          }
        }
        const byName = (a, b) => a.nm.name.localeCompare(b.nm.name);
        return [...prefix.sort(byName), ...partial.sort(byName)].slice(0, limit);
      },
    };
  }

  /** The [x, height, z] a spawn is anchored at (point or area centre). */
  function spawnAnchor(spawn) {
    if (!spawn) return null;
    if (spawn.point) return spawn.point;
    if (spawn.area) return spawn.area.center;
    return null;
  }

  /** First anchor of an NM, or null when it has no exact position. */
  function nmAnchor(nm) {
    if (!nm || !Array.isArray(nm.spawns)) return null;
    for (const spawn of nm.spawns) {
      const anchor = spawnAnchor(spawn);
      if (anchor) return anchor;
    }
    return null;
  }

  /**
   * Converts a stored [x, height, z] position into the packet shape
   * ({x, y = ground plane, z = height}) the renderer's map-range
   * lookup expects. Same convention as the treasure store.
   */
  function toPosition(point) {
    return { x: point[0], y: point[2], z: point[1] };
  }

  const api = { createStore, spawnAnchor, nmAnchor, toPosition };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  global.AtlasNm = api;
})(typeof window !== 'undefined' ? window : globalThis);
