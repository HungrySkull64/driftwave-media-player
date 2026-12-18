'use strict';

// ---------- Elements ----------
const $ = (id) => document.getElementById(id);
const audio = $('audio');
const els = {
  play: $('play'), prev: $('prev'), next: $('next'),
  seek: $('seek'), cur: $('cur'), dur: $('dur'),
  volume: $('volume'), mute: $('mute'),
  open: $('open'), emptyOpen: $('emptyOpen'), fileInput: $('fileInput'),
  queuePanel: $('queuePanel'), queueToggle: $('queueToggle'), queue: $('queue'),
  clearQueue: $('clearQueue'), title: $('title'), subtitle: $('subtitle'),
  urlBox: $('urlBox'), urlInput: $('urlInput'), urlStatus: $('urlStatus'),
  empty: $('empty'), dropOverlay: $('dropOverlay'), canvas: $('viz'),
  visBtn: $('visBtn'), fsBtn: $('fsBtn'), visName: $('visName'),
};

const MEDIA_EXT = /\.(mp3|wav|flac|ogg|oga|opus|m4a|aac|weba|webm|mp4|m4v|mov|mkv|ogv)$/i;
const VIDEO_EXT = /\.(webm|mp4|m4v|mov|mkv|ogv|avi|wmv|flv|mpg|mpeg|ts|3gp)$/i;

// ---------- State ----------
/**
 * filename: original file name, name: display name,
 * file: File object (drag-drop / Open) or null when opened from Explorer,
 * url: playable URL (blob: created lazily, or file:// from Explorer)
 * @type {{file: File|null, filename: string, name: string, url: string|null}[]}
 */
let tracks = [];
let current = -1;
let seeking = false;
let lastVolume = 0.8;
let isVideo = false;

// ---------- Audio graph (shared with visualizers) ----------
let ctx = null;
let analyser = null;
function ensureAudioGraph() {
  if (ctx) return;
  ctx = new AudioContext();
  const src = ctx.createMediaElementSource(audio);
  analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = 0.8;
  src.connect(analyser);
  analyser.connect(ctx.destination);
}

// ---------- Helpers ----------
function fmt(sec) {
  if (!isFinite(sec) || sec < 0) return '0:00';
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}
function prettyName(filename) {
  return filename.replace(/\.[^.]+$/, '').replace(/_/g, ' ');
}
function setFill(range) {
  const min = +range.min, max = +range.max;
  range.style.setProperty('--fill', `${((range.value - min) / (max - min)) * 100}%`);
}

// ---------- Queue ----------
function addFiles(fileList) {
  const files = Array.from(fileList).filter(
    (f) => f.type.startsWith('audio/') || f.type.startsWith('video/') || MEDIA_EXT.test(f.name)
  );
  if (!files.length) return;
  files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const startIndex = tracks.length;
  for (const file of files) tracks.push({ file, filename: file.name, name: prettyName(file.name), url: null });
  renderQueue();
  els.empty.classList.add('hidden');
  if (current === -1 || audio.ended || (audio.paused && !audio.src)) playIndex(startIndex);
}

/**
 * Files opened from Windows Explorer ("Open with Driftwave", double-click).
 * Like most players, the newly opened file starts playing right away.
 * @param {{name: string, url: string}[]} items
 */
function addOpenedFiles(items) {
  const ok = items.filter((it) => MEDIA_EXT.test(it.name) || VIDEO_EXT.test(it.name));
  if (!ok.length) return;
  const startIndex = tracks.length;
  for (const it of ok) tracks.push({ file: null, filename: it.name, name: prettyName(it.name), url: it.url });
  renderQueue();
  els.empty.classList.add('hidden');
  playIndex(startIndex);
}

// Selecting several files in Explorer and pressing Enter opens them one by one
// in quick succession, so gather arrivals for a moment and play the first.
let openBatch = [];
let openTimer = null;
window.driftwave?.onOpenFiles((items) => {
  openBatch.push(...items);
  clearTimeout(openTimer);
  openTimer = setTimeout(() => {
    const batch = openBatch.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    openBatch = [];
    addOpenedFiles(batch);
  }, 250);
});

function removeTrack(i) {
  const [t] = tracks.splice(i, 1);
  if (t.file && t.url) URL.revokeObjectURL(t.url);
  if (i === current) {
    if (tracks.length) {
      playIndex(Math.min(i, tracks.length - 1), !audio.paused);
    } else {
      stopAll();
    }
  } else if (i < current) {
    current--;
  }
  renderQueue();
  updateNowPlaying();
}

