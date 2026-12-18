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
let isVideo = false;
let crossfade = Math.max(0, +(localStorage.getItem('crossfade') ?? 0)) || 0;

// Shuffle and repeat (buttons in Up next). Repeat: 'off' | 'all' | 'one'.
let shuffle = localStorage.getItem('shuffle') === 'on';
let repeat = ['off', 'all', 'one'].includes(localStorage.getItem('repeat')) ? localStorage.getItem('repeat') : 'off';
let shuffleCache = { idx: -1, track: null }; // the random pick for "next", kept until it plays
const shufflePlayed = new Set();              // songs already played in this shuffle pass
let dragFrom = -1;                            // queue item being dragged (-1 = none)
let wheelAcc = 0;                             // trackpads send many small scroll steps

/** Index of the track that plays after the current one, or -1 for none. */
function nextIndex(atEnd = false) {
  const n = tracks.length;
  if (!n || current < 0) return -1;
  if (atEnd && repeat === 'one') return current;
  if (shuffle) {
    const c = shuffleCache;
    if (c.track && tracks[c.idx] === c.track && c.idx !== current) return c.idx;
    shufflePlayed.add(tracks[current]);
    let pool = tracks.map((_, i) => i).filter((i) => i !== current && !shufflePlayed.has(tracks[i]));
    if (!pool.length && repeat === 'all') {
      shufflePlayed.clear();
      shufflePlayed.add(tracks[current]);
      pool = tracks.map((_, i) => i).filter((i) => i !== current);
    }
    if (!pool.length) return -1;
    const idx = pool[Math.floor(Math.random() * pool.length)];
    shuffleCache = { idx, track: tracks[idx] };
    return idx;
  }
  if (current + 1 < n) return current + 1;
  return repeat === 'all' ? 0 : -1;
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
  rb.classList.toggle('on', repeat !== 'off');
  rb.textContent = repeat === 'one' ? '🔂' : '🔁';
  rb.title = `Repeat: ${repeat === 'off' ? 'off' : repeat === 'all' ? 'all' : 'this song'} (click to change)`;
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
  master.connect(ctx.destination);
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

// ---------- Quality note ----------
// While a stream is still climbing to HD (or we fell back to a lower-quality
// backup), a small note in the corner says so.
const qualBadge = $('qualBadge');
function setQuality(d, text, backup = false) {
  d.quality = text ? { text, backup } : null;
  if (d === active) showQuality();
}
function showQuality() {
  const q = active?.quality;
  qualBadge.hidden = !q;
  if (q) { qualBadge.textContent = q.text; qualBadge.classList.toggle('backup', q.backup); }
}

/** Points a deck at a track, using hls.js for HLS (.m3u8) streams. */
function loadDeck(d, t, pos = 0) {
  if (d.hls) { d.hls.destroy(); d.hls = null; }
  setQuality(d, t.url && t.url === t.safeUrl ? 'Backup stream, lower quality' : null, true);
  detachSound(d);
  if (!t.url) t.url = URL.createObjectURL(t.file);
  d.track = t;
  if (t.soundFix === 'live') {
    d.el.removeAttribute('crossorigin');
    attachSound(d, t, pos);
    applySpeed();
    return;
  }
  const remote = /^https?:/i.test(t.url);
  // Remote streams must be fetched in CORS mode so the visualizer can hear them.
  if (remote) d.el.crossOrigin = 'anonymous'; else d.el.removeAttribute('crossorigin');
  if (remote && /\.m3u8(\?|$)|\/hls_(playlist|variant)\//i.test(t.url) && window.Hls?.isSupported()) {
    d.hls = new Hls({ enableWorker: false, lowLatencyMode: !!t.live, abrEwmaDefaultEstimate: 8e6 }); // start sharp, not at the lowest quality
    d.hls.on(Hls.Events.ERROR, (_e, data) => {
      if (!data.fatal || d !== active) return;
      els.subtitle.textContent = `Stream error: ${data.details}`;
      // Let the usual error handling try the next backup stream.
      if (!t.live) setTimeout(() => { if (d === active && d.track === t) d.el.dispatchEvent(new Event('error')); }, 0);
    });
    // YouTube offers auto-dubbed sound tracks: pick the original language.
    d.hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, (_e, data) => {
      const list = data.audioTracks || [];
      if (list.length < 2) return;
      const label = (a) => `${a.name || ''} ${a.attrs?.NAME || ''}`;
      const lang = (navigator.language || 'en').slice(0, 2).toLowerCase();
      let i = list.findIndex((a) => /original/i.test(label(a)));
      if (i < 0) i = list.findIndex((a) => a.default);
      if (i < 0) i = list.findIndex((a) => (a.lang || '').toLowerCase().startsWith(lang));
      if (i >= 0 && d.hls.audioTrack !== i) d.hls.audioTrack = i;
      if (d === active) refreshLang();
    });
    // Start at the sharpest picture (up to 1080p) and show a note while it's lower.
    const topLevel = () => {
      let best = -1;
      (d.hls?.levels || []).forEach((l, i) => { if ((l.height || 0) <= 1080 && (best < 0 || (l.height || 0) >= (d.hls.levels[best].height || 0))) best = i; });
      return best;
    };
    d.hls.on(Hls.Events.MANIFEST_PARSED, () => {
      const top = topLevel();
      if (!t.live && top >= 0) d.hls.startLevel = top;
    });
    d.hls.on(Hls.Events.LEVEL_SWITCHED, (_e, data) => {
      const top = topLevel();
      const h = d.hls?.levels?.[data.level]?.height || 0;
      const topH = d.hls?.levels?.[top]?.height || 0;
      setQuality(d, h && topH && h < topH ? `Loading HD… ${h}p` : null);
    });
    d.hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, () => { if (d === active) refreshLang(); });
    d.hls.loadSource(t.url);
    d.hls.attachMedia(d.el);
  } else {
    d.el.src = t.url;
  }
  applySpeed();
}

function makeActive(d) {
  active = d;
  audio = d.el;
  for (const x of decks) x.el.classList.toggle('active', x === d);
  refreshLang();
  showQuality();
}

// ---------- Language picker ----------
// Only appears (in ⚙) when a link offers several sound tracks, e.g. YouTube dubs.
const langRow = $('langRow');
const langSel = $('langSel');
// Language names from track codes ("jpn" -> "Japanese").
const langName = (code) => {
  if (!code) return '';
  try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) || code; } catch { return code; }
};
const trackLabel = (title, lang, i) => {
  const name = langName(lang);
  if (title && name && !title.toLowerCase().includes(name.toLowerCase())) return `${title} (${name})`;
  return title || name || `Track ${i + 1}`;
};
function refreshLang() {
  const h = active?.hls;
  const t = active?.track;
  // Local files: sound tracks inside the file (MKV dubs etc.).
  if (!h && t?.path) {
    const live = t.soundFix === 'live';
    const native = !live ? [...(active.el.audioTracks || [])] : [];
    const list = live ? (t.langList || []).map((a, i) => trackLabel(a.title, a.lang, i))
      : native.map((a, i) => trackLabel(a.label, a.language, i));
    langRow.classList.toggle('hidden', list.length < 2);
    if (list.length < 2) return;
    langSel.replaceChildren(...list.map((name, i) => {
      const o = document.createElement('option');
      o.value = String(i);
      o.textContent = name;
      return o;
    }));
    langSel.value = String(live ? (t.audioIdx || 0) : Math.max(0, native.findIndex((a) => a.enabled)));
    return;
  }
  const list = h?.audioTracks || [];
  langRow.classList.toggle('hidden', list.length < 2);
  if (list.length < 2) return;
  langSel.replaceChildren(...list.map((a, i) => {
    const o = document.createElement('option');
    o.value = String(i);
    const name = a.name || a.lang || `Track ${i + 1}`;
    o.textContent = /original/i.test(name) ? `${name.replace(/\s*original\s*/i, ' ').trim()} (original)` : name;
    return o;
  }));
  langSel.value = String(h.audioTrack);
}
langSel.addEventListener('change', () => {
  const n = +langSel.value;
  if (active?.hls) { active.hls.audioTrack = n; return; }
  const t = active?.track;
  if (!t) return;
  if (t.soundFix === 'live') {
    // FFmpeg is decoding the sound: restart it on the chosen track, same spot.
    if ((t.audioIdx || 0) === n) return;
    t.audioIdx = n;
    const pos = audio.currentTime, wasPlaying = !audio.paused;
    loadDeck(active, t, pos);
    if (wasPlaying) audio.play().catch(() => {});
    return;
  }
  const native = active.el.audioTracks;
  if (native) for (let i = 0; i < native.length; i++) native[i].enabled = i === n;
});
// Files with several sound tracks: refresh the picker when they show up.
for (const d of decks) d.el.audioTracks?.addEventListener?.('addtrack', () => { if (d === active) refreshLang(); });

// ---------- Silent videos (Dolby/DTS sound) ----------
// Some videos (most MKVs) carry Dolby/DTS sound the engine can't decode. When a
// local video plays with no sound, FFmpeg decodes it live (like VLC) and the
// deck plays that stream while the original picture plays alongside.
const SOUND_MIME = 'audio/mp4; codecs="mp4a.40.2"';
let soundSeq = 0;
const soundById = new Map();

function checkSilentVideo(el) {
  const t = tracks[current];
  if (!t || !t.path || t.soundFix || t.videoUrl || !window.driftwave?.soundStart || !window.MediaSource) return;
  if (el.videoWidth === 0 || el.currentTime < 0.6 || el.webkitAudioDecodedByteCount !== 0) return;
  t.soundFix = 'checking';
  window.driftwave.hasSound(t.path).then((yes) => {
    if (!yes) { t.soundFix = 'none'; return; } // a video with no sound at all
    if (tracks[current] !== t || audio !== el) { t.soundFix = null; return; }
    t.soundFix = 'live';
    t.videoUrl = t.url;
    t.soundDuration = el.duration;
    // learn the file's sound tracks for the language picker
    window.driftwave.probeMedia?.(t.path).then((p) => { t.langList = p?.audioTracks || []; if (active.track === t) refreshLang(); });
    const pos = el.currentTime;
    const wasPlaying = !el.paused;
    setCompanion(t);
    loadDeck(active, t, pos);
    if (wasPlaying) audio.play().catch(() => {});
  });
}

