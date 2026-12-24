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

// Sites whose music is always copy-protected: nothing outside their own player can play it.
const PROTECTED_SITES = /(^|\.)(spotify\.(com|link)|deezer\.com|tidal\.com|qobuz\.com|music\.apple\.com|music\.amazon\.[a-z.]{2,6})$/i;
const isProtectedSite = (u) => PROTECTED_SITES.test(u.hostname);

// Pages that list an artist's music, whose address doesn't say "album" or "playlist".
const isArtistPage = (u) => (/(^|\.)(?!www\.|daily\.)[^.]+\.bandcamp\.com$/i.test(u.hostname) && /^\/(music\/?)?$/i.test(u.pathname))
  || (/^((www|m)\.)?soundcloud\.com$/i.test(u.hostname) && /^\/[^/]+\/(tracks|albums|sets|likes|reposts|spotlight)\/?$/i.test(u.pathname));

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
  if (isProtectedSite(u)) return null;
  if (isArtistPage(u) || /\/sets\/|\/album\/|\/playlists?\b/i.test(u.pathname)) return { url: u.href, startId: null };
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

// Some playlists' songs have no address of their own. They get the playlist's, plus
// their place in it, which is taken off again before anything is looked up.
const ITEM = /#driftwave-item=(\d+)$/;
const itemLink = (page, n) => `${page.replace(/#.*$/, '')}#driftwave-item=${n}`;
/** { url, item }: the page to ask for, and which of its songs (null for an ordinary link). */
function splitItem(link) {
  const m = ITEM.exec(link);
  return m ? { url: link.slice(0, m.index), item: +m[1] } : { url: link, item: null };
}

/** A name read off a link ("…/artist/my-song" is "My song"), or null when it has none to give. */
function nameInLink(link) {
  try {
    if (ITEM.test(link)) return null;
    const last = decodeURIComponent(new URL(link).pathname.split('/').filter(Boolean).pop() || '');
    const words = last.replace(/\.\w{2,4}$/, '').replace(/[-_+\s]+/g, ' ').trim();
    return /\p{L}/u.test(words) ? words[0].toUpperCase() + words.slice(1) : null;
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

if (typeof module !== 'undefined') module.exports = { youTubeId, isYouTube, playlistOf, linkId, playlistKind, splitLinks, isProtectedSite, itemLink, splitItem, nameInLink }; // eslint-disable-line no-undef
