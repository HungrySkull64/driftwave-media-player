'use strict';
// Local files: tags, folders, probing with FFmpeg, live sound decoding, subtitles.
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { spawn } = require('child_process');
const { net } = require('electron');
const { ensureFfmpeg, helperOptions } = require('./tools');
const { loadConfig, saveConfig } = require('./config');
const { subUrls } = require('./links');
const { buildM3u, decodeText, networkServer, parseM3u, playlistMayOpen } = require('./util');

// ---------------------------------------------------------------- Tags
// Title, artist and album, read from the file itself; the cover art only when
// asked (a big folder's worth of covers would fill the memory).
let mm = null;
async function readTags(file, cover = false) {
  try {
    if (typeof file !== 'string' || !fs.statSync(file).isFile()) return null;
    mm ??= await import('music-metadata');
    rememberServer(file);
    const { common } = await mm.parseFile(file, { duration: false, skipPostHeaders: true, skipCovers: !cover });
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

// ---------------------------------------------------------------- Playlists
// Network servers you have opened files from yourself: playlists may use those.
const knownServers = () => { const k = loadConfig().knownServers; return Array.isArray(k) ? k : []; };
function rememberServer(file) {
  if (process.platform !== 'win32') return;
  const server = networkServer(file), known = knownServers();
  if (!server || server === '?' || known.includes(server)) return;
  try { saveConfig({ knownServers: [...known, server].slice(-50) }); } catch { /* not saved: ask again next time */ }
}
// Up next can be saved as an .m3u8 playlist and opened again later (also from
// Explorer or by dropping it). Files that have moved are skipped.
const PLAYLIST_FILE = /\.m3u8?$/i;
/** @returns {{items: object[], skipped: number}} skipped: entries on network servers you haven't used */
function readPlaylist(file) {
  const none = { items: [], skipped: 0 };
  try {
    if (typeof file !== 'string' || !PLAYLIST_FILE.test(file)) return none;
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > 5e6) return none;
    const buf = fs.readFileSync(file);
    const text = /\.m3u8$/i.test(file) ? buf.toString('utf8') : decodeText(buf);
    const out = [], known = knownServers();
    let skipped = 0;
    for (const e of parseM3u(text, path.dirname(file))) {
      if (e.isLink) { out.push({ link: e.location, title: e.title }); continue; }
      // Before touching the path at all.
      if (process.platform === 'win32' && !playlistMayOpen(e.location, file, known)) { skipped++; continue; }
      try {
        if (MEDIA_FILE.test(e.location) && fs.statSync(e.location).isFile()) {
          out.push({ name: path.basename(e.location), url: pathToFileURL(e.location).href, path: e.location, title: e.title });
        }
      } catch { /* moved or deleted: skip */ }
      if (out.length >= 5000) break;
    }
    return { items: out, skipped };
  } catch { return none; }
}
/** Ask where to save, then write the playlist. Entries: {path | link, title, duration}. */
async function savePlaylist(win, entries) {
  if (!Array.isArray(entries) || !entries.length) return { ok: false };
  const { dialog, app } = require('electron');
  const r = await dialog.showSaveDialog(win, {
    title: 'Save Up next as a playlist',
    defaultPath: path.join(app.getPath('music'), 'Up next.m3u8'),
    filters: [{ name: 'Playlist', extensions: ['m3u8'] }],
  });
  if (r.canceled || !r.filePath) return { ok: false };
  const items = entries.slice(0, 5000).map((e) => ({
    location: typeof e?.link === 'string' && /^https?:\/\//i.test(e.link) ? e.link : typeof e?.path === 'string' ? e.path : '',
    title: typeof e?.title === 'string' ? e.title : '',
    duration: Number(e?.duration),
  }));
  try {
    fs.writeFileSync(r.filePath, buildM3u(items), 'utf8');
    return { ok: true, file: r.filePath, count: items.filter((i) => i.location).length };
  } catch (err) { return { ok: false, error: err.message }; }
}

// FFmpeg reads names like "concat:…" or "http://…" as protocols, so only ever
// hand it a full path to a file that exists on disk.
const isLocalFile = (f) => typeof f === 'string' && path.isAbsolute(f) && fs.existsSync(f) && fs.statSync(f).isFile();
// FFmpeg goes by a file's contents, not its name, and a few formats (DASH, HLS,
// concat lists…) are lists of other files to open. A "video" from a stranger
// must not send it anywhere, so only formats that hold their own media are allowed.
const FORMATS = ['3gp', 'aac', 'ac3', 'ac4', 'aiff', 'amr', 'amrnb', 'amrwb', 'ape', 'asf', 'ass', 'au', 'av1', 'avi', 'caf', 'dsf', 'dts', 'dtshd', 'dv',
  'eac3', 'flac', 'flv', 'h261', 'h263', 'h264', 'hevc', 'iff', 'ivf', 'live_flv', 'loas', 'm4v', 'matroska', 'mjpeg', 'mlp', 'mov', 'mp3', 'mpc', 'mpc8',
  'mpeg', 'mpegts', 'mpegvideo', 'mxf', 'nsv', 'nut', 'obu', 'ogg', 'rm', 'shn', 'srt', 'tak', 'truehd', 'tta', 'vc1', 'w64', 'wav', 'webvtt', 'wtv', 'wv', 'xwma'].join(',');
const input = (file) => ['-format_whitelist', FORMATS, '-i', file];

// ---------------------------------------------------------------- Sound fix
/**
 * Many MKV (and some MP4) videos carry Dolby (AC-3/E-AC-3), DTS or TrueHD sound,
 * which the built-in engine can't decode, so they'd play silently. Like VLC, we
 * decode that sound live with FFmpeg as the video plays, starting from where
 * you are, and hand it to the window as a stream (AAC in fragmented MP4).
 */
const soundJobs = new Map();
const soundWanted = new Set(); // jobs asked for and not stopped yet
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
    if (!isLocalFile(file)) throw new Error('File not found');
    const st = fs.statSync(file);
    const key = `${file}|${st.size}|${st.mtimeMs}`;
    if (probes.has(key)) return probes.get(key);
    const ff = (await ensureFfmpeg((text) => { if (!sender.isDestroyed()) sender.send('sound-status', 0, text); })) || process.env.DRIFTWAVE_FFMPEG || 'ffmpeg';
    const info = await new Promise((resolve) => {
      const p = spawn(ff, ['-hide_banner', '-nostdin', ...input(file)], helperOptions());
      let err = '';
      const timer = setTimeout(() => p.kill(), 60000);
      p.stderr.on('data', (d) => { if (err.length < 4e6) err += d; });
      p.on('error', () => { clearTimeout(timer); resolve(''); });
      p.on('close', () => { clearTimeout(timer); resolve(err); });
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
    if (probes.size > 200) probes.delete(probes.keys().next().value);
    probes.set(key, res);
    return res;
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
}

async function soundStart(sender, id, file, pos, mode = 'audio', track = 0) {
  const aMap = `0:a:${Number.isInteger(track) && track >= 0 && track < 64 ? track : 0}`;
  const send = (ch, ...args) => { if (!sender.isDestroyed()) sender.send(ch, id, ...args); };
  soundWanted.add(id);
  try {
    if (!isLocalFile(file)) throw new Error('File not found');
    const full = mode === 'full';
    const probe = full ? await probeMedia(sender, file) : null;
    if (full && !probe.ok) throw new Error(probe.error);
    if (!full && !(await hasSoundTrack(file))) throw new Error('This video has no sound track');
    const ff = (await ensureFfmpeg((text) => send('sound-status', text))) || process.env.DRIFTWAVE_FFMPEG || 'ffmpeg';
    const args = ['-hide_banner', '-loglevel', 'error', '-nostdin'];
    const at = Number(pos);
    if (Number.isFinite(at) && at > 0) args.push('-ss', String(at));
    if (full) {
      // Picture and sound together, timed exactly like the original file.
      args.push('-copyts', '-start_at_zero', ...input(file), '-map', '0:v:0');
      if (probe.hasAudio) args.push('-map', aMap);
      args.push('-sn', '-dn');
      if (probe.copyVideo) args.push('-c:v', 'copy');
      else args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p',
        '-vf', "scale='min(1920,iw)':-2", '-g', '50');
      if (probe.hasAudio) args.push('-c:a', 'aac', '-b:a', '192k', '-ac', '2');
    } else {
      args.push(...input(file), '-map', aMap, '-vn', '-sn', '-dn', '-c:a', 'aac', '-b:a', '192k', '-ac', '2');
    }
    args.push('-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-frag_duration', '500000', 'pipe:1');
    // Skipped to another song while this one was being looked at: don't start at all.
    if (!soundWanted.has(id) || sender.isDestroyed()) { soundWanted.delete(id); return; }
    const p = spawn(ff, args, helperOptions());
    soundJobs.set(id, p);
    let err = '';
    p.stdout.on('data', (chunk) => { if (sender.isDestroyed()) p.kill(); else send('sound-data', chunk); });
    p.stderr.on('data', (d) => { err = (err + d).slice(-1000); });
    p.on('error', (e) => send('sound-end', e.message));
    p.on('close', (code) => {
      if (soundJobs.get(id) === p) { soundJobs.delete(id); soundWanted.delete(id); }
      send('sound-end', code === 0 || p.killed ? null
        : /matches no streams/i.test(err) ? 'This video has no sound track'
          : full ? "Couldn't convert this file" : "Couldn't decode the sound");
    });
  } catch (e) {
    soundWanted.delete(id);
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
/** Run FFmpeg and return what it writes (as text). */
async function ffmpegText(sender, args) {
  const ff = (await ensureFfmpeg((text) => { if (!sender.isDestroyed()) sender.send('sound-status', 0, text); })) || process.env.DRIFTWAVE_FFMPEG || 'ffmpeg';
  return new Promise((resolve, reject) => {
    const p = spawn(ff, ['-hide_banner', '-loglevel', 'error', '-nostdin', ...args], helperOptions());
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
    if (!isLocalFile(src.file)) throw new Error('File not found');
    if (src.kind === 'file') {
      if (!SUB_EXT.test(src.file)) throw new Error('Not a subtitle file');
      if (fs.statSync(src.file).size > 20e6) throw new Error('Subtitle file is too big');
      if (/\.(srt|vtt)$/i.test(src.file)) return { ok: true, text: decodeText(fs.readFileSync(src.file)) };
      return { ok: true, text: await ffmpegText(sender, [...input(src.file), '-f', 'srt', 'pipe:1']) };
    }
    if (src.kind === 'embedded') {
      const n = Number.isInteger(src.index) && src.index >= 0 && src.index < 100 ? src.index : 0;
      return { ok: true, text: await ffmpegText(sender, [...input(src.file), '-map', `0:s:${n}`, '-f', 'srt', 'pipe:1']) };
    }
    throw new Error('Unknown subtitle source');
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
}

function soundStop(id) {
  soundWanted.delete(id);
  const p = soundJobs.get(id);
  if (p) { p.kill(); soundJobs.delete(id); }
}
function soundFlow(id, go) {
  const p = soundJobs.get(id);
  if (p) go ? p.stdout.resume() : p.stdout.pause();
}

module.exports = { findSubs, hasSoundTrack, probeMedia, readPlaylist, readSubs, readTags, savePlaylist, scanFolder, soundFlow, soundJobs, soundStart, soundStop };
