'use strict';
// Small pure helpers (no Electron, no files, no network), so they can be unit-tested
// with plain Node: `npm test`.
const net = require('net');
const path = require('path');

const { isProtectedSite, isYouTube, itemLink, playlistOf, splitItem, youTubeId } = require('../app/linktext');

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
  const id = youTubeId(u);
  return { url: id ? `https://www.youtube.com/watch?v=${id}` : u.href, start };
}

function cookieHeader(cookies) {
  if (!cookies || typeof cookies !== 'string') return '';
  const skip = /^(domain|path|expires|max-age|secure|httponly|samesite|version|comment)$/i;
  return cookies.split(/;\s*/).map((p) => p.trim()).filter((p) => p.includes('=') && !skip.test(p.split('=')[0])).join('; ');
}

/** Text from bytes in UTF-8, UTF-16 or (older files) Windows-1252. */
function decodeText(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('windows-1252').decode(buf); }
}

/** Find a file's expected hash in a checksum list ("<hash>  <name>" per line). */
function expectedHash(list, name) {
  for (const line of String(list).split(/\r?\n/)) {
    const m = line.trim().match(/^([a-f0-9]{64})\s+\*?(.+)$/i);
    if (m && path.basename(m[2].trim()) === name) return m[1].toLowerCase();
  }
  return null;
}

