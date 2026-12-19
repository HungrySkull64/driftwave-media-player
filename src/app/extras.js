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
function openUrlBox() {
  els.urlBox.classList.remove('hidden');
  els.urlStatus.textContent = '';
  els.urlStatus.classList.remove('error');
  els.urlInput.select();
  els.urlInput.focus();
}
function closeUrlBox() {
  els.urlBox.classList.add('hidden');
  els.urlInput.blur();
}
$('urlClose').addEventListener('click', closeUrlBox);
els.urlInput.addEventListener('keydown', async (e) => {
  e.stopPropagation();               // don't trigger player shortcuts while typing
  if (e.key === 'Escape') return closeUrlBox();
  if (e.key !== 'Enter') return;
  const link = els.urlInput.value.trim();
  if (!link) return;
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
});

// Restore the auto-switch setting.
setAutoVis(autoVis);

// ---------- Download (only while a link is playing) ----------
const dl = {
  btn: $('dlBtn'), menu: $('dlMenu'), dir: $('dlDir'), status: $('dlStatus'),
  busy: false, lastFile: null,
};
function updateDownloadButton() {
  const t = tracks[current];
  const can = !!(t && t.pageUrl && !t.live);
  dl.btn.classList.toggle('hidden', !can && !dl.busy);
  if (!can && !dl.busy) dl.menu.classList.add('hidden');
}
dl.btn.addEventListener('click', async (e) => {
  e.stopPropagation();
  dl.menu.classList.toggle('hidden');
  if (!dl.menu.classList.contains('hidden')) showAudioOpts(false);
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
// "Save audio" opens a choice of MP3 (first) or M4A.
const dlAudio = $('dlAudio'), dlAudioOpts = $('dlAudioOpts');
function showAudioOpts(on) {
  dlAudioOpts.classList.toggle('hidden', !on);
  dlAudio.setAttribute('aria-expanded', String(on));
}
dlAudio.addEventListener('click', () => showAudioOpts(dlAudioOpts.classList.contains('hidden')));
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
window.driftwave?.onDownloadStatus((m) => {
  if (m.state === 'progress') {
    dl.status.textContent = `Saving… ${Math.round(m.pct)}%`;
    dl.btn.title = `Saving… ${Math.round(m.pct)}%`;
    dl.btn.style.setProperty('--p', Math.max(0, Math.min(100, m.pct)));
  } else if (m.state === 'status') {
    dl.status.textContent = m.text;
  } else if (m.state === 'done') {
    dl.lastFile = m.file;
    dl.btn.title = 'Save this link';
    dl.status.replaceChildren('Saved. ');
    const show = document.createElement('button');
    show.className = 'link';
    show.textContent = 'Show in folder';
    show.addEventListener('click', () => window.driftwave.showFile(dl.lastFile));
    dl.status.append(show);
    dl.menu.classList.remove('hidden');
  } else if (m.state === 'error') {
    dl.btn.title = 'Save this link';
    dl.status.textContent = `Couldn't save: ${m.error}`;
    dl.status.classList.add('error');
    dl.menu.classList.remove('hidden');
  }
});
updateDownloadButton();

