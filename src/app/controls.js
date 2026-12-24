// Controls, settings, resume, click-to-pause, keyboard shortcuts.
'use strict';
// Speaker icon for the mute button: muted, quiet, loud.
const VOL_SPEAKER = '<path d="M4 9.5h3.2L11.5 6v12l-4.3-3.5H4z"/>';
const VOL_ICON = {
  off: `${VOL_SPEAKER}<path d="M15.5 9.5l5 5M20.5 9.5l-5 5"/>`,
  low: `${VOL_SPEAKER}<path d="M15 9.5a3.5 3.5 0 0 1 0 5"/>`,
  high: `${VOL_SPEAKER}<path d="M15 9.5a3.5 3.5 0 0 1 0 5M17.8 7a7 7 0 0 1 0 10"/>`,
};
// Classic script: shares the global scope with the other files in src/app (loaded in order by index.html).
// ---------- Controls ----------
els.play.addEventListener('click', togglePlay);
els.next.addEventListener('click', next);
els.prev.addEventListener('click', prev);
els.open.addEventListener('click', () => openFilesDialog());
$('linkBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  if (els.urlBox.classList.contains('hidden')) openUrlBox(); else closeUrlBox();
});
els.emptyOpen.addEventListener('click', () => openFilesDialog());
els.fileInput.addEventListener('change', () => {
  addFiles(els.fileInput.files);
  els.fileInput.value = '';
});
els.queueToggle.addEventListener('click', toggleQueue);
els.clearQueue.addEventListener('click', clearQueue);
$('saveQueue').addEventListener('click', saveQueue);
$('shuffleBtn').addEventListener('click', () => setShuffle(!shuffle));
$('repeatBtn').addEventListener('click', cycleRepeat);
renderQueueTools();

function toggleQueue() {
  setQueueOpen(els.queuePanel.classList.contains('hidden'));
}
function setQueueOpen(open) {
  els.queuePanel.classList.toggle('hidden', !open);
  els.queueToggle.classList.toggle('active', open);
  resizeCanvas();
}

els.seek.addEventListener('input', () => {
  seeking = true;
  setFill(els.seek);
  if (isFinite(nowLength()) && nowLength()) {
    const t = fmt((els.seek.value / 1000) * nowLength());
    els.cur.textContent = t;
    $('miniTime').textContent = `${t} / ${durText()}`;
  }
  lightTime(true);
});
els.seek.addEventListener('change', () => {
  if (pcOn) pcSeek((els.seek.value / 1000) * nowLength());
  else {
    if (fadeTimer) cancelFade();
    if (isFinite(audio.duration) && audio.duration) audio.currentTime = (els.seek.value / 1000) * audio.duration;
  }
  seeking = false;
  lightTime(700);
});

function seekBy(secs) {
  if (pcOn) { pcSeek(pcTime() + secs); return; }
  if (!isFinite(audio.duration)) return;
  if (fadeTimer) cancelFade();
  audio.currentTime = Math.max(0, Math.min(audio.duration, audio.currentTime + secs));
  lightTime(900);
}
// The time readouts light up in teal while you move through the song
// (dragging or scrolling the timebar, ← →); hovering the mini timebar does too (CSS).
let timeLitTimer = 0;
function lightTime(ms) {
  els.cur.classList.add('lit');
  $('miniTime').classList.add('lit');
  clearTimeout(timeLitTimer);
  if (ms === true) return;
  timeLitTimer = setTimeout(() => { els.cur.classList.remove('lit'); $('miniTime').classList.remove('lit'); }, ms);
}

// Scroll over the timebar to skip 5 seconds; over the volume to change it.
function wheelSteps(e) {
  wheelAcc += e.deltaY;
  const n = Math.trunc(wheelAcc / 100);
  if (n) wheelAcc -= n * 100;
  return -n; // scrolling up = forward / louder
}
els.seek.addEventListener('wheel', (e) => { e.preventDefault(); const s = wheelSteps(e); if (s) seekBy(5 * s); }, { passive: false });
els.volume.addEventListener('wheel', (e) => { e.preventDefault(); e.stopPropagation(); const s = wheelSteps(e); if (s) stepVolume(s); }, { passive: false });