/**
 * Files the engine can't open at all (AVI, WMV, FLV, WMA, AIFF…), or videos
 * whose picture it can't decode: convert the whole thing live with FFmpeg.
 * Returns true if a conversion was started.
 */
function tryConvert(t, el, pictureOnly = false) {
  if (!t || !t.path || t.convertTried || t.stream || !window.driftwave?.probeMedia || !window.MediaSource) return false;
  t.convertTried = true;
  t.converting = true;
  els.subtitle.textContent = 'Converting with FFmpeg…';
  window.driftwave.probeMedia(t.path).then((p) => {
    t.converting = false;
    if (tracks[current] !== t) return;
    if (pictureOnly && !p?.hasVideo) { els.subtitle.textContent = ''; updateNowPlaying(); return; } // just a sound file
    if (!p?.ok || (!p.hasVideo && !p.hasAudio)) {
      els.subtitle.textContent = `Can't play this file (${p?.error || 'unknown format'}), skipping…`;
      setTimeout(() => { if (tracks[current] === t && current < tracks.length - 1) next(); }, 2500);
      return;
    }
    t.soundFix = 'live';
    t.langList = p.audioTracks || [];
    t.convert = p.hasVideo ? 'full' : 'audio';
    t.convertAudio = p.hasAudio;
    t.soundDuration = p.duration;
    t.videoUrl = null;
    setCompanion(null);
    loadDeck(active, t, 0);
    audio.play().catch(() => {});
  });
  return true;
}

/** Feed a deck from FFmpeg's live sound stream, starting at `pos` seconds. */
function attachSound(d, t, pos) {
  const ms = new MediaSource();
  const s = { d, t, ms, sb: null, queue: [], id: 0, ended: false, paused: false, offset: pos };
  d.sound = s;
  d.el.src = URL.createObjectURL(ms);
  ms.addEventListener('sourceopen', () => {
    if (d.sound !== s) return;
    if (isFinite(t.soundDuration)) ms.duration = t.soundDuration;
    const mime = t.convert === 'full' ? `video/mp4; codecs="avc1.640033${t.convertAudio ? ',mp4a.40.2' : ''}"` : SOUND_MIME;
    try { s.sb = ms.addSourceBuffer(mime); } catch (e) { els.subtitle.textContent = `Can't convert: ${e.message}`; return; }
    s.sb.addEventListener('updateend', () => pumpSound(s));
    startSound(s, pos);
    if (pos > 0) d.el.currentTime = pos;
  }, { once: true });
  d.el.addEventListener('seeking', () => onSoundSeek(s));
  d.el.addEventListener('timeupdate', () => flowSound(s));
}
function startSound(s, pos) {
  if (s.id) { window.driftwave.soundStop(s.id); soundById.delete(s.id); }
  s.id = ++soundSeq;
  soundById.set(s.id, s);
  s.queue = [];
  s.ended = false;
  s.paused = false;
  s.startPos = pos;
  // Full conversions keep the file's own timing; sound-only streams start at 0.
  s.offset = s.t.convert === 'full' ? 0 : pos;
  s.needOffset = true;
  window.driftwave.soundStart(s.id, s.t.path, pos, s.t.convert === 'full' ? 'full' : 'audio', s.t.audioIdx || 0);
}
function pumpSound(s) {
  if (!s.sb || s.sb.updating || s.d.sound !== s) return;
  if (s.clearTo != null) {
    const to = s.clearTo; s.clearTo = null;
    try { s.sb.remove(0, to); return; } catch { /* ignore */ }
  }
  if (s.needOffset) {
    s.needOffset = false;
    try { s.sb.abort(); s.sb.timestampOffset = s.offset; } catch { /* ignore */ }
  }
  const chunk = s.queue.shift();
  if (chunk) {
    try { s.sb.appendBuffer(chunk); } catch (e) {
      // Buffer full: drop what's already been heard and try again shortly.
      s.queue.unshift(chunk);
      if (e.name === 'QuotaExceededError') { s.clearTo = Math.max(0, s.d.el.currentTime - 5); setTimeout(() => pumpSound(s), 200); }
    }
  } else if (s.ended && s.ms.readyState === 'open') {
    try { s.ms.endOfStream(); } catch { /* ignore */ }
  }
}
function bufferedAhead(el) {
  const b = el.buffered;
  for (let i = 0; i < b.length; i++) if (b.start(i) <= el.currentTime + 0.5 && b.end(i) > el.currentTime) return b.end(i) - el.currentTime;
  return 0;
}
// Keep about a minute decoded ahead; let FFmpeg rest beyond that.
function flowSound(s) {
  if (s.d.sound !== s || !s.id) return;
  const ahead = bufferedAhead(s.d.el);
  const [hi, lo] = s.t.convert === 'full' ? [40, 20] : [90, 45];
  if (!s.paused && ahead > hi) { s.paused = true; window.driftwave.soundFlow(s.id, false); }
  else if (s.paused && ahead < lo) { s.paused = false; window.driftwave.soundFlow(s.id, true); }
  if (s.sb && !s.sb.updating && s.d.el.currentTime > 60 && s.d.el.buffered.length && s.d.el.buffered.start(0) < s.d.el.currentTime - 45) {
    s.clearTo = s.d.el.currentTime - 30; pumpSound(s);
  }
}
function onSoundSeek(s) {
  if (s.d.sound !== s) return;
  const el = s.d.el;
  if (!el.buffered.length && Math.abs(el.currentTime - s.startPos) < 1) return; // already starting there
  const b = el.buffered;
  for (let i = 0; i < b.length; i++) if (el.currentTime >= b.start(i) && el.currentTime < b.end(i) - 1) return;
  s.clearTo = s.ms.duration || 1e9;
  startSound(s, Math.max(0, el.currentTime - 0.2));
  pumpSound(s);
}
function detachSound(d) {
  const s = d.sound;
  if (!s) return;
  d.sound = null;
  if (s.id) { window.driftwave.soundStop(s.id); soundById.delete(s.id); }
}
window.driftwave?.onCacheStatus?.((text) => {
  if (tracks[current]?.caching) els.subtitle.textContent = text;
});
window.driftwave?.onSound?.((kind, id, payload) => {
  const s = soundById.get(id);
  if (!s) { if (kind === 'status' && tracks[current]?.converting) els.subtitle.textContent = payload; return; }
  if (kind === 'data') { s.queue.push(payload); pumpSound(s); }
  else if (kind === 'status') { if (s.d === active) els.subtitle.textContent = payload; }
  else if (kind === 'end') {
    soundById.delete(id);
    if (payload) {
      if (s.d === active) els.subtitle.textContent = payload;
      if (s.t.convert === 'full') {
        s.t.soundFix = 'failed';
        detachSound(s.d);
        if (s.d === active) setTimeout(() => { if (current < tracks.length - 1) next(); }, 2500);
        return;
      }
      // Couldn't decode: go back to the silent original so the picture still plays.
      s.t.soundFix = 'failed';
      s.t.url = s.t.videoUrl; s.t.videoUrl = null;
      const pos = s.d.el.currentTime;
      detachSound(s.d);
      if (s.d === active) { setCompanion(null); loadDeck(s.d, s.t); s.t.start = pos; s.t.startDone = false; audio.play().catch(() => {}); }
      return;
    }
    s.ended = true;
    pumpSound(s);
  }
});

// ---------- Companion video ----------
// Some sites (YouTube) send picture and sound as separate streams. The deck
// plays the sound (so the visualizer and controls work as usual) and this muted
// video follows along in sync.
const companion = $('companion');
let companionFor = null;
function setCompanion(t) {
  if (t && t.videoUrl) {
    if (companionFor === t) return;
    companionFor = t;
    companion.src = t.videoUrl;
    document.body.classList.add('has-companion');
  } else if (companionFor) {
    companionFor = null;
    companion.pause();
    companion.removeAttribute('src');
    companion.load();
    document.body.classList.remove('has-companion');
  }
}
function syncCompanion() {
  if (!companionFor || companion.readyState < 1) return;
  if (audio.paused && !companion.paused) companion.pause();
  if (!audio.paused && companion.paused) companion.play().catch(() => {});
  if (companion.playbackRate !== audio.playbackRate) companion.playbackRate = audio.playbackRate;
  if (Math.abs(companion.currentTime - audio.currentTime) > 0.3) companion.currentTime = audio.currentTime;
}
setInterval(syncCompanion, 250);
companion.addEventListener('loadedmetadata', () => {
  if (companionFor) { setVideoMode(companion.videoWidth > 0); updateNowPlaying(); syncCompanion(); }
});
// The picture stream of a link can drop too (e.g. after skipping ahead):
// reload it, and syncCompanion() puts it back at the right moment.
companion.addEventListener('error', () => {
  const t = companionFor;
  if (!t || !t.videoUrl) return;
  t.picRetries = (t.picRetries || 0) + 1;
  if (t.picRetries > 3) return;
  setTimeout(() => { if (companionFor === t) { companion.src = t.videoUrl; } }, 300);
});
companion.addEventListener('dblclick', videoDblClick);
companion.addEventListener('click', videoClick);

// ---------- Crossfade / gapless ----------
let fadeTimer = null;
function cancelFade() {
  clearTimeout(fadeTimer);
  fadeTimer = null;
  const o = other();
  if (o.el.src && !o.el.paused) unloadDeck(o);
  if (active.gain) { setGain(active, 1); setGain(o, 0); }
}

/** Songs (not videos or live streams) can blend into each other. */
const blendable = (t) => t && !t.stream && !VIDEO_EXT.test(t.filename);

