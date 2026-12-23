// Updates, Open URL (Ctrl+L), downloads.
'use strict';
// Classic script: shares the global scope with the other files in src/app (loaded in order by index.html).
// ---------- Updates (in ⚙) ----------
// Driftwave only looks for a new version when you press the button.
const upd = { app: $('appVer'), yt: $('ytVer'), check: $('checkUpd'), ytBtn: $('ytUpd'), status: $('updStatus') };
let updReady = false;
async function refreshUpdateInfo() {
  if (!window.driftwave?.updateInfo) return;
  const i = await window.driftwave.updateInfo();
  upd.app.textContent = `v${i.version}`;
  upd.yt.textContent = i.ytVersion ? i.ytVersion : '(downloads on first link)';
}
els.settingsBtn.addEventListener('click', () => { if (!updReady) { updReady = true; refreshUpdateInfo(); } });
upd.check.addEventListener('click', async () => {
  if (upd.check.classList.contains('go')) {
    upd.check.disabled = true;
    const r = await window.driftwave.installUpdate();
    if (!r.ok) { upd.status.textContent = r.error; upd.check.disabled = false; }
    return;
  }
  upd.check.disabled = true;
  upd.status.textContent = 'Checking…';
  const r = await window.driftwave.checkUpdate();
  upd.check.disabled = false;
  if (!r.ok) { upd.status.textContent = `Couldn't check: ${r.error}`; return; }
  if (r.available) {
    upd.status.textContent = `${r.latest} is out.`;
    upd.check.textContent = r.canInstall ? `Install ${r.latest}` : 'Open download page';
    upd.check.classList.add('go');
  } else {
    upd.status.textContent = r.note || "You're on the latest version.";
  }
});
upd.ytBtn.addEventListener('click', async () => {
  upd.ytBtn.disabled = true;
  upd.status.textContent = 'Updating yt-dlp…';
  const r = await window.driftwave.updateYtDlp();
  upd.ytBtn.disabled = false;
  upd.status.textContent = r.ok ? `yt-dlp is up to date (${r.ytVersion}).` : `Couldn't update yt-dlp: ${r.error}`;
  if (r.ok) upd.yt.textContent = r.ytVersion;
});
window.driftwave?.onUpdateStatus?.((text) => { upd.status.textContent = text; });

// Tell the main process we're ready for files opened from Explorer.
window.driftwave?.ready();

