'use strict';
// Private mode: what Windows remembers about what Driftwave plays.
// With it on (the page also keeps song names out of the window title and the
// Windows media overlay):
//  - Driftwave's own Open dialog doesn't add the files it opens;
//  - files of the types Driftwave plays aren't added when opened from Explorer
//    (Windows' NoRecentDocs flag on Driftwave's file types, for this user);
//  - Driftwave's taskbar list (jump list) of recent files is emptied;
//  - Driftwave's own startup log leaves out file names and links;
//  - "clear traces" removes the media entries already in the Recent folder, and that log.
// Off by default. Other apps and Windows' own settings are left alone.
const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { loadConfig, saveConfig } = require('./config');
const { clearLog } = require('./startup');
const { systemTool } = require('./tools');

const isWin = process.platform === 'win32';
// The file types (ProgIDs) the installer registers: package.json fileAssociations.
const ASSOC = (() => {
  try { return require('../../package.json').build.fileAssociations || []; } catch { return []; }
})();
const MEDIA_LNK = new RegExp(`\\.(${ASSOC.map((a) => a.ext).join('|')}|m3u|m3u8)\\.lnk$`, 'i');

const noRecent = () => isWin && !!loadConfig().noRecent;
const reg = (args) => new Promise((ok) => execFile(systemTool('reg'), args, { windowsHide: true, timeout: 10000 }, (err) => ok(!err)));

/** Turn the setting on or off, and set Windows' flag on each Driftwave file type to match. */
async function setNoRecent(on) {
  if (!isWin) return false;
  saveConfig({ noRecent: !!on });
  if (on) app.clearRecentDocuments();
  if (app.isPackaged) {
    for (const name of new Set(ASSOC.map((a) => a.name))) {
      const key = `HKCU\\Software\\Classes\\${name}`;
      if (on) await reg(['add', key, '/v', 'NoRecentDocs', '/t', 'REG_SZ', '/d', '', '/f']);
      else await reg(['delete', key, '/v', 'NoRecentDocs', '/f']);
    }
  }
  return !!on;
}

/** Remove the music, video and playlist entries from Windows' Recent folder and Driftwave's taskbar list. */
function clearRecentMedia() {
  if (!isWin) return 0;
  clearLog();
  app.clearRecentDocuments(); // Driftwave's taskbar (jump list) recent files
  const dir = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Recent');
  let n = 0;
  try {
    for (const f of fs.readdirSync(dir)) {
      if (!MEDIA_LNK.test(f)) continue;
      try { fs.unlinkSync(path.join(dir, f)); n++; } catch { /* in use */ }
    }
  } catch { /* no Recent folder */ }
  return n;
}

module.exports = { clearRecentMedia, noRecent, setNoRecent, MEDIA_LNK };
