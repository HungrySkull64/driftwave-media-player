'use strict';
// Driftwave Media Player: the app process. This file starts the app and connects
// the window's requests to the modules in src/main/:
//   window.js   the window, its size and place, mini player, files from Explorer
//   menu.js     right-click menus, in a small window of their own
//   load.js     how hard Driftwave is working this computer (for Lighter visuals)
//   links.js    links: YouTube/Twitch/Bandcamp via yt-dlp, playlists, captions, stream relay
//   homenet.js  keeps links and playlists away from the devices in your home
//   media.js    local files: tags, folders, FFmpeg probing and live sound, subtitles
//   saving.js   saving links, snapshots
//   updates.js  checking for and installing app updates
//   editorlink.js  the editor link: other apps (a video editor) driving the player
//   listen.js   "Listen to my PC": the PC's sound for the visuals, and what's playing
//   tools.js    yt-dlp, Deno and FFmpeg: download, update, run
//   config.js   the settings file and checksum-verified downloads
// Windows: never pick up a program from the folder a song was opened from.
process.env.NoDefaultCurrentDirectoryInExePath = '1';
const { BrowserWindow, app, dialog, ipcMain, nativeImage, session, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { createWindow, filesFromArgv, focusWindow, getWin, rendererIsReady, sendFiles, setFullscreen, setMini, setMiniKind, miniOptions, setMiniOption, snapMini, miniDrag, winControl } = require('./main/window');
const { allowStreamsInVisualizer, blockNetworkFiles, cacheLink, closeList, closeLists, dressStreamRequests, linkTitle, openList, resolveUrl } = require('./main/links');
const { findSubs, hasSoundTrack, probeMedia, readPlaylist, readSubs, readTags, savePlaylist, scanFolder, soundFlow, soundJobs, soundStart, soundStop } = require('./main/media');
const { downloadLink, saveSnapshot, showSaved, showSnapshots, stopDownload } = require('./main/saving');
const { getDownloadDir, getSnapDir, saveConfig } = require('./main/config');
const { checkAppUpdate, installUpdate, updateInfo, canSetDefault, openDefaultApps } = require('./main/updates');
const { keepDenoFresh, keepYtDlpFresh, updateYtDlpNow } = require('./main/tools');
const { setupMenuIpc } = require('./main/menu');
const { appLoad } = require('./main/load');
const { argsForLog, log, setupStartupSafety } = require('./main/startup');
const { clearRecentMedia, noRecent, setNoRecent } = require('./main/recent');
const { setupEditorLink } = require('./main/editorlink');
const { trustHomeLinks } = require('./main/homenet');
const { canListen, listenSound, mediaCommand, setupListening, startListening, stopListening } = require('./main/listen');
const { atFromArgv, webUrl } = require('./main/util');
const { pathToFileURL } = require('url');
// What the Add files dialog shows (same list as the page's file picker).
const PICK_EXT = ['mp3', 'wav', 'flac', 'ogg', 'oga', 'opus', 'm4a', 'aac', 'webm', 'mp4', 'm4v', 'mov', 'mkv', 'avi', 'wmv', 'asf', 'flv', 'f4v',
  'mpg', 'mpeg', 'vob', 'mts', 'm2ts', '3gp', 'divx', 'wma', 'aif', 'aiff', 'ape', 'wv', 'mka', 'ac3', 'dts', 'm3u', 'm3u8'];

// Lets the player see (and switch) the sound tracks inside MKV/MP4 files.
app.commandLine.appendSwitch('enable-blink-features', 'AudioVideoTracks');

// Only one Driftwave window: opening another file hands it to the running app.
let quitting = false;
if (!app.requestSingleInstanceLock()) {
  log(`Another Driftwave is already running; handing it ${argsForLog(process.argv.slice(1))}`);
  app.quit();
} else {
  setupStartupSafety();
  app.on('second-instance', (_e, argv, cwd) => {
    // Opened again while this copy is closing down: start a fresh copy after it.
    if (quitting) {
      log('Opened again while closing: restarting');
      app.relaunch({ args: argv.slice(1).filter((a) => !a.startsWith('--')) });
      return;
    }
    log('Opened again: showing the running window');
    focusWindow();
    sendFiles(filesFromArgv(argv, cwd || undefined), atFromArgv(argv));
  });

  // Mac: files opened from Finder (or dropped on the Dock icon) arrive here,
  // not on the command line. This can fire before the app is ready.
  app.on('open-file', (e, file) => {
    e.preventDefault();
    if (app.isReady()) focusWindow();
    sendFiles([file]);
  });

  ipcMain.on('renderer-ready', rendererIsReady);
  setupMenuIpc(getWin);

  ipcMain.handle('resolve-url', (_e, url, maxRes) => resolveUrl(url, maxRes));
  ipcMain.on('trust-links', (_e, links) => trustHomeLinks(links));
  ipcMain.handle('read-tags', (_e, file, cover) => readTags(file, cover === true));
  ipcMain.handle('scan-folder', (_e, dir) => scanFolder(dir));
  ipcMain.handle('read-playlist', (_e, file) => readPlaylist(file));
  ipcMain.handle('save-playlist', (_e, entries) => savePlaylist(getWin(), entries));
  ipcMain.handle('download-link', (e, url, mode) => downloadLink(e.sender, url, mode));
  ipcMain.handle('stop-download', () => stopDownload());
  ipcMain.handle('open-list', (e, id, url, known) => openList(e.sender, Number(id), String(url), !!known));
  ipcMain.on('close-list', (_e, id) => closeList(Number(id)));
  ipcMain.handle('link-title', (_e, url) => linkTitle(String(url)));
  ipcMain.handle('download-dir', () => getDownloadDir());
  ipcMain.handle('choose-download-dir', async () => {
    const r = await dialog.showOpenDialog(getWin(), { title: 'Save downloads to…', defaultPath: getDownloadDir(), properties: ['openDirectory', 'createDirectory'] });
    if (!r.canceled && r.filePaths[0]) saveConfig({ downloadDir: r.filePaths[0] });
    return getDownloadDir();
  });
  ipcMain.handle('show-file', (_e, file) => showSaved(file));
  ipcMain.handle('open-page', async (_e, url) => { const u = webUrl(url); if (u) await shell.openExternal(new URL(u).href); });
  ipcMain.handle('update-info', () => updateInfo());
  ipcMain.handle('check-update', () => checkAppUpdate());
  ipcMain.handle('install-update', (e) => installUpdate(e.sender));
  ipcMain.handle('update-ytdlp', () => updateYtDlpNow());
  ipcMain.handle('can-set-default', () => canSetDefault());
  ipcMain.handle('open-default-apps', () => openDefaultApps());
  ipcMain.handle('cache-link', (e, url) => cacheLink(e.sender, url));
  ipcMain.handle('has-sound', (_e, file) => typeof file === 'string' && fs.existsSync(file) ? hasSoundTrack(file) : false);
  ipcMain.on('sound-start', (e, id, file, pos, mode, track) => soundStart(e.sender, id, file, pos, mode, track));
  ipcMain.handle('probe-media', (e, file) => probeMedia(e.sender, file));
  ipcMain.on('sound-stop', (_e, id) => soundStop(id));
  ipcMain.on('sound-flow', (_e, id, go) => soundFlow(id, go));
  ipcMain.handle('find-subs', (_e, file) => findSubs(file));
  ipcMain.handle('read-subs', (e, src) => readSubs(e.sender, src));
  ipcMain.handle('save-snapshot', (_e, png, title) => saveSnapshot(png, title));
  ipcMain.handle('capture-snapshot', async (e, rect, title) => {
    try {
      const r = rect && Number.isFinite(rect.x) ? {
        x: Math.max(0, Math.round(rect.x)), y: Math.max(0, Math.round(rect.y)),
        width: Math.max(1, Math.round(rect.width)), height: Math.max(1, Math.round(rect.height)),
      } : undefined;
      const img = await e.sender.capturePage(r);
      return saveSnapshot(img.toPNG(), title);
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('show-snapshots', (_e, what) => showSnapshots(what === 'folder' ? 'folder' : 'last'));
  ipcMain.handle('snapshot-dir', () => getSnapDir());
  ipcMain.handle('choose-snapshot-dir', async () => {
    const r = await dialog.showOpenDialog(getWin(), { title: 'Save snapshots to…', defaultPath: getSnapDir(), properties: ['openDirectory', 'createDirectory'] });
    if (!r.canceled && r.filePaths[0]) saveConfig({ snapDir: r.filePaths[0] });
    return getSnapDir();
  });
  ipcMain.handle('set-mini', (_e, on, kind) => setMini(!!on, kind));
  ipcMain.handle('set-mini-kind', (_e, kind) => setMiniKind(kind));
  ipcMain.handle('mini-options', () => miniOptions());
  ipcMain.handle('set-mini-option', (_e, key, value) => setMiniOption(String(key), value));
  ipcMain.handle('snap-mini', (_e, corner) => snapMini(String(corner)));
  ipcMain.handle('listen-available', () => canListen());
  ipcMain.handle('listen-start', (e) => startListening(e.sender));
  ipcMain.handle('listen-sound', (e, plain) => listenSound(e.sender, plain === true));
  ipcMain.on('listen-stop', () => stopListening());
  ipcMain.on('listen-cmd', (_e, cmd, value) => mediaCommand(String(cmd), Number(value)));
  ipcMain.handle('app-load', () => appLoad(getWin()));
  ipcMain.on('win-ctl', (_e, action) => winControl(String(action)));
  ipcMain.on('mini-drag', (_e, phase, dx, dy) => miniDrag(String(phase), Number(dx) || 0, Number(dy) || 0));
  ipcMain.handle('set-fullscreen', (_e, on) => setFullscreen(typeof on === 'boolean' ? on : undefined));
  // Open files through the app's own dialog, so Private mode can keep them out of Windows Recent.
  ipcMain.handle('pick-files', async () => {
    const r = await dialog.showOpenDialog(getWin(), {
      title: 'Add files',
      properties: ['openFile', 'multiSelections', ...(noRecent() ? ['dontAddToRecent'] : [])],
      filters: [{ name: 'Music, videos and playlists', extensions: PICK_EXT }, { name: 'All files', extensions: ['*'] }],
    });
    return r.canceled ? [] : r.filePaths.map((p) => ({ name: path.basename(p), url: pathToFileURL(p).href, path: p }));
  });
  // The Windows media overlay only takes data: or web pictures, not files, so the
  // Driftwave logo shown for songs without cover art goes over as a data URL.
  let appArt = null;
  ipcMain.handle('app-art', () => {
    if (!appArt) appArt = nativeImage.createFromPath(path.join(__dirname, 'assets', 'icon.png')).resize({ width: 256, height: 256 }).toDataURL();
    return appArt;
  });
  ipcMain.handle('privacy-info', () => ({ available: process.platform === 'win32', on: noRecent() }));
  ipcMain.handle('set-private', (_e, on) => setNoRecent(!!on));
  ipcMain.handle('clear-traces', () => clearRecentMedia());
  ipcMain.handle('pick-folder', async () => {
    const r = await dialog.showOpenDialog(getWin(), { title: 'Play a folder', properties: ['openDirectory', ...(noRecent() ? ['dontAddToRecent'] : [])] });
    return r.canceled || !r.filePaths[0] ? [] : scanFolder(r.filePaths[0]);
  });

  app.whenReady().then(() => {
    allowStreamsInVisualizer();
    blockNetworkFiles();
    dressStreamRequests();
    setupListening(getWin);
    createWindow();
    sendFiles(filesFromArgv(process.argv), atFromArgv(process.argv));
    setupEditorLink(getWin, ipcMain);
    setTimeout(() => keepYtDlpFresh().then(keepDenoFresh), 30000);
    // Leftover from v0.9.7 (sound was converted to files before live decoding existed).
    fs.rm(path.join(app.getPath('userData'), 'sound-cache'), { recursive: true, force: true }, () => {});
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  // Privacy: temporary copies and the web cache don't outlive the app.
  let cleaned = false;
  app.on('before-quit', (e) => {
    quitting = true;
    if (cleaned) return;
    e.preventDefault();
    cleaned = true;
    closeLists();
    for (const job of soundJobs.values()) { try { job.kill(); } catch { /* gone */ } }
    try { fs.rmSync(path.join(app.getPath('userData'), 'link-cache'), { recursive: true, force: true }); } catch { /* in use */ }
    Promise.race([Promise.all([stopDownload(), session.defaultSession.clearCache()]), new Promise((r) => setTimeout(r, 1500))])
      .catch(() => {}).finally(() => app.quit());
  });
}
