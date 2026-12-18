const { app, BrowserWindow, Menu, ipcMain, session, net, dialog, shell } = require('electron');
const { execFile, spawn } = require('child_process');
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
    title: 'Driftwave Media Player',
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
  ipcMain.handle('download-link', (e, url, mode) => downloadLink(e.sender, url, mode));
  ipcMain.handle('download-dir', () => getDownloadDir());
  ipcMain.handle('choose-download-dir', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Save downloads to…', defaultPath: getDownloadDir(), properties: ['openDirectory', 'createDirectory'] });
    if (!r.canceled && r.filePaths[0]) saveConfig({ downloadDir: r.filePaths[0] });
    return getDownloadDir();
  });
  ipcMain.handle('show-file', (_e, file) => showSaved(file));
  ipcMain.handle('fix-audio', (e, file, duration) => fixAudio(e.sender, file, duration));
  ipcMain.handle('pick-folder', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Play a folder', properties: ['openDirectory'] });
    return r.canceled || !r.filePaths[0] ? [] : scanFolder(r.filePaths[0]);
  });

  app.whenReady().then(() => {
    allowStreamsInVisualizer();
    dressStreamRequests();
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

/**
 * YouTube ties each stream link to the app that asked for it. Send the same
 * browser identity yt-dlp used, and look like the YouTube site, or the
 * streams answer "forbidden".
 */
let streamUA = null;
function rememberStreamHeaders(h) {
  if (h && h['User-Agent']) streamUA = h['User-Agent'];
}
function dressStreamRequests() {
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ['*://*.googlevideo.com/*'] }, (details, cb) => {
    const headers = { ...details.requestHeaders };
    if (streamUA) headers['User-Agent'] = streamUA;
    headers.Origin = 'https://www.youtube.com';
    headers.Referer = 'https://www.youtube.com/';
    cb({ requestHeaders: headers });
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

/**
 * YouTube now needs a JavaScript runtime to unlock its streams. Driftwave
 * lends yt-dlp its own built-in Node.js (Electron can run as plain Node).
 */
const JS_RUNTIME = ['--js-runtimes', `node:${process.execPath}`];
function ytEnv(bin) {
  return /yt-dlp/i.test(path.basename(bin))
    ? { ...process.env, ELECTRON_RUN_AS_NODE: '1', PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }
    : process.env;
}

function run(bin, args, timeout = 60000) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout, windowsHide: true, maxBuffer: 32 * 1024 * 1024, env: ytEnv(bin) }, (err, stdout, stderr) => {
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
    '--no-playlist', '--no-warnings', ...JS_RUNTIME, ...extra,
    '-f', format,
    '--print', 'title', '--print', 'is_live', '--print', 'urls',
    url,
  ]);
  const [title, isLive, ...urls] = out.trim().split(/\r?\n/);
  if (!urls.length || !urls[0]) throw new Error('No playable stream found');
  return { title: title || url, live: isLive === 'True', url: urls[0] };
}

