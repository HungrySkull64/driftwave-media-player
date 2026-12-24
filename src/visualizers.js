'use strict';

/*
 * Driftwave Media Player visualizers.
 *
 * Each visualizer is an object with:
 *   name    – shown when you switch to it
 *   reset() – called when it becomes active (optional)
 *   resize(kx, ky) – the canvas grew or shrank by these factors: move anything
 *       remembered in pixels along with it (optional)
 *   draw(g, W, H, a) – called every frame
 *     g: CanvasRenderingContext2D, W/H: canvas size in device pixels
 *     a: audio snapshot {freq, wave, bass, mid, treble, level, beat, t, dt}
 *        freq/wave are Uint8Arrays (0–255), bass/mid/treble/level are 0–1,
 *        beat is true on a detected kick, t is seconds since start, dt is frame time.
 *
 * To add a new one, push another object onto VISUALIZERS.
 */

const TAU = Math.PI * 2;
const lerp = (a, b, k) => a + (b - a) * k;
/** Move flying dots along when the canvas changes size. */
function moveDots(list, kx, ky) {
  for (const p of list) { p.x *= kx; p.y *= ky; p.vx *= kx; p.vy *= ky; }
}

/** Fade the previous frame instead of clearing it, which leaves trails. */
function fade(g, W, H, alpha, color = '0,0,0') {
  g.globalCompositeOperation = 'source-over';
  g.fillStyle = `rgba(${color},${alpha})`;
  g.fillRect(0, 0, W, H);
}

/** Sample the spectrum on a log-ish scale so bass doesn't hog everything. */
function band(freq, i, n, maxFrac = 0.7) {
  const idx = Math.floor(Math.pow(i / n, 2) * freq.length * maxFrac);
  return freq[idx] / 255;
}

// ---------------------------------------------------------------- Palettes
// Hand-picked colour gradients. Visuals that use them drift from one to the
// next in a random order (with randomly generated ones and the odd full
// rainbow mixed in), so the colours are different every time.
const PALETTES = [
  ['#7c3aed', '#a78bfa', '#2dd4bf', '#14b8a6'],            // Driftwave
  ['#ff71ce', '#01cdfe', '#05ffa1', '#b967ff'],            // vaporwave
  ['#ff2a6d', '#ff8fb1', '#05d9e8', '#7b2fff'],            // synthwave
  ['#ff7e5f', '#feb47b', '#ff3f81', '#8e2de2'],            // sunset
  ['#00c9ff', '#92fe9d', '#00f2fe', '#4facfe'],            // lagoon
  ['#f83600', '#f9d423', '#ff4e50', '#fc913a'],            // fire
  ['#00f5a0', '#00d9f5', '#7f00ff'],                       // northern lights
  ['#ff9a9e', '#fad0c4', '#a18cd1', '#fbc2eb'],            // cotton candy
  ['#c6ff00', '#00e5ff', '#651fff'],                       // neon
  ['#39ff14', '#ccff00', '#00ffd5'],                       // toxic
  ['#c471f5', '#fa71cd', '#f7b267'],                       // lavender dusk
  ['#f7971e', '#ffd200', '#fff1a8', '#ff6a00'],            // gold
  ['#ff00ff', '#00ffff', '#8a2be2'],                       // magenta / cyan
  ['#1cb5e0', '#3a7bd5', '#00d2ff', '#a0f0ff'],            // deep sea
  ['#1d976c', '#93f9b9', '#38ef7d'],                       // mojito
  ['#7f00ff', '#e100ff', '#ff00aa'],                       // purple haze
  ['#f857a6', '#ff5858', '#ffc837', '#00e0ff'],            // tropical
  ['#ffafbd', '#ffc3a0', '#ff6a88', '#ffe1ec'],            // cherry blossom
  ['#4776e6', '#8e54e9', '#00f0ff'],                       // electric
  ['#fdfc47', '#24fe41', '#ff9a00'],                       // citrus
  ['#fcfdbf', '#fc8961', '#e2457a', '#ff4fa0'],            // magma
  ['#00ffcc', '#ff00ff', '#ffcc00'],                       // miami
  ['#a8edea', '#fed6e3', '#8fd3f4'],                       // arctic
  ['#ff512f', '#dd2476', '#ff9068'],                       // ember
  ['#11998e', '#38ef7d', '#f9d423'],                       // emerald gold
  ['#4e54c8', '#8f94fb', '#ff7eb3'],                       // royal
  ['#ee0979', '#ff6a00', '#ffd86f'],                       // blood orange
  ['#43e97b', '#38f9d7', '#667eea', '#764ba2'],            // spring night
];
const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const PAL_RGB = PALETTES.map((p) => p.map(hexRgb));

function hslRgb(h, s, l) {
  h = ((h % 360) + 360) % 360 / 360;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const f = (t) => {
    t = (t + 1) % 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
}

/** A random palette that still hangs together: analogous, split or triadic hues. */
function randomPalette() {
  const h = Math.random() * 360;
  const schemes = [[0, 30, 60, 90], [0, 150, 210], [0, 120, 240], [0, 40, 180, 220], [0, -35, 35]];
  const sc = schemes[Math.floor(Math.random() * schemes.length)];
  return sc.map((d) => hslRgb(h + d, 0.85 + Math.random() * 0.15, 0.5 + Math.random() * 0.15));
}
const RAINBOW = 'rainbow';

/**
 * A palette player for one visual. pal.update(a) each frame, then
 * pal.css(f, alpha, light) / pal.rgb(f) for any position f along the gradient
 * (it wraps around smoothly). light > 0 brightens toward white, < 0 darkens.
 */
function makePalette(opts = {}) {
  const hold = opts.hold || [12, 20];
  const st = { cur: null, nxt: null, k: 1, timer: 0, shift: Math.random(), hist: [], wasHome: false };
  // opts.home: a palette to keep coming back to between side trips
  // opts.only: stick to these palettes (no random ones, no rainbow)
  const holdFor = (p) => (p === opts.home && opts.homeHold ? lerp(opts.homeHold[0], opts.homeHold[1], Math.random()) : lerp(hold[0], hold[1], Math.random()));
  const pick = () => {
    if (opts.only) {
      const rest = opts.only.filter((p) => p !== st.cur);
      return rest[Math.floor(Math.random() * rest.length)];
    }
    if (opts.home && !st.wasHome) { st.wasHome = true; return opts.home; }
    st.wasHome = false;
    const r = Math.random();
    if (r < 0.08) return RAINBOW;
    if (r < 0.38) return randomPalette();
    let i;
    do { i = Math.floor(Math.random() * PAL_RGB.length); } while (st.hist.includes(i));
    st.hist.push(i); if (st.hist.length > 8) st.hist.shift();
    return PAL_RGB[i];
  };
  const sample = (p, f) => {
    f = ((f % 1) + 1) % 1;
    if (p === RAINBOW) return hslRgb(f * 360, 1, 0.56);
    // ping-pong through the stops so the loop has no seam
    const n = p.length, x = f * 2 * (n - 1);
    const pos = x <= n - 1 ? x : 2 * (n - 1) - x;
    const i = Math.min(n - 2, Math.floor(pos)), t = pos - i;
    const s = t * t * (3 - 2 * t), A = p[i], B = p[i + 1];
    return [A[0] + (B[0] - A[0]) * s, A[1] + (B[1] - A[1]) * s, A[2] + (B[2] - A[2]) * s];
  };
  const pal = {
    boost: 0,
    reset() { st.wasHome = false; st.cur = pick(); st.nxt = null; st.k = 1; st.timer = holdFor(st.cur); st.shift = Math.random(); },
    update(a) {
      if (!st.cur) pal.reset();
      st.shift += a.dt * (opts.flow ?? 0.02) * (1 + (a.nm || 0) + pal.boost);
      st.timer -= a.dt;
      if (!st.nxt && st.timer <= 0) { st.nxt = pick(); st.k = 0; }
      if (st.nxt) {
        st.k += a.dt / 3.5;
        if (st.k >= 1) { st.cur = st.nxt; st.nxt = null; st.k = 1; st.timer = holdFor(st.cur); }
      }
    },
    rgb(f) {
      if (!st.cur) pal.reset();
      let C = sample(st.cur, f + st.shift);
      if (st.nxt) {
        const B = sample(st.nxt, f + st.shift), k = st.k * st.k * (3 - 2 * st.k);
        C = [C[0] + (B[0] - C[0]) * k, C[1] + (B[1] - C[1]) * k, C[2] + (B[2] - C[2]) * k];
      }
      // vivid: push pastel colours away from grey (feedback visuals wash
      // pale colours out to white otherwise)
      if (opts.vivid) {
        const mx = Math.max(C[0], C[1], C[2]), mn = Math.min(C[0], C[1], C[2]);
        const t = Math.min(1, (mx - mn) / 255 * 1.6 + 0.25);
        C = C.map((x) => Math.max(0, Math.min(255, mx - (mx - x) / t * (opts.vivid || 1))));
      }
      return C;
    },
    css(f, alpha = 1, light = 0) {
      let [r, g, b] = pal.rgb(f);
      if (light > 0) { r += (255 - r) * light; g += (255 - g) * light; b += (255 - b) * light; }
      else if (light < 0) { r *= 1 + light; g *= 1 + light; b *= 1 + light; }
      return `rgba(${r | 0},${g | 0},${b | 0},${alpha})`;
    },
  };
  return pal;
}

// ------------------------------------------------------------------- Ears
// Closer listening, for visuals that should follow the music hit by hit.

/** Ease toward a value over a time in seconds, the same at any frame rate. */
const easeTo = (from, to, dt, up, down) => lerp(from, to, 1 - Math.exp(-dt / (to > from ? up : down)));

/**
 * The spectrum as n levels (0-1) from lowHz to highHz. Each is measured against
 * its own recent range, so every part of the sound moves as much as the bass.
 */
function makeBands(n, lowHz, highHz, up, down) {
  const lv = new Float32Array(n), hi = new Float32Array(n), lo = new Float32Array(n).fill(1);
  const edge = (i) => lowHz * (highHz / lowHz) ** (i / n) / 21.5;
  return {
    lv,
    reset() { lv.fill(0); hi.fill(0); lo.fill(1); },
    update(a, gate) {
      for (let i = 0; i < n; i++) {
        const from = edge(i), to = Math.max(from + 1, edge(i + 1));
        let sum = 0, c = 0;
        for (let k = Math.floor(from); k < to; k++) { sum += a.freq[k]; c++; }
        const x = sum / c / 255;
        hi[i] = Math.max(x, hi[i] - a.dt * 0.04);
        lo[i] = Math.min(x, lo[i] + a.dt * 0.04);
        const v = Math.max(0, x - lo[i]) / Math.max(0.25, hi[i] - lo[i]);
        lv[i] = easeTo(lv[i], v ** 1.5 * gate, a.dt, up, down);
      }
    },
  };
}

/**
 * Hears each hit on its own, and how loud the song is right now.
 *   energy: 0-1, against the loudest this song has been lately; 0 is silence
 *   low / mid / high: { hit, env }, for drums and bass / snares, notes and
 *       voices / hats and sparkle. hit is how hard it struck (0-1) on the frame
 *       it struck and 0 otherwise; env jumps to that and then dies away; swell is
 *       env with a soft start.
 * On a busy song hits come many times a second, so let them move, grow or
 * recolour things, never brighten the picture: that turns into strobing.
 */
function makeEar() {
  const part = (from, to, gap, fall) => ({ from, to, gap, fall, hit: 0, env: 0, swell: 0, avg: 0, top: 0.1, wait: 0 });
  const e = { energy: 0, peak: 0.28, before: null, low: part(1, 8, 0.16, 0.2), mid: part(9, 185, 0.14, 0.16), high: part(230, 700, 0.09, 0.09) };
  const parts = [e.low, e.mid, e.high];
  e.reset = () => {
    // start by expecting a full song, so a soft intro looks soft; a recording
    // that stays quiet is given more room within half a minute
    e.energy = 0; e.peak = 0.28; e.before = null;
    for (const p of parts) { p.hit = p.env = p.swell = p.avg = p.wait = 0; p.top = 0.1; }
  };
  e.update = (a) => {
    let sum = 0;
    for (let i = 0; i < a.wave.length; i += 2) sum += (a.wave[i] - 128) ** 2;
    const rms = Math.sqrt(sum / (a.wave.length / 2)) / 128;
    e.peak = Math.max(rms, 0.1, e.peak * Math.exp(-a.dt * 0.03));
    e.energy = easeTo(e.energy, rms < 0.006 ? 0 : Math.min(1, rms / e.peak * 1.35), a.dt, 0.08, 0.4);
    const first = !e.before;
    if (first) e.before = new Uint8Array(a.freq.length);
    for (const p of parts) {
      // a hit is a sudden rise across its part of the spectrum
      let rise = 0;
      for (let i = p.from; i < p.to; i++) rise += Math.max(0, a.freq[i] - e.before[i]);
      rise = first ? 0 : rise / (p.to - p.from) / 255;
      p.wait -= a.dt; p.hit = 0;
      p.top = Math.max(rise, p.top * Math.exp(-a.dt * 0.25), 0.02);
      if (rise > p.avg * 1.5 + 0.005 && rise > p.top * 0.2 && p.wait <= 0) {
        p.hit = Math.min(1, rise / p.top * 1.1) * (0.15 + 0.85 * e.energy);
        p.wait = p.gap;
      }
      p.avg = easeTo(p.avg, rise, a.dt, 0.25, 0.25);
      p.env = Math.max(p.hit, p.env * Math.exp(-a.dt / p.fall));
      p.swell = easeTo(p.swell, p.env, a.dt, 0.06, 0.12);
    }
    e.before.set(a.freq);
  };
  return e;
}

// ---------------------------------------------------------------- Spectrum
const spectrum = {
  name: 'Spectrum',
  peaks: [], lv: [], pal: makePalette({ flow: 0.015 }),
  reset() { this.peaks = []; this.lv = []; this.pal.reset(); },
  resize(kx, ky) { this.peaks = this.peaks.map((p) => p * ky); },
  draw(g, W, H, a) {
    g.clearRect(0, 0, W, H);
    this.pal.update(a);
    const n = 96;
    const gap = W / n, x0 = 0;
    const base = H * 0.8, maxH = H * 0.62;
    const w = gap * 0.7, r = Math.min(w / 2, H * 0.01);
    // a soft floor line the bars stand on
    const fl = g.createLinearGradient(x0, 0, x0 + gap * n, 0);
    fl.addColorStop(0, this.pal.css(0, 0.2)); fl.addColorStop(0.5, this.pal.css(0.4, 0.35)); fl.addColorStop(1, this.pal.css(0.8, 0.2));
    g.fillStyle = fl; g.fillRect(x0, base + 1, gap * n, Math.max(1, H * 0.002));
    for (let i = 0; i < n; i++) {
      // rise fast, fall gently, so the bars glide instead of flicker
      const v = band(a.freq, i, n);
      const prev = this.lv[i] || 0;
      this.lv[i] = v > prev ? lerp(prev, v, 0.6) : lerp(prev, v, 0.18);
      const lv = this.lv[i];
      const h = Math.max(r * 2, lv * maxH);
      this.peaks[i] = Math.max((this.peaks[i] || 0) - H * 0.0025, h);
      const f = i / n * 0.8;
      const x = x0 + i * gap + (gap - w) / 2;
      const bar = g.createLinearGradient(0, base - h, 0, base);
      bar.addColorStop(0, this.pal.css(f, 0.95, 0.25 + lv * 0.3));
      bar.addColorStop(1, this.pal.css(f + 0.12, 0.55, -0.2));
      // faint glow behind the bar
      g.fillStyle = this.pal.css(f, 0.08 + lv * 0.12);
      g.beginPath(); g.roundRect(x - w * 0.4, base - h - w * 0.4, w * 1.8, h + w * 0.4, r * 2); g.fill();
      g.fillStyle = bar;
      g.beginPath(); g.roundRect(x, base - h, w, h, [r, r, 0, 0]); g.fill();
      // reflection, fading into the floor
      const rf = g.createLinearGradient(0, base + 3, 0, base + 3 + h * 0.3);
      rf.addColorStop(0, this.pal.css(f, 0.18 + lv * 0.1));
      rf.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = rf; g.fillRect(x, base + 3, w, h * 0.3);
      // floating peak caps
      g.fillStyle = this.pal.css(f, 0.9, 0.6);
      g.beginPath(); g.roundRect(x, base - this.peaks[i] - H * 0.014, w, Math.max(2, H * 0.005), r); g.fill();
    }
  },
};

// ------------------------------------------------------------- Swirl scope
const swirl = {
  name: 'Swirl',
  rot: 0,
  reset() { this.rot = 0; },
  draw(g, W, H, a) {
    fade(g, W, H, 0.08);
    const cx = W / 2, cy = H / 2;
    const R = Math.min(W, H) * (0.22 + a.bass * 0.12);
    this.rot += a.dt * (0.4 + a.mid * 2.5);
    g.globalCompositeOperation = 'lighter';
    g.lineWidth = Math.max(1.5, Math.min(W, H) * 0.004);
    for (let layer = 0; layer < 3; layer++) {
      const hue = (a.t * 40 + layer * 120) % 360;
      g.strokeStyle = `hsla(${hue},100%,60%,0.55)`;
      g.beginPath();
      const n = a.wave.length;
      for (let i = 0; i <= n; i += 4) {
        const s = (a.wave[i % n] - 128) / 128;
        const ang = (i / n) * TAU + this.rot * (layer % 2 ? -1 : 1) + layer;
        const r = R * (1 + layer * 0.25) + s * R * 0.9;
        const x = cx + Math.cos(ang) * r;
        const y = cy + Math.sin(ang) * r;
        i === 0 ? g.moveTo(x, y) : g.lineTo(x, y);
      }
      g.closePath();
      g.stroke();
    }
    g.globalCompositeOperation = 'source-over';
  },
};

// ------------------------------------------------------------------ Tunnel
const tunnel = {
  name: 'Tunnel',
  z: 0,
  reset() { this.z = 0; },
  draw(g, W, H, a) {
    fade(g, W, H, 0.25);
    const cx = W / 2 + Math.sin(a.t * 0.7) * W * 0.06;
    const cy = H / 2 + Math.cos(a.t * 0.5) * H * 0.06;
    this.z += a.dt * (0.6 + a.bass * 3 + (a.beat ? 1.5 : 0));
    const rings = 28;
    const sides = 6;
    const maxR = Math.hypot(W, H) * 0.6;
    g.lineWidth = Math.max(1.5, Math.min(W, H) * 0.003);
    for (let k = rings; k > 0; k--) {
      const depth = ((k - (this.z % 1)) / rings);           // 0 near .. 1 far
      const r = maxR * Math.pow(1 - depth, 2.2) + 4;
      const v = band(a.freq, k, rings, 0.5);
      const hue = (a.t * 30 + depth * 260 + Math.floor(this.z) * 25) % 360;
      g.strokeStyle = `hsla(${hue},100%,${45 + v * 30}%,${0.25 + (1 - depth) * 0.75})`;
      g.beginPath();
      const twist = a.t * 0.3 + depth * 3;
      for (let s = 0; s <= sides; s++) {
        const ang = (s / sides) * TAU + twist;
        const rr = r * (1 + v * 0.35 * Math.sin(s * 3 + a.t * 4));
        const x = cx + Math.cos(ang) * rr;
        const y = cy + Math.sin(ang) * rr;
        s === 0 ? g.moveTo(x, y) : g.lineTo(x, y);
      }
      g.stroke();
    }
  },
};

// --------------------------------------------------------------- Particles
// The music moves the sparks: the flow surges on kicks and glides in between,
// snares bend it into turning arms, hats add quick fine sparks, and quiet parts
// are only a little drifting dust. Hits never change the brightness: sparks are
// painted over each other rather than added up, and leave the centre a few at a
// time, so nothing can pile up into a flash.
const particles = {
  name: 'Starburst',
  list: [], ear: makeEar(), due: 0, dueFine: 0, turn: 0, hue: 0,
  reset() { this.list = []; this.ear.reset(); this.due = this.dueFine = 0; this.hue = Math.random() * 360; },
  resize(kx, ky) { for (const p of this.list) { p.x *= kx; p.y *= ky; } }, // speeds already follow the size
  /** speed(ang): how fast a spark thrown in that direction flies. */
  spawn(W, H, count, speed, size, hue) {
    const m = Math.min(W, H);
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * TAU, v = speed(ang), r = m * (0.012 + Math.random() * 0.07);
      this.list.push({
        // born spread around the middle, never in one spot
        x: W / 2 + Math.cos(ang) * r, y: H / 2 + Math.sin(ang) * r,
        vx: Math.cos(ang) * v, vy: Math.sin(ang) * v,
        life: 1, age: 0, hue: (hue + Math.random() * 60) % 360,
        size: (1 + Math.random() * 2.5) * size,
      });
    }
  },
  draw(g, W, H, a) {
    const ear = this.ear, frames = a.dt * 60;
    ear.update(a);
    const { energy: e, low, mid, high } = ear;
    fade(g, W, H, 1 - 0.84 ** frames);
    const scale = Math.min(W, H) / 600;
    // each snare nudges the colour on and swings the arms round
    this.hue = (this.hue + a.dt * (30 + mid.swell * 160)) % 360;
    this.turn += a.dt * (0.1 + mid.swell * 1.6);
    const turn = this.turn, arms = 0.25 + mid.swell * 0.75;
    this.due += a.dt * (12 + e * e * 380 + low.swell * 260);
    this.spawn(W, H, Math.floor(this.due), (ang) => (0.5 + Math.random() * 0.8) * (60 + e * 250) * (1 + arms * Math.cos((ang + turn) * 5)), 1, this.hue);
    this.due %= 1;
    this.dueFine += a.dt * high.swell * 110;
    this.spawn(W, H, Math.floor(this.dueFine), () => (0.7 + Math.random() * 0.6) * 480, 0.5, this.hue + 150);
    this.dueFine %= 1;

    const flow = (0.35 + e * 0.7 + low.swell * 2.6) * a.dt * scale, speedUp = 1.01 ** frames;
    const swell = 0.9 + e * 0.35 + low.swell * 0.5;
    const cx = W / 2, cy = H / 2, calm = Math.min(W, H) * 0.24;
    const next = [];
    for (const p of this.list) {
      p.x += p.vx * flow;
      p.y += p.vy * flow;
      p.vx *= speedUp; p.vy *= speedUp;
      p.age += a.dt;
      p.life -= a.dt * 0.45;
      if (p.life <= 0 || p.x < -20 || p.x > W + 20 || p.y < -20 || p.y > H + 20) continue;
      // fade in gently, and grow with distance
      const d = Math.min(1, Math.hypot(p.x - cx, p.y - cy) / calm);
      g.fillStyle = `hsla(${p.hue},95%,62%,${p.life * Math.min(1, p.age / 0.2) * (0.25 + 0.75 * d)})`;
      g.beginPath();
      g.arc(p.x, p.y, p.size * scale * (0.35 + 0.85 * d) * swell, 0, TAU);
      g.fill();
      next.push(p);
    }
    this.list = next.length > 4000 ? next.slice(-4000) : next;
  },
};