// ---------- Open URL (experimental, Ctrl+L) ----------
// After you paste a link, two choices show up: Stream (Enter) or Download
// (video, or audio as MP3 or M4A), which saves it without playing it.
const urlActions = $('urlActions'), urlDlBtn = $('urlDl'), urlDlOpts = $('urlDlOpts');
const looksLikeLink = (s) => /^https?:\/\/\S+\.\S+/i.test(s.trim());
function showUrlActions() {
  const ok = looksLikeLink(els.urlInput.value);
  urlActions.classList.toggle('hidden', !ok);
  if (!ok) showUrlDl(false);
}
async function showUrlDl(on) {
  urlDlOpts.classList.toggle('hidden', !on);
  urlDlBtn.setAttribute('aria-expanded', String(on));
  urlDlBtn.classList.toggle('on', on);
  showUrlSub(null);
  if (on) $('urlDir').textContent = `Saves to ${await window.driftwave.downloadDir()}`;
}
// "Video" opens Best / 1080p / 720p, "Audio" opens MP3 / M4A (one at a time).
function showUrlSub(which) {
  for (const k of ['Video', 'Audio']) {
    $(`url${k}Opts`).classList.toggle('hidden', k !== which);
    $(`url${k}`).setAttribute('aria-expanded', String(k === which));
  }
}
for (const k of ['Video', 'Audio']) {
  $(`url${k}`).addEventListener('click', () => showUrlSub($(`url${k}Opts`).classList.contains('hidden') ? k : null));
}
function openUrlBox() {
  els.urlBox.classList.remove('hidden');
  els.urlStatus.textContent = '';
  els.urlStatus.classList.remove('error');
  showUrlActions();
  els.urlInput.select();
  els.urlInput.focus();
}
function closeUrlBox() {
  els.urlBox.classList.add('hidden');
  els.urlInput.blur();
}
$('urlClose').addEventListener('click', closeUrlBox);
// Clicking anywhere outside the box (and its Stream / Download choices) closes
// it. It stays open while a link is being looked up, so the result can show,
// and switching to another app to copy a link doesn't close it.
document.addEventListener('pointerdown', (e) => {
  if (els.urlBox.classList.contains('hidden') || els.urlInput.disabled) return;
  if (els.urlBox.contains(e.target) || e.target.closest?.('#linkBtn')) return;
  closeUrlBox();
});
els.urlInput.addEventListener('input', showUrlActions);
els.urlInput.addEventListener('keydown', (e) => {
  e.stopPropagation();               // don't trigger player shortcuts while typing
  if (e.key === 'Escape') return closeUrlBox();
  if (e.key === 'Enter') streamLink();
});
$('urlStream').addEventListener('click', streamLink);
urlDlBtn.addEventListener('click', () => showUrlDl(urlDlOpts.classList.contains('hidden')));
$('urlDirChange').addEventListener('click', async () => { $('urlDir').textContent = `Saves to ${await window.driftwave.chooseDownloadDir()}`; });
$('urlTerms').addEventListener('click', (e) => {
  e.preventDefault();
  els.urlStatus.classList.remove('error');
  els.urlStatus.textContent = "Many sites' terms don't allow downloading, and most music and video is copyrighted. Save your own content, public-domain or Creative Commons material, or things you otherwise have permission to keep.";
});
let dlFromBox = false;
for (const b of urlDlOpts.querySelectorAll('.url-opt[data-mode]')) {
  b.addEventListener('click', async () => {
    const link = els.urlInput.value.trim();
    if (!looksLikeLink(link) || dl.busy) return;
    dl.busy = dlFromBox = true;
    dl.btn.classList.add('busy');
    dl.btn.style.setProperty('--p', 0);
    updateDownloadButton();
    urlDlOpts.querySelectorAll('.url-opt').forEach((x) => (x.disabled = true));
    els.urlStatus.classList.remove('error');
    els.urlStatus.textContent = 'Starting…';
    await window.driftwave.download(link, b.dataset.mode);
    dl.busy = false;
    dl.btn.classList.remove('busy');
    urlDlOpts.querySelectorAll('.url-opt').forEach((x) => (x.disabled = false));
    updateDownloadButton();
  });
}
async function streamLink() {
  const link = els.urlInput.value.trim();
  if (!link || els.urlInput.disabled) return; // already looking this one up
  els.urlStatus.classList.remove('error');
  els.urlStatus.textContent = 'Finding the stream… (the first YouTube/Twitch link takes a little longer)';
  els.urlInput.disabled = true;
  const res = await window.driftwave.resolveUrl(link);
  els.urlInput.disabled = false;
  if (!res.ok) {
    els.urlStatus.textContent = `Couldn't play that link: ${res.error}`;
    els.urlStatus.classList.add('error');
    els.urlInput.focus();
    return;
  }
  if (res.playlist) {
    addTracks(res.entries.map((e, i) => ({
      file: null, filename: e.title || `Track ${i + 1}`, name: e.title || `Track ${i + 1}`, url: null,
      stream: true, pending: true, pageUrl: e.url,
    })), true);
    showToast(`Added ${res.entries.length} from “${res.title}”`, 2500);
  } else {
    addTracks([{ file: null, filename: res.title, name: res.title, ...linkFields(res, link) }], true);
  }
  els.urlInput.value = '';
  closeUrlBox();
}

// ---------- Default player ----------
// Windows only lets apps open its Default apps page, so that's what both the
// one-time card (first launch) and ⚙ › App › Default player do.
const defCard = $('defCard');
function closeDefCard() { defCard.classList.add('hidden'); localStorage.setItem('defaultAsked', '1'); }
async function openDefaultApps() {
  closeDefCard();
  if (!await window.driftwave.openDefaultApps()) showToast("Couldn't open Windows settings", 2000);
}
$('defYes').addEventListener('click', openDefaultApps);
$('defNo').addEventListener('click', closeDefCard);
$('defBtn').addEventListener('click', openDefaultApps);
(async () => {
  if (!await window.driftwave?.canSetDefault?.()) return;
  $('defRow').classList.remove('hidden');
  if (!localStorage.getItem('defaultAsked')) setTimeout(() => { if (!miniOn) defCard.classList.remove('hidden'); }, 1200);
})();