/** Load the next song on the idle deck so it starts instantly. */
function preloadNext() {
  const ni = nextIndex();
  const t = tracks[ni];
  const o = other();
  if (ni < 0 || !blendable(t) || !blendable(tracks[current])) return;
  if (o.track === t) return;
  if (fadeTimer) return; // the idle deck is still fading out
  loadDeck(o, t);
}

/** Switch to the next song on the idle deck, fading over `secs` (0 = instant). */
function advance(secs) {
  const ni = nextIndex();
  if (ni < 0) return;
  const t = tracks[ni];
  const from = active;
  const to = other();
  if (to.track !== t) loadDeck(to, t);
  to.el.currentTime = 0;
  current = ni;
  makeActive(to);
  setGain(to, secs ? 0 : 1);
  if (secs) setGain(to, 1, secs);
  setGain(from, 0, secs);
  play();
  clearTimeout(fadeTimer);
  fadeTimer = setTimeout(() => { fadeTimer = null; unloadDeck(from); preloadNext(); }, secs * 1000 + 50);
  onTrackChanged();
}

// Watch for the end of the song. Checked often (and also while minimized).
function checkTransition() {
  if (current < 0 || fadeTimer || audio.paused || seeking || sleepMode === 'song' || repeat === 'one') return;
  const t = tracks[current];
  const nextT = tracks[nextIndex()];
  if (!blendable(t) || !blendable(nextT)) return;
  const d = audio.duration;
  if (!isFinite(d) || d < 1) return;
  // At faster speeds the song runs out sooner: measure the time left in real seconds.
  const left = (d - audio.currentTime) / (audio.playbackRate || 1);
  const fade = Math.min(crossfade, d / 3);
  if (fade > 0 ? left <= fade : left <= 0.04) advance(fade);
}
setInterval(checkTransition, 20);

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

// ---------- Tags (title, artist, album, cover) ----------
async function loadTags(t) {
  if (t.tags !== undefined || !t.path || !window.driftwave?.readTags) return;
  t.tags = null;
  let tags = null;
  try { tags = await window.driftwave.readTags(t.path); } catch { /* unreadable */ }
  if (!tags) return;
  t.tags = tags;
  if (tags.title) t.name = tags.artist ? `${tags.title}` : tags.title;
  renderQueue();
  if (tracks[current] === t) { updateNowPlaying(); updateMediaSession(); showNowCard(); }
}

// ---------- Queue ----------
function addTracks(list, playNow) {
  if (!list.length) return;
  const startIndex = tracks.length;
  tracks.push(...list);
  renderQueue();
  els.empty.classList.add('hidden');
  list.forEach(loadTags);
  if (playNow || current === -1 || (audio.paused && (audio.ended || !audio.src))) playIndex(startIndex);
  else preloadNext();
}

function addFiles(fileList) {
  const files = Array.from(fileList).filter(
    (f) => f.type.startsWith('audio/') || f.type.startsWith('video/') || MEDIA_EXT.test(f.name)
  );
  files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  addTracks(files.map((file) => ({
    file, filename: file.name, name: prettyName(file.name), url: null,
    path: window.driftwave?.pathFor(file) || null,
  })), false);
}

/**
 * Files opened from Windows Explorer ("Open with Driftwave", double-click).
 * Like most players, the newly opened file starts playing right away.
 * @param {{name: string, url: string, path?: string}[]} items
 */
