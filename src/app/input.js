// Media keys and drag and drop.
'use strict';
// Classic script: shares the global scope with the other files in src/app (loaded in order by index.html).
// ---------- Media keys & the Windows media overlay ----------
// Keyboard/headset media keys and the Windows volume flyout talk to this.
// The overlay won't show file: pictures, so the logo arrives as a data URL.
let appArt = null;
window.driftwave?.appArt?.().then((url) => { appArt = url; updateMediaSession(); }).catch(() => {});
const logoArt = () => (appArt ? [{ src: appArt, sizes: '256x256', type: 'image/png' }] : []);
function updateMediaSession() {
  if (!('mediaSession' in navigator) || current === -1) return;
  const t = tracks[current];
  // Private mode: the Windows media overlay just says Driftwave (media keys still work).
  if (privateMode) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: 'Driftwave Media Player', artwork: logoArt() });
    return;
  }
  navigator.mediaSession.metadata = new MediaMetadata({
    title: t.name,
    artist: t.tags?.artist || '',
    album: t.tags?.album || '',
    artwork: t.tags?.picture ? [{ src: t.tags.picture, sizes: '512x512' }] : logoArt(),
  });
}
if ('mediaSession' in navigator) {
  const ms = navigator.mediaSession;
  const on = (action, fn) => { try { ms.setActionHandler(action, fn); } catch { /* unsupported */ } };
  // While listening to the PC, a key that lands here is meant for what's playing there.
  on('play', () => (pcOn ? pcCommand('play') : play()));
  on('pause', () => (pcOn ? pcCommand('pause') : pause()));
  on('stop', () => { if (pcOn) return pcCommand('pause'); pause(); audio.currentTime = 0; });
  on('nexttrack', next);
  on('previoustrack', prev);
  on('seekforward', (d) => seekBy(d.seekOffset || 10));
  on('seekbackward', (d) => seekBy(-(d.seekOffset || 10)));
  on('seekto', (d) => { if (pcOn) pcSeek(d.seekTime); else if (isFinite(audio.duration)) { if (fadeTimer) cancelFade(); audio.currentTime = d.seekTime; } });
}

// ---------- Drag and drop ----------
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  if (dragFrom >= 0) return; // reordering the queue, not dropping files
  dragDepth++;
  els.dropOverlay.classList.remove('hidden');
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('dragleave', () => {
  if (--dragDepth <= 0) { dragDepth = 0; els.dropOverlay.classList.add('hidden'); }
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  els.dropOverlay.classList.add('hidden');
  const dt = e.dataTransfer;
  if (!dt?.files?.length) return;
  // Folders: ask the main process for everything inside, in order.
  const folders = [];
  [...dt.items].forEach((it, i) => {
    const entry = it.webkitGetAsEntry?.();
    if (entry?.isDirectory) folders.push(dt.files[i]);
  });
  addFiles(dt.files);
  for (const f of folders) {
    const dir = window.driftwave?.pathFor(f);
    if (dir) window.driftwave.scanFolder(dir).then((items) => addFolderItems(items));
  }
});

function addFolderItems(items) {
  addTracks(items.map((it) => ({
    file: null, filename: it.name, name: prettyName(it.name), url: it.url, path: it.path,
  })), false);
}
async function openFolder() {
  if (!window.driftwave?.pickFolder) return;
  addFolderItems(await window.driftwave.pickFolder());
}

