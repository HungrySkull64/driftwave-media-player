// Saving links: the ⬇ button and its menu, and the queue that saves one after another.
'use strict';
// Classic script: shares the global scope with the other files in src/app (loaded in order by index.html).
const dl = {
  btn: $('dlBtn'), menu: $('dlMenu'), dir: $('dlDir'), status: $('dlStatus'),
  busy: false, lastFile: null,
  waiting: [],           // still to save: { link, mode, title }
  now: null,             // the one being saved
  lists: new Set(),      // playlists still being read
  wake: null,            // more to save arrived while it waited for one of those
  total: 0, done: 0, failed: [], stopped: false,
  text: '', error: false, // what the menu (and the link box) say
  inBox: false,          // the link box shows the progress too
};
const TERMS_TEXT = "Downloads are meant for royalty-free or non-copyrighted material, your own content, or things you have permission to save. Most music and video online is copyrighted, and many sites don't allow downloading. What you save is your responsibility.";

/** Before the first download: say what saving is for. Goes on once that's accepted (and never asks again). */
const saveNote = $('saveNote');
let afterNote = null;
function beforeSaving(go) {
  if (localStorage.getItem('saveNoteRead')) return go();
  afterNote = go;
  saveNote.classList.remove('hidden');
  $('saveYes').focus();
}
function closeSaveNote(accepted) {
  const go = afterNote;
  afterNote = null;
  saveNote.classList.add('hidden');
  if (!accepted) return;
  localStorage.setItem('saveNoteRead', '1');
  go?.();
}
$('saveYes').addEventListener('click', () => closeSaveNote(true));
$('saveNo').addEventListener('click', () => closeSaveNote(false));
saveNote.addEventListener('keydown', (e) => {
  e.stopPropagation(); // no player shortcuts meanwhile
  if (e.key === 'Escape') closeSaveNote(false);
});

/** Is a link playing that can be saved? */
const canSave = () => !!(tracks[current]?.pageUrl && !tracks[current].live) && !pcOn;
function updateDownloadButton() {
  const can = canSave();
  dl.btn.classList.toggle('hidden', !can && !dl.busy);
  // Saving goes on after the link has stopped playing: then the menu is just the progress.
  dl.menu.classList.toggle('only-status', !can);
  if (!can && !dl.busy) dl.menu.classList.add('hidden');
}

// ---------- The queue ----------
/** Save a whole playlist. Its first videos start while the rest are still being read. */
function queueList(link, mode) {
  const add = (items) => { dl.waiting.push(...items); dl.total += items.length; };
  const reader = readList(link, ({ entries }) => {
    add(entries.map((e) => ({ link: e.url, title: e.title, mode })));
    showDlText();
    dl.wake?.();
  });
  dl.lists.add(reader);
  dl.inBox = true;
  reader.done.then((res) => {
    if (!dl.lists.delete(reader)) return; // stopped
    if (!res.ok) { dl.failed.push({ link, title: 'the playlist', error: res.error }); dl.total++; }
    else if (!res.count) add([{ link, title: '', mode }]); // a single link after all
    else if (res.more) showToast(`Long playlist: saving the first ${res.count}`, 4000);
    dl.wake?.();
  });
  if (!dl.busy) runDownloads();
}
/** Save these too, after whatever is already waiting. */
function queueDownloads(items, inBox) {
  if (!items.length) return;
  const same = (a, b) => a.link === b.link && a.mode === b.mode;
  const known = dl.now ? [dl.now, ...dl.waiting] : dl.waiting;
  const fresh = items.filter((it) => !known.some((k) => same(k, it)));
  dl.inBox = inBox;
  dl.waiting.push(...fresh);
  dl.total += fresh.length;
  if (!dl.busy) runDownloads();
  else {
    showToast(!fresh.length ? 'Already in the download list' : fresh.length === 1 ? 'Added to the download list' : `Added ${fresh.length} to the download list`, 2000);
    showDlText();
  }
}
async function runDownloads() {
  dl.busy = true;
  dl.stopped = false;
  dl.btn.classList.add('busy');
  updateDownloadButton();
  while ((dl.waiting.length || dl.lists.size) && !dl.stopped) {
    if (!dl.waiting.length) {
      dl.now = null;
      setDlText('Reading the playlist…');
      await new Promise((go) => { dl.wake = go; });
      dl.wake = null;
      continue;
    }
    dl.now = dl.waiting.shift();
    dl.btn.style.setProperty('--p', 0);
    dlPart = 1;
    dlLastPct = 0;
    setDlText('Starting…');
    const r = await window.driftwave.download(dl.now.link, dl.now.mode).catch((e) => ({ ok: false, error: e.message }));
    if (r.ok) { dl.done++; dl.lastFile = r.file; } else if (!r.stopped) dl.failed.push({ ...dl.now, error: r.error, locked: r.locked });
  }
  finishDownloads();
}
function stopDownloads() {
  dl.stopped = true;
  dl.waiting.length = 0; // dl.total still counts them, for "Saved 2 of 5"
  for (const reader of dl.lists) reader.stop();
  dl.lists.clear();
  setDlText('Stopping…');
  dl.wake?.();
  window.driftwave.stopDownload();
}
/** All done (or stopped): say how it went, wherever you can see it. */
function finishDownloads() {
  const { done, failed, stopped } = dl;
  const total = dl.total - dl.waiting.length;
  const first = failed[0];
  let text;
  if (stopped) text = done ? `Stopped. Saved ${done} of ${total}.` : 'Stopped.';
  else if (!failed.length) text = total > 1 ? `Saved all ${total}.` : 'Saved.';
  else if (total === 1) text = `Couldn't save: ${first.error}`;
  else if (failed.every((f) => f.locked)) {
    text = done ? `Saved ${done} of ${total}. The ${failed.length === 1 ? 'other one isn’t' : `other ${failed.length} aren’t`} available for free.` : 'None of these are available for free.';
  } else {
    const rest = failed.length > 1 ? ` and ${failed.length - 1} more` : '';
    text = `Saved ${done} of ${total}. Couldn't save “${first.title || first.link}”${rest}: ${first.error}`;
  }
  Object.assign(dl, { busy: false, now: null, total: 0, done: 0, failed: [] });
  dl.btn.classList.remove('busy');
  dl.btn.title = 'Save this link';
  dlTip.classList.remove('show');
  updateDownloadButton();
  setDlText(text, !!failed.length && !stopped);
  if (done) for (const el of dlPlaces()) el.append(' ', showInFolderBtn());
  // Added while the last one was still stopping: carry on with those.
  if (dl.waiting.length || dl.lists.size) { dl.total = dl.waiting.length; runDownloads(); return; }
  if (dl.inBox && !els.urlBox.classList.contains('hidden')) return;
  if (canSave() && !document.body.classList.contains('mini')) dl.menu.classList.remove('hidden');
  else showToast(text, failed.length ? 5000 : 2500);
}
function showInFolderBtn() {
  const show = document.createElement('button');
  show.className = 'link';
  show.textContent = 'Show in folder';
  show.addEventListener('click', () => window.driftwave.showFile(dl.lastFile));
  return show;
}

