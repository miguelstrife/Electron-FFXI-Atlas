/**
 * Browser-style Back/Forward navigation history (issue #60).
 *
 * A stack of { zoneId, mapId } entries with a current-position
 * pointer, session-only. Since issue #61 an entry may instead be
 * { home: true } — the world-map home screen, the natural bottom
 * of the stack. The renderer decides what counts as a navigation:
 *
 *   - user-initiated moves (zone search, Related Maps, NM jumps,
 *     pop-chain jumps) PUSH an entry;
 *   - tracking-driven map changes REPLACE the current entry —
 *     following the player across a zone line is not a place the
 *     user chose to visit, so it must not bury their Back stack;
 *   - Back/Forward move the pointer without pushing.
 *
 * Consecutive duplicates collapse, a push after going Back
 * truncates the forward entries (standard browser semantics),
 * and the stack is capped.
 *
 * Pure logic, no DOM — same UMD pattern as coords.js so the
 * renderer and the tests share the module.
 */
(function (global) {
  'use strict';

  function createHistory(limit) {
    const cap = Number.isInteger(limit) && limit > 0 ? limit : 50;
    let entries = [];
    let index = -1;

    const same = (a, b) => Boolean(a && b
      && (a.home === true) === (b.home === true)
      && (a.home === true || (a.zoneId === b.zoneId && a.mapId === b.mapId)));
    const clean = (entry) => (entry.home === true
      ? { home: true }
      : { zoneId: entry.zoneId, mapId: entry.mapId });

    return {
      /** Records a user navigation. No-op when it repeats the current entry. */
      push(entry) {
        if (!entry) return this.current();
        if (same(entries[index], entry)) return entries[index];
        entries = entries.slice(0, index + 1);
        entries.push(clean(entry));
        if (entries.length > cap) entries.splice(0, entries.length - cap);
        index = entries.length - 1;
        return entries[index];
      },
      /**
       * Rewrites the current entry in place (tracking follow).
       * Seeds the stack when it is still empty.
       */
      replace(entry) {
        if (!entry) return this.current();
        if (index < 0) {
          entries = [clean(entry)];
          index = 0;
          return entries[index];
        }
        if (!same(entries[index], entry)) entries[index] = clean(entry);
        return entries[index];
      },
      back() {
        if (index <= 0) return null;
        index -= 1;
        return entries[index];
      },
      forward() {
        if (index < 0 || index >= entries.length - 1) return null;
        index += 1;
        return entries[index];
      },
      current() {
        return index >= 0 ? entries[index] : null;
      },
      canBack() {
        return index > 0;
      },
      canForward() {
        return index >= 0 && index < entries.length - 1;
      },
      get length() {
        return entries.length;
      },
    };
  }

  const api = { createHistory };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.AtlasHistory = api;
})(typeof window !== 'undefined' ? window : globalThis);