// ------------------------------------------------------------ Kaleidoscope
// Mirrored slices of the (smoothed) spectrum. Turns slowly; the beat makes it bloom.
const kaleido = {
  name: 'Kaleidoscope',
  rot: 0, curve: null, hot: 0, pal: makePalette(),
  reset() { this.rot = 0; this.curve = null; this.hot = 0; this.pal.reset(); },
  draw(g, W, H, a) {
    fade(g, W, H, 0.1);
    const pal = this.pal;
    pal.update(a);
    // how hard the song is hitting right now (0 calm .. 1 popping off)
    this.hot = lerp(this.hot, Math.min(1, ((a.nb + a.nm) / 2) * (0.6 + a.level)), 0.08);
    const hot = this.hot * this.hot;
    const cx = W / 2, cy = H / 2;
    const R = Math.min(W, H) * (0.46 + a.pulse * (0.04 + hot * 0.08));
    const slices = 12;
    this.rot += a.dt * (0.05 + a.nm * 0.18 + hot * 0.25);
    // a calm curve: the spectrum, smoothed over time so it glides instead of jitters
    const pts = 48;
    if (!this.curve) this.curve = new Float32Array(pts);
    for (let i = 0; i < pts; i++) this.curve[i] = lerp(this.curve[i], band(a.freq, i, pts, 0.6), 0.18 + hot * 0.3);
    g.globalCompositeOperation = 'lighter';
    g.lineWidth = Math.max(1, Math.min(W, H) * (0.003 + hot * 0.004));
    g.lineJoin = 'round';
    const n = a.wave.length;
    for (let s = 0; s < slices; s++) {
      g.save();
      g.translate(cx, cy);
      g.rotate(this.rot + (s / slices) * TAU);
      if (s % 2) g.scale(1, -1);
      const f = (s % 2) * 0.35 + s * 0.02;
      for (let layer = 0; layer < 2; layer++) {
        g.strokeStyle = pal.css(f + layer * 0.17, 0.35 + a.level * 0.3, a.pulse * 0.2);
        g.beginPath();
        for (let i = 0; i < pts; i++) {
          const f = i / (pts - 1);
          const x = f * R;
          const y = this.curve[i] * R * (0.22 + layer * 0.12) * (1 + hot * 1.6) * Math.sin(f * Math.PI) + Math.sin(f * 6 + a.t) * R * 0.02;
          i === 0 ? g.moveTo(x, y) : g.lineTo(x, y);
        }
        g.stroke();
      }
      // when the song really hits, the raw waveform whips through every slice
      if (hot > 0.15) {
        g.strokeStyle = pal.css(f + 0.33, Math.min(0.8, hot), 0.1);
        g.beginPath();
        for (let i = 0; i < 64; i++) {
          const f = i / 63, sV = (a.wave[(i * (n / 64)) | 0] - 128) / 128;
          const x = f * R, y = sV * R * 0.35 * hot * Math.sin(f * Math.PI);
          i === 0 ? g.moveTo(x, y) : g.lineTo(x, y);
        }
        g.stroke();
      }
      // a jewel that swells on the beat
      const jr = R * 0.015 * (1 + a.pulse * 3);
      g.fillStyle = pal.css(f + 0.5, 0.25 + a.pulse * 0.6, 0.2);
      g.beginPath();
      g.arc(R * 0.55, R * 0.08, jr, 0, TAU);
      g.fill();
      g.restore();
    }
    g.globalCompositeOperation = 'source-over';
  },
};

// --------------------------------------------------------- Feedback vortex
// Classic "feedback" trick: redraw the last frame slightly zoomed and rotated,
// then paint fresh shapes on top. Produces endless spiralling trails.
const vortex = {
  name: 'Vortex',
  buf: null, ph: 0, fx: 0, fy: 0, pal: makePalette({ vivid: 1, flow: 0.05, hold: [10, 16] }),
  reset() { this.buf = null; this.ph = Math.random() * 100; this.fx = this.fy = 0; this.pal.reset(); },
  resize(kx, ky) { this.fx *= kx; this.fy *= ky; },
  draw(g, W, H, a) {
    if (!this.buf || this.buf.width !== W || this.buf.height !== H) {
      this.buf = document.createElement('canvas');
      this.buf.width = W; this.buf.height = H;
    }
    const pal = this.pal;
    pal.update(a);
    this.ph += a.dt * (0.3 + a.nm * 0.4 + a.pulse * 0.3);
    const ph = this.ph, m = Math.min(W, H);
    // the eye of the vortex wanders around the screen on slow, uneven loops
    const tx = W / 2 + (Math.sin(ph * 0.37) + Math.sin(ph * 0.13 + 1) * 0.5) * W * 0.14;
    const ty = H / 2 + (Math.cos(ph * 0.29 + 0.5) + Math.sin(ph * 0.11) * 0.5) * H * 0.13;
    if (!this.fx) { this.fx = tx; this.fy = ty; }
    this.fx = lerp(this.fx, tx, 0.05); this.fy = lerp(this.fy, ty, 0.05);
    const cx = this.fx, cy = this.fy;
    const b = this.buf.getContext('2d');
    b.clearRect(0, 0, W, H);
    b.drawImage(g.canvas, 0, 0);
    g.fillStyle = 'rgba(0,0,0,0.2)';
    g.fillRect(0, 0, W, H);
    g.save();
    g.translate(cx, cy);
    g.rotate(0.004 + a.mid * 0.016);
    const z = 1.02 + a.bass * 0.06;
    g.scale(z, z);
    g.globalAlpha = 0.88;
    g.drawImage(this.buf, -cx, -cy);
    g.restore();
    g.globalAlpha = 1;
    // fresh ring of waveform, coloured along the gradient
    const R = m * 0.12;
    g.lineWidth = Math.max(2, m * 0.005);
    const n = a.wave.length;
    const segs = 24;
    const pt = (i) => {
      const sV = (a.wave[i % n] - 128) / 128;
      const ang = (i / n) * TAU + a.t * 0.5;
      const r = Math.max(R * 0.38, R + sV * R * 1.2);
      return [cx + Math.cos(ang) * r, cy + Math.sin(ang) * r];
    };
    for (let sg = 0; sg < segs; sg++) {
      g.strokeStyle = pal.css(sg / segs, 0.95);
      g.beginPath();
      const from = Math.floor((sg / segs) * n), to = Math.floor(((sg + 1) / segs) * n);
      for (let i = from; i <= to; i += 8) {
        const [x, y] = pt(i);
        i === from ? g.moveTo(x, y) : g.lineTo(x, y);
      }
      g.stroke();
    }
    // the heart: a spinning flower of light that blooms with the treble and
    // throbs on the kick, so the middle is never an empty hole
    const petals = 5 + (Math.floor(ph * 0.1) % 3) * 2;
    const core = R * (0.32 + a.nb * 0.18 + a.pulse * 0.22);
    for (let layer = 0; layer < 2; layer++) {
      g.fillStyle = pal.css(0.5 + layer * 0.25, 0.25 + a.level * 0.2, layer ? 0.1 : -0.1);
      g.beginPath();
      for (let i = 0; i <= 90; i++) {
        const th = (i / 90) * TAU;
        const rr = core * (0.35 + 0.65 * Math.abs(Math.cos(th * petals / 2 + ph * (layer ? -1.1 : 0.8)))) * (1 - layer * 0.35) * (1 + a.nt * 0.4);
        const x = cx + Math.cos(th + ph * 0.6) * rr, y = cy + Math.sin(th + ph * 0.6) * rr;
        i ? g.lineTo(x, y) : g.moveTo(x, y);
      }
      g.fill();
    }
    const gl = g.createRadialGradient(cx, cy, 0, cx, cy, core * 1.3);
    gl.addColorStop(0, pal.css(0.75, 0.25 + a.pulse * 0.35, 0.4));
    gl.addColorStop(0.35, pal.css(0.85, 0.08 + a.pulse * 0.1));
    g.globalCompositeOperation = 'lighter';
    gl.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gl; g.fillRect(cx - core * 1.3, cy - core * 1.3, core * 2.6, core * 2.6);
    g.globalCompositeOperation = 'source-over';
  },
};


// --------------------------------------------------------------- Radial sun
const sun = {
  name: 'Sunburst',
  draw(g, W, H, a) {
    fade(g, W, H, 0.3);
    const cx = W / 2, cy = H / 2;
    const r0 = Math.min(W, H) * (0.12 + a.bass * 0.06);
    const maxL = Math.min(W, H) * 0.36;
    const n = 120;
    g.globalCompositeOperation = 'lighter';
    const glow = g.createRadialGradient(cx, cy, 0, cx, cy, r0 * 1.6);
    const hue = (a.t * 20) % 360;
    glow.addColorStop(0, `hsla(${hue},100%,75%,${0.5 + a.bass * 0.5})`);
    glow.addColorStop(1, 'hsla(0,0%,0%,0)');
    g.fillStyle = glow;
    g.fillRect(cx - r0 * 2, cy - r0 * 2, r0 * 4, r0 * 4);
    g.lineCap = 'round';
    g.lineWidth = Math.max(2, (TAU * r0) / n * 0.6);
    for (let i = 0; i < n; i++) {
      const half = i < n / 2 ? i : n - 1 - i;  // mirror left/right
      const v = band(a.freq, half, n / 2, 0.6);
      const ang = (i / n) * TAU - Math.PI / 2 + a.t * 0.1;
      const l = 4 + v * maxL;
      g.strokeStyle = `hsla(${(hue + half * 3) % 360},100%,${50 + v * 25}%,${0.4 + v * 0.6})`;
      g.beginPath();
      g.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
      g.lineTo(cx + Math.cos(ang) * (r0 + l), cy + Math.sin(ang) * (r0 + l));
      g.stroke();
    }
    g.globalCompositeOperation = 'source-over';
  },
};

// --------------------------------------------------------------- Spirograph
// Shapes glide from one form to the next (no twitching); the beat makes them glow.
const spiro = {
  name: 'Spirograph',
  phase: 0, r: 0.45, d: 0.8, spin: 0.3,
  reset() { this.phase = 0; this.r = 0.45; this.d = 0.8; this.spin = 0.3; },
  draw(g, W, H, a) {
    fade(g, W, H, 0.07);
    const cx = W / 2, cy = H / 2;
    const S = Math.min(W, H) * (0.42 + a.pulse * 0.03);
    this.r = lerp(this.r, 0.36 + a.nb * 0.16, 0.015);
    this.d = lerp(this.d, 0.6 + a.nt * 0.4, 0.015);
    this.spin = lerp(this.spin, 0.18 + a.nm * 0.5, 0.03);
    this.phase += a.dt * this.spin;
    const R = 1, r = this.r, d = this.d;
    g.globalCompositeOperation = 'lighter';
    g.lineWidth = Math.max(1, Math.min(W, H) * (0.0018 + a.pulse * 0.0015));
    g.lineJoin = 'round';
    for (let layer = 0; layer < 2; layer++) {
      g.strokeStyle = `hsla(${(a.t * 20 + layer * 160) % 360},100%,${58 + a.pulse * 12}%,${0.4 + a.level * 0.25})`;
      g.beginPath();
      const steps = 900;
      for (let i = 0; i <= steps; i++) {
        const t = (i / steps) * TAU * 6 + this.phase * (layer ? -1 : 1);
        const x = (R - r) * Math.cos(t) + d * Math.cos(((R - r) / r) * t);
        const y = (R - r) * Math.sin(t) - d * Math.sin(((R - r) / r) * t);
        const k = S / (R - r + d) * (layer ? 0.7 : 1);
        i === 0 ? g.moveTo(cx + x * k, cy + y * k) : g.lineTo(cx + x * k, cy + y * k);
      }
      g.stroke();
    }
    g.globalCompositeOperation = 'source-over';
  },
};

// ------------------------------------------------------------------ Terrain
// A glowing landscape made from the music, gliding toward you. Bass raises the
// middle, highs the edges; the newest ridge (closest to you) is the music right
// now. All ridges vanish into the sun on the horizon.
const terrain = {
  name: 'Terrain',
  rows: [], acc: 0, live: null, rip: [], quiet: 0,
  reset() { this.rows = []; this.acc = 0; this.live = null; this.rip = []; this.quiet = 0; },
  draw(g, W, H, a) {
    const cols = 48, maxRows = 34, every = 0.07;
    // ripples spread across the middle of the land on the beat (and now and
    // then on their own while the music is going)
    this.quiet += a.dt;
    if ((a.kick || (this.quiet > 1.3 && a.level > 0.2)) && this.rip.length < 6) {
      this.rip.push({ age: 0, s: 0.5 + a.nb * 0.6 + (a.kick ? 0.3 : 0), x: (Math.random() - 0.5) * 10, z: 6 + Math.random() * 6 });
      this.quiet = 0;
    }
    for (const r of this.rip) r.age += a.dt;
    this.rip = this.rip.filter((r) => r.age < 3.2);
    const rips = this.rip;
    const ripple = (i, zr) => {
      let h = 0;
      for (const r of rips) {
        const d = Math.hypot((i - (cols - 1) / 2) * 0.75 - r.x, zr - r.z);
        const off = d - r.age * 9;
        if (off > 3 || off < -8) continue;
        h += r.s * 0.22 * Math.cos(off * 1.4) * Math.exp(-off * off / 6) * Math.exp(-r.age * 1.1);
      }
      return h;
    };
    if (!this.live) this.live = new Float32Array(cols);
    for (let i = 0; i < cols; i++) {
      const half = Math.abs(i - (cols - 1) / 2) / ((cols - 1) / 2); // bass in the middle
      const v = band(a.freq, Math.floor(half * (cols / 2)), cols / 2, 0.55);
      this.live[i] = lerp(this.live[i], v * (0.55 + 0.45 * Math.cos(half * Math.PI * 0.5)) * (1 + a.pulse * 0.35), 0.5);
    }
    this.acc += a.dt;
    if (this.acc >= every || !this.rows.length) {
      this.acc = this.acc % every;
      // soften neighbouring peaks so ridges roll instead of forming blocks
      const row = Float32Array.from(this.live);
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 1; i < cols - 1; i++) row[i] = (row[i - 1] + row[i] * 2 + row[i + 1]) / 4;
      }
      for (let i = 0; i < cols; i++) row[i] *= 0.75 + 0.25 * Math.sin(i * 0.9 + a.t * 1.3 + this.rows.length);
      this.rows.unshift(row);
      if (this.rows.length > maxRows) this.rows.pop();
    }
    const scroll = this.acc / every; // glide smoothly between ridges
    const horizon = H * 0.42;
    const sky = g.createLinearGradient(0, 0, 0, horizon);
    // colours sway between violet and magenta only (never green)
    const hue = 20 * Math.sin(a.t * 0.05);
    sky.addColorStop(0, `hsl(${265 + hue},60%,4%)`);
    sky.addColorStop(1, `hsl(${305 + hue},70%,${12 + a.pulse * 8}%)`);
    g.fillStyle = sky; g.fillRect(0, 0, W, horizon + 1);
    g.fillStyle = '#05040a'; g.fillRect(0, horizon, W, H - horizon);
    // a big sun far off in the distance, sitting behind the ridges
    const sunR = Math.min(W, H) * (0.21 + a.nb * 0.025 + a.pulse * 0.015);
    const sy = horizon - sunR * 0.3;
    const glow = g.createRadialGradient(W / 2, sy, sunR * 0.6, W / 2, sy, sunR * 2.6);
    glow.addColorStop(0, `hsla(${(hue + 330) % 360},100%,60%,${0.3 + a.pulse * 0.25})`);
    glow.addColorStop(1, 'hsla(0,0%,0%,0)');
    g.fillStyle = glow; g.fillRect(0, 0, W, horizon);
    g.save();
    g.beginPath(); g.rect(0, 0, W, horizon); g.clip();
    const sg = g.createLinearGradient(0, sy - sunR, 0, sy + sunR);
    sg.addColorStop(0, '#ffd36b'); sg.addColorStop(0.6, '#ff5f8f'); sg.addColorStop(1, '#c42fd0');
    g.fillStyle = sg;
    g.beginPath(); g.arc(W / 2, sy, sunR, 0, TAU); g.fill();
    // slow drifting smoke in front of the sun, thicker when the bass hits
    for (let k = 0; k < 6; k++) {
      const px = ((k * 0.23 + a.t * (0.012 + k * 0.004)) % 1.4 - 0.2) * W;
      const py = horizon - sunR * (0.1 + (k % 3) * 0.35) + Math.sin(a.t * 0.3 + k) * sunR * 0.1;
      const pr = sunR * (0.7 + (k % 2) * 0.5);
      const sm = g.createRadialGradient(px, py, 0, px, py, pr);
      sm.addColorStop(0, `hsla(${290 + hue},40%,${18 + a.nb * 10}%,${0.35 + a.nb * 0.2})`);
      sm.addColorStop(1, 'hsla(0,0%,0%,0)');
      g.fillStyle = sm; g.fillRect(px - pr, py - pr, pr * 2, pr * 2);
    }
    g.restore();
    // ridges, far to near
    const vx = W / 2;
    for (let rI = this.rows.length - 1; rI >= 0; rI--) {
      const row = this.rows[rI];
      const z = (rI + scroll) / maxRows;          // 0 near .. 1 far
      if (z > 1) continue;
      const p = 1 / (1 + z * 9);                  // perspective: 1 near .. 0.1 far
      const y0 = horizon + (H * 1.05 - horizon) * (p - 0.1) / 0.9;
      const spread = W * 1.3 * p;
      const lift = H * 0.55 * p;
      const xs = (i) => vx + ((i / (cols - 1)) - 0.5) * spread * 2;
      const zr = rI + scroll;
      const ys = (i) => y0 - Math.max(0, row[i] + ripple(i, zr)) * lift;
      g.beginPath();
      g.moveTo(xs(0), ys(0));
      for (let i = 1; i < cols - 1; i++) {
        const mx = (xs(i) + xs(i + 1)) / 2, my = (ys(i) + ys(i + 1)) / 2;
        g.quadraticCurveTo(xs(i), ys(i), mx, my);
      }
      g.lineTo(xs(cols - 1), ys(cols - 1));
      g.lineTo(xs(cols - 1), H + 2); g.lineTo(xs(0), H + 2); g.closePath();
      const fill = g.createLinearGradient(0, y0 - lift, 0, y0 + lift * 0.3);
      const rh = (280 - z * 110 + hue + 360) % 360;
      fill.addColorStop(0, `hsla(${rh},80%,${10 + (1 - z) * (8 + a.nb * 10)}%,1)`);
      fill.addColorStop(1, '#05040a');
      g.fillStyle = fill;
      g.fill();
      g.strokeStyle = `hsla(${rh},100%,${48 + a.nm * 12 + a.pulse * 18 * (1 - z)}%,${(1 - z) * 0.65 + 0.35})`;
      g.lineWidth = Math.max(1, H * 0.0035 * p + (rI === 0 ? a.pulse * 2 : 0));
      g.stroke();
    }
  },
};

