'use strict';

/*
 * Driftwave Audio visualizers.
 *
 * Each visualizer is an object with:
 *   name    – shown when you switch to it
 *   reset() – called when it becomes active (optional)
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

// ---------------------------------------------------------------- Spectrum
const spectrum = {
  name: 'Spectrum',
  peaks: [],
  reset() { this.peaks = []; },
  draw(g, W, H, a) {
    g.clearRect(0, 0, W, H);
    const n = 72;
    const gap = W / n;
    const base = H * 0.68;
    const hue0 = (a.t * 12) % 360;
    for (let i = 0; i < n; i++) {
      const v = band(a.freq, i, n);
      const h = Math.max(2, v * base * 0.9);
      this.peaks[i] = Math.max((this.peaks[i] || 0) - H * 0.004, h);
      const hue = (hue0 + (i / n) * 140) % 360;
      const x = i * gap + gap * 0.14;
      const w = gap * 0.72;
      g.fillStyle = `hsla(${hue},85%,${50 + v * 20}%,${0.45 + v * 0.55})`;
      g.fillRect(x, base - h, w, h);
      // reflection
      g.fillStyle = `hsla(${hue},85%,55%,${0.12 + v * 0.12})`;
      g.fillRect(x, base + 4, w, h * 0.35);
      // falling peak caps
      g.fillStyle = `hsla(${hue},100%,85%,0.9)`;
      g.fillRect(x, base - this.peaks[i] - 6, w, 3);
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
const particles = {
  name: 'Starburst',
  list: [],
  reset() { this.list = []; },
  spawn(W, H, a, count) {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * TAU;
      const speed = (0.5 + Math.random()) * (60 + a.level * 500);
      this.list.push({
        x: W / 2, y: H / 2,
        vx: Math.cos(ang) * speed, vy: Math.sin(ang) * speed,
        life: 1, hue: (a.t * 50 + Math.random() * 60) % 360,
        size: 1 + Math.random() * 2.5,
      });
    }
  },
  draw(g, W, H, a) {
    fade(g, W, H, 0.18);
    const scale = Math.min(W, H) / 600;
    this.spawn(W, H, a, Math.floor(2 + a.level * 12 + (a.beat ? 120 : 0)));
    g.globalCompositeOperation = 'lighter';
    const boost = 1 + a.treble * 2;
    const next = [];
    for (const p of this.list) {
      p.x += p.vx * a.dt * scale * boost;
      p.y += p.vy * a.dt * scale * boost;
      p.vx *= 1.01; p.vy *= 1.01;
      p.life -= a.dt * 0.45;
      if (p.life <= 0 || p.x < -20 || p.x > W + 20 || p.y < -20 || p.y > H + 20) continue;
      g.fillStyle = `hsla(${p.hue},100%,65%,${p.life})`;
      g.beginPath();
      g.arc(p.x, p.y, p.size * scale * (1 + a.bass), 0, TAU);
      g.fill();
      next.push(p);
    }
    this.list = next.length > 4000 ? next.slice(-4000) : next;
    g.globalCompositeOperation = 'source-over';
  },
};

// ------------------------------------------------------------------ Plasma
const plasma = {
  name: 'Plasma',
  buf: null, img: null, w: 0, h: 0, phase: 0,
  reset() { this.buf = null; this.phase = 0; },
  draw(g, W, H, a) {
    // Render at low resolution and let the browser smooth it up: cheap and dreamy.
    const w = 160, h = Math.max(1, Math.round(160 * H / W));
    if (!this.buf || this.w !== w || this.h !== h) {
      this.buf = document.createElement('canvas');
      this.buf.width = w; this.buf.height = h;
      this.img = this.buf.getContext('2d').createImageData(w, h);
      this.w = w; this.h = h;
    }
    this.phase += a.dt * (0.6 + a.bass * 2.5);
    const t = this.phase;
    const d = this.img.data;
    const k1 = 0.06 + a.mid * 0.05, k2 = 0.045 + a.treble * 0.05;
    const hueShift = a.t * 0.15;
    let p = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const v = Math.sin(x * k1 + t)
          + Math.sin((y * k2 + t) * 1.3)
          + Math.sin((x * k1 + y * k2 + t) * 0.7)
          + Math.sin(Math.hypot(x - w / 2, y - h / 2) * 0.09 - t * 1.5);
        const c = v * 0.25 * Math.PI + hueShift;
        const bright = 0.55 + a.level * 0.6;
        d[p++] = Math.min(255, (Math.sin(c) * 0.5 + 0.5) * 255 * bright);
        d[p++] = Math.min(255, (Math.sin(c + 2.094) * 0.5 + 0.5) * 255 * bright);
        d[p++] = Math.min(255, (Math.sin(c + 4.188) * 0.5 + 0.5) * 255 * bright);
        d[p++] = 255;
      }
    }
    this.buf.getContext('2d').putImageData(this.img, 0, 0);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(this.buf, 0, 0, W, H);
  },
};

// ------------------------------------------------------------ Kaleidoscope
const kaleido = {
  name: 'Kaleidoscope',
  rot: 0,
  reset() { this.rot = 0; },
  draw(g, W, H, a) {
    fade(g, W, H, 0.06);
    const cx = W / 2, cy = H / 2;
    const R = Math.min(W, H) * 0.48;
    const slices = 10;
    this.rot += a.dt * (0.15 + a.mid * 0.8);
    g.globalCompositeOperation = 'lighter';
    g.lineWidth = Math.max(1, Math.min(W, H) * 0.0025);
    const n = a.wave.length;
    const step = 8;
    for (let s = 0; s < slices; s++) {
      g.save();
      g.translate(cx, cy);
      g.rotate(this.rot + (s / slices) * TAU);
      if (s % 2) g.scale(1, -1);       // mirror every other slice
      const hue = (a.t * 25 + s * (360 / slices)) % 360;
      g.strokeStyle = `hsla(${hue},100%,60%,0.5)`;
      g.beginPath();
      for (let i = 0; i < n; i += step) {
        const f = i / n;
        const sV = (a.wave[i] - 128) / 128;
        const x = f * R;
        const y = sV * R * 0.35 * (0.3 + f) + Math.sin(f * 9 + a.t * 2) * R * 0.04 * a.bass;
        i === 0 ? g.moveTo(x, y) : g.lineTo(x, y);
      }
      g.stroke();
      // pulsing jewels on the beat
      if (a.beat || a.bass > 0.75) {
        g.fillStyle = `hsla(${(hue + 180) % 360},100%,70%,0.6)`;
        g.beginPath();
        g.arc(R * (0.3 + Math.random() * 0.6), 0, R * 0.02 * (1 + a.bass * 2), 0, TAU);
        g.fill();
      }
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
  buf: null,
  reset() { this.buf = null; },
  draw(g, W, H, a) {
    if (!this.buf || this.buf.width !== W || this.buf.height !== H) {
      this.buf = document.createElement('canvas');
      this.buf.width = W; this.buf.height = H;
    }
    const b = this.buf.getContext('2d');
    b.clearRect(0, 0, W, H);
    b.drawImage(g.canvas, 0, 0);
    g.fillStyle = 'rgba(0,0,0,0.2)';
    g.fillRect(0, 0, W, H);
    g.save();
    g.translate(W / 2, H / 2);
    g.rotate(0.012 + a.mid * 0.05);
    const z = 1.02 + a.bass * 0.06;
    g.scale(z, z);
    g.globalAlpha = 0.88;
    g.drawImage(this.buf, -W / 2, -H / 2);
    g.restore();
    g.globalAlpha = 1;
    // fresh ring of waveform
    const R = Math.min(W, H) * 0.12;
    g.lineWidth = Math.max(2, Math.min(W, H) * 0.005);
    const n = a.wave.length;
    const segs = 24;
    const pt = (i) => {
      const sV = (a.wave[i % n] - 128) / 128;
      const ang = (i / n) * TAU + a.t * 0.5;
      const r = R + sV * R * 1.2;
      return [W / 2 + Math.cos(ang) * r, H / 2 + Math.sin(ang) * r];
    };
    // rainbow ring: each segment gets its own hue, so the feedback swirls colours together
    for (let sg = 0; sg < segs; sg++) {
      g.strokeStyle = `hsla(${(a.t * 90 + sg * (360 / segs)) % 360},100%,58%,0.95)`;
      g.beginPath();
      const from = Math.floor((sg / segs) * n), to = Math.floor(((sg + 1) / segs) * n);
      for (let i = from; i <= to; i += 8) {
        const [x, y] = pt(i);
        i === from ? g.moveTo(x, y) : g.lineTo(x, y);
      }
      g.stroke();
    }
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
const spiro = {
  name: 'Spirograph',
  phase: 0,
  reset() { this.phase = 0; },
  draw(g, W, H, a) {
    fade(g, W, H, 0.05);
    const cx = W / 2, cy = H / 2;
    const S = Math.min(W, H) * 0.42;
    this.phase += a.dt * (0.3 + a.mid);
    const R = 1, r = 0.38 + a.bass * 0.2, d = 0.6 + a.treble * 0.5;
    g.globalCompositeOperation = 'lighter';
    g.lineWidth = Math.max(1, Math.min(W, H) * 0.002);
    for (let layer = 0; layer < 2; layer++) {
      g.strokeStyle = `hsla(${(a.t * 35 + layer * 160) % 360},100%,62%,0.55)`;
      g.beginPath();
      const steps = 600;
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
// Spectrum history rolling toward you like a neon landscape.
const terrain = {
  name: 'Terrain',
  rows: [],
  acc: 0,
  reset() { this.rows = []; this.acc = 0; },
  draw(g, W, H, a) {
    g.fillStyle = '#05040a';
    g.fillRect(0, 0, W, H);
    const cols = 64, maxRows = 48;
    this.acc += a.dt;
    if (this.acc > 0.035 || !this.rows.length) {
      this.acc = 0;
      const row = new Float32Array(cols);
      for (let i = 0; i < cols; i++) {
        const half = Math.abs(i - cols / 2) / (cols / 2); // bass in the middle
        row[i] = band(a.freq, Math.floor(half * cols), cols, 0.6);
      }
      this.rows.unshift(row);
      if (this.rows.length > maxRows) this.rows.pop();
    }
    const horizon = H * 0.38;
    // sun on the horizon
    const sunR = Math.min(W, H) * 0.16;
    const sg = g.createLinearGradient(0, horizon - sunR, 0, horizon);
    sg.addColorStop(0, '#ffd36b'); sg.addColorStop(1, '#ff3fa4');
    g.fillStyle = sg;
    g.beginPath(); g.arc(W / 2, horizon, sunR * (1 + a.bass * 0.15), Math.PI, 0); g.fill();
    g.lineWidth = Math.max(1, H * 0.002);
    for (let rI = this.rows.length - 1; rI >= 0; rI--) {
      const row = this.rows[rI];
      const depth = rI / maxRows;               // 0 near, 1 far
      const p = 0.15 / (0.15 + depth * 2.2);    // 1 near .. ~0.06 far (perspective)
      const y0 = horizon + (H - horizon) * p;
      const spread = W * (0.22 + 0.9 * p);
      const lift = H * 0.3 * p;
      g.strokeStyle = `hsla(${(280 - depth * 120 + a.t * 10) % 360},100%,60%,${1 - depth * 0.85})`;
      g.fillStyle = '#05040a';
      g.beginPath();
      for (let i = 0; i < cols; i++) {
        const x = W / 2 + ((i / (cols - 1)) - 0.5) * spread * 2;
        const y = y0 - row[i] * lift;
        i === 0 ? g.moveTo(x, y) : g.lineTo(x, y);
      }
      g.lineTo(W / 2 + spread, H + 2); g.lineTo(W / 2 - spread, H + 2); g.closePath();
      g.fill();
      g.stroke();
    }
  },
};

// --------------------------------------------------------------------- Warp
const warp = {
  name: 'Warp',
  stars: [],
  reset() { this.stars = []; },
  draw(g, W, H, a) {
    fade(g, W, H, 0.35);
    if (!this.stars.length) {
      for (let i = 0; i < 700; i++) this.stars.push({ x: (Math.random() - 0.5) * 2, y: (Math.random() - 0.5) * 2, z: Math.random() });
    }
    const speed = (0.15 + a.bass * 1.6 + (a.beat ? 0.8 : 0)) * a.dt;
    const cx = W / 2, cy = H / 2, F = Math.min(W, H) * 0.5;
    g.lineCap = 'round';
    for (const s of this.stars) {
      const pz = s.z;
      s.z -= speed;
      if (s.z <= 0.01) { s.x = (Math.random() - 0.5) * 2; s.y = (Math.random() - 0.5) * 2; s.z = 1; continue; }
      const x1 = cx + (s.x / pz) * F, y1 = cy + (s.y / pz) * F;
      const x2 = cx + (s.x / s.z) * F, y2 = cy + (s.y / s.z) * F;
      const hue = (a.t * 30 + (Math.atan2(s.y, s.x) / TAU) * 360) % 360;
      g.strokeStyle = `hsla(${hue},90%,${60 + a.treble * 30}%,${1 - s.z})`;
      g.lineWidth = Math.max(1, (1 - s.z) * 3 * (Math.min(W, H) / 600));
      g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
    }
  },
};

// ------------------------------------------------------------------ Mandala
const mandala = {
  name: 'Mandala',
  draw(g, W, H, a) {
    fade(g, W, H, 0.2);
    const cx = W / 2, cy = H / 2;
    const maxR = Math.min(W, H) * 0.46;
    const rings = 7;
    g.globalCompositeOperation = 'lighter';
    for (let k = 0; k < rings; k++) {
      const v = band(a.freq, k + 1, rings + 1, 0.5);
      const petals = 6 + k * 3;
      const ringR = maxR * ((k + 1) / rings);
      const size = maxR / rings * (0.6 + v * 1.4);
      const rot = a.t * (k % 2 ? -0.25 : 0.25) * (1 + k * 0.15);
      const hue = (a.t * 25 + k * 45) % 360;
      g.fillStyle = `hsla(${hue},100%,${45 + v * 25}%,${0.18 + v * 0.4})`;
      g.strokeStyle = `hsla(${(hue + 40) % 360},100%,70%,${0.3 + v * 0.5})`;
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
};


// ------------------------------------------------------------------ Aurora
// Soft ribbons of light drifting across the sky, swelling with the music.
const aurora = {
  name: 'Aurora',
  draw(g, W, H, a) {
    fade(g, W, H, 0.22, '4,3,12');
    g.globalCompositeOperation = 'lighter';
    const bands = 5;
    for (let b = 0; b < bands; b++) {
      const v = band(a.freq, b * 3 + 2, bands * 3 + 2, 0.5);
      const hue = (150 + b * 35 + a.t * 8) % 360;
      const baseY = H * (0.25 + b * 0.1);
      const amp = H * (0.05 + v * 0.18);
      g.beginPath();
      for (let x = 0; x <= W; x += W / 80) {
        const y = baseY
          + Math.sin(x * 0.004 + a.t * (0.4 + b * 0.13) + b) * amp
          + Math.sin(x * 0.011 - a.t * 0.7) * amp * 0.35;
        x === 0 ? g.moveTo(x, y) : g.lineTo(x, y);
      }
      const grad = g.createLinearGradient(0, baseY - amp, 0, baseY + amp * 2.5);
      grad.addColorStop(0, `hsla(${hue},100%,60%,0)`);
      grad.addColorStop(0.3, `hsla(${hue},100%,60%,${0.04 + v * 0.14})`);
      grad.addColorStop(1, `hsla(${(hue + 40) % 360},100%,50%,0)`);
      g.lineTo(W, baseY + amp * 2.5); g.lineTo(0, baseY + amp * 2.5); g.closePath();
      g.fillStyle = grad;
      g.fill();
    }
    g.globalCompositeOperation = 'source-over';
  },
};

// --------------------------------------------------------------- Lava lamp
// Metaballs rendered at low resolution and smoothed up: gooey, glowing blobs.
const lava = {
  name: 'Lava Lamp',
  buf: null, img: null, w: 0, h: 0, balls: [],
  reset() { this.buf = null; this.balls = []; },
  draw(g, W, H, a) {
    const w = 120, h = Math.max(1, Math.round(120 * H / W));
    if (!this.buf || this.w !== w || this.h !== h) {
      this.buf = document.createElement('canvas');
      this.buf.width = w; this.buf.height = h;
      this.img = this.buf.getContext('2d').createImageData(w, h);
      this.w = w; this.h = h;
      this.balls = Array.from({ length: 7 }, (_, i) => ({
        x: Math.random() * w, y: Math.random() * h,
        vx: (Math.random() - 0.5) * 14, vy: (Math.random() - 0.5) * 14, r: 5 + Math.random() * 5, k: i,
      }));
    }
    const speed = 0.6 + a.bass * 2.5;
    for (const b of this.balls) {
      b.x += b.vx * a.dt * speed; b.y += b.vy * a.dt * speed;
      if (b.x < 0 || b.x > w) b.vx *= -1;
      if (b.y < 0 || b.y > h) b.vy *= -1;
      b.rr = b.r * (1 + band(a.freq, b.k + 1, 9, 0.4) * 0.9);
    }
    const d = this.img.data;
    const hue = a.t * 0.2;
    let p = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let f = 0;
        for (const b of this.balls) {
          const dx = x - b.x, dy = y - b.y;
          f += (b.rr * b.rr) / (dx * dx + dy * dy + 1);
        }
        const v = Math.min(1, Math.max(0, (f - 1) * 2.5));
        const c = hue + x / w * 1.5 + y / h;
        d[p++] = v * (Math.sin(c) * 0.5 + 0.5) * 255;
        d[p++] = v * (Math.sin(c + 2.1) * 0.5 + 0.5) * 255;
        d[p++] = v * (Math.sin(c + 4.2) * 0.5 + 0.5) * 255;
        d[p++] = 255;
      }
    }
    this.buf.getContext('2d').putImageData(this.img, 0, 0);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(this.buf, 0, 0, W, H);
  },
};

// ------------------------------------------------------------ Fractal tree
const tree = {
  name: 'Fractal Tree',
  draw(g, W, H, a) {
    fade(g, W, H, 0.25);
    const len = Math.min(W, H) * 0.22 * (1 + a.bass * 0.25);
    const spread = 0.35 + a.mid * 0.6 + Math.sin(a.t * 0.5) * 0.1;
    const sway = Math.sin(a.t * 0.8) * 0.15 + (a.treble - 0.2) * 0.2;
    g.lineCap = 'round';
    g.globalCompositeOperation = 'lighter';
    const branch = (x, y, ang, l, depth) => {
      if (depth > 9 || l < 2) return;
      const x2 = x + Math.cos(ang) * l, y2 = y + Math.sin(ang) * l;
      const v = band(a.freq, depth, 10, 0.5);
      g.strokeStyle = `hsla(${(a.t * 20 + depth * 28) % 360},100%,${45 + v * 30}%,${0.35 + v * 0.5})`;
      g.lineWidth = Math.max(1, (10 - depth) * Math.min(W, H) * 0.0012);
      g.beginPath(); g.moveTo(x, y); g.lineTo(x2, y2); g.stroke();
      const k = 0.68 + v * 0.08;
      branch(x2, y2, ang - spread + sway, l * k, depth + 1);
      branch(x2, y2, ang + spread + sway, l * k, depth + 1);
    };
    // mirrored trees growing from the bottom and the top
    branch(W / 2, H, -Math.PI / 2, len, 0);
    branch(W / 2, 0, Math.PI / 2, len * 0.6, 2);
    g.globalCompositeOperation = 'source-over';
  },
};

// --------------------------------------------------------------- Fireworks
const fireworks = {
  name: 'Fireworks',
  sparks: [],
  cool: 0,
  reset() { this.sparks = []; this.cool = 0; },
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
    if ((a.beat && this.cool <= 0) || (this.cool < -0.6 && a.level > 0.02)) { this.burst(W, H, a); this.cool = 0.18; }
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

// ----------------------------------------------------------------- Ripples
const ripples = {
  name: 'Ripples',
  rings: [],
  acc: 0,
  reset() { this.rings = []; this.acc = 0; },
  draw(g, W, H, a) {
    fade(g, W, H, 0.2, '3,6,14');
    this.acc += a.dt;
    if (a.beat || this.acc > 0.6) {
      this.acc = 0;
      const n = a.beat ? 2 : 1;
      for (let i = 0; i < n; i++) {
        this.rings.push({ x: W * (0.2 + Math.random() * 0.6), y: H * (0.2 + Math.random() * 0.6), r: 0,
          hue: (a.t * 30 + Math.random() * 90) % 360, life: 1, power: 0.5 + a.bass });
      }
    }
    g.globalCompositeOperation = 'lighter';
    const maxR = Math.hypot(W, H) * 0.5;
    const keep = [];
    for (const rg of this.rings) {
      rg.r += a.dt * maxR * 0.35 * rg.power;
      rg.life = 1 - rg.r / maxR;
      if (rg.life <= 0) continue;
      for (let k = 0; k < 3; k++) {
        const rr = rg.r - k * Math.min(W, H) * 0.025;
        if (rr <= 0) continue;
        g.strokeStyle = `hsla(${(rg.hue + k * 25) % 360},100%,62%,${rg.life * (0.9 - k * 0.2)})`;
        g.lineWidth = Math.max(1.5, Math.min(W, H) * 0.007 * rg.life);
        g.beginPath(); g.arc(rg.x, rg.y, rr, 0, TAU); g.stroke();
      }
      keep.push(rg);
    }
    this.rings = keep;
    g.globalCompositeOperation = 'source-over';
  },
};

// --------------------------------------------------------------- Hypercube
// A rotating 4D cube projected down to 2D, pulsing with the bass.
const hypercube = {
  name: 'Hypercube',
  ang: [0, 0, 0],
  verts: null,
  edges: null,
  reset() {
    this.ang = [0, 0, 0];
    this.verts = [];
    for (let i = 0; i < 16; i++) this.verts.push([i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1, i & 8 ? 1 : -1]);
    this.edges = [];
    for (let i = 0; i < 16; i++) for (let j = i + 1; j < 16; j++) {
      let diff = 0;
      for (let k = 0; k < 4; k++) if (this.verts[i][k] !== this.verts[j][k]) diff++;
      if (diff === 1) this.edges.push([i, j]);
    }
  },
  draw(g, W, H, a) {
    if (!this.verts) this.reset();
    fade(g, W, H, 0.22);
    this.ang[0] += a.dt * (0.3 + a.mid * 1.2);
    this.ang[1] += a.dt * (0.2 + a.bass * 1.0);
    this.ang[2] += a.dt * (0.15 + a.treble * 0.8);
    const rot = (p, i, j, t) => { const c = Math.cos(t), s = Math.sin(t); const x = p[i], y = p[j]; p[i] = x * c - y * s; p[j] = x * s + y * c; };
    const S = Math.min(W, H) * (0.17 + a.bass * 0.06);
    const pts = this.verts.map((v) => {
      const p = v.slice();
      rot(p, 0, 3, this.ang[0]); rot(p, 1, 2, this.ang[1]); rot(p, 0, 2, this.ang[2] * 0.7);
      const w4 = 1 / (2.6 - p[3]);              // 4D -> 3D
      const x = p[0] * w4, y = p[1] * w4, z = p[2] * w4;
      const w3 = 1 / (2.4 - z);                 // 3D -> 2D
      return [W / 2 + x * w3 * S * 2.4, H / 2 + y * w3 * S * 2.4, p[3]];
    });
    g.globalCompositeOperation = 'lighter';
    g.lineWidth = Math.max(1.5, Math.min(W, H) * 0.003);
    this.edges.forEach(([i, j], n) => {
      const hue = (a.t * 40 + n * 12) % 360;
      g.strokeStyle = `hsla(${hue},100%,${55 + a.level * 25}%,0.85)`;
      g.beginPath(); g.moveTo(pts[i][0], pts[i][1]); g.lineTo(pts[j][0], pts[j][1]); g.stroke();
    });
    for (const p of pts) {
      g.fillStyle = `hsla(${(a.t * 40 + 180) % 360},100%,75%,0.9)`;
      g.beginPath(); g.arc(p[0], p[1], 3 + a.bass * 6, 0, TAU); g.fill();
    }
    g.globalCompositeOperation = 'source-over';
  },
};


// ------------------------------------------------ Low-res pixel effects
// Shared helper: compute colours per pixel at low resolution, then smooth-scale
// to the screen. Cheap enough for 60 fps and gives that dreamy, liquid look.
function pixelEffect(state, g, W, H, res, shade) {
  const w = res, h = Math.max(1, Math.round(res * H / W));
  if (!state.buf || state.w !== w || state.h !== h) {
    state.buf = document.createElement('canvas');
    state.buf.width = w; state.buf.height = h;
    state.img = state.buf.getContext('2d').createImageData(w, h);
    state.w = w; state.h = h;
  }
  const d = state.img.data;
  const rgb = [0, 0, 0];
  let p = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      shade((x - w / 2) / h, (y - h / 2) / h, rgb);   // centred, aspect-correct coords
      d[p++] = rgb[0]; d[p++] = rgb[1]; d[p++] = rgb[2]; d[p++] = 255;
    }
  }
  state.buf.getContext('2d').putImageData(state.img, 0, 0);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(state.buf, 0, 0, W, H);
}
const pal = (c, out, bright = 1) => {
  out[0] = Math.min(255, (Math.sin(c) * 0.5 + 0.5) * 255 * bright);
  out[1] = Math.min(255, (Math.sin(c + 2.094) * 0.5 + 0.5) * 255 * bright);
  out[2] = Math.min(255, (Math.sin(c + 4.188) * 0.5 + 0.5) * 255 * bright);
};

// -------------------------------------------------------------- Acid tunnel
// Classic demoscene tunnel: the screen is wrapped onto an endless tube.
const acid = {
  name: 'Acid Tunnel',
  z: 0, spin: 0,
  reset() { this.buf = null; this.z = 0; this.spin = 0; },
  draw(g, W, H, a) {
    this.z += a.dt * (0.8 + a.bass * 3);
    this.spin += a.dt * (0.2 + a.mid * 0.8);
    const z = this.z, spin = this.spin, t = a.t, bright = 0.7 + a.level * 0.6;
    const wob = 0.15 + a.treble * 0.4;
    pixelEffect(this, g, W, H, 170, (x, y, out) => {
      const r = Math.hypot(x, y) + 1e-3;
      const ang = Math.atan2(y, x) / Math.PI;           // -1..1
      const u = ang * 3 + spin;
      const v = 0.35 / r + z;
      const c = Math.sin(u * Math.PI * 2) + Math.sin(v * 6 + Math.sin(u * 4 + t) * wob * 4) + t * 0.3;
      pal(c * 1.6 + v * 0.5, out, bright * Math.min(1, r * 3));
    });
  },
};

// ------------------------------------------------------------- Julia dream
// An animated Julia-set fractal whose shape drifts with the music.
const julia = {
  name: 'Julia Dream',
  ph: 2.2,
  reset() { this.buf = null; this.ph = 2.2; },
  draw(g, W, H, a) {
    this.ph += a.dt * (0.08 + a.mid * 0.3);
    // c rides just inside the edge of the Mandelbrot cardioid, where Julia sets
    // turn into spirals, seahorses and tendrils
    const th = this.ph, k = 1.0 - 0.02 + a.bass * 0.03;
    const cr = k * (Math.cos(th) / 2 - Math.cos(2 * th) / 4);
    const ci = k * (Math.sin(th) / 2 - Math.sin(2 * th) / 4);
    const zoom = 1.55 - a.bass * 0.25;
    const hue = a.t * 0.5;
    const maxIt = 44;
    pixelEffect(this, g, W, H, 190, (x, y, out) => {
      let zr = x * zoom, zi = y * zoom, i = 0;
      while (i < maxIt && zr * zr + zi * zi < 4) {
        const nzr = zr * zr - zi * zi + cr;
        zi = 2 * zr * zi + ci; zr = nzr; i++;
      }
      if (i === maxIt) { pal(hue + 3 + (zr * zr + zi * zi) * 2, out, 0.35); return; }
      const sm = i + 1 - Math.log2(Math.log2(zr * zr + zi * zi + 1e-9) + 1e-9);
      pal(sm * 0.55 + hue, out, Math.min(1.25, 0.35 + sm * 0.09));
    });
  },
};

// -------------------------------------------------------------- Prism
// Plasma folded into a six-way kaleidoscope.
const prism = {
  name: 'Prism',
  ph: 0, rot: 0,
  reset() { this.buf = null; this.ph = 0; this.rot = 0; },
  draw(g, W, H, a) {
    this.ph += a.dt * (0.5 + a.bass * 2);
    this.rot += a.dt * (0.1 + a.mid * 0.5);
    const ph = this.ph, rot = this.rot, slices = 6, seg = TAU / slices;
    const k = 6 + a.treble * 8, bright = 0.65 + a.level * 0.7;
    pixelEffect(this, g, W, H, 170, (x, y, out) => {
      const r = Math.hypot(x, y);
      let ang = Math.atan2(y, x) + rot;
      ang = ((ang % seg) + seg) % seg;
      if (ang > seg / 2) ang = seg - ang;               // mirror inside each slice
      const fx = Math.cos(ang) * r, fy = Math.sin(ang) * r;
      const v = Math.sin(fx * k + ph) + Math.sin((fy * k - ph) * 1.3) + Math.sin((fx + fy) * k * 0.7 + ph * 0.6)
        + Math.sin(r * k * 1.5 - ph * 2);
      pal(v * 1.2 + ph * 0.3, out, bright);
    });
  },
};

window.VISUALIZERS = [spectrum, swirl, tunnel, particles, plasma, kaleido, vortex, sun, spiro, terrain, warp, mandala,
  aurora, lava, tree, fireworks, ripples, hypercube, acid, julia, prism];

/**
 * Turns raw analyser data into the snapshot each visualizer gets,
 * including smoothed band energies and a simple beat detector.
 */
