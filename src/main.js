const { app, BrowserWindow, Menu, ipcMain, session, net, dialog, shell, screen } = require('electron');

// Lets the player see (and switch) the sound tracks inside MKV/MP4 files.
app.commandLine.appendSwitch('enable-blink-features', 'AudioVideoTracks');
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
  // Security: the window only ever shows the app's own page. Links never open
  // inside it, and it asks the system for no permissions (camera, location…).
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) e.preventDefault(); });
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  if (fits && saved.max) win.maximize();
  win.loadFile(path.join(__dirname, 'index.html'));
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
  ipcMain.handle('update-info', () => updateInfo());
  ipcMain.handle('check-update', () => checkAppUpdate());
  ipcMain.handle('install-update', (e) => installUpdate(e.sender));
  ipcMain.handle('update-ytdlp', () => updateYtDlpNow());
  ipcMain.handle('cache-link', (e, url) => cacheLink(e.sender, url));
  ipcMain.handle('has-sound', (_e, file) => typeof file === 'string' && fs.existsSync(file) ? hasSoundTrack(file) : false);
  ipcMain.on('sound-start', (e, id, file, pos, mode, track) => soundStart(e.sender, id, file, pos, mode, track));
  ipcMain.handle('probe-media', (e, file) => probeMedia(e.sender, file));
  ipcMain.on('sound-stop', (_e, id) => soundStop(id));
  ipcMain.on('sound-flow', (_e, id, go) => soundFlow(id, go));
  ipcMain.handle('find-subs', (_e, file) => findSubs(file));
  ipcMain.handle('read-subs', (e, src) => readSubs(e.sender, src));
  ipcMain.handle('save-snapshot', (_e, png, title) => saveSnapshot(png, title));
  ipcMain.handle('capture-snapshot', async (e, rect, title) => {
    try {
      const r = rect && Number.isFinite(rect.x) ? {
        x: Math.max(0, Math.round(rect.x)), y: Math.max(0, Math.round(rect.y)),
        width: Math.max(1, Math.round(rect.width)), height: Math.max(1, Math.round(rect.height)),
      } : undefined;
      const img = await e.sender.capturePage(r);
      return saveSnapshot(img.toPNG(), title);
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('set-mini', (_e, on) => setMini(!!on));
  ipcMain.handle('pick-folder', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Play a folder', properties: ['openDirectory'] });
    return r.canceled || !r.filePaths[0] ? [] : scanFolder(r.filePaths[0]);
  });

  app.whenReady().then(() => {
    allowStreamsInVisualizer();
    dressStreamRequests();
    createWindow();
    sendFiles(filesFromArgv(process.argv));
    setTimeout(keepYtDlpFresh, 30000);
    // Leftover from v0.9.7 (sound was converted to files before live decoding existed).
    fs.rm(path.join(app.getPath('userData'), 'sound-cache'), { recursive: true, force: true }, () => {});
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  // Privacy: temporary copies and the web cache don't outlive the app.
  let cleaned = false;
  app.on('before-quit', (e) => {
    if (cleaned) return;
    e.preventDefault();
    cleaned = true;
    for (const job of soundJobs.values()) { try { job.kill(); } catch { /* gone */ } }
    try { fs.rmSync(path.join(app.getPath('userData'), 'link-cache'), { recursive: true, force: true }); } catch { /* in use */ }
    Promise.race([session.defaultSession.clearCache(), new Promise((r) => setTimeout(r, 1500))])
      .catch(() => {}).finally(() => app.quit());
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
    // Only the media and stream requests the visualizer reads, not every page or image.
    if (!['media', 'xhr'].includes(details.resourceType)) return cb({});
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

/** Sites change often: quietly update yt-dlp every 5 days (if it's installed). */
async function keepYtDlpFresh() {
  try {
    const file = ytDlpPath();
    if (!fs.existsSync(file)) return;
    const last = loadConfig().ytDlpChecked || 0;
    if (Date.now() - last < 5 * 24 * 3600 * 1000) return;
    await run(file, ['-U'], 120000);
    saveConfig({ ytDlpChecked: Date.now() });
  } catch { /* offline or busy: try again next time */ }
}

// ---------------------------------------------------------------- Updates
const REPO = 'blurp64/driftwave-media-player';
const newer = (a, b) => {
  const pa = String(a).replace(/^v/, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = String(b).replace(/^v/, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
};
let latestRelease = null;
/** Ask GitHub for the newest published release of Driftwave. */
async function checkAppUpdate() {
  try {
    const res = await net.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
    if (res.status === 404) return { ok: true, version: app.getVersion(), available: false, note: 'No releases published yet' };
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    const rel = await res.json();
    const setup = (rel.assets || []).find((a) => /setup.*\.exe$/i.test(a.name));
    // Only trust the installer's own GitHub address and its published SHA-256.
    const sha = /^sha256:([0-9a-f]{64})$/i.exec(setup?.digest || '')?.[1]?.toLowerCase() || null;
    const okUrl = /^https:\/\/(github\.com|objects\.githubusercontent\.com)\//.test(setup?.browser_download_url || '');
    latestRelease = { tag: rel.tag_name, page: rel.html_url, setup: setup && sha && okUrl ? { url: setup.browser_download_url, name: path.basename(setup.name).replace(/[^\w.-]/g, '_'), size: setup.size, sha } : null };
    saveConfig({ appChecked: Date.now() });
    return { ok: true, version: app.getVersion(), latest: rel.tag_name, available: newer(rel.tag_name, app.getVersion()), canInstall: !!setup && process.platform === 'win32' };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
}
/** Download the new installer and run it; it replaces this version and restarts. */
async function installUpdate(sender) {
  const send = (text) => { if (!sender.isDestroyed()) sender.send('update-status', text); };
  try {
    if (!latestRelease) await checkAppUpdate();
    if (!latestRelease?.setup) { if (latestRelease?.page) shell.openExternal(latestRelease.page); return { ok: false, error: 'Opened the release page' }; }
    send('Downloading the update…');
    const res = await net.fetch(latestRelease.setup.url);
    if (!res.ok) throw new Error(`Download failed (HTTP ${res.status})`);
    const data = Buffer.from(await res.arrayBuffer());
    // Refuse anything that doesn't match the SHA-256 GitHub published for this file.
    if (sha256(data) !== latestRelease.setup.sha) throw new Error("The download didn't match GitHub's checksum, so it was not run");
    const file = path.join(app.getPath('temp'), latestRelease.setup.name);
    fs.writeFileSync(file, data);
    send('Starting the installer…');
    spawn(file, [], { detached: true, stdio: 'ignore' }).unref();
    setTimeout(() => app.quit(), 800);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
}
async function updateInfo() {
  const cfg = loadConfig();
  let ytVersion = null;
  try { if (fs.existsSync(ytDlpPath())) ytVersion = (await run(ytDlpPath(), ['--version'], 20000)).trim(); } catch { /* ignore */ }
  return { version: app.getVersion(), ytVersion, ytChecked: cfg.ytDlpChecked || null };
}
async function updateYtDlpNow() {
  try {
    const file = await ensureYtDlp();
    await run(file, ['-U'], 120000);
    saveConfig({ ytDlpChecked: Date.now() });
    return { ok: true, ytVersion: (await run(file, ['--version'], 20000)).trim() };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
}
function ytDlpPath() {
  return path.join(app.getPath('userData'), process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
}

/** SHA-256 of a buffer, as hex. */
const sha256 = (buf) => require('crypto').createHash('sha256').update(buf).digest('hex');
/** Find a file's expected hash in a checksum list ("<hash>  <name>" per line). */
function expectedHash(list, name) {
  for (const line of String(list).split(/\r?\n/)) {
    const m = line.trim().match(/^([a-f0-9]{64})\s+\*?(.+)$/i);
    if (m && path.basename(m[2].trim()) === name) return m[1].toLowerCase();
  }
  return null;
}
/** Download a release file and check it against the project's published checksums. */
async function fetchVerified(url, sumsUrl, name) {
  const [res, sums] = await Promise.all([net.fetch(url), net.fetch(sumsUrl)]);
  if (!res.ok) throw new Error(`Couldn't download ${name} (HTTP ${res.status})`);
  if (!sums.ok) throw new Error(`Couldn't download ${name}'s checksums (HTTP ${sums.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  const want = expectedHash(await sums.text(), name);
  if (!want) throw new Error(`No published checksum for ${name}`);
  if (sha256(buf) !== want) throw new Error(`${name} failed its safety check (checksum mismatch), not installed`);
  return buf;
}

async function ensureYtDlp() {
  const file = ytDlpPath();
  if (fs.existsSync(file)) return file;
  const asset = process.platform === 'win32' ? 'yt-dlp.exe' : process.platform === 'darwin' ? 'yt-dlp_macos' : 'yt-dlp_linux';
  const base = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/';
  const buf = await fetchVerified(base + asset, base + 'SHA2-256SUMS', asset);
  const tmp = file + '.part';
  fs.writeFileSync(tmp, buf);
  if (process.platform !== 'win32') fs.chmodSync(tmp, 0o755);
  fs.renameSync(tmp, file);
  return file;
}

/**
 * YouTube now needs a JavaScript runtime to unlock its streams. We use Deno,
 * which yt-dlp recommends because it runs that code in a sandbox (no access
 * to your files or network). It's downloaded (and checksum-verified) the first
 * time a YouTube link is used. If that ever fails, we fall back to the app's
 * own built-in Node.js (Electron can run as plain Node).
 */
const NODE_RUNTIME = ['--js-runtimes', `node:${process.execPath}`];
const denoPath = () => path.join(app.getPath('userData'), 'deno', process.platform === 'win32' ? 'deno.exe' : 'deno');
let denoJob = null;
function ensureDeno() {
  const exe = denoPath();
  if (fs.existsSync(exe)) return Promise.resolve(exe);
  denoJob ??= (async () => {
    const target = process.platform === 'win32' ? 'x86_64-pc-windows-msvc'
      : process.platform === 'darwin' ? (process.arch === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin')
        : 'x86_64-unknown-linux-gnu';
    const name = `deno-${target}.zip`;
    const base = 'https://github.com/denoland/deno/releases/latest/download/';
    const [res, sums] = await Promise.all([net.fetch(base + name), net.fetch(base + name + '.sha256sum')]);
    if (!res.ok || !sums.ok) throw new Error(`Couldn't download Deno (HTTP ${res.ok ? sums.status : res.status})`);
    const buf = Buffer.from(await res.arrayBuffer());
    const want = ((await sums.text()).match(/[a-f0-9]{64}/i) || [])[0];
    if (!want || sha256(buf) !== want.toLowerCase()) throw new Error('Deno failed its safety check (checksum mismatch)');
    const dir = path.dirname(exe);
    fs.mkdirSync(dir, { recursive: true });
    const zip = path.join(dir, name);
    fs.writeFileSync(zip, buf);
    if (process.platform === 'win32') await run('tar', ['-xf', zip, '-C', dir], 120000);
    else await run('unzip', ['-o', zip, '-d', dir], 120000);
    fs.rmSync(zip, { force: true });
    if (!fs.existsSync(exe)) throw new Error('Deno download looked wrong');
    if (process.platform !== 'win32') fs.chmodSync(exe, 0o755);
    return exe;
  })().finally(() => { denoJob = null; });
  return denoJob;
}
/** Which JavaScript runtime to lend yt-dlp for this link. */
// Set when Deno couldn't unlock YouTube's full-quality streams this session.
let denoFailed = false;
// Bandcamp (and any site that answers with a "client challenge" page) lets
// yt-dlp in when it presents itself like Firefox. Chrome's look gets blocked.
const impersonateHosts = new Set();
function impersonateFor(url) {
  try {
    const h = new URL(url).hostname.toLowerCase();
    return /(^|\.)bandcamp\.com$/.test(h) || impersonateHosts.has(h) ? ['--impersonate', 'firefox'] : [];
  } catch { return []; }
}
async function jsRuntimeFor(url) {
  let yt = false;
  try { yt = isYouTube(new URL(url)); } catch { /* not a URL */ }
  if (!yt) return [...NODE_RUNTIME, ...impersonateFor(url)]; // other sites don't need Deno
  if (denoFailed) return NODE_RUNTIME;
  try { return ['--js-runtimes', `deno:${await ensureDeno()}`]; } catch { return NODE_RUNTIME; }
}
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
    '--no-playlist', '--no-warnings', ...(await jsRuntimeFor(url)), ...extra,
    '-f', format,
    '--print', 'title', '--print', 'is_live', '--print', '%(http_headers)j', '--print', '%(cookies)j', '--print', 'urls',
    url,
  ]);
  const [title, isLive, headersJson, cookiesJson, ...urls] = out.trim().split(/\r?\n/);
  if (!urls.length || !urls[0]) throw new Error('No playable stream found');
  let headers = null, cookies = null;
  try { headers = JSON.parse(headersJson); } catch { /* none */ }
  try { cookies = JSON.parse(cookiesJson); } catch { /* none */ }
  return { title: title || url, live: isLive === 'True', url: viaProxy(urls[0], headers, cookies) };
}

// ---------------------------------------------------------------- Stream relay
/**
 * Some sites (TikTok, many others) only hand their video files to requests that
 * carry the site's cookies and "came from" its pages. The window can't send
 * those, so a tiny relay on this computer (127.0.0.1 only) fetches the file with
 * the right credentials and passes it through, seeking included.
 */
const http = require('http');
const relays = new Map();
let relayPort = 0;
const relayReady = new Promise((resolve) => {
  const srv = http.createServer(async (req, res) => {
    const r = relays.get((req.url || '').split('/')[2]);
    if (!r) { res.writeHead(404); return res.end(); }
    const ac = new AbortController();
    res.on('close', () => ac.abort());
    try {
      const headers = { ...r.headers };
      if (req.headers.range) headers.Range = req.headers.range;
      const up = await fetch(r.url, { headers, redirect: 'follow', signal: ac.signal });
      const out = { 'access-control-allow-origin': '*', 'accept-ranges': 'bytes' };
      for (const k of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
        const v = up.headers.get(k);
        if (v) out[k] = v;
      }
      res.writeHead(up.status, out);
      if (!up.body) return res.end();
      require('stream').Readable.fromWeb(up.body).on('error', () => res.destroy()).pipe(res);
    } catch {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    }
  });
  srv.listen(0, '127.0.0.1', () => { relayPort = srv.address().port; resolve(); });
  srv.on('error', () => resolve());
});
function cookieHeader(cookies) {
  if (!cookies || typeof cookies !== 'string') return '';
  const skip = /^(domain|path|expires|max-age|secure|httponly|samesite|version|comment)$/i;
  return cookies.split(/;\s*/).map((p) => p.trim()).filter((p) => p.includes('=') && !skip.test(p.split('=')[0])).join('; ');
}
function viaProxy(url, headers, cookies) {
  if (!relayPort || /\.m3u8(\?|$)/i.test(url) || !/^https?:/i.test(url)) return url;
  const cookie = cookieHeader(cookies);
  if (!cookie && !headers?.Referer) return url; // plain links play directly
  const h = { ...(headers || {}) };
  if (cookie) h.Cookie = cookie;
  const id = require('crypto').randomBytes(8).toString('hex');
  relays.set(id, { url, headers: h });
  if (relays.size > 50) relays.delete(relays.keys().next().value);
  return `http://127.0.0.1:${relayPort}/s/${id}/video`;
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

// Without a working JavaScript runtime YouTube only hands out a low-quality
// (360p) stream, so check what we got and retry with the built-in runtime.
const bestHeight = (json) => Math.max(0, ...(json.formats || []).filter((f) => f.url && f.vcodec && f.vcodec !== 'none').map((f) => f.height || 0));
async function youTubeInfo(bin, url) {
  const ask = async (runtime) => JSON.parse(await run(bin, ['--no-playlist', '--no-warnings', ...runtime, '-J', url], 90000));
  const runtime = await jsRuntimeFor(url);
  let json = await ask(runtime);
  const first = json;
  if (!json.is_live && bestHeight(json) < 480 && runtime !== NODE_RUNTIME) {
    try {
      const again = await ask(NODE_RUNTIME);
      if (bestHeight(again) > bestHeight(json)) {
        console.warn('Deno could not unlock YouTube streams; using the built-in runtime from now on');
        denoFailed = true;
        json = again;
      }
    } catch { /* keep what we have */ }
  }
  return { json, first };
}

// A single stream with picture and sound together: lower quality, but the
// most reliable thing YouTube hands out. The last resort before a download.
const safeStream = (json) => (json.formats || [])
  .filter((f) => f.url && /^https?$/.test(f.protocol || '') && f.vcodec && f.vcodec !== 'none' && f.acodec && f.acodec !== 'none')
  .sort((a, b) => (b.height || 0) - (a.height || 0))[0]?.url || null;

async function extractYouTube(bin, url) {
  const { json, first } = await youTubeInfo(bin, url);
  const safeUrl = safeStream(first) || safeStream(json);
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
  const subs = live ? [] : youTubeSubs(json);
  if (audio) return { title, live, url: audio.url, videoUrl: video?.url || null, fallbackUrl: hls?.url || null, safeUrl, subs };
  if (hls) return { title, live, url: hls.url, safeUrl, subs };
  const muxed = fmts.filter((f) => direct(f) && f.vcodec !== 'none' && f.acodec !== 'none').sort((a, b) => (b.height || 0) - (a.height || 0))[0];
  if (muxed) return { title, live, url: muxed.url };
  throw new Error('YouTube gave no playable stream for this video');
}

// ---------------------------------------------------------------- Captions (YouTube)
// Captions people uploaded, plus YouTube's automatic ones in the video's own
// language only (not the dozens of machine translations).
const subUrls = new Set();
function youTubeSubs(json) {
  const vtt = (arr) => (arr || []).find((x) => x.ext === 'vtt' && x.url);
  const out = [];
  for (const [lang, arr] of Object.entries(json.subtitles || {})) {
    if (/live_chat/i.test(lang)) continue;
    const f = vtt(arr);
    if (f) out.push({ lang, title: f.name || '', url: f.url });
  }
  const auto = json.automatic_captions || {};
  const origKey = Object.keys(auto).find((k) => /-orig$/.test(k)) || (json.language && auto[json.language] ? json.language : null);
  if (origKey) {
    const f = vtt(auto[origKey]);
    if (f) out.push({ lang: origKey.replace(/-orig$/, ''), title: '', url: f.url, auto: true });
  }
  const list = out.slice(0, 40);
  for (const s of list) subUrls.add(s.url);
  if (subUrls.size > 400) subUrls.clear(); // old links expire anyway
  for (const s of list) subUrls.add(s.url);
  return list;
}

// ---------------------------------------------------------------- Playlists
/** Is this a playlist link? Returns the list's own address (and where to start). */
function playlistOf(u) {
  if (isYouTube(u)) {
    const list = u.searchParams.get('list');
    // Mixes (RD…) never end; Liked / Watch later need signing in.
    if (!list || /^(RD|UL|LL|WL)/.test(list)) return null;
    return { url: `https://www.youtube.com/playlist?list=${encodeURIComponent(list)}`, startId: u.searchParams.get('v') || null };
  }
  if (/\/sets\/|\/album\/|\/playlists?\b/i.test(u.pathname)) return { url: u.href, startId: null };
  return null;
}
async function listPlaylist(bin, pl) {
  const json = JSON.parse(await run(bin, ['--flat-playlist', '--no-warnings', ...impersonateFor(pl.url), '--playlist-end', '500', '-J', pl.url], 120000));
  if (!Array.isArray(json.entries)) return null;
  let entries = json.entries.filter((e) => e && !/^\[(private|deleted)/i.test(e.title || '')).map((e) => {
    let link = e.url || e.webpage_url || '';
    if (!/^https?:/i.test(link) && e.id && /youtube/i.test(e.ie_key || json.extractor || '')) link = `https://www.youtube.com/watch?v=${e.id}`;
    return { id: e.id || '', title: e.title || '', url: link };
  }).filter((e) => /^https?:/i.test(e.url));
  if (pl.startId) {
    const i = entries.findIndex((e) => e.id === pl.startId);
    if (i > 0) entries = entries.slice(i);
  }
  if (entries.length < 2) return null;
  return { title: json.title || 'Playlist', entries: entries.map(({ title, url }) => ({ title, url })) };
}

async function extract(bin, url) {
  const u = new URL(url);
  if (isYouTube(u)) {
    const { url: clean, start } = cleanYouTubeUrl(u);
    return { ...(await extractYouTube(bin, clean)), start, pageUrl: clean };
  }
  // 1) A single stream with both audio and video (HLS for live sites like Twitch).
  try {
    return await ytPrint(bin, url, 'b[protocol^=m3u8]/b[vcodec^=avc]/b[vcodec^=h264]/b');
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
    // Playlists (and albums/sets on other sites): hand back the list; each
    // entry is looked up when its turn comes.
    const pl = playlistOf(u);
    if (pl) {
      try {
        const list = await listPlaylist(bin, pl);
        if (list) return { ok: true, playlist: true, ...list };
      } catch { /* not a list after all: play it as one link */ }
    }
    try {
      return { ok: true, ...(await extract(bin, u.href)) };
    } catch (first) {
      // Blocked by a bot check: try again looking like Firefox.
      if (/client challenge/i.test(first.message) && !impersonateHosts.has(u.hostname.toLowerCase())) {
        impersonateHosts.add(u.hostname.toLowerCase());
        try { return { ok: true, ...(await extract(bin, u.href)) }; } catch { /* fall through */ }
      }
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
const MEDIA_FILE = /\.(mp3|wav|flac|ogg|oga|opus|m4a|aac|weba|webm|mp4|m4v|mov|mkv|ogv|avi|wmv|asf|flv|f4v|mpg|mpeg|mpe|vob|mts|m2ts|3gp|3g2|divx|wma|aif|aiff|ape|wv|mka|ac3|dts|amr|mpc|tta)$/i;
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
  // The installer ships FFmpeg, so normally there's nothing to download.
  const bundled = path.join(process.resourcesPath || '', 'ffmpeg', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  if (app.isPackaged && fs.existsSync(bundled)) return bundled;
  const dir = path.join(app.getPath('userData'), 'ffmpeg');
  const exe = path.join(dir, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  if (fs.existsSync(exe)) return exe;
  if (process.platform !== 'win32') return null; // use the system ffmpeg elsewhere
  onStatus('Getting FFmpeg (one-time download, about 140 MB)…');
  const url = 'https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip';
  const buf = await fetchVerified(url, 'https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/checksums.sha256', 'ffmpeg-master-latest-win64-gpl.zip');
  fs.mkdirSync(dir, { recursive: true });
  const zip = path.join(dir, 'ffmpeg.zip');
  fs.writeFileSync(zip, buf);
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

// ---------------------------------------------------------------- Link backup
/**
 * Last resort for links that refuse to stream (some sites lock their files to
 * their own player): let yt-dlp fetch a copy into a small cache, then play that.
 * Quick for short clips (TikTok, Instagram, X…). Keeps the 5 most recent.
 */
async function cacheLink(sender, pageUrl) {
  const send = (text) => { if (!sender.isDestroyed()) sender.send('cache-status', text); };
  try {
    const u = new URL(pageUrl);
    if (!/^https?:$/.test(u.protocol)) throw new Error('Only http(s) links');
    const bin = await ensureYtDlp();
    const dir = path.join(app.getPath('userData'), 'link-cache');
    fs.mkdirSync(dir, { recursive: true });
    const common = ['--no-playlist', '--no-warnings', '--newline', '--progress',
      '--progress-template', 'download:dl:%(progress._percent_str)s',
      '-P', dir, '-o', '%(id)s.%(ext)s', '--print', 'after_move:FILE:%(filepath)s'];
    const onProgress = (pct) => send(`Loading a copy… ${Math.round(pct)}%`);
    send('Loading a copy…');
    let file;
    try {
      file = await ytDownload(bin, [...common, '-f', 'b[vcodec^=avc]/b[vcodec^=h264]/b', u.href], onProgress);
    } catch (err) {
      if (!/format is not available/i.test(err.message)) throw err;
      const ff = await ensureFfmpeg(send);
      file = await ytDownload(bin, [...common, ...(ff ? ['--ffmpeg-location', ff] : []), '-f', 'bv*[height<=1080]+ba/b', '--merge-output-format', 'mp4', u.href], onProgress);
    }
    if (!file || !fs.existsSync(file)) throw new Error("Couldn't load a copy");
    const old = fs.readdirSync(dir).map((f) => path.join(dir, f)).filter((f) => f !== file && fs.statSync(f).isFile())
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs).slice(4);
    for (const f of old) fs.rmSync(f, { force: true });
    return { ok: true, url: pathToFileURL(file).href };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
}

// ---------------------------------------------------------------- Sound fix
/**
 * Many MKV (and some MP4) videos carry Dolby (AC-3/E-AC-3), DTS or TrueHD sound,
 * which the built-in engine can't decode, so they'd play silently. Like VLC, we
 * decode that sound live with FFmpeg as the video plays, starting from where
 * you are, and hand it to the window as a stream (AAC in fragmented MP4).
 */
const soundJobs = new Map();
async function hasSoundTrack(file) {
  try {
    mm ??= await import('music-metadata');
    const { format } = await mm.parseFile(file, { duration: false, skipCovers: true });
    return !format.trackInfo?.length || format.trackInfo.some((t) => t.audio);
  } catch { return true; }
}
/**
 * Look inside any media file with FFmpeg: length, and whether it has picture
 * and sound (and which codecs), so we know how to convert it.
 */
const probes = new Map();
async function probeMedia(sender, file) {
  try {
    if (typeof file !== 'string' || !fs.existsSync(file)) throw new Error('File not found');
    const st = fs.statSync(file);
    const key = `${file}|${st.size}|${st.mtimeMs}`;
    if (probes.has(key)) return probes.get(key);
    const ff = (await ensureFfmpeg((text) => { if (!sender.isDestroyed()) sender.send('sound-status', 0, text); })) || process.env.DRIFTWAVE_FFMPEG || 'ffmpeg';
    const info = await new Promise((resolve) => {
      const p = spawn(ff, ['-hide_banner', '-nostdin', '-i', file], { windowsHide: true });
      let err = '';
      p.stderr.on('data', (d) => { err += d; });
      p.on('error', () => resolve(''));
      p.on('close', () => resolve(err));
    });
    const dm = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(info);
    const duration = dm ? +dm[1] * 3600 + +dm[2] * 60 + +dm[3] : NaN;
    const videoLine = info.split('\n').find((l) => /Stream #.*Video:/.test(l) && !/attached pic|\(mjpeg|png\b/i.test(l)) || '';
    const audioLine = info.split('\n').find((l) => /Stream #.*Audio:/.test(l)) || '';
    if (!videoLine && !audioLine) throw new Error("FFmpeg couldn't read this file");
    // Each sound track's language and name, for the language picker.
    const lines = info.split('\n');
    const audioTracks = [];
    lines.forEach((l, i) => {
      const m = /Stream #\d+:\d+(?:\[\w+\])?(?:\((\w+)\))?: Audio:/.exec(l);
      if (!m) return;
      let title = '';
      for (let j = i + 1; j < lines.length && !/Stream #/.test(lines[j]); j++) {
        const tm = /^\s+title\s*:\s*(.+)$/.exec(lines[j]);
        if (tm) { title = tm[1].trim(); break; }
      }
      audioTracks.push({ lang: m[1] && m[1] !== 'und' ? m[1] : '', title });
    });
    // Subtitles inside the file. Only text ones can be shown (not picture-based PGS/DVD subs).
    const subTracks = [];
    let subN = 0;
    lines.forEach((l, i) => {
      const m = /Stream #\d+:\d+(?:\[\w+\])?(?:\((\w+)\))?: Subtitle: (\w+)/.exec(l);
      if (!m) return;
      const index = subN++;
      if (!/^(subrip|srt|ass|ssa|webvtt|mov_text|text)$/i.test(m[2])) return;
      let title = '';
      for (let j = i + 1; j < lines.length && !/Stream #/.test(lines[j]); j++) {
        const tm = /^\s+title\s*:\s*(.+)$/.exec(lines[j]);
        if (tm) { title = tm[1].trim(); break; }
      }
      subTracks.push({ index, lang: m[1] && m[1] !== 'und' ? m[1] : '', title, forced: /\(forced\)/.test(l) });
    });
    // Chapter marks (MP4/MKV), for the [ and ] keys.
    const chapters = [];
    lines.forEach((l, i) => {
      const m = /Chapter #\d+:\d+: start ([\d.]+), end/.exec(l);
      if (!m) return;
      let title = '';
      for (let j = i + 1; j < lines.length && !/Chapter #|Stream #|Duration:/.test(lines[j]); j++) {
        const tm = /^\s+title\s*:\s*(.+)$/.exec(lines[j]);
        if (tm) { title = tm[1].trim(); break; }
      }
      chapters.push({ start: +m[1], title });
    });
    const res = {
      ok: true,
      duration,
      chapters: chapters.slice(0, 300),
      audioTracks,
      subTracks,
      hasVideo: !!videoLine,
      hasAudio: !!audioLine,
      // H.264 in 8-bit 4:2:0 can be passed through as-is (fast); anything else is re-encoded.
      copyVideo: /Video:\s*h264\b/.test(videoLine) && /yuv420p[,\s(]/.test(videoLine) && !/yuv420p10/.test(videoLine),
    };
    probes.set(key, res);
    return res;
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
}

async function soundStart(sender, id, file, pos, mode = 'audio', track = 0) {
  const aMap = `0:a:${Number.isInteger(track) && track >= 0 && track < 64 ? track : 0}`;
  const send = (ch, ...args) => { if (!sender.isDestroyed()) sender.send(ch, id, ...args); };
  try {
    if (typeof file !== 'string' || !fs.existsSync(file)) throw new Error('File not found');
    const full = mode === 'full';
    const probe = full ? await probeMedia(sender, file) : null;
    if (full && !probe.ok) throw new Error(probe.error);
    if (!full && !(await hasSoundTrack(file))) throw new Error('This video has no sound track');
    const ff = (await ensureFfmpeg((text) => send('sound-status', text))) || process.env.DRIFTWAVE_FFMPEG || 'ffmpeg';
    const args = ['-hide_banner', '-loglevel', 'error', '-nostdin'];
    if (pos > 0) args.push('-ss', String(pos));
    if (full) {
      // Picture and sound together, timed exactly like the original file.
      args.push('-copyts', '-start_at_zero', '-i', file, '-map', '0:v:0');
      if (probe.hasAudio) args.push('-map', aMap);
      args.push('-sn', '-dn');
      if (probe.copyVideo) args.push('-c:v', 'copy');
      else args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p',
        '-vf', "scale='min(1920,iw)':-2", '-g', '50');
      if (probe.hasAudio) args.push('-c:a', 'aac', '-b:a', '192k', '-ac', '2');
    } else {
      args.push('-i', file, '-map', aMap, '-vn', '-sn', '-dn', '-c:a', 'aac', '-b:a', '192k', '-ac', '2');
    }
    args.push('-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-frag_duration', '500000', 'pipe:1');
    const p = spawn(ff, args, { windowsHide: true });
    soundJobs.set(id, p);
    let err = '';
    p.stdout.on('data', (chunk) => send('sound-data', chunk));
    p.stderr.on('data', (d) => { err = (err + d).slice(-1000); });
    p.on('error', (e) => send('sound-end', e.message));
    p.on('close', (code) => {
      soundJobs.delete(id);
      send('sound-end', code === 0 || p.killed ? null
        : /matches no streams/i.test(err) ? 'This video has no sound track'
          : full ? "Couldn't convert this file" : "Couldn't decode the sound");
    });
  } catch (e) {
    send('sound-end', e.message || String(e));
  }
}
// ---------------------------------------------------------------- Subtitles
const SUB_EXT = /\.(srt|vtt|ass|ssa)$/i;
/** Subtitle files next to a video: Movie.srt, Movie.en.srt, Subs/English.srt… */
function findSubs(file) {
  try {
    if (typeof file !== 'string' || !fs.existsSync(file)) return [];
    const dir = path.dirname(file);
    const base = path.basename(file, path.extname(file)).toLowerCase();
    const out = [];
    for (const name of fs.readdirSync(dir)) {
      if (!SUB_EXT.test(name)) continue;
      const stem = name.replace(SUB_EXT, '');
      const low = stem.toLowerCase();
      if (low !== base && !low.startsWith(`${base}.`)) continue;
      out.push({ file: path.join(dir, name), tag: stem.slice(base.length + 1) });
    }
    // A "Subs" folder beside the video (common for downloaded films).
    for (const sub of ['Subs', 'Subtitles', 'subs', 'subtitles']) {
      const d = path.join(dir, sub);
      if (!fs.existsSync(d) || !fs.statSync(d).isDirectory()) continue;
      const inner = path.join(d, path.basename(file, path.extname(file)));
      const where = fs.existsSync(inner) && fs.statSync(inner).isDirectory() ? inner : d;
      for (const name of fs.readdirSync(where).slice(0, 60)) {
        if (SUB_EXT.test(name)) out.push({ file: path.join(where, name), tag: name.replace(SUB_EXT, '').replace(/^\d+_/, '') });
      }
      break;
    }
    return out.slice(0, 40);
  } catch { return []; }
}
/** Text from bytes in UTF-8, UTF-16 or (older files) Windows-1252. */
function decodeText(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('windows-1252').decode(buf); }
}
/** Run FFmpeg and return what it writes (as text). */
async function ffmpegText(sender, args) {
  const ff = (await ensureFfmpeg((text) => { if (!sender.isDestroyed()) sender.send('sound-status', 0, text); })) || process.env.DRIFTWAVE_FFMPEG || 'ffmpeg';
  return new Promise((resolve, reject) => {
    const p = spawn(ff, ['-hide_banner', '-loglevel', 'error', '-nostdin', ...args], { windowsHide: true });
    const chunks = [];
    let size = 0, err = '';
    const timer = setTimeout(() => p.kill(), 180000);
    p.stdout.on('data', (c) => { size += c.length; if (size < 30e6) chunks.push(c); });
    p.stderr.on('data', (d) => { err = (err + d).slice(-500); });
    p.on('error', (e) => { clearTimeout(timer); reject(e); });
    p.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(decodeText(Buffer.concat(chunks)));
      else reject(new Error(err.trim().split('\n').pop() || "Couldn't read these subtitles"));
    });
  });
}
async function readSubs(sender, src) {
  try {
    if (!src || typeof src !== 'object') throw new Error('Nothing to read');
    if (src.kind === 'url') {
      if (!subUrls.has(src.url)) throw new Error('Unknown caption link');
      const r = await net.fetch(src.url);
      if (!r.ok) throw new Error(`The site said ${r.status}`);
      return { ok: true, text: await r.text() };
    }
    if (typeof src.file !== 'string' || !fs.existsSync(src.file)) throw new Error('File not found');
    if (src.kind === 'file') {
      if (!SUB_EXT.test(src.file)) throw new Error('Not a subtitle file');
      if (fs.statSync(src.file).size > 20e6) throw new Error('Subtitle file is too big');
      if (/\.(srt|vtt)$/i.test(src.file)) return { ok: true, text: decodeText(fs.readFileSync(src.file)) };
      return { ok: true, text: await ffmpegText(sender, ['-i', src.file, '-f', 'srt', 'pipe:1']) };
    }
    if (src.kind === 'embedded') {
      const n = Number.isInteger(src.index) && src.index >= 0 && src.index < 100 ? src.index : 0;
      return { ok: true, text: await ffmpegText(sender, ['-i', src.file, '-map', `0:s:${n}`, '-f', 'srt', 'pipe:1']) };
    }
    throw new Error('Unknown subtitle source');
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
}

// ---------------------------------------------------------------- Snapshots
/** Save a PNG to Pictures\Driftwave, named after what's playing. */
function saveSnapshot(png, title) {
  try {
    const buf = Buffer.from(png instanceof ArrayBuffer ? new Uint8Array(png) : png);
    if (buf.length < 8 || buf.length > 200e6 || buf.readUInt32BE(0) !== 0x89504e47) throw new Error('Not a picture');
    const dir = path.join(app.getPath('pictures'), 'Driftwave');
    fs.mkdirSync(dir, { recursive: true });
    const name = String(title || 'Driftwave').replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/[. ]+$/, '') || 'Driftwave';
    const d = new Date();
    const p2 = (n) => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}.${p2(d.getMinutes())}.${p2(d.getSeconds())}`;
    let file = path.join(dir, `${name} ${stamp}.png`);
    for (let i = 2; fs.existsSync(file); i++) file = path.join(dir, `${name} ${stamp} (${i}).png`);
    fs.writeFileSync(file, buf);
    return { ok: true, file };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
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

function soundStop(id) {
  const p = soundJobs.get(id);
  if (p) { p.kill(); soundJobs.delete(id); }
}
function soundFlow(id, go) {
  const p = soundJobs.get(id);
  if (p) go ? p.stdout.resume() : p.stdout.pause();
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

async function ytDownload(bin, args, onProgress) {
  const runtime = await jsRuntimeFor(args[args.length - 1]);
  return new Promise((resolve, reject) => {
    // Force UTF-8 so titles with accents, emoji etc. come back as real file paths.
    const p = spawn(bin, ['--encoding', 'utf-8', ...runtime, ...args], { windowsHide: true, env: ytEnv(bin) });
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
    if (mode === 'mp3') {
      // MP3 plays everywhere; converting to it needs FFmpeg.
      const ff = await ensureFfmpeg((text) => send({ state: 'status', text }));
      const extra = ff ? ['--ffmpeg-location', ff] : [];
      file = await ytDownload(bin, [...common, ...extra, '-f', 'ba/b', '-x', '--audio-format', 'mp3', '--audio-quality', '0', '--embed-metadata', u.href], onProgress);
    } else if (mode === 'audio') {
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