function clearQueue() {
  for (const t of tracks) if (t.file && t.url) URL.revokeObjectURL(t.url);
  tracks = [];
  stopAll();
  renderQueue();
}

function stopAll() {
  if (hls) { hls.destroy(); hls = null; }
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  current = -1;
  setVideoMode(false);
  updateNowPlaying();
  updatePlayButton();
  els.empty.classList.remove('hidden');
}

function renderQueue() {
  els.queue.replaceChildren();
  tracks.forEach((t, i) => {
    const li = document.createElement('li');
    if (i === current) li.classList.add('current');
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = (i === current ? '▶ ' : '') + t.name;
    name.title = t.filename;
    const rm = document.createElement('button');
    rm.className = 'rm';
    rm.textContent = '✕';
    rm.title = 'Remove';
    rm.addEventListener('click', (e) => { e.stopPropagation(); removeTrack(i); });
    li.append(name, rm);
    li.addEventListener('click', () => { if (i !== current) playIndex(i); });
    els.queue.append(li);
  });
  els.next.disabled = current >= tracks.length - 1;
}

// ---------- Playback ----------
function playIndex(i, autoplay = true) {
  if (i < 0 || i >= tracks.length) return;
  ensureAudioGraph();
  const t = tracks[i];
  if (!t.url) t.url = URL.createObjectURL(t.file);
  current = i;
  setSource(t);
  if (autoplay) play();
  updateNowPlaying();
  renderQueue();
}

/** Points the player at a track, using hls.js for HLS (.m3u8) streams. */
let hls = null;
function setSource(t) {
  if (hls) { hls.destroy(); hls = null; }
  const remote = /^https?:/i.test(t.url);
  // Remote streams must be fetched in CORS mode so the visualizer can hear them.
  if (remote) audio.crossOrigin = 'anonymous'; else audio.removeAttribute('crossorigin');
  if (remote && /\.m3u8(\?|$)/i.test(t.url) && window.Hls?.isSupported()) {
    hls = new Hls({ enableWorker: false, lowLatencyMode: t.live });
    hls.on(Hls.Events.ERROR, (_e, data) => {
      if (data.fatal) els.subtitle.textContent = `Stream error: ${data.details}`;
    });
    hls.loadSource(t.url);
    hls.attachMedia(audio);
  } else {
    audio.src = t.url;
  }
}

function play() {
  if (current === -1) {
    if (tracks.length) return playIndex(0);
    return els.fileInput.click();
  }
  ensureAudioGraph();
  if (ctx.state === 'suspended') ctx.resume();
  audio.play().catch((err) => {
    if (audio.error) return; // the 'error' handler below explains it
    if (err.name !== 'AbortError') els.subtitle.textContent = `Can't play this file (${err.message})`;
  });
}

function togglePlay() {
  if (audio.paused) play(); else audio.pause();
}

function next() {
  if (current < tracks.length - 1) playIndex(current + 1);
}

function prev() {
  // Like most players: restart the song if we're more than 3s in.
  if (audio.currentTime > 3 || current <= 0) audio.currentTime = 0;
  else playIndex(current - 1);
}

function updateNowPlaying() {
  if (current === -1) {
    els.title.textContent = 'Nothing playing';
    els.subtitle.textContent = '';
    document.title = 'Driftwave Audio';
    return;
  }
  const t = tracks[current];
  const ext = (t.filename.split('.').pop() || '').toUpperCase();
  els.title.textContent = t.name;
  const label = t.live ? 'LIVE' : t.stream ? 'STREAM' : ext;
  els.subtitle.textContent = `${label}${isVideo ? ' video' : ''} · ${current + 1} of ${tracks.length}`;
  document.title = `${t.name} – Driftwave Audio`;
}

function updatePlayButton() {
  els.play.textContent = audio.paused ? '▶' : '⏸';
}

// ---------- Audio events ----------
audio.addEventListener('play', updatePlayButton);
audio.addEventListener('pause', updatePlayButton);
audio.addEventListener('loadedmetadata', () => {
  els.dur.textContent = audio.duration === Infinity ? 'LIVE' : fmt(audio.duration);
  setVideoMode(audio.videoWidth > 0);
  updateNowPlaying();
});

