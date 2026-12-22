'use strict';
// The window: create it, remember its size and place, mini player, files opened from Explorer.
const { BrowserWindow, Menu, app, screen, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { loadConfig, saveConfig } = require('./config');
const { log, watchWindow } = require('./startup');

// The window's files live one folder up, in src/.
const SRC = path.join(__dirname, '..');

let win = null;
let rendererReady = false;
let pending = [];

/** Pull real file paths out of a command line (skipping flags and the app itself). Relative ones count from `cwd`. */
function filesFromArgv(argv, cwd = process.cwd()) {
  const args = argv.slice(app.isPackaged ? 1 : 2);
  return args
    .filter((a) => a && !a.startsWith('-'))
    .map((a) => path.resolve(cwd, a))
    .filter((p) => {
      try { return fs.statSync(p).isFile(); } catch { return false; }
    });
}

/** Hand files to the window. `at` (seconds) starts the first one there (--at= on the command line). */
function sendFiles(paths, at = 0) {
  if (!paths.length) return;
  const items = paths.map((p, i) => ({ name: path.basename(p), url: pathToFileURL(p).href, path: p, ...(i === 0 && at > 0 ? { at } : {}) }));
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
    // No system title bar: the page draws its own dark one with – ▢ ✕, and the
    // mini player is just the player. Resizing and snapping still work.
    frame: false,
    icon: path.join(SRC, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    webPreferences: {
      preload: path.join(SRC, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false, // keep music timing tight while minimized
    },
  });
  // Windows and Linux: no menu bar. Mac always has one at the top of the
  // screen, and copy/paste/quit shortcuts only work through it.
  Menu.setApplicationMenu(process.platform === 'darwin'
    ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }])
    : null);
  // Security: the window only ever shows the app's own page. Links never open
  // inside it, and it asks for no permissions (camera, location…). Fullscreen
  // is done by the window itself (setFullScreen), so it needs no permission.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // No navigation at all, not even to another local file: any page loaded in
  // this window would get the player's bridge to the app process.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  // True fullscreen: the whole screen, taskbar included. The page is told so it
  // can hide the controls until the mouse moves.
  win.on('enter-full-screen', () => {
    watchCursor(true);
    win?.webContents.send('fullscreen', true);
    fitFullscreen();
    setTimeout(fitFullscreen, 300); // Windows can settle the size a moment later
  });
  win.on('leave-full-screen', () => { watchCursor(false); win?.webContents.send('fullscreen', false); });
  if (fits && saved.max) win.maximize();
  watchWindow(win, () => rendererReady);
  win.loadFile(path.join(SRC, 'index.html'));
  win.on('close', () => {
    try {
      if (mini) {
        saveConfig({ miniSpot: win.getBounds() });
        if (normalBounds) saveConfig({ winBounds: { ...normalBounds.bounds, max: normalBounds.max } });
      } else {
        saveConfig({ winBounds: { ...win.getNormalBounds(), max: win.isMaximized() } });
      }
    } catch { /* ignore */ }
  });
  win.on('maximize', () => win?.webContents.send('maximized', true));
  win.on('unmaximize', () => win?.webContents.send('maximized', false));
  win.on('closed', () => { watchCursor(false); win = null; rendererReady = false; mini = false; normalBounds = null; });
}

