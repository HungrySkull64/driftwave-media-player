'use strict';

/*
 * Driftwave Media Player visualizers.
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
    const r0 = Math.min(W, H) * 0.008;
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * TAU;
      const speed = (0.5 + Math.random()) * (60 + a.level * 420 + a.pulse * 380);
      this.list.push({
        // born on a small ring instead of one point, so the middle stays calm
        x: W / 2 + Math.cos(ang) * r0, y: H / 2 + Math.sin(ang) * r0,
        vx: Math.cos(ang) * speed, vy: Math.sin(ang) * speed,
        life: 1, hue: (a.t * 50 + Math.random() * 60) % 360,
        size: 1 + Math.random() * 2.5,
      });
    }
  },
  draw(g, W, H, a) {
    fade(g, W, H, 0.18);
    const scale = Math.min(W, H) / 600;
    this.spawn(W, H, a, Math.floor(1 + a.nm * 6 + a.level * 4 + (a.kick ? 110 : 0) + (a.beat && !a.kick ? 40 : 0)));
    g.globalCompositeOperation = 'lighter';
    const boost = 1 + a.treble * 1.5 + a.pulse * 1.5;
    const cx = W / 2, cy = H / 2, calm = Math.min(W, H) * 0.05;
    const next = [];
    for (const p of this.list) {
      p.x += p.vx * a.dt * scale * boost;
      p.y += p.vy * a.dt * scale * boost;
      p.vx *= 1.01; p.vy *= 1.01;
      p.life -= a.dt * 0.45;
      if (p.life <= 0 || p.x < -20 || p.x > W + 20 || p.y < -20 || p.y > H + 20) continue;
      // fade in as they leave the centre, and grow with distance
      const d = Math.min(1, Math.hypot(p.x - cx, p.y - cy) / calm);
      g.fillStyle = `hsla(${p.hue},100%,${60 + a.pulse * 12}%,${p.life * (0.3 + 0.7 * d)})`;
      g.beginPath();
      g.arc(p.x, p.y, p.size * scale * (0.6 + 0.6 * d) * (1 + a.nb * 0.8 + a.pulse * 0.6), 0, TAU);
      g.fill();
      next.push(p);
    }
    this.list = next.length > 4000 ? next.slice(-4000) : next;
    g.globalCompositeOperation = 'source-over';
  },
};


// ------------------------------------------------------------ Kaleidoscope
// Mirrored slices of the (smoothed) spectrum. Turns slowly; the beat makes it bloom.
const kaleido = {
  name: 'Kaleidoscope',
  rot: 0, curve: null, hot: 0,
  reset() { this.rot = 0; this.curve = null; this.hot = 0; },
  draw(g, W, H, a) {
    fade(g, W, H, 0.1);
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
      const hue = (a.t * 12 + s * 8 + (s % 2) * 150) % 360;
      for (let layer = 0; layer < 2; layer++) {
        g.strokeStyle = `hsla(${(hue + layer * 60) % 360},100%,${55 + a.pulse * 15}%,${0.35 + a.level * 0.3})`;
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
        g.strokeStyle = `hsla(${(hue + 120) % 360},100%,62%,${Math.min(0.8, hot)})`;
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
      g.fillStyle = `hsla(${(hue + 180) % 360},100%,65%,${0.25 + a.pulse * 0.6})`;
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
    g.rotate(0.004 + a.mid * 0.016); // slower spin than before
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
      // swing with the sound, but never cross into the very centre
      const r = Math.max(R * 0.38, R + sV * R * 1.2);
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
  rows: [], acc: 0, live: null,
  reset() { this.rows = []; this.acc = 0; this.live = null; },
  draw(g, W, H, a) {
    const cols = 48, maxRows = 34, every = 0.07;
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
      const ys = (i) => y0 - row[i] * lift;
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
// Deep, saturated petals. Never washes out to white.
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
      const size = maxR / rings * (0.6 + v * (0.7 + k * 0.12));
      const rot = a.t * (k % 2 ? -0.25 : 0.25) * (1 + k * 0.15);
      const hue = (a.t * 25 + k * 45) % 360;
      // the inner rings' petals pile on top of each other, so they get less
      // light each; that keeps the centre colourful instead of blown-out white
      const dim = 0.3 + 0.7 * (k / (rings - 1));
      g.fillStyle = `hsla(${hue},100%,${42 + v * 15}%,${(0.18 + v * 0.4) * dim})`;
      g.strokeStyle = `hsla(${(hue + 40) % 360},100%,65%,${(0.3 + v * 0.5) * dim})`;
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

// ------------------------------------------------------------------- Tesla
// Two glowing orbs chase each other through smoky, swirling colour. Every
// move leaves trails that twist and melt behind them; electricity jumps
// between them as the music builds, and each kick cracks a big bolt.
const tesla = {
  name: 'Tesla',
  buf: null, tmp: null, bw: 0, bh: 0, ph: 0, crack: 0, prev: null,
  reset() { this.buf = null; this.ph = Math.random() * 50; this.crack = 0; this.prev = null; },
  bolt(g, x1, y1, x2, y2, rough, depth) {
    let segs = [[x1, y1], [x2, y2]];
    let off = Math.hypot(x2 - x1, y2 - y1) * rough;
    for (let d = 0; d < depth; d++) {
      const next = [segs[0]];
      for (let i = 1; i < segs.length; i++) {
        const [ax, ay] = segs[i - 1], [bx, by] = segs[i];
        const nx = -(by - ay), ny = bx - ax, nl = Math.hypot(nx, ny) || 1;
        const k = (Math.random() - 0.5) * off;
        next.push([(ax + bx) / 2 + nx / nl * k, (ay + by) / 2 + ny / nl * k], segs[i]);
      }
      segs = next; off *= 0.55;
    }
    g.beginPath();
    g.moveTo(segs[0][0], segs[0][1]);
    for (let i = 1; i < segs.length; i++) g.lineTo(segs[i][0], segs[i][1]);
  },
  draw(g, W, H, a) {
    const bw = 400, bh = Math.max(1, Math.round(bw * H / W)), sx = W / bw;
    if (!this.buf || this.bw !== bw || this.bh !== bh) {
      this.buf = document.createElement('canvas'); this.buf.width = bw; this.buf.height = bh;
      this.tmp = document.createElement('canvas'); this.tmp.width = bw; this.tmp.height = bh;
      this.bw = bw; this.bh = bh; this.prev = null;
    }
    this.ph += a.dt * (0.45 + a.nm * 0.5 + a.pulse * 0.6);
    const ph = this.ph;
    // the orbs dance on slow, looping paths and swing apart with the bass
    const spread = 0.26 + a.nb * 0.08;
    const cx = bw / 2 + Math.sin(ph * 0.23) * bw * 0.08, cy = bh / 2 + Math.cos(ph * 0.31) * bh * 0.06;
    const ang = ph * 0.9;
    const o = [
      [cx + Math.cos(ang) * bw * spread, cy + Math.sin(ang * 1.3) * bh * spread * 1.1],
      [cx - Math.cos(ang) * bw * spread, cy - Math.sin(ang * 1.3) * bh * spread * 1.1],
    ];
    const hues = [(ph * 25 + 170) % 360, (ph * 25 + 290) % 360];
    // smoke: last frame swirled, zoomed and melted a little
    const c = this.buf.getContext('2d'), tc = this.tmp.getContext('2d');
    tc.globalCompositeOperation = 'copy';
    tc.drawImage(this.buf, 0, 0);
    c.globalCompositeOperation = 'source-over';
    c.fillStyle = '#020108';
    c.fillRect(0, 0, bw, bh);
    c.save();
    c.translate(bw / 2, bh / 2);
    c.rotate(Math.sin(ph * 0.17) * (0.012 + a.nm * 0.02));
    const z = 1.006 + a.nb * 0.012 + a.pulse * 0.015;
    c.scale(z, z);
    c.drawImage(this.tmp, -bw / 2, -bh / 2 + Math.sin(ph * 0.5) * 0.6);
    c.restore();
    c.fillStyle = 'rgba(2,1,8,0.018)'; // slow fade: trails linger
    c.fillRect(0, 0, bw, bh);
    // each orb paints a thick streak from where it was to where it is
    c.lineCap = 'round';
    for (let k = 0; k < 2; k++) {
      const p0 = this.prev ? this.prev[k] : o[k];
      c.strokeStyle = `hsla(${hues[k]},100%,55%,${0.65 + a.level * 0.35})`;
      c.lineWidth = bw * (0.03 + a.nb * 0.035 + a.pulse * 0.02);
      c.beginPath(); c.moveTo(p0[0], p0[1]); c.lineTo(o[k][0], o[k][1]); c.stroke();
    }
    // the music itself, as a shimmering ribbon strung between the orbs
    const n = a.wave.length;
    c.strokeStyle = `hsla(${(hues[0] + 60) % 360},100%,65%,${0.25 + a.level * 0.4})`;
    c.lineWidth = 1.5;
    c.beginPath();
    for (let i = 0; i <= 64; i++) {
      const f = i / 64, sV = (a.wave[(f * (n - 1)) | 0] - 128) / 128;
      const x = lerp(o[0][0], o[1][0], f), y = lerp(o[0][1], o[1][1], f) + sV * bh * 0.18 * Math.sin(f * Math.PI);
      i ? c.lineTo(x, y) : c.moveTo(x, y);
    }
    c.stroke();
    this.prev = o;
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(this.buf, 0, 0, W, H);
    // crisp orbs and electricity on top, at full resolution
    const m = Math.min(W, H);
    const orbR = m * (0.035 + a.nb * 0.025 + a.pulse * 0.02);
    const O = o.map(([x, y]) => [x * sx, y * sx]);
    g.globalCompositeOperation = 'lighter';
    O.forEach(([x, y], k) => {
      const gl = g.createRadialGradient(x, y, 0, x, y, orbR * 4);
      gl.addColorStop(0, `hsla(${hues[k]},100%,92%,1)`);
      gl.addColorStop(0.2, `hsla(${hues[k]},100%,62%,0.75)`);
      gl.addColorStop(1, `hsla(${hues[k]},100%,50%,0)`);
      g.fillStyle = gl; g.fillRect(x - orbR * 4, y - orbR * 4, orbR * 8, orbR * 8);
    });
    this.crack = Math.max(this.crack * 0.85, a.kick ? 1 : 0);
    const bolts = Math.round(a.nm * 2 + a.level * 2 + this.crack * 3);
    g.lineJoin = 'round';
    for (let b = 0; b < bolts; b++) {
      const hue = hues[b % 2];
      this.bolt(g, O[0][0], O[0][1], O[1][0], O[1][1], 0.1 + a.nt * 0.12 + this.crack * 0.08, 7);
      g.strokeStyle = `hsla(${hue},100%,70%,${0.1 + this.crack * 0.15})`;
      g.lineWidth = m * (0.01 + this.crack * 0.01);
      g.stroke();
      g.strokeStyle = `hsla(${hue},60%,92%,${0.45 + this.crack * 0.45})`;
      g.lineWidth = Math.max(1, m * 0.002);
      g.stroke();
    }
    g.globalCompositeOperation = 'source-over';
  },
};

// -------------------------------------------------------------------- Halo
// Neon rings of sound in 3D: each ring is a moment of music, rippling outward
// from the centre and tilting slowly in space.
const halo = {
  name: 'Halo',
  rings: [], acc: 0, cur: null,
  reset() { this.rings = []; this.acc = 0; this.cur = null; },
  draw(g, W, H, a) {
    fade(g, W, H, 0.35);
    const pts = 72, maxRings = 18, every = 0.08;
    if (!this.cur) this.cur = new Float32Array(pts);
    for (let i = 0; i < pts; i++) {
      const half = i < pts / 2 ? i : pts - 1 - i; // mirrored so the ring closes smoothly
      this.cur[i] = lerp(this.cur[i], band(a.freq, half, pts / 2, 0.6), 0.14);
    }
    // soften neighbouring points so each ring is a smooth wave, not spikes
    const sm = Float32Array.from(this.cur);
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < pts; i++) sm[i] = (sm[(i + pts - 1) % pts] + sm[i] * 2 + sm[(i + 1) % pts]) / 4;
    }
    this.acc += a.dt;
    if (this.acc >= every) { this.acc %= every; this.rings.unshift(sm); if (this.rings.length > maxRings) this.rings.pop(); }
    const m = Math.min(W, H);
    const cx = W / 2, cy = H * 0.52;
    const tilt = 0.42 + Math.sin(a.t * 0.15) * 0.08;
    const spin = a.t * 0.15;
    const ct = Math.cos(tilt), st = Math.sin(tilt);
    const F = m * 1.4;
    g.globalCompositeOperation = 'lighter';
    g.lineJoin = 'round';
    const grow = this.acc / every;
    for (let k = this.rings.length - 1; k >= 0; k--) {
      const ring = this.rings[k];
      const age = (k + grow) / maxRings;              // 0 new .. 1 old
      const R = m * (0.1 + age * 0.75) * (1 + a.pulse * 0.025 * (1 - age));
      const amp = m * (0.2 + a.nb * 0.08) * (1 - age * 0.5);
      g.lineWidth = Math.max(1, m * (0.0022 + a.pulse * 0.002) * (1 - age * 0.6) + (k === 0 ? a.pulse * 2 : 0));
      // draw in a few coloured arcs so the ring is a rainbow
      const arcs = 6;
      for (let s = 0; s < arcs; s++) {
        const hue = (s * 60 + a.t * 20 + age * 90) % 360;
        g.strokeStyle = `hsla(${hue},100%,${48 + a.nm * 14 + a.pulse * 14}%,${(1 - age) * (0.55 + a.level * 0.45)})`;
        g.beginPath();
        for (let j = 0; j <= pts / arcs; j++) {
          const i = (s * (pts / arcs) + j) % pts;
          const th = (i / pts) * TAU + spin;
          const x = Math.cos(th) * R, z0 = Math.sin(th) * R;
          const y = -ring[i] * amp;
          // tilt toward the viewer, then perspective
          const yy = y * ct - z0 * st, zz = y * st + z0 * ct;
          const sc = F / (F + zz);
          const px = cx + x * sc, py = cy + yy * sc;
          j === 0 ? g.moveTo(px, py) : g.lineTo(px, py);
        }
        g.stroke();
      }
    }
    g.globalCompositeOperation = 'source-over';
  },
};

// ----------------------------------------------------------- Kaleido grid
// The whole screen as a mirrored kaleidoscope: one tile is painted from the
// music, then mirrored edge to edge. Breathes in and out with the beat.
const kgrid = {
  name: 'Kaleido Grid',
  tile: null, size: 0, rot: 0, zoom: 1,
  reset() { this.tile = null; this.rot = 0; this.zoom = 1; this.drift = Math.random() * 100; },
  draw(g, W, H, a) {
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
    c.rotate(0.006 + a.nm * 0.01);
    const fz = 1.015 + a.pulse * 0.03;
    c.scale(fz, fz);
    c.drawImage(this.tile, -T / 2, -T / 2);
    c.restore();
    c.fillStyle = 'rgba(4,3,12,0.12)';
    c.fillRect(0, 0, T, T);
    c.globalCompositeOperation = 'lighter';
    c.lineCap = 'round';
    const hue = a.t * 15;
    // silky curves through the tile, one per part of the spectrum
    for (let i = 0; i < 5; i++) {
      const v = band(a.freq, i * 3 + 1, 15, 0.6);
      const ph = a.t * (0.3 + i * 0.07) + i * 1.7;
      const pts = [];
      for (let k = 0; k < 4; k++) {
        const q = ph * (k % 2 ? -1 : 1) + k * 1.9;
        pts.push([T / 2 + Math.cos(q) * T * (0.38 + 0.2 * v), T / 2 + Math.sin(q * 1.3) * T * (0.38 + 0.2 * v)]);
      }
      c.strokeStyle = `hsla(${(hue + i * 60) % 360},100%,${45 + v * 20}%,${0.18 + v * 0.45})`;
      c.lineWidth = T * (0.008 + v * 0.03 + a.pulse * 0.01);
      c.beginPath();
      c.moveTo(pts[0][0], pts[0][1]);
      c.bezierCurveTo(pts[1][0], pts[1][1], pts[2][0], pts[2][1], pts[3][0], pts[3][1]);
      c.stroke();
    }
    // the waveform as a ring in the middle of the tile
    c.strokeStyle = `hsla(${(hue + 180) % 360},100%,65%,${0.25 + a.level * 0.4})`;
    c.lineWidth = Math.max(1, T * 0.006);
    c.beginPath();
    const n = a.wave.length;
    for (let i = 0; i <= 64; i++) {
      const sV = (a.wave[(i % 64) * (n / 64) | 0] - 128) / 128;
      const th = (i / 64) * TAU, r = T * (0.1 + a.nb * 0.06) * (1 + sV * 0.5);
      const x = T / 2 + Math.cos(th) * r, y = T / 2 + Math.sin(th) * r;
      i ? c.lineTo(x, y) : c.moveTo(x, y);
    }
    c.stroke();
    c.globalCompositeOperation = 'source-over';
    // mirror the tile across the screen
    this.rot += a.dt * (0.02 + a.nm * 0.05);
    this.zoom = lerp(this.zoom, 1 + a.pulse * 0.08 + a.nb * 0.05, 0.15);
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    g.save();
    // wander: drift across the pattern, turn and zoom on slow, uneven waves
    this.drift = (this.drift || 0) + a.dt * (0.6 + a.nm * 1.2 + a.pulse * 1.5);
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
  buf: null, tmp: null, bw: 0, bh: 0, ph: 0, twist: 1,
  reset() { this.buf = null; this.ph = Math.random() * 100; },
  draw(g, W, H, a) {
    const bw = 360, bh = Math.max(1, Math.round(bw * H / W));
    if (!this.buf || this.bw !== bw || this.bh !== bh) {
      this.buf = document.createElement('canvas'); this.buf.width = bw; this.buf.height = bh;
      this.tmp = document.createElement('canvas'); this.tmp.width = bw; this.tmp.height = bh;
      this.bw = bw; this.bh = bh;
    }
    const c = this.buf.getContext('2d'), tc = this.tmp.getContext('2d');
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
        const hue = (ph * 40 + f * 220 + k * 120) % 360;
        c.fillStyle = `hsla(${hue},100%,${50 + v * 10}%,${0.25 + v * 0.5})`;
        c.beginPath(); c.arc(x, y, m * (0.008 + v * 0.03), 0, TAU); c.fill();
      }
    }
    // the waveform as a shimmering loop
    c.strokeStyle = `hsla(${(ph * 60 + 180) % 360},100%,60%,${0.25 + a.level * 0.5})`;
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
      gr.addColorStop(0, `hsla(${Math.random() * 360},100%,55%,0.7)`);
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

// -------------------------------------------------------------------- Melt
// Colour drips and melts down the screen, wobbling like heat haze. The music
// splashes fresh paint in at the top; kicks make big splashes.
const melt = {
  name: 'Melt',
  buf: null,
  reset() { this.buf = null; },
  draw(g, W, H, a) {
    if (!this.buf || this.buf.width !== W || this.buf.height !== H) {
      this.buf = document.createElement('canvas');
      this.buf.width = W; this.buf.height = H;
      g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    }
    const b = this.buf.getContext('2d');
    b.clearRect(0, 0, W, H);
    b.drawImage(g.canvas, 0, 0);
    g.fillStyle = 'rgba(0,0,0,0.06)';
    g.fillRect(0, 0, W, H);
    // redraw the last frame in strips: each slides down a little and sways
    const step = Math.max(3, Math.round(H / 180));
    const sway = W * (0.003 + a.nb * 0.006 + a.pulse * 0.006);
    const drop = H * (0.003 + a.nm * 0.004);
    g.globalAlpha = 0.94;
    for (let y = 0; y < H; y += step) {
      const dx = Math.sin(y * 0.012 + a.t * 1.7) * sway + Math.sin(y * 0.031 - a.t * 2.3) * sway * 0.5;
      g.drawImage(this.buf, 0, y, W, step, dx, y + drop, W, step);
    }
    g.globalAlpha = 1;
    // fresh paint along the top, one blob per part of the spectrum
    g.globalCompositeOperation = 'lighter';
    const n = 16, m = Math.min(W, H);
    for (let i = 0; i < n; i++) {
      const v = band(a.freq, i, n, 0.6);
      if (v < 0.08) continue;
      const x = W * ((i + 0.5) / n) + Math.sin(a.t + i) * W * 0.02;
      const y = H * (0.12 + 0.05 * Math.sin(a.t * 0.8 + i * 1.7));
      const r = m * (0.01 + v * 0.05 + a.pulse * 0.04);
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, `hsla(${(i * 22 + a.t * 25) % 360},100%,60%,${0.35 + v * 0.4})`);
      gr.addColorStop(1, 'hsla(0,0%,0%,0)');
      g.fillStyle = gr;
      g.fillRect(x - r, y - r, r * 2, r * 2);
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

window.VISUALIZERS = [spectrum, swirl, tunnel, particles, kaleido, kgrid, vortex, sun, spiro, terrain, warp,
  mandala, aurora, fireworks, tesla, halo, nebula, ribbons, melt, liquid, milkdrop];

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
