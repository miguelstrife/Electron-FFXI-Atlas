'use strict';

/**
 * Dockable panel layout (issue #27, layout phase 2).
 *
 * Pure logic only — no DOM, no file access — so the same module
 * serves the renderer (loaded as a script tag, global `AtlasLayout`),
 * the main process (sanitizing what it persists to layout.json) and
 * the tests.
 *
 * Model: panels live in dock zones, never at free coordinates, so a
 * saved layout stays valid at any window size.
 *
 *   {
 *     zones:     { left: [panelId...], right: [...], bottom: [...] },
 *     collapsed: { "<panelId>": true|false },  // true = collapsed
 *     toolbar:   [groupId...]   // toolbar group order, top bar only
 *   }
 *
 * Every known panel appears in exactly one zone. `sanitizeLayout`
 * enforces that against any input: unknown ids are dropped,
 * duplicates removed, and panels missing from the file are appended
 * to the default zone in their default order — so a layout saved by
 * an older version keeps working when a new panel ships.
 */

(function (global) {
  /** All dockable panels, in their default (right-zone) order. */
  const PANELS = ['player-data', 'map-selection', 'related-maps', 'treasure', 'nm'];

  /** Dock zones: beside the map (stacked vertically) or below it. */
  const ZONES = ['left', 'right', 'bottom'];

  /** Where panels live until the user drags them elsewhere. */
  const DEFAULT_ZONE = 'right';

  /**
   * Toolbar control groups, in their default order. The toolbar
   * lives only at the top: its groups can be reordered along the
   * bar (dragging by their caption) but never leave it, unlike the
   * dockable panels.
   */
  const TOOLBAR_GROUPS = ['tracking', 'view', 'layers', 'nav', 'zoom', 'window'];

  function defaultLayout() {
    return {
      zones: { left: [], right: [...PANELS], bottom: [] },
      collapsed: {},
      toolbar: [...TOOLBAR_GROUPS],
    };
  }

  function sanitizeLayout(raw) {
    const layout = defaultLayout();
    if (!raw || typeof raw !== 'object') {
      return layout;
    }
    const seen = new Set();
    const zones = { left: [], right: [], bottom: [] };
    if (raw.zones && typeof raw.zones === 'object') {
      for (const zone of ZONES) {
        const list = raw.zones[zone];
        if (!Array.isArray(list)) {
          continue;
        }
        for (const id of list) {
          if (PANELS.includes(id) && !seen.has(id)) {
            seen.add(id);
            zones[zone].push(id);
          }
        }
      }
    }
    for (const id of PANELS) {
      if (!seen.has(id)) {
        zones[DEFAULT_ZONE].push(id);
      }
    }
    layout.zones = zones;
    if (raw.collapsed && typeof raw.collapsed === 'object') {
      for (const id of PANELS) {
        if (typeof raw.collapsed[id] === 'boolean') {
          layout.collapsed[id] = raw.collapsed[id];
        }
      }
    }
    if (Array.isArray(raw.toolbar)) {
      const seenGroups = new Set();
      const toolbar = [];
      for (const id of raw.toolbar) {
        if (TOOLBAR_GROUPS.includes(id) && !seenGroups.has(id)) {
          seenGroups.add(id);
          toolbar.push(id);
        }
      }
      for (const id of TOOLBAR_GROUPS) {
        if (!seenGroups.has(id)) {
          toolbar.push(id);
        }
      }
      layout.toolbar = toolbar;
    }
    return layout;
  }

  /**
   * Returns a new layout with `panelId` moved to `zone` at `index`
   * (clamped; omit it to append). Unknown panels/zones leave the
   * (sanitized) layout unchanged.
   */
  function movePanel(layout, panelId, zone, index) {
    const clean = sanitizeLayout(layout);
    if (!PANELS.includes(panelId) || !ZONES.includes(zone)) {
      return clean;
    }
    for (const z of ZONES) {
      const at = clean.zones[z].indexOf(panelId);
      if (at >= 0) {
        clean.zones[z].splice(at, 1);
      }
    }
    const target = clean.zones[zone];
    let idx = typeof index === 'number' && Number.isFinite(index)
      ? Math.trunc(index)
      : target.length;
    idx = Math.max(0, Math.min(idx, target.length));
    target.splice(idx, 0, panelId);
    return clean;
  }

  /** Which zone a panel currently lives in (null when unknown). */
  function zoneOf(layout, panelId) {
    const clean = sanitizeLayout(layout);
    for (const zone of ZONES) {
      if (clean.zones[zone].includes(panelId)) {
        return zone;
      }
    }
    return null;
  }

  const api = {
    PANELS,
    ZONES,
    DEFAULT_ZONE,
    TOOLBAR_GROUPS,
    defaultLayout,
    sanitizeLayout,
    movePanel,
    zoneOf,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    global.AtlasLayout = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
