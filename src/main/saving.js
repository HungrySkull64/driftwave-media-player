'use strict';
// Saving: downloading links, snapshots, showing saved files.
const path = require('path');
const { shell } = require('electron');
const fs = require('fs');
const { execFile, spawn } = require('child_process');
const { getDownloadDir, getSnapDir } = require('./config');
const { helperOptions, systemTool, ensureFfmpeg, ensureYtDlp, isYtUrl, jsRuntimeFor, ytEnv, ytWorkaround } = require('./tools');
const { isProtected, protectedText } = require('./util');
const { canListen } = require('./listen');

// ---------------------------------------------------------------- Snapshots
const snapDir = getSnapDir;
let lastSnap = null; // the last snapshot saved this session (never a path from the page)

/** Save a PNG to Pictures\Driftwave, named after what's playing. */
function saveSnapshot(png, title) {
  try {
    const buf = Buffer.from(png instanceof ArrayBuffer ? new Uint8Array(png) : png);
    if (buf.length < 8 || buf.length > 200e6 || buf.readUInt32BE(0) !== 0x89504e47) throw new Error('Not a picture');
    const dir = snapDir();
    fs.mkdirSync(dir, { recursive: true });
    // Characters Windows doesn't allow in file names (including control characters).
    // eslint-disable-next-line no-control-regex
    const name = String(title || 'Driftwave').replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/[. ]+$/, '') || 'Driftwave';
    const d = new Date();
    const p2 = (n) => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}.${p2(d.getMinutes())}.${p2(d.getSeconds())}`;
    let file = path.join(dir, `${name} ${stamp}.png`);
    for (let i = 2; fs.existsSync(file); i++) file = path.join(dir, `${name} ${stamp} (${i}).png`);
    fs.writeFileSync(file, buf);
    lastSnap = file;
    return { ok: true, file };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
}

/** Open the snapshots folder in Explorer: with the latest snapshot selected,
 *  or (what = 'folder') just the folder. */
function showSnapshots(what) {
  const dir = snapDir();
  if (what === 'folder') { fs.mkdirSync(dir, { recursive: true }); return shell.openPath(dir); }
  if (lastSnap && fs.existsSync(lastSnap)) return shell.showItemInFolder(lastSnap);
  try {
    const newest = fs.readdirSync(dir)
      .filter((n) => /\.png$/i.test(n))
      .map((n) => path.join(dir, n))
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
    if (newest) return shell.showItemInFolder(newest);
  } catch { /* no folder yet */ }
  fs.mkdirSync(dir, { recursive: true });
  return shell.openPath(dir);
}

/**
 * Highlight a saved file in Explorer. Only files Driftwave saved this session
 * (never any path the page asks for). If the exact path can't be found (odd
 * characters in titles can get mangled), show the newest file in the download
 * folder, or just open the folder.
 */
const savedFiles = new Set();
async function showSaved(file) {
  if (typeof file === 'string' && savedFiles.has(file) && fs.existsSync(file)) return shell.showItemInFolder(path.normalize(file));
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

// YouTube sometimes refuses the file itself ("HTTP Error 403: Forbidden") for
// the way yt-dlp asked, e.g. on some VPN or IPv6 connections. Asking again over
// IPv4, or as one of YouTube's other apps, often gets it.
const YT_403_RETRIES = [
  ['-4'],
  ['-4', '--extractor-args', 'youtube:player_client=web_embedded'],
  ['-4', '--extractor-args', 'youtube:player_client=android'],
  ['-4', '--extractor-args', 'youtube:player_client=mweb'],
];
// `job` (optional) lets stopDownload() end the running helper.
async function ytDownload(bin, args, onProgress, job = {}) {
  const url = args[args.length - 1];
  const js = await jsRuntimeFor(url);
  try {
    return await ytDownloadOnce(bin, [...js, ...ytWorkaround(url), ...args], onProgress, job);
  } catch (err) {
    if (job.stopped || !/HTTP Error 403/i.test(err.message) || !isYtUrl(url)) throw err;
    for (const extra of YT_403_RETRIES) {
      try { return await ytDownloadOnce(bin, [...js, ...extra, ...args], onProgress, job); } catch { if (job.stopped) break; /* else the next way */ }
    }
    throw err;
  }
}
function ytDownloadOnce(bin, args, onProgress, job) {
  return new Promise((resolve, reject) => {
    if (job.stopped) return reject(new Error('Stopped'));
    // Force UTF-8 so titles with accents, emoji etc. come back as real file paths.
    const p = spawn(bin, ['--encoding', 'utf-8', ...args], { ...helperOptions(), env: ytEnv(bin) });
    job.child = p;
    let out = '', err = '';
    p.stdout.on('data', (d) => {
      out += d;
      for (const line of String(d).split(/\r?\n/)) {
        if (line.startsWith('TITLE:')) job.onTitle?.(line.slice(6).trim());
        const m = line.match(/^dl:\s*([\d.]+)%\|(.*)$/) || line.match(/^dl:\s*([\d.]+)%/);
        if (!m) continue;
        // Speed (bytes/s), seconds left, bytes so far and in total ("NA" when unknown).
        const [speed, eta, done, total, guess] = String(m[2] || '').split('|').map((x) => (/^[\d.]+$/.test(x) ? +x : null));
        onProgress(+m[1], { speed, eta, done, total: total || guess || null });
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
        reject(new Error(line.replace(/^ERROR:\s*/, '').split('; please report')[0].replace(/ \(caused by .*/, '').slice(0, 180)));
      }
    });
  });
}

// Video choices: [container, yt-dlp sorting]. "Best" takes the top picture
// (4K/8K, often VP9/AV1) and saves MP4 when it can, MKV otherwise. 1080p and
// 720p prefer H.264 + AAC so the MP4 plays everywhere. "res" is the shorter
// side, so vertical videos get their full quality too.
const VIDEO_FORMATS = {
  video: ['mp4/mkv', []],
  video1080: ['mp4', ['-S', 'res:1080,vcodec:h264,acodec:aac']],
  video720: ['mp4', ['-S', 'res:720,vcodec:h264,acodec:aac']],
};

// One download at a time: the window keeps the queue and asks for the next one
// when this returns. Unfinished files wait in their own folder, so stopping (or
// a failure) leaves nothing half-done among your saved files.
let saving = null;
async function downloadLink(sender, pageUrl, mode) {
  const send = (msg) => { if (!sender.isDestroyed()) sender.send('download-status', msg); };
  if (saving) return { ok: false, error: 'Another download is still running' };
  const job = saving = { stopped: false, child: null, onTitle: (title) => send({ state: 'title', title }) };
  let unfinished = null;
  try {
    const u = new URL(pageUrl);
    if (!/^https?:$/.test(u.protocol)) throw new Error('Only http(s) links can be saved');
    const bin = await ensureYtDlp();
    const dir = getDownloadDir();
    unfinished = path.join(dir, '.driftwave-unfinished');
    fs.mkdirSync(dir, { recursive: true });
    const common = [
      '--no-playlist', '--no-warnings', '--newline', '--no-mtime', '--progress',
      '--progress-template', 'download:dl:%(progress._percent_str)s|%(progress.speed)s|%(progress.eta)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s',
      '-P', dir, '-P', `temp:${unfinished}`, '-o', '%(title).150B [%(id)s].%(ext)s',
      '--print', 'before_dl:TITLE:%(title)s', '--print', 'after_move:FILE:%(filepath)s',
    ];
    const onProgress = (pct, more) => send({ state: 'progress', pct, ...more });
    send({ state: 'progress', pct: 0 });
    let file;
    if (mode === 'mp3') {
      // MP3 plays everywhere; converting to it needs FFmpeg.
      const ff = await ensureFfmpeg((text) => send({ state: 'status', text }));
      const extra = ff ? ['--ffmpeg-location', ff] : [];
      file = await ytDownload(bin, [...common, ...extra, '-f', 'ba/b', '-x', '--audio-format', 'mp3', '--audio-quality', '0', '--embed-metadata', u.href], onProgress, job);
    } else if (mode === 'audio') {
      file = await ytDownload(bin, [...common, '-f', 'ba[ext=m4a]/ba/b', u.href], onProgress, job);
    } else if (VIDEO_FORMATS[mode]) {
      // The best picture and sound are usually separate streams (a ready-made
      // file with both is often only 360p), so fetch both and join them with FFmpeg.
      const ff = await ensureFfmpeg((text) => send({ state: 'status', text }));
      const extra = ff ? ['--ffmpeg-location', ff] : [];
      const [container, sort] = VIDEO_FORMATS[mode];
      file = await ytDownload(bin, [...common, ...extra, '-f', 'bv*+ba/b', ...sort, '--merge-output-format', container, u.href], onProgress, job);
    } else {
      throw new Error('Unknown download type');
    }
    if (file) savedFiles.add(file);
    return { ok: true, file };
  } catch (err) {
    if (job.stopped) return { ok: false, stopped: true };
    return { ok: false, error: isProtected(err.message) ? protectedText(pageUrl, canListen()) : err.message || String(err) };
  } finally {
    // Windows may hold on to a file for a moment after its program ends.
    if (unfinished) await fs.promises.rm(unfinished, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
    saving = null;
    job.finished?.();
  }
}

/** Stop the running download; resolves once it has ended and tidied up. */
function stopDownload() {
  const job = saving;
  if (!job) return Promise.resolve();
  job.stopped = true;
  const done = new Promise((resolve) => { job.finished = resolve; });
  const p = job.child;
  if (p && p.exitCode === null) {
    // On Windows yt-dlp runs as two programs (plus FFmpeg), so end all of them.
    if (process.platform === 'win32') execFile(systemTool('taskkill'), ['/PID', String(p.pid), '/T', '/F'], helperOptions(), () => {});
    else p.kill();
  }
  return done;
}

module.exports = { downloadLink, saveSnapshot, showSaved, showSnapshots, stopDownload, ytDownload };
