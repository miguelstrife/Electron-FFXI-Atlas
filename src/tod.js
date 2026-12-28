'use strict';

/**
 * TOD (time-of-death) tracking for Notorious Monsters (issue #46).
 *
 * Pure logic only — no DOM, no file access — so the same module
 * serves the renderer (loaded as a script tag, global `AtlasTod`),
 * the main process (sanitizing what it persists) and the tests.
 *
 * Model, following the design lessons of existing TOD trackers
 * (DWTod, LinkshellManager):
 *   - Every NM can carry a TOD timestamp.
 *   - NMs with a documented respawn window (nm.window, in minutes,
 *     parsed from the wiki spawn condition by the extractor) get a
 *     live window status: waiting -> open -> passed. An optional
 *     interval splits the window into sub-windows (the kings
 *     pattern: first window at min, then every interval to max).
 *   - Lottery NMs get NO countdown — they have no clock. They show
 *     elapsed time since TOD only, like every windowless NM.
 *
 * TODs persist as a flat map: { "<zoneId>:<name>": <epoch ms> }.
 */

(function (global) {
  /** The store/persistence key for one NM. */
  function keyFor(zoneId, name) {
    return `${zoneId}:${name}`;
  }

  /** Keeps only entries whose value is a plausible epoch-ms number. */
  function sanitizeTodMap(obj) {
    const out = {};
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      for (const [key, value] of Object.entries(obj)) {
        if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
          out[key] = value;
        }
      }
    }
    return out;
  }

  /** An in-memory TOD store over a sanitized map. */
  function createTodStore(initial) {
    const state = sanitizeTodMap(initial);
    return {
      get(key) {
        return Object.prototype.hasOwnProperty.call(state, key) ? state[key] : null;
      },
      set(key, ts) {
        if (typeof ts === 'number' && Number.isFinite(ts) && ts > 0) state[key] = ts;
      },
      clear(key) {
        delete state[key];
      },
      has(key) {
        return Object.prototype.hasOwnProperty.call(state, key);
      },
      keys() {
        return Object.keys(state);
      },
      toJSON() {
        return { ...state };
      },
    };
  }

  /**
   * Window status for one NM at `now` (epoch ms). Returns null
   * when the NM has no TOD. Otherwise:
   *   { tod, elapsedMs, state: 'elapsed' }                     — no known window
   *   { ..., state: 'waiting', opensAt, closesAt, opensInMs }  — window ahead
   *   { ..., state: 'open', opensAt, closesAt, closesInMs,
   *     windowIndex?, windowCount? }                           — window open
   *   { ..., state: 'passed', opensAt, closesAt }              — window over
   */
  function windowStatus(nm, tod, now) {
    if (typeof tod !== 'number' || !Number.isFinite(tod) || tod <= 0) return null;
    const base = { tod, elapsedMs: Math.max(0, now - tod) };
    const w = nm && typeof nm === 'object' ? nm.window : null;
    if (!w || !(w.min > 0) || !(w.max === null || w.max > w.min)) return { ...base, state: 'elapsed' };
    const opensAt = tod + w.min * 60000;
    // Open-ended window (lottery eligibility — Charybdis and
    // friends): once it opens it stays open until the NM pops,
    // so there is no closesAt and the state never reaches
    // 'passed'.
    if (w.max === null) {
      if (now < opensAt) {
        return { ...base, state: 'waiting', opensAt, closesAt: null, opensInMs: opensAt - now, openEnded: true };
      }
      return { ...base, state: 'open', opensAt, closesAt: null, openEnded: true };
    }
    const closesAt = tod + w.max * 60000;
    if (now < opensAt) {
      return { ...base, state: 'waiting', opensAt, closesAt, opensInMs: opensAt - now };
    }
    if (now <= closesAt) {
      const status = { ...base, state: 'open', opensAt, closesAt, closesInMs: closesAt - now };
      if (typeof w.interval === 'number' && w.interval > 0) {
        status.windowIndex = Math.floor((now - opensAt) / (w.interval * 60000)) + 1;
        status.windowCount = Math.floor((w.max - w.min) / w.interval) + 1;
      }
      return status;
    }
    return { ...base, state: 'passed', opensAt, closesAt };
  }

  /** "02:41:07" — hours are unbounded (a 3-day-old TOD reads 73:..). */
  function formatDuration(ms) {
    const totalSeconds = Math.max(0, Math.floor(ms / 1000));
    const hh = String(Math.floor(totalSeconds / 3600)).padStart(2, '0');
    const mm = String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, '0');
    const ss = String(totalSeconds % 60).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  }

  /** Local wall-clock time of a TOD, e.g. "13:02". */
  function formatClock(ts) {
    const d = new Date(ts);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  }

  const api = {
    keyFor,
    sanitizeTodMap,
    createTodStore,
    windowStatus,
    formatDuration,
    formatClock,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    global.AtlasTod = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
