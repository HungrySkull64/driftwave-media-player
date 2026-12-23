// Media: quality note, language picker, silent-video sound, companion video, crossfade and helpers.
'use strict';
// Classic script: shares the global scope with the other files in src/app (loaded in order by index.html).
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

/** Say so when this link plays below what it should. */
function lowNote(t) {
  if (t.url && t.url === t.safeUrl && !(t.safeRes && t.safeRes >= t.res)) return `Backup stream, lower quality${t.safeRes ? ` (${t.safeRes}p)` : ''}`;
  if (t.limited) return `YouTube only gave ${t.res ? `${t.res}p` : 'a low quality'} this time`;
  return null;
}

/** Points a deck at a track, using hls.js for HLS (.m3u8) streams. */
function loadDeck(d, t, pos = 0) {
  if (d === active) holdPicture();
  if (d.hls) { d.hls.destroy(); d.hls = null; }
  setQuality(d, lowNote(t), true);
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
  if (remote && (t.hlsUrls?.includes(t.url) || /\.m3u8(\?|$)|\/hls_(playlist|variant)\//i.test(t.url)) && window.Hls?.isSupported()) {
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
      const base = (s) => String(s || '').split(/[-_]/)[0].toLowerCase();
      const dub = (a) => /dubbed|\bdub\b|descriptive/i.test(label(a));
      const orig = base(t.origLang);
      // Marked original, then the video's own language, then the default (never a dub).
      let i = list.findIndex((a) => /original/i.test(label(a)));
      if (i < 0 && orig) i = list.findIndex((a) => base(a.lang) === orig && !dub(a));
      if (i < 0) i = list.findIndex((a) => a.default && !dub(a));
      if (i < 0) i = list.findIndex((a) => !dub(a));
      if (i >= 0 && d.hls.audioTrack !== i) d.hls.audioTrack = i;
      if (d === active) refreshLang();
    });
    // Start at the sharpest picture (up to 1080p, or what the screen shows) and show a note while it's lower.
    const lines = (l) => Math.min(l?.width || Infinity, l?.height || 0); // the shorter side: vertical videos count the same
    const topLevel = () => {
      let best = -1;
      const most = (t.maxRes || 1080) * 1.05;
      (d.hls?.levels || []).forEach((l, i) => { if (lines(l) <= most && (best < 0 || lines(l) >= lines(d.hls.levels[best]))) best = i; });
      return best;
    };
    d.hls.on(Hls.Events.MANIFEST_PARSED, () => {
      const top = topLevel();
      if (!t.live && top >= 0) { d.hls.startLevel = top; d.hls.autoLevelCapping = top; }
    });
    d.hls.on(Hls.Events.LEVEL_SWITCHED, (_e, data) => {
      const top = topLevel();
      const h = lines(d.hls?.levels?.[data.level]);
      const topH = lines(d.hls?.levels?.[top]);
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
    if (p?.ok && !p.hasVideo) t.noPicture = true;
    if (pictureOnly && !p?.hasVideo) { els.subtitle.textContent = ''; setVideoMode(false); updateNowPlaying(); return; } // just a sound file
    if (!p?.ok || (!p.hasVideo && !p.hasAudio)) {
      els.subtitle.textContent = `Can't play this file (${p?.error || 'unknown format'}), skipping…`;
      pictureFailed();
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
  s.src = URL.createObjectURL(ms);
  s.off = new AbortController(); // drops this stream's listeners when it's done
  d.el.src = s.src;
  ms.addEventListener('sourceopen', () => {
    if (d.sound !== s) return;
    if (isFinite(t.soundDuration)) ms.duration = t.soundDuration;
    const mime = t.convert === 'full' ? `video/mp4; codecs="avc1.640033${t.convertAudio ? ',mp4a.40.2' : ''}"` : SOUND_MIME;
    try { s.sb = ms.addSourceBuffer(mime); } catch (e) { els.subtitle.textContent = `Can't convert: ${e.message}`; return; }
    s.sb.addEventListener('updateend', () => pumpSound(s));
    startSound(s, pos);
    if (pos > 0) d.el.currentTime = pos;
  }, { once: true });
  d.el.addEventListener('seeking', () => onSoundSeek(s), { signal: s.off.signal });
  d.el.addEventListener('timeupdate', () => flowSound(s), { signal: s.off.signal });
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
  s.off.abort();
  s.queue = [];
  URL.revokeObjectURL(s.src);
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
        if (s.d === active) { pictureFailed(); setTimeout(() => { if (current < tracks.length - 1) next(); }, 2500); }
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
    holdPicture();
    companionFor = t;
    companion.src = t.videoUrl;
    document.body.classList.add('has-companion');
  } else if (companionFor) {
    holdPicture();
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
  if (!companion.seeking && Math.abs(companion.currentTime - audio.currentTime) > 0.3) companion.currentTime = audio.currentTime;
}
setInterval(syncCompanion, 250);
// The sound keeps playing while the picture stream hangs: after 10 seconds of
// that, switch to a stream that follows the connection's speed.
let picStuckSince = 0;
setInterval(() => {
  const stuck = companionFor && !document.hidden && !audio.paused && audio.readyState >= 3 && companion.readyState < 3;
  if (!stuck) { picStuckSince = 0; return; }
  picStuckSince ||= performance.now();
  if (performance.now() - picStuckSince > 10000) { picStuckSince = 0; pictureStreamFailed(companionFor); }
}, 1000);
/** The separate picture won't play: use the next stream, which has picture and sound together. */
function pictureStreamFailed(t) {
  if (t !== tracks[current] || t.lookingAgain || !((t.fallbackUrl && !t.triedFallback) || (t.safeUrl && !t.triedSafe))) return;
  t.retries = 2; // the same streams again won't help
  audio.dispatchEvent(new Event('error'));
}
companion.addEventListener('loadedmetadata', () => {
  if (companionFor) { setVideoMode(companion.videoWidth > 0); updateNowPlaying(); syncCompanion(); }
});
// The picture stream of a link can drop too (e.g. after skipping ahead):
// reload it, and syncCompanion() puts it back at the right moment.
companion.addEventListener('error', () => {
  const t = companionFor;
  if (!t || !t.videoUrl) return;
  t.picRetries = (t.picRetries || 0) + 1;
  if (t.picRetries > 3) return pictureStreamFailed(t);
  // Too early (see readyAt in main/streams.js): try again when it opens.
  const wait = Math.max(300, (t.readyAt || 0) - Date.now() + 500);
  setTimeout(() => { if (companionFor === t) { companion.src = t.videoUrl; } }, wait);
});
companion.addEventListener('dblclick', videoDblClick);
companion.addEventListener('click', videoClick);

// ---------- From one video to the next ----------
// A new video needs a moment before it has a picture. Until then the last frame
// of the old one stays up, so the visualizer (or a black gap) never shows between
// two videos.
const heldFrame = $('heldFrame');
let holding = false;   // waiting for the next picture
let holdSince = 0, holdReady = 0;
const pictureEl = () => (companionFor ? companion : audio);
const hasFrame = (el) => el.readyState >= 2 && el.videoWidth > 0;

/** Will this one have a picture? Used before it has loaded, so it's a best guess. */
function expectsVideo(t) {
  if (!t || t.noPicture) return false;
  if (t.videoUrl || VIDEO_EXT.test(t.filename || '')) return true;
  return !!t.stream && hasVideo; // a link after a video is most likely a video too
}

/** Call before changing what plays: keeps the current frame on screen. */
function holdPicture() {
  if (!isVideo) return;
  holdSince = performance.now();
  holdReady = 0;
  if (holding) return; // skipping quickly: the frame that's up stays up
  holding = true;
  const el = pictureEl();
  if (hasFrame(el)) {
    heldFrame.width = el.videoWidth;
    heldFrame.height = el.videoHeight;
    heldFrame.getContext('2d').drawImage(el, 0, 0);
    heldFrame.hidden = false;
  }
  requestAnimationFrame(watchHold);
}
function releasePicture() {
  holding = false;
  heldFrame.hidden = true;
  heldFrame.classList.remove('stale');
  heldFrame.width = heldFrame.height = 1; // give the memory back
}
function watchHold() {
  if (!holding) return;
  const el = pictureEl();
  // A few frames' grace, so the new picture is really on screen by then.
  holdReady = hasFrame(el) && !el.seeking ? holdReady + 1 : 0;
  if (holdReady > 3) return releasePicture();
  const waited = performance.now() - holdSince;
  if (waited > 800) heldFrame.classList.add('stale');
  // Sound is playing but the picture never came: show the visualizer after all.
  if (waited > 8000 && !audio.paused && audio.currentTime > 3) { releasePicture(); setVideoMode(false); return; }
  requestAnimationFrame(watchHold);
}
/** This one can't be played. If another follows, stay dark until it starts. */
function pictureFailed() {
  if (current >= tracks.length - 1) setVideoMode(false);
}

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

// Watch for the end of the song (also while minimized). Near the end it checks
// every 20 ms so the next song starts on time; the rest of the song it sleeps
// longer, which keeps the player idle and light.
/** Seconds until the next check. */
function checkTransition() {
  if (current < 0 || fadeTimer || audio.paused || seeking || sleepMode === 'song' || repeat === 'one') return 0.25;
  const t = tracks[current];
  if (!blendable(t)) return 0.5;
  const nextT = tracks[nextIndex()];
  if (!blendable(nextT)) return 0.25;
  const d = audio.duration;
  if (!isFinite(d) || d < 1) return 0.25;
  // At faster speeds the song runs out sooner: measure the time left in real seconds.
  const left = (d - audio.currentTime) / (audio.playbackRate || 1);
  const fade = Math.min(crossfade, d / 3);
  if (fade > 0 ? left <= fade : left <= 0.04) { advance(fade); return 0.02; }
  // Wake up a little before the moment, then watch closely.
  return Math.max(0.02, Math.min(0.25, (left - fade - 0.3) / 2));
}
function watchEnd() {
  let wait = 0.25;
  try { wait = checkTransition(); } finally { setTimeout(watchEnd, wait * 1000); }
}
setTimeout(watchEnd, 250);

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

