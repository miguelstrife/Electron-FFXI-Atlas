// Sandboxed preload (issue #12): only 'electron' may be required here.
// All file access (zone data, resource paths) lives in the main process
// and is reached through the IPC handlers in src/index.js.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ffxiAtlas', {
  onPositionUpdate: (callback) => ipcRenderer.on('position', (event, data) => callback(data)),
  // Async: resolves to the parsed zonesWithMaps.json from the main process.
  loadZones: () => ipcRenderer.invoke('atlas:load-zones'),
  // Async: resolves to an absolute path, validated in the main process to
  // stay inside assets/maps, assets/compass or data.
  getMapPath: (relativePath) => ipcRenderer.invoke('atlas:resolve-path', relativePath),
  getPath: (relativePath) => ipcRenderer.invoke('atlas:resolve-path', relativePath),
});
