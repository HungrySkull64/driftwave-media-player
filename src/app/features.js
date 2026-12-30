// Sleep timer, snapshots, mini player, playlist links, chapters, shortcut sheet.
'use strict';
// Classic script: shares the global scope with the other files in src/app (loaded in order by index.html).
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
  if (pcOn) { if (!nowPaused()) { pcCommand('pause'); showToast('Sleep timer: stopped', 3000); } return; }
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

// ---------- Right-click menus ----------
// Menus open in a small window of their own (src/menu/), so they can reach past
// the player's edges. Items:
//   { label, hint, key, on, off, tip, keep, id, action }  a line to click (`keep`
//       leaves the menu open; `id` lets menuSet change its label)
//   { title, value: { id, text } }    a small heading, with a value on the right
//   { chips: [{ label, on, tip, close, action }], actions }   a row of choices
//       that stays open (`actions`: buttons that don't stay lit; `close` closes)
//   { slider: { min, max, step, value, onInput } }
//   { grid: [items] }                 a two-column list
//   'sep'                             a line
// openMenu(anchor, items, { at: {x, y}, compact }): above the anchor button, or
// at the mouse with `at`. `compact` is the narrow right-click style.
let menuActs = new Map(), menuGen = 0, menuIsOpen = false;
function menuData(it) {
  const act = (fn) => { const id = `a${menuActs.size + 1}`; menuActs.set(id, fn); return id; };
  if (it === 'sep') return 'sep';
  if (it.title) return { t: 'title', text: it.title, value: it.value || null };
  if (it.chips) {
    return { t: 'chips', actions: !!it.actions, chips: it.chips.map((c) => ({
      id: act(c.action), label: c.label, on: !!c.on, tip: c.tip || '', close: !!c.close,
    })) };
  }
  if (it.slider) {
    const o = it.slider;
    return { t: 'slider', id: act(o.onInput), min: o.min, max: o.max, step: o.step, value: o.value };
  }
  if (it.grid) return { t: 'grid', items: it.grid.map(menuData) };
  return {
    t: 'item', id: act(it.action), sid: it.id || null, label: it.label, on: !!it.on, off: !!it.off,
    hint: it.hint || '', key: it.key || '', tip: it.tip || '', keep: !!it.keep,
  };
}
function openMenu(anchor, items, opts = {}) {
  if (!window.driftwave?.showMenu) return;
  menuActs = new Map();
  const data = items.map(menuData);
  const r = anchor.getBoundingClientRect();
  menuIsOpen = true;
  window.driftwave.showMenu({
    gen: ++menuGen, items: data, compact: !!opts.compact, at: opts.at || null,
    anchor: { x: r.left, y: r.top, w: r.width, h: r.height },
  });
}
function closeMenu() {
  if (!menuIsOpen) return;
  menuIsOpen = false;
  window.driftwave.hideMenu();
}
const menuOpen = () => menuIsOpen;
/** Change a value or label in the open menu (zoom, speed, the visual's name…). */
function menuSet(id, text) { if (menuIsOpen) window.driftwave.setMenuText(id, text); }
window.driftwave?.onMenuPick?.((id, value) => { const fn = menuActs.get(id); if (fn) fn(value); });
window.driftwave?.onMenuClosed?.((gen) => { if (gen === menuGen) menuIsOpen = false; });
// A click or right-click anywhere in the player, Esc, or leaving the window closes it.
document.addEventListener('click', () => { if (menuOpen()) closeMenu(); });
document.addEventListener('contextmenu', () => { if (menuOpen()) closeMenu(); }, true);
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && menuOpen()) { e.stopPropagation(); closeMenu(); } }, true);
window.addEventListener('resize', closeMenu);
window.addEventListener('blur', closeMenu);