// ------------------------------------------------------------------ Mandala
// Deep, saturated petals with a delay echo: every frame the last one swells
// outward and turns a little, so each beat leaves rings of ghost petals. A
// soft coloured smoke, made from the mandala itself, swirls behind it.
const mandala = {
  name: 'Mandala',
  crisp: null, smoke: null, tmp: null, sw: 0, sh: 0, ph: 0, pal: makePalette({ vivid: 1, flow: 0.015 }),
  reset() { this.crisp = null; this.smoke = null; this.ph = Math.random() * 100; this.pal.reset(); },
  petals(g, W, H, a, cx, cy) {
    const maxR = Math.min(W, H) * 0.42;
    const rings = 7, pal = this.pal;
    g.globalCompositeOperation = 'lighter';
    for (let k = 0; k < rings; k++) {
      const v = band(a.freq, k + 1, rings + 1, 0.5);
      const petals = 6 + k * 3;
      const ringR = maxR * ((k + 1) / rings);
      const size = maxR / rings * (0.6 + v * (0.7 + k * 0.12));
      const rot = a.t * (k % 2 ? -0.25 : 0.25) * (1 + k * 0.15);
      // inner rings pile up, so they get less light each and never go white
      const dim = 0.3 + 0.7 * (k / (rings - 1));
      g.fillStyle = pal.css(k / rings * 0.6, (0.18 + v * 0.4) * dim, v * 0.1 - 0.1);
      g.strokeStyle = pal.css(k / rings * 0.6 + 0.1, (0.3 + v * 0.5) * dim, 0.2);
      g.lineWidth = Math.max(1, Math.min(W, H) * 0.0015);
      for (let p = 0; p < petals; p++) {
        const ang = (p / petals) * TAU + rot;
        g.save();
        g.translate(cx + Math.cos(ang) * ringR * 0.85, cy + Math.sin(ang) * ringR * 0.85);
        g.rotate(ang);
        g.beginPath();
        g.ellipse(0, 0, size, size * 0.38, 0, 0, TAU);
        g.fill();
        g.stroke();
        g.restore();
      }
    }
    g.globalCompositeOperation = 'source-over';
  },
  draw(g, W, H, a) {
    const sw = 320, sh = Math.max(1, Math.round(sw * H / W));
    if (!this.crisp || this.crisp.width !== W || this.crisp.height !== H) {
      this.crisp = document.createElement('canvas'); this.crisp.width = W; this.crisp.height = H;
    }
    if (!this.smoke || this.sw !== sw || this.sh !== sh) {
      this.smoke = document.createElement('canvas'); this.smoke.width = sw; this.smoke.height = sh;
      this.tmp = document.createElement('canvas'); this.tmp.width = sw; this.tmp.height = sh;
      this.sw = sw; this.sh = sh;
    }
    this.pal.update(a);
    this.ph += a.dt * (0.4 + a.nm * 0.5);
    const ph = this.ph, cx = W / 2, cy = H / 2;
    // delay echo: the last frame grows outward, turns, and fades
    const c = this.crisp.getContext('2d');
    c.globalCompositeOperation = 'copy';
    c.save();
    c.translate(cx, cy);
    c.rotate(Math.sin(ph * 0.3) * 0.01 + 0.004);
    const z = 1.012 + a.nb * 0.02 + a.pulse * 0.03;
    c.scale(z, z);
    c.globalAlpha = 0.6 + a.level * 0.06;
    c.drawImage(this.crisp, -cx, -cy);
    c.restore();
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
    this.petals(c, W, H, a, cx, cy);
    // smoke: a blurry copy of the mandala, swirled and drifting outward
    const s = this.smoke.getContext('2d'), tc = this.tmp.getContext('2d');
    tc.globalCompositeOperation = 'copy';
    tc.drawImage(this.smoke, 0, 0);
    s.globalCompositeOperation = 'source-over';
    s.fillStyle = '#000'; s.fillRect(0, 0, sw, sh);
    s.save();
    s.translate(sw / 2 + Math.sin(ph * 0.5) * 1.5, sh / 2 + Math.cos(ph * 0.4) * 1.5);
    s.rotate(Math.sin(ph * 0.21) * (0.03 + a.nm * 0.03));
    const sz = 1.01 + a.nb * 0.015;
    s.scale(sz, sz);
    s.drawImage(this.tmp, -sw / 2, -sh / 2);
    s.restore();
    s.fillStyle = 'rgba(0,0,0,0.05)'; s.fillRect(0, 0, sw, sh);
    s.globalAlpha = 0.04 + a.pulse * 0.04;
    s.globalCompositeOperation = 'lighter';
    s.drawImage(this.crisp, 0, 0, sw, sh);
    s.globalAlpha = 1;
    s.globalCompositeOperation = 'source-over';
    g.globalCompositeOperation = 'source-over';
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(this.smoke, 0, 0, W, H);
    g.globalCompositeOperation = 'lighter';
    g.drawImage(this.crisp, 0, 0);
    g.globalCompositeOperation = 'source-over';
  },
};