window.createAudioSnapshot = function createAudioSnapshot() {
  const snap = { freq: null, wave: null, bass: 0, mid: 0, treble: 0, level: 0, beat: false, t: 0, dt: 0 };
  let bassAvg = 0;
  let lastBeat = 0;
  const avg = (arr, from, to) => {
    let s = 0;
    for (let i = from; i < to; i++) s += arr[i];
    return s / Math.max(1, to - from) / 255;
  };
  return function update(analyser, t, dt) {
    if (!snap.freq || snap.freq.length !== analyser.frequencyBinCount) {
      snap.freq = new Uint8Array(analyser.frequencyBinCount);
      snap.wave = new Uint8Array(analyser.fftSize);
    }
    analyser.getByteFrequencyData(snap.freq);
    analyser.getByteTimeDomainData(snap.wave);
    const n = snap.freq.length;            // 1024 bins ≈ 21.5 Hz each at 44.1 kHz
    const bass = avg(snap.freq, 1, Math.max(2, Math.round(n * 0.012)));       // ~20–250 Hz
    const mid = avg(snap.freq, Math.round(n * 0.012), Math.round(n * 0.18));  // ~250 Hz–4 kHz
    const treble = avg(snap.freq, Math.round(n * 0.18), Math.round(n * 0.7)); // ~4–15 kHz
    snap.bass = lerp(snap.bass, bass, 0.5);
    snap.mid = lerp(snap.mid, mid, 0.4);
    snap.treble = lerp(snap.treble, Math.min(1, treble * 1.8), 0.4);
    snap.level = (snap.bass + snap.mid + snap.treble) / 3;
    bassAvg = lerp(bassAvg, bass, 0.05);
    snap.beat = bass > 0.35 && bass > bassAvg * 1.25 && t - lastBeat > 0.25;
    if (snap.beat) lastBeat = t;
    snap.t = t;
    snap.dt = Math.min(0.05, dt);
    return snap;
  };
};
