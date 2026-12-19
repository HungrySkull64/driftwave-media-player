// Subtitles: finding, parsing and showing captions.
'use strict';
// Classic script: shares the global scope with the other files in src/app (loaded in order by index.html).
// ---------- Subtitles ----------
// Sources, in order: subtitle files beside the video (Movie.srt, Movie.en.srt,
// a Subs folder), text subtitles inside the file (MKV/MP4), and YouTube
// captions. Files beside the video show up on their own, like VLC; once you
// pick a language, videos with that language get it automatically.
const subsEl = $('subs'), subsRow = $('subsRow'), subsSel = $('subsSel');
let subsPref = localStorage.getItem('subsPref') || 'auto'; // 'off' | 'auto' | a language name
let subsCues = null;    // cues being shown, sorted by start
let subsShown = null;   // the text on screen right now
const sameLang = (a, b) => !!a && !!b && langName(a).toLowerCase() === langName(b).toLowerCase();

function parseTime(x) {
  const m = /(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/.exec(x);
  return m ? (+(m[1] || 0)) * 3600 + +m[2] * 60 + +m[3] + +m[4].padEnd(3, '0') / 1000 : NaN;
}
/** SRT and WebVTT into [{start, end, text}]. */
function parseSubs(text) {
  const cues = [];
  const blocks = String(text || '').replace(/\r/g, '').split(/\n{2,}/);
  for (const b of blocks) {
    const lines = b.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const [a, z] = lines[i].split('-->');
    const start = parseTime(a), end = parseTime(z);
    if (!isFinite(start) || !isFinite(end) || end - start < 0.05) continue; // YouTube's 10 ms filler cues
    const body = lines.slice(i + 1).join('\n')
      .replace(/<\d{1,2}:\d{2}[^>]*>/g, '')      // word timings in automatic captions
      .replace(/<[^>]+>/g, '')                  // <i>, <font>, <c> …
      .replace(/\{\\[^}]*\}/g, '')              // {\an8} styling
      .replace(/\\N/gi, '\n')
      .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
    if (body) cues.push({ start, end, text: body });
  }
  return cues.sort((x, y) => x.start - y.start);
}

/** Work out which subtitles a track has (once). */
async function prepareSubs(t) {
  if (!t || t.subsList) return;
  t.subsList = [];
  const list = [];
  if (t.path && VIDEO_EXT.test(t.filename || '') && window.driftwave?.findSubs) {
    const [files, probe] = await Promise.all([
      window.driftwave.findSubs(t.path).catch(() => []),
      window.driftwave.probeMedia ? window.driftwave.probeMedia(t.path).catch(() => null) : null,
    ]);
    t.chapters = probe?.chapters || [];
    for (const f of files || []) {
      const tag = f.tag || '';
      const lang = tag.split('.')[0] || '';
      const named = lang && langName(lang) !== lang ? langName(lang) : lang;
      const extra = tag.split('.').slice(1).join(' ');
      list.push({ kind: 'file', file: f.file, lang, side: true, label: [named || 'Subtitles', extra].filter(Boolean).join(' · ') + ' (file)' });
    }
    for (const st of probe?.subTracks || []) {
      list.push({ kind: 'embedded', file: t.path, index: st.index, lang: st.lang,
        label: trackLabel(st.title, st.lang, st.index) + (st.forced ? ' · forced' : '') });
    }
  }
  for (const c of t.subs || []) {
    list.push({ kind: 'url', url: c.url, lang: c.lang, label: `${langName(c.lang) || c.lang}${c.title && !/^\s*$/.test(c.title) && langName(c.lang) !== c.title ? ` · ${c.title}` : ''}${c.auto ? ' (auto)' : ''}` });
  }
  t.subsList = list;
  if (t.subIdx === undefined) {
    let pick = -1;
    if (subsPref !== 'off') {
      if (subsPref !== 'auto') pick = list.findIndex((x) => sameLang(x.lang, subsPref) && !/forced/.test(x.label));
      if (pick < 0) pick = list.findIndex((x) => x.side);
    }
    t.subIdx = pick;
  }
  if (tracks[current] === t) { refreshSubsUi(); if (t.subIdx >= 0) chooseSub(t, t.subIdx, false); }
}

function refreshSubsUi() {
  const t = tracks[current];
  const list = t?.subsList || [];
  subsRow.classList.toggle('hidden', !list.length);
  if (!list.length) return;
  const opts = [['-1', 'Off'], ...list.map((x, i) => [String(i), x.label])];
  subsSel.replaceChildren(...opts.map(([v, txt]) => { const o = document.createElement('option'); o.value = v; o.textContent = txt; return o; }));
  subsSel.value = String(t.subIdx ?? -1);
}

async function chooseSub(t, i, remember = true) {
  t.subIdx = i;
  if (remember) {
    subsPref = i < 0 ? 'off' : (langName(t.subsList[i].lang) || 'auto');
    localStorage.setItem('subsPref', subsPref);
  }
  if (tracks[current] === t) { subsCues = null; showSubText(''); refreshSubsUi(); }
  if (i < 0) return;
  const src = t.subsList[i];
  if (!src.cues) {
    if (remember) showToast('Loading subtitles…', 4000);
    const { kind, file, index, url } = src;
    const r = await window.driftwave.readSubs({ kind, file, index, url });
    src.cues = r?.ok ? parseSubs(r.text) : [];
    if (!r?.ok || !src.cues.length) {
      src.cues = null;
      if (tracks[current] === t && t.subIdx === i) showToast(`Couldn't load subtitles${r?.error ? `: ${r.error}` : ''}`, 3000);
      return;
    }
    if (remember && tracks[current] === t && t.subIdx === i) showToast(`Subtitles: ${src.label}`);
  }
  if (tracks[current] === t && t.subIdx === i) subsCues = src.cues;
}
subsSel.addEventListener('change', () => { const t = tracks[current]; if (t) chooseSub(t, +subsSel.value); });

/** C: subtitles on/off. */
function toggleSubs() {
  const t = tracks[current];
  const list = t?.subsList || [];
  if (!list.length) return showToast('No subtitles for this one');
  if (t.subIdx >= 0) { chooseSub(t, -1); showToast('Subtitles off'); return; }
  let i = subsPref !== 'off' && subsPref !== 'auto' ? list.findIndex((x) => sameLang(x.lang, subsPref)) : -1;
  if (i < 0) i = Math.max(0, list.findIndex((x) => x.side));
  chooseSub(t, i);
}

function showSubText(text) {
  if (text === subsShown) return;
  subsShown = text;
  subsEl.replaceChildren(...(text ? text.split('\n').flatMap((line, k) => {
    const sp = document.createElement('span');
    sp.textContent = line;
    return k ? [document.createElement('br'), sp] : [sp];
  }) : []));
  subsEl.classList.toggle('on', !!text);
}
/** Called every frame: show whichever cue matches the current moment. */
function renderSubs() {
  if (!subsCues || !isVideo) return showSubText('');
  const now = audio.currentTime;
  let lo = 0, hi = subsCues.length - 1, at = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (subsCues[mid].start <= now) { at = mid; lo = mid + 1; } else hi = mid - 1; }
  const on = [];
  for (let k = at; k >= 0 && k > at - 8; k--) if (subsCues[k].end > now) on.unshift(subsCues[k].text);
  showSubText(on.join('\n'));
}

