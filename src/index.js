const { app, BrowserWindow, ipcMain, Menu, dialog, shell } = require('electron/main');
const path = require('path');
const fs = require('fs');
const { resolveWithinRoots } = require('./path-validation');
const {
  loadSettings,
  saveSettings,
  isDirectory,
  effectiveMapsDir,
  resolveMapFile,
} = require('./settings');
const { sanitizeTodMap } = require('./tod');
const { sanitizeLayout } = require('./layout');
const { pathToFileURL } = require('url');

// Linux on a Wayland session: Electron's native Wayland backend
// does not draw the application menu inside the window — it
// exports it over D-Bus for a global-menu shell, and GNOME does
// not render one, so File/Edit/View/Help simply vanish (and with
// File goes the only way to set the maps folder, issue #51).
// Force the X11 backend (XWayland) so the menu bar renders in the
// window as it does on X11. Must run before the app is ready.
if (process.platform === 'linux') {
  app.commandLine.appendSwitch('ozone-platform', 'x11');
}

// Start UDP listener
require('./udp-listener');

// In a packaged app, extra resources live in process.resourcesPath; in
// development they are relative to the project root.
const getResourcesBase = () => (app.isPackaged
  ? process.resourcesPath
  : path.join(__dirname, '..'));

const getDefaultMapsDir = () => path.join(getResourcesBase(), 'assets', 'maps');

// The only directories the renderer may resolve paths in (issue #12).
// Maps no longer go through here: they use atlas:resolve-map below so
// the folder can be configured (issue #51).
const ALLOWED_PATH_ROOTS = [
  path.join('assets', 'maps'),
  path.join('assets', 'compass'),
  'data',
];

// macOS (issue #66): the system About panel reads the running
// bundle, which in unpackaged runs is Electron itself — so it showed
// Electron's name and version instead of the app's. Pin the panel to
// the app's own name and version; `version: ''` hides the separate
// build-number line so only the app version is shown.
if (process.platform === 'darwin') {
  app.setAboutPanelOptions({
    applicationName: 'FFXI Atlas',
    applicationVersion: app.getVersion(),
    version: '',
  });
}

// User settings (issue #51), loaded when the app is ready.
let settings = { mapsDir: null };
let mainWindow = null;

const getSettingsDir = () => app.getPath('userData');

function mapsDirStatusLabel() {
  if (!settings.mapsDir) return 'Default (assets/maps)';
  if (isDirectory(settings.mapsDir)) return settings.mapsDir;
  return `${settings.mapsDir} (not found — using default)`;
}

// Persists a new maps folder choice (null = back to the default),
// refreshes the menu and tells the renderer to reload its map.
function setMapsDir(win, mapsDir) {
  settings = { mapsDir };
  try {
    saveSettings(getSettingsDir(), settings);
  } catch {
    // A failed save must not break the session's choice.
  }
  buildMenu(win);
  win.webContents.send('atlas:maps-dir-changed', {
    mapsDir: effectiveMapsDir(settings, getDefaultMapsDir()),
  });
}

