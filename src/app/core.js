// Core: elements, state, the two decks, the audio graph, volume levelling.
// Classic script: shares the global scope with the other files in src/app (loaded in order by index.html).
'use strict';

// ---------- Elements ----------
const $ = (id) => document.getElementById(id);
const els = {
  play: $('play'), prev: $('prev'), next: $('next'),
  seek: $('seek'), cur: $('cur'), dur: $('dur'),
  volume: $('volume'), mute: $('mute'),
  open: $('open'), emptyOpen: $('emptyOpen'), fileInput: $('fileInput'),
  queuePanel: $('queuePanel'), queueToggle: $('queueToggle'), queue: $('queue'),
  clearQueue: $('clearQueue'), title: $('title'), subtitle: $('subtitle'), thumb: $('thumb'),
  urlBox: $('urlBox'), urlInput: $('urlInput'), urlStatus: $('urlStatus'),
  empty: $('empty'), dropOverlay: $('dropOverlay'), canvas: $('viz'), stage: $('stage'),
  visBtn: $('visBtn'), fsBtn: $('fsBtn'), visName: $('visName'),
  nowCard: $('nowCard'), nowArt: $('nowArt'), nowTitle: $('nowTitle'),
  nowArtist: $('nowArtist'), nowAlbum: $('nowAlbum'),
  settingsBtn: $('settingsBtn'), settings: $('settings'), xfade: $('xfade'),
  eq: $('eq'), autoVis: $('autoVis'), visChips: $('visChips'), visAll: $('visAll'),
};

const MEDIA_EXT = /\.(mp3|wav|flac|ogg|oga|opus|m4a|aac|weba|webm|mp4|m4v|mov|mkv|ogv|avi|wmv|asf|flv|f4v|mpg|mpeg|mpe|vob|mts|m2ts|3gp|3g2|divx|wma|aif|aiff|ape|wv|mka|ac3|dts|amr|mpc|tta)$/i;
const VIDEO_EXT = /\.(webm|mp4|m4v|mov|mkv|ogv|avi|wmv|asf|flv|f4v|mpg|mpeg|mpe|vob|ts|mts|m2ts|3gp|3g2|divx)$/i;

// ---------- State ----------
/**
 * One entry per item in Up next.
 *  filename: original file name, name: display name (from tags when available)
 *  file: File object (drag-drop / Open) or null (Explorer, links)
 *  path: location on disk when known (used to read tags)
 *  url: playable URL (blob: created lazily, file:// or http(s))
 *  tags: {title, artist, album, picture} once read
 */
let tracks = [];
let current = -1;
let seeking = false;
let volume = 0.8;
let lastVolume = 0.8;
let isVideo = false;           // a video's picture is showing
let hasVideo = false;          // what plays has a picture, showing or not
let visOverVideo = false;      // visualizers instead of the picture, until switched back
let crossfade = Math.max(0, +(localStorage.getItem('crossfade') ?? 0)) || 0;

// Shuffle and repeat (buttons beside ⏮ ⏭). Repeat: 'off' | 'all' | 'one'.
// Shuffle never runs out: each round plays every song once in a new random order.
let shuffle = localStorage.getItem('shuffle') === 'on';
let repeat = ['off', 'all', 'one'].includes(localStorage.getItem('repeat')) ? localStorage.getItem('repeat') : 'off';
let shuffleCache = { idx: -1, track: null }; // the random pick for "next", kept until it plays
const shufflePlayed = new Set();              // songs already played in this shuffle pass
const playedBefore = [];                      // songs played before this one, so ⏮ can go back in shuffle
let lastPlayed = null;                        // the song onTrackChanged saw last
let dragFrom = -1;                            // queue item being dragged (-1 = none)
let wheelAcc = 0;                             // trackpads send many small scroll steps