function addOpenedFiles(items) {
  const ok = items.filter((it) => MEDIA_EXT.test(it.name) || VIDEO_EXT.test(it.name));
  addTracks(ok.map((it) => ({
    file: null, filename: it.name, name: prettyName(it.name), url: it.url, path: it.path || null,
  })), true);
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
  for (const d of decks) if (d.track === t && d !== active) unloadDeck(d);
  if (t.file && t.url) URL.revokeObjectURL(t.url);
  if (i === current) {
    if (tracks.length) {
      playIndex(Math.min(i, tracks.length - 1), !audio.paused);
    } else {
      stopAll();
    }
  } else {
    if (i < current) current--;
    preloadNext();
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
  clearTimeout(fadeTimer);
  fadeTimer = null;
  decks.forEach(unloadDeck);
  setCompanion(null);
  setTimeout(updateDownloadButton);
  if (active.gain) setGain(active, 1);
  current = -1;
  setVideoMode(false);
  snapBtn.classList.add('hidden');
  subsCues = null;
  showSubText('');
  subsRow.classList.add('hidden');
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
    const artist = t.tags?.artist ? ` · ${t.tags.artist}` : '';
    name.textContent = (i === current ? '▶ ' : '') + t.name + artist;
    name.title = t.filename;
    const rm = document.createElement('button');
    rm.className = 'rm';
    rm.textContent = '✕';
    rm.title = 'Remove';
    rm.addEventListener('click', (e) => { e.stopPropagation(); removeTrack(i); });
    li.append(name, rm);
    li.addEventListener('click', () => { if (i !== current) playIndex(i); });
    // Drag to reorder.
    li.draggable = true;
    li.addEventListener('dragstart', (e) => { dragFrom = i; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', 'track'); li.classList.add('dragging'); });
    li.addEventListener('dragend', () => { dragFrom = -1; li.classList.remove('dragging'); els.queue.querySelectorAll('li.drop').forEach((x) => x.classList.remove('drop')); });
    li.addEventListener('dragover', (e) => { if (dragFrom < 0) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; li.classList.add('drop'); });
    li.addEventListener('dragleave', () => li.classList.remove('drop'));
    li.addEventListener('drop', (e) => { if (dragFrom < 0) return; e.preventDefault(); li.classList.remove('drop'); moveTrack(dragFrom, i); dragFrom = -1; });
    els.queue.append(li);
  });
  els.next.disabled = current >= 0 && nextIndex() < 0;
}

/** Drag a song in Up next to a new place. */
function moveTrack(from, to) {
  if (from === to || from < 0 || to < 0 || from >= tracks.length || to >= tracks.length) return;
  const cur = tracks[current];
  const [t] = tracks.splice(from, 1);
  tracks.splice(to, 0, t);
  if (cur) current = tracks.indexOf(cur);
  renderQueue();
  preloadNext();
}

// ---------- Playback ----------
function playIndex(i, autoplay = true) {
  if (i < 0 || i >= tracks.length) return;
  const t = tracks[i];
  // Playlist entries (and links resolved hours ago, whose streams have expired)
  // are looked up first.
  if (t.stream && t.pageUrl && !t.live && !t.pending && t.resolvedAt && Date.now() - t.resolvedAt > LINK_TTL) t.pending = true;
  if (t.pending) return playPending(i, autoplay);
  ensureAudioGraph();
  cancelFade();
  applyResume(t);
  const o = other();
  if (o.track === t) {
    // Already loaded on the idle deck: swap to it.
    unloadDeck(active);
    makeActive(o);
    o.el.currentTime = 0;
  } else {
    loadDeck(active, t);
  }
  setGain(active, 1);
  setGain(other(), 0);
  current = i;
  if (autoplay) play();
  onTrackChanged();
}

function onTrackChanged() {
  updateDownloadButton();
  const t = tracks[current];
  snapBtn.classList.toggle('hidden', !t);
  subsCues = null;
  showSubText('');
  refreshSubsUi();
  if (t) { if (t.subsList) { if (t.subIdx >= 0) chooseSub(t, t.subIdx, false); } else prepareSubs(t); }
  levelFast = 15;
  prefetchNext();
  if (autoVis === 'song' && current > 0) randomVis();
  else { VIS[visIndex].reset?.(); if (VIS[visIndex].external) milkdropSend({ next: true }); } // a fresh start for each song
  setCompanion(tracks[current]);
  setVideoMode(VIDEO_EXT.test(tracks[current]?.filename || '') && audio.videoWidth > 0);
  updateNowPlaying();
  updateMediaSession();
  renderQueue();
  showNowCard(4000);
  if (audio.readyState >= 1) els.dur.textContent = durText();
  preloadNext();
}

function play() {
  if (current === -1) {
    if (tracks.length) return playIndex(0);
    return els.fileInput.click();
  }
  ensureAudioGraph();
  if (ctx.state === 'suspended') ctx.resume();
  audio.play().catch((err) => {
    // A source that won't load is handled (and explained) by the 'error'
    // handler, which may already be trying another stream.
    if (audio.error || err.name === 'NotSupportedError') return;
    if (err.name !== 'AbortError') els.subtitle.textContent = `Can't play this file (${err.message})`;
  });
}

function pause() {
  audio.pause();
  // Pausing mid-crossfade: finish the switch right away.
  if (fadeTimer) cancelFade();
}

function togglePlay() {
  if (audio.paused) play(); else pause();
}

function next() {
  if (current < 0) { if (tracks.length) playIndex(0); return; }
  const i = nextIndex();
  if (i >= 0) playIndex(i);
}

function prev() {
  // Like most players: restart the song if we're more than 3s in.
  if (audio.currentTime > 3 || current <= 0) audio.currentTime = 0;
  else playIndex(current - 1);
}

const durText = () => (audio.duration === Infinity ? 'LIVE' : fmt(audio.duration));

function updateNowPlaying() {
  if (current === -1) {
    els.title.textContent = 'Nothing playing';
    els.subtitle.textContent = '';
    els.thumb.classList.remove('show');
    document.title = 'Driftwave Media Player';
    els.dur.textContent = '0:00';
    return;
  }
  const t = tracks[current];
  const ext = (t.filename.split('.').pop() || '').toUpperCase();
  const label = t.live ? 'LIVE' : t.stream ? 'STREAM' : `${ext}${isVideo ? ' video' : ''}`;
  els.title.textContent = t.name;
  const artistLine = [t.tags?.artist, t.tags?.album].filter(Boolean).join(' · ');
  els.subtitle.textContent = artistLine || `${label} · ${current + 1} of ${tracks.length}`;
  els.subtitle.title = `${label} · ${current + 1} of ${tracks.length}`;
  if (t.tags?.picture) { els.thumb.src = t.tags.picture; els.thumb.classList.add('show'); }
  else els.thumb.classList.remove('show');
  document.title = `${t.tags?.artist ? t.tags.artist + ' – ' : ''}${t.name} – Driftwave`;
}

function updatePlayButton() {
  els.play.textContent = audio.paused ? '▶' : '⏸';
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = current === -1 ? 'none' : audio.paused ? 'paused' : 'playing';
}

// ---------- Now playing card ----------
let cardTimer = null;
function showNowCard(ms = 2500) {
  if (current === -1) return;
  const t = tracks[current];
  els.nowTitle.textContent = t.name;
  els.nowArtist.textContent = t.tags?.artist || '';
  els.nowAlbum.textContent = [t.tags?.album, t.tags?.year].filter(Boolean).join(' · ');
  if (t.tags?.picture) { els.nowArt.src = t.tags.picture; els.nowArt.classList.add('show'); }
  else els.nowArt.classList.remove('show');
  els.nowCard.classList.add('show');
  clearTimeout(cardTimer);
  cardTimer = setTimeout(() => els.nowCard.classList.remove('show'), ms);
}
els.stage.addEventListener('mousemove', () => { if (!isVideo) showNowCard(); });

// ---------- Deck events (only the active deck drives the UI) ----------
const isActive = (e) => e.target === audio;
for (const d of decks) {
  const el = d.el;
  el.addEventListener('play', (e) => { if (isActive(e)) { updatePlayButton(); syncCompanion(); } });
  el.addEventListener('pause', (e) => { if (isActive(e)) { updatePlayButton(); syncCompanion(); } });
  el.addEventListener('seeked', (e) => isActive(e) && syncCompanion());
  el.addEventListener('loadedmetadata', (e) => {
    if (!isActive(e)) return;
    // Links with a timestamp (e.g. YouTube ...&t=2406s) start there, once.
    const t = tracks[current];
    if (t?.start && !t.startDone && isFinite(el.duration) && t.start < el.duration) {
      t.startDone = true;
      el.currentTime = t.start;
      if (t.resumed) showToast(`Resuming at ${fmt(t.start)}`);
    }
    els.dur.textContent = durText();
    setVideoMode(el.videoWidth > 0);
    updateNowPlaying();
    refreshLang();
    // A video whose picture the engine can't decode (plays as sound only): convert it.
    if (t && !t.stream && !t.soundFix && el.videoWidth === 0 && VIDEO_EXT.test(t.filename || '')) tryConvert(t, el, true);
  });
  el.addEventListener('timeupdate', (e) => {
    if (!isActive(e) || seeking) return;
    checkSilentVideo(el);
    els.cur.textContent = fmt(el.currentTime);
    const tt = tracks[current];
    if (tt && el.currentTime > 0.5) { tt.playedOk = true; tt.lastPos = el.currentTime; if (el.currentTime - (tt.start || 0) > 20) tt.retries = 0; }
    saveResume(el);
    els.seek.value = isFinite(el.duration) && el.duration ? (el.currentTime / el.duration) * 1000 : 0;
    setFill(els.seek);
    if ('mediaSession' in navigator && isFinite(el.duration) && el.duration) {
      try {
        navigator.mediaSession.setPositionState({ duration: el.duration, position: Math.min(el.currentTime, el.duration), playbackRate: el.playbackRate });
      } catch { /* ignore */ }
    }
  });
  el.addEventListener('pause', (e) => { if (isActive(e)) saveResume(el, true); });
  // A link stuck buffering for 10 s (YouTube sometimes stalls after a skip)
  // is treated like an error, so it reconnects instead of hanging.
  let stallTimer = null;
  el.addEventListener('waiting', (e) => {
    if (!isActive(e) || !tracks[current]?.stream || tracks[current]?.live) return;
    clearTimeout(stallTimer);
    const at = el.currentTime;
    stallTimer = setTimeout(() => {
      if (audio === el && !el.paused && Math.abs(el.currentTime - at) < 0.1) el.dispatchEvent(new Event('error'));
    }, 10000);
  });
  el.addEventListener('playing', () => clearTimeout(stallTimer));
  el.addEventListener('ended', (e) => {
    if (!isActive(e)) return;
    forgetResume(tracks[current]);
    if (sleepMode === 'song') { setSleep('off', true); updatePlayButton(); showToast('Sleep timer: stopped', 3000); return; }
    const ni = nextIndex(true);
    if (ni >= 0) playIndex(ni);
    else updatePlayButton();
  });
  el.addEventListener('error', (e) => {
    if (!isActive(e) || current === -1) return;
    const t = tracks[current];
    // Keep your place when switching streams.
    const here = isFinite(el.currentTime) && el.currentTime > 1 ? el.currentTime : (t?.lastPos || 0);
    const keepPlace = () => { if (here > 1) { t.start = here; t.startDone = false; t.resumed = false; } };
    // A link that was already playing fine and then hiccups (often right after
    // skipping ahead): reload the same full-quality streams at the same spot,
    // twice at most, before settling for a backup stream.
    if (t?.stream && !t.live && t.playedOk && (t.retries || 0) < 2 && !t.triedFallback && !t.triedSafe) {
      t.retries = (t.retries || 0) + 1;
      keepPlace();
      els.subtitle.textContent = 'Reconnecting…';
      if (t.videoUrl) { companion.src = t.videoUrl; }
      loadDeck(active, t);
      active.el.play().catch(() => {});
      return;
    }
    // YouTube: if the separate picture/sound streams refuse, try the backup stream once.
    if (t?.fallbackUrl && !t.triedFallback) {
      t.triedFallback = true;
      keepPlace();
      t.url = t.fallbackUrl;
      t.videoUrl = null;
      setCompanion(null);
      els.subtitle.textContent = 'Trying another stream…';
      loadDeck(active, t);
      active.el.play().catch(() => {});
      return;
    }
    // YouTube: then the simple all-in-one stream (lower quality, very reliable).
    if (t?.safeUrl && !t.triedSafe) {
      t.triedSafe = true;
      keepPlace();
      t.url = t.safeUrl;
      t.videoUrl = null;
      t.fallbackUrl = null;
      setCompanion(null);
      els.subtitle.textContent = 'Trying another stream…';
      loadDeck(active, t);
      active.el.play().catch(() => {});
      return;
    }
    // Local files the engine can't open: convert them live with FFmpeg.
    if (tryConvert(t, el)) return;
    // Links that refuse to stream: fetch a copy with yt-dlp and play that.
    if (t?.stream && t.pageUrl && !t.live && !t.triedCache && /^https?:/i.test(t.pageUrl) && window.driftwave?.cacheLink) {
      t.triedCache = true;
      t.caching = true;
      els.subtitle.textContent = 'Loading a copy…';
      window.driftwave.cacheLink(t.pageUrl).then((res) => {
        t.caching = false;
        if (!res?.ok) {
          if (tracks[current] === t) {
            els.subtitle.textContent = `Can't play this link (${res?.error || 'unknown error'}), skipping…`;
            setTimeout(() => { if (tracks[current] === t && current < tracks.length - 1) next(); }, 2500);
          }
          return;
        }
        t.url = res.url;
        t.videoUrl = null;
        t.fallbackUrl = null;
        if (tracks[current] !== t) return;
        setCompanion(null);
        loadDeck(active, t);
        audio.play().catch(() => {});
      });
      return;
    }
    setVideoMode(false);
    const name = tracks[current]?.filename || '';
    els.subtitle.textContent = VIDEO_EXT.test(name)
      ? "This video format isn't supported yet, skipping…"
      : "Can't play this file, skipping…";
    setTimeout(() => { if (current < tracks.length - 1) next(); }, 1200);
  });
  el.addEventListener('dblclick', videoDblClick);
  // Single click on a video plays/pauses it, like most players.
  el.addEventListener('click', videoClick);
}

/** Videos fill the stage; audio-only files get the visualizer. */
function setVideoMode(on) {
  if (companionFor && companion.videoWidth > 0) on = true;
  isVideo = on;
  document.body.classList.toggle('video-mode', on);
  if (on) els.nowCard.classList.remove('show');
}

// ---------- Controls ----------
els.play.addEventListener('click', togglePlay);
els.next.addEventListener('click', next);
els.prev.addEventListener('click', prev);
els.open.addEventListener('click', () => els.fileInput.click());
$('linkBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  if (els.urlBox.classList.contains('hidden')) openUrlBox(); else closeUrlBox();
});
els.emptyOpen.addEventListener('click', () => els.fileInput.click());
els.fileInput.addEventListener('change', () => {
  addFiles(els.fileInput.files);
  els.fileInput.value = '';
});
els.queueToggle.addEventListener('click', toggleQueue);
els.clearQueue.addEventListener('click', clearQueue);
$('shuffleBtn').addEventListener('click', () => setShuffle(!shuffle));
$('repeatBtn').addEventListener('click', cycleRepeat);
renderQueueTools();

function toggleQueue() {
  els.queuePanel.classList.toggle('hidden');
  els.queueToggle.classList.toggle('active', !els.queuePanel.classList.contains('hidden'));
  resizeCanvas();
}

els.seek.addEventListener('input', () => {
  seeking = true;
  setFill(els.seek);
  if (isFinite(audio.duration) && audio.duration) els.cur.textContent = fmt((els.seek.value / 1000) * audio.duration);
});
els.seek.addEventListener('change', () => {
  if (fadeTimer) cancelFade();
  if (isFinite(audio.duration) && audio.duration) audio.currentTime = (els.seek.value / 1000) * audio.duration;
  seeking = false;
});

function seekBy(secs) {
  if (!isFinite(audio.duration)) return;
  if (fadeTimer) cancelFade();
  audio.currentTime = Math.max(0, Math.min(audio.duration, audio.currentTime + secs));
}