// ---------- Snapshot (S) ----------
// Saves what's on screen as a PNG in Pictures\Driftwave: the video frame at
// full resolution, or the visualizer as it looks right now.
const snapBtn = $('snapBtn'), flash = $('flash');
const toPng = (c) => new Promise((resolve) => { try { c.toBlob((b) => resolve(b), 'image/png'); } catch { resolve(null); } });
let snapping = false;
async function takeSnapshot() {
  if (nothingOn() || snapping || !window.driftwave?.saveSnapshot) return;
  snapping = true;
  const t = nowTrack();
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
    showToast(r?.ok ? 'Snapshot saved (right-click 📷 to open the folder)' : `Couldn't save the snapshot${r?.error ? `: ${r.error}` : ''}`, 2200);
  } finally {
    document.body.classList.remove('snapping');
    snapping = false;
  }
}
snapBtn.addEventListener('click', takeSnapshot);
// Right-click: show the last one, open the folder, or pick another folder.
snapBtn.addEventListener('contextmenu', async (e) => {
  e.preventDefault();
  const dw = window.driftwave;
  if (!dw?.showSnapshots) return;
  const dir = await dw.snapshotDir();
  openMenu(snapBtn, [
    { title: 'Snapshots' },
    { label: 'Take a snapshot', hint: 'Or press S', action: takeSnapshot },
    'sep',
    { label: 'Show the last snapshot', action: () => dw.showSnapshots('last') },
    { label: 'Open the snapshots folder', hint: dir, action: () => dw.showSnapshots('folder') },
    { label: 'Save snapshots to…', hint: 'Choose another folder', action: async () => {
      const d = await dw.chooseSnapshotDir();
      showToast(`Snapshots go to ${d}`, 2600);
    } },
  ]);
});

// ---------- Right-click on the video ----------
// A compact menu: how the picture fits, a zoom slider (drag the picture to look
// around once zoomed, or Ctrl+scroll over it), speed, language, subtitles and
// the usual picture actions. The zoom stays for the session.
const FITS = [['contain', 'Fit'], ['cover', 'Fill'], ['fill', 'Stretch']];
const fitSeg = $('fitSeg');
const view = { fit: ['contain', 'cover', 'fill'].includes(localStorage.getItem('vfit')) ? localStorage.getItem('vfit') : 'contain', scale: 1, x: 0, y: 0 };
function setFit(fit) {
  view.fit = fit;
  localStorage.setItem('vfit', fit);
  renderSeg(fitSeg, fit);
  applyView();
}
fitSeg.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setFit(b.dataset.v); });
function applyView() {
  const st = $('stage').style, r = $('stage').getBoundingClientRect();
  // Keep the picture covering the screen: it can only move as far as it's zoomed.
  const mx = (view.scale - 1) * r.width / 2, my = (view.scale - 1) * r.height / 2;
  view.x = Math.max(-mx, Math.min(mx, view.x));
  view.y = Math.max(-my, Math.min(my, view.y));
  st.setProperty('--vfit', view.fit);
  st.setProperty('--vzoom', view.scale);
  st.setProperty('--vpanx', `${view.x}px`);
  st.setProperty('--vpany', `${view.y}px`);
  document.body.classList.toggle('zoomed', view.scale > 1.001);
  menuSet('mZoomVal', `${view.scale.toFixed(1).replace(/\.0$/, '')}×`);
}
function setScale(s, at) {
  const r = $('stage').getBoundingClientRect();
  const old = view.scale;
  view.scale = Math.max(1, Math.min(4, s));
  // Zoom toward the mouse when there is one.
  if (at) {
    const cx = at.x - r.left - r.width / 2, cy = at.y - r.top - r.height / 2;
    const k = view.scale / old;
    view.x = cx - (cx - view.x) * k;
    view.y = cy - (cy - view.y) * k;
  }
  applyView();
}
window.addEventListener('resize', applyView);
setFit(view.fit);
// The picture menus end with a quick way to add more: files or a folder join
// Up next, a link plays right away.
function addMenuItems() {
  return [
    { title: 'Add' },
    { actions: true, chips: [
      { label: 'Files…', tip: 'Add files to Up next (Ctrl+O)', close: true, action: () => openFilesDialog() },
      { label: 'Folder…', tip: 'Add a folder to Up next (Ctrl+Shift+O)', close: true, action: () => openFolder() },
      { label: 'Link…', tip: 'Play a link (Ctrl+L)', close: true, action: () => openUrlBox() },
    ] },
  ];
}
// The speed slider, for a video and for a song (visuals.js) alike.
function speedMenuItems() {
  const text = (v) => `${v}×`;
  return [
    { title: 'Speed', value: { id: 'mSpeedVal', text: text(speed) } },
    { slider: { min: 0, max: SPEEDS.length - 1, step: 1, value: SPEEDS.indexOf(speed), onInput: (i) => {
      setSpeed(SPEEDS[i]); menuSet('mSpeedVal', text(SPEEDS[i]));
    } } },
  ];
}
function openVideoMenu(e) {
  if (!isVideo || miniOn) return;
  e.preventDefault();
  const items = [
    { title: 'Picture', value: { id: 'mZoomVal', text: `${view.scale.toFixed(1).replace(/\.0$/, '')}×` } },
    { chips: FITS.map(([fit, label]) => ({ label, on: view.fit === fit, action: () => setFit(fit) })) },
    { slider: { min: 1, max: 4, step: 0.1, value: view.scale, onInput: (v) => setScale(v) } },
    ...speedMenuItems(),
  ];
  if (langSel.options.length > 1) {
    items.push({ title: 'Language' }, { chips: [...langSel.options].map((o) => ({ label: o.textContent, on: o.selected, action: () => {
      langSel.value = o.value; langSel.dispatchEvent(new Event('change'));
    } })) });
  }
  const t = tracks[current];
  items.push('sep',
    ...(t?.subsList?.length ? [{ label: t.subIdx !== null && t.subIdx >= 0 ? 'Subtitles off' : 'Subtitles on', key: 'C', action: toggleSubs }] : []),
    { label: 'Show visualizer', key: 'V', tip: 'Watch the visuals react to this instead of the picture', action: () => showVisOverVideo(true) },
    { label: 'Snapshot', key: 'S', action: takeSnapshot },
    { label: isFullscreen ? 'Leave fullscreen' : 'Fullscreen', key: 'F', action: () => toggleFullscreen() },
    { label: 'Mini player', key: 'P', action: toggleMini },
    'sep', ...addMenuItems());
  openMenu($('stage'), items, { at: { x: e.clientX, y: e.clientY }, compact: true });
}
// Anywhere else on the picture (like the empty screen before anything plays).
$('stage').addEventListener('contextmenu', (e) => {
  if (e.defaultPrevented || miniOn) return;
  e.preventDefault();
  openMenu($('stage'), [
    ...addMenuItems(),
    'sep',
    { label: isFullscreen ? 'Leave fullscreen' : 'Fullscreen', key: 'F', action: () => toggleFullscreen() },
  ], { at: { x: e.clientX, y: e.clientY }, compact: true });
});
// Scroll over the picture for volume, like VLC; Ctrl+scroll over a video zooms
// toward the mouse.
$('stage').addEventListener('wheel', (e) => {
  e.preventDefault();
  if (e.ctrlKey) {
    if (isVideo && !miniOn) setScale(view.scale * Math.exp(-e.deltaY / 600), { x: e.clientX, y: e.clientY });
    return;
  }
  const s = wheelSteps(e);
  if (s) stepVolume(s);
}, { passive: false });
for (const el of [...document.querySelectorAll('.deck'), companion]) el.addEventListener('contextmenu', openVideoMenu);

