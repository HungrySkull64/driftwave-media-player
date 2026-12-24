// Listen to my PC: the visuals follow whatever the computer is playing.
'use strict';
// Classic script: shares the global scope with the other files in src/app (loaded in order by index.html).
// The sound goes into an analyser for the visuals and nowhere else: it isn't
// recorded, saved or played again. Song, cover and play/pause/skip come from
// Windows' media controls, by way of the app process (src/main/listen.js).
const pcBtn = $('pcBtn');
const PC_IDLE = { name: 'Listening to your PC', tags: { artist: 'Play something in any app' }, playing: true, length: 0 };
let pcCan = false, pcBusy = false;
let pcStream = null, pcGain = null, pcMeter = null;
let pcAt = 0, pcAtTime = 0;             // where the song was, and when we heard that
let pcTicker = null, pcLevelDb = null;
let pcQuiet = 0, pcRetries = 0;         // silence although something plays
let pcPlain = false;                    // hear the main speakers instead of each app

async function toggleListening() {
  if (pcOn) return stopListening();
  if (pcBusy || !pcCan) return;
  pcBusy = true;
  try {
    const r = await window.driftwave.listenStart();
    if (!r?.ok) { showToast(`Couldn't listen to your PC's sound${r?.error ? ` (${r.error})` : ''}`, 3500); dropPcSound(); return; }
    pause();
    pcPlain = false;
    pcQuiet = pcRetries = 0;
    pcLevelDb = null;
    pcTrack = PC_IDLE;
    pcAt = 0; pcAtTime = performance.now();
    pcOn = true;
    setVideoMode(false);
    els.empty.classList.add('hidden');
    document.body.classList.add('listening');
    pcBtn.classList.add('active');
    snapBtn.classList.remove('hidden');
    els.next.disabled = false;
    subsCues = null;
    showSubText('');
    updateDownloadButton();
    showPcTrack();
    showToast('Listening to your PC', 1800);
    clearInterval(pcTicker);
    pcTicker = setInterval(pcTick, 100);
  } finally { pcBusy = false; }
}
function stopListening() {
  if (!pcOn) return;
  pcOn = false;
  clearInterval(pcTicker);
  window.driftwave.listenStop();
  dropPcSound();
  document.body.classList.remove('listening');
  pcBtn.classList.remove('active');
  els.nowCard.classList.remove('show');
  showInfo(false);
  // Put Driftwave's own song (or the empty screen) back.
  const none = current === -1;
  els.empty.classList.toggle('hidden', !none);
  snapBtn.classList.toggle('hidden', none);
  els.next.disabled = !tracks.length;
  setVideoMode(!none && pictureEl().videoWidth > 0);
  updateDownloadButton();
  updateNowPlaying();
  updatePlayButton();
  refreshSubsUi();
  const t = tracks[current];
  if (t?.subsList && t.subIdx >= 0) chooseSub(t, t.subIdx, false);
  showPcTime(none ? 0 : audio.currentTime);
}

