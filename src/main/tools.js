'use strict';
// Helper programs: yt-dlp, Deno, FFmpeg — finding, downloading, updating and running them.
const fs = require('fs');
const path = require('path');
const { app, net } = require('electron');
const { execFile } = require('child_process');
const { fetchVerified, loadConfig, saveConfig, sha256 } = require('./config');
const { guardArgs, ownProxy } = require('./homenet');
const { helperArgs, isYouTube } = require('./util');

/**
 * Windows looks for a program named without a folder in the current folder
 * first, which is the song's folder when you double-click one. So name Windows'
 * own tools by their full path, and run every helper from the app's own folder.
 */
const systemTool = (name) => (process.platform === 'win32'
  ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', `${name}.exe`) : name);
const helperOptions = () => ({ windowsHide: true, cwd: app.getPath('userData') });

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
 * time a YouTube link is used, and kept up to date after that. If it ever
 * fails, we fall back to the app's own built-in Node.js (Electron can run as
 * plain Node).
 */
const NODE_RUNTIME = ['--js-runtimes', `node:${process.execPath}`];
const denoPath = () => path.join(app.getPath('userData'), 'deno', process.platform === 'win32' ? 'deno.exe' : 'deno');
let denoJob = null;
function ensureDeno() {
  const exe = denoPath();
  if (fs.existsSync(exe)) return Promise.resolve(exe);
  return getDeno();
}
/** Is there a newer Deno? Its published checksum is a tiny file, so ask for that first. */
async function keepDenoFresh() {
  try {
    const { denoChecked = 0, denoSha } = loadConfig();
    if (!fs.existsSync(denoPath()) || Date.now() - denoChecked < 5 * 24 * 3600 * 1000) return;
    if (await publishedDenoSha() !== denoSha) await getDeno();
    else saveConfig({ denoChecked: Date.now() });
  } catch { /* offline or in use: try again next time */ }
}
const DENO_BASE = 'https://github.com/denoland/deno/releases/latest/download/';
const denoZip = () => `deno-${process.platform === 'win32' ? 'x86_64-pc-windows-msvc'
  : process.platform === 'darwin' ? (process.arch === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin')
    : 'x86_64-unknown-linux-gnu'}.zip`;
async function publishedDenoSha() {
  const res = await net.fetch(`${DENO_BASE}${denoZip()}.sha256sum`);
  if (!res.ok) throw new Error(`Couldn't download Deno's checksum (HTTP ${res.status})`);
  const sha = ((await res.text()).match(/[a-f0-9]{64}/i) || [])[0];
  if (!sha) throw new Error('No published checksum for Deno');
  return sha.toLowerCase();
}
/** Download the newest Deno and put it in place (of the old one, if there is one). */
function getDeno() {
  denoJob ??= (async () => {
    const exe = denoPath(), dir = path.dirname(exe), fresh = path.join(dir, 'new');
    const [res, want] = await Promise.all([net.fetch(DENO_BASE + denoZip()), publishedDenoSha()]);
    if (!res.ok) throw new Error(`Couldn't download Deno (HTTP ${res.status})`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (sha256(buf) !== want) throw new Error('Deno failed its safety check (checksum mismatch)');
    fs.rmSync(fresh, { recursive: true, force: true });
    fs.mkdirSync(fresh, { recursive: true });
    try {
      const zip = path.join(fresh, 'deno.zip');
      fs.writeFileSync(zip, buf);
      if (process.platform === 'win32') await run(systemTool('tar'), ['-xf', zip, '-C', fresh], 120000);
      else await run('unzip', ['-o', zip, '-d', fresh], 120000);
      const got = path.join(fresh, path.basename(exe));
      if (!fs.existsSync(got)) throw new Error('Deno download looked wrong');
      if (process.platform !== 'win32') fs.chmodSync(got, 0o755);
      // Windows refuses this while the old one is working; it stays then, until the next try.
      fs.renameSync(got, exe);
    } finally { fs.rmSync(fresh, { recursive: true, force: true }); }
    saveConfig({ denoSha: want, denoChecked: Date.now() });
    return exe;
  })().finally(() => { denoJob = null; });
  return denoJob;
}
/** Which JavaScript runtime to lend yt-dlp for this link. */
// Set when Deno couldn't unlock YouTube's full-quality streams this session.
let denoFailed = false;
function markDenoFailed() { denoFailed = true; }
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
  if (!yt) return [...NODE_RUNTIME, ...impersonateFor(url), ...await guardArgs(url)]; // other sites don't need Deno
  if (denoFailed) return NODE_RUNTIME;
  try { return ['--js-runtimes', `deno:${await ensureDeno()}`]; } catch { return NODE_RUNTIME; }
}
// YouTube sometimes answers "Sign in to confirm you're not a bot" (it does this
// to some internet connections now and then). Asking over IPv4, or as one of
// YouTube's other apps, usually gets through without signing in. Once a way
// works it is kept for the rest of the session.
let ytBotArgs = [];
const YT_BOT_STEPS = [
  ['-4'],
  ['-4', '--extractor-args', 'youtube:player_client=android,web_safari'],
  ['-4', '--extractor-args', 'youtube:player_client=mweb,web_embedded'],
];
const isBotCheck = (msg) => /confirm you.{0,3}re not a bot|sign in to confirm/i.test(String(msg));
function isYtUrl(url) {
  try { return isYouTube(new URL(url)); } catch { return false; }
}
function ytWorkaround(url) { return isYtUrl(url) ? ytBotArgs : []; }
function setYtWorkaround(args) { ytBotArgs = args; }