/** Videos fill the stage; audio-only files get the visualizer. */
function setVideoMode(on) {
  isVideo = on;
  document.body.classList.toggle('video-mode', on);
}
audio.addEventListener('timeupdate', () => {
  if (seeking) return;
  els.cur.textContent = fmt(audio.currentTime);
  els.seek.value = audio.duration ? (audio.currentTime / audio.duration) * 1000 : 0;
  setFill(els.seek);
});
audio.addEventListener('ended', () => {
  if (current < tracks.length - 1) playIndex(current + 1);
  else updatePlayButton();
});
audio.addEventListener('error', () => {
  if (current === -1) return;
  setVideoMode(false);
  const name = tracks[current]?.filename || '';
  els.subtitle.textContent = VIDEO_EXT.test(name)
    ? "This video format isn't supported yet, skipping…"
    : "Can't play this file, skipping…";
  setTimeout(() => { if (current < tracks.length - 1) next(); }, 1200);
});

// ---------- Controls ----------
els.play.addEventListener('click', togglePlay);
els.next.addEventListener('click', next);
els.prev.addEventListener('click', prev);
els.open.addEventListener('click', () => els.fileInput.click());
els.emptyOpen.addEventListener('click', () => els.fileInput.click());
els.fileInput.addEventListener('change', () => {
  addFiles(els.fileInput.files);
  els.fileInput.value = '';
});
els.queueToggle.addEventListener('click', toggleQueue);
els.clearQueue.addEventListener('click', clearQueue);

function toggleQueue() {
  els.queuePanel.classList.toggle('hidden');
  els.queueToggle.classList.toggle('active', !els.queuePanel.classList.contains('hidden'));
  resizeCanvas();
}

els.seek.addEventListener('input', () => {
  seeking = true;
  setFill(els.seek);
  if (audio.duration) els.cur.textContent = fmt((els.seek.value / 1000) * audio.duration);
});
els.seek.addEventListener('change', () => {
  if (isFinite(audio.duration) && audio.duration) audio.currentTime = (els.seek.value / 1000) * audio.duration;
  seeking = false;
});

function setVolume(v) {
  v = Math.max(0, Math.min(1, v));
  audio.volume = v;
  els.volume.value = v;
  setFill(els.volume);
  els.mute.textContent = v === 0 ? '🔇' : v < 0.5 ? '🔉' : '🔊';
}
els.volume.addEventListener('input', () => setVolume(+els.volume.value));
els.mute.addEventListener('click', toggleMute);
function toggleMute() {
  if (audio.volume > 0) { lastVolume = audio.volume; setVolume(0); }
  else setVolume(lastVolume || 0.8);
}
setVolume(0.8);
setFill(els.seek);

// ---------- Keyboard ----------
document.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' && e.target.type !== 'range') return;
  const k = e.key;
  if (k === ' ') { e.preventDefault(); togglePlay(); }
  else if (k === 'ArrowRight' && e.ctrlKey) { e.preventDefault(); next(); }
  else if (k === 'ArrowLeft' && e.ctrlKey) { e.preventDefault(); prev(); }
  else if (k === 'ArrowRight') { e.preventDefault(); audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + 5); }
  else if (k === 'ArrowLeft') { e.preventDefault(); audio.currentTime = Math.max(0, audio.currentTime - 5); }
  else if (k === 'ArrowUp') { e.preventDefault(); setVolume(audio.volume + 0.05); }
  else if (k === 'ArrowDown') { e.preventDefault(); setVolume(audio.volume - 0.05); }
  else if (k.toLowerCase() === 'm') toggleMute();
  else if (k.toLowerCase() === 'q') toggleQueue();
  else if (k.toLowerCase() === 'v' && !e.ctrlKey && !isVideo) { e.shiftKey ? prevVis() : nextVis(); }
  else if (k.toLowerCase() === 'f' || k === 'F11') { e.preventDefault(); toggleFullscreen(); }
  else if (k.toLowerCase() === 'o' && e.ctrlKey) { e.preventDefault(); els.fileInput.click(); }
  else if (k.toLowerCase() === 'l' && e.ctrlKey) { e.preventDefault(); openUrlBox(); }
});

// Windows media keys (play/pause, next, previous on keyboards and headsets)
if ('mediaSession' in navigator) {
  navigator.mediaSession.setActionHandler('play', play);
  navigator.mediaSession.setActionHandler('pause', () => audio.pause());
  navigator.mediaSession.setActionHandler('nexttrack', next);
  navigator.mediaSession.setActionHandler('previoustrack', prev);
  audio.addEventListener('play', () => {
    if (current >= 0) navigator.mediaSession.metadata = new MediaMetadata({ title: tracks[current].name });
  });
}

