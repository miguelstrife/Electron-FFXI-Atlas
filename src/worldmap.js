'use strict';

/**
 * World-map home screen data (issue #61): the clickable Vana'diel
 * world map the app opens on, in the spirit of the original
 * ffxi-atlas.com. data/world-map.json lists rectangular hotspots
 * over the artwork — one per zone — in PERCENTAGES of the image, so
 * they hold at any display size:
 *
 *   { "image": "assets/world-map.png",
 *     "hotspots": [ { "zoneId": 100, "name": "west ronfaure",
 *                     "x": 24, "y": 31.5, "w": 6, "h": 5 }, ... ] }
 *
 * Same fail-safe contract as the other stores: unusable input
 * yields a store with `available === false`, malformed hotspots are
 * skipped individually, and nothing here ever throws. A hotspot is
 * usable when its zone id is a positive integer and its rectangle
 * lies inside the image with a positive size; rectangles are
 * clamped to the image edges rather than dropped when they only
 * slightly overflow.
 */

(function (global) {
  function isFiniteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
  }

  function sanitizeHotspot(raw) {
    if (raw === null || typeof raw !== 'object') return null;
    if (!Number.isInteger(raw.zoneId) || raw.zoneId <= 0) return null;
    if (![raw.x, raw.y, raw.w, raw.h].every(isFiniteNumber)) return null;
    if (raw.w <= 0 || raw.h <= 0) return null;
    if (raw.x >= 100 || raw.y >= 100 || raw.x + raw.w <= 0 || raw.y + raw.h <= 0) return null;
    const x = Math.max(0, raw.x);
    const y = Math.max(0, raw.y);
    return {
      zoneId: raw.zoneId,
      name: typeof raw.name === 'string' && raw.name.trim().length > 0
        ? raw.name.trim().slice(0, 60)
        : '',
      x,
      y,
      w: Math.min(raw.w, 100 - x),
      h: Math.min(raw.h, 100 - y),
    };
  }

  function createStore(raw) {
    let image = null;
    const hotspots = [];
    if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) {
      if (typeof raw.image === 'string' && raw.image.trim().length > 0) {
        image = raw.image.trim();
      }
      if (Array.isArray(raw.hotspots)) {
        const seen = new Set();
        for (const entry of raw.hotspots) {
          const clean = sanitizeHotspot(entry);
          if (!clean || seen.has(clean.zoneId)) continue;
          seen.add(clean.zoneId);
          hotspots.push(clean);
        }
      }
    }
    return {
      available: image !== null && hotspots.length > 0,
      image,
      hotspots,
      /** The hotspot for one zone, or null when it has none. */
      forZone(zoneId) {
        return hotspots.find((h) => h.zoneId === Number(zoneId)) || null;
      },
    };
  }

  const api = { createStore, sanitizeHotspot };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.AtlasWorldMap = api;
})(typeof window !== 'undefined' ? window : globalThis);
