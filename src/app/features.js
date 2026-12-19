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
    showToast(r?.ok ? 'Snapshot saved to Pictures › Driftwave (right-click 📷 to open)' : `Couldn't save the snapshot${r?.error ? `: ${r.error}` : ''}`, 2200);
  } finally {
    document.body.classList.remove('snapping');
    snapping = false;
  }
}
snapBtn.addEventListener('click', takeSnapshot);
// Right-click: open the folder, with the latest snapshot selected.
snapBtn.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  window.driftwave?.showSnapshots?.();
});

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
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
    closeSettings();
    // Fade out, let the window glide to its new size, fade back in.
    document.body.classList.add('morph');
    await wait(90);
    miniOn = await window.driftwave.setMini(!miniOn);
    document.body.classList.toggle('mini', miniOn);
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