// Volume lives on the master output, so crossfades and volume don't fight.
// Volume goes up to 200% (a boost, with a limiter so it doesn't crackle).
// `osd` shows the big volume display on the right (scroll and arrow keys).
// The slider shows 0-100% in purple; above that it starts again from the left
// in teal for the boost (100-200%). While you drag, it stays on the same lap.
let osdTimer = null, volLap = 'normal', volDragging = false;
function setVolume(v, osd = false) {
  volume = Math.round(Math.max(0, Math.min(2, Number.isFinite(v) ? v : 0.8)) * 100) / 100;
  if (master) master.gain.setTargetAtTime(volume, ctx.currentTime, 0.015);
  if (!volDragging) volLap = volume > 1 ? 'boost' : 'normal';
  els.volume.classList.toggle('boost', volLap === 'boost');
  els.volume.value = volLap === 'boost' ? volume - 1 : volume;
  setFill(els.volume);
  const pct = Math.round(volume * 100);
  els.volume.title = volume > 1 ? `Volume ${pct}% (boost: above 100% can distort)` : `Volume ${pct}%`;
  const vol = volume === 0 ? 'off' : volume < 0.5 ? 'low' : 'high';
  if (els.mute.dataset.vol !== vol) { els.mute.dataset.vol = vol; els.mute.querySelector('svg').innerHTML = VOL_ICON[vol]; }
  localStorage.setItem('volume', volume);
  if (!osd) return;
  // Mini player: a small readout pops up right above the volume slider.
  if (document.body.classList.contains('mini')) { showVolTip(pct); return; }
  const el = $('volOsd');
  el.querySelector('.vol-fill').style.height = `${(volume / 2) * 100}%`;
  el.querySelector('.vol-num').textContent = `${pct}%`;
  el.classList.toggle('boost', volume > 1);
  el.classList.add('show');
  clearTimeout(osdTimer);
  osdTimer = setTimeout(() => el.classList.remove('show'), 1100);
}
// The mini readout follows the slider's knob and stays while you drag.
function showVolTip(pct) {
  const tip = $('volTip'), r = els.volume.getBoundingClientRect();
  if (!r.width) return;
  const knob = 12, x = r.left + knob / 2 + (+els.volume.value) * (r.width - knob);
  tip.textContent = `${pct}%`;
  tip.classList.toggle('boost', volume > 1);
  tip.classList.add('show');
  const w = tip.offsetWidth;
  tip.style.left = `${Math.round(Math.max(4, Math.min(innerWidth - w - 4, x - w / 2)))}px`;
  tip.style.top = `${Math.round(r.top - tip.offsetHeight - 6)}px`;
  clearTimeout(osdTimer);
  osdTimer = setTimeout(function hide() {
    if (volDragging) { osdTimer = setTimeout(hide, 300); return; }
    tip.classList.remove('show');
  }, 1100);
}
// Up and down go in 5% steps that land on round numbers: 28% -> 30% -> 35%.
function stepVolume(steps) {
  if (pcOn) return pcVolumeNote();
  let pct = Math.round(volume * 100);
  for (let i = 0; i < Math.abs(steps); i++) pct = steps > 0 ? (Math.floor(pct / 5) + 1) * 5 : (Math.ceil(pct / 5) - 1) * 5;
  setVolume(pct / 100, true);
}
els.volume.addEventListener('pointerdown', () => { volDragging = true; });
els.volume.addEventListener('input', () => setVolume((volLap === 'boost' ? 1 : 0) + +els.volume.value, true));
els.volume.addEventListener('change', () => { volDragging = false; setVolume(volume); });
window.addEventListener('pointerup', () => { if (volDragging) { volDragging = false; setVolume(volume); } });
els.mute.addEventListener('click', toggleMute);
function toggleMute() {
  if (pcOn) return pcVolumeNote();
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
    // 0 while the sound waits for the picture after a skip (skip.js).
    const now = d === active && soundHeld ? 0 : r;
    if (d.el.playbackRate !== now) d.el.playbackRate = now;
  }
  syncCompanion();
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
  if (b.dataset.v === 'custom') {
    // First time: start from the preset you were on, so it's a tweak, not a blank slate.
    if (EQ_PRESETS.custom.every((v) => v === 0) && eqPreset !== 'custom') {
      EQ_PRESETS[eqPreset].forEach((v, i) => { EQ_PRESETS.custom[i] = v; });
      localStorage.setItem('eqCustom', JSON.stringify(EQ_PRESETS.custom));
    }
    applyEq('custom');
    renderSeg(els.eq, eqPreset);
    return showEqView(true);
  }
  applyEq(b.dataset.v);
  renderSeg(els.eq, eqPreset);
});
renderSeg(els.eq, eqPreset);