// ------------------------------------------------------------------ Aurora
// Curtains of light. Each curtain follows its own part of the music, and its
// rays shoot up with it; the beat makes the whole sky flare.
const aurora = {
  name: 'Aurora',
  stars: null,
  reset() { this.stars = null; },
  draw(g, W, H, a) {
    fade(g, W, H, 0.28, '3,3,12');
    if (!this.stars) this.stars = Array.from({ length: 90 }, () => [Math.random(), Math.random() * 0.6, Math.random()]);
    g.fillStyle = 'rgba(255,255,255,0.5)';
    for (const [x, y, s] of this.stars) {
      const tw = 0.3 + 0.7 * Math.abs(Math.sin(a.t * (0.5 + s) + s * 9));
      g.globalAlpha = tw * (0.4 + a.nt * 0.6);
      g.fillRect(x * W, y * H, 1.5, 1.5);
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'lighter';
    const bands = 4;
    const step = Math.max(3, W / 160);
    for (let b = 0; b < bands; b++) {
      const v = band(a.freq, b * 4 + 2, bands * 4 + 2, 0.5);
      const hue = (140 + b * 40 + a.t * 6) % 360;
      const baseY = H * (0.3 + b * 0.11);
      const amp = H * (0.04 + v * 0.12);
      const ray = H * (0.08 + v * 0.3 + a.pulse * 0.08);
      for (let x = 0; x <= W; x += step) {
        const y = baseY
          + Math.sin(x * 0.0035 + a.t * (0.35 + b * 0.12) + b) * amp
          + Math.sin(x * 0.011 - a.t * 0.6) * amp * 0.3;
        const flick = 0.6 + 0.4 * Math.sin(x * 0.05 + a.t * 3 + b);
        const h = ray * flick;
        const grad = g.createLinearGradient(0, y - h, 0, y + h * 0.15);
        grad.addColorStop(0, `hsla(${(hue + 50) % 360},100%,60%,0)`);
        grad.addColorStop(0.75, `hsla(${hue},100%,60%,${0.05 + v * 0.16 + a.pulse * 0.06})`);
        grad.addColorStop(1, `hsla(${hue},100%,70%,0)`);
        g.fillStyle = grad;
        g.fillRect(x, y - h, step + 0.5, h * 1.15);
      }
    }
    g.globalCompositeOperation = 'source-over';
  },
};

// --------------------------------------------------------------- Fireworks
// Every kick fires a burst right away, sized by the bass; quiet parts sparkle.
const fireworks = {
  name: 'Fireworks',
  sparks: [],
  cool: 0,
  reset() { this.sparks = []; this.cool = 0; },
  resize(kx, ky) { moveDots(this.sparks, kx, ky); },
  burst(W, H, a) {
    const x = W * (0.15 + Math.random() * 0.7), y = H * (0.15 + Math.random() * 0.45);
    const hue = Math.random() * 360;
    const n = 70 + Math.floor(a.level * 120);
    const sp = Math.min(W, H) * (0.25 + a.bass * 0.35);
    for (let i = 0; i < n; i++) {
      const ang = Math.random() * TAU, v = sp * (0.3 + Math.random() * 0.7);
      this.sparks.push({ x, y, vx: Math.cos(ang) * v, vy: Math.sin(ang) * v, life: 1, hue: (hue + Math.random() * 40) % 360 });
    }
  },
  draw(g, W, H, a) {
    fade(g, W, H, 0.16);
    this.cool -= a.dt;
    if (((a.beat || a.kick) && this.cool <= 0) || (this.cool < -0.6 && a.level > 0.02)) {
      // the harder the song hits, the more fireworks go up at once
      const hot = (a.nb + a.level) / 2;
      const n = 1 + (hot > 0.55 ? 1 : 0) + (hot > 0.75 ? 1 : 0);
      for (let k = 0; k < n; k++) this.burst(W, H, a);
      this.cool = hot > 0.6 ? 0.1 : 0.18;
    }
    const grav = H * 0.35;
    const sz = Math.max(2, Math.min(W, H) * 0.005);
    g.globalCompositeOperation = 'lighter';
    const keep = [];
    for (const p of this.sparks) {
      p.vx *= 0.985; p.vy = p.vy * 0.985 + grav * a.dt;
      p.x += p.vx * a.dt; p.y += p.vy * a.dt;
      p.life -= a.dt * 0.55;
      if (p.life <= 0) continue;
      g.fillStyle = `hsla(${p.hue},100%,${55 + p.life * 25}%,${p.life})`;
      g.fillRect(p.x, p.y, sz, sz);
      keep.push(p);
    }
    this.sparks = keep.length > 6000 ? keep.slice(-6000) : keep;
    g.globalCompositeOperation = 'source-over';
  },
};

// --------------------------------------------------------------------- Warp
// Speed is the song: quiet parts coast, loud ones fly, and each kick is a jump
// that stretches the stars. Around the circle they light up with their own part
// of the spectrum, bass at the bottom and highs at the top.
const warp = {
  name: 'Warp',
  stars: [], ear: makeEar(), bands: makeBands(16, 50, 11000, 0.03, 0.16), roll: 0, spin: 0, way: 1,
  reset() { this.stars = []; this.ear.reset(); this.bands.reset(); this.roll = this.spin = 0; },
  draw(g, W, H, a) {
    const { ear, bands } = this;
    ear.update(a); bands.update(a, 0.3 + 0.7 * ear.energy);
    const { energy: e, low, mid } = ear, lv = bands.lv;
    fade(g, W, H, 1 - 0.65 ** (a.dt * 60));
    if (!this.stars.length) {
      for (let i = 0; i < 700; i++) this.stars.push({ x: (Math.random() - 0.5) * 2, y: (Math.random() - 0.5) * 2, z: Math.random() });
    }
    const speed = (0.09 + e * e * 1.4 + low.env * 2.1) * a.dt;
    const tail = speed * (1 + low.env * 2.5); // longer streaks on the jump
    // snares and big notes nudge the whole field round, left then right
    if (mid.hit > 0.35) { this.way = -this.way; this.spin += this.way * mid.hit * 0.5; }
    this.spin *= Math.exp(-a.dt * 5);
    this.roll += this.spin * a.dt;
    const co = Math.cos(this.roll), si = Math.sin(this.roll);
    const cx = W / 2, cy = H / 2, F = Math.min(W, H) * 0.5, px = Math.min(W, H) / 600;
    g.lineCap = 'round';
    for (const s of this.stars) {
      s.z -= speed;
      if (s.z <= 0.01) { s.x = (Math.random() - 0.5) * 2; s.y = (Math.random() - 0.5) * 2; s.z = 1; continue; }
      const pz = Math.min(1, s.z + tail);
      const x = s.x * co - s.y * si, y = s.x * si + s.y * co;
      const x1 = cx + (x / pz) * F, y1 = cy + (y / pz) * F;
      const x2 = cx + (x / s.z) * F, y2 = cy + (y / s.z) * F;
      const v = lv[Math.min(15, Math.floor(Math.acos(Math.max(-1, Math.min(1, y / (Math.hypot(x, y) || 1)))) / Math.PI * 16))];
      const hue = (a.t * 30 + (Math.atan2(y, x) / TAU) * 360) % 360;
      g.strokeStyle = `hsla(${hue},90%,${58 + v * 32}%,${(1 - s.z) * (0.7 + 0.3 * Math.min(1, v + low.env))})`;
      g.lineWidth = Math.max(1, (1 - s.z) * 3 * px * (0.9 + v * 1.3 + low.env * 0.5));
      g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
    }
  },
};

// ------------------------------------------------------------------- Tesla
// Two glowing orbs chase each other on a journey through smoky, swirling
// colour. The camera flies forward after them, rolls and lurches with the
// music; the smoke twists into whirlpools that flip direction; electricity
// jumps between the orbs as the music builds, and each kick cracks a big bolt
// that lights up the smoke around them.
const tesla = {
  name: 'Tesla',
  buf: null, tmp: null, bw: 0, bh: 0, ph: 0, crack: 0, lit: 0, much: 0, bolts: null, prev: null,
  roll: 0, rollV: 0, punch: 0, push: 0, pulse: 0, twirl: 1, pal: makePalette({ vivid: 1, flow: 0.01, hold: [14, 22] }),
  reset() {
    this.buf = null; this.ph = Math.random() * 50; this.crack = this.lit = this.much = 0; this.prev = null;
    this.bolts = Array.from({ length: 7 }, () => ({ at: new Float32Array(129), to: new Float32Array(129), due: new Float32Array(129), d: new Float32Array(129) }));
    this.roll = 0; this.rollV = 0; this.punch = this.push = this.pulse = 0; this.twirl = 1; this.pal.reset();
  },
  /**
   * One bolt from a to b. Its kinks slide to new places instead of jumping, so
   * it crawls like electricity without flickering.
   */
  bolt(g, b, dt, x1, y1, x2, y2, rough) {
    const len = Math.hypot(x2 - x1, y2 - y1) || 1, nx = -(y2 - y1) / len, ny = (x2 - x1) / len;
    const { at, to, due, d } = b;
    for (let i = 1; i < 128; i++) {
      due[i] -= dt;
      if (due[i] <= 0) { to[i] = Math.random() - 0.5; due[i] = 0.08 + Math.random() * 0.22; }
      at[i] = easeTo(at[i], to[i], dt, 0.07, 0.07);
    }
    for (let step = 64, amp = len * rough * 1.3; step >= 1; step /= 2, amp *= 0.55) {
      for (let i = step; i < 128; i += step * 2) d[i] = (d[i - step] + d[i + step]) / 2 + at[i] * amp;
    }
    g.beginPath();
    for (let i = 0; i <= 128; i++) g.lineTo(lerp(x1, x2, i / 128) + nx * d[i], lerp(y1, y2, i / 128) + ny * d[i]);
  },
  draw(g, W, H, a) {
    const bw = 400, bh = Math.max(1, Math.round(bw * H / W)), sx = W / bw;
    if (!this.buf || this.bw !== bw || this.bh !== bh) {
      this.buf = document.createElement('canvas'); this.buf.width = bw; this.buf.height = bh;
      this.tmp = document.createElement('canvas'); this.tmp.width = bw; this.tmp.height = bh;
      this.bw = bw; this.bh = bh; this.prev = null;
    }
    const pal = this.pal;
    pal.update(a);
    this.ph += a.dt * (0.45 + a.nm * 0.5 + a.pulse * 0.6);
    const ph = this.ph;
    // camera: rolls on a spring that the kicks knock around, and punches in
    this.rollV += (Math.sin(ph * 0.33) * 0.22 - this.roll) * a.dt * 1.5;
    if (a.kick) this.rollV += (Math.random() - 0.5) * (0.4 + a.nb * 0.6);
    this.rollV *= Math.exp(-a.dt * 2.2);
    this.roll += this.rollV * a.dt;
    this.push = Math.max(this.push * Math.exp(-a.dt * 4), a.kick ? 0.06 + a.nb * 0.05 : 0);
    this.punch = easeTo(this.punch, this.push, a.dt, 0.06, 0.02);
    const pulse = this.pulse = easeTo(this.pulse, a.pulse, a.dt, 0.06, 0.02);
    const cam = 1.3 + Math.abs(Math.sin(this.roll)) * 0.35 + this.punch;
    // the orbs dance on slow, looping paths and swing apart with the bass
    const spread = 0.26 + a.nb * 0.08;
    const cx = bw / 2 + Math.sin(ph * 0.23) * bw * 0.08, cy = bh / 2 + Math.cos(ph * 0.31) * bh * 0.06;
    const ang = ph * 0.9;
    const o = [
      [cx + Math.cos(ang) * bw * spread, cy + Math.sin(ang * 1.3) * bh * spread * 1.1],
      [cx - Math.cos(ang) * bw * spread, cy - Math.sin(ang * 1.3) * bh * spread * 1.1],
    ];
    // The camera zooms in and rolls, which used to push the orbs out of the
    // picture. Work out where each one lands on screen, ease it to a stop before
    // the edge, and turn that back into a place on the smoke.
    const trail = bw * (0.03 + a.nb * 0.035 + pulse * 0.02);
    const room = Math.max(trail * cam / 2, Math.min(bw, bh) * (0.035 + a.nb * 0.025 + pulse * 0.02)) + Math.min(bw, bh) * 0.03;
    const cosR = Math.cos(this.roll), sinR = Math.sin(this.roll);
    const ease = (v, max) => v / (1 + (v / max) ** 4) ** 0.25;
    for (const p of o) {
      const dx = (p[0] - bw / 2) * cam, dy = (p[1] - bh / 2) * cam;
      const x = ease(dx * cosR - dy * sinR, Math.max(1, bw / 2 - room)), y = ease(dx * sinR + dy * cosR, Math.max(1, bh / 2 - room));
      p[0] = bw / 2 + (x * cosR + y * sinR) / cam;
      p[1] = bh / 2 + (y * cosR - x * sinR) / cam;
    }
    const tone = [0.08, 0.58];
    // smoke: last frame, flown into (zoom toward the orbs) and twisted into a
    // whirlpool: the middle turns more than the edges, and the spin keeps
    // flipping back and forth
    const c = this.buf.getContext('2d'), tc = this.tmp.getContext('2d');
    tc.globalCompositeOperation = 'copy';
    tc.drawImage(this.buf, 0, 0);
    c.globalCompositeOperation = 'source-over';
    c.fillStyle = '#020108';
    c.fillRect(0, 0, bw, bh);
    this.twirl = lerp(this.twirl, Math.sin(ph * 0.19) > 0 ? 1 : -1, 0.015);
    const spin = this.twirl * (0.025 + a.nm * 0.04 + pulse * 0.03);
    const z = 1.014 + a.nb * 0.02 + pulse * 0.03;
    const rings = 6, Rmax = Math.hypot(bw, bh) * 0.6;
    for (let k = rings - 1; k >= 0; k--) {
      const r1 = Rmax * ((k + 1) / rings) ** 1.4;
      c.save();
      c.beginPath(); c.arc(cx, cy, r1 + 1, 0, TAU); c.clip();
      c.translate(cx, cy);
      c.rotate(spin * (1 - k / rings) * 1.6 + Math.sin(ph * 0.7 + k) * 0.004);
      c.scale(z, z);
      c.drawImage(this.tmp, -cx, -cy + Math.sin(ph * 0.5 + k) * 0.5);
      c.restore();
    }
    c.fillStyle = 'rgba(2,1,8,0.04)'; // slow fade: trails linger
    c.fillRect(0, 0, bw, bh);
    c.lineCap = 'round';
    // each orb paints a thick streak from where it was to where it is
    for (let k = 0; k < 2; k++) {
      const p0 = this.prev ? this.prev[k] : o[k];
      c.strokeStyle = pal.css(tone[k], 0.65 + a.level * 0.35);
      c.lineWidth = trail;
      c.beginPath(); c.moveTo(p0[0], p0[1]); c.lineTo(o[k][0], o[k][1]); c.stroke();
    }
    // the music itself, as a shimmering ribbon strung between the orbs
    // (fainter in pale colours, which are far brighter than blue or red ones)
    const n = a.wave.length;
    const [red, green, blue] = pal.rgb(0.33), bright = (0.21 * red + 0.72 * green + 0.07 * blue) / 255;
    c.strokeStyle = pal.css(0.33, (0.25 + a.level * 0.3) / (0.9 + bright * 1.5), 0.2);
    c.lineWidth = 1.5;
    c.beginPath();
    for (let i = 0; i <= 64; i++) {
      const f = i / 64, sV = (a.wave[(f * (n - 1)) | 0] - 128) / 128;
      const x = lerp(o[0][0], o[1][0], f), y = lerp(o[0][1], o[1][1], f) + sV * bh * 0.18 * Math.sin(f * Math.PI);
      i ? c.lineTo(x, y) : c.moveTo(x, y);
    }
    c.stroke();
    this.prev = o;
    // a kick swells the lightning and lights up the smoke around the orbs, as a
    // soft glow that comes and goes, never as a flash
    this.crack = Math.max(this.crack * Math.exp(-a.dt * 5), a.kick ? 1 : 0);
    this.lit = easeTo(this.lit, this.crack, a.dt, 0.12, 0.35);
    if (this.lit > 0.02) {
      c.globalCompositeOperation = 'lighter';
      for (let k = 0; k < 2; k++) {
        const r = bw * 0.35;
        const gr = c.createRadialGradient(o[k][0], o[k][1], 0, o[k][0], o[k][1], r);
        gr.addColorStop(0, pal.css(tone[k], Math.min(1, a.dt * 1.8) * this.lit));
        gr.addColorStop(1, 'rgba(0,0,0,0)');
        c.fillStyle = gr; c.fillRect(o[k][0] - r, o[k][1] - r, r * 2, r * 2);
      }
      c.globalCompositeOperation = 'source-over';
    }
    g.fillStyle = '#020108'; g.fillRect(0, 0, W, H);
    g.save();
    g.translate(W / 2, H / 2);
    g.rotate(this.roll);
    g.scale(cam, cam);
    g.translate(-W / 2, -H / 2);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(this.buf, 0, 0, W, H);
    // crisp orbs and electricity on top, at full resolution
    const m = Math.min(W, H);
    const orbR = m * (0.035 + a.nb * 0.025 + pulse * 0.02) / cam;
    const O = o.map(([x, y]) => [x * sx, y * sx]);
    g.globalCompositeOperation = 'lighter';
    O.forEach(([x, y], k) => {
      const gl = g.createRadialGradient(x, y, 0, x, y, orbR * 4);
      gl.addColorStop(0, pal.css(tone[k], 1, 0.85));
      gl.addColorStop(0.2, pal.css(tone[k], 0.75, 0.15));
      gl.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gl; g.fillRect(x - orbR * 4, y - orbR * 4, orbR * 8, orbR * 8);
    });
    this.much = easeTo(this.much, a.nm * 2 + a.level * 2 + this.lit * 2, a.dt, 0.15, 0.4);
    g.lineJoin = 'round';
    this.bolts.forEach((b, i) => {
      const al = Math.min(1, this.much + 0.5 - i), f = tone[i % 2]; // bolts fade in and out one by one
      if (al <= 0) return;
      this.bolt(g, b, a.dt, O[0][0], O[0][1], O[1][0], O[1][1], 0.1 + a.nt * 0.12 + this.lit * 0.08);
      g.strokeStyle = pal.css(f, (0.1 + this.lit * 0.06) * al, 0.3);
      g.lineWidth = m * (0.01 + this.lit * 0.006) / cam;
      g.stroke();
      g.strokeStyle = pal.css(f, (0.5 + this.lit * 0.2) * al, 0.8);
      g.lineWidth = Math.max(1, m * 0.002 / cam);
      g.stroke();
    });
    g.restore();
    g.globalCompositeOperation = 'source-over';
  },
};

// -------------------------------------------------------------------- Halo
// A glowing heart wrapped in rings of light that tumble around it in 3D like
// a gyroscope. Each ring is drawn from the music and ripples with it; the
// kick spins them faster, makes them flare, and sends a shockwave out. The
// whole halo floats around the screen, leaving soft trails.
const halo = {
  name: 'Halo',
  rings: null, waves: [], ph: 0, x: 0, y: 0, pal: makePalette({ flow: 0.03 }),
  reset() {
    this.ph = Math.random() * 100; this.waves = []; this.x = this.y = 0; this.pal.reset();
    this.rings = Array.from({ length: 4 }, (_, i) => ({
      ax: Math.random() * TAU, ay: Math.random() * TAU,          // orientation
      wx: (0.15 + Math.random() * 0.25) * (i % 2 ? -1 : 1),      // tumble speeds
      wy: (0.1 + Math.random() * 0.2) * (i % 2 ? 1 : -1),
      kick: 0, r: 0.2 + i * 0.065, off: i * 97,
    }));
  },
  resize(kx, ky) { this.x *= kx; this.y *= ky; for (const w of this.waves) w.r *= Math.min(kx, ky); },
  draw(g, W, H, a) {
    if (!this.rings) this.reset();
    const pal = this.pal;
    pal.update(a);
    fade(g, W, H, 0.22);
    this.ph += a.dt * (0.4 + a.nm * 0.5);
    const ph = this.ph, m = Math.min(W, H);
    // float around the screen on lazy loops
    const tx = W / 2 + (Math.sin(ph * 0.31) + Math.sin(ph * 0.17 + 2) * 0.4) * W * 0.16;
    const ty = H / 2 + (Math.cos(ph * 0.23) + Math.sin(ph * 0.13) * 0.4) * H * 0.12;
    if (!this.x) { this.x = tx; this.y = ty; }
    this.x = lerp(this.x, tx, 0.04); this.y = lerp(this.y, ty, 0.04);
    const cx = this.x, cy = this.y;
    if (a.kick) this.waves.push({ r: m * 0.08, life: 1, f: Math.random() });
    g.globalCompositeOperation = 'lighter';
    // shockwaves
    for (const w of this.waves) {
      w.r += a.dt * m * (0.5 + w.life * 0.6);
      w.life -= a.dt * 0.9;
      if (w.life <= 0) continue;
      g.strokeStyle = pal.css(w.f, w.life * 0.5, 0.2);
      g.lineWidth = Math.max(1, m * 0.006 * w.life);
      g.beginPath(); g.arc(cx, cy, w.r, 0, TAU); g.stroke();
    }
    this.waves = this.waves.filter((w) => w.life > 0);
    // the glowing heart
    const core = m * (0.06 + a.nb * 0.04 + a.pulse * 0.04);
    const cg = g.createRadialGradient(cx, cy, 0, cx, cy, core * 3);
    cg.addColorStop(0, pal.css(0.5, 0.9, 0.75));
    cg.addColorStop(0.25, pal.css(0.55, 0.45 + a.pulse * 0.3, 0.1));
    cg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = cg; g.fillRect(cx - core * 3, cy - core * 3, core * 6, core * 6);
    // tumbling rings
    const n = a.wave.length, pts = 120, F = m * 1.6;
    g.lineJoin = 'round';
    this.rings.forEach((rg, i) => {
      rg.kick = Math.max(rg.kick * Math.exp(-a.dt * 3), a.kick ? 1 : 0);
      const boost = 1 + rg.kick * 3 + a.nm;
      rg.ax += a.dt * rg.wx * boost; rg.ay += a.dt * rg.wy * boost;
      const cxa = Math.cos(rg.ax), sxa = Math.sin(rg.ax), cya = Math.cos(rg.ay), sya = Math.sin(rg.ay);
      const v = band(a.freq, i * 4 + 2, 18, 0.6);
      const R = m * rg.r * (1 + a.nb * 0.15 + rg.kick * 0.08);
      const P = [];
      for (let j = 0; j <= pts; j++) {
        const th = (j / pts) * TAU;
        const sV = (a.wave[((j % pts) / pts * (n - 1) + rg.off) % n | 0] - 128) / 128;
        const rr = R * (1 + sV * (0.12 + v * 0.25));
        // ring in its own plane, then turned in 3D
        let x = Math.cos(th) * rr, y = Math.sin(th) * rr, z = 0;
        let y2 = y * cxa - z * sxa, z2 = y * sxa + z * cxa; y = y2; z = z2;
        const x2 = x * cya + z * sya; z = -x * sya + z * cya; x = x2;
        const sc = F / (F + z);
        P.push([cx + x * sc, cy + y * sc, z]);
      }
      // drawn in short pieces so the back of the ring is dimmer than the front
      const segs = 24, per = pts / segs;
      for (let s = 0; s < segs; s++) {
        const mid = P[Math.floor((s + 0.5) * per)];
        const front = 0.5 - mid[2] / (R * 2);              // 0 back .. 1 front
        g.strokeStyle = pal.css(i * 0.18 + s / segs * 0.35, (0.25 + front * 0.6) * (0.6 + a.level * 0.4 + rg.kick * 0.3), rg.kick * 0.35);
        g.lineWidth = Math.max(1, m * (0.002 + front * 0.003 + v * 0.003 + rg.kick * 0.003));
        g.beginPath();
        for (let j = s * per; j <= (s + 1) * per; j++) j === s * per ? g.moveTo(P[j][0], P[j][1]) : g.lineTo(P[j][0], P[j][1]);
        g.stroke();
      }
    });
    g.globalCompositeOperation = 'source-over';
  },
};

// ----------------------------------------------------------- Kaleido grid
// The whole screen as a mirrored kaleidoscope: one tile is painted from the
// music, then mirrored edge to edge. Breathes in and out with the beat.
const kgrid = {
  name: 'Kaleido Grid',
  tile: null, size: 0, rot: 0, zoom: 1, glow: 0, rings: [], ear: makeEar(), bands: makeBands(5, 60, 9000, 0.09, 0.4), pal: makePalette(),
  reset() { this.tile = null; this.rot = 0; this.zoom = 1; this.glow = 0; this.drift = Math.random() * 100; this.pal.reset(); this.rings = []; this.ear.reset(); this.bands.reset(); },
  draw(g, W, H, a) {
    const pal = this.pal;
    pal.update(a);
    const { ear, bands } = this;
    ear.update(a); bands.update(a, 0.3 + 0.7 * ear.energy);
    const { low, mid, high } = ear;
    // brightness only follows the song's loudness, slowly; hits just move things
    const e = this.glow = easeTo(this.glow, ear.energy, a.dt, 0.5, 0.8);
    const T = Math.round(Math.min(W, H) / 3);
    if (!this.tile || this.size !== T) {
      this.tile = document.createElement('canvas');
      this.tile.width = this.tile.height = T;
      this.size = T;
    }
    const c = this.tile.getContext('2d');
    // feedback: the last tile zooms gently into itself, so colour flows outward
    c.globalCompositeOperation = 'source-over';
    c.save();
    c.globalAlpha = 0.9;
    c.translate(T / 2, T / 2);
    c.rotate(0.003 + e * 0.006 + mid.swell * 0.02);
    const fz = 1.008 + e * 0.01 + low.swell * 0.02;
    c.scale(fz, fz);
    c.drawImage(this.tile, -T / 2, -T / 2);
    c.restore();
    c.fillStyle = 'rgba(4,3,12,0.12)';
    c.fillRect(0, 0, T, T);
    c.globalCompositeOperation = 'lighter';
    c.lineCap = 'round';
    // silky curves through the tile, one per part of the spectrum
    for (let i = 0; i < 5; i++) {
      const v = bands.lv[i];
      const ph = a.t * (0.3 + i * 0.07) + i * 1.7;
      const pts = [];
      for (let k = 0; k < 4; k++) {
        const q = ph * (k % 2 ? -1 : 1) + k * 1.9;
        pts.push([T / 2 + Math.cos(q) * T * (0.3 + 0.34 * v), T / 2 + Math.sin(q * 1.3) * T * (0.3 + 0.34 * v)]);
      }
      c.strokeStyle = pal.css(i / 5, 0.16 + e * 0.2 + v * 0.08, -0.08);
      c.lineWidth = T * (0.009 + e * 0.01 + v * 0.008);
      c.beginPath();
      c.moveTo(pts[0][0], pts[0][1]);
      c.bezierCurveTo(pts[1][0], pts[1][1], pts[2][0], pts[2][1], pts[3][0], pts[3][1]);
      c.stroke();
    }
    // each kick opens a ring that travels out across the tile, so the whole
    // pattern blooms at once
    if (low.hit > 0.12) this.rings.push({ age: 0, power: low.hit, f: Math.random() });
    this.rings = this.rings.filter((q) => (q.age += a.dt / 0.5) < 1);
    for (const q of this.rings) {
      c.strokeStyle = pal.css(q.f, Math.sin(Math.PI * Math.sqrt(q.age)) * q.power * 0.22);
      c.lineWidth = T * 0.012;
      c.beginPath(); c.arc(T / 2, T / 2, T * (0.08 + 0.6 * (1 - (1 - q.age) ** 2)), 0, TAU); c.stroke();
    }
    // snares and notes open petals from the middle; hats scatter glints
    if (mid.swell > 0.05) {
      c.strokeStyle = pal.css(0.75, mid.swell * 0.25);
      c.lineWidth = T * 0.008;
      c.beginPath();
      for (let i = 0; i <= 96; i++) {
        const th = (i / 96) * TAU, r = T * (0.12 + 0.34 * mid.swell * Math.abs(Math.cos(th * 4 + a.t * 0.4)));
        c.lineTo(T / 2 + Math.cos(th) * r, T / 2 + Math.sin(th) * r);
      }
      c.stroke();
    }
    if (high.hit) {
      c.fillStyle = pal.css(0.3, 0.2 + high.hit * 0.3, 0.3);
      for (let i = 0; i < 5; i++) {
        c.beginPath(); c.arc(Math.random() * T, Math.random() * T, T * (0.004 + 0.008 * high.hit), 0, TAU); c.fill();
      }
    }
    // the waveform as a ring in the middle of the tile
    c.strokeStyle = pal.css(0.5, 0.15 + e * 0.3, 0.1);
    c.lineWidth = Math.max(1, T * 0.006);
    c.beginPath();
    const n = a.wave.length;
    for (let i = 0; i <= 64; i++) {
      const sV = (a.wave[(i % 64) * (n / 64) | 0] - 128) / 128;
      const th = (i / 64) * TAU, r = T * (0.08 + e * 0.05 + low.swell * 0.07) * (1 + sV * 0.7);
      const x = T / 2 + Math.cos(th) * r, y = T / 2 + Math.sin(th) * r;
      i ? c.lineTo(x, y) : c.moveTo(x, y);
    }
    c.stroke();
    c.globalCompositeOperation = 'source-over';
    // mirror the tile across the screen
    this.rot += a.dt * (0.015 + e * 0.06);
    this.zoom = easeTo(this.zoom, 1 + e * 0.05 + low.swell * 0.14, a.dt, 0.07, 0.2);
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    g.save();
    // wander: drift across the pattern, turn and zoom on slow, uneven waves
    this.drift = (this.drift || 0) + a.dt * (0.35 + e * 1.3 + low.swell * 1.2);
    const d = this.drift;
    const ox = (Math.sin(d * 0.31) + Math.sin(d * 0.17 + 1.3) * 0.6) * T * 1.5;
    const oy = (Math.cos(d * 0.23 + 0.7) + Math.sin(d * 0.11) * 0.6) * T * 1.5;
    const zz = this.zoom * (1 + 0.25 * Math.sin(d * 0.13 + 2));
    g.translate(W / 2, H / 2);
    g.rotate(Math.sin(this.rot) * 0.6 + Math.sin(d * 0.07) * 0.8);
    g.scale(zz, zz);
    g.translate(ox, oy);
    const span = Math.ceil(Math.hypot(W, H) / T / 2 / Math.min(1, zz)) + 3;
    for (let i = -span; i <= span; i++) {
      for (let j = -span; j <= span; j++) {
        g.save();
        g.translate(i * T, j * T);
        g.scale(i % 2 ? -1 : 1, j % 2 ? -1 : 1);
        g.drawImage(this.tile, -T / 2, -T / 2, T, T);
        g.restore();
      }
    }
    g.restore();
  },
};

// ------------------------------------------------------------------ Nebula
// A psychedelic cosmic soup. Colour is fed back into itself every frame:
// swirled around a wandering centre, zoomed outward and churned, so it never
// settles. Bass pumps the zoom, mids twist it, each kick throws in a splash.
const nebula = {
  name: 'Nebula',
  buf: null, tmp: null, bw: 0, bh: 0, ph: 0, twist: 1, pal: makePalette({ vivid: 1, flow: 0.03 }),
  reset() { this.buf = null; this.ph = Math.random() * 100; this.pal.reset(); },
  draw(g, W, H, a) {
    const bw = 360, bh = Math.max(1, Math.round(bw * H / W));
    if (!this.buf || this.bw !== bw || this.bh !== bh) {
      this.buf = document.createElement('canvas'); this.buf.width = bw; this.buf.height = bh;
      this.tmp = document.createElement('canvas'); this.tmp.width = bw; this.tmp.height = bh;
      this.bw = bw; this.bh = bh;
    }
    const c = this.buf.getContext('2d'), tc = this.tmp.getContext('2d');
    const pal = this.pal;
    pal.update(a);
    this.ph += a.dt * (0.35 + a.nm * 0.6);
    const ph = this.ph;
    // the swirl slowly flips direction, so the soup keeps churning
    this.twist = lerp(this.twist, Math.sin(ph * 0.21) > 0 ? 1 : -1, 0.01);
    const fx = bw / 2 + Math.sin(ph * 0.37) * bw * 0.18, fy = bh / 2 + Math.cos(ph * 0.29) * bh * 0.18;
    tc.globalCompositeOperation = 'copy';
    tc.drawImage(this.buf, 0, 0);
    c.globalCompositeOperation = 'source-over';
    c.fillStyle = '#000';
    c.fillRect(0, 0, bw, bh);
    c.save();
        c.translate(fx, fy);
    c.rotate(this.twist * (0.02 + a.nm * 0.035));
    const z = 1.012 + a.nb * 0.03 + a.pulse * 0.03;
    c.scale(z, z);
    c.drawImage(this.tmp, -fx, -fy);
    c.restore();
    // let old colour fade, so the soup keeps its dark gaps
    c.fillStyle = 'rgba(0,0,0,0.04)';
    c.fillRect(0, 0, bw, bh);
    // fresh colour: spiral arms of glowing dust, painted over (not added) so
    // the colours stay rich instead of piling up into white
    const arms = 3, m = Math.min(bw, bh);
    for (let k = 0; k < arms; k++) {
      for (let s = 0; s < 14; s++) {
        const f = s / 14;
        const v = band(a.freq, Math.floor(f * 40), 40, 0.7);
        const ang = k * (TAU / arms) + f * 4 + ph * 1.3;
        const r = f * m * 0.5;
        const x = bw / 2 + Math.cos(ang) * r, y = bh / 2 + Math.sin(ang) * r;
        c.fillStyle = pal.css(f * 0.6 + k / arms, 0.25 + v * 0.5, v * 0.15);
        c.beginPath(); c.arc(x, y, m * (0.008 + v * 0.03), 0, TAU); c.fill();
      }
    }
    // the waveform as a shimmering loop
    c.strokeStyle = pal.css(0.5, 0.25 + a.level * 0.5, 0.1);
    c.lineWidth = 1.2;
    c.beginPath();
    const n = a.wave.length;
    for (let i = 0; i <= 96; i++) {
      const sV = (a.wave[((i % 96) * (n / 96)) | 0] - 128) / 128;
      const th = (i / 96) * TAU, rr = m * (0.12 + a.nb * 0.06) * (1 + sV * 0.6);
      const x = bw / 2 + Math.cos(th) * rr, y = bh / 2 + Math.sin(th) * rr;
      i ? c.lineTo(x, y) : c.moveTo(x, y);
    }
    c.stroke();
    // each kick throws a splash of colour somewhere random
    if (a.kick) {
      const x = Math.random() * bw, y = Math.random() * bh, r = m * (0.08 + a.nb * 0.1);
      const gr = c.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, pal.css(Math.random(), 0.7));
      gr.addColorStop(1, 'hsla(0,0%,0%,0)');
      c.fillStyle = gr; c.fillRect(x - r, y - r, r * 2, r * 2);
    }
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(this.buf, 0, 0, W, H);
  },
};

// ----------------------------------------------------------------- Ribbons
// Silky ribbons of light flowing across the screen, each riding its own part
// of the music. The kick makes them swell.
const ribbons = {
  name: 'Ribbons',
  lv: null,
  reset() { this.lv = null; },
  draw(g, W, H, a) {
    fade(g, W, H, 0.16);
    const n = 5;
    if (!this.lv) this.lv = new Float32Array(n);
    g.globalCompositeOperation = 'lighter';
    const pts = 70;
    for (let r = 0; r < n; r++) {
      this.lv[r] = lerp(this.lv[r], band(a.freq, r * 3 + 1, n * 3 + 1, 0.6), 0.15);
      const v = this.lv[r];
      const hue = (r * 55 + a.t * 12) % 360;
      const amp = H * (0.08 + v * 0.22);
      const thick = H * (0.01 + v * 0.05 + a.pulse * 0.02);
      const yC = H * (0.5 + (r - (n - 1) / 2) * 0.06);
      const top = [], bot = [];
      for (let i = 0; i <= pts; i++) {
        const f = i / pts, x = -W * 0.05 + f * W * 1.1;
        const y = yC + Math.sin(f * 5 + a.t * (0.5 + r * 0.13) + r) * amp + Math.sin(f * 11 - a.t * 0.9 + r * 2) * amp * 0.25;
        const w = thick * (0.4 + 0.6 * Math.sin(f * Math.PI)) * (1 + 0.5 * Math.sin(f * 7 + a.t * 2 + r));
        top.push([x, y - w]); bot.push([x, y + w]);
      }
      g.beginPath();
      g.moveTo(top[0][0], top[0][1]);
      for (const [x, y] of top) g.lineTo(x, y);
      for (let i = bot.length - 1; i >= 0; i--) g.lineTo(bot[i][0], bot[i][1]);
      g.closePath();
      const grad = g.createLinearGradient(0, 0, W, 0);
      grad.addColorStop(0, `hsla(${hue},100%,55%,0)`);
      grad.addColorStop(0.5, `hsla(${(hue + 40) % 360},100%,60%,${0.12 + v * 0.25})`);
      grad.addColorStop(1, `hsla(${(hue + 80) % 360},100%,55%,0)`);
      g.fillStyle = grad;
      g.fill();
      g.strokeStyle = `hsla(${(hue + 20) % 360},100%,75%,${0.15 + v * 0.3})`;
      g.lineWidth = Math.max(1, H * 0.0015);
      g.beginPath();
      top.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.stroke();
    }
    g.globalCompositeOperation = 'source-over';
  },
};