// In fullscreen the control bar hides until the mouse moves. The page's own
// mouse events can stop arriving on Windows (frameless window), which left the
// bar hidden for good, so the app also watches the cursor itself and tells the
// page whenever it moves over the window.
let cursorTimer = null;
let lastCursor = null;
function watchCursor(on) {
  clearInterval(cursorTimer);
  cursorTimer = null;
  lastCursor = null;
  if (!on) return;
  cursorTimer = setInterval(() => {
    if (!win || win.isDestroyed()) return watchCursor(false);
    const p = screen.getCursorScreenPoint();
    const moved = lastCursor && (p.x !== lastCursor.x || p.y !== lastCursor.y);
    lastCursor = p;
    if (!moved) return;
    const b = win.getBounds();
    if (p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height) win.webContents.send('cursor-moved');
  }, 150);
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
// The window glides between sizes instead of jumping (Windows has no built-in
// animation for this). A new glide cancels the one still running.
let glide = null;
function glideTo(to, ms = 200) {
  if (glide) glide.stop();
  return new Promise((resolve) => {
    if (!win) return resolve();
    const from = win.getBounds();
    const t0 = Date.now();
    const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const lerp = (a, b, e) => Math.round(a + (b - a) * e);
    const timer = setInterval(() => {
      const k = Math.min(1, (Date.now() - t0) / ms), e = ease(k);
      if (win) win.setBounds({ x: lerp(from.x, to.x, e), y: lerp(from.y, to.y, e), width: lerp(from.width, to.width, e), height: lerp(from.height, to.height, e) });
      if (k >= 1 || !win) me.stop();
    }, 15);
    const me = { stop() { clearInterval(timer); if (glide === me) glide = null; resolve(); } };
    glide = me;
  });
}
/** Fullscreen on or off (or flip it). */
// Windows sometimes leaves a frameless fullscreen window at the wrong size,
// e.g. on a rotated or differently scaled monitor, which pushes the control
// bar off the bottom of the screen. Snap it to the monitor it's on.
function fitFullscreen() {
  if (!win || !win.isFullScreen()) return;
  const b = win.getBounds(), d = screen.getDisplayMatching(b).bounds;
  if (b.x !== d.x || b.y !== d.y || b.width !== d.width || b.height !== d.height) win.setBounds(d);
}
function setFullscreen(on) {
  if (!win) return false;
  const want = typeof on === 'boolean' ? on : !win.isFullScreen();
  if (want && mini) return false; // the mini player stays small
  win.setFullScreen(want);
  return want;
}
// The mini player is a slim control bar; with a video playing it keeps a small
// picture above the bar. Sizes are for the inside of the window (no frame).
const MINI_SIZE = { audio: { width: 460, height: 112 }, video: { width: 460, height: 371 } };
let miniKind = 'audio';
function miniBounds(kind, at) {
  const outer = win.getBounds(), inner = win.getContentBounds();
  const fw = outer.width - inner.width, fh = outer.height - inner.height;
  const size = MINI_SIZE[kind] || MINI_SIZE.audio;
  const b = { x: at.x, y: at.y, width: size.width + fw, height: size.height + fh };
  // Keep it on screen, e.g. when it grows for a video near the bottom edge.
  const wa = screen.getDisplayMatching(b).workArea;
  b.x = Math.max(wa.x, Math.min(b.x, wa.x + wa.width - b.width));
  b.y = Math.max(wa.y, Math.min(b.y, wa.y + wa.height - b.height));
  return b;
}
async function setMini(on, kind) {
  if (!win || on === mini) return mini;
  mini = on;
  if (on) {
    miniKind = kind === 'video' ? 'video' : 'audio';
    if (win.isFullScreen()) {
      await new Promise((ok) => { win.once('leave-full-screen', ok); win.setFullScreen(false); setTimeout(ok, 1000); });
    }
    if (!win) return false;
    const start = win.getBounds();
    normalBounds = { bounds: win.getNormalBounds(), max: win.isMaximized() };
    if (win.isMaximized()) { win.unmaximize(); win.setBounds(start); }
    win.setMinimumSize(200, 60);
    // First time: the top-left corner. After that, wherever you left it.
    let at = loadConfig().miniSpot;
    if (!onScreen(at)) {
      const wa = screen.getDisplayMatching(win.getBounds()).workArea;
      at = { x: wa.x + 24, y: wa.y + 24, width: 480, height: 120 };
    }
    await glideTo(miniBounds(miniKind, at));
    if (win && mini) {
      win.setResizable(false);
      win.setMaximizable(false);
      win.setAlwaysOnTop(true, 'floating');
    }
  } else {
    try { saveConfig({ miniSpot: win.getBounds() }); } catch { /* ignore */ }
    win.setAlwaysOnTop(false);
    win.setResizable(true);
    win.setMaximizable(true);
    const nb = normalBounds;
    normalBounds = null;
    if (nb) {
      // Glide to the full size (or the whole screen, if it was maximized).
      const to = nb.max ? screen.getDisplayMatching(nb.bounds).workArea : nb.bounds;
      await glideTo(to);
      if (win && !mini) {
        win.setMinimumSize(520, 380);
        if (nb.max) { win.setBounds(nb.bounds); win.maximize(); }
      }
    } else if (win) win.setMinimumSize(520, 380);
  }
  return mini;
}
/** A video started or stopped while mini: grow to show the picture, or shrink back to the bar. */
async function setMiniKind(kind) {
  kind = kind === 'video' ? 'video' : 'audio';
  if (!win || !mini || kind === miniKind) return;
  miniKind = kind;
  await glideTo(miniBounds(kind, win.getBounds()));
}


/** The page's own – ▢ ✕ buttons. */
// The mini player can also be dragged by its picture (the page moves it, so a
// plain click there still pauses).
let dragFrom = null;
function miniDrag(phase, dx, dy) {
  if (!win || !mini) return;
  if (phase === 'start') dragFrom = win.getPosition();
  else if (phase === 'move' && dragFrom) win.setPosition(Math.round(dragFrom[0] + dx), Math.round(dragFrom[1] + dy));
  else if (phase === 'end') {
    dragFrom = null;
    try { saveConfig({ miniSpot: win.getBounds() }); } catch { /* ignore */ }
  }
}
function winControl(action) {
  if (!win) return;
  if (action === 'min') win.minimize();
  else if (action === 'max') { if (win.isMaximized()) win.unmaximize(); else if (!mini) win.maximize(); }
  else if (action === 'close') win.close();
}

/** The window (or null while it's closed). */
const getWin = () => win;
/** Another copy of Driftwave was started: bring this window forward. */
function focusWindow() {
  // The app can still be running without a window (closing, or the window
  // crashed): open a fresh one instead of doing nothing.
  if (!app.isReady()) return; // the window is about to open anyway
  if (!win || win.isDestroyed()) { win = null; createWindow(); return; }
  if (win.isMinimized()) win.restore();
  win.focus();
}
/** The page has loaded: hand over files that were opened before it was ready. */
function rendererIsReady() {
  if (!rendererReady) log('Player window is ready');
  rendererReady = true;
  if (pending.length && win) {
    win.webContents.send('open-files', pending);
    pending = [];
  }
}

module.exports = { createWindow, filesFromArgv, focusWindow, getWin, rendererIsReady, sendFiles, setFullscreen, setMini, setMiniKind, miniDrag, winControl };
