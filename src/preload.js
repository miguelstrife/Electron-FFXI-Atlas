// Sandboxed preload (issue #12): only 'electron' may be required here.
// All file access (zone data, resource paths) lives in the main process
// and is reached through the IPC handlers in src/index.js.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ffxiAtlas', {
  onPositionUpdate: (callback) => ipcRenderer.on('position', (event, data) => callback(data)),
  // Async: resolves to the parsed zonesWithMaps.json from the main process.
  loadZones: () => ipcRenderer.invoke('atlas:load-zones'),
  // Async: resolves to the parsed treasure.json (issue #44), or null
  // when the file is missing/corrupt — the feature disables itself.
  loadTreasure: () => ipcRenderer.invoke('atlas:load-treasure'),
  // Async: resolves to the parsed nms.json (issue #45), or null when
  // the file is missing/corrupt — the NM layer disables itself.
  loadNms: () => ipcRenderer.invoke('atlas:load-nms'),
  // TOD state (issue #46): a flat { "<zoneId>:<name>": epochMs } map
  // persisted by the main process in userData. loadTods resolves to
  // {} when nothing is stored yet or the file is unusable.
  loadTods: () => ipcRenderer.invoke('atlas:load-tods'),
  // Pop chains (issue #58): resolves to the parsed chains.json, or
  // null when the file is missing/corrupt — no chains are shown.
  loadChains: () => ipcRenderer.invoke('atlas:load-chains'),
  // World-map home screen (issue #61): resolves to
  // { data, imageUrl } — the parsed world-map.json and a file URL
  // for the artwork — or null when either is unavailable, in which
  // case the app simply starts on the zone map as before.
  loadWorldMap: () => ipcRenderer.invoke('atlas:load-world-map'),
  saveTods: (tods) => ipcRenderer.invoke('atlas:save-tods', tods),
  // Panel layout (issue #27): dock zones, panel order and collapsed
  // states, persisted by the main process as layout.json in userData.
  // loadLayout resolves to null when nothing usable is stored — the
  // renderer then falls back to its localStorage mirror / defaults.
  loadLayout: () => ipcRenderer.invoke('atlas:load-layout'),
  saveLayout: (layout) => ipcRenderer.invoke('atlas:save-layout', layout),
  // App version (issue #66) for the always-visible toolbar label.
  getVersion: () => ipcRenderer.invoke('atlas:get-version'),
  // Async: resolves to an absolute path, validated in the main process to
  // stay inside assets/maps, assets/compass or data.
  getMapPath: (relativePath) => ipcRenderer.invoke('atlas:resolve-path', relativePath),
  getPath: (relativePath) => ipcRenderer.invoke('atlas:resolve-path', relativePath),
  // Async: resolves one map image by file name against the maps folder
  // configured in the main process (issue #51; assets/maps by default).
  resolveMap: (fileName) => ipcRenderer.invoke('atlas:resolve-map', fileName),
  // The main process sends this when the maps folder changes from the
  // application menu, so the renderer can reload the current map.
  onMapsDirChanged: (callback) => ipcRenderer.on('atlas:maps-dir-changed', (event, data) => callback(data)),
});