const isYouTube = (u) => /(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/i.test(u.hostname);

/** "2406", "2406s", "40m6s", "1h2m3s" -> seconds */
function parseStart(t) {
  if (!t) return 0;
  if (/^\d+s?$/.test(t)) return parseInt(t, 10);
  const m = t.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  return m ? (+(m[1] || 0)) * 3600 + (+(m[2] || 0)) * 60 + (+(m[3] || 0)) : 0;
}

/** Keep just the video id: timestamps, playlists and radio mixes confuse extraction. */
function cleanYouTubeUrl(u) {
  const start = parseStart(u.searchParams.get('t') || u.searchParams.get('start'));
  let id = u.searchParams.get('v');
  if (u.hostname.endsWith('youtu.be')) id = u.pathname.slice(1).split('/')[0];
  const m = u.pathname.match(/^\/(shorts|live|embed)\/([\w-]{6,})/);
  if (m) id = m[2];
  return { url: id ? `https://www.youtube.com/watch?v=${id}` : u.href, start };
}

/**
 * YouTube: one call for all the details, then pick the best picture (up to
 * 1080p, preferring H.264 for smooth playback) and the best sound ourselves.
 */
// Many YouTube videos carry auto-dubbed sound tracks; always prefer the original.
const origRank = (f) => (/original/i.test(`${f.format_note || ''} ${f.format || ''}`) ? 100 : 0) + (f.language_preference ?? 0);

async function extractYouTube(bin, url) {
  const json = JSON.parse(await run(bin, ['--no-playlist', '--no-warnings', ...JS_RUNTIME, '-J', url], 90000));
  const title = json.title || url;
  const live = !!json.is_live;
  const fmts = (json.formats || []).filter((f) => f.url);
  const direct = (f) => /^https?$/.test(f.protocol || '');
  if (live) {
    const hls = fmts.filter((f) => /m3u8/.test(f.protocol || '') && f.vcodec !== 'none').sort((a, b) => (b.height || 0) - (a.height || 0));
    if (hls[0]) { rememberStreamHeaders(hls[0].http_headers); return { title, live, url: hls[0].acodec && hls[0].acodec !== 'none' ? hls[0].url : (hls[0].manifest_url || hls[0].url) }; }
  }
  const score = (f) => (f.height || 0) * 10 + (/^avc1/.test(f.vcodec || '') ? 5 : /^vp0?9/.test(f.vcodec || '') ? 3 : 0) + (f.fps > 30 ? 1 : 0);
  const video = fmts.filter((f) => direct(f) && f.vcodec && f.vcodec !== 'none' && (!f.acodec || f.acodec === 'none') && (f.height || 0) <= 1080)
    .sort((a, b) => score(b) - score(a))[0];
  const audio = fmts.filter((f) => direct(f) && f.acodec && f.acodec !== 'none' && (!f.vcodec || f.vcodec === 'none'))
    .sort((a, b) => origRank(b) - origRank(a) || (b.abr || b.tbr || 0) - (a.abr || a.tbr || 0))[0];
  // A ready-made HLS stream (picture + sound together) is the backup if the
  // separate streams refuse to play.
  // YouTube's HLS variants are often picture-only; the master playlist
  // (manifest_url) carries the sound track too, and hls.js picks both.
  const hlsFmts = fmts.filter((f) => /m3u8/.test(f.protocol || ''));
  const hlsMuxed = hlsFmts.filter((f) => f.vcodec && f.vcodec !== 'none' && f.acodec && f.acodec !== 'none' && (f.height || 0) <= 1080)
    .sort((a, b) => score(b) - score(a))[0];
  const master = hlsFmts.find((f) => f.manifest_url)?.manifest_url;
  const hls = hlsMuxed || (master ? { url: master, http_headers: hlsFmts[0].http_headers } : null);
  rememberStreamHeaders((audio || video || hls || {}).http_headers || json.http_headers);
  if (audio) return { title, live, url: audio.url, videoUrl: video?.url || null, fallbackUrl: hls?.url || null };
  if (hls) return { title, live, url: hls.url };
  const muxed = fmts.filter((f) => direct(f) && f.vcodec !== 'none' && f.acodec !== 'none').sort((a, b) => (b.height || 0) - (a.height || 0))[0];
  if (muxed) return { title, live, url: muxed.url };
  throw new Error('YouTube gave no playable stream for this video');
}

async function extract(bin, url) {
  const u = new URL(url);
  if (isYouTube(u)) {
    const { url: clean, start } = cleanYouTubeUrl(u);
    return { ...(await extractYouTube(bin, clean)), start, pageUrl: clean };
  }
  // 1) A single stream with both audio and video (HLS for live sites like Twitch).
  try {
    return await ytPrint(bin, url, 'b[protocol^=m3u8]/b');
  } catch (err) {
    if (!/format is not available|No playable stream/i.test(err.message)) throw err;
  }
  // 2) Some sites serve video and audio separately: fetch both, play in sync.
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

// ---------------------------------------------------------------- Settings file
const configFile = () => path.join(app.getPath('userData'), 'config.json');
function loadConfig() {
  try { return JSON.parse(fs.readFileSync(configFile(), 'utf8')); } catch { return {}; }
}
function saveConfig(patch) {
  fs.writeFileSync(configFile(), JSON.stringify({ ...loadConfig(), ...patch }, null, 2));
}
function getDownloadDir() {
  return loadConfig().downloadDir || path.join(app.getPath('music'), 'Driftwave');
}

// ---------------------------------------------------------------- Download a link
// Only offered while a link is playing. Users are responsible for respecting
// each site's terms and copyright (see DISCLAIMER.md).

/** FFmpeg is only needed to join separate video + audio streams (e.g. YouTube). */
async function ensureFfmpeg(onStatus) {
  const dir = path.join(app.getPath('userData'), 'ffmpeg');
  const exe = path.join(dir, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  if (fs.existsSync(exe)) return exe;
  if (process.platform !== 'win32') return null; // use the system ffmpeg elsewhere
  onStatus('Getting FFmpeg (one-time download, about 140 MB)…');
  const url = 'https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip';
  const res = await net.fetch(url);
  if (!res.ok) throw new Error(`Couldn't download FFmpeg (HTTP ${res.status})`);
  fs.mkdirSync(dir, { recursive: true });
  const zip = path.join(dir, 'ffmpeg.zip');
  fs.writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
  // Windows 10+ ships tar, which can unpack zip files.
  const tmp = path.join(dir, 'unpack');
  fs.mkdirSync(tmp, { recursive: true });
  await run('tar', ['-xf', zip, '-C', tmp], 180000);
  const find = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) { const r = find(f); if (r) return r; } else if (e.name.toLowerCase() === 'ffmpeg.exe') return f;
    }
    return null;
  };
  const found = find(tmp);
  if (!found) throw new Error('FFmpeg download looked wrong');
  fs.copyFileSync(found, exe);
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(zip, { force: true });
  return exe;
}

