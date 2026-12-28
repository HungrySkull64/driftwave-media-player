// The flashing lights warning, shown once on Linux and Mac: the first time Driftwave opens.
'use strict';
// Classic script: shares the global scope with the other files in src/app (loaded in order by index.html).
// Never on Windows: its setup shows the same warning before it installs anything
// (build/installer.nsh). Linux and Mac have no setup, so this is where they see it.
const flashNote = $('flashNote');
let flashNoteOpen = !window.driftwave?.isWindows && !localStorage.getItem('flashNoteRead');
let afterFlash = [];
/** Do this once the warning has been read (now, if it already was). Nothing may start playing behind it. */
function afterFlashNote(go) {
  if (flashNoteOpen) afterFlash.push(go); else go();
}
if (flashNoteOpen) {
  flashNote.classList.remove('hidden');
  $('flashOk').focus();
  // Until then: no shortcuts (Enter and Space press the button) and no dropped files.
  const holdKeys = (e) => {
    e.stopImmediatePropagation();
    if (e.key === 'Tab') e.preventDefault();
    $('flashOk').focus();
  };
  const holdDrop = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
  const drops = ['dragenter', 'dragover', 'dragleave', 'drop'];
  window.addEventListener('keydown', holdKeys, true);
  for (const type of drops) window.addEventListener(type, holdDrop, true);
  $('flashOk').addEventListener('click', () => {
    localStorage.setItem('flashNoteRead', '1');
    flashNoteOpen = false;
    window.removeEventListener('keydown', holdKeys, true);
    for (const type of drops) window.removeEventListener(type, holdDrop, true);
    flashNote.classList.add('hidden');
    $('flashOk').blur();
    const waiting = afterFlash;
    afterFlash = [];
    for (const go of waiting) go();
  }, { once: true });
}
