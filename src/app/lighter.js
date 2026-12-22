// Lighter visuals: drawing them with less detail, and offering to when they strain the computer.
// Classic script: shares the global scope with the other files in src/app (loaded in order by index.html).
'use strict';

// ---------- Lighter visuals ----------
// Off unless you turn it on (⚙ › Visuals, or the card below). On, visuals are
// drawn on a smaller canvas that's stretched to fit, at 60 pictures a second at
// most, and at 30 if that still isn't enough.
let lightOn = localStorage.getItem('lightVis') === 'on';
let lightSlow = false;
const LIGHT_SCALE = 0.6, LIGHT_MOST = 1280, LIGHT_LEAST = 640; // the longer side, in pixels
/** How much smaller to draw than the area on screen (sizes in CSS pixels). */
function lightScale(w, h) {
  if (!lightOn) return 1;
  const long = Math.max(w, h) * (window.devicePixelRatio || 1);
  return Math.min(1, Math.max(LIGHT_LEAST / long, Math.min(LIGHT_SCALE, LIGHT_MOST / long)));
}
/** The least time between two drawn frames, in ms (a little short, so frames aren't missed by a hair). */
const lightGap = () => (lightOn ? 1000 / (lightSlow ? 30 : 60) - 4 : 0);
function setLight(on) {
  lightOn = on;
  lightSlow = false;
  localStorage.setItem('lightVis', on ? 'on' : 'off');
  renderSeg($('lightSeg'), on ? 'on' : 'off');
  hideLightCard();
  strain.restart();
  resizeCanvas();
}

// ---------- The offer ----------
// Every few seconds while a visual plays, look at how it's going. The card only
// comes up when Driftwave itself has been straining the computer for a while,
// never for a hiccup or because another program is busy. "Not now" keeps it
// away for a month.
const strain = makeStrainWatch();
const LIGHT_QUIET = 30 * 864e5;
let heavyLooks = 0, lightCardTimer = null, lightShown = false;
function hideLightCard() {
  clearTimeout(lightCardTimer);
  $('lightCard').classList.add('hidden');
}
function showLightCard() {
  lightShown = true; // once per run at most
  $('lightCard').classList.remove('hidden');
  lightCardTimer = setTimeout(hideLightCard, 25000);
}
async function checkStrain() {
  // Only while you're looking at it: a game in front would slow anything down.
  const watching = !document.hidden && document.hasFocus() && !miniOn && !isVideo && current !== -1 && !audio.paused;
  if (!watching || !window.driftwave?.appLoad) { heavyLooks = 0; return; }
  const load = await window.driftwave.appLoad();
  if (!load.ready) return;
  const slow = strain.slow(load.hz);
  if (lightOn) {
    if (slow && !lightSlow) { lightSlow = true; strain.restart(); }
    return;
  }
  heavyLooks = strainIsHeavy(load) ? heavyLooks + 1 : 0;
  const quiet = Date.now() - (+localStorage.getItem('lightAsked') || 0) < LIGHT_QUIET;
  if (lightShown || quiet) return;
  if (heavyLooks >= 4 || (slow && strainIsOurs(load, strain.drawMs()))) showLightCard();
}
setInterval(checkStrain, 5000);
$('lightSeg').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setLight(b.dataset.v === 'on'); });
renderSeg($('lightSeg'), lightOn ? 'on' : 'off');
$('lightYes').addEventListener('click', () => { setLight(true); showToast('Lighter visuals on', 2000); });
$('lightNo').addEventListener('click', () => { localStorage.setItem('lightAsked', String(Date.now())); hideLightCard(); });
