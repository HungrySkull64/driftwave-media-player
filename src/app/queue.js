// Queue, tags, playback, now-playing card and deck events.
'use strict';
// Classic script: shares the global scope with the other files in src/app (loaded in order by index.html).
// ---------- Tags (title, artist, album, cover) ----------
// A few files at a time, and the list is redrawn at most five times a second, so
// adding a folder with thousands of songs doesn't freeze the player.
const tagQueue = [];
let tagReaders = 0, tagRender = null;
function loadTags(t) {
  if (t.tags !== undefined || !t.path || !window.driftwave?.readTags) return;
  t.tags = null;
  tagQueue.push(t);
  if (tagReaders < 4) readTagQueue();
}
async function readTagQueue() {
  tagReaders++;
  while (tagQueue.length) {
    const t = tagQueue.shift();
    if (!tracks.includes(t)) { t.tags = undefined; continue; } // removed meanwhile
    try { applyTags(t, await window.driftwave.readTags(t.path)); } catch { /* unreadable */ }
  }
  tagReaders--;
}
/** The cover art is only read for the song that's playing. */
async function loadCover(t) {
  if (!t?.path || t.coverAsked || !window.driftwave?.readTags) return;
  t.coverAsked = true;
  try { applyTags(t, await window.driftwave.readTags(t.path, true)); } catch { /* unreadable */ }
}
function applyTags(t, tags) {
  if (!tags) return;
  t.tags = { ...tags, picture: tags.picture || t.tags?.picture || null };
  if (tags.title) t.name = tags.title;
  tagRender ??= setTimeout(() => { tagRender = null; if (dragFrom < 0) renderQueue(); }, 200);
  // Tags came in: refresh the card if it's showing (it only pops up once per song).
  if (tracks[current] === t) { updateNowPlaying(); updateMediaSession(); if (els.nowCard.classList.contains('show')) showNowCard(); }
}

// ---------- Queue ----------
/** Add songs to Up next. `playNow` starts the first one. */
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

const PLAYLIST_EXT = /\.m3u8?$/i;
/** Open a saved playlist: its songs join Up next (links are looked up when they play). */
async function addPlaylist(file, playNow) {
  const { items, skipped } = file && window.driftwave?.readPlaylist ? await window.driftwave.readPlaylist(file) : { items: [], skipped: 0 };
  // Songs on a network server you haven't used: opening one yourself allows it.
  const note = skipped ? `Skipped ${skipped} on a network server Driftwave hasn't used before. Open a song from it once, then try again` : '';
  if (!items.length) { showToast(note || 'Nothing playable in that playlist', note ? 6000 : 2200); return; }
  addTracks(items.map((it) => (it.link
    ? { file: null, filename: it.title || it.link, name: it.title || it.link, url: null, stream: true, pending: true, pageUrl: it.link }
    : { file: null, filename: it.name, name: it.title || prettyName(it.name), url: it.url, path: it.path })), playNow);
  showToast(note || `Added ${items.length} from ${file.split(/[\\/]/).pop()}`, note ? 6000 : 2200);
}

/** Ctrl+O, ＋ and "Files…": the app's own dialog (falls back to the page's picker). */
async function openFilesDialog() {
  if (!window.driftwave?.pickFiles) return els.fileInput.click();
  const items = await window.driftwave.pickFiles();
  for (const it of items) if (PLAYLIST_EXT.test(it.name)) addPlaylist(it.path, false);
  const media = items.filter((it) => MEDIA_EXT.test(it.name) || VIDEO_EXT.test(it.name))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  addTracks(media.map((it) => ({ file: null, filename: it.name, name: prettyName(it.name), url: it.url, path: it.path })), false);
}

