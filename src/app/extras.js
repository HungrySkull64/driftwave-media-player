// Updates, default player, Private mode, the editor link.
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
  if (!localStorage.getItem('defaultAsked')) afterFlashNote(() => setTimeout(() => { if (!miniOn) defCard.classList.remove('hidden'); }, 1200));
})();

// Restore the auto-switch setting.
setAutoVis(autoVis);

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
      rate: rateFor(active.track),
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
