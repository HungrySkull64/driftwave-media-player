'use strict';
// Milkdrop (via butterchurn) inside a sandboxed frame. The player sends one
// message per animation frame with the sound wave and the canvas size; we draw
// one frame per message, so nothing runs while Milkdrop isn't showing.

const canvas = document.getElementById('c');
const BC = window.butterchurn?.default || window.butterchurn;
// All the preset packs that ship with Driftwave, merged into one big pool.
const PACKS = ['butterchurnPresets', 'butterchurnPresetsExtra', 'butterchurnPresetsExtra2', 'butterchurnPresetsMD1']
  .map((k) => window[k]?.default || window[k]).filter((p) => p?.getPresets);
const PR = PACKS[0];
const SWITCH_EVERY = 25; // seconds per preset
const BLEND = 2.7;       // seconds to blend into the next one

let viz = null;
let names = [];
let presets = {};
let order = [];
let lastSwitch = 0;
let w = 0, h = 0;
const wave = new Uint8Array(1024);

function shuffle() {
  order = names.slice();
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
}

function nextPreset(blend) {
  if (!viz || !names.length) return;
  if (!order.length) shuffle();
  const name = order.pop();
  try { viz.loadPreset(presets[name], blend); } catch (e) { console.warn('Preset failed:', name, e); }
  lastSwitch = performance.now();
}

function start() {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl || !BC || !PR) { document.getElementById('msg').style.display = 'grid'; return false; }
  presets = Object.assign({}, ...PACKS.map((p) => p.getPresets()));
  names = Object.keys(presets);
  console.log(`Milkdrop: ${names.length} presets`);
  // butterchurn wants an AudioContext for its own analysers; we feed it the
  // sound ourselves, so this one is never connected to anything.
  const ctx = new AudioContext();
  ctx.suspend?.();
  viz = BC.createVisualizer(ctx, canvas, { width: w || 800, height: h || 450, pixelRatio: 1, textureRatio: 1 });
  nextPreset(0);
  return true;
}

let failed = false;
window.addEventListener('message', (e) => {
  if (e.source !== window.parent || failed) return;
  const m = e.data || {};
  if (m.next) { nextPreset(BLEND); return; }
  if (!m.wave) return;
  if (m.w !== w || m.h !== h) {
    // Milkdrop gets heavy above 1080p, so cap the drawing size; CSS scales it up.
    const k = Math.min(1, 1920 / Math.max(1, m.w));
    w = m.w; h = m.h;
    canvas.width = Math.max(1, Math.round(w * k));
    canvas.height = Math.max(1, Math.round(h * k));
    viz?.setRendererSize(canvas.width, canvas.height);
  }
  if (!viz && !start()) { failed = true; return; }
  if (performance.now() - lastSwitch > SWITCH_EVERY * 1000) nextPreset(BLEND);
  wave.set(m.wave.subarray(0, 1024));
  try {
    viz.render({ audioLevels: { timeByteArray: wave, timeByteArrayL: wave, timeByteArrayR: wave } });
  } catch (err) {
    console.warn('Milkdrop frame failed, trying another preset:', err);
    nextPreset(0);
  }
});
