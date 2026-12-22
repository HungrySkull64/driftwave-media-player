'use strict';
// Right-click menus open in a small window of their own, so they can reach past
// the edges of the player like any app's menu (one drawn inside the page got
// cut off in a small window). The menu window never takes focus: keys stay with
// the player, and clicking anywhere else closes it.
//
//   player page --menu-show--> here: place the menu window, send it the items
//   menu window --menu-size--> here: its natural size; fit it on the screen, show
//   menu window --menu-pick--> here --> player page runs the item's action
const { BrowserWindow, ipcMain, screen } = require('electron');
const path = require('path');

const SRC = path.join(__dirname, '..');
const MEASURE = { width: 420, height: 900 }; // room to lay the menu out before it's sized

let pop = null;      // the menu window
let owner = null;    // the player window it belongs to
let popReady = false;
let queued = null;   // a menu asked for before the menu window had loaded
let req = null;      // the menu being shown: { gen, at, anchor } in screen pixels
let shownGen = 0;

const num = (v) => (Number.isFinite(v) ? v : 0);

function create(win) {
  owner = win;
  popReady = false;
  pop = new BrowserWindow({
    parent: win, show: false, frame: false, resizable: false, movable: false,
    minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true,
    focusable: false, ...MEASURE, backgroundColor: '#13131d', hasShadow: true, roundedCorners: true,
    webPreferences: {
      preload: path.join(SRC, 'menu', 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      backgroundThrottling: false, spellcheck: false,
    },
  });
  // Same rules as the player: only its own page, no pop-ups, no permissions.
  pop.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  pop.webContents.on('will-navigate', (e) => e.preventDefault());
  pop.webContents.on('did-finish-load', () => {
    popReady = true;
    if (queued) { const q = queued; queued = null; send(q); }
  });
  pop.on('closed', () => { pop = null; popReady = false; });
  // Above the player even when it's fullscreen or a mini player that stays on top.
  pop.setAlwaysOnTop(true, 'pop-up-menu');
  pop.loadFile(path.join(SRC, 'menu', 'index.html'));
  // Moving, resizing or hiding the player closes its menu.
  for (const ev of ['move', 'resize', 'minimize', 'hide', 'enter-full-screen', 'leave-full-screen']) win.on(ev, hide);
  // A click on a part you can drag the window by never reaches the page, so
  // Windows' own message for it (WM_NCLBUTTONDOWN) closes the menu too.
  if (process.platform === 'win32') win.hookWindowMessage(0x00a1, hide);
  win.on('closed', () => { if (pop && !pop.isDestroyed()) pop.destroy(); pop = null; owner = null; });
}

function send(data) {
  if (pop.isVisible()) hide(); // a new menu replaces the open one
  pop.setBounds({ ...pop.getBounds(), ...MEASURE });
  pop.webContents.send('menu-render', data.items, !!data.compact);
}

/** Show a menu. `data` comes from the player page (sizes in its own CSS pixels). */
function show(win, data) {
  if (!win || win.isDestroyed() || !data || !Array.isArray(data.items)) return;
  if (!pop || pop.isDestroyed() || owner !== win) {
    if (pop && !pop.isDestroyed()) pop.destroy();
    create(win);
  }
  // From page pixels to screen pixels.
  const cb = win.getContentBounds(), z = win.webContents.getZoomFactor() || 1;
  const pt = (x, y) => ({ x: Math.round(cb.x + num(x) * z), y: Math.round(cb.y + num(y) * z) });
  const at = data.at ? pt(data.at.x, data.at.y) : null;
  const a = data.anchor || {};
  const anchor = { ...pt(a.x, a.y), w: Math.round(num(a.w) * z), h: Math.round(num(a.h) * z) };
  req = { gen: num(data.gen), at, anchor };
  if (popReady) send(data); else queued = data;
}

/** The menu window has laid out the items: fit it on the screen and show it. */
function place(w, h) {
  if (!pop || pop.isDestroyed() || !req || !owner) return;
  const { at, anchor } = req;
  const ref = at || { x: anchor.x + anchor.w / 2, y: anchor.y };
  const d = screen.getDisplayNearestPoint(ref);
  const area = owner.isFullScreen() ? d.bounds : d.workArea; // fullscreen covers the taskbar too
  const right = area.x + area.width, bottom = area.y + area.height;
  w = Math.min(Math.max(120, Math.ceil(num(w))), area.width - 16);
  h = Math.min(Math.max(30, Math.ceil(num(h))), area.height - 16);
  let x, y;
  if (at) {
    // At the mouse; flip left / up when there's no room, like any menu.
    x = at.x + w > right - 8 ? at.x - w : at.x;
    y = at.y + h > bottom - 8 ? at.y - h : at.y;
  } else {
    // Just above the button it belongs to (below it if there's no room).
    x = anchor.x + anchor.w / 2 - w / 2;
    y = anchor.y - h - 8;
    if (y < area.y + 8) y = anchor.y + anchor.h + 8;
  }
  x = Math.round(Math.max(area.x + 8, Math.min(right - w - 8, x)));
  y = Math.round(Math.max(area.y + 8, Math.min(bottom - h - 8, y)));
  pop.setBounds({ x, y, width: w, height: h });
  shownGen = req.gen;
  if (!pop.isVisible()) pop.showInactive();
}

function hide() {
  if (!pop || pop.isDestroyed() || !pop.isVisible()) return;
  pop.hide();
  pop.webContents.send('menu-render', [], false); // nothing stale on the next show
  if (owner && !owner.isDestroyed()) owner.webContents.send('menu-closed', shownGen);
}

function setupMenuIpc(getWin) {
  const fromPlayer = (e) => { const w = getWin(); return !!w && e.sender === w.webContents; };
  const fromMenu = (e) => !!pop && !pop.isDestroyed() && e.sender === pop.webContents;
  ipcMain.on('menu-show', (e, data) => { if (fromPlayer(e)) show(getWin(), data); });
  ipcMain.on('menu-hide', (e) => { if (fromPlayer(e)) hide(); });
  ipcMain.on('menu-set', (e, id, text) => {
    if (fromPlayer(e) && pop && popReady && typeof id === 'string') pop.webContents.send('menu-set', id, String(text));
  });
  ipcMain.on('menu-size', (e, w, h) => { if (fromMenu(e)) place(w, h); });
  ipcMain.on('menu-pick', (e, id, value, close) => {
    if (!fromMenu(e) || typeof id !== 'string' || !owner || owner.isDestroyed()) return;
    if (close) hide();
    owner.webContents.send('menu-pick', id, Number.isFinite(value) ? value : null);
  });
}

module.exports = { setupMenuIpc };
