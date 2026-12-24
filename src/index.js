const { app, BrowserWindow, ipcMain } = require('electron/main');
const path = require('path');
const fs = require('fs');
const { resolveWithinRoots } = require('./path-validation');

// Start UDP listener
require('./udp-listener');

// In a packaged app, extra resources live in process.resourcesPath; in
// development they are relative to the project root.
const getResourcesBase = () => (app.isPackaged
  ? process.resourcesPath
  : path.join(__dirname, '..'));

// The only directories the renderer may resolve paths in (issue #12).
const ALLOWED_PATH_ROOTS = [
  path.join('assets', 'maps'),
  path.join('assets', 'compass'),
  'data',
];

// Zone data is read here, in the main process, not in the preload (#12).
ipcMain.handle('atlas:load-zones', async () => {
  const filePath = path.join(getResourcesBase(), 'data', 'zonesWithMaps.json');
  const content = await fs.promises.readFile(filePath, 'utf-8');
  return JSON.parse(content);
});

// Resolves a resource path for the renderer after validating it stays
// inside the allowed roots; rejects traversal outside them (#12).
ipcMain.handle('atlas:resolve-path', (_event, relativePath) => {
  const resolved = resolveWithinRoots(getResourcesBase(), ALLOWED_PATH_ROOTS, relativePath);
  if (!resolved) {
    throw new Error(`Path not allowed: ${relativePath}`);
  }
  return resolved;
});

const createWindow = () => {
  const win = new BrowserWindow({
    width: 1550,
    height: 1080,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      // The preload no longer uses fs/path (all file access moved to the
      // main process above), so it only needs 'electron' and can run
      // sandboxed (#12).
      sandbox: true,
      webSecurity: true,
    },
  });

  win.loadFile(path.join(__dirname, 'renderer.html'));
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

if (require('electron-squirrel-startup')) app.quit();

// Auto-update from this repo's GitHub Releases (issue #9).
// update-electron-app only acts in a packaged app; in development it
// logs a notice and does nothing.
const { updateElectronApp } = require('update-electron-app');
updateElectronApp();

app.whenReady().then(() => {
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});
