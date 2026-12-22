'use strict';
// Startup safety net: a small log file, and a visible message instead of a
// silent failure when Driftwave can't start (wrong drive, crashing graphics…).
// The log lives in %APPDATA%\Driftwave Media Player\logs\startup.log.
const { app, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
const { loadConfig, saveConfig } = require('./config');
const { hideNames } = require('./util');

const MAX_LOG = 256 * 1024;
const logFile = () => path.join(app.getPath('userData'), 'logs', 'startup.log');

// Private mode keeps what you play out of the log too.
const isPrivate = () => process.platform === 'win32' && !!loadConfig().noRecent;
/** A command line for the log: just how many arguments, in Private mode. */
const argsForLog = (args) => (isPrivate() ? `(${args.length} hidden)` : JSON.stringify(args));
function clearLog() {
  for (const f of [logFile(), `${logFile()}.old`]) { try { fs.rmSync(f, { force: true }); } catch { /* in use */ } }
}

/** Append one line to the startup log (never throws). */
function log(msg) {
  try {
    if (isPrivate()) msg = hideNames(msg);
    const file = logFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try { if (fs.statSync(file).size > MAX_LOG) fs.renameSync(file, `${file}.old`); } catch { /* no log yet */ }
    fs.appendFileSync(file, `${new Date().toISOString()} ${msg}\n`);
  } catch { /* nowhere to write */ }
}

let shownError = false;
/** Tell the person what went wrong, once per run, and where the log is. */
function showError(title, detail) {
  log(`ERROR ${title}: ${detail}`);
  if (shownError) return;
  shownError = true;
  const text = `${detail}\n\nDetails are saved in:\n${logFile()}`;
  try {
    if (app.isReady()) dialog.showMessageBoxSync({ type: 'error', title: 'Driftwave Media Player', message: title, detail: text });
    else dialog.showErrorBox(`Driftwave Media Player: ${title}`, text);
  } catch { /* no way to show it */ }
}

// Graphics crashes at startup: after two in one run, the next start uses
// software drawing. A start that works for a minute clears the count.
let gpuCrashes = 0;
function applyGraphicsFallback() {
  if (loadConfig().gpuOff) {
    app.disableHardwareAcceleration();
    log('Graphics acceleration is off (it crashed on an earlier start)');
  }
}

/** Hook up logging and error messages. Call before app.whenReady(). */
function setupStartupSafety() {
  log(`Start ${app.getVersion()} exe=${process.execPath} args=${argsForLog(process.argv.slice(1))}`);
  applyGraphicsFallback();
  process.on('uncaughtException', (err) => showError("Driftwave hit an error", err?.stack || String(err)));
  process.on('unhandledRejection', (err) => log(`Unhandled promise rejection: ${err?.stack || err}`));
  app.on('render-process-gone', (_e, wc, details) => {
    log(`Window process ended: ${details.reason} (code ${details.exitCode})`);
    if (details.reason === 'clean-exit' || details.reason === 'killed') return;
    // Bring the player back once; if it keeps failing, say so.
    if (!wc.isDestroyed() && !wc.driftwaveReloaded) {
      wc.driftwaveReloaded = true;
      wc.reload();
    } else {
      showError("The player window couldn't start", `Its process stopped (${details.reason}, code ${details.exitCode}).`);
    }
  });
  app.on('child-process-gone', (_e, details) => {
    log(`Helper process ended: ${details.type} ${details.reason} (code ${details.exitCode})`);
    if (details.type === 'GPU' && details.reason !== 'clean-exit' && details.reason !== 'killed' && ++gpuCrashes >= 2 && !loadConfig().gpuOff) {
      try { saveConfig({ gpuOff: true }); } catch { /* ignore */ }
      log('Graphics crashed twice: the next start will use software drawing');
    }
  });
  app.on('ready', () => setTimeout(() => {
    if (!gpuCrashes && loadConfig().gpuOff) log('Still using software drawing (delete "gpuOff" from config.json to retry graphics)');
  }, 60000));
}

/** Watch a new window: log when it shows, and complain if it never does. */
function watchWindow(win, isReady) {
  win.webContents.on('did-fail-load', (_e, code, desc, url) => {
    showError("The player page didn't load", `${desc} (${code})\n${url}`);
  });
  win.webContents.on('preload-error', (_e, file, err) => log(`Preload error in ${file}: ${err?.stack || err}`));
  win.webContents.on('console-message', (e) => {
    const level = e.level ?? e.params?.level;
    if (level === 'error' || level === 3) log(`Page error: ${e.message ?? e.params?.message}`);
  });
  const timer = setTimeout(() => {
    if (win.isDestroyed() || isReady()) return;
    showError("Driftwave didn't finish starting", 'The player window did not get ready within 30 seconds.');
  }, 30000);
  win.once('closed', () => clearTimeout(timer));
}

module.exports = { argsForLog, clearLog, log, logFile, setupStartupSafety, showError, watchWindow };