function ytEnv(bin) {
  if (!/yt-dlp/i.test(path.basename(bin))) return process.env;
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' };
  // A "no proxy for these" list would let it go around the home network check (homenet.js).
  if (!ownProxy()) for (const k of Object.keys(env)) if (/^no_proxy$/i.test(k)) delete env[k];
  return env;
}

/**
 * End a helper program. On Windows yt-dlp runs as two programs (plus FFmpeg), and
 * ending only the first leaves the others working, so end all of them.
 */
function endHelper(p) {
  if (!p?.pid || p.exitCode !== null || p.signalCode) return;
  if (process.platform === 'win32') execFile(systemTool('taskkill'), ['/PID', String(p.pid), '/T', '/F'], helperOptions(), () => {});
  else p.kill();
}

/**
 * Something failed: a site may have changed, and a fresh yt-dlp usually fixes that.
 * Once an hour is plenty, or every broken song in a playlist would wait for it.
 */
let updateJob = null, updatedAt = 0;
function updateAfterFailure(bin) {
  if (Date.now() - updatedAt < 3600e3) return updateJob || Promise.resolve();
  updatedAt = Date.now();
  updateJob = run(bin, ['-U'], 90000).catch(() => {}).finally(() => { updateJob = null; });
  return updateJob;
}

function run(bin, args, timeout = 60000) {
  return new Promise((resolve, reject) => {
    let late = false;
    const timer = setTimeout(() => { late = true; endHelper(p); }, timeout);
    const p = execFile(bin, helperArgs(bin, args), { ...helperOptions(), maxBuffer: 32 * 1024 * 1024, env: ytEnv(bin) }, (err, stdout, stderr) => {
      clearTimeout(timer);
      if (late) reject(new Error('It took too long to answer'));
      else if (err) {
        const line = (stderr || err.message).trim().split('\n').pop();
        // A character the console couldn't show (usually a curly apostrophe) becomes ’.
        const msg = line.replace(/^ERROR:\s*/, '').split('; please report')[0].replace(/\uFFFD/g, '’');
        reject(new Error(msg.length > 180 ? msg.slice(0, 177) + '…' : msg));
      }
      else resolve(stdout);
    });
  });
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
  await run(systemTool('tar'), ['-xf', zip, '-C', tmp], 180000);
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

module.exports = { endHelper, helperOptions, systemTool, NODE_RUNTIME, YT_BOT_STEPS, isBotCheck, isYtUrl, markDenoFailed, ensureFfmpeg, ensureYtDlp, impersonateFor, impersonateHosts, jsRuntimeFor, keepDenoFresh, keepYtDlpFresh, run, setYtWorkaround, updateAfterFailure, updateYtDlpNow, ytDlpPath, ytEnv, ytWorkaround };