// ------------------------------------------------------------------ Liquid
// Ambient, flowing colour. The music is painted as a glowing loop, then the
// whole picture is fed back through a slowly changing "current": a swirl, a
// rippling water warp, or a pull inward. The current changes every 20 seconds
// or so, and the feedback melts one into the next.
const liquid = {
  name: 'Liquid',
  buf: null, tmp: null, bw: 0, bh: 0, ph: 0, flavor: 0, next: 0,
  reset() { this.buf = null; this.ph = Math.random() * 100; this.flavor = Math.floor(Math.random() * 3); this.next = 18 + Math.random() * 8; },
  draw(g, W, H, a) {
    const bw = 360, bh = Math.max(1, Math.round(bw * H / W));
    if (!this.buf || this.bw !== bw || this.bh !== bh) {
      this.buf = document.createElement('canvas'); this.buf.width = bw; this.buf.height = bh;
      this.tmp = document.createElement('canvas'); this.tmp.width = bw; this.tmp.height = bh;
      this.bw = bw; this.bh = bh;
    }
    this.next -= a.dt;
    if (this.next <= 0) { this.flavor = (this.flavor + 1 + Math.floor(Math.random() * 2)) % 3; this.next = 18 + Math.random() * 8; }
    this.ph += a.dt * (0.5 + a.nm * 0.6 + a.pulse * 0.5);
    const ph = this.ph;
    const c = this.buf.getContext('2d'), tc = this.tmp.getContext('2d');
    tc.globalCompositeOperation = 'copy';
    tc.drawImage(this.buf, 0, 0);
    c.globalCompositeOperation = 'source-over';
    c.fillStyle = '#000';
    c.fillRect(0, 0, bw, bh);
    if (this.flavor === 0) {
      // swirl: turn and gently zoom out
      c.save();
      c.translate(bw / 2, bh / 2);
      c.rotate(0.015 + a.nm * 0.03);
      const z = 1.01 + a.nb * 0.025 + a.pulse * 0.02;
      c.scale(z, z);
      c.drawImage(this.tmp, -bw / 2, -bh / 2);
      c.restore();
    } else if (this.flavor === 1) {
      // water: every strip slides sideways on a wave and drifts upward
      const amp = 1.2 + a.nb * 3 + a.pulse * 2;
      for (let y = 0; y < bh; y += 3) {
        const dx = Math.sin(y * 0.045 + ph * 2) * amp + Math.sin(y * 0.013 - ph) * amp * 0.6;
        c.drawImage(this.tmp, 0, y, bw, 3, dx, y - 1 - a.nb, bw, 3.4);
      }
    } else {
      // pull: everything sinks toward the centre, wobbling as it goes
      c.save();
      c.translate(bw / 2 + Math.sin(ph * 0.4) * 4, bh / 2 + Math.cos(ph * 0.3) * 4);
      c.rotate(Math.sin(ph * 0.2) * 0.02);
      const z = 0.975 - a.nb * 0.02;
      c.scale(z, z);
      c.drawImage(this.tmp, -bw / 2, -bh / 2);
      c.restore();
    }
    c.fillStyle = 'rgba(0,0,0,0.06)';
    c.fillRect(0, 0, bw, bh);
    // fresh colour: the waveform as a breathing loop, plus a slow orbiting glow
    const n = a.wave.length;
    const hue = (ph * 30) % 360;
    // The two loops, drawn on any context at any size (the haze buffer, then sharp on top).
    const loops = (ctx, w, h, width, alpha) => {
      const mm = Math.min(w, h);
      for (let k = 0; k < 2; k++) {
        ctx.strokeStyle = `hsla(${(hue + k * 140) % 360},100%,${alpha > 0.8 ? 70 : 58}%,${alpha * (0.45 + a.level * 0.45)})`;
        ctx.lineWidth = width;
        ctx.beginPath();
        for (let i = 0; i <= 120; i++) {
          const sV = (a.wave[(((i % 120) / 120) * (n - 1) + k * 300) % n | 0] - 128) / 128;
          const th = (i / 120) * TAU + ph * (k ? -0.4 : 0.3);
          const rr = mm * (0.16 + k * 0.1 + a.nb * 0.05) * (1 + sV * (0.5 + a.pulse * 0.5));
          const x = w / 2 + Math.cos(th) * rr * 1.2, y = h / 2 + Math.sin(th) * rr;
          i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
        }
        ctx.stroke();
      }
    };
    loops(c, bw, bh, 1.5 + a.nb * 3, 1);
    const m = Math.min(bw, bh);
    const gx = bw / 2 + Math.cos(ph * 0.7) * bw * 0.3, gy = bh / 2 + Math.sin(ph * 0.9) * bh * 0.3;
    const gr = c.createRadialGradient(gx, gy, 0, gx, gy, m * (0.05 + a.nt * 0.08));
    gr.addColorStop(0, `hsla(${(hue + 260) % 360},100%,65%,${0.3 + a.nt * 0.5})`);
    gr.addColorStop(1, 'hsla(0,0%,0%,0)');
    c.fillStyle = gr; c.fillRect(0, 0, bw, bh);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(this.buf, 0, 0, W, H);
    // The haze is soft on purpose; the loops in front are drawn again at full
    // resolution so the music itself stays crisp.
    const px = Math.max(1, Math.min(W, H) / 400);
    g.globalCompositeOperation = 'lighter';
    loops(g, W, H, px * (1.2 + a.nb * 1.8 + a.pulse * 1.2), 1);
    g.globalCompositeOperation = 'source-over';
  },
};

// ---------------------------------------------------------------- Milkdrop
// The classic Winamp Milkdrop presets, run by butterchurn in a sandboxed frame
// (see src/milkdrop/). The player shows that frame instead of this canvas.
const milkdrop = {
  name: 'Milkdrop',
  external: true,
  draw(g, W, H) { g.clearRect(0, 0, W, H); },
};

// --------------------------------------------------------------- Driftwave
// The Wave D logo, clean and true to its shape, on a journey through time and
// space. It swoops along a winding path, banking into turns and diving away
// and back, through three places it hops between every 16-26 seconds:
// hyperspace (spiralling star streaks), a wormhole of spinning rings, and a
// slow cosmic drift past nebula clouds. Its eight bars play the music inside
// it; everything else bursts OUT of it: rays of sound, D-shaped shockwaves on
// every kick, sparks, and faint afterimages strung out along its path.
// Logo coordinates are the logo.svg pixels, centred on the D (268, 256).
// the logo's own violet and teal: the colours the D always comes home to
const DW_HOME = ['#8b7cff', '#3ee6c8'].map(hexRgb);
const DW_PATH = new Path2D('M-118 -136 H-18 A136 136 0 0 1 -18 136 H-118 Z');
// the opening inside the D (the stroke is 30 wide, so its inner edge is 15 in)
const DW_HOLE = new Path2D('M-103 -121 H-18 A121 121 0 0 1 -18 121 H-103 Z');
const DW_BARS = [56, 104, 160, 122, 196, 150, 112, 75].map((h, i) => {
  const x = -76 + i * 22;
  // the tallest a bar can be and still stay clear of the D's inner edge
  const ax = x + 268 - 250, room = ax <= 0 ? 121 : Math.sqrt(Math.max(0, 121 * 121 - ax * ax));
  return { x, h: h / 2, max: room - 14 };
});
// the outside edge of the D, sampled, with outward normals (for the bursts)
const DW_EDGE = (() => {
  const pts = [], R = 136 + 17;
  const add = (x, y, nx, ny) => pts.push([x + nx * 17, y + ny * 17, nx, ny]);
  for (let i = 0; i <= 10; i++) add(-118 + (100 * i) / 10, -136, 0, -1);
  for (let i = 1; i < 40; i++) { const t = -Math.PI / 2 + (Math.PI * i) / 40; add(-18 + Math.cos(t) * 136, Math.sin(t) * 136, Math.cos(t), Math.sin(t)); }
  for (let i = 0; i <= 10; i++) add(-18 - (100 * i) / 10, 136, 0, 1);
  for (let i = 1; i < 26; i++) add(-118, 136 - (272 * i) / 26, -1, 0);
  void R;
  return pts;
})();

