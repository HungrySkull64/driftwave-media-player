'use strict';
// Small pure helpers (no Electron, no files, no network), so they can be unit-tested
// with plain Node: `npm test`.
const path = require('path');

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

module.exports = { isYouTube, parseStart, cleanYouTubeUrl, playlistOf, cookieHeader, decodeText, expectedHash, newer };
