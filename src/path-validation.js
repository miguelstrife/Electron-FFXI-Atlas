'use strict';

/**
 * Path safety for the atlas:resolve-path IPC handler (issue #12).
 *
 * Resolves a renderer-supplied relative path against the app resources
 * base directory and guarantees the result stays inside one of the
 * allowed roots (e.g. assets/maps, assets/compass, data). Anything that
 * escapes via `..`, or is otherwise outside the allowed roots, returns
 * null instead of a path.
 */

const path = require('path');

function resolveWithinRoots(baseDir, allowedRoots, relativePath) {
  if (typeof relativePath !== 'string' || relativePath.length === 0) {
    return null;
  }
  const base = path.resolve(baseDir);
  const candidate = path.resolve(base, relativePath);

  for (const root of allowedRoots) {
    const rootAbs = path.resolve(base, root);
    if (candidate === rootAbs || candidate.startsWith(rootAbs + path.sep)) {
      return candidate;
    }
  }
  return null;
}

module.exports = { resolveWithinRoots };
