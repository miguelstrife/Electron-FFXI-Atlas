'use strict';

/**
 * NM pop chains (issue #58): the prerequisite route for
 * force-popped NMs — which items to bring and which NMs drop
 * them — keyed exactly like data/nms.json ({ zoneId: { name:
 * chain } }). The dataset (data/chains.json) is generated from
 * LandSandBoat by scripts/extract-chains.js, with a hand-curated
 * core that always wins on regeneration; this store is its
 * fail-safe reader, with the same contract as
 * the treasure and NM stores: unusable input yields a store with
 * `available === false`, malformed chains/steps are skipped
 * individually, and nothing here ever throws.
 *
 * Chain shape (sanitized):
 *   { steps: [ { item, itemId: number | null,
 *                from: { zoneId, name }   — an NM that drops it
 *                    | { text }           — a free-text source
 *              } ] }
 */

(function (global) {
  function isFiniteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
  }

  function sanitizeStep(raw) {
    if (raw === null || typeof raw !== 'object') return null;
    if (typeof raw.item !== 'string' || raw.item.trim().length === 0) return null;
    let from = null;
    if (raw.from && typeof raw.from === 'object') {
      if (isFiniteNumber(raw.from.zoneId) && raw.from.zoneId > 0
          && typeof raw.from.name === 'string' && raw.from.name.trim().length > 0) {
        from = { zoneId: raw.from.zoneId, name: raw.from.name.trim() };
      } else if (typeof raw.from.text === 'string' && raw.from.text.trim().length > 0) {
        from = { text: raw.from.text.trim().slice(0, 80) };
      }
    }
    if (!from) return null;
    return {
      item: raw.item.trim(),
      itemId: isFiniteNumber(raw.itemId) && raw.itemId > 0 ? raw.itemId : null,
      qty: isFiniteNumber(raw.qty) && raw.qty > 1 ? Math.floor(raw.qty) : 1,
      from,
    };
  }

  function sanitizeChain(raw) {
    if (raw === null || typeof raw !== 'object' || !Array.isArray(raw.steps)) return null;
    const steps = raw.steps.map(sanitizeStep).filter(Boolean);
    return steps.length > 0 ? { steps } : null;
  }

  function createStore(raw) {
    const zones = new Map();
    if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const [zoneId, entry] of Object.entries(raw)) {
        if (zoneId === '_meta') continue;
        if (!/^\d+$/.test(zoneId)) continue;
        if (entry === null || typeof entry !== 'object') continue;
        const byName = new Map();
        for (const [name, chain] of Object.entries(entry)) {
          const clean = sanitizeChain(chain);
          if (clean) byName.set(name, clean);
        }
        if (byName.size > 0) zones.set(Number(zoneId), byName);
      }
    }
    return {
      available: zones.size > 0,
      /** The chain for one NM, or null when it has none. */
      forNm(zoneId, name) {
        const byName = zones.get(Number(zoneId));
        return byName ? byName.get(name) || null : null;
      },
    };
  }

  /**
   * The full route for one NM: its chain with every NM-sourced
   * step recursively expanded, so the whole tree can be rendered
   * at once (the panel's "View all" modal). Returns null when
   * the NM has no chain. A source that is already an ancestor in
   * the tree is flagged `cycle` and not expanded again; the
   * depth cap is a belt-and-suspenders guard.
   * Node: { zoneId, name, steps: [{ item, itemId, qty,
   *   text: string | null,
   *   source: null | { zoneId, name, cycle, tree: node | null } }] }
   * (`tree` is null when the source has no chain of its own.)
   */
  function expandTree(store, zoneId, name) {
    const build = (zid, nmName, ancestors, depth) => {
      const chain = store.forNm(zid, nmName);
      if (!chain) return null;
      const nextAncestors = new Set(ancestors);
      nextAncestors.add(`${zid}:${nmName}`);
      return {
        zoneId: Number(zid),
        name: nmName,
        steps: chain.steps.map((step) => {
          const out = { item: step.item, itemId: step.itemId, qty: step.qty, text: null, source: null };
          if (step.from.name) {
            const key = `${step.from.zoneId}:${step.from.name}`;
            const cycle = nextAncestors.has(key);
            out.source = {
              zoneId: step.from.zoneId,
              name: step.from.name,
              cycle,
              tree: !cycle && depth < 12 ? build(step.from.zoneId, step.from.name, nextAncestors, depth + 1) : null,
            };
          } else {
            out.text = step.from.text;
          }
          return out;
        }),
      };
    };
    return build(zoneId, name, new Set(), 0);
  }

  const api = { createStore, sanitizeChain, sanitizeStep, expandTree };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    global.AtlasChains = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
