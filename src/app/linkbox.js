// The link box (Ctrl+L): stream, queue or save one link, several, or a playlist.
'use strict';
// Classic script: shares the global scope with the other files in src/app (loaded in order by index.html).
// After you paste links, the choices show up: Stream (Enter), Download (video, or
// audio as MP3 or M4A) and, while something plays, Up next.
const urlActions = $('urlActions'), urlDlBtn = $('urlDl'), urlDlOpts = $('urlDlOpts'), urlWhole = $('urlWhole');
let wholeList = false; // a video opened from a playlist: save all of it, or just the video?
let lookup = null;     // the link being looked up; a newer one, or closing the box, replaces it
const boxLinks = () => splitLinks(els.urlInput.value);
function showUrlActions() {
  const links = boxLinks();
  urlActions.classList.toggle('hidden', !links.length);
  if (!links.length) return showUrlDl(false);
  const kinds = links.map(playlistKind);
  $('urlStream').textContent = links.length > 1 ? `▶ Stream ${links.length} links` : kinds[0] ? '▶ Stream playlist' : '▶ Stream';
  $('urlQueue').classList.toggle('hidden', nothingOn() || pcOn);
  urlWhole.classList.toggle('hidden', !kinds.includes('both'));
  setWhole(false);
}
function setWhole(on) {
  wholeList = on;
  renderSeg(urlWhole, on ? 'all' : 'one');
}
urlWhole.addEventListener('click', (e) => { const v = e.target.closest('button')?.dataset.v; if (v) setWhole(v === 'all'); });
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
/** The line under the link: a lookup, an error, or how the saving goes. */
function setUrlStatus(text, error = false) {
  dl.inBox = false;
  $('urlStop').classList.add('hidden');
  els.urlStatus.classList.toggle('error', error);
  els.urlStatus.textContent = text;
}
function openUrlBox() {
  els.urlBox.classList.remove('hidden');
  setUrlStatus('');
  if (dl.busy) { dl.inBox = true; showDlText(); }
  showUrlDl(false);
  showUrlActions();
  els.urlInput.select();
  els.urlInput.focus();
}
function closeUrlBox() {
  lookup = null; // a link still being looked up doesn't matter any more
  els.urlBox.classList.add('hidden');
  els.urlInput.blur();
}
$('urlClose').addEventListener('click', closeUrlBox);
// Clicking anywhere outside the box (and its choices) closes it. It stays open
// while a link is being looked up, so the result can show, and switching to
// another app to copy a link doesn't close it.
document.addEventListener('pointerdown', (e) => {
  if (els.urlBox.classList.contains('hidden') || lookup) return;
  if (els.urlBox.contains(e.target) || saveNote.contains(e.target) || e.target.closest?.('#linkBtn')) return;
  closeUrlBox();
});
els.urlInput.addEventListener('input', showUrlActions);
// A link pasted after another one goes on its own line.
els.urlInput.addEventListener('paste', (e) => {
  const links = splitLinks(e.clipboardData.getData('text'));
  if (!links.length) return;
  e.preventDefault();
  const { value, selectionStart: from, selectionEnd: to } = els.urlInput;
  const before = value.slice(0, from).trim() && !/\n$/.test(value.slice(0, from)) ? '\n' : '';
  const after = value.slice(to).trim() && !/^\n/.test(value.slice(to)) ? '\n' : '';
  document.execCommand('insertText', false, before + links.join('\n') + after); // keeps Ctrl+Z working
});
els.urlInput.addEventListener('keydown', (e) => {
  e.stopPropagation();               // don't trigger player shortcuts while typing
  if (e.key === 'Escape') return closeUrlBox();
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); streamLinks(); }
});
$('urlStream').addEventListener('click', streamLinks);
$('urlQueue').addEventListener('click', () => {
  const links = boxLinks();
  if (!links.length) return;
  window.driftwave.trustLinks(links);
  addLinks(links, false);
  showToast(links.length > 1 ? `Added ${links.length} links to Up next` : 'Added to Up next', 2000);
  doneWithLinks();
});
function doneWithLinks() {
  els.urlInput.value = '';
  closeUrlBox();
}
async function streamLinks() {
  const links = boxLinks();
  const link = links[0] || els.urlInput.value.trim();
  if (!link || lookup?.link === link) return; // already looking this one up
  window.driftwave.trustLinks(links.length ? links : [link]);
  if (links.length > 1 || playlistKind(link)) {
    addLinks(links, true);
    if (links.length > 1) showToast(`Added ${links.length} links`, 2000);
    return doneWithLinks();
  }
  const mine = lookup = { link };
  setUrlStatus('Finding the stream… (the first YouTube/Twitch link takes a little longer)');
  const res = await lookUpLink(link).catch((e) => ({ ok: false, error: e.message }));
  if (lookup !== mine) return;
  lookup = null;
  if (!res.ok) {
    setUrlStatus(`Couldn't play that link: ${res.error}`, true);
    els.urlInput.focus();
    return;
  }
  if (res.list) { addLinks([link], true, true); return doneWithLinks(); }
  if (res.preview) showToast('Only a short preview of this one is free', 4000);
  addTracks([{ file: null, filename: res.title, name: res.title, ...linkFields(res, link) }], true);
  doneWithLinks();
}

// ---------- Download ----------
urlDlBtn.addEventListener('click', () => showUrlDl(urlDlOpts.classList.contains('hidden')));
$('urlDirChange').addEventListener('click', async () => { $('urlDir').textContent = `Saves to ${await window.driftwave.chooseDownloadDir()}`; });
$('urlTerms').addEventListener('click', (e) => { e.preventDefault(); setUrlStatus(TERMS_TEXT); });
for (const b of urlDlOpts.querySelectorAll('.url-opt[data-mode]')) {
  b.addEventListener('click', () => {
    const links = boxLinks(), { mode } = b.dataset;
    if (!links.length) return;
    window.driftwave.trustLinks(links);
    lookup = null;
    const isList = (l) => playlistKind(l) === 'list' || (wholeList && playlistKind(l) === 'both');
    const whole = links.filter(isList), single = links.filter((l) => !isList(l));
    beforeSaving(() => {
      queueDownloads(single.map((link) => ({ link, title: '', mode })), true);
      for (const link of whole) queueList(link, mode);
      // Ready for the next link: pasting replaces the one that's being saved.
      els.urlInput.focus();
      els.urlInput.select();
    });
  });
}
