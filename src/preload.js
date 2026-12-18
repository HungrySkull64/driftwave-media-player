const { contextBridge, ipcRenderer } = require('electron');

// A tiny, safe bridge between the window and the main process.
contextBridge.exposeInMainWorld('driftwave', {
  /** Files opened from Windows Explorer (double-click / "Open with"). */
  onOpenFiles: (cb) => ipcRenderer.on('open-files', (_e, items) => cb(items)),
  /** Signals that the window is ready to receive files. */
  ready: () => ipcRenderer.send('renderer-ready'),
  /** Experimental: turn a link (stream, YouTube, Twitch…) into something playable. */
  resolveUrl: (url) => ipcRenderer.invoke('resolve-url', url),
});