// Scroll over the timebar to skip 5 seconds; over the volume to change it.
function wheelSteps(e) {
  wheelAcc += e.deltaY;
  const n = Math.trunc(wheelAcc / 100);
  if (n) wheelAcc -= n * 100;
  return -n; // scrolling up = forward / louder
}
els.seek.addEventListener('wheel', (e) => { e.preventDefault(); const s = wheelSteps(e); if (s) seekBy(5 * s); }, { passive: false });
els.volume.addEventListener('wheel', (e) => { e.preventDefault(); const s = wheelSteps(e); if (s) setVolume(volume + 0.05 * s); }, { passive: false });

// Volume lives on the master output, so crossfades and volume don't fight.
function setVolume(v) {
  volume = Math.max(0, Math.min(1, v));
  if (master) master.gain.setTargetAtTime(volume, ctx.currentTime, 0.015);
  els.volume.value = volume;
  setFill(els.volume);
  els.mute.textContent = volume === 0 ? '🔇' : volume < 0.5 ? '🔉' : '🔊';
  localStorage.setItem('volume', volume);
}
els.volume.addEventListener('input', () => setVolume(+els.volume.value));
els.mute.addEventListener('click', toggleMute);
function toggleMute() {
  if (volume > 0) { lastVolume = volume; setVolume(0); }
  else setVolume(lastVolume || 0.8);
}
setVolume(+(localStorage.getItem('volume') ?? 0.8));
setFill(els.seek);

// ---------- Settings ----------
function renderCrossfade() {
  for (const b of els.xfade.querySelectorAll('button')) b.classList.toggle('on', +b.dataset.v === crossfade);
}
els.xfade.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  crossfade = +b.dataset.v;
  localStorage.setItem('crossfade', crossfade);
  renderCrossfade();
});
renderCrossfade();

// Playback speed: 0.25× to 2×. Live streams always play at 1×.
const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const speedEl = $('speed');
const speedVal = $('speedVal');
let speed = 1;
function rateFor(t) { return t && t.live ? 1 : speed; }
function applySpeed() {
  for (const d of decks) {
    const r = rateFor(d.track);
    d.el.defaultPlaybackRate = r;
    if (d.el.playbackRate !== r) d.el.playbackRate = r;
  }
  if (companion.playbackRate !== audio.playbackRate) companion.playbackRate = audio.playbackRate;
}
function setSpeed(v) {
  speed = SPEEDS.includes(v) ? v : 1;
  speedEl.value = SPEEDS.indexOf(speed);
  setFill(speedEl);
  speedVal.textContent = `${speed}×`;
  applySpeed();
}
function stepSpeed(dir) {
  setSpeed(SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, SPEEDS.indexOf(speed) + dir))]);
  showToast(`Speed ${speed}×`);
}
speedEl.addEventListener('input', () => setSpeed(SPEEDS[+speedEl.value]));
speedEl.addEventListener('dblclick', () => setSpeed(1));
setSpeed(1);

function renderSeg(seg, value) {
  for (const b of seg.querySelectorAll('button')) b.classList.toggle('on', b.dataset.v === String(value));
}

// ---------- Resume long videos ----------
// For anything over 20 minutes, remember where you stopped (just the file or
// link and a time; nothing else). Spots are forgotten after 7 days, when you
// finish the video, or when you press "clear" in ⚙.
const RESUME_MIN_LEN = 20 * 60, RESUME_DAYS = 7;
let resumeOn = localStorage.getItem('resumeOn') !== 'off';
let resumeLastSave = 0;
const resumeKey = (t) => t?.live ? null : (t?.path || t?.pageUrl || null);
function resumeLoad() {
  let all = {};
  try { all = JSON.parse(localStorage.getItem('resume') || '{}') || {}; } catch { /* start fresh */ }
  const cutoff = Date.now() - RESUME_DAYS * 864e5;
  for (const k of Object.keys(all)) if (!(all[k]?.at > cutoff)) delete all[k];
  return all;
}
function resumeStore(all) {
  const keys = Object.keys(all).sort((x, y) => all[y].at - all[x].at).slice(0, 50);
  localStorage.setItem('resume', JSON.stringify(Object.fromEntries(keys.map((k) => [k, all[k]]))));
}
function applyResume(t) {
  const key = resumeKey(t);
  if (!resumeOn || !key || t.start || t.resumeChecked) return;
  t.resumeChecked = true;
  const spot = resumeLoad()[key];
  if (spot?.pos > 30) { t.start = spot.pos; t.startDone = false; t.resumed = true; }
}
function saveResume(el, now = false) {
  const t = tracks[current], key = resumeKey(t);
  if (!resumeOn || !key || active.track !== t || el.readyState < 1 || !isFinite(el.duration) || el.duration < RESUME_MIN_LEN) return;
  if (!now && performance.now() - resumeLastSave < 5000) return;
  resumeLastSave = performance.now();
  const all = resumeLoad();
  if (el.currentTime < 30 || el.currentTime > el.duration - 90) delete all[key]; // barely started, or basically done
  else all[key] = { pos: Math.floor(el.currentTime), at: Date.now() };
  resumeStore(all);
}
function forgetResume(t) {
  const key = resumeKey(t);
  if (!key) return;
  const all = resumeLoad();
  delete all[key];
  resumeStore(all);
}
const resumeSeg = $('resumeSeg');
resumeSeg.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  resumeOn = b.dataset.v === 'on';
  localStorage.setItem('resumeOn', resumeOn ? 'on' : 'off');
  if (!resumeOn) localStorage.removeItem('resume'); // off means nothing is kept
  renderSeg(resumeSeg, resumeOn ? 'on' : 'off');
});
renderSeg(resumeSeg, resumeOn ? 'on' : 'off');
$('resumeClear').addEventListener('click', () => {
  localStorage.removeItem('resume');
  showToast('Saved spots cleared');
});
resumeStore(resumeLoad()); // drop anything older than 7 days right away
$('levelSeg').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setLevel(b.dataset.v === 'on'); });
renderSeg($('levelSeg'), levelOn ? 'on' : 'off');

// Clicking a video: pause/play (optional). The click waits a moment so a
// double-click (fullscreen) never pauses and restarts the video.
const clickPauseEl = $('clickPause');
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
clickPauseEl.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  clickPause = b.dataset.v === 'on';
  localStorage.setItem('clickPause', clickPause ? 'on' : 'off');
  renderSeg(clickPauseEl, clickPause ? 'on' : 'off');
});
renderSeg(clickPauseEl, clickPause ? 'on' : 'off');
els.eq.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  applyEq(b.dataset.v);
  renderSeg(els.eq, eqPreset);
});
renderSeg(els.eq, eqPreset);

els.autoVis.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  setAutoVis(b.dataset.v);
});

els.settingsBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  els.settings.classList.toggle('hidden');
  els.settingsBtn.classList.toggle('active', !els.settings.classList.contains('hidden'));
});
document.addEventListener('click', (e) => {
  if (!els.settings.classList.contains('hidden') && !els.settings.contains(e.target)) {
    els.settings.classList.add('hidden');
    els.settingsBtn.classList.remove('active');
  }
});

// ---------- Keyboard ----------
document.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' && e.target.type !== 'range') return;
  const k = e.key;
  if (k === ' ') { e.preventDefault(); togglePlay(); }
  else if (k === 'ArrowRight' && e.ctrlKey) { e.preventDefault(); next(); }
  else if (k === 'ArrowLeft' && e.ctrlKey) { e.preventDefault(); prev(); }
  else if (k === 'ArrowRight') { e.preventDefault(); seekBy(5); }
  else if (k === 'ArrowLeft') { e.preventDefault(); seekBy(-5); }
  else if (k === 'ArrowUp') { e.preventDefault(); setVolume(volume + 0.05); }
  else if (k === 'ArrowDown') { e.preventDefault(); setVolume(volume - 0.05); }
  else if (k === '>' || k === '<') stepSpeed(k === '>' ? 1 : -1);
  else if (k.toLowerCase() === 'm') toggleMute();
  else if (k.toLowerCase() === 'q') toggleQueue();
  else if (k.toLowerCase() === 'i') showNowCard(4000);
  else if (k.toLowerCase() === 's' && !e.ctrlKey) takeSnapshot();
  else if (k.toLowerCase() === 'p' && !e.ctrlKey) toggleMini();
  else if (k.toLowerCase() === 'c' && !e.ctrlKey) toggleSubs();
  else if (k.toLowerCase() === 'v' && !e.ctrlKey && !isVideo) { e.shiftKey ? prevVis() : nextVis(); }
  else if (k.toLowerCase() === 'f' || k === 'F11') { e.preventDefault(); toggleFullscreen(); }
  else if (k.toLowerCase() === 'o' && e.ctrlKey && e.shiftKey) { e.preventDefault(); openFolder(); }
  else if (k.toLowerCase() === 'o' && e.ctrlKey) { e.preventDefault(); els.fileInput.click(); }
  else if (k.toLowerCase() === 'l' && e.ctrlKey) { e.preventDefault(); openUrlBox(); }
  else if (k === '?') toggleKeys();
  else if (k === '[' || k === ']') jumpChapter(k === ']' ? 1 : -1);
  else if (k === 'Escape' && !$('keys').classList.contains('hidden')) toggleKeys(false);
  else if (k === 'Escape' && !els.settings.classList.contains('hidden')) els.settings.classList.add('hidden');
});

// ---------- Subtitles ----------
// Sources, in order: subtitle files beside the video (Movie.srt, Movie.en.srt,
// a Subs folder), text subtitles inside the file (MKV/MP4), and YouTube
// captions. Files beside the video show up on their own, like VLC; once you
// pick a language, videos with that language get it automatically.
const subsEl = $('subs'), subsRow = $('subsRow'), subsSel = $('subsSel');
let subsPref = localStorage.getItem('subsPref') || 'auto'; // 'off' | 'auto' | a language name
let subsCues = null;    // cues being shown, sorted by start
let subsShown = null;   // the text on screen right now
const sameLang = (a, b) => !!a && !!b && langName(a).toLowerCase() === langName(b).toLowerCase();

