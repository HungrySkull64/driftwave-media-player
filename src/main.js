const { app, BrowserWindow, Menu, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');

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
  const items = paths.map((p) => ({ name: path.basename(p), url: pathToFileURL(p).href }));
  if (win && rendererReady) win.webContents.send('open-files', items);
  else pending.push(...items);
}

function createWindow() {
  win = new BrowserWindow({
    width: 900,
    height: 600,
    minWidth: 520,
    minHeight: 380,
    backgroundColor: '#0b0b12',
    title: 'Driftwave Audio',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  Menu.setApplicationMenu(null);
  win.loadFile(path.join(__dirname, 'index.html'));
  win.on('closed', () => { win = null; rendererReady = false; });
}

// Only one Driftwave window: opening another file hands it to the running app.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
    sendFiles(filesFromArgv(argv));
  });

  ipcMain.on('renderer-ready', () => {
    rendererReady = true;
    if (pending.length) {
      win.webContents.send('open-files', pending);
      pending = [];
    }
  });

  app.whenReady().then(() => {
    createWindow();
    sendFiles(filesFromArgv(process.argv));
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
