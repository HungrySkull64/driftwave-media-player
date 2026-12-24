// Reading links out of pasted text, and spotting playlist links. No page access,
// so the app process uses it too (main/util.js) and it can be unit-tested.
'use strict';
// Classic script: shares the global scope with the other files in src/app (loaded in order by index.html).
const isYouTube = (u) => /(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/i.test(u.hostname);

/** The video a YouTube link points at, if any. */
function youTubeId(u) {
  const m = u.pathname.match(/^\/(shorts|live|embed)\/([\w-]{6,})/);
  if (m) return m[2];
  return (/(^|\.)youtu\.be$/i.test(u.hostname) ? u.pathname.slice(1).split('/')[0] : u.searchParams.get('v')) || null;
}

/**
 * Is this a playlist link? Returns the list's own address and where to start.
 * YouTube's mixes (RD…) never end: `mix` says to take only the first part. They
 * have no page of their own without a video or `playnext`.
 */
function playlistOf(u) {
  if (isYouTube(u)) {
    const list = u.searchParams.get('list');
    if (!list || /^(UL|LL|WL)/.test(list)) return null; // Liked and Watch later need signing in
    const startId = youTubeId(u), id = encodeURIComponent(list);
    if (/^RD/.test(list)) {
      return { url: startId ? `https://www.youtube.com/watch?v=${encodeURIComponent(startId)}&list=${id}` : `https://www.youtube.com/playlist?list=${id}&playnext=1`, startId, mix: true };
    }
    return { url: `https://www.youtube.com/playlist?list=${id}`, startId };
  }
  if (/\/sets\/|\/album\/|\/playlists?\b/i.test(u.pathname)) return { url: u.href, startId: null };
  return null;
}

/** The YouTube video a link names, or null (also for anything that isn't a link). */
function linkId(link) {
  try { const u = new URL(link); return isYouTube(u) ? youTubeId(u) : null; } catch { return null; }
}

/** 'list' for a playlist, 'both' for one video opened from a playlist, or null. */
function playlistKind(link) {
  try {
    const pl = playlistOf(new URL(link));
    return pl ? (pl.startId ? 'both' : 'list') : null;
  } catch { return null; }
}

/** Every link in some text, once each: one per line, spaced out, or stuck together. */
function splitLinks(text) {
  const found = String(text)
    // Two links pasted back to back. A link inside a link (?url=https://…) stays whole.
    .replace(/(?<=[^\s/=:?&#%])(?=https?:\/\/)/gi, '\n')
    .split(/\s+/)
    .map((w) => w.replace(/^[<("'[]+/, '').replace(/[>"',;\]]+$/, ''))
    .filter((w) => /^https?:\/\/\S+\.\S+/i.test(w));
  return [...new Set(found)];
}

if (typeof module !== 'undefined') module.exports = { youTubeId, isYouTube, playlistOf, linkId, playlistKind, splitLinks }; // eslint-disable-line no-undef