// Restore the auto-switch setting.
setAutoVis(autoVis);

// ---------- Download (only while a link is playing) ----------
const dl = {
  btn: $('dlBtn'), menu: $('dlMenu'), dir: $('dlDir'), status: $('dlStatus'),
  busy: false, lastFile: null,
};
function updateDownloadButton() {
  const t = tracks[current];
  const can = !!(t && t.pageUrl && !t.live) && !pcOn;
  dl.btn.classList.toggle('hidden', !can && !dl.busy);
  if (!can && !dl.busy) dl.menu.classList.add('hidden');
}
dl.btn.addEventListener('click', async (e) => {
  e.stopPropagation();
  dl.menu.classList.toggle('hidden');
  if (!dl.menu.classList.contains('hidden')) showDlSub(null);
  if (!dl.menu.classList.contains('hidden')) dl.dir.textContent = `Saves to ${await window.driftwave.downloadDir()}`;
});
document.addEventListener('click', (e) => {
  if (!dl.menu.classList.contains('hidden') && !dl.menu.contains(e.target) && e.target !== dl.btn) dl.menu.classList.add('hidden');
});
$('dlChange').addEventListener('click', async () => {
  dl.dir.textContent = `Saves to ${await window.driftwave.chooseDownloadDir()}`;
});
$('dlTerms').addEventListener('click', (e) => {
  e.preventDefault();
  dl.status.classList.remove('error');
  dl.status.textContent = "Many sites' terms don't allow downloading, and most music and video is copyrighted. Save your own content, public-domain or Creative Commons material, or things you otherwise have permission to keep.";
});
// "Save video" opens Best / 1080p / 720p, "Save audio" opens MP3 / M4A.
function showDlSub(which) {
  for (const k of ['Video', 'Audio']) {
    $(`dl${k}Opts`).classList.toggle('hidden', k !== which);
    $(`dl${k}`).setAttribute('aria-expanded', String(k === which));
  }
}
for (const k of ['Video', 'Audio']) {
  $(`dl${k}`).addEventListener('click', () => showDlSub($(`dl${k}Opts`).classList.contains('hidden') ? k : null));
}
for (const b of dl.menu.querySelectorAll('.dl-opt')) {
  b.addEventListener('click', async () => {
    const t = tracks[current];
    if (!t?.pageUrl || dl.busy) return;
    dl.busy = true;
    dl.btn.classList.add('busy');
    dl.btn.style.setProperty('--p', 0);
    dl.menu.querySelectorAll('.dl-opt').forEach((x) => (x.disabled = true));
    dl.status.classList.remove('error');
    dl.status.textContent = 'Starting…';
    await window.driftwave.download(t.pageUrl, b.dataset.mode);
    dl.busy = false;
    dl.btn.classList.remove('busy');
    dl.menu.querySelectorAll('.dl-opt').forEach((x) => (x.disabled = false));
    updateDownloadButton();
  });
}
// Hovering ⬇ while it saves shows a live bubble: percent, speed, size, time left.
const dlTip = $('dlTip');
let dlPart = 1, dlLastPct = 0, dlTipText = '';
const fmtBytes = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(0, Math.round(b / 1e3))} KB`);
const fmtLeft = (s) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min left` : s >= 60 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')} left` : `${Math.round(s)} s left`);
function dlProgressText(m) {
  // Videos come down as picture, then sound: a new part starts back near 0%.
  if (m.pct < dlLastPct - 50) dlPart++;
  dlLastPct = m.pct;
  const bits = [`${Math.round(m.pct)}%`];
  if (m.speed) bits.push(`${fmtBytes(m.speed)}/s`);
  if (m.total) bits.push(`${fmtBytes(m.done || 0)} of ${fmtBytes(m.total)}`);
  if (m.eta != null && m.pct < 100) bits.push(fmtLeft(m.eta));
  return `Saving${dlPart > 1 ? ` part ${dlPart}` : ''} ${bits.join(' · ')}`;
}
function placeDlTip() {
  const r = dl.btn.getBoundingClientRect(), w = dlTip.offsetWidth;
  dlTip.style.left = `${Math.max(6, Math.min(innerWidth - w - 6, r.left + r.width / 2 - w / 2))}px`;
  dlTip.style.top = `${r.top - dlTip.offsetHeight - 8}px`;
}
function showDlTip(on) {
  dlTip.classList.toggle('show', on && dl.busy && !!dlTipText);
  if (on) placeDlTip();
}
dl.btn.addEventListener('mouseenter', () => showDlTip(true));
dl.btn.addEventListener('mouseleave', () => showDlTip(false));
window.driftwave?.onDownloadStatus((m) => {
  if (m.state === 'progress') {
    if (m.pct === 0 && !m.speed && !m.total) { dlPart = 1; dlLastPct = 0; }
    dlTipText = dlProgressText(m);
  }
  if (dlFromBox) linkBoxStatus(m);
  if (m.state === 'progress') {
    dl.status.textContent = dlTipText;
    dlTip.textContent = dlTipText;
    dl.btn.removeAttribute('title'); // the live bubble replaces the slow system tooltip
    if (dlTip.classList.contains('show')) placeDlTip();
    else if (dl.btn.matches(':hover')) showDlTip(true);
    dl.btn.style.setProperty('--p', Math.max(0, Math.min(100, m.pct)));
  } else if (m.state === 'status') {
    dl.status.textContent = m.text;
  } else if (m.state === 'done') {
    dl.lastFile = m.file;
    dl.btn.title = 'Save this link';
    dl.status.replaceChildren('Saved. ', showInFolderBtn());
    if (!dlFromBox) dl.menu.classList.remove('hidden');
  } else if (m.state === 'error') {
    dl.btn.title = 'Save this link';
    dl.status.textContent = `Couldn't save: ${m.error}`;
    dl.status.classList.add('error');
    if (!dlFromBox) dl.menu.classList.remove('hidden');
  }
  if (m.state === 'done' || m.state === 'error') { dlFromBox = false; dlTipText = ''; dlTip.classList.remove('show'); }
});
function showInFolderBtn() {
  const show = document.createElement('button');
  show.className = 'link';
  show.textContent = 'Show in folder';
  show.addEventListener('click', () => window.driftwave.showFile(dl.lastFile));
  return show;
}
// A download started from the link box reports there (and on the ⬇ ring in the bar).
function linkBoxStatus(m) {
  const st = els.urlStatus;
  st.classList.toggle('error', m.state === 'error');
  if (m.state === 'progress') st.textContent = dlTipText || `Saving… ${Math.round(m.pct)}%`;
  else if (m.state === 'status') st.textContent = m.text;
  else if (m.state === 'done') { dl.lastFile = m.file; st.replaceChildren('Saved. ', showInFolderBtn()); }
  else if (m.state === 'error') st.textContent = `Couldn't save: ${m.error}`;
}
updateDownloadButton();


