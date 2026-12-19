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

function resizeCanvas() {
  const dpr = window.devicePixelRatio || 1;
  const r = els.canvas.getBoundingClientRect();
  // Hidden (e.g. while a video plays): keep the old size instead of shrinking to 1×1.
  // While the window glides in or out of mini mode, wait until it lands.
  if (r.width < 2 || r.height < 2 || document.body.classList.contains('morph')) return;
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
// Right-click ✦: jump straight to any visual (ones switched off in ⚙ are dimmed).
els.visBtn.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (isVideo) return;
  openMenu(els.visBtn, [
    { title: 'Visuals' },
    { grid: VIS.map((v, i) => ({ label: v.name, on: i === visIndex, off: visOff.has(v.name), action: () => setVis(i) })) },
  ]);
});

// Click the visuals to pause/play (like a video, if Click to pause is on) and
// double-click for fullscreen. Modes switch with V / Shift+V or the ✦ button.
els.canvas.addEventListener('click', () => { if (current !== -1) videoClick(); });
els.canvas.addEventListener('dblclick', videoDblClick);

// ---------- Fullscreen ----------
let idleTimer = null;
// The window itself goes fullscreen (the whole screen, taskbar included).
let isFullscreen = false;
function toggleFullscreen(on) {
  window.driftwave?.setFullscreen?.(typeof on === 'boolean' ? on : !isFullscreen);
}
els.fsBtn.addEventListener('click', () => toggleFullscreen());
window.driftwave?.onFullscreen?.((on) => {
  isFullscreen = on;
  document.body.classList.toggle('fullscreen', on);
  els.fsBtn.classList.toggle('active', on);
  els.fsBtn.title = on ? 'Leave fullscreen (F or Esc)' : 'Fullscreen (F or double-click the visuals)';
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
let wasIdle = false;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = (now - lastT) / 1000;
  lastT = now;
  const W = els.canvas.width, H = els.canvas.height;
  // Minimized or covered: nothing to see, so draw nothing (the music carries on).
  if (document.hidden) return;
  renderSubs();
  // The mini bar has no visuals: nothing to draw.
  const idle = !analyser || current === -1 || isVideo || document.body.classList.contains('mini');
  showMilkdrop(!idle && !!VIS[visIndex].external);
  if (idle) {
    // Clear once, then rest until there's something to draw.
    if (!wasIdle) g.clearRect(0, 0, W, H);
    wasIdle = true;
    return;
  }
  wasIdle = false;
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