function parseTime(x) {
  const m = /(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/.exec(x);
  return m ? (+(m[1] || 0)) * 3600 + +m[2] * 60 + +m[3] + +m[4].padEnd(3, '0') / 1000 : NaN;
}
/** SRT and WebVTT into [{start, end, text}]. */
function parseSubs(text) {
  const cues = [];
  const blocks = String(text || '').replace(/\r/g, '').split(/\n{2,}/);
  for (const b of blocks) {
    const lines = b.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const [a, z] = lines[i].split('-->');
    const start = parseTime(a), end = parseTime(z);
    if (!isFinite(start) || !isFinite(end) || end - start < 0.05) continue; // YouTube's 10 ms filler cues
    const body = lines.slice(i + 1).join('\n')
      .replace(/<\d{1,2}:\d{2}[^>]*>/g, '')      // word timings in automatic captions
      .replace(/<[^>]+>/g, '')                  // <i>, <font>, <c> …
      .replace(/\{\\[^}]*\}/g, '')              // {\an8} styling
      .replace(/\\N/gi, '\n')
      .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
    if (body) cues.push({ start, end, text: body });
  }
  return cues.sort((x, y) => x.start - y.start);
}

/** Work out which subtitles a track has (once). */
async function prepareSubs(t) {
  if (!t || t.subsList) return;
  t.subsList = [];
  const list = [];
  if (t.path && VIDEO_EXT.test(t.filename || '') && window.driftwave?.findSubs) {
    const [files, probe] = await Promise.all([
      window.driftwave.findSubs(t.path).catch(() => []),
      window.driftwave.probeMedia ? window.driftwave.probeMedia(t.path).catch(() => null) : null,
    ]);
    t.chapters = probe?.chapters || [];
    for (const f of files || []) {
      const tag = f.tag || '';
      const lang = tag.split('.')[0] || '';
      const named = lang && langName(lang) !== lang ? langName(lang) : lang;
      const extra = tag.split('.').slice(1).join(' ');
      list.push({ kind: 'file', file: f.file, lang, side: true, label: [named || 'Subtitles', extra].filter(Boolean).join(' · ') + ' (file)' });
    }
    for (const st of probe?.subTracks || []) {
      list.push({ kind: 'embedded', file: t.path, index: st.index, lang: st.lang,
        label: trackLabel(st.title, st.lang, st.index) + (st.forced ? ' · forced' : '') });
    }
  }
  for (const c of t.subs || []) {
    list.push({ kind: 'url', url: c.url, lang: c.lang, label: `${langName(c.lang) || c.lang}${c.title && !/^\s*$/.test(c.title) && langName(c.lang) !== c.title ? ` · ${c.title}` : ''}${c.auto ? ' (auto)' : ''}` });
  }
  t.subsList = list;
  if (t.subIdx === undefined) {
    let pick = -1;
    if (subsPref !== 'off') {
      if (subsPref !== 'auto') pick = list.findIndex((x) => sameLang(x.lang, subsPref) && !/forced/.test(x.label));
      if (pick < 0) pick = list.findIndex((x) => x.side);
    }
    t.subIdx = pick;
  }
  if (tracks[current] === t) { refreshSubsUi(); if (t.subIdx >= 0) chooseSub(t, t.subIdx, false); }
}

function refreshSubsUi() {
  const t = tracks[current];
  const list = t?.subsList || [];
  subsRow.classList.toggle('hidden', !list.length);
  if (!list.length) return;
  const opts = [['-1', 'Off'], ...list.map((x, i) => [String(i), x.label])];
  subsSel.replaceChildren(...opts.map(([v, txt]) => { const o = document.createElement('option'); o.value = v; o.textContent = txt; return o; }));
  subsSel.value = String(t.subIdx ?? -1);
}

async function chooseSub(t, i, remember = true) {
  t.subIdx = i;
  if (remember) {
    subsPref = i < 0 ? 'off' : (langName(t.subsList[i].lang) || 'auto');
    localStorage.setItem('subsPref', subsPref);
  }
  if (tracks[current] === t) { subsCues = null; showSubText(''); refreshSubsUi(); }
  if (i < 0) return;
  const src = t.subsList[i];
  if (!src.cues) {
    if (remember) showToast('Loading subtitles…', 4000);
    const { kind, file, index, url } = src;
    const r = await window.driftwave.readSubs({ kind, file, index, url });
    src.cues = r?.ok ? parseSubs(r.text) : [];
    if (!r?.ok || !src.cues.length) {
      src.cues = null;
      if (tracks[current] === t && t.subIdx === i) showToast(`Couldn't load subtitles${r?.error ? `: ${r.error}` : ''}`, 3000);
      return;
    }
    if (remember && tracks[current] === t && t.subIdx === i) showToast(`Subtitles: ${src.label}`);
  }
  if (tracks[current] === t && t.subIdx === i) subsCues = src.cues;
}
subsSel.addEventListener('change', () => { const t = tracks[current]; if (t) chooseSub(t, +subsSel.value); });

/** C: subtitles on/off. */
function toggleSubs() {
  const t = tracks[current];
  const list = t?.subsList || [];
  if (!list.length) return showToast('No subtitles for this one');
  if (t.subIdx >= 0) { chooseSub(t, -1); showToast('Subtitles off'); return; }
  let i = subsPref !== 'off' && subsPref !== 'auto' ? list.findIndex((x) => sameLang(x.lang, subsPref)) : -1;
  if (i < 0) i = Math.max(0, list.findIndex((x) => x.side));
  chooseSub(t, i);
}

function showSubText(text) {
  if (text === subsShown) return;
  subsShown = text;
  subsEl.replaceChildren(...(text ? text.split('\n').flatMap((line, k) => {
    const sp = document.createElement('span');
    sp.textContent = line;
    return k ? [document.createElement('br'), sp] : [sp];
  }) : []));
  subsEl.classList.toggle('on', !!text);
}
/** Called every frame: show whichever cue matches the current moment. */
function renderSubs() {
  if (!subsCues || !isVideo) return showSubText('');
  const now = audio.currentTime;
  let lo = 0, hi = subsCues.length - 1, at = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (subsCues[mid].start <= now) { at = mid; lo = mid + 1; } else hi = mid - 1; }
  const on = [];
  for (let k = at; k >= 0 && k > at - 8; k--) if (subsCues[k].end > now) on.unshift(subsCues[k].text);
  showSubText(on.join('\n'));
}

// ---------- Sleep timer ----------
// Fades out and stops after this song or after a while. Not remembered between runs.
const sleepSeg = $('sleepSeg'), sleepLeft = $('sleepLeft');
let sleepMode = 'off', sleepAt = 0, sleepTimer = null;
function setSleep(v, quiet = false) {
  clearTimeout(sleepTimer);
  sleepTimer = null;
  sleepMode = v;
  sleepAt = +v > 0 ? Date.now() + v * 60000 : 0;
  if (sleepAt) sleepTimer = setTimeout(fallAsleep, v * 60000);
  renderSeg(sleepSeg, v);
  showSleepLeft();
  if (!quiet) showToast(v === 'off' ? 'Sleep timer off' : v === 'song' ? 'Stopping after this song' : `Stopping in ${v >= 60 ? `${v / 60} h` : `${v} min`}`);
}
function showSleepLeft() {
  sleepLeft.textContent = sleepAt ? `· ${Math.max(1, Math.ceil((sleepAt - Date.now()) / 60000))} min left` : sleepMode === 'song' ? '· after this song' : '';
}
setInterval(showSleepLeft, 15000);
function fallAsleep() {
  setSleep('off', true);
  if (audio.paused || !master) return;
  // Fade out over 8 seconds, stop, then put the volume back for next time.
  const g = master.gain, now = ctx.currentTime;
  g.cancelScheduledValues(now);
  g.setValueAtTime(g.value, now);
  g.linearRampToValueAtTime(0.0001, now + 8);
  setTimeout(() => {
    pause();
    g.cancelScheduledValues(ctx.currentTime);
    g.setValueAtTime(volume, ctx.currentTime + 0.05);
    showToast('Sleep timer: stopped', 3000);
  }, 8100);
}
sleepSeg.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setSleep(b.dataset.v); });
renderSeg(sleepSeg, 'off');

// ---------- Snapshot (S) ----------
// Saves what's on screen as a PNG in Pictures\Driftwave: the video frame at
// full resolution, or the visualizer as it looks right now.
const snapBtn = $('snapBtn'), flash = $('flash');
const toPng = (c) => new Promise((resolve) => { try { c.toBlob((b) => resolve(b), 'image/png'); } catch { resolve(null); } });
let snapping = false;
async function takeSnapshot() {
  if (current === -1 || snapping || !window.driftwave?.saveSnapshot) return;
  snapping = true;
  const t = tracks[current];
  const title = `${t.tags?.artist ? `${t.tags.artist} - ` : ''}${t.name}`;
  try {
    let blob = null;
    if (isVideo) {
      const v = companionFor && companion.videoWidth ? companion : audio;
      if (v.videoWidth) {
        const c = document.createElement('canvas');
        c.width = v.videoWidth; c.height = v.videoHeight;
        c.getContext('2d').drawImage(v, 0, 0);
        blob = await toPng(c); // null if the site doesn't allow reading its picture
      }
    } else if (!VIS[visIndex].external) {
      const c = document.createElement('canvas');
      c.width = els.canvas.width; c.height = els.canvas.height;
      const x = c.getContext('2d');
      x.fillStyle = '#0b0b12';
      x.fillRect(0, 0, c.width, c.height);
      x.drawImage(els.canvas, 0, 0);
      blob = await toPng(c);
    }
    let r;
    if (blob) r = await window.driftwave.saveSnapshot(await blob.arrayBuffer(), title);
    else {
      // Milkdrop, or video we can't read directly: capture that part of the window.
      document.body.classList.add('snapping');
      await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
      const b = els.stage.getBoundingClientRect();
      r = await window.driftwave.captureSnapshot({ x: b.left, y: b.top, width: b.width, height: b.height }, title);
      document.body.classList.remove('snapping');
    }
    flash.classList.remove('go'); void flash.offsetWidth; flash.classList.add('go');
    showToast(r?.ok ? 'Snapshot saved to Pictures › Driftwave' : `Couldn't save the snapshot${r?.error ? `: ${r.error}` : ''}`, 2200);
  } finally {
    document.body.classList.remove('snapping');
    snapping = false;
  }
}
snapBtn.addEventListener('click', takeSnapshot);

