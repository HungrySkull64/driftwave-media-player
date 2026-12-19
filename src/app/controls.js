// Controls, settings, resume, click-to-pause, keyboard shortcuts.
'use strict';
// Classic script: shares the global scope with the other files in src/app (loaded in order by index.html).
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

// Click to pause setting (videoClick / videoDblClick live in core.js).
const clickPauseEl = $('clickPause');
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

