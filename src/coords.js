'use strict';

/**
 * Pure coordinate conversions between FFXI game coordinates and map pixels.
 *
 * The zone data in data/zonesWithMaps.json expresses each map in a
 * 256-unit reference space: pixel = offset + scale * gameCoord.
 * A loaded map texture is wider than that reference space, so every
 * conversion is scaled by:
 *
 *     factor = textureWidth / 256
 *
 * With a 1024px texture the factor is 4; with a 2048px texture it is 8.
 *
 * Calibration note (issue #44): this reference width was previously
 * 512, which plotted every position at half scale toward the top-left
 * — the player marker included, not just the treasure markers that
 * exposed it. The 256 value is verified against the Remapster 1024
 * map pack: LandSandBoat NPC positions land in their BG Wiki grid
 * cells (Davoi: Bernal J-8, Lootblox J-7), the Davoi pond NPCs land
 * on their drawn pond icons (Screaming Pond within ~1px), and the
 * Ordelle's Caves chest points land on the spawn markers printed on
 * the Vana'diel Atlas map itself.
 *
 * This module is environment-agnostic: it works as a CommonJS module in
 * Node (tests) and as a classic browser script (window.AtlasCoords).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.AtlasCoords = api;
  }
})(typeof self !== 'undefined' ? self : this, function () {
  const REFERENCE_WIDTH = 256;

  function textureFactor(textureWidth) {
    if (typeof textureWidth !== 'number' || !Number.isFinite(textureWidth) || textureWidth <= 0) {
      return null;
    }
    return textureWidth / REFERENCE_WIDTH;
  }

  function isValidMap(map) {
    return (
      map !== null &&
      typeof map === 'object' &&
      Number.isFinite(map.scale) &&
      Number.isFinite(map.offsetX) &&
      Number.isFinite(map.offsetY)
    );
  }

  /**
   * Game coordinates -> texture pixel coordinates.
   * Returns {x: 0, y: 0} for invalid input, like the original renderer.
   */
  function gameToPixels(x, y, map, textureWidth) {
    const factor = textureFactor(textureWidth);
    if (!isValidMap(map) || factor === null || !Number.isFinite(x) || !Number.isFinite(y)) {
      return { x: 0, y: 0 };
    }
    return {
      x: factor * (map.offsetX + map.scale * x),
      y: factor * (map.offsetY - map.scale * y),
    };
  }

  /**
   * Texture pixel coordinates -> game coordinates (inverse of gameToPixels).
   * Returns null for invalid input (including a zero scale).
   */
  function pixelsToGame(px, py, map, textureWidth) {
    const factor = textureFactor(textureWidth);
    if (!isValidMap(map) || factor === null || map.scale === 0 ||
        !Number.isFinite(px) || !Number.isFinite(py)) {
      return null;
    }
    return {
      x: (px / factor - map.offsetX) / map.scale,
      y: (map.offsetY - py / factor) / map.scale,
    };
  }

  /**
   * Pixel positions of the game-coordinate grid lines covering a texture.
   * Lines are drawn every `step` game units (default 10, the in-game grid).
   * Returns { vertical: [{game, px}], horizontal: [{game, py}] } or null.
   */
  function gridLinePositions(map, textureWidth, textureHeight, step) {
    const factor = textureFactor(textureWidth);
    if (!isValidMap(map) || factor === null || map.scale === 0 ||
        !Number.isFinite(textureHeight) || textureHeight <= 0) {
      return null;
    }
    const gridStep = Number.isFinite(step) && step > 0 ? step : 10;

    const topLeft = pixelsToGame(0, 0, map, textureWidth);
    const bottomRight = pixelsToGame(textureWidth, textureHeight, map, textureWidth);
    if (!topLeft || !bottomRight) {
      return null;
    }

    const vertical = [];
    const firstX = Math.ceil(Math.min(topLeft.x, bottomRight.x) / gridStep) * gridStep;
    for (let gx = firstX; gx <= Math.max(topLeft.x, bottomRight.x); gx += gridStep) {
      vertical.push({ game: gx, px: gameToPixels(gx, 0, map, textureWidth).x });
    }

    const horizontal = [];
    const firstY = Math.ceil(Math.min(topLeft.y, bottomRight.y) / gridStep) * gridStep;
    for (let gy = firstY; gy <= Math.max(topLeft.y, bottomRight.y); gy += gridStep) {
      horizontal.push({ game: gy, py: gameToPixels(0, gy, map, textureWidth).y });
    }

    return { vertical, horizontal };
  }

  /**
   * Pan offsets that place a container-local point at the center of the
   * viewport (follow-cam, issue #7). The container transform is:
   *
   *     screen = baseOffset + pan + local * totalScale
   *
   * Solving for screen = viewport / 2 gives the pan below. The total
   * scale (base fit scale * user zoom) is an input and is never
   * modified: following the player must not change the user's zoom.
   * No clamping is applied: at high zoom near a map edge the view may
   * show some area outside the map, which is preferable to the view
   * refusing to center on the player.
   * Returns {x, y} or null for invalid input.
   */
  function panToCenter(localPoint, baseOffset, totalScale, viewport) {
    if (!localPoint || !baseOffset || !viewport ||
        !Number.isFinite(localPoint.x) || !Number.isFinite(localPoint.y) ||
        !Number.isFinite(baseOffset.x) || !Number.isFinite(baseOffset.y) ||
        !Number.isFinite(totalScale) || totalScale <= 0 ||
        !Number.isFinite(viewport.width) || !Number.isFinite(viewport.height) ||
        viewport.width <= 0 || viewport.height <= 0) {
      return null;
    }
    return {
      x: viewport.width / 2 - baseOffset.x - localPoint.x * totalScale,
      y: viewport.height / 2 - baseOffset.y - localPoint.y * totalScale,
    };
  }

  return { REFERENCE_WIDTH, textureFactor, gameToPixels, pixelsToGame, gridLinePositions, panToCenter };
});