// ---------- Drag and drop ----------
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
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
  if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files);
});

// ---------- Visualizers ----------
const g = els.canvas.getContext('2d');
const VIS = window.VISUALIZERS;
const snapshot = window.createAudioSnapshot();
let visIndex = Math.min(VIS.length - 1, Math.max(0, +(localStorage.getItem('visIndex') || 0)));
let toastTimer = null;

function resizeCanvas() {
  const dpr = window.devicePixelRatio || 1;
  const r = els.canvas.getBoundingClientRect();
  els.canvas.width = Math.max(1, Math.round(r.width * dpr));
  els.canvas.height = Math.max(1, Math.round(r.height * dpr));
  VIS[visIndex].reset?.();
}
window.addEventListener('resize', resizeCanvas);
resizeCanvas();

function showToast(text) {
  els.visName.textContent = text;
  els.visName.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.visName.classList.remove('show'), 1400);
}

function setVis(i) {
  visIndex = (i + VIS.length) % VIS.length;
  localStorage.setItem('visIndex', visIndex);
  g.globalCompositeOperation = 'source-over';
  g.globalAlpha = 1;
  g.clearRect(0, 0, els.canvas.width, els.canvas.height);
  VIS[visIndex].reset?.();
  showToast(`${VIS[visIndex].name}  ·  ${visIndex + 1}/${VIS.length}`);
}
const nextVis = () => setVis(visIndex + 1);
const prevVis = () => setVis(visIndex - 1);
els.visBtn.addEventListener('click', nextVis);

// Double-click the visuals for fullscreen. (Modes switch with V / Shift+V or the ✦ button.)
els.canvas.addEventListener('dblclick', toggleFullscreen);
audio.addEventListener('dblclick', toggleFullscreen);
// Single click on a video plays/pauses it, like most players.
audio.addEventListener('click', togglePlay);

// ---------- Fullscreen ----------
let idleTimer = null;
function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => {});
}
els.fsBtn.addEventListener('click', toggleFullscreen);
document.addEventListener('fullscreenchange', () => {
  document.body.classList.toggle('fullscreen', !!document.fullscreenElement);
  els.fsBtn.classList.toggle('active', !!document.fullscreenElement);
  wake();
  setTimeout(resizeCanvas, 50);
});
// In fullscreen the controls hide until you move the mouse.
function wake() {
  document.body.classList.add('awake');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => document.body.classList.remove('awake'), 2500);
}
document.addEventListener('mousemove', wake);

// ---------- Render loop ----------
let lastT = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = (now - lastT) / 1000;
  lastT = now;
  const W = els.canvas.width, H = els.canvas.height;
  if (!analyser || current === -1 || isVideo) { g.clearRect(0, 0, W, H); return; }
  const a = snapshot(analyser, now / 1000, dt);
  VIS[visIndex].draw(g, W, H, a);
}
requestAnimationFrame(frame);

// Tell the main process we're ready for files opened from Explorer.
window.driftwave?.ready();

// ---------- Open URL (experimental, Ctrl+L) ----------
function openUrlBox() {
  els.urlBox.classList.remove('hidden');
  els.urlStatus.textContent = '';
  els.urlStatus.classList.remove('error');
  els.urlInput.select();
  els.urlInput.focus();
}
function closeUrlBox() {
  els.urlBox.classList.add('hidden');
  els.urlInput.blur();
}
els.urlInput.addEventListener('keydown', async (e) => {
  e.stopPropagation();               // don't trigger player shortcuts while typing
  if (e.key === 'Escape') return closeUrlBox();
  if (e.key !== 'Enter') return;
  const link = els.urlInput.value.trim();
  if (!link) return;
  els.urlStatus.classList.remove('error');
  els.urlStatus.textContent = 'Finding the stream… (the first YouTube/Twitch link takes a little longer)';
  els.urlInput.disabled = true;
  const res = await window.driftwave.resolveUrl(link);
  els.urlInput.disabled = false;
  if (!res.ok) {
    els.urlStatus.textContent = `Couldn't play that link: ${res.error}`;
    els.urlStatus.classList.add('error');
    els.urlInput.focus();
    return;
  }
  tracks.push({ file: null, filename: res.title, name: res.title, url: res.url, stream: true, live: res.live });
  renderQueue();
  els.empty.classList.add('hidden');
  playIndex(tracks.length - 1);
  els.urlInput.value = '';
  closeUrlBox();
});
