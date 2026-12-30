// Visualizers: rotation, auto-switch, fullscreen, Milkdrop, render loop.
'use strict';
// Classic script: shares the global scope with the other files in src/app (loaded in order by index.html).
// ---------- Visualizers ----------
const g = els.canvas.getContext('2d');
const VIS = window.VISUALIZERS;
const snapshot = window.createAudioSnapshot();
// Remember the visual by name, so adding or reordering visuals keeps your pick.
let visIndex = Math.max(0, VIS.findIndex((v) => v.name === localStorage.getItem('visName')));
let toastTimer = null;

function resizeCanvas(evenHidden = false) {
  const r = els.canvas.getBoundingClientRect();
  // Hidden (e.g. while a video plays): keep the old size instead of shrinking to 1×1.
  // While the window switches to or from mini or fullscreen, wait until it lands.
  if (r.width < 2 || r.height < 2 || (evenHidden !== true && document.body.classList.contains('morph'))) return;
  const k = (window.devicePixelRatio || 1) * lightScale(r.width, r.height);
  const w = Math.max(1, Math.round(r.width * k)), h = Math.max(1, Math.round(r.height * k));
  if (w === els.canvas.width && h === els.canvas.height) return;
  // Carry the picture and the visual over to the new size, so it carries on
  // instead of blinking and starting again with other colours.
  const old = document.createElement('canvas');
  old.width = els.canvas.width; old.height = els.canvas.height;
  old.getContext('2d').drawImage(els.canvas, 0, 0);
  els.canvas.width = w;
  els.canvas.height = h;
  g.drawImage(old, 0, 0, w, h);
  VIS[visIndex].resize?.(w / old.width, h / old.height);
}
window.addEventListener('resize', () => resizeCanvas());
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
  strain.restart();
  const n = rotation().length;
  const pos = rotation().indexOf(visIndex);
  showToast(`${VIS[visIndex].name}  ·  ${pos >= 0 ? pos + 1 : '–'}/${n}`);
  if (autoVis !== 'off' && autoVis !== 'song') restartAutoTimer();
}

// ---------- Rotation (favourites) and auto-switch ----------
// Modes you switch off are skipped by V / Shift+V and by auto-switch.
let visOff = (() => {
  try { return new Set(JSON.parse(localStorage.getItem('visOff') || '[]')); } catch { return new Set(); }
})();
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
/** Skip a visual (V, ✦ and auto-switch pass over it) or stop skipping it. A skipped one can't be a favorite. */
function skipVis(name, on) {
  if (on) { visOff.add(name); visFav.delete(name); } else visOff.delete(name);
  saveVisLists();
}