const newer = (a, b) => {
  const pa = String(a).replace(/^v/, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = String(b).replace(/^v/, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
};

// ---------------------------------------------------------------- YouTube sound tracks
/**
 * Many YouTube videos carry auto-dubbed sound tracks. Score a sound format so
 * the video's own language always wins: marked "original", or in the video's
 * language (videoLang, from yt-dlp's `language`), and never a dub or an audio
 * description unless nothing else exists.
 */
function audioRank(f, videoLang) {
  const note = `${f.format_note || ''} ${f.format || ''}`;
  const base = (s) => String(s || '').split(/[-_]/)[0].toLowerCase();
  let r = Number(f.language_preference) || 0;
  if (/original/i.test(note)) r += 100;
  if (/dubbed|\bdub\b|descriptive|audio description/i.test(note)) r -= 100;
  if (videoLang && f.language && base(f.language) === base(videoLang)) r += 40;
  if (/\(default\)/i.test(note)) r += 5;
  return r;
}

// ---------------------------------------------------------------- Playlists (.m3u / .m3u8)
/**
 * Read a playlist's text. Each entry is a web link (http/https) or a file;
 * relative file paths count from the playlist's own folder. Other kinds of
 * links (javascript:, data:…) are skipped.
 * @returns {{location: string, isLink: boolean, title: string|null, duration: number|null}[]}
 */
function parseM3u(text, baseDir) {
  const out = [];
  let info = null;
  for (const raw of String(text).replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      const m = line.match(/^#EXTINF:\s*(-?[\d.]+)\s*(?:[^,]*),(.*)$/i);
      if (m) info = { duration: +m[1] > 0 ? +m[1] : null, title: m[2].trim() || null };
      continue;
    }
    let location = null, isLink = false;
    if (/^https?:\/\//i.test(line)) { location = line; isLink = true; }
    else if (/^file:\/\//i.test(line)) {
      try { location = require('url').fileURLToPath(line); } catch { location = null; }
    } else if (!/^[a-z][a-z0-9+.-]+:(?![\\/])/i.test(line) || /^[a-z]:[\\/]/i.test(line)) {
      location = path.resolve(baseDir || '.', line);
    }
    if (location) out.push({ location, isLink, title: info?.title || null, duration: info?.duration || null });
    info = null;
  }
  return out;
}
/**
 * The server a Windows network path points at (\\server\share\…), lower case;
 * null for a path on this computer, '?' for the odd device paths no real
 * playlist uses.
 */
function networkServer(p) {
  const s = String(p || '').replace(/\//g, '\\');
  if (!s.startsWith('\\\\')) return null;
  const unc = /^\\\\\?\\UNC\\([^\\]+)/i.exec(s);
  if (unc) return unc[1].toLowerCase();
  if (/^\\\\\?\\[a-z]:\\/i.test(s)) return null;
  if (/^\\\\[?.](\\|$)/.test(s)) return '?';
  return (/^\\\\+([^\\]+)/.exec(s) || [])[1]?.toLowerCase() || '?';
}
/**
 * May a playlist entry be looked at? Windows signs in to a network server just
 * to see whether a file is there, so a playlist from a stranger must not be able
 * to name one. Allowed: this computer, the server the playlist itself is on, and
 * servers you have already opened files from (`known`).
 */
function playlistMayOpen(location, playlistFile, known = []) {
  const server = networkServer(location);
  if (!server) return true;
  return server !== '?' && (server === networkServer(playlistFile) || known.includes(server));
}
/** An http(s) address, or null: what a website hands us must never be a file: address. */
const webUrl = (u) => (typeof u === 'string' && /^https?:\/\//i.test(u) ? u : null);

/**
 * A helper program's full arguments. yt-dlp also takes settings from a yt-dlp.conf
 * in the folder it saves to, and those can run any program: a stray file among your
 * downloads must not be able to do that, so it only ever gets Driftwave's own.
 */
const helperArgs = (bin, args) => (/^yt-dlp/i.test(String(bin).split(/[\\/]/).pop()) ? ['--ignore-config', ...args] : args);

// ---------------------------------------------------------------- Home network
const HOME_BLOCKED = 'Home network blocked';
const homeRanges = new net.BlockList();
for (const [ip, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16]]) homeRanges.addSubnet(ip, bits);
for (const [ip, bits] of [['::', 127], ['fc00::', 7], ['fe80::', 10]]) homeRanges.addSubnet(ip, bits, 'ipv6');
/** Is this IP address this computer or something on its own network, rather than the internet? */
function isHomeAddress(ip) {
  const v = net.isIP(ip);
  if (!v) return false;
  if (v === 4) return homeRanges.check(ip);
  // An IPv4 address written the IPv6 way (::ffff:c0a8:101).
  const m = /^::ffff:([\da-f]{1,4}):([\da-f]{1,4})$/.exec(new URL(`http://[${ip.split('%')[0]}]`).hostname.slice(1, -1));
  if (m) { const [a, b] = [parseInt(m[1], 16), parseInt(m[2], 16)]; return homeRanges.check([a >> 8, a & 255, b >> 8, b & 255].join('.')); }
  return homeRanges.check(ip.split('%')[0], 'ipv6');
}
/** The device a link names if it is plainly one of your own (an address or name only used at home), or null. */
function homeHost(link) {
  try {
    const u = new URL(link);
    if (!/^https?:$/.test(u.protocol)) return null;
    const h = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (net.isIP(h)) return isHomeAddress(h) ? h : null;
    return !h.includes('.') || /\.(local|lan|home|internal|localhost|home\.arpa|plex\.direct|ts\.net)$/.test(h) ? h : null;
  } catch { return null; }
}

/** Write a playlist (extended M3U, UTF-8) from {location, title, duration} entries. */
function buildM3u(items) {
  const clean = (s) => String(s ?? '').replace(/[\r\n]+/g, ' ').trim();
  const lines = ['#EXTM3U'];
  for (const it of items) {
    const loc = clean(it.location);
    if (!loc) continue;
    lines.push(`#EXTINF:${Number.isFinite(it.duration) && it.duration > 0 ? Math.round(it.duration) : -1},${clean(it.title) || path.basename(loc)}`);
    lines.push(loc);
  }
  return lines.join('\r\n') + '\r\n';
}

/** Does `reg query … /v ApplicationIcon` output point at this exe? (Windows paths, any case.) */
/** Hide file and web addresses in a log line (Private mode). */
const hideNames = (s) => String(s).replace(/\b(?:file|https?|blob):\S+/gi, '(hidden)');

function sameInstall(regOutput, exePath) {
  const m = /REG_(?:EXPAND_)?SZ\s+(.+?)(?:,-?\d+)?\s*$/m.exec(String(regOutput || ''));
  if (!m) return false;
  const norm = (p) => p.trim().replace(/^"|"$/g, '').replace(/\//g, '\\').toLowerCase();
  return norm(m[1]) === norm(exePath);
}


// ---------------------------------------------------------------- Editor link
/** Version of the editor link protocol (docs/editor-link.md). Bump on breaking changes. */
const LINK_PROTOCOL = 1;
/** What each command may carry, and how to check it. */
const LINK_COMMANDS = {
  hello: {},
  state: {},
  play: {},
  pause: {},
  toggle: {},
  open: { path: 'string', at: 'number?', paused: 'boolean?' },
  seek: { time: 'number' },
  step: { frames: 'number', fps: 'number?' },
  speed: { rate: 'number' },
};
/**
 * Read one line from an editor: {"id": 1, "cmd": "seek", "time": 12.5}.
 * Returns { id, cmd, args } or { id, error }. Unknown keys are dropped.
 */
function parseLinkMessage(line) {
  let m;
  try { m = JSON.parse(line); } catch { return { id: null, error: 'Not JSON' }; }
  if (!m || typeof m !== 'object' || Array.isArray(m)) return { id: null, error: 'Expected an object' };
  const id = typeof m.id === 'number' || typeof m.id === 'string' ? m.id : null;
  const spec = typeof m.cmd === 'string' && Object.hasOwn(LINK_COMMANDS, m.cmd) ? LINK_COMMANDS[m.cmd] : null;
  if (!spec) return { id, error: `Unknown command: ${String(m.cmd).slice(0, 40)}` };
  const args = {};
  for (const [key, type] of Object.entries(spec)) {
    const optional = type.endsWith('?');
    const want = optional ? type.slice(0, -1) : type;
    const v = m[key];
    if (v === undefined || v === null) {
      if (optional) continue;
      return { id, error: `${m.cmd} needs ${key}` };
    }
    if (typeof v !== want || (want === 'number' && !Number.isFinite(v))) return { id, error: `${key} must be a ${want}` };
    args[key] = v;
  }
  return { id, cmd: m.cmd, args };
}

/** "--at=83.5" or "--at=1:23.5" on the command line: start the opened file there (seconds). */
function atFromArgv(argv) {
  const a = argv.find((x) => typeof x === 'string' && x.startsWith('--at='));
  if (!a) return 0;
  const parts = a.slice(5).split(':');
  if (parts.length > 3 || parts.some((p) => !/^\d+(\.\d+)?$/.test(p))) return 0;
  return parts.reduce((sum, p) => sum * 60 + Number(p), 0);
}

// ---------------------------------------------------------------- Mini player sizes
// Three layouts: 'audio' is just the bar, 'video' a 16:9 picture (video or
// visualizer) above the bar, 'slim' the picture above a thin bar. Inside sizes.
const MINI_WIDTH = { small: 400, medium: 460, large: 640 };
const MINI_BAR = 112;
const MINI_SLIM_BAR = 38;
function miniInner(kind, size) {
  const width = MINI_WIDTH[size] || MINI_WIDTH.medium;
  const picture = kind === 'audio' ? 0 : Math.round(width * 9 / 16);
  return { width, height: picture + (kind === 'slim' ? MINI_SLIM_BAR : MINI_BAR) };
}
const MINI_EDGE = 24; // this close to the right or bottom of the screen counts as "at" it
const MINI_GAP = 16;  // room left around it in a corner
/**
 * Where the mini player goes when it becomes `width` x `height` from the spot
 * `from`: it grows down and to the right, but one sitting at the right or bottom
 * of the screen (work area `wa`) keeps that edge. Always fully on screen.
 */
function placeMini(from, width, height, wa) {
  const right = wa.x + wa.width, bottom = wa.y + wa.height;
  const keepRight = Math.abs(from.x + from.width - right) <= MINI_EDGE && from.x - wa.x > MINI_EDGE;
  const keepBottom = Math.abs(from.y + from.height - bottom) <= MINI_EDGE && from.y - wa.y > MINI_EDGE;
  const x = keepRight ? from.x + from.width - width : from.x;
  const y = keepBottom ? from.y + from.height - height : from.y;
  return { x: Math.max(wa.x, Math.min(x, right - width)), y: Math.max(wa.y, Math.min(y, bottom - height)), width, height };
}
/** The same window in a corner of the work area: 'tl', 'tr', 'bl' or 'br'. */
function cornerSpot(corner, { width, height }, wa) {
  return {
    x: corner[1] === 'l' ? wa.x + MINI_GAP : wa.x + wa.width - width - MINI_GAP,
    y: corner[0] === 't' ? wa.y + MINI_GAP : wa.y + wa.height - height - MINI_GAP,
    width, height,
  };
}

const MINI_SNAP = 40; // let go this close to an edge of the screen and it snaps to it
/**
 * Where a mini player let go at `b` snaps to: flush with every edge of the work
 * area it's near (two edges make a corner). null when it's near none, or already there.
 */
function snapSpot(b, wa) {
  const near = (at, size, start, length) => {
    const toStart = Math.abs(at - start), toEnd = Math.abs(at + size - start - length);
    if (Math.min(toStart, toEnd) > MINI_SNAP) return at;
    return toStart <= toEnd ? start : start + length - size;
  };
  const x = near(b.x, b.width, wa.x, wa.width), y = near(b.y, b.height, wa.y, wa.height);
  return x === b.x && y === b.y ? null : { x, y, width: b.width, height: b.height };
}

// ---------------------------------------------------------------- Copy-protected links
/** Did a site refuse because what it plays is copy-protected (DRM)? */
const isProtected = (msg) => /\bDRM\b/.test(String(msg));
/** What to say about a copy-protected link, in place of yt-dlp's own words. */
function protectedText(url, canListen) {
  let host = '';
  try { host = new URL(url).hostname.toLowerCase(); } catch { /* not a link */ }
  if (!/(^|\.)spotify\.(com|link)$/.test(host)) return "it's copy-protected, so it only works on its own site or app.";
  return `Spotify's music is copy-protected, so it only plays in Spotify.${canListen
    ? ' To see visuals with it, play it there and press the monitor button in the bar below.' : ''}`;
}

/**
 * Why a link can't be played by anyone who hasn't paid, signed in or moved country,
 * in plain words; null for any other failure. Asking again wouldn't change these.
 */
function whyLocked(msg, url, canListen) {
  const s = String(msg);
  if (isProtected(s)) return protectedText(url, canListen);
  if (s.includes(HOME_BLOCKED) || /CONNECT tunnel failed, response 403/i.test(s)) return 'it leads to a device on your home network. If that device is yours, paste its own link to play it';
  let host = '';
  try { host = new URL(url).hostname.toLowerCase(); } catch { /* not a link */ }
  // Bandcamp shows songs you can't stream without buying, just without a file.
  if (/(^|\.)bandcamp\.com$/.test(host) && /No video formats found/i.test(s)) return 'it has to be bought on Bandcamp first';
  if (/geo.?restrict|not available (from|in) your (location|country)/i.test(s)) return "it isn't available in your country";
  if (/members.only|join this channel|premium (members|subscribers)|requires (payment|purchase)|only available (for|to) (registered|paying|premium)/i.test(s)) return "it's only for paying or signed-in members";
  if (/private video|(video|track|song) is private|has been removed|account .{0,40}terminated/i.test(s)) return "it's private or has been removed";
  return null;
}

// ---------------------------------------------------------------- Listen to my PC
/** Cover art from another app (base64) as a data URL, if it really is a picture. */
function coverUrl(base64) {
  const type = base64.startsWith('/9j/') ? 'jpeg' : base64.startsWith('iVBORw0KGgo') ? 'png'
    : base64.startsWith('Qk') ? 'bmp' : /^UklGR.{6}(V0VCU|XRUJQ)/.test(base64) ? 'webp' : null;
  return type && /^[A-Za-z0-9+/]+=*$/.test(base64) ? `data:image/${type};base64,${base64}` : null;
}
/** Is `now` news compared with `before` (sent `secs` ago)? The time simply running on isn't. */
function mediaChanged(before, now, secs) {
  if (!before) return true;
  for (const k of ['app', 'title', 'artist', 'album', 'playing', 'length', 'canSeek', 'canNext', 'canPrev']) if (before[k] !== now[k]) return true;
  return Math.abs((now.at || 0) - ((before.at || 0) + (before.playing ? secs : 0))) > 1.2;
}

/** "bytes=5-" (all the rest) becomes one piece of at most 10 MB; anything else stays as it is. */
const PIECE = 10 << 20;
function rangePiece(range) {
  const m = /^bytes=(\d+)-$/.exec(range || '');
  return m ? `bytes=${m[1]}-${+m[1] + PIECE - 1}` : range;
}

module.exports = { helperArgs, HOME_BLOCKED, homeHost, isHomeAddress, whyLocked, isProtectedSite, itemLink, splitItem, rangePiece, isProtected, protectedText, coverUrl, mediaChanged, MINI_WIDTH, miniInner, placeMini, cornerSpot, snapSpot, networkServer, playlistMayOpen, webUrl, hideNames, LINK_PROTOCOL, parseLinkMessage, atFromArgv, sameInstall, isYouTube, parseStart, cleanYouTubeUrl, playlistOf, cookieHeader, decodeText, expectedHash, newer, parseM3u, buildM3u, audioRank };
