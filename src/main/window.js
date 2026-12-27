'use strict';
// The window: create it, remember its size and place, mini player, files opened from Explorer.
const { BrowserWindow, Menu, app, screen, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { loadConfig, saveConfig } = require('./config');
const { captureAllowed } = require('./listen');
const { log, watchWindow } = require('./startup');
const { MINI_WIDTH, cornerSpot, miniInner, placeMini, snapSpot } = require('./util');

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
  // inside it, and it asks for no permissions (camera, location…), except the
  // PC's sound at the moment you turn on "Listen to my PC". Fullscreen
  // is done by the window itself (setFullScreen), so it needs no permission.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // No navigation at all, not even to another local file: any page loaded in
  // this window would get the player's bridge to the app process.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(captureAllowed(wc, perm)));
  session.defaultSession.setPermissionCheckHandler((wc, perm) => captureAllowed(wc, perm));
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
  // Windows: a right-click on a part you can drag the window by goes to the
  // system, not the page. In the mini player that's most of the bar, so open
  // Driftwave's own menu there instead of the system one.
  win.on('system-context-menu', (e) => {
    if (!win || !mini) return;
    e.preventDefault();
    if (!win.isFocused()) win.focus(); // so clicking another window closes the menu
    const p = screen.getCursorScreenPoint(), b = win.getContentBounds(), z = win.webContents.getZoomFactor() || 1;
    win.webContents.send('mini-menu', (p.x - b.x) / z, (p.y - b.y) / z);
  });
  // Windows says when a drag by the bar ends. (Mac sends this all through the
  // drag and Linux never does; there, dragging by the picture still snaps.)
  if (process.platform === 'win32') win.on('moved', () => { if (mini) snapToEdges(); });
  win.on('maximize', () => win?.webContents.send('maximized', true));
  win.on('unmaximize', () => win?.webContents.send('maximized', false));
  win.on('closed', () => { watchCursor(false); win = null; rendererReady = false; mini = false; normalBounds = null; faded = false; });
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
// Moving the mini player to a corner glides instead of jumping. Anything that
// changes the window's size (the picture opening, another size, in and out of
// mini) is one single step: resizing frame by frame stutters on Windows, because
// the page is always a few frames behind the window.
// A new glide cancels the one still running.
let glide = null;
function glideTo(to, ms = 200) {
  if (glide) glide.stop();
  return new Promise((resolve) => {
    if (!win) return resolve();
    const from = win.getBounds();
    const { width, height } = to;
    const t0 = Date.now();
    const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const lerp = (a, b, e) => Math.round(a + (b - a) * e);
    const timer = setInterval(() => {
      const k = Math.min(1, (Date.now() - t0) / ms), e = ease(k);
      if (win) win.setBounds({ x: lerp(from.x, to.x, e), y: lerp(from.y, to.y, e), width, height });
      if (k >= 1 || !win) me.stop();
    }, 15);
    const me = { to, stop() { clearInterval(timer); if (glide === me) glide = null; resolve(); } };
    glide = me;
  });
}
// Windows sometimes leaves a frameless fullscreen window at the wrong size,
// e.g. on a rotated or differently scaled monitor, which pushes the control
// bar off the bottom of the screen. Snap it to the monitor it's on.
function fitFullscreen() {
  if (!win || !win.isFullScreen()) return;
  const b = win.getBounds(), d = screen.getDisplayMatching(b).bounds;
  if (b.x !== d.x || b.y !== d.y || b.width !== d.width || b.height !== d.height) win.setBounds(d);
}
/** Fullscreen on or off (or flip it). */
function setFullscreen(on) {
  if (!win) return false;
  const want = typeof on === 'boolean' ? on : !win.isFullScreen();
  if (want && mini) return false; // the mini player stays small
  win.setFullScreen(want);
  return want;
}
/** Resize the mini player in one step (from where it's headed, if it's gliding to a corner). */
function sizeMini() {
  const at = glide ? glide.to : win.getBounds();
  if (glide) glide.stop();
  win.setBounds(miniBounds(miniKind, at));
}
// The mini player's layout: 'audio' (just the bar), 'video' (a picture above the
// bar) or 'slim' (a picture above a thin bar). Sizes are for the inside of the window.
const MINI_KINDS = ['audio', 'video', 'slim'];
let miniKind = 'audio';
function miniBounds(kind, at) {
  const outer = win.getBounds(), inner = win.getContentBounds();
  const size = miniInner(kind, miniOptions().size);
  return placeMini(at, size.width + outer.width - inner.width, size.height + outer.height - inner.height,
    screen.getDisplayMatching(at).workArea);
}

// How the mini player looks, chosen in its right-click menu and remembered:
// its size, how see-through it is, whether it stays on top and snaps to edges.
function miniOptions() {
  const c = loadConfig();
  return {
    size: Object.hasOwn(MINI_WIDTH, c.miniSize) ? c.miniSize : 'medium',
    opacity: Number.isFinite(c.miniOpacity) ? Math.max(0.3, Math.min(1, c.miniOpacity)) : 1,
    top: c.miniTop !== false,
    snap: c.miniSnap !== false,
    canFade: process.platform !== 'linux', // Linux windows can't be see-through this way
  };
}
let faded = false;
/** Windows treats a window differently once its opacity is set, so leave it alone until it's needed. */
function fadeWindow(opacity) {
  if (opacity === 1 && !faded) return;
  faded = true;
  win.setOpacity(opacity);
}
function setMiniOption(key, value) {
  if (!win || !mini) return miniOptions();
  if (key === 'size' && Object.hasOwn(MINI_WIDTH, value)) {
    saveConfig({ miniSize: value });
    sizeMini();
    saveMiniSpot();
  } else if (key === 'opacity' && Number.isFinite(value)) {
    saveConfig({ miniOpacity: Math.max(0.3, Math.min(1, value)) });
    fadeWindow(miniOptions().opacity);
  } else if (key === 'top' && typeof value === 'boolean') {
    saveConfig({ miniTop: value });
    win.setAlwaysOnTop(value, 'floating');
  } else if (key === 'snap' && typeof value === 'boolean') {
    saveConfig({ miniSnap: value });
    if (value) snapToEdges();
  }
  return miniOptions();
}
/** Send the mini player to a corner of the screen it's on: 'tl', 'tr', 'bl' or 'br'. */
async function snapMini(corner) {
  if (!win || !mini || !['tl', 'tr', 'bl', 'br'].includes(corner)) return;
  const b = win.getBounds();
  await glideTo(cornerSpot(corner, b, screen.getDisplayMatching(b).workArea));
  saveMiniSpot();
}
/** After a drag: near an edge of the screen, slide up against it. */
async function snapToEdges() {
  if (!win || !mini) return;
  const b = win.getBounds();
  const to = miniOptions().snap && snapSpot(b, screen.getDisplayMatching(b).workArea);
  if (to) await glideTo(to, 110);
  saveMiniSpot();
}
function saveMiniSpot() {
  try { if (win && mini) saveConfig({ miniSpot: win.getBounds() }); } catch { /* ignore */ }
}
async function setMini(on, kind) {
  if (!win || on === mini) return mini;
  mini = on;
  if (on) {
    miniKind = MINI_KINDS.includes(kind) ? kind : 'audio';
    if (win.isFullScreen()) {
      await new Promise((ok) => { win.once('leave-full-screen', ok); win.setFullScreen(false); setTimeout(ok, 1000); });
    }
    if (!win) return false;
    normalBounds = { bounds: win.getNormalBounds(), max: win.isMaximized() };
    if (win.isMaximized()) win.unmaximize();
    win.setMinimumSize(200, 60);
    // First time: the top-left corner. After that, wherever you left it.
    let at = loadConfig().miniSpot;
    if (!onScreen(at)) {
      const wa = screen.getDisplayMatching(win.getBounds()).workArea;
      at = { x: wa.x + 24, y: wa.y + 24, width: 480, height: 120 };
    }
    win.setBounds(miniBounds(miniKind, at));
    win.setResizable(false);
    win.setMaximizable(false);
    const look = miniOptions();
    win.setAlwaysOnTop(look.top, 'floating');
    fadeWindow(look.opacity);
  } else {
    if (glide) glide.stop();
    try { saveConfig({ miniSpot: win.getBounds() }); } catch { /* ignore */ }
    win.setAlwaysOnTop(false);
    fadeWindow(1);
    win.setResizable(true);
    win.setMaximizable(true);
    const nb = normalBounds;
    normalBounds = null;
    if (nb) win.setBounds(nb.bounds);
    win.setMinimumSize(520, 380);
    if (nb?.max) win.maximize();
  }
  return mini;
}
/** Another layout while mini (a video started, the picture was hidden, the thin bar was picked…). */
function setMiniKind(kind) {
  if (!win || !mini || !MINI_KINDS.includes(kind) || kind === miniKind) return;
  miniKind = kind;
  sizeMini();
}

/** The page's own – ▢ ✕ buttons. */
// The mini player can also be dragged by its picture (the page moves it, so a
// plain click there still pauses).
let dragFrom = null;
function miniDrag(phase, dx, dy) {
  if (!win || !mini) return;
  if (phase === 'start') { if (glide) glide.stop(); dragFrom = win.getPosition(); }
  else if (phase === 'move' && dragFrom) win.setPosition(Math.round(dragFrom[0] + dx), Math.round(dragFrom[1] + dy));
  else if (phase === 'end') { dragFrom = null; snapToEdges(); }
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

module.exports = { createWindow, filesFromArgv, focusWindow, getWin, rendererIsReady, sendFiles, setFullscreen, setMini, setMiniKind, miniOptions, setMiniOption, snapMini, miniDrag, winControl };