const driftwaveVis = {
  jt: 0, stars: null, echo: null, spin: 0, ring: 0, scene: 1, sceneT: 0, wt: null, hop: 0,
  hy: 0, eFast: 0, eMed: -1, ePeak: 0.35, kRate: 0, drop: 0, dropCD: 0,
  name: 'Driftwave',
  lay: null, burst: null, btmp: null, b1: null, b2: null, ph: 0, yaw: 0, yawV: 0, punch: 0,
  lv: null, sparks: [], waves: [], swirl: 1,
  pal: makePalette({ vivid: 1, flow: 0.04, hold: [7, 11], home: DW_HOME, homeHold: [14, 22] }),
  reset() {
    this.hy = 0; this.eFast = 0; this.eMed = -1; this.ePeak = 0.35; this.kRate = 0; this.drop = 0; this.dropCD = 0;
    this.ph = Math.random() * 100; this.yaw = 0; this.yawV = 0; this.punch = 0; this.lv = null;
    this.sparks = []; this.waves = []; this.swirl = 1; this.pal.reset();
    // the journey: three places the D travels through, hopping between them
    this.jt = Math.random() * 50; this.stars = null; this.spin = 0; this.ring = 0; this.hop = 0;
    this.scene = 1; this.sceneT = this.stay(1);
    this.wt = [0, 0, 0]; this.wt[this.scene] = 1;
    if (this.burst) this.burst.getContext('2d').clearRect(0, 0, this.burst.width, this.burst.height);
  },
  resize(kx, ky) { moveDots(this.sparks, kx, ky); },
  // the wormhole is home; hyperspace comes up often, the cosmic drift now and
  // then (never while the song is going hard)
  stay(sc) { return sc === 1 ? 22 + Math.random() * 10 : sc === 0 ? 10 + Math.random() * 5 : 8 + Math.random() * 4; },
  next() {
    if (this.scene !== 1) return Math.random() < 0.8 ? 1 : 0;
    return this.hy > 0.5 || Math.random() < 0.7 ? 0 : 2;
  },
  space(g, W, H, a, m, jx, jy, pal, wA, wB, wC) {
    const hy = this.hy;
    // the vanishing point drifts the other way from the D: parallax
    const vx = W / 2 - jx * W * 0.5, vy = H / 2 - jy * H * 0.5;
    this.spin += a.dt * (wA * (0.15 + a.nm * 0.4) + wB * (0.5 + a.nm * 0.8) + wC * 0.05) * (1 + a.pulse + this.hop * 3 + hy * 2.5);
    const speed = wA * (0.32 + a.nb * 0.6 + a.pulse * 1.1) + wB * (0.32 + a.nb * 0.6 + a.pulse * 1.1) + wC * (0.06 + a.nb * 0.1) + this.hop * 2.5 + hy * (1.2 + a.pulse * 1.5);
    if (!this.stars) this.stars = Array.from({ length: 320 }, () => [Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random(), Math.random()]);
    g.globalCompositeOperation = 'lighter';
    if (wC > 0.01) {
      // cosmic drift: nebula clouds far away
      g.globalAlpha = wC;
      for (let k = 0; k < 6; k++) {
        const t = this.spin * (0.6 + k * 0.15) + k * 1.7;
        const x = vx + Math.cos(t) * W * (0.25 + k * 0.06), y = vy + Math.sin(t * 1.3) * H * (0.2 + k * 0.04);
        const r = m * (0.35 + 0.1 * Math.sin(t + k));
        const gr = g.createRadialGradient(x, y, 0, x, y, r);
        gr.addColorStop(0, pal.css(k / 6, 0.2 + a.level * 0.1, -0.25)); gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
      }
      g.globalAlpha = 1;
    }
    if (wB > 0.01) {
      // wormhole: a winding tunnel of spinning rings rushing at you
      const R = 16;
      this.ring = (this.ring + a.dt * speed * 0.8) % 1;
      g.lineCap = 'round';
      for (let k = R - 1; k >= 0; k--) {
        const z = ((k / R) + 1 - this.ring) % 1 + 0.04;
        const rx = vx + Math.sin(this.spin * 0.7 + z * 4) * W * 0.15 * z, ry = vy + Math.cos(this.spin * 0.5 + z * 3) * H * 0.12 * z;
        const r = m * 0.22 / z;
        const al = Math.min(1, (1 - z) * 1.4) * Math.min(1, z * 6) * (0.5 + hy * 0.4 + a.pulse * hy * 0.3) * wB;
        g.lineWidth = Math.max(1, m * (0.006 + hy * 0.004) / z);
        for (let q = 0; q < 6; q++) {
          const a0 = this.spin * (k % 2 ? 1 : -1) + (q / 6) * TAU;
          g.strokeStyle = pal.css(z * 0.8 + q / 12, al, 0.1);
          g.beginPath(); g.arc(rx, ry, r, a0, a0 + TAU / 6 * 0.7); g.stroke();
        }
      }
    }
    // stars: streaks flying past, swirling around the vanishing point
    // (spiralling in hyperspace, slow specks in the cosmic drift)
    const curl = wA * 1.2, tail = 0.01 + (wA + wB) * 0.04 + this.hop * 0.1;
    g.lineCap = 'round';
    for (const p of this.stars) {
      const z0 = p[2];
      p[2] -= a.dt * speed;
      if (p[2] <= 0.02) { p[0] = Math.random() * 2 - 1; p[1] = Math.random() * 2 - 1; p[2] = 1; continue; }
      const pr = (z) => {
        const ang = this.spin + (1 - z) * curl, c2 = Math.cos(ang), s2 = Math.sin(ang);
        const x = p[0] * c2 - p[1] * s2, y = p[0] * s2 + p[1] * c2;
        return [vx + (x / z) * W * 0.35, vy + (y / z) * W * 0.35];
      };
      const [x0, y0] = pr(Math.min(1, z0 + tail)), [x1, y1] = pr(p[2]);
      const al = Math.min(1, (1 - p[2]) * 1.8) * (1 - wC * 0.3);
      g.strokeStyle = pal.css(p[3], al, 0.4);
      g.lineWidth = Math.max(1, (1 - p[2]) * m * 0.006);
      g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
    }
    // a hop between places flashes the whole sky
    if (this.hop > 0.05) {
      const fl = g.createRadialGradient(vx, vy, 0, vx, vy, Math.hypot(W, H) * 0.6);
      fl.addColorStop(0, pal.css(0.5, this.hop * 0.35, 0.5)); fl.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = fl; g.fillRect(0, 0, W, H);
    }
    g.globalCompositeOperation = 'source-over';
  },
  canvas(c, w, h) {
    if (!c) c = document.createElement('canvas');
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    return c;
  },
  draw(g, W, H, a) {
    const pal = this.pal;
    pal.update(a);
    this.lay = this.canvas(this.lay, W, H);
    const bw = Math.max(1, W >> 1), bh = Math.max(1, H >> 1);
    this.burst = this.canvas(this.burst, bw, bh); this.btmp = this.canvas(this.btmp, bw, bh);
    this.b1 = this.canvas(this.b1, Math.max(1, W >> 2), Math.max(1, H >> 2));
    this.b2 = this.canvas(this.b2, Math.max(1, W >> 4), Math.max(1, H >> 4));
    if (!this.lv) this.lv = new Float32Array(8);
    for (let i = 0; i < 8; i++) {
      const v = band(a.freq, i + 1, 9, 0.6);
      this.lv[i] = v > this.lv[i] ? lerp(this.lv[i], v, 0.6) : lerp(this.lv[i], v, 0.13);
    }
    // ---- how hard the song is going: a drop (energy jumps with a kick) or the
    // loudest, busiest stretch of the song pushes hy toward 1, and the whole
    // effect goes wild with it
    if (!this.wt) this.reset();
    this.eFast = lerp(this.eFast, a.level, 1 - Math.exp(-a.dt / 0.4));
    if (this.eMed < 0) this.eMed = a.level;
    this.eMed = lerp(this.eMed, a.level, 1 - Math.exp(-a.dt / 3));
    this.ePeak = Math.max(this.eFast, this.ePeak - a.dt * 0.005, 0.3);
    this.kRate = lerp(this.kRate, a.kick ? 1 / Math.max(a.dt, 0.005) : 0, 1 - Math.exp(-a.dt / 1.5));
    this.dropCD -= a.dt;
    let dropped = false;
    // a drop: a sudden jump (not a slow build) up to near the song's loudest
    if (a.kick && this.dropCD <= 0 && this.eFast > this.eMed * 1.5 + 0.05 && this.eFast > this.ePeak * 0.8) { this.drop = 1; this.dropCD = 8; dropped = true; }
    const loud = Math.max(0, Math.min(1, (this.eFast / this.ePeak - 0.72) / 0.22));
    const busy = Math.min(1, this.kRate / 2);
    this.drop = Math.max(this.drop * Math.exp(-a.dt / 10), 0);
    const want = Math.min(1, Math.max(this.drop * (0.5 + 0.5 * loud), loud * (0.35 + 0.65 * busy)));
    this.hy = lerp(this.hy, want, 1 - Math.exp(-a.dt / (want > this.hy ? 0.25 : 2)));
    const hy = this.hy;
    pal.boost = hy * 4;
    this.ph += a.dt * (0.45 + a.nm * 0.5 + a.pulse * 0.5 + hy * 1.2);
    const ph = this.ph, m = Math.min(W, H);
    // ---- pose: a slow float and turn; kicks nudge it and make it punch
    this.yawV += (Math.sin(ph * 0.31) * 0.5 - this.yaw) * a.dt * 3;
    if (a.kick) this.yawV += (Math.random() - 0.5) * (0.6 + a.nb * 1.2) * (1 + hy * 1.8);
    this.yawV *= Math.exp(-a.dt * 2.5);
    this.yaw += this.yawV * a.dt;
    this.punch = Math.max(this.punch * Math.exp(-a.dt * 6), a.kick ? (0.05 + a.nb * 0.05) * (1 + hy * 1.6) : 0);
    // ---- the journey: every 16-26 s (on a kick) the D hops to another place:
    // 0 hyperspace (star streaks), 1 wormhole (rings), 2 cosmic drift (nebula)
    this.sceneT -= a.dt;
    // a drop always throws the D (back) into the wormhole
    if (dropped || (this.sceneT <= 0 && (a.kick || this.sceneT < -3))) {
      this.scene = dropped ? 1 : this.next();
      this.sceneT = this.stay(this.scene);
      this.hop = 1;
      this.waves.push({ r: 1, life: 1, f: Math.random() }, { r: 0.7, life: 1, f: Math.random() }, { r: 0.45, life: 1, f: Math.random() });
    }
    this.hop *= Math.exp(-a.dt * 1.6);
    const wt = this.wt;
    for (let k = 0; k < 3; k++) wt[k] = lerp(wt[k], k === this.scene ? 1 : 0, Math.min(1, a.dt * 1.2));
    const wsum = wt[0] + wt[1] + wt[2] || 1;
    const [wA, wB, wC] = [wt[0] / wsum, wt[1] / wsum, wt[2] / wsum];
    this.jt += a.dt * (0.35 + a.nm * 0.25 + a.pulse * 0.35 + this.hop * 0.8) * (1 + hy * 1.6);
    const jt = this.jt;
    const path = (t) => [
      wA * (Math.sin(t * 0.5) * 0.18 + Math.sin(t * 0.23) * 0.07) + wB * (Math.cos(t * 0.55) * 0.17 + Math.sin(t * 0.21) * 0.05) + wC * (Math.sin(t * 0.33) * 0.2 + Math.sin(t * 0.13) * 0.06),
      wA * Math.sin(t * 0.37 + 1) * 0.15 + wB * Math.sin(t * 0.55) * 0.14 + wC * Math.sin(t * 0.26 + 1) * 0.14,
    ];
    // the D stays nearer centre stage (it roams wider only in the cosmic drift)
    const reach = 0.55 + wC * 0.35;
    const [jx, jy] = path(jt).map((v) => v * reach), [jx2, jy2] = path(jt + 0.05).map((v) => v * reach);
    const bank = Math.max(-0.6, Math.min(0.6, (jx2 - jx) * 60));
    // dive away and rush back; on a hop the D shoots off into the distance and returns
    const dive = (wA * (0.9 + 0.12 * Math.sin(jt * 0.31)) + wB * (0.86 + 0.1 * Math.sin(jt * 0.4)) + wC * (0.78 + 0.22 * Math.sin(jt * 0.29))) * (1 - this.hop * 0.45 * Math.sin(Math.min(1, (1 - this.hop) * 1.6) * Math.PI));
    const yaw = this.yaw - bank * 0.5, pitch = Math.sin(ph * 0.23) * 0.2 + (jy2 - jy) * 20, roll = Math.sin(ph * 0.17) * 0.06 + bank * (0.6 + wB * 0.3) + this.hop * Math.sin(this.hop * 9) * 0.5 + hy * Math.sin(ph * 2.3) * 0.18;
    const cY = Math.cos(yaw), sY = Math.sin(yaw), cP = Math.cos(pitch), sP = Math.sin(pitch), cR = Math.cos(roll), sR = Math.sin(roll);
    const s = (m * (0.54 + a.nb * 0.04) * (1 + this.punch) * dive) / 272;
    const ta = (cR * cY - sR * sY * sP) * s, tc = -sR * cP * s, tb = (sR * cY + cR * sY * sP) * s, td = cR * cP * s;
    // when it's going hard, the kicks shake the camera
    const shake = m * 0.025 * hy * a.pulse;
    const cx = W / 2 + jx * W + (Math.random() - 0.5) * shake, cy = H / 2 + jy * H + (Math.random() - 0.5) * shake;
    // where a point z logo-pixels "behind" the face lands, as a screen offset
    const zx = sY, zy = -cY * sP;
    const back = (z) => [(cR * zx - sR * zy) * z * s, (sR * zx + cR * zy) * z * s];
    const toScreen = (x, y) => [cx + ta * x + tc * y, cy + tb * x + td * y];
    // ---- the D, drawn on its own layer so it can glow
    const lg = this.lay.getContext('2d');
    lg.setTransform(1, 0, 0, 1, 0, 0);
    lg.globalCompositeOperation = 'source-over';
    lg.clearRect(0, 0, W, H);
    lg.lineJoin = 'round'; lg.lineCap = 'round';
    const at = (z) => { const [ox, oy] = back(z); lg.setTransform(ta, tb, tc, td, cx + ox, cy + oy); };
    const depth = 34 + a.nb * 12 + this.punch * 60;
    const grad = (ctx, light, alpha = 1) => {
      const gr = ctx.createLinearGradient(-130, -140, 130, 140);
      for (let k = 0; k <= 4; k++) gr.addColorStop(k / 4, pal.css(k / 4 * 0.6, alpha, light));
      return gr;
    };
    // the sides: the same clean shape stacked from the back to the front
    const layers = 14;
    for (let k = layers; k >= 1; k--) {
      at((k / layers) * depth);
      lg.strokeStyle = grad(lg, -0.75 + 0.45 * (1 - k / layers));
      lg.lineWidth = 30;
      lg.stroke(DW_PATH);
    }
    // the bars sit inside, set back a little, and never touch the D: they're
    // clipped to what you can see through the opening at both the front and
    // the back of the D, so the D's own walls always cover them
    const barAt = depth * 0.45;
    lg.save();
    at(0); lg.clip(DW_HOLE);
    at(depth); lg.clip(DW_HOLE);
    for (let k = 4; k >= 0; k--) {
      at(barAt + (k / 4) * depth * 0.5);
      lg.lineWidth = 12;
      DW_BARS.forEach((b, i) => {
        const v = this.lv[i];
        const h = Math.min(b.max, b.h * (0.3 + v * 1.0 + a.pulse * 0.15));
        lg.strokeStyle = k ? pal.css(0.3 + i / 8 * 0.3, 1, -0.7 + 0.1 * (4 - k)) : pal.css(0.3 + i / 8 * 0.3, 1, 0.1 + v * 0.45);
        lg.beginPath(); lg.moveTo(b.x, -h); lg.lineTo(b.x, h); lg.stroke();
      });
    }
    lg.restore();
    lg.lineJoin = 'round'; lg.lineCap = 'round';
    // the face
    at(0);
    lg.strokeStyle = grad(lg, 0.05 + a.pulse * 0.15);
    lg.lineWidth = 30;
    lg.stroke(DW_PATH);
    // a bevel: light along the top-left of the stroke, shade along the bottom-right
    lg.save();
    lg.translate(-3, -3);
    lg.strokeStyle = 'rgba(255,255,255,0.16)'; lg.lineWidth = 9; lg.stroke(DW_PATH);
    lg.restore();
    // a sheen sweeping across the face and bars
    const sw = ((ph * 0.4) % 3) * 260 - 390;
    const sh = lg.createLinearGradient(sw - 60, -150, sw + 60, 150);
    sh.addColorStop(0, 'rgba(255,255,255,0)'); sh.addColorStop(0.5, `rgba(255,255,255,${0.35 + a.pulse * 0.3})`); sh.addColorStop(1, 'rgba(255,255,255,0)');
    lg.strokeStyle = sh; lg.lineWidth = 30; lg.stroke(DW_PATH);
    lg.save();
    at(0); lg.clip(DW_HOLE);
    at(depth); lg.clip(DW_HOLE);
    at(barAt);
    lg.lineWidth = 12;
    DW_BARS.forEach((b, i) => {
      const h = Math.min(b.max, b.h * (0.3 + this.lv[i] * 1.0 + a.pulse * 0.15));
      lg.beginPath(); lg.moveTo(b.x, -h); lg.lineTo(b.x, h); lg.stroke();
    });
    lg.restore();
    lg.setTransform(1, 0, 0, 1, 0, 0);
    // ---- bursts: drawn into a feedback layer that streams outward into space
    const bc = this.burst.getContext('2d'), bt = this.btmp.getContext('2d');
    bt.globalCompositeOperation = 'copy'; bt.drawImage(this.burst, 0, 0);
    bc.globalCompositeOperation = 'copy';
    this.swirl = lerp(this.swirl, Math.sin(ph * 0.11) > 0 ? 1 : -1, 0.01);
    const hx = cx / 2, hy2 = cy / 2, z = 1.02 + a.nb * 0.025 + a.pulse * 0.05 + hy * 0.03;
    bc.save();
    bc.translate(hx, hy2); bc.rotate(this.swirl * (0.006 + a.nm * 0.012)); bc.scale(z, z);
    bc.globalAlpha = 0.8;
    bc.drawImage(this.btmp, -hx, -hy2);
    bc.restore();
    bc.globalAlpha = 1;
    bc.globalCompositeOperation = 'lighter';
    bc.lineCap = 'round';
    // rays of sound shooting off the edge: bass on the curve, treble on the stem
    const E = DW_EDGE.length;
    const edge = DW_EDGE.map(([x, y, nx, ny], i) => {
      const [px, py] = toScreen(x, y);
      let dx = ta * nx + tc * ny, dy = tb * nx + td * ny;
      const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
      return [px, py, dx, dy, i / E];
    });
    const sharp = [];
    edge.forEach(([px, py, dx, dy, f], i) => {
      const mir = 1 - Math.abs(((i / E + 0.3) % 1) * 2 - 1);
      const v = band(a.freq, Math.floor(mir * 30), 30, 0.65);
      if (v < 0.12) return;
      const L = m * (0.01 + v * v * 0.12) * (1 + a.pulse * 0.6) * (1 + hy * 0.9);
      bc.strokeStyle = pal.css(f * 0.6, 0.1 + v * 0.22, 0.2);
      bc.lineWidth = Math.max(1, m * 0.002 * (1 + v));
      bc.beginPath(); bc.moveTo(px / 2, py / 2); bc.lineTo((px + dx * L) / 2, (py + dy * L) / 2); bc.stroke();
      sharp.push([px, py, px + dx * L, py + dy * L, f, v]);
    });
    // sparks thrown off on each kick
    if (a.kick) {
      const cnt = Math.round((16 + a.nb * 26) * (1 + hy * 1.5));
      for (let k = 0; k < cnt; k++) {
        const [px, py, dx, dy, f] = edge[Math.floor(Math.random() * E)];
        const sp = m * (0.4 + Math.random() * 1.2) * (0.6 + a.nb);
        const j = (Math.random() - 0.5) * 0.6;
        this.sparks.push({ x: px, y: py, vx: (dx - dy * j) * sp, vy: (dy + dx * j) * sp, life: 1, f });
      }
      this.waves.push({ r: 1, life: 1, f: Math.random() });
      if (this.sparks.length > 300) this.sparks.splice(0, this.sparks.length - 300);
    }
    for (const sp of this.sparks) {
      sp.life -= a.dt * 1.4;
      if (sp.life <= 0) continue;
      const x0 = sp.x, y0 = sp.y;
      sp.x += sp.vx * a.dt; sp.y += sp.vy * a.dt;
      sp.vx *= Math.exp(-a.dt * 1.5); sp.vy *= Math.exp(-a.dt * 1.5);
      bc.strokeStyle = pal.css(sp.f, sp.life * 0.4, 0.45);
      bc.lineWidth = Math.max(1, m * 0.0025 * sp.life);
      bc.beginPath(); bc.moveTo(x0 / 2, y0 / 2); bc.lineTo(sp.x / 2, sp.y / 2); bc.stroke();
      sharp.push([x0, y0, sp.x, sp.y, sp.f, -sp.life]);
    }
    this.sparks = this.sparks.filter((sp) => sp.life > 0);
    bc.globalCompositeOperation = 'source-over';
    // ---- compose
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = '#030208'; g.fillRect(0, 0, W, H);
    const aura = g.createRadialGradient(cx, cy, m * 0.1, cx, cy, m * (0.55 + a.nb * 0.15));
    aura.addColorStop(0, pal.css(0.3, 0.16 + a.level * 0.12 + a.pulse * 0.12, -0.3));
    aura.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = aura; g.fillRect(0, 0, W, H);
    this.space(g, W, H, a, m, jx, jy, pal, wA, wB, wC);
    // time echoes: afterimages of the D strung out along its path
    this.echo = this.canvas(this.echo, bw, bh);
    const ec = this.echo.getContext('2d');
    ec.globalCompositeOperation = 'destination-out';
    ec.fillStyle = `rgba(0,0,0,${0.14 - wC * 0.07})`; ec.fillRect(0, 0, bw, bh);
    ec.globalCompositeOperation = 'source-over';
    ec.globalAlpha = 0.3; ec.drawImage(this.lay, 0, 0, bw, bh); ec.globalAlpha = 1;
    g.globalCompositeOperation = 'lighter';
    g.globalAlpha = 0.3; g.drawImage(this.echo, 0, 0, W, H); g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    g.globalCompositeOperation = 'lighter';
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(this.burst, 0, 0, W, H);
    // the rays of sound and the sparks themselves, drawn sharp at full size
    // (the soft layer underneath only carries their drifting trails)
    g.lineCap = 'round';
    for (const [x0, y0, x1, y1, f, v] of sharp) {
      if (v >= 0) {
        g.strokeStyle = pal.css(f * 0.6, 0.35 + v * 0.55, 0.3);
        g.lineWidth = Math.max(1, m * 0.0018 * (1 + v));
      } else {
        g.strokeStyle = pal.css(f, -v * 0.95, 0.55);
        g.lineWidth = Math.max(1, m * 0.002 * -v);
      }
      g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
    }
    // D-shaped shockwaves rolling outward from the edge
    g.lineJoin = 'round';
    for (const wv of this.waves) {
      wv.life -= a.dt * 1.1;
      if (wv.life <= 0) continue;
      wv.r += a.dt * (0.9 + wv.life * 1.4);
      g.setTransform(ta * wv.r, tb * wv.r, tc * wv.r, td * wv.r, cx, cy);
      g.strokeStyle = pal.css(wv.f, wv.life * 0.1, 0.1);
      g.lineWidth = 12 / wv.r + 6 * wv.life;
      g.stroke(DW_PATH);
      g.strokeStyle = pal.css(wv.f, wv.life * 0.7, 0.5);
      g.lineWidth = Math.max(1.5, 5 * wv.life) / wv.r;
      g.stroke(DW_PATH);
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    this.waves = this.waves.filter((wv) => wv.life > 0);
    // glow behind the D: the layer blurred by shrinking it
    const c1 = this.b1.getContext('2d'), c2 = this.b2.getContext('2d');
    c1.globalCompositeOperation = 'copy'; c1.drawImage(this.lay, 0, 0, this.b1.width, this.b1.height);
    c2.globalCompositeOperation = 'copy'; c2.drawImage(this.b1, 0, 0, this.b2.width, this.b2.height);
    g.globalAlpha = 0.14 + a.level * 0.08 + a.pulse * 0.14;
    g.drawImage(this.b2, 0, 0, W, H);
    g.globalAlpha = 0.12 + a.pulse * 0.1;
    g.drawImage(this.b1, 0, 0, W, H);
    g.globalAlpha = 1;
    // when it's going hard, the D splits into colour ghosts on every kick
    const split = m * 0.018 * hy * a.pulse;
    if (split > 1) {
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = 0.4 * hy;
      g.drawImage(this.lay, -split, -split * 0.4);
      g.drawImage(this.lay, split, split * 0.4);
      g.globalAlpha = 1;
    }
    g.globalCompositeOperation = 'source-over';
    g.drawImage(this.lay, 0, 0);
  },
};

// ------------------------------------------------------------ Calm visuals
// Two quiet ones, made with podcasts and audiobooks in mind. Nothing here reads
// beat, kick or pulse, everything eases in and out, and the overall brightness
// barely moves, so nothing can flash.
const CALM_PALETTES = [
  ['#4a63c8', '#5fa0d8', '#8f7fd0'],   // blue hour
  ['#2f8f96', '#62bda4', '#4a78b8'],   // sea glass
  ['#7f58c0', '#c878a4', '#5f6fd0'],   // dusk
  ['#9a5a86', '#d8905c', '#6a5aa8'],   // last light
  ['#6a5ad0', '#46b8aa', '#6f86dc'],   // Driftwave, softly
].map((p) => p.map(hexRgb));

// Fine still grain over the dark gradients: without it they show as bands.
let calmGrain = null, grainFill = null;
function drawGrain(g, W, H) {
  if (!calmGrain) {
    calmGrain = document.createElement('canvas');
    calmGrain.width = calmGrain.height = 256;
    const c = calmGrain.getContext('2d'), im = c.createImageData(256, 256);
    for (let i = 0; i < im.data.length; i += 4) {
      im.data[i] = im.data[i + 1] = im.data[i + 2] = Math.random() < 0.5 ? 0 : 255;
      im.data[i + 3] = Math.random() * 7;
    }
    c.putImageData(im, 0, 0);
  }
  grainFill ??= g.createPattern(calmGrain, 'repeat');
  g.fillStyle = grainFill;
  g.fillRect(0, 0, W, H);
}

/**
 * What the lake hears: the water moves with each phrase and note, but eased
 * both ways so it only ever swells. The sound of the last few seconds is kept, because a ripple further out is an older sound.
 *   loud: everything together, 0-1; voice: ~250 Hz-4 kHz; low: the bass
 *   high: the bright, airy top
 *   lift: how far the sound has just opened up above the last few seconds
 */
function makeLakeEar() {
  const STEP = 1 / 60, KEEP = 512; // 8.5 seconds
  const past = () => new Float32Array(KEEP);
  const v = { loud: 0, voice: 0, low: 0, high: 0, lift: 0, slow: 0, turn: 0, head: 0, acc: 0, voices: past(), lows: past(), turns: past() };
  v.reset = () => {
    v.loud = v.voice = v.low = v.high = v.lift = v.slow = v.turn = v.acc = 0;
    v.voices.fill(0); v.lows.fill(0); v.turns.fill(0);
  };
  v.update = (a) => {
    const ease = (from, to, up, down) => lerp(from, to, 1 - Math.exp(-a.dt / (to > from ? up : down)));
    // relative loudness, but only as far as there's really something to hear
    const mid = a.nm * Math.min(1, a.mid * 5), low = a.nb * Math.min(1, a.bass * 3);
    v.voice = ease(v.voice, mid ** 1.3, 0.16, 0.6);
    v.low = ease(v.low, low ** 1.3, 0.2, 0.7);
    v.loud = ease(v.loud, Math.max(mid, low * 0.8), 0.25, 0.9);
    v.high = ease(v.high, a.nt * Math.min(1, a.treble * 6), 0.15, 0.8);
    v.slow = ease(v.slow, v.loud, 2.5, 1.5);
    v.lift = v.loud > 0.3 ? v.loud - v.slow : 0;
    // brighter sounds make tighter ripples
    const turn = a.dt * (5 + 1.6 * v.high);
    for (v.acc += a.dt, v.turn += turn; v.acc >= STEP; v.acc -= STEP) {
      v.head = (v.head + 1) % KEEP;
      v.voices[v.head] = v.voice; v.lows[v.head] = v.low; v.turns[v.head] = v.turn;
    }
  };
  /** One of the kept histories, s seconds back. */
  v.ago = (list, s) => {
    const x = Math.min(KEEP - 2, Math.max(0, s / STEP)), i = Math.floor(x);
    const at = (k) => list[(v.head - k + KEEP) % KEEP];
    return lerp(at(i), at(i + 1), x - i);
  };
  return v;
}

// Moonlight: a lake at night, moved by the sound. What's heard sets
// out from under the moon and rolls toward you as waves, and the moonlight on
// them is as wide as the sound was loud, so its outline is the sound itself.
// Silence lets it all settle. In the sky, high notes make the stars glimmer,
// and now and then one falls when the sound opens up.
const moonlight = {
  name: 'Moonlight',
  ear: makeLakeEar(), ph: 0, stars: null, water: null, waterFor: '', since: 1, cols: null, clouds: null, meteor: null, rest: 6,
  pal: makePalette({ flow: 0.002, hold: [50, 80], only: CALM_PALETTES }),
  reset() { this.ear.reset(); this.pal.reset(); this.ph = Math.random() * 100; this.meteor = null; this.rest = 6; },
  /**
   * Now and then, when the sound opens up after a calmer moment, a star falls.
   * Never two close together, and none while it's quiet.
   */
  shootingStar(g, W, hy, S, dt) {
    this.rest -= dt;
    // the longer the wait, the smaller the cue it takes, so steady songs get one too
    if (!this.meteor && this.rest <= 0 && this.ear.lift > Math.max(0.03, 0.14 + this.rest * 0.006)) {
      const way = Math.random() < 0.5 ? -1 : 1, tilt = 0.22 + Math.random() * 0.3;
      this.meteor = {
        age: 0, life: 1.3 + Math.random() * 0.6, dx: way * Math.cos(tilt), dy: Math.sin(tilt),
        x: 0.5 - way * (0.12 + Math.random() * 0.3), y: 0.08 + Math.random() * 0.22, far: 0.45 + Math.random() * 0.25,
      };
      this.rest = 14 + Math.random() * 16;
    }
    const m = this.meteor;
    if (!m) return;
    m.age += dt;
    const k = m.age / m.life;
    if (k >= 1) { this.meteor = null; return; }
    // it slows as it burns out, and its tail catches up
    const at = (q) => 1 - (1 - q) ** 2, head = at(k) * m.far * S, tail = at(Math.max(0, k - 0.3)) * m.far * S;
    const glow = Math.sin(Math.PI * k ** 0.7) * 0.75, x0 = m.x * W, y0 = m.y * hy;
    const hx = x0 + m.dx * head, hY = y0 + m.dy * head, tx = x0 + m.dx * tail, ty = y0 + m.dy * tail;
    const line = g.createLinearGradient(tx, ty, hx, hY);
    line.addColorStop(0, 'rgba(214,226,255,0)'); line.addColorStop(1, `rgba(240,244,255,${glow})`);
    g.strokeStyle = line; g.lineCap = 'round'; g.lineWidth = Math.max(1, S * 0.0022);
    g.beginPath(); g.moveTo(tx, ty); g.lineTo(hx, hY); g.stroke();
    const r = S * 0.008, dot = g.createRadialGradient(hx, hY, 0, hx, hY, r);
    dot.addColorStop(0, `rgba(240,244,255,${glow * 0.6})`); dot.addColorStop(1, 'rgba(214,226,255,0)');
    g.fillStyle = dot; g.fillRect(hx - r, hY - r, r * 2, r * 2);
  },
  /** Thin clouds crossing the moon, lit a little more as the sound swells. */
  drawClouds(g, W, hy) {
    if (!this.clouds) {
      // a strip that joins up with itself, so it can drift forever
      const cv = document.createElement('canvas');
      cv.width = 1024; cv.height = 256;
      const c = cv.getContext('2d');
      for (let i = 0; i < 9; i++) {
        const cx = (i + Math.random() * 0.7) / 9 * 1024, cy = 60 + Math.random() * 140;
        for (let k = 0; k < 26; k++) {
          const u = Math.random() * 2 - 1, x = cx + u * 130, y = cy + (Math.random() - 0.5) * 26 + u * 8;
          const rx = (30 + Math.random() * 60) * (1.1 - Math.abs(u) * 0.6);
          for (const off of [-1024, 0, 1024]) {
            c.setTransform(rx, 0, 0, rx * 0.13, x + off, y);
            const p = c.createRadialGradient(0, 0, 0, 0, 0, 1);
            p.addColorStop(0, 'rgba(205,214,240,0.075)'); p.addColorStop(0.5, 'rgba(205,214,240,0.03)'); p.addColorStop(1, 'rgba(205,214,240,0)');
            c.fillStyle = p; c.fillRect(-1, -1, 2, 2);
          }
        }
      }
      this.clouds = cv;
    }
    const wide = Math.max(W, hy * 3), x = -((this.ph * 0.0035 % 1) * wide);
    g.globalAlpha = 0.5 + 0.35 * this.ear.loud;
    for (let at = x; at < W; at += wide) g.drawImage(this.clouds, at, hy * 0.12, wide, hy * 0.72);
    g.globalAlpha = 1;
  },
  /** Outline of far hills, 0-1, never repeating within the screen. */
  hill(x, k) {
    return 0.5 + 0.28 * Math.sin(x * 3.1 + k * 2.3) + 0.15 * Math.sin(x * 7.3 + k * 5.1) + 0.07 * Math.sin(x * 17 + k);
  },
  /**
   * The lake's surface, worked out dot by dot at a modest size (rows stay near
   * full size, where the detail is) and then stretched over the water.
   * On the water, z is the distance from you (2 at the bottom edge, more
   * toward the shore) and x is sideways; both share one scale.
   */
  paintWater(W, high) {
    const { ear, pal } = this, t = this.ph;
    const w = Math.min(360, Math.ceil(W / 2)), h = Math.max(2, Math.min(270, Math.ceil(high)));
    if (!this.water || this.water.cv.width !== w || this.water.cv.height !== h) {
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      const c = cv.getContext('2d');
      this.water = { cv, c, im: c.createImageData(w, h) };
      this.water.im.data.fill(255);
    }
    const { c, im } = this.water, px = im.data, N = 1024, across = W / w / high;
    const sin = (this.sinBuf ??= Float32Array.from({ length: N }, (_, i) => Math.sin(i / N * TAU)));
    // what depends only on the column: worked out once per size, not for every dot
    if (this.cols?.w !== w || this.cols.across !== across) {
      const col = (f) => Float64Array.from({ length: w }, (_, i) => f((i + 0.5 - w / 2) * across));
      this.cols = {
        w, across, us: col((u) => u), bow: col((u) => u * u * 60), u210: col((u) => u * 210), u260: col((u) => u * 260),
        u330: col((u) => u * 330), wides: col((u) => 1 / (1 + u * u * 0.45)),
      };
    }
    const { us, bow, u210, u260, u330, wides } = this.cols;
    const K = N / TAU, chop = 0.2 + 0.12 * ear.loud;
    const deep = pal.rgb(0), midc = pal.rgb(0.15), far = pal.rgb(0.25), [tint0, tint1, tint2] = pal.rgb(0.3).map((v) => lerp(v, 255, 0.2));
    for (let j = 0; j < h; j++) {
      const d = (j + 0.5) / h, z = 2 / d, foot = z / d / h; // foot: how much lake one row covers
      const see = (k) => 1 / (1 + (foot * k * 0.55) ** 4);         // waves finer than a row blur out
      const s1 = see(5) * 0.22 * chop, s2 = see(9) * 0.2 * chop, s3 = see(16) * 0.16 * chop, s4 = d > 0.3 ? see(36) * 0.2 * chop : 0;
      // the sound sets out from under the moon and rolls toward you
      const lag = 5.4 * d ** 0.75, heard = ear.ago(ear.voices, lag), low = ear.ago(ear.lows, lag);
      const said = Math.min(1, Math.max(heard, low * 0.7)), wave = said * 0.6 * Math.min(1, d * 14);
      const crest = ear.ago(ear.turns, lag) * K, p1 = (z * 5 + t * 1.9) * K, p2 = (z * 8.5 + t * 2.6) * K, p3 = (z * 15 + t * 3.7) * K, p4 = (z * 36 + t * 5.1) * K;
      // flat-water colour for this row, and how the moon's path widens
      const f = Math.min(1, d / 0.3), n = Math.max(0, (d - 0.3) / 0.7);
      const base = (q) => lerp(lerp(far[q] * 0.36, midc[q] * 0.19, f), deep[q] * 0.07, n), b0 = base(0), b1 = base(1), b2 = base(2);
      const path = (0.035 + 0.13 * d) * (0.8 + 0.25 * ear.loud + 2.8 * said ** 1.4), bright = 0.7 - 0.3 * d;
      const b1at = d * 300 + t * 26, p1at = -d * 420 - t * 38, crest2 = crest * 1.6;
      for (let i = 0, o = j * w * 4; i < w; i++, o += 4) {
        const u = us[i], x = u / d;
        // two long waves crossing at a slight angle, stronger here and softer
        // there, so the crests come and go along their length
        const bend = sin[(u210[i] + b1at) & 1023], patch = 0.68 + 0.32 * sin[(u330[i] + p1at + bend * 90) & 1023];
        let sx = 0, sz = wave * (patch * sin[(crest + bow[i] + bend * 95) & 1023] + 0.45 * (1.3 - patch) * sin[(crest2 + u260[i] - bend * 70) & 1023]);
        const c1 = s1 * sin[(p1 + x * 260) & 1023], c2 = s2 * sin[(p2 - x * 620) & 1023], c3 = s3 * sin[(p3 + x * 900 + c1 * 900) & 1023];
        const c4 = s4 && s4 * sin[(p4 - x * 1500 + c2 * 1400) & 1023];
        sz += c1 + c2 + c3 + c4; sx += c1 * 0.4 - c2 * 0.6 + c3 * 0.5;
        // faces tilted toward the moon catch it; sideways tilt bends its path
        const e = (u + sx * 0.1) / path, ee = e * e, core = 1 / (1 + ee * (ee * 0.6 + 0.5));
        const lit = Math.max(0, Math.min(1, 0.42 + sz * 1.15)), spark = lit * lit * (3 - 2 * lit);
        const wide = wides[i], sheen = sz * 0.26 * wide + 0.14 * wide;
        const m = core * spark * bright, side = sheen + core * 0.13;
        px[o] = b0 + tint0 * side + 246 * m;
        px[o + 1] = b1 + tint1 * side + 236 * m;
        px[o + 2] = b2 + tint2 * side + 220 * m;
      }
    }
    c.putImageData(im, 0, 0);
  },
  draw(g, W, H, a) {
    const { ear, pal } = this;
    ear.update(a); pal.update(a);
    this.ph += a.dt;
    const t = this.ph, S = Math.min(W, H), hy = H * 0.58;
    const mx = W * 0.5, my = H * 0.27, mr = S * 0.06;
    this.stars ??= Array.from({ length: 90 }, () => ({ x: Math.random(), y: Math.random() ** 1.4, r: 0.5 + Math.random(), p: Math.random() * TAU }));

    const sky = g.createLinearGradient(0, 0, 0, hy);
    sky.addColorStop(0, pal.css(0, 1, -0.93));
    sky.addColorStop(0.6, pal.css(0.12, 1, -0.8));
    sky.addColorStop(1, pal.css(0.25, 1, -0.52));
    g.fillStyle = sky; g.fillRect(0, 0, W, hy + 1);
    for (const s of this.stars) {
      // high notes make some of them glimmer a little
      const glim = ear.high * 0.45 * Math.max(0, Math.sin(t * 0.8 + s.p * 5));
      g.fillStyle = `rgba(225,232,255,${(0.28 + 0.14 * Math.sin(t * 0.35 + s.p) + glim) * (1 - s.y * 0.8)})`;
      g.beginPath(); g.arc(s.x * W, s.y * hy * 0.9, s.r * S * 0.0013, 0, TAU); g.fill();
    }

    this.shootingStar(g, W, hy, S, a.dt);

    // the moon, with a halo that opens a little with the sound
    const R = S * (0.5 + ear.loud * 0.14);
    const halo = g.createRadialGradient(mx, my, mr * 0.9, mx, my, R);
    halo.addColorStop(0, pal.css(0.3, 0.42, 0.45));
    halo.addColorStop(0.25, pal.css(0.3, 0.16, 0.25));
    halo.addColorStop(1, pal.css(0.3, 0));
    g.fillStyle = halo; g.fillRect(mx - R, my - R, R * 2, Math.min(R * 2, hy - my + R));
    const disc = g.createRadialGradient(mx - mr * 0.3, my - mr * 0.3, mr * 0.1, mx, my, mr);
    disc.addColorStop(0, '#fbf6ea'); disc.addColorStop(0.93, '#e6dfd6'); disc.addColorStop(1, 'rgba(230,223,214,0)');
    g.fillStyle = disc; g.beginPath(); g.arc(mx, my, mr, 0, TAU); g.fill();

    this.drawClouds(g, W, hy);

    // two rows of far hills
    for (let k = 0; k < 2; k++) {
      g.fillStyle = pal.css(0.2, 1, k ? -0.86 : -0.72);
      g.beginPath(); g.moveTo(0, hy + 1);
      for (let i = 0; i <= 120; i++) {
        g.lineTo(i / 120 * W, hy - H * (k ? 0.055 : 0.1) * this.hill(i / 120 * W / H + k * 4, k));
      }
      g.lineTo(W, hy + 1); g.fill();
    }

    // The water moves slowly: 60 to 80 fresh pictures a second are plenty on a
    // 144 or 240 Hz screen.
    this.since += a.dt;
    if (this.since > 0.012 || this.waterFor !== `${W}x${H}`) {
      this.paintWater(W, H - hy);
      this.since = 0;
      this.waterFor = `${W}x${H}`;
    }
    g.drawImage(this.water.cv, 0, hy, W, H - hy);
    // mist lying on the far shore
    const mist = g.createLinearGradient(0, hy - H * 0.05, 0, hy + H * 0.05);
    mist.addColorStop(0, pal.css(0.3, 0)); mist.addColorStop(0.5, pal.css(0.3, 0.2, 0.2)); mist.addColorStop(1, pal.css(0.3, 0));
    g.fillStyle = mist; g.fillRect(0, hy - H * 0.05, W, H * 0.1);
    drawGrain(g, W, H);
  },
};

// Hush: a soft light wrapped in silk threads, and the sound is what shapes them.
// Each part of the spectrum bends the threads into its own number of petals, wide
// ones for bass and fine ones for highs, so a voice, a chord or a bass line each
// draw a different flower. New sound starts at the light and rolls outward;
// silence lets it all settle into still circles.
const hush = {
  name: 'Hush',
  N: 6, PETALS: [3, 6, 9, 12, 15, 18], PTS: 240, STEP: 1 / 30, KEEP: 150, // five seconds of shapes
  bands: makeBands(6, 90, 6000, 0.08, 0.38), loud: 0, warm: 0, ph: 0, head: 0, acc: 0,
  past: null, louds: null, now: null,
  pal: makePalette({ flow: 0.004, hold: [40, 70], only: CALM_PALETTES }),
  reset() {
    this.past = new Float32Array(this.KEEP * this.N); this.louds = new Float32Array(this.KEEP); this.now = new Float32Array(this.N);
    this.bands.reset(); this.pal.reset();
    this.loud = this.warm = this.head = this.acc = 0;
    this.ph = Math.random() * 100;
  },
  listen(a) {
    const { N, KEEP, STEP, bands, now } = this;
    let sum = 0;
    for (let i = 0; i < a.wave.length; i += 2) sum += (a.wave[i] - 128) ** 2;
    const rms = Math.sqrt(sum / (a.wave.length / 2)) / 128;
    this.loud = easeTo(this.loud, Math.min(1, (rms * 4.5) ** 0.7), a.dt, 0.1, 0.5);
    this.warm = easeTo(this.warm, this.loud, a.dt, 0.6, 1.5);
    bands.update(a, Math.min(1, this.loud * 1.6));
    now.set(bands.lv);
    for (this.acc += a.dt; this.acc >= STEP; this.acc -= STEP) {
      this.head = (this.head + 1) % KEEP;
      this.past.set(now, this.head * N);
      this.louds[this.head] = this.loud;
    }
  },
  /** The outline s seconds ago, as N pushes (0-1); returns how loud it was. */
  shape(s, out) {
    const { N, KEEP, STEP, past, louds, head } = this;
    const x = Math.min(KEEP - 2, (s + this.acc) / STEP), i = Math.floor(x), k = x - i;
    const p = (head - i + KEEP) % KEEP, q = (p - 1 + KEEP) % KEEP;
    for (let b = 0; b < N; b++) out[b] = lerp(past[p * N + b], past[q * N + b], k);
    return lerp(louds[p], louds[q], k);
  },
  /**
   * A closed thread around (cx, cy). push: how far a full level moves it, in
   * pixels. age: seconds old, which turns the petals so they trail like silk.
   */
  thread(g, cx, cy, r, shape, push, age) {
    const { N, PETALS, PTS, ph } = this;
    this.sin ??= Float32Array.from({ length: PTS }, (_, i) => Math.sin(i / PTS * TAU));
    const { sin } = this, quarter = PTS / 4;
    const co = [], si = [];
    for (let b = 0; b < N; b++) {
      // the whole flower turns slowly, while the finer petals slide along it
      const turn = PETALS[b] * (ph * 0.05 - age * 0.09) + (b % 2 ? -1 : 1) * ph * 0.11 * b;
      const push1 = push * (shape[b] * 0.75 + 0.03) / (1 + b);
      co.push(Math.cos(turn) * push1); si.push(Math.sin(turn) * push1);
    }
    g.beginPath();
    for (let i = 0; i < PTS; i++) {
      let d = r;
      for (let b = 0; b < N; b++) {
        const k = i * PETALS[b];
        d += sin[(k + quarter) % PTS] * co[b] + sin[k % PTS] * si[b];
      }
      g.lineTo(cx + sin[(i + quarter) % PTS] * d, cy + sin[i] * d);
    }
    g.closePath();
  },
  draw(g, W, H, a) {
    if (!this.past) this.reset();
    const { pal, loud, warm } = this;
    this.listen(a); pal.update(a);
    this.ph += a.dt;
    const t = this.ph, S = Math.min(W, H), cx = W / 2, cy = H / 2, far = Math.hypot(W, H) / 2;
    const breath = 0.5 + 0.5 * Math.sin(t * TAU / 9); // one breath every nine seconds

    const bg = g.createRadialGradient(cx, cy, 0, cx, cy, far);
    bg.addColorStop(0, pal.css(0.1, 1, -0.76 + 0.08 * warm));
    bg.addColorStop(0.5, pal.css(0.25, 1, -0.89 + 0.05 * warm));
    bg.addColorStop(1, pal.css(0.4, 1, -0.96));
    g.fillStyle = bg; g.fillRect(0, 0, W, H);

    // the threads, oldest sound furthest out
    const R = S * (0.13 + 0.01 * breath + 0.05 * loud);
    const shape = this.out ??= new Float32Array(this.N), threads = 34;
    for (let i = threads; i >= 1; i--) {
      const d = i / threads, was = this.shape(d * 3.4, shape);
      const r = R * 1.12 + S * 0.035 * was + (S * 0.62 - R) * d ** 1.15;
      g.lineWidth = Math.max(1, S * (0.0014 + 0.0016 * was * (1 - d)));
      g.strokeStyle = pal.css(0.1 + d * 0.6, (0.09 + 0.7 * was) * (1 - d) ** 0.8, 0.12 + 0.2 * was);
      this.thread(g, cx, cy, r, shape, S * (0.1 + 0.07 * d), d * 3.4);
      g.stroke();
    }

    // the light itself: soft shells that take the shape of what's heard now
    this.shape(0, shape);
    const glow = g.createRadialGradient(cx, cy, R * 0.4, cx, cy, R * 2.8);
    glow.addColorStop(0, pal.css(0.1, 0.42 + 0.2 * loud));
    glow.addColorStop(0.4, pal.css(0.13, 0.16 + 0.11 * loud));
    glow.addColorStop(0.7, pal.css(0.17, 0.04 + 0.03 * loud));
    glow.addColorStop(1, pal.css(0.2, 0));
    g.fillStyle = glow; g.fillRect(cx - R * 2.8, cy - R * 2.8, R * 5.6, R * 5.6);
    for (let i = 0; i < 5; i++) {
      const x = cx + R * 0.08 * Math.sin(t * 0.23 + i * 1.9), y = cy + R * 0.08 * Math.cos(t * 0.19 + i * 2.4);
      const r = R * (1 - i * 0.14);
      const sh = g.createRadialGradient(x, y - r * 0.3, r * 0.05, x, y, r * 1.5);
      sh.addColorStop(0, pal.css(0.08 + i * 0.09, 0.44, 0.42));
      sh.addColorStop(0.55, pal.css(0.12 + i * 0.09, 0.27, 0.08));
      sh.addColorStop(1, pal.css(0.16 + i * 0.09, 0.03));
      g.fillStyle = sh;
      this.thread(g, x, y, r, shape, S * 0.075 * (1 - i * 0.14), i * 0.8);
      g.fill();
    }
    drawGrain(g, W, H);
  },
};

// -------------------------------------------------------------------- Null
// Four little worlds seen through a kaleidoscope that never opens: a grid of
// thin lines with neon drifting through it and glass suns, coloured clouds, a
// dark room of stained glass and lanterns, and carved stone tiles in a teal haze.
// One dissolves into the next every 15 to 20 seconds, while the mirrors keep
// gliding between a few big pieces and a field of small rosettes. It runs on the
// graphics card (WebGL), as every point of the picture is folded back and forth
// between the mirrors.
// The music never touches the brightness: each kick sends the colours racing
// through the picture, voices light more of the neon, hats dot the crossings, and
// the heavy parts of a song close the mirrors and set it all turning. Kicks leave
// the shapes alone (no bends, twists or jolts): they only ever glide.
const NULL_VERT = `#version 300 es
in vec2 at;
void main() { gl_Position = vec4(at, 0., 1.); }`;
const NULL_FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes, uDrift, uFold;     // uFold: the two extra mirrors around a sun, 0 (away) to 1
uniform ivec2 uWorld;                 // the world showing, and the one coming in
uniform float uMix;                   // how far that one has come, 0 to 1
uniform float uTurn, uSize, uAngle, uCell, uTilt, uEdge, uLean, uSun, uGlass, uScroll, uTime, uFlow, uNeon, uDots;
uniform vec3 uWarm[8], uCool[8], uHaze[8];
uniform sampler2D uRandom;             // each dot holds itself and its right, upper and upper right neighbours
out vec4 color;

mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
vec2 hash(vec2 p) {
  vec3 q = fract(p.xyx * vec3(.1031, .1030, .0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  vec4 r = texelFetch(uRandom, ivec2(i) & 255, 0);
  return mix(mix(r.x, r.y, f.x), mix(r.z, r.w, f.x), f.y);
}
vec3 along(vec3 list[8], float f) {
  f = fract(f) * 8.;
  int i = int(f);
  return mix(list[i & 7], list[(i + 1) & 7], fract(f));
}
float cloud(vec2 p) {
  float v = 0., k = .5;
  for (int i = 0; i < 4; i++) { v += k * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 3.7; k *= .5; }
  return v / .94;
}
// the same colour at a set brightness, so racing colours never flicker
vec3 even(vec3 c, float light) {
  c *= light / max(.04, dot(c, vec3(.3, .59, .11)));
  return min(c, vec3(1));
}
// mirror whatever lies beyond the line n.p = d back to this side of it
vec2 mirror(vec2 p, vec2 n, float d) { return p - 2. * max(0., dot(p, n) - d) * n; }

// stained glass: the cell this point is in, and how far it is from the lead
vec3 glass(vec2 p, float px) {
  vec2 i = floor(p), f = fract(p), best = vec2(0), cell = vec2(0);
  float d = 9.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(x, y), r = o + .15 + .7 * hash(i + o) - f;
    if (dot(r, r) < d) { d = dot(r, r); best = r; cell = i + o; }
  }
  float lead = 9.;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    vec2 o = vec2(x, y), r = o + .15 + .7 * hash(i + o) - f, e = r - best;
    if (dot(e, e) > 1e-4) lead = min(lead, dot(.5 * (r + best), normalize(e)));
  }
  vec3 c = along(uWarm, hash(cell + 7.).y + uFlow * .6);
  c *= .72 + .28 * smoothstep(.0, .4, lead);
  c *= .66 + .34 * smoothstep(.12, .5, noise(p * .17 + 40.)); // darker stretches slide by
  return mix(vec3(.07, .03, .02), c, smoothstep(.045, .045 + max(px, .05), lead));
}

// Each world gets q, the folded point measured from the middle of the mirrors.

vec3 grid(vec2 p, vec2 q, vec2 mid, vec2 far, float px) {
  vec2 u = rot(uTilt) * q / uCell + uDrift;
  vec2 d = abs(fract(u) - .5) * uCell * uRes.y;     // pixels from the lines
  float w = max(.55, uCell * uRes.y * .035);
  vec2 on = 1. - smoothstep(vec2(w - .5), vec2(w + .9), d);
  float line = max(on.x, on.y);
  float patch_ = noise(u * .19 + vec2(uTime * .11, -uTime * .07));
  float lit = smoothstep(.62 - uNeon * .5, .86 - uNeon * .45, patch_);
  vec3 neon = along(uCool, noise(u * .13 - uTime * .05) * 2.4 - uFlow);
  vec3 c = line * mix(vec3(.27, .27, .28), neon, lit * .92);
  // dots where lines cross
  float dot_ = 1. - smoothstep(w, w + 1.6, length(d) - uDots * uCell * uRes.y * .16);
  c = mix(c, mix(neon, vec3(.85), .25), dot_ * uDots * smoothstep(.35, .7, patch_) * .85);

  // the glass: beyond a straight edge on the sun's side, and in the far corner
  vec2 to = rot(uLean) * -normalize(mid);
  float in1 = dot(q, to) - uEdge;
  float in2 = dot(q, rot(uLean) * normalize(far)) - length(far) * cos(uLean) + uSun;
  float in_g = max(in1, in2);
  c += uWarm[1] * .16 * exp(min(in_g, 0.) * 16.);
  float m = smoothstep(-.5, .8, in_g * uRes.y);
  if (m > 0.) c = mix(c, glass(p / uGlass + vec2(0, uScroll), 1.5 * px / uGlass), m);
  return c;
}

// billowing smoke in many colours
vec3 clouds(vec2 q) {
  vec2 v = q * 2.6 + uDrift * .05 + 20.;
  vec2 w = vec2(cloud(v + uTime * .03), cloud(v + vec2(5.2, 1.3) - uTime * .024));
  float n = cloud(v * 1.5 + 2.4 * w);
  vec3 c = along(uHaze, w.x * 1.5 + w.y * .8 + uFlow * .4);
  c = mix(c, along(uHaze, n * 1.4 + .35 - uFlow * .4), smoothstep(.45, .7, w.y));
  float light = .06 + .46 * smoothstep(.25, .72, n);
  light += .16 * smoothstep(.02, .0, abs(n - .56)) + .12 * smoothstep(.6, .8, cloud(v * 4. + 6. * w));
  c = even(c, light);
  return mix(vec3(light), c, .85);
}

// a dark room: walls of stained glass, lamps, and a ceiling of fine lines
vec3 room(vec2 q, float px) {
  vec2 v = q * 2.2 + uDrift * .035 + 60.;
  float b = noise(v * 1.5) * .7 + noise(v * 3.1 + 9.) * .3;
  float wall = smoothstep(.47, .5, b) * (1. - smoothstep(.66, .69, b));
  float glow = 0., core = 0.;
  vec2 i = floor(v * 1.7), f = fract(v * 1.7);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(x, y), h = hash(i + o + 3.);
    float d = length(o + .2 + .6 * h - f);
    float on = step(.35, fract(h.x * 7.3));
    glow += on * exp(-d * d * 14.);
    core += on * smoothstep(.1, .03, d);
  }
  vec3 lamp = mix(vec3(1., .72, .36), along(uWarm, uFlow * .6), .3);
  vec3 dim = even(along(uWarm, b * 1.5 - uFlow * .6), .05 + .05 * noise(v * 6.));
  float n = b * 34., l = abs(fract(n) - .5), wide = max(fwidth(n), .001);
  dim += .2 * (1. - smoothstep(wide * .4, wide * 1.3, l)) * smoothstep(.45, .36, b) * smoothstep(.8, .3, wide);
  vec3 c = dim;
  if (wall > 0.) {
    float size = .15;
    c = mix(c, glass(v / size + vec2(0, uScroll * .4), 3.3 * px / uSize / size) * (.5 + .7 * min(glow, 1.)), wall);
  }
  c += lamp * (glow * .2 + min(core, 1.) * .55);
  return min(c, vec3(1));
}

