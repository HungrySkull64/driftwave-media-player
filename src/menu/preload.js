'use strict';
// The menu window's bridge: receive the items, report its size and what was picked.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('menuHost', {
  onRender: (cb) => ipcRenderer.on('menu-render', (_e, items, compact) => cb(items, compact)),
  onSet: (cb) => ipcRenderer.on('menu-set', (_e, id, text) => cb(id, text)),
  size: (w, h) => ipcRenderer.send('menu-size', w, h),
  pick: (id, value, close) => ipcRenderer.send('menu-pick', id, value, close),
});