// ---------------------------------------------------------------- Sound fix
/**
 * Many MKV (and some MP4) videos carry Dolby (AC-3/E-AC-3), DTS or TrueHD sound,
 * which the built-in engine can't decode, so they play silently. Convert just
 * the sound to AAC stereo once (cached), then play it alongside the picture.
 */
const fixing = new Map();
function fixAudio(sender, file, duration) {
  if (typeof file !== 'string' || !fs.existsSync(file)) return { ok: false, error: 'File not found' };
  if (!fixing.has(file)) fixing.set(file, doFixAudio(sender, file, duration).finally(() => fixing.delete(file)));
  return fixing.get(file);
}
async function doFixAudio(sender, file, duration) {
  const send = (text) => { if (!sender.isDestroyed()) sender.send('fix-audio-status', text); };
  try {
    const st = fs.statSync(file);
    const dir = path.join(app.getPath('userData'), 'sound-cache');
    fs.mkdirSync(dir, { recursive: true });
    const key = require('crypto').createHash('sha1').update(`${file}|${st.size}|${st.mtimeMs}`).digest('hex').slice(0, 16);
    const out = path.join(dir, `${key}.m4a`);
    if (fs.existsSync(out)) return { ok: true, url: pathToFileURL(out).href };
    // Videos with no sound at all: nothing to fix (and no need to fetch FFmpeg).
    try {
      mm ??= await import('music-metadata');
      const { format } = await mm.parseFile(file, { duration: false, skipCovers: true });
      if (format.trackInfo?.length && !format.trackInfo.some((t) => t.audio)) return { ok: false, error: 'This video has no sound track' };
    } catch { /* unknown layout: try FFmpeg anyway */ }
    const ff = (await ensureFfmpeg(send)) || process.env.DRIFTWAVE_FFMPEG || 'ffmpeg';
    send('Converting sound… 0%');
    const tmp = out + '.part.m4a';
    await new Promise((resolve, reject) => {
      const p = spawn(ff, ['-hide_banner', '-nostats', '-y', '-i', file, '-map', '0:a:0', '-vn', '-sn', '-dn',
        '-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-movflags', '+faststart', '-progress', 'pipe:1', tmp], { windowsHide: true });
      let err = '';
      p.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
      p.stdout.on('data', (d) => {
        const m = /out_time_(?:ms|us)=(\d+)/.exec(String(d));
        if (m && duration > 0) send(`Converting sound… ${Math.min(99, Math.round(+m[1] / 1e6 / duration * 100))}%`);
      });
      p.on('error', reject);
      p.on('close', (code) => {
        if (code === 0) return resolve();
        reject(new Error(/matches no streams|does not contain any stream/i.test(err) ? 'This video has no sound track' : 'Couldn\'t convert the sound'));
      });
    });
    fs.renameSync(tmp, out);
    // Keep the cache small: only the 10 most recent conversions.
    const old = fs.readdirSync(dir).filter((f) => f.endsWith('.m4a') && !f.includes('.part'))
      .map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t).slice(10);
    for (const o of old) fs.rmSync(path.join(dir, o.f), { force: true });
    return { ok: true, url: pathToFileURL(out).href };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
}

