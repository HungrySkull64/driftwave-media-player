'use strict';
// The window: create it, remember its size and place, mini player, files opened from Explorer.
const { BrowserWindow, Menu, app, screen, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { loadConfig, saveConfig } = require('./config');

// The window's files live one folder up, in src/.
const SRC = path.join(__dirname, '..');

let win = null;
let rendererReady = false;
let pending = [];

/** Pull real file paths out of a command line (skipping flags and the app itself). */
function filesFromArgv(argv) {
  const args = argv.slice(app.isPackaged ? 1 : 2);
  return args
    .filter((a) => a && !a.startsWith('-'))
    .map((a) => path.resolve(a))
    .filter((p) => {
      try { return fs.statSync(p).isFile(); } catch { return false; }
    });
}

function sendFiles(paths) {
  if (!paths.length) return;
  const items = paths.map((p) => ({ name: path.basename(p), url: pathToFileURL(p).href, path: p }));
  if (win && rendererReady) win.webContents.send('open-files', items);
  else pending.push(...items);
}

function createWindow() {
  // Come back to the size and place you left (if that spot is still on a screen).
  const saved = loadConfig().winBounds;
  const fits = !!saved && saved.width >= 520 && saved.height >= 380 && onScreen(saved);
  win = new BrowserWindow({
    width: fits ? saved.width : 900,
    height: fits ? saved.height : 600,
    ...(fits ? { x: saved.x, y: saved.y } : {}),
    minWidth: 520,
    minHeight: 380,
    backgroundColor: '#0b0b12',
    title: 'Driftwave Media Player',
    autoHideMenuBar: true,
    icon: path.join(SRC, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    webPreferences: {
      preload: path.join(SRC, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false, // keep music timing tight while minimized
    },
  });
  Menu.setApplicationMenu(null);
  // Security: the window only ever shows the app's own page. Links never open
  // inside it, and it asks the system for no permissions (camera, location…).
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) e.preventDefault(); });
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  if (fits && saved.max) win.maximize();
  win.loadFile(path.join(SRC, 'index.html'));
  win.on('close', () => {
    try {
      if (mini) {
        saveConfig({ miniBounds: win.getBounds() });
        if (normalBounds) saveConfig({ winBounds: { ...normalBounds.bounds, max: normalBounds.max } });
      } else {
        saveConfig({ winBounds: { ...win.getNormalBounds(), max: win.isMaximized() } });
      }
    } catch { /* ignore */ }
  });
  win.on('closed', () => { win = null; rendererReady = false; mini = false; normalBounds = null; });
}

// ---------------------------------------------------------------- Mini player
// A small window that floats on top of everything; back to normal restores
// the old size and place. The mini window remembers where you left it.
let mini = false;
let normalBounds = null;
function onScreen(b) {
  if (!b || ![b.x, b.y, b.width, b.height].every(Number.isFinite)) return false;
  const wa = screen.getDisplayMatching(b).workArea;
  return b.x + 60 < wa.x + wa.width && b.x + b.width - 60 > wa.x && b.y >= wa.y - 10 && b.y + 40 < wa.y + wa.height;
}
function setMini(on) {
  if (!win || on === mini) return mini;
  mini = on;
  if (on) {
    normalBounds = { bounds: win.getNormalBounds(), max: win.isMaximized() };
    if (win.isMaximized()) win.unmaximize();
    win.setMinimumSize(260, 170);
    let b = loadConfig().miniBounds;
    if (!onScreen(b)) {
      const wa = screen.getDisplayMatching(win.getBounds()).workArea;
      b = { width: 420, height: 270, x: wa.x + wa.width - 420 - 24, y: wa.y + wa.height - 270 - 24 };
    }
    win.setBounds(b);
    win.setAlwaysOnTop(true, 'floating');
  } else {
    try { saveConfig({ miniBounds: win.getBounds() }); } catch { /* ignore */ }
    win.setAlwaysOnTop(false);
    win.setMinimumSize(520, 380);
    if (normalBounds) {
      win.setBounds(normalBounds.bounds);
      if (normalBounds.max) win.maximize();
    }
    normalBounds = null;
  }
  return mini;
}


/** The window (or null while it's closed). */
const getWin = () => win;
/** Another copy of Driftwave was started: bring this window forward. */
function focusWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
}
/** The page has loaded: hand over files that were opened before it was ready. */
function rendererIsReady() {
  rendererReady = true;
  if (pending.length && win) {
    win.webContents.send('open-files', pending);
    pending = [];
  }
}

module.exports = { createWindow, filesFromArgv, focusWindow, getWin, rendererIsReady, sendFiles, setMini };