// Favorites (♥). Auto-switch can pick from just these.
const visFav = (() => {
  try { return new Set(JSON.parse(localStorage.getItem('visFav') || '[]')); } catch { return new Set(); }
})();
let autoFrom = localStorage.getItem('autoFrom') === 'fav' ? 'fav' : 'all';
function favVis(name, on) {
  if (on) { visFav.add(name); visOff.delete(name); } else visFav.delete(name);
  saveVisLists();
  showToast(on ? `♥ ${name} is a favorite` : `${name} is no longer a favorite`);
}
function saveVisLists() {
  localStorage.setItem('visOff', JSON.stringify([...visOff]));
  localStorage.setItem('visFav', JSON.stringify([...visFav]));
  renderChips();
}
function setAutoFrom(v) {
  autoFrom = v;
  localStorage.setItem('autoFrom', v);
  renderSeg($('autoFrom'), v);
  if (v === 'fav' && !VIS.some((x) => visFav.has(x.name))) showToast('No favorites yet: right-click a visual to add it', 2600);
}
/** Auto-switch: a random other visual, from your favorites if you asked for that (and have any). */
function autoSwitchVis() {
  const favs = VIS.map((v, i) => i).filter((i) => visFav.has(VIS[i].name));
  if (autoFrom !== 'fav' || !favs.length) return randomVis();
  const r = favs.filter((i) => i !== visIndex);
  if (r.length) setVis(r[Math.floor(Math.random() * r.length)]);
}
$('autoFrom').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setAutoFrom(b.dataset.v); });
renderSeg($('autoFrom'), autoFrom);
function renderChips() {
  $('visCount').textContent = `· ${VIS.filter((v) => !visOff.has(v.name)).length || VIS.length} of ${VIS.length}`;
  els.visChips.replaceChildren(...VIS.map((v) => {
    const b = document.createElement('button');
    b.textContent = visFav.has(v.name) ? `♥ ${v.name}` : v.name;
    b.title = 'Click: in rotation or not. Right-click: favorite or not';
    b.classList.toggle('on', !visOff.has(v.name));
    b.addEventListener('click', () => {
      skipVis(v.name, !visOff.has(v.name));
    });
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); favVis(v.name, !visFav.has(v.name)); });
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
  if (secs > 0) autoTimer = setInterval(() => { if (!audio.paused && !isVideo) autoSwitchVis(); }, secs * 1000);
}
function setAutoVis(v) {
  autoVis = v;
  localStorage.setItem('autoVis', v);
  renderSeg(els.autoVis, v);
  restartAutoTimer();
}
/** A video (or a link with a picture): visuals instead of the picture, or the picture back. */
function showVisOverVideo(on) {
  if (on === visOverVideo) return;
  visOverVideo = on;
  setVideoMode(hasVideo);
  if (!on) return;
  if (miniOn && !miniVis) showMiniVis(true);
  resizeCanvas();
  showToast(VIS[visIndex].name);
}
$('vidBtn').addEventListener('click', () => showVisOverVideo(false));
els.visBtn.addEventListener('click', () => (isVideo ? showVisOverVideo(true) : nextVis()));
// Right-click ✦: jump straight to any visual (ones switched off in ⚙ are dimmed).
// From the right-click menu on the visuals, it opens where you clicked.
function openVisPicker(at, picked) {
  openMenu(els.visBtn, [
    { title: 'Visuals' },
    { grid: VIS.map((v, i) => ({ label: visFav.has(v.name) ? `♥ ${v.name}` : v.name, on: i === visIndex, off: visOff.has(v.name), action: () => { setVis(i); picked?.(); } })) },
  ], { at });
}
els.visBtn.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  openVisPicker(undefined, () => { if (isVideo) showVisOverVideo(true); });
});