/**
 * Highlight a saved file in Explorer. If the exact path can't be found (odd
 * characters in titles can get mangled), show the newest file in the download
 * folder, or just open the folder.
 */
async function showSaved(file) {
  if (typeof file === 'string' && file && fs.existsSync(file)) return shell.showItemInFolder(path.normalize(file));
  const dir = getDownloadDir();
  try {
    const newest = fs.readdirSync(dir)
      .map((n) => path.join(dir, n))
      .filter((f) => fs.statSync(f).isFile())
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
    if (newest) return shell.showItemInFolder(newest);
  } catch { /* fall through */ }
  fs.mkdirSync(dir, { recursive: true });
  return shell.openPath(dir);
}

function ytDownload(bin, args, onProgress) {
  return new Promise((resolve, reject) => {
    // Force UTF-8 so titles with accents, emoji etc. come back as real file paths.
    const p = spawn(bin, ['--encoding', 'utf-8', ...JS_RUNTIME, ...args], { windowsHide: true, env: ytEnv(bin) });
    let out = '', err = '';
    p.stdout.on('data', (d) => {
      out += d;
      for (const line of String(d).split(/\r?\n/)) {
        const m = line.match(/^dl:\s*([\d.]+)%/);
        if (m) onProgress(+m[1]);
      }
    });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', reject);
    p.on('close', (code) => {
      if (code === 0) {
        const file = out.split(/\r?\n/).filter((l) => l.startsWith('FILE:')).pop();
        resolve(file ? file.slice(5).trim() : null);
      } else {
        const line = err.trim().split('\n').pop() || `yt-dlp exited with ${code}`;
        reject(new Error(line.replace(/^ERROR:\s*/, '').split('; please report')[0].slice(0, 180)));
      }
    });
  });
}

async function downloadLink(sender, pageUrl, mode) {
  const send = (msg) => { if (!sender.isDestroyed()) sender.send('download-status', msg); };
  try {
    const u = new URL(pageUrl);
    if (!/^https?:$/.test(u.protocol)) throw new Error('Only http(s) links can be saved');
    const bin = await ensureYtDlp();
    const dir = getDownloadDir();
    fs.mkdirSync(dir, { recursive: true });
    const common = [
      '--no-playlist', '--no-warnings', '--newline', '--no-mtime', '--progress',
      '--progress-template', 'download:dl:%(progress._percent_str)s',
      '-P', dir, '-o', '%(title).150B [%(id)s].%(ext)s',
      '--print', 'after_move:FILE:%(filepath)s',
    ];
    const onProgress = (pct) => send({ state: 'progress', pct });
    send({ state: 'progress', pct: 0 });
    let file;
    if (mode === 'audio') {
      file = await ytDownload(bin, [...common, '-f', 'ba[ext=m4a]/ba/b', u.href], onProgress);
    } else {
      try {
        // A single file that already has picture and sound: no joining needed.
        file = await ytDownload(bin, [...common, '-f', 'b[ext=mp4]/b', u.href], onProgress);
      } catch (err) {
        if (!/format is not available/i.test(err.message)) throw err;
        const ff = await ensureFfmpeg((text) => send({ state: 'status', text }));
        const extra = ff ? ['--ffmpeg-location', ff] : [];
        file = await ytDownload(bin, [...common, ...extra, '-f', 'bv*[height<=1080]+ba/b', '--merge-output-format', 'mp4', u.href], onProgress);
      }
    }
    send({ state: 'done', file, dir });
    return { ok: true, file };
  } catch (err) {
    send({ state: 'error', error: err.message || String(err) });
    return { ok: false, error: err.message || String(err) };
  }
}
