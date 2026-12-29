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
 *
 * The file may also carry `regions`: the conquest regions, each
 * `{ "name", "label": [x, y], "color": "#rrggbb" }`. On the home
 * screen the region's name is printed where the game puts its
 * region icon, and every hotspot carries a `region` field naming
 * its region — the border of the zone's square marker is drawn
 * in the region's color, so the map groups zones by region at a
 * glance. The Regions switch toggles both. A region is usable
 * with a name and an in-range label point; a missing/invalid
 * color falls back to a neutral grey.
 *
 * The file may also carry `nations`: the four player nations,
 * each `{ "name", "capital": [x, y], "flag": "assets/flags/…" }`,
 * whose original flag is shown at the capital's point. Only
 * assets/flags/*.png paths are accepted; the main process
 * resolves the flag files to URLs, and a nation whose flag file
 * is not shipped is simply not drawn.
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
      region: typeof raw.region === 'string' && raw.region.trim().length > 0
        ? raw.region.trim().slice(0, 40)
        : null,
      x,
      y,
      w: Math.min(raw.w, 100 - x),
      h: Math.min(raw.h, 100 - y),
    };
  }

  function sanitizePoint(raw) {
    if (!Array.isArray(raw) || raw.length !== 2) return null;
    if (!raw.every(isFiniteNumber)) return null;
    return [
      Math.min(100, Math.max(0, raw[0])),
      Math.min(100, Math.max(0, raw[1])),
    ];
  }

  function sanitizeRegion(raw) {
    if (raw === null || typeof raw !== 'object') return null;
    if (typeof raw.name !== 'string' || raw.name.trim().length === 0) return null;
    const label = sanitizePoint(raw.label);
    if (!label) return null;
    return {
      name: raw.name.trim().slice(0, 40),
      label,
      color: typeof raw.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.color.trim())
        ? raw.color.trim()
        : '#888888',
    };
  }

  function sanitizeNation(raw) {
    if (raw === null || typeof raw !== 'object') return null;
    if (typeof raw.name !== 'string' || raw.name.trim().length === 0) return null;
    const capital = sanitizePoint(raw.capital);
    if (!capital) return null;
    if (typeof raw.flag !== 'string' || !/^assets\/flags\/[a-z0-9-]+\.png$/.test(raw.flag.trim())) return null;
    return {
      name: raw.name.trim().slice(0, 60),
      capital,
      flag: raw.flag.trim(),
    };
  }

  function createStore(raw) {
    let image = null;
    const hotspots = [];
    const regions = [];
    const nations = [];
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
      if (Array.isArray(raw.regions)) {
        for (const entry of raw.regions) {
          const clean = sanitizeRegion(entry);
          if (clean) regions.push(clean);
        }
      }
      if (Array.isArray(raw.nations)) {
        for (const entry of raw.nations) {
          const clean = sanitizeNation(entry);
          if (clean) nations.push(clean);
        }
      }
    }
    return {
      available: image !== null && hotspots.length > 0,
      image,
      hotspots,
      regions,
      nations,
      /** The hotspot for one zone, or null when it has none. */
      forZone(zoneId) {
        return hotspots.find((h) => h.zoneId === Number(zoneId)) || null;
      },
      /** The color of a region by name, or null when unknown. */
      regionColor(name) {
        const region = regions.find((r) => r.name === name);
        return region ? region.color : null;
      },
    };
  }

  const api = { createStore, sanitizeHotspot, sanitizeRegion, sanitizeNation };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.AtlasWorldMap = api;
})(typeof window !== 'undefined' ? window : globalThis);