/** Index of the track that plays after the current one, or -1 for none. */
function nextIndex(atEnd = false) {
  const n = tracks.length;
  if (!n || current < 0) return -1;
  if (atEnd && repeat === 'one') return current;
  if (shuffle) {
    const c = shuffleCache;
    if (c.track && tracks[c.idx] === c.track && c.idx !== current && !c.track.locked) return c.idx;
    shufflePlayed.add(tracks[current]);
    let pool = tracks.map((_, i) => i).filter((i) => i !== current && !tracks[i].locked && !shufflePlayed.has(tracks[i]));
    if (!pool.length) {
      // Everything has played once: start a fresh random round (never the
      // same order twice, and never the song that just played).
      shufflePlayed.clear();
      shufflePlayed.add(tracks[current]);
      pool = tracks.map((_, i) => i).filter((i) => i !== current && !tracks[i].locked);
    }
    if (!pool.length) return -1;
    const idx = pool[Math.floor(Math.random() * pool.length)];
    shuffleCache = { idx, track: tracks[idx] };
    return idx;
  }
  // Songs that turned out not to be free to play (`locked`) are passed over.
  const after = tracks.findIndex((t, i) => i > current && !t.locked);
  return after >= 0 || repeat !== 'all' ? after : tracks.findIndex((t) => !t.locked);
}
function setShuffle(on) {
  shuffle = on;
  localStorage.setItem('shuffle', on ? 'on' : 'off');
  shufflePlayed.clear();
  shuffleCache = { idx: -1, track: null };
  renderQueueTools();
  preloadNext();
}
function cycleRepeat() {
  repeat = repeat === 'off' ? 'all' : repeat === 'all' ? 'one' : 'off';
  localStorage.setItem('repeat', repeat);
  renderQueueTools();
  showToast(repeat === 'off' ? 'Repeat off' : repeat === 'all' ? 'Repeat all' : 'Repeat this song');
  preloadNext();
}
function renderQueueTools() {
  const sb = $('shuffleBtn'), rb = $('repeatBtn');
  if (!sb || !rb) return;
  sb.classList.toggle('on', shuffle);
  sb.title = shuffle ? 'Shuffle is on: a new random order every round (click to turn off)' : 'Shuffle';
  rb.classList.toggle('on', repeat !== 'off');
  rb.classList.toggle('one', repeat === 'one');
  rb.title = `Repeat: ${repeat === 'off' ? 'off' : repeat === 'all' ? 'all' : 'this song'} (click to change)`;
}

// ---------- Clicking a video ----------
// Pause/play on click (optional, ⚙ Video). The click waits a moment so a
// double-click (fullscreen) never pauses and restarts the video.
let clickPause = localStorage.getItem('clickPause') !== 'off';
let clickTimer = null;
function videoClick() {
  if (!clickPause) return;
  clearTimeout(clickTimer);
  clickTimer = setTimeout(togglePlay, 250);
}
function videoDblClick() {
  clearTimeout(clickTimer);
  toggleFullscreen();
}

// ---------- Two decks ----------
// Two players take turns, so the next song can be loaded in advance (no gap)
// and the two can overlap for a crossfade.
const decks = ['deckA', 'deckB'].map((id) => ({ el: $(id), gain: null, hls: null, track: null }));
let active = decks[0];
let audio = active.el;        // the element currently in charge
const other = () => (active === decks[0] ? decks[1] : decks[0]);

let ctx = null;
let master = null;
let preamp = null;
let eqFilters = [];

