'use strict';
// "Listen to my PC": the visualizers react to whatever this computer is playing
// (a music app, a browser, a game). Windows only, off until the button is pressed.
//  - The sound: the page captures the PC's sound output (WASAPI loopback). It only
//    feeds the visualizers: nothing is recorded, saved, sent or played again.
//  - Song, artist, cover and play/pause/skip: Windows' own media controls, through
//    a small PowerShell helper (nowplaying.ps1) that runs only while this is on.
const { app, session } = require('electron');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { helperOptions } = require('./tools');
const { log } = require('./startup');
const { coverUrl, mediaChanged } = require('./util');

// Windows 10 1809 is the first with these media controls.
const canListen = () => process.platform === 'win32' && +require('os').release().split('.')[2] >= 17763;

let armed = false;      // a capture was asked for by the page's own button, right now
let helper = null;
let shown = null;       // what the page was last told
let shownAt = 0;
let restarts = 0;
let lastProblem = '';   // logged once, not on every look

/** The one thing the page may ever capture, and only while `armed`: the PC's sound. */
function setupListening(getWin) {
  session.defaultSession.setDisplayMediaRequestHandler((request, answer) => {
    const page = getWin()?.webContents.mainFrame;
    if (!armed || !page || request.frame !== page) return answer(null);
    armed = false;
    // A picture has to come along with it: the player's own page, never the
    // screen. The page drops it at once.
    answer({ video: page, audio: 'loopback' });
  });
  app.on('before-quit', stopListening);
}
/** For the window's permission handlers. */
const captureAllowed = (wc, permission) => armed && !!wc && (permission === 'display-capture' || permission === 'media');

/**
 * Start (or restart) the sound capture in the page. Normally it hears every app but
 * Driftwave, on any speakers. Older versions of Windows 10 can't do that: there, or
 * with `plain`, it hears the main speakers as a whole.
 */
async function listenSound(wc, plain = false) {
  let r = { ok: false, error: 'capture failed' };
  for (const others of plain ? [false] : [true, false]) {
    armed = true;
    // Run as if clicked: the engine only allows a capture right after a click.
    try { r = await wc.executeJavaScript(`pcCapture(${others})`, true); } catch (err) { r = { ok: false, error: err.message }; }
    armed = false;
    if (r.ok) return r;
    log(`Listen to my PC: no sound (${others ? 'other apps' : 'speakers'}): ${r.error}`);
  }
  return r;
}

function startHelper(wc) {
  if (helper || wc.isDestroyed()) return;
  const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = fs.readFileSync(path.join(__dirname, 'nowplaying.ps1'), 'utf8').replace(/^\s*#.*$/gm, '');
  const p = spawn(exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], { ...helperOptions(), stdio: ['pipe', 'pipe', 'ignore'] });
  helper = p;
  let text = '';
  p.stdout.setEncoding('utf8');
  p.stdout.on('data', (chunk) => {
    text += chunk;
    const lines = text.split('\n');
    text = lines.pop();
    for (const l of lines) if (helper === p) tell(wc, l);
  });
  p.stdin.on('error', () => { /* it just closed */ });
  p.on('error', (err) => log(`Listen to my PC: no song info (${err.message})`));
  p.on('close', () => {
    if (helper !== p) return;
    helper = null;
    shown = null;
    if (!wc.isDestroyed()) wc.send('pc-media', null);
    // It shouldn't stop by itself. Try again a few times; the visuals carry on either way.
    if (restarts++ < 3) setTimeout(() => { if (wanted && !helper) startHelper(wc); }, 2000);
  });
}
/** Pass on what's playing, when it's news. */
function tell(wc, line) {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  const problem = m.error || m.coverError;
  if (problem && problem !== lastProblem) { lastProblem = problem; log(`Listen to my PC: ${m.error ? 'song info' : 'cover art'}: ${problem}`); }
  delete m.coverError;
  if (m.error || wc.isDestroyed()) return;
  const now = Date.now();
  const cover = typeof m.cover === 'string' ? coverUrl(m.cover) : undefined;
  delete m.cover;
  if (cover || mediaChanged(shown, m, (now - shownAt) / 1000)) {
    shown = m;
    shownAt = now;
    wc.send('pc-media', m, cover);
  }
}

let wanted = false;
async function startListening(wc) {
  if (!canListen()) return { ok: false, error: 'not on this system' };
  const r = await listenSound(wc);
  if (!r?.ok) return r;
  wanted = true;
  restarts = 0;
  startHelper(wc);
  return r;
}
function stopListening() {
  wanted = false;
  const p = helper;
  helper = null;
  shown = null;
  if (!p) return;
  p.stdin.end();
  setTimeout(() => { try { p.kill(); } catch { /* gone */ } }, 1000).unref();
}
function mediaCommand(cmd, value) {
  if (!helper) return;
  if (cmd === 'seek') { if (Number.isFinite(value) && value >= 0) helper.stdin.write(`seek ${value.toFixed(2)}\n`); }
  else if (['toggle', 'play', 'pause', 'next', 'prev'].includes(cmd)) helper.stdin.write(`${cmd}\n`);
}

module.exports = { canListen, captureAllowed, listenSound, mediaCommand, setupListening, startListening, stopListening };