// ---------- Mini player (P) ----------
// A small window that stays on top; the controls appear when you move the mouse.
const miniBtn = $('miniBtn');
let miniOn = false;
let windowBusy = false;
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
// (The timer is for a hidden window, which gets no frames.)
const nextFrame = () => new Promise((ok) => { requestAnimationFrame(ok); setTimeout(ok, 100); });
async function toggleMini() {
  if (!window.driftwave?.setMini || windowBusy) return;
  await switchWindow(() => changeMini(!miniOn));
}
/** The page has its new size (the window's own report can come a moment earlier), or 60 ms went by. */
async function sizeLanded(w, h) {
  const until = performance.now() + 60;
  while (innerWidth === w && innerHeight === h && performance.now() < until) await wait(4);
}
/**
 * Between mini, regular and fullscreen: a blink of a fade, just enough to hide
 * the window changing size. It has to feel instant, so nothing here waits
 * longer than it must: the picture cuts out at once, and only the way back in
 * is a (very short) fade.
 */
async function switchWindow(change) {
  if (windowBusy) return;
  windowBusy = true;
  try {
    closeSettings();
    closeMenu();
    document.body.classList.add('morph');
    // Two frames: one draws the empty player, the next means it's on screen.
    await nextFrame();
    await nextFrame();
    const w = innerWidth, h = innerHeight;
    await change();
    await sizeLanded(w, h);
    // Lay out and draw once at the new size before anything shows again.
    resizeCanvas(true);
    fitFsBar();
    await nextFrame();
    wake();
  } finally {
    document.body.classList.remove('morph');
    windowBusy = false;
  }
}
async function changeMini(on) {
  if (on) {
    // The mini bar has no room for the link box, Save menu or shortcut sheet.
    if (!els.urlBox.classList.contains('hidden')) closeUrlBox();
    $('dlMenu').classList.add('hidden');
    toggleKeys(false);
    showInfo(false);
  }
  miniOn = await window.driftwave.setMini(on, miniKind());
  document.body.classList.toggle('mini', miniOn);
  if (miniOn && !nothingOn()) $('miniTime').textContent = nowLength() ? `${fmt(nowTime())} / ${durText()}` : '';
  requestAnimationFrame(updateMarquee);
  miniBtn.title = miniOn ? 'Back to the full player (P)' : 'Mini player, stays on top (P)';
}
miniBtn.addEventListener('click', toggleMini);
$('miniFullBtn').addEventListener('click', toggleMini);
// With a video, the mini player can drop the picture and be just the bar (remembered).
let miniVideo = localStorage.getItem('miniVideo') !== 'off';
// With music, the picture above the bar is the visualizer (hidden at first).
// One button beside the volume shows or hides the picture for both, and
// ✦ beside repeat switches to the next visual (greyed out for videos).
let miniVis = localStorage.getItem('miniVis') === 'on';
// The bar under the picture can be a thin one with only the essentials (remembered).
let miniSlim = localStorage.getItem('miniSlim') === 'on';
const miniKind = () => (!(isVideo ? miniVideo : miniVis) ? 'audio' : miniSlim ? 'slim' : 'video');
const miniVisBtn = $('miniVisBtn'), miniVidBtn = $('miniVidBtn'), miniSlimBtn = $('miniSlimBtn');
function syncMiniPicBtn() {
  const shown = isVideo ? miniVideo : miniVis;
  miniVidBtn.classList.toggle('flip', !shown);
  document.body.classList.toggle('mini-pic', shown);
  miniSlimBtn.title = miniSlim ? 'Back to the regular mini player' : `Just the ${isVideo ? 'video' : 'visualizer'} and a thin bar`;
  miniVidBtn.title = shown ? `Hide the ${isVideo ? 'video' : 'visualizer'} (just the bar)` : `Show the ${isVideo ? 'video' : 'visualizer'}`;
}
/**
 * Change the mini player's layout in one step. Growing: the page is drawn first,
 * out of sight, and then the window grows to show it. Shrinking: the window
 * shrinks first, and the page tidies up after it. The window never goes through
 * sizes in between, where the page can't keep up on Windows.
 */
