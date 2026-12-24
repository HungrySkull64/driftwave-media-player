// The next link in Up next: its first seconds are loaded while the current one finishes, so it starts right away.
'use strict';
// Classic script: shares the global scope with the other files in src/app (loaded in order by index.html).
// Its streams are already looked up by then (prefetchNext in features.js). Loading only
// starts once the current link is loaded to its very end, so it never takes bandwidth
// from what's playing. The engine stops by itself after about ten seconds' worth, and
// players of the same address share what's been loaded, so the real players just pick it up.
let ahead = null; // { t, url, els: hidden players that do the loading, usedAt }

const loadedToEnd = (el) => {
  const b = el.buffered;
  return isFinite(el.duration) && b.length > 0 && b.end(b.length - 1) > el.duration - 1 && b.start(b.length - 1) <= el.currentTime;
};
function dropAhead() {
  for (const el of ahead?.els || []) { el.removeAttribute('src'); el.load(); }
  ahead = null;
}
function loadAhead() {
  const now = tracks[current];
  // It's playing now: let go once the real players have had time to take over.
  if (ahead && ahead.t === now) {
    ahead.usedAt ||= performance.now();
    if (performance.now() - ahead.usedAt > 5000) dropAhead();
    return;
  }
  const t = repeat === 'one' || !now || pcOn ? null : tracks[nextIndex()];
  const ready = t && t !== now && t.stream && !t.live && !t.pending && t.url && !t.hlsUrls?.includes(t.url) && !/\.m3u8(\?|$)/i.test(t.url)
    && !(t.readyAt > Date.now()) && !now.live && !audio.seeking && loadedToEnd(audio) && (!companionFor || loadedToEnd(companion));
  if (ahead && (!ready || ahead.t !== t || ahead.url !== t.url)) dropAhead(); // skipped back, or something else is next
  if (!ready || ahead) return;
  // The sound is fetched the same way the deck will ask for it (see loadDeck), or it wouldn't be shared.
  const load = (url, shared) => {
    const el = document.createElement('video');
    el.muted = true;
    el.preload = 'auto';
    if (shared) el.crossOrigin = 'anonymous';
    el.src = url;
    return el;
  };
  ahead = { t, url: t.url, usedAt: 0, els: [load(t.url, true), ...(t.videoUrl ? [load(t.videoUrl, false)] : [])] };
}
setInterval(loadAhead, 1000);
