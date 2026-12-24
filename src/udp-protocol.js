'use strict';

/**
 * Parsing and validation for the Atlas UDP position protocol (issue #10).
 *
 * Two wire formats are accepted:
 *
 *   v1 (legacy CSV):  "x,y,z,zoneId"
 *       e.g. "12.500000,-3.250000,0.000000,230"
 *
 *   v2 (JSON):        {"v":2,"name":"Yohf","zone":230,"x":12.5,"y":-3.25,
 *                      "z":0,"heading":1.5708}
 *       `name` and `heading` are optional.
 *
 * parsePacket never throws: anything malformed returns null so a stray
 * packet on the port can never crash the listener or poison the UI with
 * NaN values (the old listener forwarded parseFloat results unchecked).
 *
 * Normalized result:
 *   { version, name, x, y, z, zoneId, heading }
 * with name/heading set to null when absent.
 */

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isValidZoneId(value) {
  return Number.isInteger(value) && value >= 0;
}

function parseCsv(text) {
  const parts = text.split(',');
  if (parts.length !== 4 || parts.some((part) => part.trim().length === 0)) {
    return null;
  }
  const [x, y, z, zone] = parts.map((part) => Number(part.trim()));
  if (![x, y, z].every(Number.isFinite) || !isValidZoneId(zone)) {
    return null;
  }
  return { version: 1, name: null, x, y, z, zoneId: zone, heading: null };
}

function parseV2(text) {
  let obj;
  try {
    obj = JSON.parse(text);
  } catch {
    return null;
  }
  if (obj === null || typeof obj !== 'object' || obj.v !== 2) {
    return null;
  }
  const { x, y, z, zone } = obj;
  if (![x, y, z].every(isFiniteNumber) || !isValidZoneId(zone)) {
    return null;
  }
  return {
    version: 2,
    name: typeof obj.name === 'string' && obj.name.length > 0 ? obj.name : null,
    x,
    y,
    z,
    zoneId: zone,
    heading: isFiniteNumber(obj.heading) ? obj.heading : null,
  };
}

function parsePacket(input) {
  try {
    const text = (Buffer.isBuffer(input) ? input.toString('utf-8') : String(input)).trim();
    if (text.length === 0) {
      return null;
    }
    return text.startsWith('{') ? parseV2(text) : parseCsv(text);
  } catch {
    return null;
  }
}

const LEGACY_KEY = '__legacy__';
const ACTIVE_STALE_MS = 5000;

/**
 * Tracks the latest state per character (keyed by name; legacy CSV
 * packets share one key) and decides which character is "active" for the
 * renderer: the first one that transmitted, switching only when the
 * active character has gone silent for a while and another one is live.
 */
function createCharacterTracker(now = Date.now) {
  const byKey = new Map();
  let activeKey = null;

  return {
    /**
     * Records a parsed packet. Returns the state that should be shown in
     * the renderer (the active character's latest state).
     */
    update(packet) {
      const key = packet.name || LEGACY_KEY;
      const state = { ...packet, receivedAt: now() };
      byKey.set(key, state);

      if (activeKey === null) {
        activeKey = key;
      } else if (key !== activeKey) {
        const active = byKey.get(activeKey);
        if (!active || state.receivedAt - active.receivedAt > ACTIVE_STALE_MS) {
          activeKey = key;
        }
      }
      return byKey.get(activeKey);
    },
    getActive() {
      return activeKey === null ? null : byKey.get(activeKey) || null;
    },
    getAll() {
      return new Map(byKey);
    },
  };
}

module.exports = { parsePacket, createCharacterTracker };