// carved stone tiles, some there and some not, over a dark haze
vec3 stone(vec2 q, float px) {
  vec2 v = q + 30.;
  float n = cloud(v * 3.4 + 7.), deep = cloud(v * 5. + 2. * n - uTime * .03);
  vec3 tint = along(uHaze, n * 1.2 - uFlow * .5);
  vec3 c = even(mix(tint, vec3(.25, .5, .5), .35), .025 + .17 * smoothstep(.35, .75, deep));
  vec2 u = rot(.35 + uTilt) * q / .17 + uDrift * .08 + 30., i = floor(u);
  float here = smoothstep(.42, .56, noise(i * .43 + uTime * .035));
  vec2 f = abs(fract(u) - .5);
  float e = .43 * here - max(f.x, f.y), p1 = 1.5 * px / uSize / .17;   // in from the tile's edge
  c += even(mix(tint, vec3(.9, .85, .7), .4), .22) * exp(-max(0., -e) * 16.) * here;
  float grain = .82 + .3 * cloud(u * 5.);
  vec3 rock = mix(vec3(.47, .44, .37), even(tint, .43), .3) * grain;
  rock *= 1. - .55 * smoothstep(.05 + p1, .05, abs(e - .1) + .025);    // carved line
  rock = mix(rock, vec3(.86, .82, .7), smoothstep(.03 + p1, .015, e) * .75); // lit rim
  rock *= .75 + .25 * smoothstep(.0, .3, e);
  return mix(c, rock, smoothstep(0., p1, e) * step(.02, here));
}