const MINI_ORDER = ['audio', 'slim', 'video']; // from the smallest window to the largest
let miniLaid = 'audio';
async function fitMiniPic() {
  const page = () => {
    document.body.classList.toggle('mini-vis', miniVis);
    document.body.classList.toggle('mini-novid', !miniVideo);
    miniLaid = miniKind();
    document.body.classList.toggle('mini-slim', miniLaid === 'slim');
    requestAnimationFrame(updateMarquee);
  };
  if (!miniOn) return page();
  const from = miniLaid, to = miniKind();
  const grows = MINI_ORDER.indexOf(to) >= MINI_ORDER.indexOf(from);
  // Only the bar changes: hold the picture still while the window catches up.
  document.body.classList.toggle('mini-hold', from !== to && from !== 'audio' && to !== 'audio');
  if (grows) { page(); await nextFrame(); }
  // Asked for again after the wait: a quick second click may have changed it.
  const w = innerWidth, h = innerHeight;
  await window.driftwave?.setMiniKind?.(miniKind());
  if (from !== to) await sizeLanded(w, h);
  page();
  document.body.classList.remove('mini-hold');
}
/** The thin bar on or off; if the picture is hidden, it opens too. */
function showMiniSlim(on) {
  miniSlim = on;
  localStorage.setItem('miniSlim', on ? 'on' : 'off');
  if (isVideo) showMiniVideo(true); else showMiniVis(true);
}
function showMiniVis(on) {
  miniVis = on;
  localStorage.setItem('miniVis', on ? 'on' : 'off');
  syncMiniPicBtn();
  fitMiniPic();
}
function showMiniVideo(on) {
  miniVideo = on;
  localStorage.setItem('miniVideo', on ? 'on' : 'off');
  syncMiniPicBtn();
  fitMiniPic();
}
miniVidBtn.addEventListener('click', () => (isVideo ? showMiniVideo(!miniVideo) : showMiniVis(!miniVis)));
miniSlimBtn.addEventListener('click', () => showMiniSlim(!miniSlim));
// ✦: next visual; if the visualizer is hidden, show it first.
miniVisBtn.addEventListener('click', () => { if (isVideo) return showVisOverVideo(true); if (!miniVis) showMiniVis(true); else nextVis(); });
showMiniVis(miniVis);
showMiniVideo(miniVideo);

