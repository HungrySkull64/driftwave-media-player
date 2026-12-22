'use strict';
// How hard Driftwave is working this computer. The page asks every few seconds
// while a visual is playing, to know whether lighter visuals would help.
const { app, screen } = require('electron');
const os = require('os');

let last = null;
function cpuTimes() {
  let busy = 0, all = 0;
  for (const { times } of os.cpus()) {
    const sum = times.user + times.nice + times.sys + times.idle + times.irq;
    all += sum;
    busy += sum - times.idle;
  }
  return { busy, all };
}
/**
 * Since the last call: `total` and `ours` are shares (0-1) of the whole
 * processor, in use by everything and by Driftwave's own window and drawing.
 * `freeMem` is the share of memory still free, `hz` the screen's refresh rate.
 */
function appLoad(win) {
  const now = cpuTimes(), then = last;
  last = now;
  // Electron counts this since its own last call too, as a percentage of the whole processor.
  const ours = app.getAppMetrics().filter((p) => p.type === 'Tab' || p.type === 'GPU')
    .reduce((sum, p) => sum + p.cpu.percentCPUUsage, 0) / 100;
  const hz = win && !win.isDestroyed() ? screen.getDisplayMatching(win.getBounds()).displayFrequency : 0;
  return {
    ready: !!then && now.all > then.all,
    total: then && now.all > then.all ? (now.busy - then.busy) / (now.all - then.all) : 0,
    ours,
    freeMem: os.freemem() / os.totalmem(),
    hz: hz || 60,
  };
}

module.exports = { appLoad };
