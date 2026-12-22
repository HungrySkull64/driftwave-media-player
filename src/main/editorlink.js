'use strict';
// Editor link: lets another app on this computer (a video editor, say) drive
// Driftwave: open a file at a time, play, pause, seek, and follow the playhead.
// It's a local pipe (a named pipe on Windows, a socket file elsewhere), never a
// network port, and it's off until you turn it on in ⚙. Protocol: docs/editor-link.md.
const net = require('net');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { app } = require('electron');
const { loadConfig, saveConfig } = require('./config');
const { log } = require('./startup');
const { parseLinkMessage, LINK_PROTOCOL } = require('./util');

const MAX_LINE = 64 * 1024;   // a command is a short line of JSON
const MAX_CLIENTS = 4;
const REPLY_TIMEOUT = 5000;

let server = null;
let getWin = () => null;
const clients = new Set();
const waiting = new Map();    // request number -> { client, id, timer }
let seq = 0;

/** Where editors connect. Per user, so two people on one PC each get their own. */
function linkAddress() {
  if (process.platform === 'win32') {
    const who = (os.userInfo().username || 'user').replace(/[^\w.-]/g, '_');
    return `\\\\.\\pipe\\driftwave-editor-link-${who}`;
  }
  return path.join(app.getPath('userData'), 'editor-link.sock');
}

const linkOn = () => loadConfig().editorLink === true;

function send(client, obj) {
  if (client.destroyed) return;
  // An editor that stopped reading: let go of it instead of piling up messages.
  if (client.writableLength > 1024 * 1024) { client.destroy(); return; }
  client.write(`${JSON.stringify(obj)}\n`);
}

/** Tell the window how many editors are listening (it only reports the playhead while one is). */
function announce() {
  const win = getWin();
  if (win && !win.isDestroyed()) win.webContents.send('link-clients', [...clients].filter((c) => c.hello).length);
}

function onLine(client, line) {
  const msg = parseLinkMessage(line);
  if (msg.error) return send(client, { id: msg.id ?? null, ok: false, error: msg.error });
  const { id, cmd, args } = msg;
  // Nothing is said until the editor says hello, so a client that can only
  // read the pipe never learns what's playing.
  if (cmd === 'hello') {
    client.hello = true;
    announce();
    return send(client, { id, ok: true, app: 'Driftwave Media Player', version: app.getVersion(), protocol: LINK_PROTOCOL });
  }
  if (!client.hello) return send(client, { id, ok: false, error: 'Say hello first' });
  if (cmd === 'open') {
    const p = args.path;
    if (!path.isAbsolute(p)) return send(client, { id, ok: false, error: 'path must be absolute' });
    try { if (!fs.statSync(p).isFile()) throw new Error(); } catch { return send(client, { id, ok: false, error: 'No such file' }); }
    args.url = pathToFileURL(p).href;
    args.name = path.basename(p);
  }
  const win = getWin();
  if (!win || win.isDestroyed()) return send(client, { id, ok: false, error: 'Driftwave has no window open' });
  const n = ++seq;
  const timer = setTimeout(() => {
    waiting.delete(n);
    send(client, { id, ok: false, error: 'Driftwave did not answer' });
  }, REPLY_TIMEOUT);
  waiting.set(n, { client, id, timer });
  win.webContents.send('link-cmd', n, cmd, args);
}

/** The window's answer to a command. */
function onReply(n, result) {
  const w = waiting.get(n);
  if (!w) return;
  waiting.delete(n);
  clearTimeout(w.timer);
  const r = result && typeof result === 'object' ? result : {};
  send(w.client, { ...r, id: w.id, ok: r.ok !== false });
}

/** Something happened in the player (play, pause, seek, new file, playhead): tell every editor. */
function onEvent(ev) {
  if (!ev || typeof ev.event !== 'string') return;
  for (const c of clients) if (c.hello) send(c, ev);
}

function start() {
  if (server) return;
  const addr = linkAddress();
  if (process.platform !== 'win32') { try { fs.unlinkSync(addr); } catch { /* none left over */ } }
  server = net.createServer((client) => {
    if (clients.size >= MAX_CLIENTS) { client.end(`${JSON.stringify({ ok: false, error: 'Too many editors connected' })}\n`); return; }
    clients.add(client);
    client.setEncoding('utf8');
    let buf = '';
    client.on('data', (chunk) => {
      buf += chunk;
      if (buf.length > MAX_LINE && !buf.includes('\n')) { client.destroy(); return; }
      let i;
      while ((i = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) onLine(client, line);
      }
    });
    const gone = () => {
      if (!clients.delete(client)) return;
      for (const [n, w] of waiting) if (w.client === client) { clearTimeout(w.timer); waiting.delete(n); }
      announce();
    };
    client.on('close', gone);
    client.on('error', gone);
  });
  server.on('error', (err) => {
    log(`Editor link couldn't start: ${err.message}`);
    server = null;
  });
  server.listen(addr, () => {
    // Socket files: only you can connect.
    if (process.platform !== 'win32') { try { fs.chmodSync(addr, 0o600); } catch { /* best effort */ } }
    log(`Editor link listening at ${addr}`);
  });
}

function stop() {
  if (!server) return;
  for (const c of clients) c.destroy();
  clients.clear();
  server.close();
  server = null;
  if (process.platform !== 'win32') { try { fs.unlinkSync(linkAddress()); } catch { /* already gone */ } }
  announce();
}

function setLinkOn(on) {
  saveConfig({ editorLink: !!on });
  if (on) start(); else stop();
  return linkInfo();
}

const linkInfo = () => ({ on: linkOn(), address: linkAddress(), protocol: LINK_PROTOCOL, editors: [...clients].filter((c) => c.hello).length });

/** Call once at startup, with the main window getter. */
function setupEditorLink(winGetter, ipcMain) {
  getWin = winGetter;
  ipcMain.on('link-reply', (_e, n, result) => onReply(n, result));
  ipcMain.on('link-event', (_e, ev) => onEvent(ev));
  ipcMain.handle('link-info', () => linkInfo());
  ipcMain.handle('set-link', (_e, on) => setLinkOn(!!on));
  if (linkOn()) start();
  app.on('will-quit', stop);
}

module.exports = { setupEditorLink, linkAddress };