// The part about visuals that the right-click menus of the full and the mini
// player share: step through them, and the ♥ for the one showing.
function visMenuParts(at, refresh, picked) {
  const name = () => VIS[visIndex].name;
  const favLabel = () => (visFav.has(name()) ? '♥ Remove from favorites' : '♥ Add to favorites');
  const update = () => { menuSet('mVisName', name()); menuSet('mFav', favLabel()); refresh?.(); };
  return {
    step: [
      { title: 'Visuals', value: { id: 'mVisName', text: name() } },
      { actions: true, chips: [
        { label: '‹ Previous', action: () => { prevVis(); update(); } },
        { label: 'Random', action: () => { randomVis(); update(); } },
        { label: 'Next ›', action: () => { nextVis(); update(); } },
      ] },
    ],
    pick: { label: 'Pick a visual…', key: '✦', action: () => setTimeout(() => openVisPicker(at, picked), 0) },
    fav: { label: favLabel(), id: 'mFav', keep: true, tip: 'Auto-switch can stick to your favorites', action: () => { favVis(name(), !visFav.has(name())); update(); } },
  };
}
// Right-click the visuals: step through them, jump to one, favorite or skip the
// one showing, auto-switch, the song's speed, plus snapshot, fullscreen and mini.
function openVisMenu(e) {
  e.preventDefault();
  if (isVideo || miniOn) return;
  const name = () => VIS[visIndex].name;
  const skipLabel = () => (visOff.has(name()) ? "Don't skip this visual" : 'Skip this visual');
  const refresh = () => menuSet('mKeep', skipLabel());
  const at = { x: e.clientX, y: e.clientY };
  const parts = visMenuParts(at, refresh);
  openMenu(els.canvas, [
    ...(hasVideo ? [{ label: 'Back to the video', action: () => showVisOverVideo(false) }, 'sep'] : []),
    ...parts.step,
    { title: 'Auto-switch' },
    { chips: [['off', 'Off'], ['song', 'Song'], ['60', '1 min'], ['300', '5 min']].map(([v, label]) => ({ label, on: autoVis === v, action: () => setAutoVis(v) })) },
    // Only once there's a favorite to switch to.
    ...(visFav.size ? [{ chips: [['all', 'All'], ['fav', '♥ Favorites only']].map(([v, label]) => ({ label, on: autoFrom === v, action: () => setAutoFrom(v) })) }] : []),
    // Not while listening to the PC: that sound isn't Driftwave's to speed up.
    ...(pcOn ? [] : ['sep', ...speedMenuItems()]),
    'sep',
    parts.pick,
    parts.fav,
    { label: skipLabel(), id: 'mKeep', keep: true, tip: 'Skipped visuals are passed over by V, ✦ and auto-switch. You can still pick them.', action: () => {
      skipVis(name(), !visOff.has(name()));
      refresh();
      menuSet('mFav', visFav.has(name()) ? '♥ Remove from favorites' : '♥ Add to favorites');
    } },
    { label: 'Snapshot', key: 'S', action: takeSnapshot },
    { label: isFullscreen ? 'Leave fullscreen' : 'Fullscreen', key: 'F', action: () => toggleFullscreen() },
    { label: 'Mini player', key: 'P', action: toggleMini },
    'sep', ...addMenuItems(),
  ], { at, compact: true });
}
els.canvas.addEventListener('contextmenu', openVisMenu);

// Click the visuals to pause/play (like a video, if Click to pause is on) and
// double-click for fullscreen. Modes switch with V / Shift+V or the ✦ button.
els.canvas.addEventListener('click', () => { if (!nothingOn()) videoClick(); });
els.canvas.addEventListener('dblclick', videoDblClick);

// ---------- Fullscreen ----------
let idleTimer = null;
// The window itself goes fullscreen (the whole screen, taskbar included).
let isFullscreen = false;
let queueWasOpen = false;
let fullscreenDone = null; // called when the window reports the change
function toggleFullscreen(on) {
  const want = typeof on === 'boolean' ? on : !isFullscreen;
  if (!window.driftwave?.setFullscreen || want === isFullscreen) return;
  switchWindow(async () => {
    if (want && miniOn) await changeMini(false);
    const done = new Promise((ok) => { fullscreenDone = ok; });
    window.driftwave.setFullscreen(want);
    await Promise.race([done, wait(1000)]);
  });
}
els.fsBtn.addEventListener('click', () => toggleFullscreen());
window.driftwave?.onFullscreen?.((on) => {
  isFullscreen = on;
  fullscreenDone?.();
  // Up next floats over the picture in fullscreen, so it starts closed there and
  // comes back as it was when you leave.
  if (on) { queueWasOpen = !els.queuePanel.classList.contains('hidden'); setQueueOpen(false); }
  else setQueueOpen(queueWasOpen);
  document.body.classList.toggle('fullscreen', on);
  els.fsBtn.classList.toggle('active', on);
  els.fsBtn.title = on ? 'Leave fullscreen (F or Esc)' : 'Fullscreen (F or double-click the visuals)';
  wake();
  fitFsBar();
  setTimeout(() => { resizeCanvas(); fitFsBar(); }, 50);
});
// In fullscreen the controls hide until you move the mouse.
// Keep the bar on screen even if the window came out bigger than the screen.
function fitFsBar() {
  const st = document.body.style;
  const b = isFullscreen ? Math.max(0, Math.round(innerHeight - screen.height)) : 0;
  const r = isFullscreen ? Math.max(0, Math.round(innerWidth - screen.width)) : 0;
  st.setProperty('--fs-cut-b', `${b}px`);
  st.setProperty('--fs-cut-r', `${r}px`);
  if (b || r) console.warn(`Fullscreen window is ${r}x${b}px bigger than the screen; keeping the bar in view`);
}
window.addEventListener('resize', fitFsBar);
function wake() {
  document.body.classList.add('awake');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => document.body.classList.remove('awake'), 2500);
}
document.addEventListener('mousemove', wake);
document.addEventListener('pointerdown', wake);
// The app also reports cursor moves itself, in case the page stops getting
// mouse events (seen in fullscreen on Windows), and keys show the bar too.
// Except V / Shift+V: switching visuals keeps the picture clear. (Shift on its
// own counts as a key press, so it has to stay quiet for Shift+V to work.)
const isVisKey = (e) => e.key === 'Shift' || (e.key.toLowerCase() === 'v' && !e.ctrlKey);
window.driftwave?.onCursorMoved?.(() => { if (isFullscreen) wake(); });
document.addEventListener('keydown', (e) => { if (isFullscreen && !isVisKey(e)) wake(); });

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

