const { app, BrowserWindow, Menu, ipcMain, session, net, dialog } = require('electron');
const { execFile } = require('child_process');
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
  const items = paths.map((p) => ({ name: path.basename(p), url: pathToFileURL(p).href, path: p }));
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
      backgroundThrottling: false, // keep music timing tight while minimized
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

  ipcMain.handle('resolve-url', (_e, url) => resolveUrl(url));
  ipcMain.handle('read-tags', (_e, file) => readTags(file));
  ipcMain.handle('scan-folder', (_e, dir) => scanFolder(dir));
  ipcMain.handle('pick-folder', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Play a folder', properties: ['openDirectory'] });
    return r.canceled || !r.filePaths[0] ? [] : scanFolder(r.filePaths[0]);
  });

  app.whenReady().then(() => {
    allowStreamsInVisualizer();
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

// ---------------------------------------------------------------- Open URL
// Experimental: play links. Direct media/stream links play as-is; pages like
// YouTube, Twitch or Kick are turned into a stream URL by yt-dlp, the same open
// source helper VLC and mpv users rely on. It's downloaded on first use.

const DIRECT_MEDIA = /\.(mp3|aac|m4a|ogg|opus|flac|wav|mp4|m4v|webm|mov|mkv|m3u8)(\?|#|$)/i;

/**
 * Streams from other sites normally can't feed the visualizer (browsers mute
 * cross-origin audio for Web Audio). Mark them shareable so visuals keep working.
 */
function allowStreamsInVisualizer() {
  session.defaultSession.webRequest.onHeadersReceived({ urls: ['http://*/*', 'https://*/*'] }, (details, cb) => {
    const headers = {};
    for (const [k, v] of Object.entries(details.responseHeaders || {})) {
      if (!/^access-control-allow-(origin|credentials)$/i.test(k)) headers[k] = v;
    }
    headers['Access-Control-Allow-Origin'] = ['*'];
    cb({ responseHeaders: headers });
  });
}

function ytDlpPath() {
  return path.join(app.getPath('userData'), process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
}

async function ensureYtDlp() {
  const file = ytDlpPath();
  if (fs.existsSync(file)) return file;
  const asset = process.platform === 'win32' ? 'yt-dlp.exe' : process.platform === 'darwin' ? 'yt-dlp_macos' : 'yt-dlp_linux';
  const res = await net.fetch(`https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}`);
  if (!res.ok) throw new Error(`Couldn't download yt-dlp (HTTP ${res.status})`);
  const tmp = file + '.part';
  fs.writeFileSync(tmp, Buffer.from(await res.arrayBuffer()));
  if (process.platform !== 'win32') fs.chmodSync(tmp, 0o755);
  fs.renameSync(tmp, file);
  return file;
}

function run(bin, args, timeout = 60000) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const line = (stderr || err.message).trim().split('\n').pop();
        const msg = line.replace(/^ERROR:\s*/, '').split('; please report')[0];
        reject(new Error(msg.length > 180 ? msg.slice(0, 177) + '…' : msg));
      }
      else resolve(stdout);
    });
  });
}

async function ytPrint(bin, url, format, extra = []) {
  const out = await run(bin, [
    '--no-playlist', '--no-warnings', ...extra,
    '-f', format,
    '--print', 'title', '--print', 'is_live', '--print', 'urls',
    url,
  ]);
  const [title, isLive, ...urls] = out.trim().split(/\r?\n/);
  if (!urls.length || !urls[0]) throw new Error('No playable stream found');
  return { title: title || url, live: isLive === 'True', url: urls[0] };
}

async function extract(bin, url) {
  // 1) A single stream with both audio and video (HLS for live sites like Twitch).
  try {
    return await ytPrint(bin, url, 'b[protocol^=m3u8]/b');
  } catch (err) {
    if (!/format is not available|No playable stream/i.test(err.message)) throw err;
  }
  // 2) Sites like YouTube now often serve video and audio separately.
  //    Fetch both; the player keeps them in sync (audio drives the visualizer).
  const [video, audio] = await Promise.all([
    ytPrint(bin, url, 'bv*[height<=1080][vcodec!=none]/bv*').catch(() => null),
    ytPrint(bin, url, 'ba/bestaudio'),
  ]);
  return { ...audio, url: audio.url, videoUrl: video?.url || null };
}

async function resolveUrl(url) {
  try {
    const u = new URL(url.trim());
    if (!/^https?:$/.test(u.protocol)) throw new Error('Only http(s) links are supported');
    if (DIRECT_MEDIA.test(u.pathname)) {
      return { ok: true, url: u.href, title: decodeURIComponent(u.pathname.split('/').pop() || u.host), live: false };
    }
    const bin = await ensureYtDlp();
    try {
      return { ok: true, ...(await extract(bin, u.href)) };
    } catch (first) {
      // Sites change often; a fresh yt-dlp usually fixes it.
      try { await run(bin, ['-U'], 90000); } catch { /* ignore */ }
      try { return { ok: true, ...(await extract(bin, u.href)) }; } catch { throw first; }
    }
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
}

// ---------------------------------------------------------------- Tags
// Title, artist, album and cover art, read from the file itself.
let mm = null;
async function readTags(file) {
  try {
    if (typeof file !== 'string' || !fs.statSync(file).isFile()) return null;
    mm ??= await import('music-metadata');
    const { common } = await mm.parseFile(file, { duration: false, skipPostHeaders: true });
    let picture = null;
    const pic = mm.selectCover ? mm.selectCover(common.picture) : common.picture?.[0];
    if (pic && pic.data && pic.data.length < 8 * 1024 * 1024) {
      picture = `data:${pic.format || 'image/jpeg'};base64,${Buffer.from(pic.data).toString('base64')}`;
    }
    return {
      title: common.title || null,
      artist: common.artist || (common.artists && common.artists.join(', ')) || null,
      album: common.album || null,
      year: common.year || null,
      picture,
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- Folders
// Dropping a folder plays everything in it (and its subfolders), in order.
const MEDIA_FILE = /\.(mp3|wav|flac|ogg|oga|opus|m4a|aac|weba|webm|mp4|m4v|mov|mkv|ogv)$/i;
function scanFolder(dir) {
  const out = [];
  const walk = (d, depth) => {
    if (depth > 8 || out.length >= 5000) return;
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    const visible = entries.filter((e) => !e.name.startsWith('.'));
    // Files in this folder first, then each subfolder in turn.
    for (const e of visible) {
      if (e.isFile() && MEDIA_FILE.test(e.name)) {
        const full = path.join(d, e.name);
        out.push({ name: e.name, url: pathToFileURL(full).href, path: full });
      }
    }
    for (const e of visible) if (e.isDirectory()) walk(path.join(d, e.name), depth + 1);
  };
  try { if (fs.statSync(dir).isDirectory()) walk(dir, 0); } catch { /* not a folder */ }
  return out;
}
