# Zone data

## `zonesWithMaps.json` — the single source of truth

This is the **only** data file the app loads (via the main process). It maps
each zone id to its `mapName` and its maps (`mapId`, `scale`, `offsetX`,
`offsetY` and the coordinate `ranges` used to pick the right map in
multi-map zones).

Run `npm run validate` after editing it: `scripts/validate-data.js` checks
the structure and the range ordering (`x1<x2`, `y1<y2`, `z1<z2`) and fails
with a clear message if anything is off.

The old `zones.json` and `zoneOffset.json` were removed: their content is
already contained in `zonesWithMaps.json`.

## Unused / future data

These live in the top-level `data-future/` folder so they stay out of the
packaged build: `extraResource` in `forge.config.js` only copies `./data`,
and a `packagerConfig.ignore` rule also excludes `data-future/` from the
app copy:

- `data-future/zones_en_jp.json` — English/Japanese zone names. **Not used
  by the app yet**; kept as a starting point for a future localized zone
  search.
- `data-future/regions.json` — zone-to-region grouping. **Not used by the
  app yet**; kept for a future region browser.

If either file starts being consumed by the code, move it next to
`zonesWithMaps.json` in `data/`, drop the ignore rule if it no longer
applies, and document it here.