// ---------- The sound ----------
/** Called by the app process (as if clicked), which only then allows it. `others`: every app but Driftwave. */
async function pcCapture(others) {
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: true, // required, but it's only this page, and it's dropped right here
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, restrictOwnAudio: others },
    });
    for (const t of stream.getVideoTracks()) { t.stop(); stream.removeTrack(t); }
    const [sound] = stream.getAudioTracks();
    if (!sound) return { ok: false, error: 'no sound output found' };
    ensureAudioGraph();
    if (ctx.state === 'suspended') ctx.resume();
    if (!pcAnalyser) {
      pcMeter = ctx.createAnalyser();
      pcMeter.fftSize = 2048;
      pcGain = ctx.createGain();
      pcAnalyser = ctx.createAnalyser();
      pcAnalyser.fftSize = analyser.fftSize;
      pcAnalyser.smoothingTimeConstant = analyser.smoothingTimeConstant;
      pcGain.connect(pcAnalyser); // and no further: you already hear it
    }
    dropPcSound();
    const source = ctx.createMediaStreamSource(stream);
    source.connect(pcMeter);
    source.connect(pcGain);
    pcStream = { stream, source };
    // The speakers went away (headphones unplugged): listen to the new ones.
    sound.addEventListener('ended', () => { if (pcStream?.stream === stream) setTimeout(pcRecapture, 500); });
    return { ok: true };
  } catch (err) { return { ok: false, error: err.name === 'NotAllowedError' ? 'not allowed' : err.message || String(err) }; }
}
function dropPcSound() {
  if (!pcStream) return;
  const { stream, source } = pcStream;
  pcStream = null;
  source.disconnect();
  for (const t of stream.getTracks()) t.stop();
}
async function pcRecapture() {
  if (!pcOn || pcBusy) return;
  pcBusy = true;
  try { await window.driftwave.listenSound(pcPlain); } finally { pcBusy = false; }
  if (!pcOn) dropPcSound();
}
let pcDeviceTimer = null;
navigator.mediaDevices?.addEventListener?.('devicechange', () => {
  clearTimeout(pcDeviceTimer);
  if (pcOn) pcDeviceTimer = setTimeout(pcRecapture, 700);
});

/** Ten times a second: even out the level (an app turned down low still moves the visuals) and run the clock. */
function pcTick() {
  pcMeter.getFloatTimeDomainData(meterBuf);
  let sum = 0;
  for (const v of meterBuf) sum += v * v;
  const db = 10 * Math.log10(sum / meterBuf.length + 1e-12);
  if (db > -70) {
    pcQuiet = pcRetries = 0;
    pcLevelDb = pcLevelDb == null ? db : pcLevelDb + (db - pcLevelDb) * (db > pcLevelDb + 6 ? 0.3 : 0.03);
    const want = Math.max(-10, Math.min(36, LEVEL_TARGET - pcLevelDb));
    pcGain.gain.setTargetAtTime(Math.pow(10, want / 20), ctx.currentTime, 0.2);
  } else if (pcTrack !== PC_IDLE && pcTrack.playing && ++pcQuiet > 50 && pcRetries < 3) {
    // Something plays but nothing is heard: start over, the other way of listening.
    pcQuiet = 0;
    pcRetries++;
    pcPlain = !pcPlain;
    pcRecapture();
  }
  if (!seeking) showPcTime(pcTime());
}