// Application menu (issue #51). Until now the app used Electron's
// default menu; the custom one keeps the standard Edit/View roles and
// adds the maps folder controls under File.
function buildMenu(win) {
  const fileSubmenu = [
    {
      label: 'Set Maps Folder…',
      click: async () => {
        const result = await dialog.showOpenDialog(win, {
          title: 'Choose the folder that contains the map images',
          properties: ['openDirectory'],
        });
        if (!result.canceled && result.filePaths.length > 0) {
          setMapsDir(win, result.filePaths[0]);
        }
      },
    },
    {
      label: 'Reset Maps Folder',
      enabled: Boolean(settings.mapsDir),
      click: () => setMapsDir(win, null),
    },
    { type: 'separator' },
    { label: `Maps folder: ${mapsDirStatusLabel()}`, enabled: false },
  ];
  if (process.platform !== 'darwin') {
    fileSubmenu.push({ type: 'separator' }, { role: 'quit' });
  }

  const template = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: fileSubmenu },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    {
      label: 'Help',
      submenu: [
        {
          label: 'FFXI Atlas on GitHub',
          click: () => shell.openExternal('https://github.com/miguelstrife/Electron-FFXI-Atlas'),
        },
        {
          label: 'About FFXI Atlas',
          click: () => dialog.showMessageBox(win, {
            type: 'info',
            title: 'About FFXI Atlas',
            message: `FFXI Atlas ${app.getVersion()}`,
            detail: `Maps folder: ${mapsDirStatusLabel()}`,
          }),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// Zone data is read here, in the main process, not in the preload (#12).
ipcMain.handle('atlas:load-zones', async () => {
  const filePath = path.join(getResourcesBase(), 'data', 'zonesWithMaps.json');
  const content = await fs.promises.readFile(filePath, 'utf-8');
  return JSON.parse(content);
});

// Treasure data (issue #44). A missing or corrupt file is NOT an
// error: the handler resolves to null and the renderer disables the
// coffer/chest markers with a friendly notice instead of crashing.
ipcMain.handle('atlas:load-treasure', async () => {
  try {
    const filePath = path.join(getResourcesBase(), 'data', 'treasure.json');
    const content = await fs.promises.readFile(filePath, 'utf-8');
    return JSON.parse(content);
  } catch {
    return null;
  }
});

// NM data (issue #45). Same fail-safe contract as treasure: a
// missing or corrupt file resolves to null and the renderer
// disables the NM layer with a friendly notice.
ipcMain.handle('atlas:load-nms', async () => {
  try {
    const filePath = path.join(getResourcesBase(), 'data', 'nms.json');
    const content = await fs.promises.readFile(filePath, 'utf-8');
    return JSON.parse(content);
  } catch {
    return null;
  }
});

// Pop-chain data (issue #58). Same fail-safe contract: a missing
// or corrupt file resolves to null and the panel simply shows no
// chains.
ipcMain.handle('atlas:load-chains', async () => {
  try {
    const filePath = path.join(getResourcesBase(), 'data', 'chains.json');
    const content = await fs.promises.readFile(filePath, 'utf-8');
    return JSON.parse(content);
  } catch {
    return null;
  }
});

// World-map home screen (issue #61). Same fail-safe contract: a
// missing/corrupt data file or missing artwork resolves to null
// and the app starts on the zone map exactly as before. The
// artwork is a single fixed bundled asset (assets/world-map.png),
// so its URL is built here from that one known path — no general
// path surface is added.
ipcMain.handle('atlas:load-world-map', async () => {
  try {
    const dataPath = path.join(getResourcesBase(), 'data', 'world-map.json');
    const data = JSON.parse(await fs.promises.readFile(dataPath, 'utf-8'));
    const imagePath = path.join(getResourcesBase(), 'assets', 'world-map.png');
    await fs.promises.access(imagePath);
    // Nation flags (issue #61 follow-up): resolve each declared
    // flag to a file URL. The path must stay inside assets/flags/
    // and the file must exist; a missing flag simply leaves that
    // nation unrendered.
    const flagUrls = {};
    const nations = Array.isArray(data && data.nations) ? data.nations : [];
    for (const nation of nations) {
      const flag = nation && nation.flag;
      if (typeof flag !== 'string' || !/^assets\/flags\/[a-z0-9-]+\.png$/.test(flag)) continue;
      const flagPath = path.join(getResourcesBase(), ...flag.split('/'));
      try {
        await fs.promises.access(flagPath);
        flagUrls[flag] = pathToFileURL(flagPath).href;
      } catch { /* flag not shipped: skip it */ }
    }
    return { data, imageUrl: pathToFileURL(imagePath).href, flagUrls };
  } catch {
    return null;
  }
});

// TOD state (issue #46): the renderer's time-of-death map,
// persisted as atlas-tods.json in userData. Same fail-safe
// contract: load resolves to {} on any problem; save sanitizes
// through the shared tod module and never throws to the renderer.
const TODS_FILE_NAME = 'atlas-tods.json';

ipcMain.handle('atlas:load-tods', async () => {
  try {
    const filePath = path.join(app.getPath('userData'), TODS_FILE_NAME);
    const content = await fs.promises.readFile(filePath, 'utf-8');
    return sanitizeTodMap(JSON.parse(content));
  } catch {
    return {};
  }
});

ipcMain.handle('atlas:save-tods', async (_event, tods) => {
  try {
    const filePath = path.join(app.getPath('userData'), TODS_FILE_NAME);
    await fs.promises.writeFile(filePath, `${JSON.stringify(sanitizeTodMap(tods), null, 2)}\n`, 'utf-8');
    return true;
  } catch {
    return false;
  }
});

// Panel layout (issue #27): dock zone + order per panel and the
// collapsed states, persisted as a human-readable layout.json in
// userData so it can be backed up, shared or hand-edited. Contract
// mirrors the TOD store: load resolves to null on any problem (the
// renderer falls back to its localStorage mirror / the defaults);
// save sanitizes through the shared layout module and never throws
// to the renderer.
const LAYOUT_FILE_NAME = 'layout.json';

ipcMain.handle('atlas:load-layout', async () => {
  try {
    const filePath = path.join(app.getPath('userData'), LAYOUT_FILE_NAME);
    const content = await fs.promises.readFile(filePath, 'utf-8');
    return sanitizeLayout(JSON.parse(content));
  } catch {
    return null;
  }
});

ipcMain.handle('atlas:save-layout', async (_event, layout) => {
  try {
    const filePath = path.join(app.getPath('userData'), LAYOUT_FILE_NAME);
    await fs.promises.writeFile(filePath, `${JSON.stringify(sanitizeLayout(layout), null, 2)}\n`, 'utf-8');
    return true;
  } catch {
    return false;
  }
});

// The app's own version (issue #66), shown as an always-visible
// label in the toolbar so support reports can quote it.
ipcMain.handle('atlas:get-version', () => app.getVersion());

// Resolves a resource path for the renderer after validating it stays
// inside the allowed roots; rejects traversal outside them (#12).
ipcMain.handle('atlas:resolve-path', (_event, relativePath) => {
  const resolved = resolveWithinRoots(getResourcesBase(), ALLOWED_PATH_ROOTS, relativePath);
  if (!resolved) {
    throw new Error(`Path not allowed: ${relativePath}`);
  }
  return resolved;
});

// Resolves one map image by file name against the configured maps
// folder (issue #51): the custom folder when set, the bundled
// assets/maps otherwise, with the bundled no_map.png as the final
// fallback for files that exist in neither.
ipcMain.handle('atlas:resolve-map', (_event, fileName) => {
  const resolved = resolveMapFile(settings, getDefaultMapsDir(), fileName);
  if (!resolved) {
    throw new Error(`Invalid map file name: ${fileName}`);
  }
  return resolved;
});

const createWindow = () => {
  const win = new BrowserWindow({
    width: 1550,
    height: 1080,
    // App icon (issue #66): without it the window/taskbar showed
    // Electron's default icon. Packaged builds take the icon from the
    // bundle (forge.config.js packagerConfig.icon); this covers
    // Windows/Linux window chrome in any run.
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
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

  mainWindow = win;
  buildMenu(win);
  // macOS ignores the window icon; the Dock takes the bundle's .icns
  // in packaged builds, but unpackaged runs would show Electron's
  // icon — set it explicitly there (issue #66).
  if (process.platform === 'darwin' && app.dock) {
    try {
      app.dock.setIcon(path.join(__dirname, '..', 'assets', 'icon.png'));
    } catch {
      // Best-effort: a missing icon file must not break startup.
    }
  }
  win.loadFile(path.join(__dirname, 'renderer.html'));
  return win;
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
  settings = loadSettings(getSettingsDir());
  const win = createWindow();

  // A configured maps folder that no longer exists falls back to the
  // bundled default (effectiveMapsDir); warn once so the user knows
  // their setting did not take effect (issue #51).
  if (settings.mapsDir && !isDirectory(settings.mapsDir)) {
    dialog.showMessageBox(win, {
      type: 'warning',
      title: 'Maps folder not found',
      message: 'The custom maps folder no longer exists.',
      detail: `Configured folder: ${settings.mapsDir}\nUsing the default assets/maps folder instead. Pick a new one from File > Set Maps Folder…`,
    });
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});