vec3 world(int which, vec2 p, vec2 mid, vec2 far, float px) {
  vec2 q = p - mid;
  if (which == 1) return clouds(q / uSize);
  if (which == 2) return room(q / uSize, px);
  if (which == 3) return stone(q / uSize, px);
  return grid(p, q, mid, far, px);
}

void main() {
  float px = 1. / uRes.y;
  vec2 p = rot(uTurn) * (gl_FragCoord.xy - .5 * uRes) * px;

  // The mirrors: a right-angled triangle with a sun at its sharp corner (0, 0).
  // The screen's middle is the middle of the triangle.
  float up = uSize * tan(uAngle), in_ = .5 * (uSize + up - uSize / cos(uAngle));
  vec2 mid = vec2(uSize - in_, in_), slope = vec2(-sin(uAngle), cos(uAngle));
  p += mid;
  for (int i = 0; i < 16; i++) {
    vec2 was = p;
    p.y = abs(p.y);
    p = mirror(p, slope, 0.);
    p = mirror(p, vec2(1, 0), uSize);
    if (p == was) break;
  }
  float h = uAngle * .5;
  p = mirror(p, vec2(-sin(h), cos(h)), uSize * (1. - uFold.x));
  h *= .5;
  p = mirror(p, vec2(-sin(h), cos(h)), uSize * (1. - uFold.y));

  // one world, or two while they change over: the new one seeps in through the
  // old in patches that follow the mirrors
  vec2 far = vec2(uSize, up) - mid;
  float seep = 0.;
  if (uMix > 0.) seep = smoothstep(0., .35, uMix * 1.35 - cloud((p - mid) / uSize * 3. + 11.) * .6 - .2);
  vec3 c = vec3(0);
  if (seep < 1.) c = world(uWorld.x, p, mid, far, px);
  if (seep > 0.) c = mix(c, world(uWorld.y, p, mid, far, px), seep);
  color = vec4(c, 1.);
}`;
const NULL_WARM = ['#ff2d1f', '#ff7a18', '#ff2f63', '#ffa21c', '#d8b51e', '#3fae52'].map(hexRgb);
const NULL_COOL = ['#7dffc0', '#5f86ff', '#5de0d0', '#e6f56a', '#c763dd'].map(hexRgb);
const NULL_HAZE = ['#7fb4c2', '#8a6fb0', '#a8508f', '#2f8078', '#a89a4e', '#7a5560'].map(hexRgb);

const nullVis = {
  name: 'Null',
  ear: makeEar(),
  warm: makePalette({ flow: 0.012, hold: [14, 22], home: NULL_WARM, homeHold: [26, 38], vivid: 1 }),
  cool: makePalette({ flow: 0.03, hold: [14, 22], home: NULL_COOL, homeHold: [26, 38], vivid: 1 }),
  haze: makePalette({ flow: 0.015, hold: [14, 22], home: NULL_HAZE, homeHold: [22, 32] }),
  // mirror angles (how many petals) and sizes (how many rosettes)
  ANGLES: [6, 4, 5, 8, 6, 7, 3.5].map((n) => Math.PI / n), SIZES: [0.85, 0.5, 0.32, 0.62, 0.4, 0.24], LOOSE: 1,
  reset() {
    this.ear.reset(); this.warm.reset(); this.cool.reset(); this.haze.reset();
    if (!this.gpu) this.gpu = undefined; // have another go
    const r = (k) => Math.random() * k;
    Object.assign(this, {
      t: r(100), heat: 0, wait: 5, hits: 0, sizeAt: 0,
      // [now, speed, going to]: these glide
      angle: [this.ANGLES[0], 0, this.ANGLES[0]], size: [Math.log(this.LOOSE), 0, Math.log(this.SIZES[1])],
      turn: r(TAU), way: Math.random() < 0.5 ? -1 : 1, flow: r(1), rush: 0,
      drift: [r(50), r(50)], scroll: r(50), neon: 0, dots: 0, sun: 0, extra: 0,
      world: Math.floor(r(4)), coming: 0, mix: 0, stay: 12, left: [],
    });
  },
  /** The next shape for the mirrors: tighter while the song is heavy, loose only when it's calm. */
  next() {
    this.hits = 0; this.wait = 8;
    const others = this.ANGLES.filter((x) => Math.abs(x - this.angle[2]) > 0.01);
    this.angle[2] = this.world === 2 && Math.random() < 0.5 ? Math.PI / 4 : others[Math.floor(Math.random() * others.length)];
    this.sizeAt = (this.sizeAt + 1) % this.SIZES.length;
    const calm = this.heat < 0.3 && this.sizeAt % 3 === 0;
    this.size[2] = Math.log(calm ? this.LOOSE : this.SIZES[this.sizeAt] * (this.heat > 0.6 ? 0.85 : 1));
    this.way *= Math.random() < 0.4 ? -1 : 1;
  },
  /** On to another world; each gets its turn before any comes back. */
  travel() {
    if (!this.left.length) this.left = [0, 1, 2, 3].filter((x) => x !== this.world);
    this.coming = this.left.splice(Math.floor(Math.random() * this.left.length), 1)[0];
    this.mix = 0.001;
  },
  listen(a) {
    const { ear } = this, dt = a.dt;
    ear.update(a); this.warm.update(a); this.cool.update(a); this.haze.update(a);
    const { low, mid, high, energy } = ear;
    this.heat = easeTo(this.heat, Math.min(1, energy * energy * 0.6 + low.env * 0.45 + mid.env * 0.2), dt, 0.7, 2.2);
    const heat = this.heat;
    this.t += dt * (0.5 + energy + heat);
    this.neon = easeTo(this.neon, Math.min(1, energy * 0.35 + mid.env * 0.4 + heat * 0.35), dt, 0.18, 0.7);
    this.dots = easeTo(this.dots, Math.min(1, high.env * 0.9 + heat * 0.25), dt, 0.06, 0.35);
    this.sun = easeTo(this.sun, 0.35 + 0.35 * Math.sin(this.t * 0.17) + heat * 0.45, dt, 0.5, 0.9);
    this.extra = easeTo(this.extra, heat, dt, 1.2, 2.5);

    // kicks: the colours race ahead, then coast
    if (low.hit > 0.3) this.hits++;
    this.rush = easeTo(this.rush, low.env * (0.5 + 0.5 * heat), dt, 0.04, 0.3);
    this.flow = (this.flow + dt * (0.03 + 0.07 * energy + 0.12 * heat + 1.1 * this.rush)) % 5; // 5 is a whole number of turns for the glass (x 0.6) too

    // the journey: new shapes every few seconds, a new world now and then
    this.wait -= dt * (0.6 + 0.4 * energy + 0.7 * heat);
    if (this.wait <= 0 || (this.hits >= 16 && this.wait < 4)) this.next();
    this.stay -= dt * (0.8 + 0.4 * heat);
    if (this.mix > 0) {
      this.mix += dt / 5;
      if (this.mix >= 1) { this.world = this.coming; this.mix = 0; this.stay = 14; }
    } else if (this.stay <= 0) this.travel();
    const pull = 1 + 1.2 * heat;
    for (const x of [this.angle, this.size]) {
      x[1] += ((x[2] - x[0]) * pull - 2 * Math.sqrt(pull) * x[1]) * dt;
      x[0] += x[1] * dt;
    }

    this.turn += this.way * dt * (0.05 + 0.1 * energy + 0.3 * heat);
    const go = dt * (0.2 + 0.4 * energy + 1.6 * heat);
    this.drift[0] += go; this.drift[1] += go * 0.37;
    this.scroll += dt * (0.12 + 0.25 * energy + 0.45 * heat); // in pieces of glass, like drift is in squares
  },
  /** The graphics card's side of it, made the first time Null is shown. */
  start() {
    const cv = document.createElement('canvas');
    const gl = cv.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'high-performance' });
    if (!gl) return null;
    const prog = gl.createProgram();
    for (const [type, code] of [[gl.VERTEX_SHADER, NULL_VERT], [gl.FRAGMENT_SHADER, NULL_FRAG]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, code); gl.compileShader(s); gl.attachShader(prog, s);
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      if (!gl.isContextLost()) console.warn('Null could not start on this graphics card:', gl.getProgramInfoLog(prog));
      return null;
    }
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const at = gl.getAttribLocation(prog, 'at');
    gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    // random dots for the clouds: looking them up is far quicker than working them out
    const N = 256, dots = Uint8Array.from({ length: N * N }, () => Math.random() * 256), four = new Uint8Array(N * N * 4);
    for (let i = 0; i < N * N; i++) {
      const x = i % N, y = i - x, right = (x + 1) % N, over = (y + N) % (N * N);
      four.set([dots[i], dots[y + right], dots[over + x], dots[over + right]], i * 4);
    }
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, N, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, four);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    const where = {};
    return { cv, gl, at: (name) => (where[name] ??= gl.getUniformLocation(prog, name)) };
  },
  /** Without WebGL: just the grid, drifting. */
  plain(g, W, H) {
    const c = H / 14;
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    g.lineWidth = Math.max(1, H * 0.002);
    for (let i = -1; i * c < Math.max(W, H) + c; i++) {
      g.strokeStyle = this.cool.css(i * 0.04, 0.3 + 0.5 * this.neon);
      const x = (i + this.drift[0] % 1) * c, y = (i + this.drift[1] % 1) * c;
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.moveTo(0, y); g.lineTo(W, y); g.stroke();
    }
  },
  draw(g, W, H, a) {
    if (this.t === undefined) this.reset();
    this.listen(a);
    // the graphics driver can reset: then make it again
    if (this.gpu === undefined || this.gpu?.gl.isContextLost()) this.gpu = this.start();
    if (!this.gpu) return this.plain(g, W, H);
    const { cv, gl, at } = this.gpu;
    // very large windows are drawn a little smaller and stretched
    const k = Math.min(1, 1920 / Math.max(W, H)), w = Math.max(1, Math.round(W * k)), h = Math.max(1, Math.round(H * k));
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    gl.viewport(0, 0, w, h);

    const slow = this.t, [angle] = this.angle, size = Math.exp(this.size[0]);
    const inner = 0.5 * (1 + Math.tan(angle) - 1 / Math.cos(angle)), lean = 0.55 * Math.sin(slow * 0.13);
    const reach = size * Math.hypot(1 - inner, inner) * Math.cos(lean);
    const sun = size * (0.05 + 0.26 * Math.max(0, this.sun));
    const set = (name, ...v) => gl[`uniform${v.length}f`](at(name), ...v);
    set('uRes', w, h);
    set('uDrift', this.drift[0], this.drift[1]);
    const ease = (x) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
    set('uFold', ease(0.85 + 0.6 * Math.sin(slow * 0.11) + this.extra * 0.5), ease(this.extra * 2.2 - 0.9));
    set('uTurn', this.turn); set('uFlow', this.flow);
    set('uSize', size); set('uAngle', angle);
    set('uCell', Math.max(8 / h, 0.013 + size * (0.024 + 0.01 * Math.sin(slow * 0.09))));
    set('uTilt', 0.3 * Math.sin(slow * 0.07));
    set('uEdge', reach - sun); set('uLean', lean);
    set('uSun', size * 0.24 * ease(this.extra * 1.8 - 0.7));
    set('uGlass', 0.02 + 0.03 * size); set('uScroll', this.scroll);
    set('uTime', slow); set('uNeon', this.neon); set('uDots', this.dots * (0.4 + 0.6 * this.heat));
    gl.uniform2i(at('uWorld'), this.world, this.coming); set('uMix', this.mix);
    const eight = (pal) => Array.from({ length: 8 }, (_, i) => pal.rgb(i / 8)).flat().map((x) => x / 255);
    gl.uniform3fv(at('uWarm'), eight(this.warm)); gl.uniform3fv(at('uCool'), eight(this.cool));
    gl.uniform3fv(at('uHaze'), eight(this.haze));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    g.drawImage(cv, 0, 0, W, H);
  },
};

window.VISUALIZERS = [spectrum, swirl, tunnel, particles, kaleido, kgrid, vortex, sun, spiro, terrain, warp,
  mandala, aurora, tesla, halo, nebula, ribbons, liquid, nullVis, fireworks, moonlight, hush, milkdrop, driftwaveVis];

/**
 * Turns raw analyser data into the snapshot each visualizer gets.
 *   bass/mid/treble/level: smoothed band energies (0–1)
 *   nb/nm/nt: the same bands, but relative to how loud this song has been
 *             recently (0 = quietest, 1 = loudest), so quiet and loud songs
 *             both move the visuals a lot
 *   beat: the original kick detector; kick: a stricter one that follows the
 *         drums closely; pulse: 1 on a kick, then fades over ~0.3 s
 */
window.createAudioSnapshot = function createAudioSnapshot() {
  const snap = { freq: null, wave: null, bass: 0, mid: 0, treble: 0, level: 0, beat: false, kick: false, pulse: 0, nb: 0, nm: 0, nt: 0, t: 0, dt: 0 };
  let bassAvg = 0;
  let lastBeat = 0, lastKick = 0, prevBass = 0;
  const lo = [1, 1, 1], hi = [0, 0, 0];
  const avg = (arr, from, to) => {
    let s = 0;
    for (let i = from; i < to; i++) s += arr[i];
    return s / Math.max(1, to - from) / 255;
  };
  const norm = (k, x, dt) => {
    hi[k] = Math.max(x, hi[k] - dt * 0.05);
    lo[k] = Math.min(x, lo[k] + dt * 0.05);
    return Math.max(0, Math.min(1, (x - lo[k]) / Math.max(0.12, hi[k] - lo[k])));
  };
  return function update(analyser, t, dt) {
    if (!snap.freq || snap.freq.length !== analyser.frequencyBinCount) {
      snap.freq = new Uint8Array(analyser.frequencyBinCount);
      snap.wave = new Uint8Array(analyser.fftSize);
    }
    analyser.getByteFrequencyData(snap.freq);
    analyser.getByteTimeDomainData(snap.wave);
    dt = Math.min(0.05, dt);
    const n = snap.freq.length;            // 1024 bins ≈ 21.5 Hz each at 44.1 kHz
    const bass = avg(snap.freq, 1, Math.max(2, Math.round(n * 0.012)));       // ~20–250 Hz
    const mid = avg(snap.freq, Math.round(n * 0.012), Math.round(n * 0.18));  // ~250 Hz–4 kHz
    const treble = avg(snap.freq, Math.round(n * 0.18), Math.round(n * 0.7)); // ~4–15 kHz
    snap.bass = lerp(snap.bass, bass, 0.5);
    snap.mid = lerp(snap.mid, mid, 0.4);
    snap.treble = lerp(snap.treble, Math.min(1, treble * 1.8), 0.4);
    snap.level = (snap.bass + snap.mid + snap.treble) / 3;
    snap.nb = lerp(snap.nb, norm(0, bass, dt), 0.45);
    snap.nm = lerp(snap.nm, norm(1, mid, dt), 0.3);
    snap.nt = lerp(snap.nt, norm(2, treble, dt), 0.3);
    bassAvg = lerp(bassAvg, bass, 0.05);
    snap.beat = bass > 0.35 && bass > bassAvg * 1.25 && t - lastBeat > 0.25;
    if (snap.beat) lastBeat = t;
    // kick: the bass jumps well above its recent average while rising
    snap.kick = bass > 0.12 && bass > bassAvg * 1.12 + 0.02 && bass > prevBass && t - lastKick > 0.22;
    if (snap.kick) lastKick = t;
    prevBass = bass;
    snap.pulse = snap.kick ? 1 : snap.pulse * Math.exp(-dt * 7);
    snap.t = t;
    snap.dt = dt;
    return snap;
  };
};
