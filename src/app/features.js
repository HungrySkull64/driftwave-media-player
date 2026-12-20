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
// A small menu that opens just above a button. Items: { label, hint, on, off, action },
// { title }, 'sep', or { grid: [items] } for a two-column list.
const ctxMenu = $('ctxMenu');
function menuItem(it) {
  if (it === 'sep') { const d = document.createElement('div'); d.className = 'm-sep'; return d; }
  if (it.title) {
    const d = document.createElement('div'); d.className = 'm-title'; d.textContent = it.title;
    if (it.value) { const v = document.createElement('span'); v.className = 'm-val'; v.id = it.value.id; v.textContent = it.value.text; d.append(v); }
    return d;
  }
  // A row of choices that stays open, so you can see the change.
  // With `actions`, they're buttons that don't stay lit; a chip with `close` closes the menu.
  if (it.chips) {
    const d = document.createElement('div'); d.className = 'm-chips';
    d.classList.toggle('m-actions', !!it.actions);
    d.append(...it.chips.map((c) => {
      const b = document.createElement('button');
      b.className = 'm-chip'; b.textContent = c.label; b.classList.toggle('on', !!c.on);
      if (c.tip) b.title = c.tip;
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        d.querySelectorAll('.m-chip').forEach((x) => x.classList.toggle('on', x === b));
        if (c.close) closeMenu();
        c.action();
      });
      return b;
    }));
    return d;
  }
  if (it.slider) {
    const r = document.createElement('input');
    const o = it.slider;
    r.type = 'range'; r.className = 'm-slider'; r.min = o.min; r.max = o.max; r.step = o.step; r.value = o.value;
    setFill(r);
    r.addEventListener('input', () => { setFill(r); o.onInput(+r.value); });
    r.addEventListener('click', (e) => e.stopPropagation());
    return r;
  }
  if (it.grid) { const d = document.createElement('div'); d.className = 'm-grid'; d.append(...it.grid.map(menuItem)); return d; }
  const b = document.createElement('button');
  b.className = 'm-item';
  b.setAttribute('role', 'menuitem');
  b.classList.toggle('on', !!it.on);
  b.classList.toggle('off', !!it.off);
  b.textContent = it.label;
  if (it.hint) { const h = document.createElement('span'); h.className = 'm-hint'; h.textContent = it.hint; h.title = it.hint; b.append(h); }
  if (it.key) { const k = document.createElement('kbd'); k.className = 'm-key'; k.textContent = it.key; b.append(k); }
  if (it.cls) b.classList.add(it.cls);
  if (it.tip) b.title = it.tip;
  b.addEventListener('click', (e) => { e.stopPropagation(); if (!it.keep) closeMenu(); it.action(); });
  return b;
}
// With `at` ({ x, y }), the menu opens at that point instead (right-click on the picture).
function openMenu(anchor, items, at) {
  ctxMenu.classList.remove('compact');
  ctxMenu.replaceChildren(...items.map(menuItem));
  const r = anchor.getBoundingClientRect();
  ctxMenu.style.left = '0px';
  ctxMenu.style.top = '0px';
  const w = ctxMenu.offsetWidth, h = ctxMenu.offsetHeight;
  const left = Math.max(8, Math.min(window.innerWidth - w - 8, at ? at.x : r.left + r.width / 2 - w / 2));
  const top = at ? Math.max(8, Math.min(window.innerHeight - h - 8, at.y)) : Math.max(8, r.top - h - 8);
  ctxMenu.style.left = `${left}px`;
  ctxMenu.style.top = `${top}px`;
  ctxMenu.classList.add('show');
  ctxMenu.querySelector('.m-item.on, .m-item')?.focus({ preventScroll: false });
}
function closeMenu() { ctxMenu.classList.remove('show'); }
const menuOpen = () => ctxMenu.classList.contains('show');
document.addEventListener('click', (e) => { if (menuOpen() && !ctxMenu.contains(e.target)) closeMenu(); });
document.addEventListener('contextmenu', (e) => { if (menuOpen() && !ctxMenu.contains(e.target)) closeMenu(); }, true);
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
  const v = $('mZoomVal');
  if (v) v.textContent = `${view.scale.toFixed(1).replace(/\.0$/, '')}×`;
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
      { label: 'Files…', tip: 'Add files to Up next (Ctrl+O)', close: true, action: () => els.fileInput.click() },
      { label: 'Folder…', tip: 'Add a folder to Up next (Ctrl+Shift+O)', close: true, action: () => openFolder() },
      { label: 'Link…', tip: 'Play a link (Ctrl+L)', close: true, action: () => openUrlBox() },
    ] },
  ];
}
function openVideoMenu(e) {
  if (!isVideo || miniOn) return;
  e.preventDefault();
  const fmtSpeed = (v) => `${v}×`;
  const items = [
    { title: 'Picture', value: { id: 'mZoomVal', text: `${view.scale.toFixed(1).replace(/\.0$/, '')}×` } },
    { chips: FITS.map(([fit, label]) => ({ label, on: view.fit === fit, action: () => setFit(fit) })) },
    { slider: { min: 1, max: 4, step: 0.1, value: view.scale, onInput: (v) => setScale(v) } },
    { title: 'Speed', value: { id: 'mSpeedVal', text: fmtSpeed(speed) } },
    { slider: { min: 0, max: SPEEDS.length - 1, step: 1, value: SPEEDS.indexOf(speed), onInput: (i) => {
      setSpeed(SPEEDS[i]); $('mSpeedVal').textContent = fmtSpeed(SPEEDS[i]);
    } } },
  ];
  if (langSel.options.length > 1) {
    items.push({ title: 'Language' }, { chips: [...langSel.options].map((o) => ({ label: o.textContent, on: o.selected, action: () => {
      langSel.value = o.value; langSel.dispatchEvent(new Event('change'));
    } })) });
  }
  const t = tracks[current];
  items.push('sep',
    ...(t?.subsList?.length ? [{ label: t.subIdx !== null && t.subIdx >= 0 ? 'Subtitles off' : 'Subtitles on', key: 'C', action: toggleSubs }] : []),
    { label: 'Snapshot', key: 'S', action: takeSnapshot },
    { label: isFullscreen ? 'Leave fullscreen' : 'Fullscreen', key: 'F', action: () => toggleFullscreen() },
    { label: 'Mini player', key: 'P', action: toggleMini },
    'sep', ...addMenuItems());
  openMenu($('stage'), items, { x: e.clientX, y: e.clientY });
  ctxMenu.classList.add('compact');
}
// Anywhere else on the picture (like the empty screen before anything plays).
$('stage').addEventListener('contextmenu', (e) => {
  if (e.defaultPrevented || miniOn) return;
  e.preventDefault();
  openMenu($('stage'), [
    ...addMenuItems(),
    'sep',
    { label: isFullscreen ? 'Leave fullscreen' : 'Fullscreen', key: 'F', action: () => toggleFullscreen() },
  ], { x: e.clientX, y: e.clientY });
  ctxMenu.classList.add('compact');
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
let miniBusy = false;
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function toggleMini() {
  if (!window.driftwave?.setMini || miniBusy) return;
  miniBusy = true;
  try {
    closeSettings();
    // Fade out, let the window glide to its new size, fade back in.
    document.body.classList.add('morph');
    await wait(90);
    if (!miniOn) {
      // The mini bar has no room for the link box, Save menu or shortcut sheet.
      if (!els.urlBox.classList.contains('hidden')) closeUrlBox();
      $('dlMenu').classList.add('hidden');
      toggleKeys(false);
      closeMenu();
      showInfo(false);
    }
    miniOn = await window.driftwave.setMini(!miniOn, miniKind());
    document.body.classList.toggle('mini', miniOn);
    if (miniOn && current !== -1) $('miniTime').textContent = `${fmt(audio.currentTime)} / ${durText()}`;
    requestAnimationFrame(updateMarquee);
    miniBtn.title = miniOn ? 'Back to the full player (P)' : 'Mini player, stays on top (P)';
    document.body.classList.remove('morph');
    resizeCanvas();
    wake();
  } finally {
    document.body.classList.remove('morph');
    miniBusy = false;
  }
}
miniBtn.addEventListener('click', toggleMini);
$('miniFullBtn').addEventListener('click', toggleMini);
// With a video, the mini player can drop the picture and be just the bar (remembered).
let miniVideo = localStorage.getItem('miniVideo') !== 'off';
// With music, the picture above the bar is the visualizer (hidden at first).
// One button beside the volume shows or hides the picture for both, and
// ✦ beside repeat switches to the next visual (greyed out for videos).
let miniVis = localStorage.getItem('miniVis') === 'on';
const miniKind = () => ((isVideo ? miniVideo : miniVis) ? 'video' : 'audio');
const miniVisBtn = $('miniVisBtn'), miniVidBtn = $('miniVidBtn');
function syncMiniPicBtn() {
  const shown = isVideo ? miniVideo : miniVis;
  miniVidBtn.classList.toggle('flip', !shown);
  document.body.classList.toggle('mini-pic', shown);
  miniVidBtn.title = shown ? `Hide the ${isVideo ? 'video' : 'visualizer'} (just the bar)` : `Show the ${isVideo ? 'video' : 'visualizer'}`;
}
function showMiniVis(on) {
  miniVis = on;
  localStorage.setItem('miniVis', on ? 'on' : 'off');
  document.body.classList.toggle('mini-vis', on);
  syncMiniPicBtn();
  if (miniOn) window.driftwave?.setMiniKind?.(miniKind());
  requestAnimationFrame(updateMarquee);
}
function showMiniVideo(on) {
  miniVideo = on;
  localStorage.setItem('miniVideo', on ? 'on' : 'off');
  document.body.classList.toggle('mini-novid', !on);
  syncMiniPicBtn();
  if (miniOn) window.driftwave?.setMiniKind?.(miniKind());
  requestAnimationFrame(updateMarquee);
}
miniVidBtn.addEventListener('click', () => (isVideo ? showMiniVideo(!miniVideo) : showMiniVis(!miniVis)));
// ✦: next visual; if the visualizer is hidden, show it first.
miniVisBtn.addEventListener('click', () => { if (isVideo) return; if (!miniVis) showMiniVis(true); else nextVis(); });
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
  const t = tracks[current];
  const tags = t.tags || {};
  $('infoTitle').textContent = t.name;
  $('infoArtist').textContent = tags.artist || '';
  $('infoAlbum').textContent = [tags.album, tags.year].filter(Boolean).join(' · ');
  if (tags.picture) $('infoArt').src = tags.picture;
  infoArtBox.classList.toggle('has-art', !!tags.picture);
  const ext = (t.filename.split('.').pop() || '').toUpperCase();
  const v = companionFor && companion.videoWidth ? companion : audio;
  const facts = [
    ['Type', t.live ? 'Live stream' : `${t.stream ? 'Link' : ext}${isVideo ? ' video' : ' audio'}`],
    ['Length', audio.duration === Infinity ? 'Live' : fmt(audio.duration)],
  ];
  if (isVideo && v.videoWidth) facts.push(['Picture', `${v.videoWidth} × ${v.videoHeight}`]);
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
  if (on && (current === -1 || document.body.classList.contains('mini'))) return;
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

// ---------- Playlist links ----------
// Each video in a playlist joins Up next straight away; its stream is only
// looked up when it's about to play (stream links expire after a few hours).
const LINK_TTL = 4 * 3600e3;
function linkFields(res, link) {
  return {
    url: res.url, videoUrl: res.videoUrl || null, fallbackUrl: res.fallbackUrl || null, safeUrl: res.safeUrl || null,
    stream: true, live: res.live, pageUrl: res.pageUrl || link, start: res.start || 0, subs: res.subs || [],
    origLang: res.origLang || null,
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
function playPending(i, autoplay, goingBack = false) {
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
    if (ok) return playIndex(current, autoplay, goingBack);
    els.subtitle.textContent = `Can't play this one (${t.failed}), skipping…`;
    setTimeout(() => { if (tracks[current] === t && current < tracks.length - 1) next(); }, 2000);
  });
}
/** While one plays, quietly look up the next playlist entry. */
function prefetchNext() {
  const n = tracks[nextIndex()];
  if (n?.pending && !n.resolving) setTimeout(() => { if (tracks[nextIndex()] === n && n.pending) resolveLater(n); }, 4000);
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