function addFiles(fileList) {
  for (const f of Array.from(fileList)) if (PLAYLIST_EXT.test(f.name)) addPlaylist(window.driftwave?.pathFor(f), false);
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
  for (const it of items) if (PLAYLIST_EXT.test(it.name)) addPlaylist(it.path, true);
  const ok = items.filter((it) => MEDIA_EXT.test(it.name) || VIDEO_EXT.test(it.name));
  addTracks(ok.map((it) => ({
    file: null, filename: it.name, name: prettyName(it.name), url: it.url, path: it.path || null,
    ...(it.at > 0 ? { start: it.at, startDone: false } : {}),   // --at= on the command line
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

/** Save Up next as an .m3u8 playlist (you pick where). */
async function saveQueue() {
  if (!tracks.length || !window.driftwave?.savePlaylist) return;
  const entries = tracks.map((t) => ({
    path: t.path || null,
    link: t.pageUrl || (t.stream && /^https?:/i.test(t.url || '') ? t.url : null),
    title: [t.tags?.artist, t.name].filter(Boolean).join(' - '),
    duration: t === tracks[current] && isFinite(audio.duration) ? audio.duration : null,
  })).filter((e) => e.path || e.link);
  const skipped = tracks.length - entries.length;
  const r = await window.driftwave.savePlaylist(entries);
  if (r?.ok) showToast(`Saved ${r.count} to ${r.file.split(/[\\/]/).pop()}${skipped ? ` (${skipped} dropped-in files can't be saved)` : ''}`, 2800);
  else if (r?.error) showToast(`Couldn't save the playlist: ${r.error}`, 2800);
}

function clearQueue() {
  for (const t of tracks) if (t.file && t.url) URL.revokeObjectURL(t.url);
  tracks = [];
  shufflePlayed.clear();
  playedBefore.length = 0;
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
  if (!pcOn) els.empty.classList.remove('hidden');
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
    name.title = t.locked ? `${t.filename}\nCan't play this one: ${t.failed}` : t.filename;
    li.classList.toggle('locked', !!t.locked);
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
  els.next.disabled = !tracks.length && !pcOn;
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
function playIndex(i, autoplay = true, goingBack = false) {
  if (i < 0 || i >= tracks.length) return;
  const t = tracks[i];
  if (pcOn && autoplay) stopListening();
  // Playlist entries (and links resolved hours ago, whose streams have expired)
  // are looked up first. So are links that ended on the low-quality stream last time.
  if (t.stream && t.pageUrl && !t.live && !t.pending && t.resolvedAt && (t.triedSafe || Date.now() - t.resolvedAt > LINK_TTL)) t.pending = true;
  if (t.pending) return playPending(i, autoplay, goingBack);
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
  onTrackChanged(goingBack);
}

function onTrackChanged(goingBack = false) {
  updateDownloadButton();
  const t = tracks[current];
  if (lastPlayed && lastPlayed !== t && !goingBack) {
    playedBefore.push(lastPlayed);
    if (playedBefore.length > 100) playedBefore.shift();
  }
  lastPlayed = t || null;
  loadCover(t);
  snapBtn.classList.toggle('hidden', !t);
  subsCues = null;
  showSubText('');
  refreshSubsUi();
  if (t) { if (t.subsList) { if (t.subIdx >= 0) chooseSub(t, t.subIdx, false); } else prepareSubs(t); }
  levelFast = 15;
  prefetchNext();
  const toVideo = expectsVideo(t), covered = toVideo && !visOverVideo;
  if (covered) { /* the visualizer is about to be covered: leave it as it is */ }
  else if (autoVis === 'song' && current > 0) autoSwitchVis();
  else if (VIS[visIndex].newSong) VIS[visIndex].newSong(); // this one carries on from song to song
  else { VIS[visIndex].reset?.(); if (VIS[visIndex].external) milkdropSend({ next: true }); } // a fresh start for each song
  setCompanion(tracks[current]);
  // Video to video: stay on the picture. After music, the visualizer stays until the video has loaded.
  setVideoMode(hasVideo && toVideo);
  updateNowPlaying();
  updateMediaSession();
  renderQueue();
  if (!covered) showNowCard(4000);
  if (audio.readyState >= 1) els.dur.textContent = durText();
  preloadNext();
}

function play() {
  if (pcOn) stopListening();
  if (current === -1) {
    if (tracks.length) return playIndex(0);
    return openFilesDialog();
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
  if (pcOn) return pcCommand('toggle');
  if (audio.paused) play(); else pause();
}

function next() {
  if (pcOn) return pcCommand('next');
  if (current < 0) { if (tracks.length) playIndex(0); return; }
  const i = nextIndex();
  // Pressed on the last song: back to the first one.
  playIndex(i >= 0 ? i : Math.max(0, tracks.findIndex((t) => !t.locked)));
}

function prev() {
  if (pcOn) return pcCommand('prev');
  // Like most players: restart the song if we're more than 3s in.
  if (audio.currentTime > 3) { audio.currentTime = 0; return; }
  // In shuffle, go back to the song that actually played before this one.
  if (shuffle) {
    while (playedBefore.length) {
      const i = tracks.indexOf(playedBefore.pop());
      if (i >= 0 && i !== current) return playIndex(i, true, true);
    }
  }
  const before = tracks.findLastIndex((t, i) => i < current && !t.locked);
  if (before < 0) audio.currentTime = 0;
  else playIndex(before);
}

const durText = () => (nowLength() === Infinity ? 'LIVE' : fmt(nowLength()));

function updateNowPlaying() {
  showSource();
  if (pcOn) return showPcTrack();
  if (current === -1) {
    els.title.textContent = 'Nothing playing';
    els.subtitle.textContent = '';
    els.thumb.classList.remove('show');
    document.title = 'Driftwave Media Player';
    els.dur.textContent = '0:00';
    $('tbTitle').textContent = document.title;
    $('miniTime').textContent = '';
    updateMarquee();
    return;
  }
  const t = tracks[current];
  const ext = (t.filename.split('.').pop() || '').toUpperCase();
  const label = t.live ? 'LIVE' : t.stream ? 'STREAM' : `${ext}${hasVideo ? ' video' : ''}`;
  els.title.textContent = t.name;
  const artistLine = [t.tags?.artist, t.tags?.album].filter(Boolean).join(' · ');
  // A link's site is named beside this already, so "STREAM" would say nothing new.
  const kind = t.stream && !t.live && t.pageUrl ? '' : `${label} · `;
  els.subtitle.textContent = artistLine || `${kind}${current + 1} of ${tracks.length}`;
  els.subtitle.title = `${label} · ${current + 1} of ${tracks.length}`;
  if (t.tags?.picture) { els.thumb.src = t.tags.picture; els.thumb.classList.add('show'); }
  else els.thumb.classList.remove('show');
  const songTitle = `${t.tags?.artist ? t.tags.artist + ' – ' : ''}${t.name} – Driftwave`;
  // Private mode: Windows (taskbar, Alt+Tab) only ever sees the app's name.
  document.title = privateMode ? 'Driftwave Media Player' : songTitle;
  $('tbTitle').textContent = songTitle;
  updateMarquee();
}

/** Mini player: a title too long for the bar drifts slowly back and forth. */
function updateMarquee() {
  const el = els.title;
  el.classList.remove('marquee');
  if (!document.body.classList.contains('mini')) return;
  const d = el.scrollWidth - el.clientWidth;
  if (d > 4) {
    const span = document.createElement('span');
    span.textContent = el.textContent;
    el.replaceChildren(span);
    el.style.setProperty('--marquee-d', `${d + 24}px`);
    el.style.setProperty('--marquee-t', `${Math.max(8, (d + 24) / 18)}s`);
    el.classList.add('marquee');
  }
}

function updatePlayButton() {
  // Drawn icons (not ▶ ⏸ text), so they sit exactly in the middle of the circle.
  els.play.innerHTML = nowPaused() ? PLAY_ICON : PAUSE_ICON;
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = current === -1 ? 'none' : audio.paused ? 'paused' : 'playing';
}

// ---------- Now playing card ----------
let cardTimer = null;
// It pops up once when a song starts (also in fullscreen), and again with I.
function showNowCard(ms = 2500) {
  if (nothingOn() || document.body.classList.contains('mini')) return;
  const t = nowTrack();
  els.nowTitle.textContent = t.name;
  els.nowArtist.textContent = t.tags?.artist || '';
  els.nowAlbum.textContent = [t.tags?.album, t.tags?.year].filter(Boolean).join(' · ');
  if (t.tags?.picture) { els.nowArt.src = t.tags.picture; els.nowArt.classList.add('show'); }
  else els.nowArt.classList.remove('show');
  els.nowCard.classList.add('show');
  clearTimeout(cardTimer);
  cardTimer = setTimeout(() => els.nowCard.classList.remove('show'), ms);
}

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
    // A video whose picture the engine can't decode (plays as sound only): convert it.
    const convert = !!t && !t.stream && !t.soundFix && !t.noPicture && el.videoWidth === 0 && VIDEO_EXT.test(t.filename || '');
    if (!convert) setVideoMode(el.videoWidth > 0);
    updateNowPlaying();
    refreshLang();
    if (convert && !tryConvert(t, el, true)) { setVideoMode(false); updateNowPlaying(); }
  });
  el.addEventListener('timeupdate', (e) => {
    if (!isActive(e) || seeking || pcOn) return;
    checkSilentVideo(el);
    els.cur.textContent = fmt(el.currentTime);
    if (document.body.classList.contains('mini')) $('miniTime').textContent = `${fmt(el.currentTime)} / ${durText()}`;
    const tt = tracks[current];
    if (tt && el.currentTime > 0.5) { tt.playedOk = true; tt.lastPos = el.currentTime; if (el.currentTime - (tt.start || 0) > 20) { tt.retries = 0; if (companion.readyState >= 3) tt.picRetries = 0; } }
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
    if (t?.lookingAgain) return; // already being looked up
    // Refused because it's too early (see readyAt in main/streams.js): the same
    // good streams open in a few seconds, so wait rather than settle for less.
    if (t?.stream && !t.playedOk && !t.waited && t.readyAt > Date.now()) {
      t.waited = true;
      els.subtitle.textContent = 'Starting in a moment…';
      setTimeout(() => {
        if (tracks[current] !== t || active.track !== t) return;
        if (t.videoUrl && companionFor === t) companion.src = t.videoUrl;
        loadDeck(active, t);
        active.el.play().catch(() => {});
      }, t.readyAt - Date.now() + 500);
      return;
    }
    // A link that was already playing fine and then hiccups (often right after
    // skipping ahead): reload the same full-quality streams at the same spot,
    // twice at most, before settling for a backup stream.
    if (t?.stream && !t.live && t.playedOk && (t.retries || 0) < 2 && !t.triedFallback && !t.triedSafe) {
      t.retries = (t.retries || 0) + 1;
      keepPlace();
      els.subtitle.textContent = 'Reconnecting…';
      holdPicture();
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
    // Its streams may simply have expired: fetch fresh ones before giving up quality.
    if (t?.stream && t.pageUrl && t.playedOk && !t.live && !t.triedSafe && !t.triedCache && Date.now() - (t.lookedAgain || 0) > 600e3) {
      els.subtitle.textContent = 'Reconnecting…';
      holdPicture();
      lookUpAgain(t, here);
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
            pictureFailed();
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
    pictureFailed();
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
  if (pcOn) on = false; // the visuals are up; the video comes back when listening stops
  else if (companionFor && (companion.videoWidth > 0 || holding)) on = true;
  if (!on && holding) releasePicture();
  hasVideo = on;
  if (visOverVideo) on = false;
  const was = isVideo;
  isVideo = on;
  document.body.classList.toggle('video-mode', on);
  if (on !== was && document.body.classList.contains('mini')) window.driftwave?.setMiniKind?.(miniKind());
  if (on) els.nowCard.classList.remove('show');
  syncMiniPicBtn();
  $('vidBtn').classList.toggle('hidden', !(hasVideo && visOverVideo));
}

