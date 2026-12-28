const { contextBridge, ipcRenderer, webUtils } = require('electron');

// A tiny, safe bridge between the window and the main process.
contextBridge.exposeInMainWorld('driftwave', {
  /** On Windows? Its setup has already shown the flashing lights warning. */
  isWindows: process.platform === 'win32',
  /** Files opened from Windows Explorer (double-click / "Open with"). */
  onOpenFiles: (cb) => ipcRenderer.on('open-files', (_e, items) => cb(items)),
  /** Signals that the window is ready to receive files. */
  ready: () => ipcRenderer.send('renderer-ready'),
  /** Experimental: turn a link (stream, YouTube, Twitch…) into something playable. */
  resolveUrl: (url, maxRes) => ipcRenderer.invoke('resolve-url', url, maxRes),
  /** Links typed or pasted by hand: only those may lead to a device at home (a NAS, a PC). */
  trustLinks: (links) => ipcRenderer.send('trust-links', links),
  /** Playlists (.m3u / .m3u8): read one, or save Up next as one. */
  readPlaylist: (file) => ipcRenderer.invoke('read-playlist', file),
  savePlaylist: (entries) => ipcRenderer.invoke('save-playlist', entries),
  /** Where a dropped/opened file lives on disk (so its tags can be read). */
  pathFor: (file) => { try { return webUtils.getPathForFile(file) || null; } catch { return null; } },
  /** Title, artist and album from a file's tags; with `cover`, the cover art too. */
  readTags: (filePath, cover) => ipcRenderer.invoke('read-tags', filePath, !!cover),
  /** Every playable file in a folder (and subfolders). */
  scanFolder: (dir) => ipcRenderer.invoke('scan-folder', dir),
  /** Ask the user to pick a folder, then scan it. */
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  pickFiles: () => ipcRenderer.invoke('pick-files'),
  /** The Driftwave logo as a data URL (for the Windows media overlay). */
  appArt: () => ipcRenderer.invoke('app-art'),
  privacyInfo: () => ipcRenderer.invoke('privacy-info'),
  setPrivate: (on) => ipcRenderer.invoke('set-private', !!on),
  clearTraces: () => ipcRenderer.invoke('clear-traces'),
  /** Editor link: another app (a video editor) driving the player. See docs/editor-link.md. */
  linkInfo: () => ipcRenderer.invoke('link-info'),
  setLink: (on) => ipcRenderer.invoke('set-link', !!on),
  onLinkCmd: (cb) => ipcRenderer.on('link-cmd', (_e, n, cmd, args) => cb(n, cmd, args)),
  onLinkClients: (cb) => ipcRenderer.on('link-clients', (_e, count) => cb(count)),
  linkReply: (n, result) => ipcRenderer.send('link-reply', n, result),
  linkEvent: (ev) => ipcRenderer.send('link-event', ev),
  /** Save a link: 'video' (best), 'video1080', 'video720', 'mp3' or 'audio' (M4A). */
  download: (url, mode) => ipcRenderer.invoke('download-link', url, mode),
  stopDownload: () => ipcRenderer.invoke('stop-download'),
  /** Read a playlist link: its videos arrive in parts, the promise resolves at the end. */
  openList: (id, url, known) => ipcRenderer.invoke('open-list', id, url, known),
  closeList: (id) => ipcRenderer.send('close-list', id),
  onListPart: (cb) => ipcRenderer.on('list-part', (_e, part) => cb(part)),
  /** A YouTube video's title. */
  linkTitle: (url) => ipcRenderer.invoke('link-title', url),
  onDownloadStatus: (cb) => ipcRenderer.on('download-status', (_e, msg) => cb(msg)),
  downloadDir: () => ipcRenderer.invoke('download-dir'),
  chooseDownloadDir: () => ipcRenderer.invoke('choose-download-dir'),
  /** Opens the page a link came from in the browser. */
  openPage: (url) => ipcRenderer.invoke('open-page', url),
  showFile: (file) => ipcRenderer.invoke('show-file', file),
  /** Last resort for a link that won't stream: fetch a copy, then play it. */
  cacheLink: (url) => ipcRenderer.invoke('cache-link', url),
  onCacheStatus: (cb) => ipcRenderer.on('cache-status', (_e, text) => cb(text)),
  /** Updates: app version, yt-dlp version, checking and installing. */
  updateInfo: () => ipcRenderer.invoke('update-info'),
  checkUpdate: () => ipcRenderer.invoke('check-update'),
  installUpdate: () => ipcRenderer.invoke('install-update'),
  updateYtDlp: () => ipcRenderer.invoke('update-ytdlp'),
  onUpdateStatus: (cb) => ipcRenderer.on('update-status', (_e, text) => cb(text)),
  /** Default player: whether Windows' Default apps page can be offered, and opening it. */
  canSetDefault: () => ipcRenderer.invoke('can-set-default'),
  openDefaultApps: () => ipcRenderer.invoke('open-default-apps'),
  /** Live-decode a video's sound (Dolby/DTS…) with FFmpeg, from a position. */
  hasSound: (file) => ipcRenderer.invoke('has-sound', file),
  soundStart: (id, file, pos, mode, track) => ipcRenderer.send('sound-start', id, file, pos, mode, track),
  /** Length, picture and sound of any file, read with FFmpeg. */
  probeMedia: (file) => ipcRenderer.invoke('probe-media', file),
  soundStop: (id) => ipcRenderer.send('sound-stop', id),
  /** Subtitle files beside a video, and reading any subtitle source as text. */
  findSubs: (file) => ipcRenderer.invoke('find-subs', file),
  readSubs: (src) => ipcRenderer.invoke('read-subs', src),
  /** Snapshots: save a PNG, or capture part of the window (for Milkdrop / protected video). */
  saveSnapshot: (png, title) => ipcRenderer.invoke('save-snapshot', png, title),
  captureSnapshot: (rect, title) => ipcRenderer.invoke('capture-snapshot', rect, title),
  /** Open the snapshots folder with the latest one selected. */
  showSnapshots: (what) => ipcRenderer.invoke('show-snapshots', what),
  snapshotDir: () => ipcRenderer.invoke('snapshot-dir'),
  chooseSnapshotDir: () => ipcRenderer.invoke('choose-snapshot-dir'),
  /** Mini player: small, always on top. */
  setMini: (on, kind) => ipcRenderer.invoke('set-mini', on, kind),
  setMiniKind: (kind) => ipcRenderer.invoke('set-mini-kind', kind),
  /** The mini player's look: { size, opacity, top, snap, canFade }, changing it, and its corners. */
  miniOptions: () => ipcRenderer.invoke('mini-options'),
  setMiniOption: (key, value) => ipcRenderer.invoke('set-mini-option', key, value),
  snapMini: (corner) => ipcRenderer.invoke('snap-mini', corner),
  onMiniMenu: (cb) => ipcRenderer.on('mini-menu', (_e, x, y) => cb(x, y)),
  /** "Listen to my PC": the PC's sound for the visuals, what's playing, and play/pause/skip for it. */
  canListen: () => ipcRenderer.invoke('listen-available'),
  listenStart: () => ipcRenderer.invoke('listen-start'),
  listenSound: (plain) => ipcRenderer.invoke('listen-sound', !!plain),
  listenStop: () => ipcRenderer.send('listen-stop'),
  listenCmd: (cmd, value) => ipcRenderer.send('listen-cmd', cmd, value),
  onPcMedia: (cb) => ipcRenderer.on('pc-media', (_e, media, cover) => cb(media, cover)),
  /** How busy the computer is, and how much of that is Driftwave. */
  appLoad: () => ipcRenderer.invoke('app-load'),
  /** The page's own minimize / maximize / close buttons. */
  winCtl: (action) => ipcRenderer.send('win-ctl', action),
  miniDrag: (phase, dx, dy) => ipcRenderer.send('mini-drag', phase, dx, dy),
  onMaximized: (cb) => ipcRenderer.on('maximized', (_e, on) => cb(!!on)),
  /** Right-click menus: shown in their own small window (src/menu/). */
  showMenu: (data) => ipcRenderer.send('menu-show', data),
  hideMenu: () => ipcRenderer.send('menu-hide'),
  setMenuText: (id, text) => ipcRenderer.send('menu-set', id, text),
  onMenuPick: (cb) => ipcRenderer.on('menu-pick', (_e, id, value) => cb(id, value)),
  onMenuClosed: (cb) => ipcRenderer.on('menu-closed', (_e, gen) => cb(gen)),
  /** True fullscreen (covers the taskbar). Leave `on` out to flip it. */
  setFullscreen: (on) => ipcRenderer.invoke('set-fullscreen', on),
  onFullscreen: (cb) => ipcRenderer.on('fullscreen', (_e, on) => cb(!!on)),
  onCursorMoved: (cb) => ipcRenderer.on('cursor-moved', () => cb()),
  soundFlow: (id, go) => ipcRenderer.send('sound-flow', id, go),
  onSound: (cb) => {
    ipcRenderer.on('sound-data', (_e, id, chunk) => cb('data', id, chunk));
    ipcRenderer.on('sound-end', (_e, id, error) => cb('end', id, error));
    ipcRenderer.on('sound-status', (_e, id, text) => cb('status', id, text));
  },
});