// Drag the mini player by its picture (video or visualizer), or a zoomed video
// to look around it; a click still pauses.
const stageEl = $('stage');
let dragAt = null, dragged = false;
stageEl.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  // Mini: move the window. Zoomed video: move the picture.
  const pan = !miniOn && isVideo && view.scale > 1.001;
  if (!miniOn && !pan) return;
  dragAt = { x: e.screenX, y: e.screenY, id: e.pointerId, pan, vx: view.x, vy: view.y };
  dragged = false;
});
stageEl.addEventListener('pointermove', (e) => {
  if (!dragAt) return;
  const dx = e.screenX - dragAt.x, dy = e.screenY - dragAt.y;
  if (!dragged && Math.hypot(dx, dy) < 4) return;
  if (!dragged) {
    dragged = true;
    clearTimeout(clickTimer);
    try { stageEl.setPointerCapture(dragAt.id); } catch { /* ignore */ }
    if (!dragAt.pan) window.driftwave?.miniDrag?.('start');
    else document.body.classList.add('panning');
  }
  if (dragAt.pan) { view.x = dragAt.vx + dx; view.y = dragAt.vy + dy; applyView(); }
  else window.driftwave?.miniDrag?.('move', dx, dy);
});
function endMiniDrag() {
  document.body.classList.remove('panning');
  if (dragAt && dragged && !dragAt.pan) window.driftwave?.miniDrag?.('end');
  dragAt = null;
}
stageEl.addEventListener('pointerup', endMiniDrag);
stageEl.addEventListener('pointercancel', endMiniDrag);
// The click that ends a drag isn't a pause.
stageEl.addEventListener('click', (e) => { if (dragged) { e.stopPropagation(); dragged = false; } }, true);

// The window's own – ▢ ✕ (top right; in mini they appear when the mouse is over it).
$('wMin').addEventListener('click', () => window.driftwave?.winCtl('min'));
$('wMax').addEventListener('click', () => window.driftwave?.winCtl('max'));
$('wClose').addEventListener('click', () => window.driftwave?.winCtl('close'));
window.driftwave?.onMaximized?.((on) => { $('wMax').title = on ? 'Restore' : 'Maximize'; });
// Scroll anywhere on the bar to change the volume (the time bar seeks).
els.bar = $('bar');
els.bar.addEventListener('wheel', (e) => {
  if (e.target === els.seek || e.target === els.volume) return;
  e.preventDefault();
  const s = wheelSteps(e);
  if (s) stepVolume(s);
}, { passive: false });


