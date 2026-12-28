'use strict';

/**
 * Treasure coffer/chest data access and hunt state (issue #44).
 *
 * The store wraps data/treasure.json (extracted from LandSandBoat by
 * scripts/extract-treasure.js) so the UI never touches the raw file
 * shape directly. Everything here is defensive by design: the feature
 * must degrade to "unavailable" instead of ever throwing — a missing
 * or corrupt data file disables the markers and shows a friendly
 * notice in the panel (issue #44 requirement).
 *
 * Data shape per zone id:
 *   {
 *     chest:  [[x, y, z], ...],   // candidate points, y = height
 *     coffer: [[x, y, z], ...],
 *     keys:   { chest: { name, itemId, droppedBy, soldBy } | null,
 *               coffer: { ... } | null },
 *     levels: { chest: number, coffer: number }
 *   }
 *
 * The hunt tracker holds the session-only "checked" marks: while
 * hunting a box, the player marks candidate points they already
 * visited. State is kept per zone AND per map (multi-floor zones are
 * confusing enough without marks leaking across floors), and it is
 * never persisted — a fresh app start is a fresh hunt.
 *
 * This module is environment-agnostic: it works as a CommonJS module
 * in Node (tests) and as a classic browser script
 * (window.AtlasTreasure), like src/coords.js.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.AtlasTreasure = api;
  }
})(typeof self !== 'undefined' ? self : this, function () {
  const TYPES = ['chest', 'coffer'];

  function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function sanitizePoint(point) {
    if (!Array.isArray(point) || point.length < 3) {
      return null;
    }
    const [x, y, z] = point;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      return null;
    }
    return [x, y, z];
  }

  function sanitizeKey(key) {
    if (!isPlainObject(key) || typeof key.name !== 'string' || key.name.length === 0) {
      return null;
    }
    const clean = {
      name: key.name,
      itemId: Number.isFinite(key.itemId) ? key.itemId : null,
      // droppedBy is part of the format from day one so the future
      // "which mobs drop this key" hover needs no data change (#44).
      droppedBy: Array.isArray(key.droppedBy) ? key.droppedBy : [],
      soldBy: Array.isArray(key.soldBy) ? key.soldBy : [],
    };
    if (Array.isArray(key.possibleTreasure)) {
      clean.possibleTreasure = key.possibleTreasure;
    }
    if (typeof key.dropNote === 'string') {
      clean.dropNote = key.dropNote;
    }
    return clean;
  }

  function sanitizeZone(entry) {
    if (!isPlainObject(entry)) {
      return null;
    }
    const zone = { chest: [], coffer: [], keys: { chest: null, coffer: null }, levels: { chest: 0, coffer: 0 } };
    for (const type of TYPES) {
      if (Array.isArray(entry[type])) {
        zone[type] = entry[type].map(sanitizePoint).filter((p) => p !== null);
      }
      if (isPlainObject(entry.keys)) {
        zone.keys[type] = sanitizeKey(entry.keys[type]);
      }
      if (isPlainObject(entry.levels) && Number.isFinite(entry.levels[type])) {
        zone.levels[type] = entry.levels[type];
      }
    }
    if (zone.chest.length === 0 && zone.coffer.length === 0) {
      return null;
    }
    return zone;
  }

  /**
   * Builds the store from the parsed treasure.json content. Any
   * unusable input (null, non-object, no valid zones) yields a store
   * with `available === false`; malformed zones/points are skipped
   * individually so one bad entry cannot take the feature down.
   */
  function createStore(raw) {
    const zones = {};
    let meta = null;
    if (isPlainObject(raw)) {
      if (isPlainObject(raw._meta)) {
        meta = raw._meta;
      }
      for (const [zoneId, entry] of Object.entries(raw)) {
        if (zoneId === '_meta') continue;
        const zone = sanitizeZone(entry);
        if (zone) {
          zones[zoneId] = zone;
        }
      }
    }
    const zoneIds = Object.keys(zones);
    return {
      available: zoneIds.length > 0,
      meta,
      zoneIds: () => zoneIds.slice(),
      /** Sanitized zone entry, or null when the zone has no treasure. */
      forZone(zoneId) {
        return zones[String(zoneId)] || null;
      },
      /**
       * All candidate points of a zone as flat records:
       * { type, index, point } — index is the point's position within
       * its type array, stable across maps, used as the hunt key.
       */
      pointsForZone(zoneId) {
        const zone = this.forZone(zoneId);
        if (!zone) return [];
        const out = [];
        for (const type of TYPES) {
          zone[type].forEach((point, index) => out.push({ type, index, point }));
        }
        return out;
      },
    };
  }

  /**
   * Converts a stored point [x, y, z] (y = height) into the position
   * shape the renderer's map-range lookup expects (the same shape as
   * position packets: y = ground-plane coordinate, z = height).
   */
  function toPosition(point) {
    return { x: point[0], y: point[2], z: point[1] };
  }

  /**
   * Session-only visited-point tracker. Marks are keyed by
   * zone + map + type + point index.
   */
  function createHunt() {
    const marks = new Set();
    const keyOf = (zoneId, mapId, type, index) => `${zoneId}:${mapId}:${type}:${index}`;
    const prefixOf = (zoneId, mapId) => `${zoneId}:${mapId}:`;
    return {
      toggle(zoneId, mapId, type, index) {
        const key = keyOf(zoneId, mapId, type, index);
        if (marks.has(key)) {
          marks.delete(key);
          return false;
        }
        marks.add(key);
        return true;
      },
      isChecked(zoneId, mapId, type, index) {
        return marks.has(keyOf(zoneId, mapId, type, index));
      },
      /** How many of the given point records are checked on this map. */
      countForMap(zoneId, mapId, records) {
        let n = 0;
        for (const r of records) {
          if (marks.has(keyOf(zoneId, mapId, r.type, r.index))) n++;
        }
        return n;
      },
      /**
       * Clears one map's marks (start a fresh round on this map).
       * With `type`, only that type's marks go — chest and coffer
       * hunts are independent (issue #44 feedback).
       */
      resetMap(zoneId, mapId, type = null) {
        const prefix = type ? `${prefixOf(zoneId, mapId)}${type}:` : prefixOf(zoneId, mapId);
        for (const key of [...marks]) {
          if (key.startsWith(prefix)) marks.delete(key);
        }
      },
      /**
       * Clears the zone's marks (the box was found). With `type`,
       * only that type's hunt in the zone ends.
       */
      resetZone(zoneId, type = null) {
        const prefix = `${zoneId}:`;
        for (const key of [...marks]) {
          if (!key.startsWith(prefix)) continue;
          if (type && key.split(':')[2] !== type) continue;
          marks.delete(key);
        }
      },
      clear() {
        marks.clear();
      },
      size() {
        return marks.size;
      },
    };
  }

  return { createStore, createHunt, toPosition, TYPES };
});
