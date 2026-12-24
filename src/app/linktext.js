// Reading links out of pasted text, and spotting playlist links. No page access,
// so the app process uses it too (main/util.js) and it can be unit-tested.
'use strict';
// Classic script: shares the global scope with the other files in src/app (loaded in order by index.html).
const isYouTube = (u) => /(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/i.test(u.hostname);

/** Is this a playlist link? Returns the list's own address (and where to start). */
function playlistOf(u) {
  if (isYouTube(u)) {
    const list = u.searchParams.get('list');
    // Mixes (RD…) never end; Liked / Watch later need signing in.
    if (!list || /^(RD|UL|LL|WL)/.test(list)) return null;
    const startId = u.searchParams.get('v') || (/(^|\.)youtu\.be$/i.test(u.hostname) ? u.pathname.slice(1).split('/')[0] : '');
    return { url: `https://www.youtube.com/playlist?list=${encodeURIComponent(list)}`, startId: startId || null };
  }
  if (/\/sets\/|\/album\/|\/playlists?\b/i.test(u.pathname)) return { url: u.href, startId: null };
  return null;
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

if (typeof module !== 'undefined') module.exports = { isYouTube, playlistOf, playlistKind, splitLinks }; // eslint-disable-line no-undef
