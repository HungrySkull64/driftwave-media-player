// Where a link comes from: the site's name beside the song, with tiny bars that
// move with the sound. Click it to open the page in your browser.
'use strict';
// Classic script: shares the global scope with the other files in src/app (loaded in order by index.html).
const SITE_NAMES = {
  'soundcloud.com': 'SoundCloud', 'bandcamp.com': 'Bandcamp', 'youtube.com': 'YouTube', 'youtu.be': 'YouTube',
  'twitch.tv': 'Twitch', 'kick.com': 'Kick', 'tiktok.com': 'TikTok', 'vimeo.com': 'Vimeo', 'dailymotion.com': 'Dailymotion',
  'mixcloud.com': 'Mixcloud', 'audiomack.com': 'Audiomack', 'archive.org': 'Internet Archive', 'instagram.com': 'Instagram',
  'facebook.com': 'Facebook', 'x.com': 'X', 'twitter.com': 'X', 'reddit.com': 'Reddit', 'rumble.com': 'Rumble',
};
/** What to call the site a link is from: its own name, or its address. */
function siteName(link) {
  let host;
  try {
    const u = new URL(link);
    if (!/^https?:$/.test(u.protocol)) return null;
    host = u.hostname.toLowerCase();
  } catch { return null; }
  const known = Object.keys(SITE_NAMES).find((h) => host === h || host.endsWith(`.${h}`));
  return known ? SITE_NAMES[known] : host.replace(/^www\./, '');
}

let srcTag = null, srcG = null, srcEar = null, srcEarOf = null, srcBins = null;
let srcLast = 0, srcRested = false;
const srcLevels = new Float32Array(5);
/** Show, change or hide the tag for what's playing now. */
function showSource() {
  srcTag ??= $('srcTag');
  const t = pcOn ? null : tracks[current];
  const name = t?.stream && t.pageUrl ? siteName(t.pageUrl) : null;
  srcTag.classList.toggle('hidden', !name);
  if (!name) return;
  $('srcName').textContent = name;
  // Only Bandcamp offers its mark for this; the other sites are named in plain text.
  $('srcMark').classList.toggle('hidden', name !== 'Bandcamp');
  srcTag.title = `Open this on ${name}`;
  srcRested = false;
}
/** Called with every frame: about 30 drawings a second, none once paused. */
function drawSource(now) {
  if (!srcTag || srcTag.classList.contains('hidden') || now - srcLast < 30) return;
  const playing = !!analyser && !audio.paused;
  if (!playing && srcRested) return;
  srcLast = now;
  if (playing && srcEarOf !== analyser) {
    // An ear of its own, so the big visuals hear exactly what they did before.
    srcEar = ctx.createAnalyser();
    srcEar.fftSize = 512;
    srcEar.smoothingTimeConstant = 0.6;
    analyser.connect(srcEar);
    srcEarOf = analyser;
    srcBins = new Uint8Array(srcEar.frequencyBinCount);
  }
  if (playing) srcEar.getByteFrequencyData(srcBins);
  const c = $('srcViz'), W = c.width, H = c.height, n = srcLevels.length, bw = 4, gap = (W - n * bw) / (n - 1);
  srcG ??= c.getContext('2d');
  srcG.clearRect(0, 0, W, H);
  let moving = false;
  for (let i = 0; i < n; i++) {
    let v = 0;
    if (playing) {
      const from = [1, 3, 7, 15, 32][i], to = [3, 7, 15, 32, 72][i];
      for (let k = from; k < to; k++) v += srcBins[k];
      v = Math.min(1, Math.max(0, (v / (to - from) / 255 - [0.5, 0.45, 0.35, 0.25, 0.15][i]) * 1.9)); // bass is always the loudest
    }
    srcLevels[i] += (v - srcLevels[i]) * (v > srcLevels[i] ? 0.6 : 0.2);
    if (srcLevels[i] > 0.01) moving = true;
    const h = bw + srcLevels[i] * (H - bw);
    srcG.fillStyle = i % 2 ? '#3ee6c8' : '#8b7cff';
    srcG.beginPath();
    srcG.roundRect(i * (bw + gap), (H - h) / 2, bw, h, bw / 2);
    srcG.fill();
  }
  srcRested = !playing && !moving;
}

if (typeof document !== 'undefined') {
  $('srcTag').addEventListener('click', () => {
    $('srcTag').blur();
    const t = tracks[current];
    if (t?.pageUrl) window.driftwave.openPage(t.pageUrl);
  });
}

// For the tests (in the window, `module` doesn't exist and this does nothing).
if (typeof module !== 'undefined') module.exports = { siteName }; // eslint-disable-line no-undef
