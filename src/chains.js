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
   * Parses a free-text step source into a pseudo-node when it
   * names a concrete mob ("Dropped by X (regular mob, zone)" or
   * a curated "X (same zone)"); returns null for sources that
   * are not a mob at all ("No mob drop in the server data...").
   */
  function parseTextSource(text) {
    if (typeof text !== 'string') return null;
    if (/^No mob drop/i.test(text)) return null;
    const dropped = /^Dropped by (.+?) \(regular mob(?:,\s*(.+))?\)$/.exec(text);
    if (dropped) return { name: dropped[1], zoneLabel: dropped[2] || null };
    const bare = /^(.+?)(?:\s*\((.+)\))?$/.exec(text.trim());
    if (bare && bare[1]) return { name: bare[1], zoneLabel: null };
    return null;
  }

  /**
   * The full route for one NM, assembled as a plan (issue #58's
   * "View all" modal): every mob in the chain — the target, the
   * NMs that drop its items, the NMs behind those, down to the
   * base drops and the regular mobs — grouped into stages by
   * dependency depth, in the order you would work through them.
   * Stage 0 is what you farm first; the target sits alone in
   * spirit at the last stage. Returns null when the NM has no
   * chain. Cycles in the data cannot loop the walk (ancestor
   * guard) or the depth pass (visited set).
   *
   * Plan: { target: { zoneId, name }, totalMobs, zoneCount,
   *         stages: [[node, ...], ...] }
   * Node: { key, zoneId, name, zoneLabel, isTarget, isMob,
   *         needs: [itemLabel], drops: [itemLabel], depth }
   */
  function routePlan(store, zoneId, name) {
    if (!store.forNm(zoneId, name)) return null;
    const keyOf = (zid, nm) => `${zid}:${nm}`;
    const nodes = new Map();
    const getNode = (zid, nm, isTarget) => {
      const key = keyOf(zid, nm);
      if (!nodes.has(key)) {
        nodes.set(key, {
          key, zoneId: Number(zid), name: nm, zoneLabel: null,
          isTarget: Boolean(isTarget), isMob: false,
          needs: [], drops: [], depth: 0, expanded: false,
        });
      }
      return nodes.get(key);
    };
    const target = getNode(zoneId, name, true);
    const expand = (node, ancestors) => {
      if (node.expanded) return;
      node.expanded = true;
      const chain = store.forNm(node.zoneId, node.name);
      if (!chain) return;
      const nextAncestors = new Set(ancestors);
      nextAncestors.add(node.key);
      for (const step of chain.steps) {
        const itemLabel = step.qty > 1 ? `${step.item} ×${step.qty}` : step.item;
        node.needs.push(itemLabel);
        if (step.from.name) {
          const src = getNode(step.from.zoneId, step.from.name, false);
          if (!src.drops.includes(itemLabel)) src.drops.push(itemLabel);
          if (!nextAncestors.has(src.key)) expand(src, nextAncestors);
        } else if (step.from.text) {
          const pseudo = parseTextSource(step.from.text);
          if (pseudo) {
            const pkey = `mob:${node.zoneId}:${pseudo.name}`;
            if (!nodes.has(pkey)) {
              nodes.set(pkey, {
                key: pkey, zoneId: node.zoneId, name: pseudo.name, zoneLabel: pseudo.zoneLabel,
                isTarget: false, isMob: true, needs: [], drops: [], depth: 0, expanded: true,
              });
            }
            const pnode = nodes.get(pkey);
            if (!pnode.drops.includes(itemLabel)) pnode.drops.push(itemLabel);
          }
        }
      }
    };
    expand(target, new Set());
    const depthOf = (node, seen) => {
      if (node.isMob || seen.has(node.key)) return 0;
      const chain = store.forNm(node.zoneId, node.name);
      if (!chain) return 0;
      const next = new Set(seen);
      next.add(node.key);
      let best = 0;
      for (const step of chain.steps) {
        if (step.from.name) {
          const src = nodes.get(keyOf(step.from.zoneId, step.from.name));
          if (src) best = Math.max(best, 1 + depthOf(src, next));
        } else if (step.from.text && parseTextSource(step.from.text)) {
          // A pop item farmed from a regular mob still puts this
          // NM one stage above the farming itself.
          best = Math.max(best, 1);
        }
      }
      return best;
    };
    let maxDepth = 0;
    for (const node of nodes.values()) {
      node.depth = depthOf(node, new Set());
      if (node.depth > maxDepth) maxDepth = node.depth;
    }
    const stages = Array.from({ length: maxDepth + 1 }, () => []);
    for (const node of nodes.values()) stages[node.depth].push(node);
    for (const stage of stages) stage.sort((a, b) => a.name.localeCompare(b.name));
    const zoneCount = new Set([...nodes.values()].map((n) => n.zoneId)).size;
    return {
      target: { zoneId: target.zoneId, name: target.name },
      totalMobs: nodes.size,
      zoneCount,
      stages,
    };
  }

  const api = { createStore, sanitizeChain, sanitizeStep, routePlan, parseTextSource };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    global.AtlasChains = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