// ---------- Custom EQ view ----------
// "Custom ›" turns the whole ⚙ panel into ten big sliders; ← goes back.
const eqView = $('eqView'), setMain = $('setMain'), eqBands = $('eqBands');
const hzText = (f) => (f >= 1000 ? `${f / 1000}k` : String(f));
const dbText = (v) => (v > 0 ? `+${v}` : String(v));
function paintBand(input, label) {
  const v = +input.value;
  const p = ((v + 12) / 24) * 100;
  input.style.setProperty('--lo', `${Math.min(50, p)}%`);
  input.style.setProperty('--hi', `${Math.max(50, p)}%`);
  label.textContent = dbText(v);
}
const bandInputs = EQ_FREQS.map((f, i) => {
  const wrap = document.createElement('div');
  wrap.className = 'eq-band';
  const db = document.createElement('span');
  db.className = 'db';
  const input = document.createElement('input');
  input.type = 'range';
  input.min = '-12'; input.max = '12'; input.step = '0.5';
  input.title = `${hzText(f)}Hz: drag up to boost, down to cut. Double-click for 0`;
  input.setAttribute('aria-label', `${hzText(f)} hertz`);
  const hz = document.createElement('span');
  hz.className = 'hz';
  hz.textContent = hzText(f);
  input.addEventListener('input', () => {
    paintBand(input, db);
    setCustomBand(i, +input.value);
    renderSeg(els.eq, eqPreset);
  });
  input.addEventListener('dblclick', () => { input.value = '0'; input.dispatchEvent(new Event('input')); });
  wrap.append(db, input, hz);
  eqBands.append(wrap);
  return { input, db };
});
function showEqView(on) {
  if (on) bandInputs.forEach((b, i) => { b.input.value = String(EQ_PRESETS.custom[i]); paintBand(b.input, b.db); });
  eqView.classList.toggle('hidden', !on);
  setMain.classList.toggle('hidden', on);
  els.settings.scrollTop = 0;
}
$('eqBack').addEventListener('click', () => showEqView(false));
$('eqReset').addEventListener('click', () => {
  bandInputs.forEach((b, i) => { b.input.value = '0'; paintBand(b.input, b.db); setCustomBand(i, 0); });
});
// ⚙ sections (Sound, Video, Visuals, Updates) fold open and closed, remembered.
const secOpen = (() => {
  try { return { sound: true, ...JSON.parse(localStorage.getItem('secOpen') || '{}') }; } catch { return { sound: true }; }
})();
for (const h of document.querySelectorAll('#setMain .fold-head')) {
  const body = h.nextElementSibling, key = h.dataset.sec;
  const show = (open) => { body.classList.toggle('hidden', !open); h.setAttribute('aria-expanded', String(open)); };
  show(!!secOpen[key]);
  h.addEventListener('click', () => {
    secOpen[key] = body.classList.contains('hidden');
    localStorage.setItem('secOpen', JSON.stringify(secOpen));
    show(secOpen[key]);
  });
}
function closeSettings() {
  els.settings.classList.add('hidden');
  els.settingsBtn.classList.remove('active');
  showEqView(false);
}

els.autoVis.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  setAutoVis(b.dataset.v);
});

els.settingsBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  if (els.settings.classList.contains('hidden')) {
    els.settings.classList.remove('hidden');
    els.settingsBtn.classList.add('active');
  } else closeSettings();
});
document.addEventListener('click', (e) => {
  // (A button that redraws itself when clicked, like a visual's name, is already gone from the page here.)
  if (!els.settings.classList.contains('hidden') && e.target.isConnected && !els.settings.contains(e.target)) closeSettings();
});

// ---------- Keyboard ----------
document.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' && e.target.type !== 'range') return;
  const k = e.key;
  if (k.startsWith('Arrow') && e.target.closest?.('.eq-band')) return; // arrows move the EQ band
  if (k === ' ') { e.preventDefault(); togglePlay(); }
  else if (k === 'ArrowRight' && e.ctrlKey) { e.preventDefault(); next(); }
  else if (k === 'ArrowLeft' && e.ctrlKey) { e.preventDefault(); prev(); }
  else if (k === 'ArrowRight') { e.preventDefault(); seekBy(5); }
  else if (k === 'ArrowLeft') { e.preventDefault(); seekBy(-5); }
  else if (k === 'ArrowUp') { e.preventDefault(); stepVolume(1); }
  else if (k === 'ArrowDown') { e.preventDefault(); stepVolume(-1); }
  else if (k === '>' || k === '<') stepSpeed(k === '>' ? 1 : -1);
  else if (k.toLowerCase() === 'm') toggleMute();
  else if (k.toLowerCase() === 'q') toggleQueue();
  else if (k.toLowerCase() === 'i') showNowCard(4000);
  else if (k.toLowerCase() === 's' && !e.ctrlKey) takeSnapshot();
  else if (k.toLowerCase() === 'p' && !e.ctrlKey) toggleMini();
  else if (k.toLowerCase() === 'c' && !e.ctrlKey) toggleSubs();
  else if (k.toLowerCase() === 'v' && !e.ctrlKey) { if (isVideo) showVisOverVideo(true); else if (e.shiftKey) prevVis(); else nextVis(); }
  else if (k.toLowerCase() === 'f' || k === 'F11') { e.preventDefault(); toggleFullscreen(); }
  else if (k === 'Escape' && isFullscreen && $('keys').classList.contains('hidden') && els.settings.classList.contains('hidden')) toggleFullscreen(false);
  else if (k.toLowerCase() === 'o' && e.ctrlKey && e.shiftKey) { e.preventDefault(); openFolder(); }
  else if (k.toLowerCase() === 'o' && e.ctrlKey) { e.preventDefault(); openFilesDialog(); }
  else if (k.toLowerCase() === 'l' && e.ctrlKey) { e.preventDefault(); openUrlBox(); }
  else if (k === '?') toggleKeys();
  else if (k === '[' || k === ']') jumpChapter(k === ']' ? 1 : -1);
  else if (k === 'Escape' && !$('keys').classList.contains('hidden')) toggleKeys(false);
  else if (k === 'Escape' && !eqView.classList.contains('hidden')) showEqView(false);
  else if (k === 'Escape' && !els.settings.classList.contains('hidden')) closeSettings();
});