// ---------- Song details (hover the song in the bar) ----------
// A card grows smoothly out of the bottom-left corner. A short pause before it
// opens means it doesn't flash up when the mouse just passes by.
const infoCard = $('infoCard'), infoArtBox = infoCard.querySelector('.info-art');
let infoTimer = null;
function fillInfo() {
  const t = nowTrack();
  const tags = t.tags || {};
  $('infoTitle').textContent = t.name;
  $('infoArtist').textContent = tags.artist || '';
  $('infoAlbum').textContent = [tags.album, tags.year].filter(Boolean).join(' · ');
  if (tags.picture) $('infoArt').src = tags.picture;
  infoArtBox.classList.toggle('has-art', !!tags.picture);
  if (pcOn) { $('infoFacts').replaceChildren(); return; }
  const ext = (t.filename.split('.').pop() || '').toUpperCase();
  const v = companionFor && companion.videoWidth ? companion : audio;
  const facts = [
    ['Type', t.live ? 'Live stream' : `${t.stream ? 'Link' : ext}${hasVideo ? ' video' : ' audio'}`],
    ['Length', audio.duration === Infinity ? 'Live' : fmt(audio.duration)],
  ];
  if (hasVideo && v.videoWidth) facts.push(['Picture', `${v.videoWidth} × ${v.videoHeight}`]);
  if (t.chapters?.length) facts.push(['Chapters', String(t.chapters.length)]);
  facts.push(['In Up next', `${current + 1} of ${tracks.length}`]);
  if (t.pageUrl) { try { facts.push(['From', new URL(t.pageUrl).hostname.replace(/^www\./, '')]); } catch { /* ignore */ } }
  else if (t.path) facts.push(['Folder', t.path.split(/[\\/]/).slice(-2, -1)[0] || t.path]);
  $('infoFacts').replaceChildren(...facts.flatMap(([k, val]) => {
    const dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = k; dd.textContent = val; dd.title = val;
    return [dt, dd];
  }));
}
function showInfo(on) {
  clearTimeout(infoTimer);
  if (on && (nothingOn() || document.body.classList.contains('mini'))) return;
  infoTimer = setTimeout(() => {
    if (on) { fillInfo(); els.nowCard.classList.remove('show'); }
    infoCard.classList.toggle('show', on);
  }, on ? 160 : 140);
}
const nowPlayingEl = $('nowPlaying');
nowPlayingEl.addEventListener('mouseenter', () => showInfo(true));
nowPlayingEl.addEventListener('mouseleave', () => showInfo(false));
infoCard.addEventListener('mouseenter', () => clearTimeout(infoTimer));
infoCard.addEventListener('mouseleave', () => showInfo(false));

// ---------- Links in Up next ----------
// Every link (or video in a playlist) joins Up next straight away; its stream is
// only looked up when it's about to play (stream links expire after a few hours).
const LINK_TTL = 4 * 3600e3;
/**
 * The sharpest picture worth asking for: 1080p, or 1440p/4K when the screen
 * shows that many pixels and the graphics card plays it without effort.
 */
async function sharpestPicture() {
  const lines = Math.min(screen.width, screen.height) * (window.devicePixelRatio || 1);
  for (const [res, width, from] of [[2160, 3840, 1600], [1440, 2560, 1200]]) {
    if (lines <= from) continue;
    try {
      const r = await navigator.mediaCapabilities.decodingInfo({ type: 'file', video: {
        contentType: 'video/webm; codecs="vp09.00.51.08"', width, height: res, bitrate: 2e7, framerate: 60 } });
      if (r.supported && r.smooth && r.powerEfficient) return res;
    } catch { /* can't tell: stay at 1080p */ }
  }
  return 1080;
}
const lookUpLink = async (link) => window.driftwave.resolveUrl(link, await sharpestPicture());
function linkFields(res, link) {
  return {
    url: res.url, videoUrl: res.videoUrl || null, previewUrl: res.previewUrl || null, fallbackUrl: res.fallbackUrl || null, safeUrl: res.safeUrl || null,
    stream: true, live: res.live, pageUrl: res.pageUrl || link, start: res.start || 0, subs: res.subs || [],
    origLang: res.origLang || null, hlsUrls: res.hlsUrls || [], maxRes: res.maxRes || 1080,
    res: res.res || 0, safeRes: res.safeRes || 0, limited: !!res.limited, readyAt: res.readyAt || 0,
    resolvedAt: Date.now(),
  };
}
// A link that was just looked up hasn't tried anything yet.
const FRESH_LINK = { triedFallback: false, triedSafe: false, triedCache: false, waited: false, retries: 0, picRetries: 0 };
const pendingTrack = (link, name) => ({ file: null, filename: name, name, url: null, stream: true, pending: true, pageUrl: link });
const nameOfLink = (l) => l.replace(/^https?:\/\/(www\.)?/i, '');

// Playlists are read page by page: `onPart` gets each batch of videos.
const listReaders = new Map();
let listCount = 0;
window.driftwave?.onListPart?.((m) => listReaders.get(m.id)?.(m));
function readList(link, onPart, known = false) {
  const id = ++listCount;
  listReaders.set(id, onPart);
  const done = window.driftwave.openList(id, link, known).catch((e) => ({ ok: false, error: e.message })).finally(() => listReaders.delete(id));
  return { done, stop: () => { listReaders.delete(id); window.driftwave.closeList(id); } };
}