// ---------- Mini player (P) ----------
// A small window that stays on top; the controls appear when you move the mouse.
const miniBtn = $('miniBtn');
let miniOn = false;
async function toggleMini() {
  if (!window.driftwave?.setMini) return;
  if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
  miniOn = await window.driftwave.setMini(!miniOn);
  document.body.classList.toggle('mini', miniOn);
  miniBtn.title = miniOn ? 'Back to the full player (P)' : 'Mini player, stays on top (P)';
  els.settings.classList.add('hidden');
  els.settingsBtn.classList.remove('active');
  wake();
  setTimeout(resizeCanvas, 60);
}
miniBtn.addEventListener('click', toggleMini);

// ---------- Playlist links ----------
// Each video in a playlist joins Up next straight away; its stream is only
// looked up when it's about to play (stream links expire after a few hours).
const LINK_TTL = 4 * 3600e3;
function linkFields(res, link) {
  return {
    url: res.url, videoUrl: res.videoUrl || null, fallbackUrl: res.fallbackUrl || null, safeUrl: res.safeUrl || null,
    stream: true, live: res.live, pageUrl: res.pageUrl || link, start: res.start || 0, subs: res.subs || [],
    resolvedAt: Date.now(),
  };
}
function resolveLater(t) {
  if (!t.resolving) {
    t.resolving = window.driftwave.resolveUrl(t.pageUrl).then((res) => {
      t.resolving = null;
      if (!res?.ok || res.playlist) { t.failed = res?.error || 'not a single video'; return false; }
      Object.assign(t, linkFields(res, t.pageUrl), { pending: false, triedFallback: false, triedSafe: false, triedCache: false, retries: 0, playedOk: false });
      if (res.title) { t.name = res.title; t.filename = res.title; }
      delete t.subsList; delete t.subIdx;
      renderQueue();
      return true;
    });
  }
  return t.resolving;
}
/** Play a playlist entry: look it up first, then start it. */
function playPending(i, autoplay) {
  const t = tracks[i];
  ensureAudioGraph();
  cancelFade();
  decks.forEach(unloadDeck);
  setCompanion(null);
  current = i;
  setVideoMode(false);
  renderQueue();
  updateNowPlaying();
  updatePlayButton();
  updateDownloadButton();
  els.subtitle.textContent = 'Finding the stream…';
  resolveLater(t).then((ok) => {
    if (tracks[current] !== t) return;
    if (ok) return playIndex(current, autoplay);
    els.subtitle.textContent = `Can't play this one (${t.failed}), skipping…`;
    setTimeout(() => { if (tracks[current] === t && current < tracks.length - 1) next(); }, 2000);
  });
}
/** While one plays, quietly look up the next playlist entry. */
function prefetchNext() {
  const n = tracks[nextIndex()];
  if (n?.pending && !n.resolving) setTimeout(() => { if (tracks[current + 1] === n && n.pending) resolveLater(n); }, 4000);
}

// ---------- Chapters ([ and ]) ----------
// Chapters come from the file itself (MP4/MKV chapter marks), so they work for local videos.
function jumpChapter(dir) {
  if (current < 0 || !isFinite(audio.duration)) return;
  const ch = tracks[current]?.chapters || [];
  if (!ch.length) return showToast('No chapters in this file');
  const now = audio.currentTime;
  let at, label;
  if (dir > 0) {
    at = ch.findIndex((c) => c.start > now + 0.5);
    if (at < 0) return showToast('Last chapter');
    label = ch[at].title || `Chapter ${at + 1}`;
  } else {
    at = -1;
    for (let i = ch.length - 1; i >= 0; i--) if (ch[i].start < now - 2) { at = i; break; }
    label = at < 0 ? 'Start' : (ch[at].title || `Chapter ${at + 1}`);
  }
  if (fadeTimer) cancelFade();
  audio.currentTime = at < 0 ? 0 : ch[at].start;
  showToast(label);
}

// ---------- Shortcut sheet (?) ----------
function toggleKeys(force) {
  const k = $('keys');
  k.classList.toggle('hidden', !(force ?? k.classList.contains('hidden')));
}
$('keys').addEventListener('click', () => toggleKeys(false));

// ---------- Media keys & the Windows media overlay ----------
// Keyboard/headset media keys and the Windows volume flyout talk to this.
function updateMediaSession() {
  if (!('mediaSession' in navigator) || current === -1) return;
  const t = tracks[current];
  navigator.mediaSession.metadata = new MediaMetadata({
    title: t.name,
    artist: t.tags?.artist || '',
    album: t.tags?.album || '',
    artwork: t.tags?.picture ? [{ src: t.tags.picture, sizes: '512x512' }] : [{ src: 'assets/icon.png', sizes: '256x256', type: 'image/png' }],
  });
}
if ('mediaSession' in navigator) {
  const ms = navigator.mediaSession;
  const on = (action, fn) => { try { ms.setActionHandler(action, fn); } catch { /* unsupported */ } };
  on('play', play);
  on('pause', pause);
  on('stop', () => { pause(); audio.currentTime = 0; });
  on('nexttrack', next);
  on('previoustrack', prev);
  on('seekforward', (d) => seekBy(d.seekOffset || 10));
  on('seekbackward', (d) => seekBy(-(d.seekOffset || 10)));
  on('seekto', (d) => { if (isFinite(audio.duration)) { if (fadeTimer) cancelFade(); audio.currentTime = d.seekTime; } });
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

// ---------- Visualizers ----------
const g = els.canvas.getContext('2d');
const VIS = window.VISUALIZERS;
const snapshot = window.createAudioSnapshot();
// Remember the visual by name, so adding or reordering visuals keeps your pick.
let visIndex = Math.max(0, VIS.findIndex((v) => v.name === localStorage.getItem('visName')));
let toastTimer = null;

function resizeCanvas() {
  const dpr = window.devicePixelRatio || 1;
  const r = els.canvas.getBoundingClientRect();
  // Hidden (e.g. while a video plays): keep the old size instead of shrinking to 1×1.
  if (r.width < 2 || r.height < 2) return;
  const w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
  if (w === els.canvas.width && h === els.canvas.height) return;
  els.canvas.width = Math.max(1, Math.round(r.width * dpr));
  els.canvas.height = Math.max(1, Math.round(r.height * dpr));
  VIS[visIndex].reset?.();
}
window.addEventListener('resize', resizeCanvas);
// Also catches the visuals coming back after a video, fullscreen, etc.
new ResizeObserver(() => resizeCanvas()).observe(els.canvas);
resizeCanvas();
// If the graphics driver resets, the canvas comes back blank: start the visual fresh.
els.canvas.addEventListener('contextrestored', () => VIS[visIndex].reset?.());

function showToast(text, ms = 1400) {
  els.visName.textContent = text;
  els.visName.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.visName.classList.remove('show'), ms);
}

function setVis(i) {
  visIndex = (i + VIS.length) % VIS.length;
  localStorage.setItem('visName', VIS[visIndex].name);
  g.globalCompositeOperation = 'source-over';
  g.globalAlpha = 1;
  g.clearRect(0, 0, els.canvas.width, els.canvas.height);
  VIS[visIndex].reset?.();
  const n = rotation().length;
  const pos = rotation().indexOf(visIndex);
  showToast(`${VIS[visIndex].name}  ·  ${pos >= 0 ? pos + 1 : '–'}/${n}`);
  if (autoVis !== 'off' && autoVis !== 'song') restartAutoTimer();
}

// ---------- Rotation (favourites) and auto-switch ----------
// Modes you switch off are skipped by V / Shift+V and by auto-switch.
let visOff = new Set(JSON.parse(localStorage.getItem('visOff') || '[]'));
const rotation = () => {
  const on = VIS.map((v, i) => i).filter((i) => !visOff.has(VIS[i].name));
  return on.length ? on : VIS.map((v, i) => i);
};
function stepVis(dir) {
  const r = rotation();
  const pos = r.indexOf(visIndex);
  if (pos === -1) return setVis(dir > 0 ? (r.find((i) => i > visIndex) ?? r[0]) : ([...r].reverse().find((i) => i < visIndex) ?? r[r.length - 1]));
  setVis(r[(pos + dir + r.length) % r.length]);
}
const nextVis = () => stepVis(1);
const prevVis = () => stepVis(-1);
function randomVis() {
  const r = rotation().filter((i) => i !== visIndex);
  if (r.length) setVis(r[Math.floor(Math.random() * r.length)]);
}
// The rotation chips fold away (closed by default) to keep ⚙ short.
const visFold = $('visFold');
function foldChips(open) {
  els.visChips.classList.toggle('hidden', !open);
  els.visAll.classList.toggle('hidden', !open);
  visFold.setAttribute('aria-expanded', String(open));
  localStorage.setItem('visFold', open ? 'open' : 'closed');
}
visFold.addEventListener('click', () => foldChips(els.visChips.classList.contains('hidden')));
foldChips(localStorage.getItem('visFold') === 'open');
function renderChips() {
  $('visCount').textContent = `· ${VIS.filter((v) => !visOff.has(v.name)).length || VIS.length} of ${VIS.length}`;
  els.visChips.replaceChildren(...VIS.map((v) => {
    const b = document.createElement('button');
    b.textContent = v.name;
    b.classList.toggle('on', !visOff.has(v.name));
    b.addEventListener('click', () => {
      if (visOff.has(v.name)) visOff.delete(v.name); else visOff.add(v.name);
      localStorage.setItem('visOff', JSON.stringify([...visOff]));
      renderChips();
    });
    return b;
  }));
}
els.visAll.addEventListener('click', () => {
  visOff = visOff.size ? new Set() : new Set(VIS.map((v) => v.name).filter((n, i) => i !== visIndex));
  localStorage.setItem('visOff', JSON.stringify([...visOff]));
  renderChips();
});
renderChips();