// ---------- What it says ----------
const dlPlaces = () => (dl.inBox ? [dl.status, els.urlStatus] : [dl.status]);
function setDlText(text, error = false) {
  dl.text = text;
  dl.error = error;
  showDlText();
}
function showDlText() {
  // "2 of 5 · Song name" above the progress, once there's more than one.
  const nth = dl.total - dl.waiting.length;
  const head = dl.busy && dl.total > 1 && dl.now && !dl.stopped ? `${nth} of ${dl.total}${dl.now.title ? ` · ${dl.now.title}` : ''}` : '';
  for (const el of dlPlaces()) {
    el.classList.toggle('error', dl.error);
    el.textContent = head ? `${head}\n${dl.text}` : dl.text;
  }
  $('dlStop').classList.toggle('hidden', !dl.busy || dl.stopped);
  $('urlStop').classList.toggle('hidden', !dl.busy || dl.stopped || !dl.inBox);
  if (!dl.busy) return;
  dlTip.textContent = head ? `${nth} of ${dl.total} · ${dl.text}` : dl.text;
  if (dlTip.classList.contains('show')) placeDlTip();
  else if (dl.btn.matches(':hover')) showDlTip(true);
}
for (const id of ['dlStop', 'urlStop']) $(id).addEventListener('click', (e) => { e.stopPropagation(); stopDownloads(); });

// Hovering ⬇ while it saves shows a live bubble: percent, speed, size, time left.
const dlTip = $('dlTip');
let dlPart = 1, dlLastPct = 0;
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
  dlTip.classList.toggle('show', on && dl.busy && dl.menu.classList.contains('hidden')); // the open menu says it already
  if (on) placeDlTip();
}
dl.btn.addEventListener('mouseenter', () => showDlTip(true));
dl.btn.addEventListener('mouseleave', () => showDlTip(false));
window.driftwave?.onDownloadStatus((m) => {
  if (!dl.now || dl.stopped) return;
  if (m.state === 'title') { dl.now.title ||= m.title; showDlText(); return; }
  if (m.state === 'status') { setDlText(m.text); return; }
  dl.btn.removeAttribute('title'); // the live bubble replaces the slow system tooltip
  dl.btn.style.setProperty('--p', Math.max(0, Math.min(100, m.pct)));
  setDlText(dlProgressText(m));
});

// ---------- The ⬇ menu (while a link plays) ----------
dl.btn.addEventListener('click', async (e) => {
  e.stopPropagation();
  dl.menu.classList.toggle('hidden');
  showDlTip(true);
  if (dl.menu.classList.contains('hidden')) return;
  showDlSub(null);
  dl.dir.textContent = `Saves to ${await window.driftwave.downloadDir()}`;
});
document.addEventListener('click', (e) => {
  if (!dl.menu.classList.contains('hidden') && !dl.menu.contains(e.target) && !saveNote.contains(e.target) && e.target !== dl.btn) dl.menu.classList.add('hidden');
});
$('dlChange').addEventListener('click', async () => {
  dl.dir.textContent = `Saves to ${await window.driftwave.chooseDownloadDir()}`;
});
$('dlTerms').addEventListener('click', (e) => {
  e.preventDefault();
  dl.status.classList.remove('error');
  dl.status.textContent = TERMS_TEXT;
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
  b.addEventListener('click', () => {
    const t = tracks[current];
    if (canSave()) beforeSaving(() => queueDownloads([{ link: t.pageUrl, mode: b.dataset.mode, title: t.name }], false));
  });
}
updateDownloadButton();