/** Put songs into Up next at a place, without disturbing the one that's playing. */
function insertTracks(at, list, remove = 0) {
  if (!list.length) return;
  tracks.splice(at, remove, ...list);
  if (at + remove <= current) current += list.length - remove;
  dragFrom = -1; // everything below has moved
  renderQueue();
  if (current !== -1 && !tracks[current].pending) updateNowPlaying();
  prefetchNext();
}

/**
 * Fill Up next from a playlist link while its first video already plays. `t` is
 * either a stand-in that the videos replace, or (`t.list` false) the one video the
 * link names, which the others go around. Resolves as soon as there's something
 * to play: true, or false if it's no playlist or can't be read (`t.failed`).
 */
function fillPlaylist(t, link) {
  t.filling ??= new Promise((ready) => {
    const own = t.list ? null : linkId(link);
    let mine = [t];              // what came from this playlist, in order
    let early = own ? [] : null; // came before the link's own video was found
    let n = 0;
    const addAfter = (list) => {
      const last = mine.findLast((x) => tracks.includes(x));
      if (!last) return reader.stop(); // you cleared them away: no need for the rest
      insertTracks(tracks.indexOf(last) + 1, list);
      mine.push(...list);
    };
    const reader = readList(link, ({ entries }) => {
      let list = entries.map((e) => {
        const name = e.title || nameInLink(e.url);
        return { ...pendingTrack(e.url, name || `Track ${n + 1}`), fromList: ++n, nameless: !name };
      });
      if (early) {
        const at = list.findIndex((x) => linkId(x.pageUrl) === own);
        if (at < 0) { early.push(...list); return; }
        const before = [...early, ...list.slice(0, at)];
        early = null;
        if (tracks.includes(t)) insertTracks(tracks.indexOf(t), before);
        if (t.pending && !t.named) { t.name = t.filename = list[at].name; renderQueue(); if (tracks[current] === t) els.title.textContent = t.name; }
        list = list.slice(at + 1);
      } else if (mine[0] === t && t.list) {
        const i = tracks.indexOf(t);
        if (i < 0) return reader.stop();
        if (i === current) t.unfolded = list[0];
        // Its first video takes the stand-in's place, so `current` stays right.
        tracks[i] = list[0];
        mine = [list[0]];
        list = list.slice(1);
        ready(true);
      }
      if (list.length) addAfter(list); else { renderQueue(); prefetchNext(); }
    }, t.list);
    reader.done.then((res) => {
      if (early?.length && tracks.includes(t)) addAfter(early); // its own video wasn't on the list
      if (!res.ok) { t.failed = res.error; t.locked = !!res.locked && t.list; }
      if (t.list && tracks.includes(t)) { t.name = t.filename = nameOfLink(link); renderQueue(); } // nothing came through
      if (res.ok && res.count && !res.stopped && !t.fromList) showToast(`Added ${res.more && !res.mix ? 'the first ' : ''}${res.count} from “${res.title || 'the playlist'}”`, 2500);
      else if (!res.ok && own) showToast(`Couldn't read the playlist: ${res.error}`, 4000);
      nameTracks(mine.filter((x) => x.nameless));
      t.filling = null;
      ready(false); // (does nothing if videos came through)
    });
  });
  return t.filling;
}

/** Name links in Up next, one after another, where the site tells a name without a full look. */
async function nameTracks(list) {
  for (const t of list) {
    const title = t.pending && tracks.includes(t) && await window.driftwave.linkTitle(t.pageUrl);
    if (!title || !t.pending) continue;
    t.name = t.filename = title;
    t.named = true;
    if (dragFrom < 0) renderQueue();
    if (tracks[current] === t) els.title.textContent = title;
  }
}