let autoVis = localStorage.getItem('autoVis') || 'off';
let autoTimer = null;
function restartAutoTimer() {
  clearInterval(autoTimer);
  autoTimer = null;
  const secs = +autoVis;
  if (secs > 0) autoTimer = setInterval(() => { if (!audio.paused && !isVideo) randomVis(); }, secs * 1000);
}
function setAutoVis(v) {
  autoVis = v;
  localStorage.setItem('autoVis', v);
  renderSeg(els.autoVis, v);
  restartAutoTimer();
}
els.visBtn.addEventListener('click', nextVis);

// Double-click the visuals for fullscreen. (Modes switch with V / Shift+V or the ✦ button.)
els.canvas.addEventListener('dblclick', toggleFullscreen);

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

// ---------- Milkdrop ----------
// Milkdrop presets need eval, which the player's own page never allows, so they
// run in a sandboxed frame of their own (src/milkdrop/). It is only created the
// first time you pick Milkdrop, and only draws while it's showing.
let milkdropFrame = null;
function showMilkdrop(on) {
  if (on && !milkdropFrame) {
    milkdropFrame = document.createElement('iframe');
    milkdropFrame.id = 'milkdrop';
    milkdropFrame.setAttribute('sandbox', 'allow-scripts');
    milkdropFrame.setAttribute('aria-hidden', 'true');
    milkdropFrame.tabIndex = -1;
    milkdropFrame.src = 'milkdrop/index.html';
    // A sandboxed frame can't load files itself, so hand it the code once.
    milkdropFrame.addEventListener('load', async () => {
      try {
        const files = ['butterchurn.min.js', 'butterchurnPresets.min.js', 'butterchurnPresetsExtra.min.js',
          'butterchurnPresetsExtra2.min.js', 'butterchurnPresetsMD1.min.js', 'milkdrop.js'];
        const code = await Promise.all(files.map((f) => fetch(`milkdrop/${f}`).then((r) => r.text())));
        milkdropSend({ code });
      } catch (err) { console.warn('Milkdrop failed to load:', err); }
    }, { once: true });
    els.canvas.after(milkdropFrame);
  }
  if (milkdropFrame) milkdropFrame.hidden = !on;
}
function milkdropSend(msg) {
  milkdropFrame?.contentWindow?.postMessage(msg, '*');
}

// ---------- Render loop ----------
let lastT = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = (now - lastT) / 1000;
  lastT = now;
  const W = els.canvas.width, H = els.canvas.height;
  renderSubs();
  const idle = !analyser || current === -1 || isVideo;
  showMilkdrop(!idle && !!VIS[visIndex].external);
  if (idle) { g.clearRect(0, 0, W, H); return; }
  const a = snapshot(analyser, now / 1000, dt);
  if (VIS[visIndex].external) milkdropSend({ wave: a.wave, w: W, h: H });
  // Start every frame from a clean drawing state, and never let one bad frame
  // freeze the visuals: reset the visualizer and carry on.
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-over';
  try {
    VIS[visIndex].draw(g, W, H, a);
  } catch (err) {
    console.warn('Visualizer error, restarting it:', err);
    VIS[visIndex].reset?.();
  }
}
requestAnimationFrame(frame);

// ---------- Updates (in ⚙) ----------
// Driftwave only looks for a new version when you press the button.
const upd = { app: $('appVer'), yt: $('ytVer'), check: $('checkUpd'), ytBtn: $('ytUpd'), status: $('updStatus') };
let updReady = false;
async function refreshUpdateInfo() {
  if (!window.driftwave?.updateInfo) return;
  const i = await window.driftwave.updateInfo();
  upd.app.textContent = `v${i.version}`;
  upd.yt.textContent = i.ytVersion ? i.ytVersion : '(downloads on first link)';
}
els.settingsBtn.addEventListener('click', () => { if (!updReady) { updReady = true; refreshUpdateInfo(); } });
upd.check.addEventListener('click', async () => {
  if (upd.check.classList.contains('go')) {
    upd.check.disabled = true;
    const r = await window.driftwave.installUpdate();
    if (!r.ok) { upd.status.textContent = r.error; upd.check.disabled = false; }
    return;
  }
  upd.check.disabled = true;
  upd.status.textContent = 'Checking…';
  const r = await window.driftwave.checkUpdate();
  upd.check.disabled = false;
  if (!r.ok) { upd.status.textContent = `Couldn't check: ${r.error}`; return; }
  if (r.available) {
    upd.status.textContent = `${r.latest} is out.`;
    upd.check.textContent = r.canInstall ? `Install ${r.latest}` : 'Open download page';
    upd.check.classList.add('go');
  } else {
    upd.status.textContent = r.note || "You're on the latest version.";
  }
});
upd.ytBtn.addEventListener('click', async () => {
  upd.ytBtn.disabled = true;
  upd.status.textContent = 'Updating yt-dlp…';
  const r = await window.driftwave.updateYtDlp();
  upd.ytBtn.disabled = false;
  upd.status.textContent = r.ok ? `yt-dlp is up to date (${r.ytVersion}).` : `Couldn't update yt-dlp: ${r.error}`;
  if (r.ok) upd.yt.textContent = r.ytVersion;
});
window.driftwave?.onUpdateStatus?.((text) => { upd.status.textContent = text; });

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
  if (res.playlist) {
    addTracks(res.entries.map((e, i) => ({
      file: null, filename: e.title || `Track ${i + 1}`, name: e.title || `Track ${i + 1}`, url: null,
      stream: true, pending: true, pageUrl: e.url,
    })), true);
    showToast(`Added ${res.entries.length} from “${res.title}”`, 2500);
  } else {
    addTracks([{ file: null, filename: res.title, name: res.title, ...linkFields(res, link) }], true);
  }
  els.urlInput.value = '';
  closeUrlBox();
});

// Restore the auto-switch setting.
setAutoVis(autoVis);

// ---------- Download (only while a link is playing) ----------
const dl = {
  btn: $('dlBtn'), menu: $('dlMenu'), dir: $('dlDir'), status: $('dlStatus'),
  busy: false, lastFile: null,
};
function updateDownloadButton() {
  const t = tracks[current];
  const can = !!(t && t.pageUrl && !t.live);
  dl.btn.classList.toggle('hidden', !can && !dl.busy);
  if (!can && !dl.busy) dl.menu.classList.add('hidden');
}
dl.btn.addEventListener('click', async (e) => {
  e.stopPropagation();
  dl.menu.classList.toggle('hidden');
  if (!dl.menu.classList.contains('hidden')) showAudioOpts(false);
  if (!dl.menu.classList.contains('hidden')) dl.dir.textContent = `Saves to ${await window.driftwave.downloadDir()}`;
});
document.addEventListener('click', (e) => {
  if (!dl.menu.classList.contains('hidden') && !dl.menu.contains(e.target) && e.target !== dl.btn) dl.menu.classList.add('hidden');
});
$('dlChange').addEventListener('click', async () => {
  dl.dir.textContent = `Saves to ${await window.driftwave.chooseDownloadDir()}`;
});
$('dlTerms').addEventListener('click', (e) => {
  e.preventDefault();
  dl.status.classList.remove('error');
  dl.status.textContent = "Many sites' terms don't allow downloading, and most music and video is copyrighted. Save your own content, public-domain or Creative Commons material, or things you otherwise have permission to keep.";
});
// "Save audio" opens a choice of MP3 (first) or M4A.
const dlAudio = $('dlAudio'), dlAudioOpts = $('dlAudioOpts');
function showAudioOpts(on) {
  dlAudioOpts.classList.toggle('hidden', !on);
  dlAudio.setAttribute('aria-expanded', String(on));
}
dlAudio.addEventListener('click', () => showAudioOpts(dlAudioOpts.classList.contains('hidden')));
for (const b of dl.menu.querySelectorAll('.dl-opt')) {
  b.addEventListener('click', async () => {
    const t = tracks[current];
    if (!t?.pageUrl || dl.busy) return;
    dl.busy = true;
    dl.btn.classList.add('busy');
    dl.btn.style.setProperty('--p', 0);
    dl.menu.querySelectorAll('.dl-opt').forEach((x) => (x.disabled = true));
    dl.status.classList.remove('error');
    dl.status.textContent = 'Starting…';
    await window.driftwave.download(t.pageUrl, b.dataset.mode);
    dl.busy = false;
    dl.btn.classList.remove('busy');
    dl.menu.querySelectorAll('.dl-opt').forEach((x) => (x.disabled = false));
    updateDownloadButton();
  });
}
window.driftwave?.onDownloadStatus((m) => {
  if (m.state === 'progress') {
    dl.status.textContent = `Saving… ${Math.round(m.pct)}%`;
    dl.btn.title = `Saving… ${Math.round(m.pct)}%`;
    dl.btn.style.setProperty('--p', Math.max(0, Math.min(100, m.pct)));
  } else if (m.state === 'status') {
    dl.status.textContent = m.text;
  } else if (m.state === 'done') {
    dl.lastFile = m.file;
    dl.btn.title = 'Save this link';
    dl.status.replaceChildren('Saved. ');
    const show = document.createElement('button');
    show.className = 'link';
    show.textContent = 'Show in folder';
    show.addEventListener('click', () => window.driftwave.showFile(dl.lastFile));
    dl.status.append(show);
    dl.menu.classList.remove('hidden');
  } else if (m.state === 'error') {
    dl.btn.title = 'Save this link';
    dl.status.textContent = `Couldn't save: ${m.error}`;
    dl.status.classList.add('error');
    dl.menu.classList.remove('hidden');
  }
});
updateDownloadButton();