// ---------- What's playing ----------
const pcTime = () => {
  const t = pcAt + (pcTrack?.playing ? (performance.now() - pcAtTime) / 1000 : 0);
  return pcTrack?.length ? Math.min(t, pcTrack.length) : t;
};
function showPcTime(secs) {
  const len = nowLength(), known = isFinite(len) && len > 0;
  const cur = known || !pcOn ? fmt(secs) : '0:00', dur = known ? fmt(len) : '0:00';
  if (els.cur.textContent !== cur) els.cur.textContent = cur;
  if (els.dur.textContent !== dur) els.dur.textContent = dur;
  const mini = known ? `${cur} / ${dur}` : '';
  if (miniOn && $('miniTime').textContent !== mini) $('miniTime').textContent = mini;
  els.seek.value = known ? (secs / len) * 1000 : 0;
  setFill(els.seek);
}
function showPcTrack() {
  showSource();
  const t = pcTrack;
  els.title.textContent = t.name;
  els.subtitle.textContent = [t.tags.artist, t.tags.album].filter(Boolean).join(' · ') || 'Playing on your PC';
  els.subtitle.title = '';
  if (t.tags.picture) els.thumb.src = t.tags.picture;
  els.thumb.classList.toggle('show', !!t.tags.picture);
  const title = t === PC_IDLE ? 'Driftwave Media Player' : `${t.tags.artist ? `${t.tags.artist} – ` : ''}${t.name} – Driftwave`;
  document.title = privateMode ? 'Driftwave Media Player' : title;
  $('tbTitle').textContent = title;
  document.body.classList.toggle('pc-no-seek', !t.canSeek || !t.length);
  updateMarquee();
  updatePlayButton();
}
window.driftwave?.onPcMedia?.(async (m, cover) => {
  if (!pcOn) return;
  if (!m?.app || !(m.title || m.artist)) {
    if (pcTrack !== PC_IDLE) { pcTrack = PC_IDLE; showPcTrack(); }
    return;
  }
  const old = pcTrack;
  const same = old.app === m.app && old.name === (m.title || 'Unknown title') && (old.tags.artist || '') === (m.artist || '') && (old.tags.album || '') === (m.album || '');
  const t = {
    app: m.app, name: m.title || 'Unknown title',
    tags: { artist: m.artist || '', album: m.album || '', picture: same ? old.tags.picture : null },
    playing: !!m.playing, length: m.length || 0, canSeek: !!m.canSeek,
  };
  pcAt = m.at || 0;
  pcAtTime = performance.now();
  pcTrack = t;
  showPcTrack();
  if (!same) {
    if (autoVis === 'song' && old !== PC_IDLE) autoSwitchVis();
    else VIS[visIndex].newSong?.();
    showNowCard(4000);
  }
  if (!cover) return;
  const picture = await pcCover(cover, m.app);
  // Another song may have started meanwhile; newer reports of this one replace the object.
  if (!pcOn || !picture || pcTrack.app !== t.app || pcTrack.name !== t.name || pcTrack.tags.artist !== t.tags.artist) return;
  pcTrack.tags.picture = picture;
  showPcTrack();
  if (els.nowCard.classList.contains('show')) showNowCard(4000);
});
/**
 * Spotify hands Windows a square picture with the cover in it: empty strips left
 * and right, and its logo below. Keep just the cover (only if those strips are there).
 */
async function pcCover(url, appId) {
  if (!/spotify/i.test(appId)) return url;
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const n = img.naturalWidth;
    if (n < 100 || n !== img.naturalHeight) return url;
    const c = document.createElement('canvas');
    c.width = c.height = 300; // the size its measurements below are for
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0, 300, 300);
    const flat = (left) => {
      const d = x.getImageData(left, 0, 26, 300).data;
      for (let i = 4; i < d.length; i++) if (Math.abs(d[i] - d[i % 4]) > 8) return false;
      return true;
    };
    if (!flat(2) || !flat(272)) return url;
    const o = document.createElement('canvas'), k = n / 300;
    o.width = o.height = Math.round(230 * k);
    o.getContext('2d').drawImage(img, 35 * k, 2 * k, 230 * k, 230 * k, 0, 0, o.width, o.height);
    return o.toDataURL('image/png');
  } catch { return url; }
}

// ---------- Controls ----------
function pcCommand(cmd) {
  if (pcTrack === PC_IDLE && cmd !== 'toggle' && cmd !== 'play') return;
  window.driftwave.listenCmd(cmd);
  // Show it at once; the app's own report follows in a moment.
  if (pcTrack === PC_IDLE) return;
  const playing = cmd === 'toggle' ? !pcTrack.playing : cmd === 'play' ? true : cmd === 'pause' ? false : pcTrack.playing;
  if (playing === pcTrack.playing) return;
  pcAt = pcTime();
  pcAtTime = performance.now();
  pcTrack.playing = playing;
  updatePlayButton();
}
function pcSeek(secs) {
  if (!pcTrack.canSeek || !pcTrack.length) return;
  pcAt = Math.max(0, Math.min(pcTrack.length - 0.5, secs));
  pcAtTime = performance.now();
  window.driftwave.listenCmd('seek', pcAt);
  showPcTime(pcAt);
  lightTime(900);
}
function pcVolumeNote() { showToast('Change the volume in the app that\'s playing', 1800); }

pcBtn.addEventListener('click', () => { pcBtn.blur(); toggleListening(); });
window.driftwave?.canListen?.().then((can) => { pcCan = can; pcBtn.classList.toggle('hidden', !can); });