/** Add links to Up next. They get their names (and playlists their videos) in the background. */
async function addLinks(links, playNow, isList = false) {
  const list = links.map((l) => {
    const t = pendingTrack(l, nameOfLink(l));
    t.list = isList || playlistKind(l) === 'list';
    if (t.list) t.name = t.filename = 'Reading the playlist…';
    return t;
  });
  addTracks(list, playNow);
  prefetchNext();
  // One link to a video in a playlist: that video, and the playlist around it.
  // Among several links, such a link means just the video.
  if (links.length === 1 && playlistKind(links[0]) === 'both') fillPlaylist(list[0], links[0]);
  const waiting = (t) => t.pending && !t.resolving && tracks.includes(t);
  // YouTube tells a video's name right away; anything else needs a full look.
  const quick = (t) => !t.list && siteName(t.pageUrl) === 'YouTube';
  const nameOthers = async () => { for (const t of list) if (!quick(t) && waiting(t)) await resolveLater(t); };
  await Promise.all([nameTracks(list.filter(quick)), nameOthers()]);
}
/** Look up a link's stream (or a playlist's videos, which then take its place). */
function resolveLater(t) {
  t.list ??= playlistKind(t.pageUrl) === 'list'; // e.g. from a saved playlist file
  t.resolving ??= (async () => {
    t.failed = null;
    t.locked = false;
    if (t.list) {
      if (await fillPlaylist(t, t.pageUrl) || t.failed) return false;
      t.list = false; // a single link after all
    }
    const res = await lookUpLink(t.pageUrl).catch((e) => ({ ok: false, error: e.message }));
    if (res?.list) { // the address didn't say so, but it's a playlist
      t.list = true;
      if (!await fillPlaylist(t, t.pageUrl)) t.failed ||= 'nothing in it can be played';
      return false;
    }
    // A playlist passes over songs that only have a preview; on its own, the link plays it.
    const teaser = res?.ok && res.preview && t.fromList;
    if (!res?.ok || teaser) {
      t.failed = teaser ? 'only a short preview of it is free' : res?.error || 'no answer';
      t.locked = teaser || !!res?.locked;
      if (t.locked) renderQueue();
      return false;
    }
    Object.assign(t, linkFields(res, t.pageUrl), FRESH_LINK, { pending: false, playedOk: false });
    if (res.title && !(res.direct && t.fromList)) { t.name = res.title; t.filename = res.title; }
    delete t.subsList; delete t.subIdx;
    renderQueue();
    return true;
  })().finally(() => { t.resolving = null; });
  return t.resolving;
}
/** A link that played fine and then broke for good: look it up again and carry on from the same spot. */
async function lookUpAgain(t, at) {
  t.lookedAgain = Date.now();
  t.lookingAgain = true;
  const res = await lookUpLink(t.pageUrl).catch(() => null);
  t.lookingAgain = false;
  if (res?.ok) Object.assign(t, linkFields(res, t.pageUrl), FRESH_LINK, { start: at, startDone: false, resumed: false });
  if (tracks[current] !== t || active.track !== t) return;
  if (!res?.ok) { audio.dispatchEvent(new Event('error')); return; } // on to the simple stream
  setCompanion(null);
  setCompanion(t);
  loadDeck(active, t);
  audio.play().catch(() => {});
}
/** Play a playlist entry: look it up first, then start it. */
function playPending(i, autoplay, goingBack = false) {
  const t = tracks[i];
  ensureAudioGraph();
  cancelFade();
  holdPicture();
  decks.forEach(unloadDeck);
  setCompanion(null);
  current = i;
  setVideoMode(hasVideo && expectsVideo(t));
  renderQueue();
  updateNowPlaying();
  updatePlayButton();
  updateDownloadButton();
  els.subtitle.textContent = 'Finding the stream…';
  // The one before wasn't free either: look a little further ahead at the same time.
  if (tracks[i - 1]?.locked && !shuffle) tracks.slice(i + 1, i + 3).forEach((x) => { if (x.pending && x.fromList && !x.locked) resolveLater(x); });
  resolveLater(t).then((ok) => {
    if (t.unfolded && tracks[current] === t.unfolded) return playIndex(current, autoplay, goingBack);
    if (tracks[current] !== t) return;
    if (ok) return playIndex(current, autoplay, goingBack);
    // Songs that aren't free are passed over at once. Another failure shows for a moment.
    const more = t.locked ? nextIndex() >= 0 : current < tracks.length - 1;
    els.subtitle.textContent = `Can't play this one (${t.failed})${more ? ', skipping…' : ''}`;
    if (more && t.locked && t.fromList) return next();
    pictureFailed();
    if (more) setTimeout(() => { if (tracks[current] === t) next(); }, 2000);
  });
}
/** While one plays, quietly look up the next playlist entry. */
function prefetchNext() {
  const n = tracks[nextIndex()];
  if (n?.pending && !n.resolving) setTimeout(async () => {
    if (tracks[nextIndex()] !== n || !n.pending) return;
    await resolveLater(n);
    if (n.locked) prefetchNext(); // on to the one after it
  }, tracks.some((t) => t.locked) ? 500 : 4000);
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