// ---------- Mini player visuals ----------
// The mini bar has no big visualizer, but it isn't dead: the cover art glows
// and swells with the beat, a soft aurora drifts behind the controls, and
// songs without cover art get a tiny live visualizer in the art square.
// Drawn at about 30 frames a second, and not at all while paused.
const miniGlowEl = $('miniGlow'), miniVizEl = $('miniViz');
const mg = miniGlowEl.getContext('2d'), mv = miniVizEl.getContext('2d');
let miniPh = 0, miniAcc = 0, miniRested = false;
const miniLevels = new Float32Array(12);
function drawMini(now, dt) {
  const playing = !!nowSound() && !nothingOn() && !nowPaused();
  if (!playing && miniRested) return;
  miniAcc += dt;
  if (playing && miniAcc < 1 / 32) return;
  const step = miniAcc;
  miniAcc = 0;
  const a = playing ? snapshot(nowSound(), now / 1000, step) : null;
  const beat = a ? Math.min(1, a.pulse * 0.75 + a.nb * 0.3) : 0;
  els.bar.style.setProperty('--beat', beat.toFixed(3));
  miniPh += step * (0.3 + (a ? a.nm * 0.7 : 0));
  // Aurora: drawn small; CSS blurs and stretches it.
  const w = miniGlowEl.width, h = miniGlowEl.height;
  mg.globalCompositeOperation = 'source-over';
  mg.fillStyle = '#13131d';
  mg.fillRect(0, 0, w, h);
  mg.globalCompositeOperation = 'lighter';
  const blob = (x, y, r, rgb, al) => {
    const gr = mg.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(${rgb},${al})`);
    gr.addColorStop(1, `rgba(${rgb},0)`);
    mg.fillStyle = gr;
    mg.fillRect(x - r, y - r, r * 2, r * 2);
  };
  const nb = a ? a.nb : 0, nm = a ? a.nm : 0, nt = a ? a.nt : 0;
  blob(w * (0.22 + 0.14 * Math.sin(miniPh)), h * (0.5 + 0.3 * Math.cos(miniPh * 1.3)), 30 + nb * 24, '139,124,255', 0.3 + beat * 0.5);
  blob(w * (0.78 + 0.14 * Math.cos(miniPh * 0.8)), h * (0.5 + 0.3 * Math.sin(miniPh * 1.1)), 28 + nt * 22, '62,230,200', 0.22 + nt * 0.4);
  blob(w * (0.5 + 0.28 * Math.sin(miniPh * 0.55)), h * 0.55, 22 + nm * 18, '100,150,255', 0.1 + nm * 0.3);
  // No cover art: a tiny visualizer, mirrored bars in Driftwave's colours.
  if (!els.thumb.classList.contains('show')) {
    const W = miniVizEl.width, H = miniVizEl.height, n = miniLevels.length;
    mv.clearRect(0, 0, W, H);
    const bw = W / (n * 1.6), gap = bw * 0.6;
    const x0 = (W - (n * bw + (n - 1) * gap)) / 2;
    for (let i = 0; i < n; i++) {
      let v = 0.06;
      if (a) {
        const f0 = Math.floor(2 + Math.pow(i / n, 1.8) * a.freq.length * 0.55);
        const f1 = Math.floor(2 + Math.pow((i + 1) / n, 1.8) * a.freq.length * 0.55);
        let sum = 0;
        for (let k = f0; k <= f1; k++) sum += a.freq[k];
        v = Math.max(0.06, sum / (f1 - f0 + 1) / 255);
      }
      miniLevels[i] += (v - miniLevels[i]) * (v > miniLevels[i] ? 0.6 : 0.15);
      const bh = Math.max(bw, miniLevels[i] * H * 0.72);
      const gr = mv.createLinearGradient(0, H / 2 - bh / 2, 0, H / 2 + bh / 2);
      gr.addColorStop(0, '#8b7cff');
      gr.addColorStop(1, '#3ee6c8');
      mv.fillStyle = gr;
      mv.beginPath();
      mv.roundRect(x0 + i * (bw + gap), H / 2 - bh / 2, bw, bh, bw / 2);
      mv.fill();
    }
  }
  miniRested = !playing;
}

// ---------- Render loop ----------
let lastT = performance.now();
let wasIdle = false;
let blank = true; // nothing drawn on the canvas since it was last cleared
let lastDraw = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = (now - lastT) / 1000;
  lastT = now;
  const W = els.canvas.width, H = els.canvas.height;
  // Minimized or covered: nothing to see, so draw nothing (the music carries on).
  if (document.hidden) return;
  renderSubs();
  drawSource(now);
  // Mini: just the glowing bar, unless its visualizer is open (music only).
  const mini = document.body.classList.contains('mini');
  if (mini) drawMini(now, dt);
  if (mini && (isVideo || !document.body.classList.contains('mini-vis'))) {
    // (The picture stays on the hidden canvas, so opening it carries straight on.)
    showMilkdrop(false);
    wasIdle = true;
    return;
  }
  if (!mini) miniRested = false;
  const idle = !nowSound() || nothingOn() || isVideo || flashNoteOpen;
  showMilkdrop(!idle && !!VIS[visIndex].external);
  if (idle) {
    // Clear once, then rest until there's something to draw.
    if (!blank) g.clearRect(0, 0, W, H);
    blank = true;
    wasIdle = true;
    return;
  }
  if (wasIdle) strain.restart();
  wasIdle = false;
  if (!mini) strain.frame(dt * 1000);
  if (now - lastDraw < lightGap()) return;
  const drawDt = Math.min(0.25, (now - lastDraw) / 1000);
  lastDraw = now;
  const a = snapshot(nowSound(), now / 1000, drawDt);
  a.rate = pcOn ? 1 : rateFor(active.track);
  if (VIS[visIndex].external) milkdropSend({ wave: a.wave, w: W, h: H });
  // Start every frame from a clean drawing state, and never let one bad frame
  // freeze the visuals: reset the visualizer and carry on.
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-over';
  blank = false;
  const t0 = performance.now();
  try {
    VIS[visIndex].draw(g, W, H, a);
  } catch (err) {
    console.warn('Visualizer error, restarting it:', err);
    VIS[visIndex].reset?.();
  }
  strain.drew(performance.now() - t0);
}
requestAnimationFrame(frame);