// ---------- Private mode ----------
// On: Windows doesn't keep track of what Driftwave plays (recent files, the
// taskbar list, song names in the media overlay and window title).
// "clear traces" removes the music and video entries already there.
(async () => {
  const info = await window.driftwave?.privacyInfo?.();
  if (!info?.available) return;
  const seg = $('privSeg');
  const apply = (on) => {
    privateMode = on;
    renderSeg(seg, on ? 'on' : 'off');
    if (!nothingOn()) { updateNowPlaying(); updateMediaSession(); }
  };
  $('privRow').classList.remove('hidden');
  apply(info.on);
  seg.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const on = b.dataset.v === 'on';
    apply(on);
    await window.driftwave.setPrivate(on);
    showToast(on ? "Private mode on: Windows won't keep track of what you play" : 'Private mode off', 2600);
  });
  $('privClear').addEventListener('click', async () => {
    const n = await window.driftwave.clearTraces();
    showToast(n ? `Cleared ${n} recent ${n === 1 ? 'entry' : 'entries'} from Windows` : 'Nothing to clear', 2200);
  });
})();


// ---------- Editor link ----------
// Lets another app on this computer (a video editor, say) open files here, play,
// pause, seek and follow the playhead, over a local pipe that the app process
// runs (src/main/editorlink.js). Off unless turned on in ⚙. Protocol: docs/editor-link.md.
(() => {
  const api = window.driftwave;
  if (!api?.linkInfo) return;
  const seg = $('linkSeg');
  let editors = 0;
  let ticker = null;

  const linkState = () => {
    const t = tracks[current];
    return {
      file: t ? t.filename : null,
      path: t?.path || null,
      link: t?.pageUrl || null,
      title: t ? t.name : null,
      time: t ? +audio.currentTime.toFixed(3) : 0,
      duration: t && isFinite(audio.duration) ? +audio.duration.toFixed(3) : null,
      paused: !t || audio.paused,
      video: !!t && audio.videoWidth > 0,
      width: t ? audio.videoWidth : 0,
      height: t ? audio.videoHeight : 0,
      rate: audio.playbackRate,
    };
  };
  const tell = () => { if (editors) api.linkEvent({ event: 'state', ...linkState() }); };
  const tick = () => {
    clearInterval(ticker);
    ticker = null;
    if (editors && current !== -1 && !audio.paused) {
      ticker = setInterval(() => api.linkEvent({ event: 'time', time: +audio.currentTime.toFixed(3) }), 100);
    }
  };
  for (const d of decks) {
    for (const type of ['play', 'pause', 'seeked', 'loadedmetadata', 'ratechange', 'emptied']) {
      d.el.addEventListener(type, (e) => { if (isActive(e)) { tell(); tick(); } });
    }
    d.el.addEventListener('ended', (e) => { if (isActive(e) && editors) api.linkEvent({ event: 'ended', file: tracks[current]?.filename || null }); });
  }

  const noFile = { ok: false, error: 'Nothing is open' };
  const commands = {
    state: () => linkState(),
    play: () => { if (current === -1) return noFile; play(); return {}; },
    pause: () => { pause(); return {}; },
    toggle: () => { if (current === -1) return noFile; if (audio.paused) play(); else pause(); return {}; },
    open: (a) => {
      const now = tracks[current];
      // Already playing that file: just go to the time.
      if (now?.path === a.path) {
        if (a.at !== undefined && isFinite(audio.duration)) audio.currentTime = Math.max(0, Math.min(audio.duration, a.at));
        if (a.paused) pause(); else play();
        return {};
      }
      if (!MEDIA_EXT.test(a.name) && !VIDEO_EXT.test(a.name)) return { ok: false, error: 'Not a music or video file' };
      const t = { file: null, filename: a.name, name: prettyName(a.name), url: a.url, path: a.path };
      if (a.at > 0) { t.start = a.at; t.startDone = false; }
      tracks.push(t);
      renderQueue();
      els.empty.classList.add('hidden');
      loadTags(t);
      playIndex(tracks.length - 1, !a.paused);
      return {};
    },
    seek: (a) => {
      if (current === -1) return noFile;
      if (fadeTimer) cancelFade();
      const end = isFinite(audio.duration) ? audio.duration : Infinity;
      audio.currentTime = Math.max(0, Math.min(end, a.time));
      return {};
    },
    step: (a) => {
      if (current === -1) return noFile;
      pause();
      const fps = Math.max(1, Math.min(240, a.fps || 30));
      const end = isFinite(audio.duration) ? audio.duration : Infinity;
      audio.currentTime = Math.max(0, Math.min(end, audio.currentTime + a.frames / fps));
      return {};
    },
    speed: (a) => {
      if (!SPEEDS.includes(a.rate)) return { ok: false, error: `rate must be one of ${SPEEDS.join(', ')}` };
      setSpeed(a.rate);
      return {};
    },
  };
  api.onLinkCmd((n, cmd, args) => {
    let result;
    try { result = commands[cmd] ? commands[cmd](args || {}) : { ok: false, error: 'Unknown command' }; } catch (err) { result = { ok: false, error: err.message || String(err) }; }
    api.linkReply(n, result);
  });
  api.onLinkClients((count) => { editors = count; tell(); tick(); });

  const apply = (info) => {
    renderSeg(seg, info.on ? 'on' : 'off');
    $('linkRow').title = info.on ? `Editors connect at ${info.address} (protocol ${info.protocol})` : '';
  };
  api.linkInfo().then((info) => { editors = info.editors || 0; apply(info); tick(); });
  seg.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const info = await api.setLink(b.dataset.v === 'on');
    apply(info);
    showToast(info.on ? 'Editor link on: apps on this computer can control Driftwave' : 'Editor link off', 2600);
  });
})();