// ---------- EQ presets (dB per band) ----------
const EQ_FREQS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const EQ_PRESETS = {
  flat:   [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  bass:   [7, 6, 5, 3, 1, 0, 0, 0, 0, 0],
  vocal:  [-2, -2, -1, 1, 3, 4, 3, 1, 0, -1],
  treble: [0, 0, 0, 0, 0, 1, 3, 5, 6, 7],
  smile:  [5, 4, 2, 0, -2, -2, 0, 2, 4, 5],
};
// Custom: your own settings, made in ⚙ › EQ › Custom (±12 dB per band).
EQ_PRESETS.custom = (() => {
  try {
    const v = JSON.parse(localStorage.getItem('eqCustom'));
    if (Array.isArray(v) && v.length === 10 && v.every(Number.isFinite)) return v.map((x) => Math.max(-12, Math.min(12, x)));
  } catch { /* ignore */ }
  return EQ_PRESETS.flat.slice();
})();
let eqPreset = EQ_PRESETS[localStorage.getItem('eq')] ? localStorage.getItem('eq') : 'flat';
function applyEq(name) {
  eqPreset = name;
  localStorage.setItem('eq', name);
  if (!ctx) return;
  const gains = EQ_PRESETS[name];
  const t = ctx.currentTime;
  eqFilters.forEach((f, i) => f.gain.setTargetAtTime(gains[i], t, 0.05));
  // Turn the input down by most of the biggest boost so loud songs don't clip.
  const boost = Math.max(0, ...gains);
  preamp.gain.setTargetAtTime(Math.pow(10, (-boost * 0.7) / 20), t, 0.05);
}
function setCustomBand(i, db) {
  EQ_PRESETS.custom[i] = Math.max(-12, Math.min(12, db));
  localStorage.setItem('eqCustom', JSON.stringify(EQ_PRESETS.custom));
  applyEq('custom');
}
let analyser = null;
let meter = null, meterBuf = null, levelGain = null, limiter = null;

// ---------- Volume levelling ----------
// Listens to how loud things are (over a few seconds) and gently turns quiet
// songs up and loud ones down. Off = the sound passes through untouched.
let levelOn = localStorage.getItem('level') !== 'off';
let levelDb = null;   // smoothed loudness (dB)
let levelFast = 0;    // quick catch-up ticks after a track change
const LEVEL_TARGET = -16;
function routeLevel() {
  if (!ctx) return;
  const last = eqFilters[eqFilters.length - 1];
  last.disconnect();
  last.connect(meter);
  last.connect(levelOn ? levelGain : analyser);
  if (!levelOn) { levelGain.gain.value = 1; levelDb = null; }
}
function levelTick() {
  if (!ctx || !levelOn || audio.paused || current === -1) return;
  meter.getFloatTimeDomainData(meterBuf);
  let sum = 0;
  for (let i = 0; i < meterBuf.length; i++) sum += meterBuf[i] * meterBuf[i];
  const db = 10 * Math.log10(sum / meterBuf.length + 1e-12);
  if (db < -48) return; // silence or a quiet break: hold steady
  const k = levelFast > 0 ? 0.12 : 0.025;
  if (levelFast > 0) levelFast--;
  levelDb = levelDb == null ? db : levelDb + (db - levelDb) * k;
  const want = Math.max(-10, Math.min(10, LEVEL_TARGET - levelDb));
  levelGain.gain.setTargetAtTime(Math.pow(10, want / 20), ctx.currentTime, levelFast > 0 ? 0.4 : 1.5);
}
setInterval(levelTick, 100);
function setLevel(on) {
  levelOn = on;
  localStorage.setItem('level', on ? 'on' : 'off');
  routeLevel();
  renderSeg($('levelSeg'), on ? 'on' : 'off');
}

function ensureAudioGraph() {
  if (ctx) return;
  ctx = new AudioContext();
  analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = 0.8;
  master = ctx.createGain();
  master.gain.value = volume;
  // 10-band EQ: decks -> EQ -> analyser (visuals see the EQ'd sound) -> volume
  eqFilters = EQ_FREQS.map((f, i) => {
    const b = ctx.createBiquadFilter();
    b.type = i === 0 ? 'lowshelf' : i === EQ_FREQS.length - 1 ? 'highshelf' : 'peaking';
    b.frequency.value = f;
    b.Q.value = 1.1;
    return b;
  });
  eqFilters.reduce((a, b) => (a.connect(b), b));
  preamp = ctx.createGain();
  preamp.connect(eqFilters[0]);
  // Volume levelling: a slow automatic gain, with a limiter to catch peaks.
  meter = ctx.createAnalyser();
  meter.fftSize = 2048;
  meterBuf = new Float32Array(meter.fftSize);
  levelGain = ctx.createGain();
  limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -2;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.15;
  levelGain.connect(limiter);
  limiter.connect(analyser);
  routeLevel();
  for (const d of decks) {
    d.gain = ctx.createGain();
    d.gain.gain.value = d === active ? 1 : 0;
    ctx.createMediaElementSource(d.el).connect(d.gain);
    d.gain.connect(preamp);
  }
  analyser.connect(master);
  applyEq(eqPreset);
  // Above 100% the volume is a boost: a limiter right before the speakers keeps
  // loud songs from clipping (below 100% it never touches the sound).
  const boostLimit = ctx.createDynamicsCompressor();
  boostLimit.threshold.value = -1;
  boostLimit.knee.value = 0;
  boostLimit.ratio.value = 20;
  boostLimit.attack.value = 0.002;
  boostLimit.release.value = 0.12;
  master.connect(boostLimit);
  boostLimit.connect(ctx.destination);
}

function setGain(d, v, over = 0) {
  if (!d.gain) return;
  const g = d.gain.gain;
  const now = ctx.currentTime;
  g.cancelScheduledValues(now);
  g.setValueAtTime(g.value, now);
  if (over > 0) g.linearRampToValueAtTime(v, now + over);
  else g.setValueAtTime(v, now);
}

function unloadDeck(d) {
  if (d.hls) { d.hls.destroy(); d.hls = null; }
  setQuality(d, null);
  detachSound(d);
  d.el.pause();
  d.el.removeAttribute('src');
  d.el.load();
  d.track = null;
}


// Play / pause icons for the big round button (used in queue.js).
const PLAY_ICON = '<svg class="glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 5.6v12.8a.9.9 0 0 0 1.4.75l9.3-6.4a.9.9 0 0 0 0-1.5l-9.3-6.4a.9.9 0 0 0-1.4.75z"/></svg>';
const PAUSE_ICON = '<svg class="glyph" viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="5.5" width="4" height="13" rx="1.2"/><rect x="13.5" y="5.5" width="4" height="13" rx="1.2"/></svg>';

// "Listen to my PC" (listen.js): while it's on, the bar and the visuals follow
// what the computer is playing instead of Driftwave's own song.
let pcOn = false;
let pcTrack = null;     // { name, tags } like an entry in Up next, plus what the app allows
let pcAnalyser = null;
const nowTrack = () => (pcOn ? pcTrack : tracks[current]);
const nowSound = () => (pcOn ? pcAnalyser : analyser);
const nowPaused = () => (pcOn ? !pcTrack.playing : audio.paused);
const nowLength = () => (pcOn ? pcTrack.length || NaN : audio.duration);
const nowTime = () => (pcOn ? pcTime() : audio.currentTime);
const nothingOn = () => !pcOn && current === -1;

// Private mode (⚙ Updates › Private mode): Windows gets no song names or files to remember.
let privateMode = false;
