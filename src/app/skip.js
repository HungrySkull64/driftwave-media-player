// Skipping ahead in links whose picture and sound are separate files: keeps the picture in step with the sound.
'use strict';
// Classic script: shares the global scope with the other files in src/app (loaded in order by index.html).
// The deck plays the sound, #companion the sharp picture (see media.js). After a skip:
//   1. both jump at once, and the sound waits a moment for a picture;
//   2. if a small, quick version of the picture (#preview) is there first, it fills in;
//   3. the sharp picture takes over as soon as it's in step.
// The sound never waits longer than HOLD_MAX. A picture that's later than that aims
// for where the sound will be, not where it was, so it doesn't chase it.
const HOLD_MAX = 2500;    // ms
const IN_STEP = 0.15;     // seconds apart that nobody notices
const preview = $('preview');
let skip = null;          // the skip going on: { t, since, released }
let soundHeld = false;    // the sound is waiting for the picture (see applySpeed)
let picSeekAt = 0;        // when the picture last started jumping (0 = arrived)
let picSeekTook = 0.5;    // how long that takes lately, in seconds
let picCatchingUp = false;
let syncTimer = 0;

const canPlay = (el) => el.readyState >= 3 && !el.seeking;
const pictureShowing = () => isVideo && !document.hidden && (miniVideo || !document.body.classList.contains('mini'));
/** The picture can be a little shorter than the sound: nothing left to show then. */
const pictureOver = () => companion.ended || audio.currentTime > companion.duration - 0.3;
function setSoundHeld(on) {
  if (soundHeld === on) return;
  soundHeld = on;
  applySpeed();
}
function seekPicture(time) {
  picSeekAt = performance.now();
  picCatchingUp = false;
  companion.currentTime = Math.max(0, isFinite(companion.duration) ? Math.min(time, companion.duration) : time);
}

/** The sound jumped somewhere else: send the picture there too, right away. */
function skipPicture() {
  if (!companionFor || companion.readyState < 1) return;
  seekPicture(audio.currentTime);
  if (!pictureShowing()) { endSkip(); return; }
  skip = { t: companionFor, since: performance.now(), released: false };
  showPreview(false);
  if (preview.readyState >= 1) preview.currentTime = audio.currentTime;
  syncCompanion();
}
function endSkip() {
  skip = null;
  setSoundHeld(false);
  showPreview(false);
}
function stepSkip() {
  if (skip.t !== companionFor || !pictureShowing()) return endSkip();
  const lag = audio.currentTime - companion.currentTime;
  const arrived = audio.paused ? companion.readyState >= 2 && !companion.seeking : canPlay(companion);
  if (pictureOver() || (arrived && Math.abs(lag) < IN_STEP)) return endSkip();
  const quick = preview.readyState >= (audio.paused ? 2 : 3) && !preview.seeking;
  if (quick) showPreview(true);
  if (quick || performance.now() - skip.since > HOLD_MAX) skip.released = true;
  setSoundHeld(!audio.paused && !skip.released);
}

/** Keeps the picture with the sound. Runs all the time, and quickly while they're apart. */
function syncCompanion() {
  if (!companionFor || companion.readyState < 1) { if (skip) endSkip(); return; }
  if (picSeekAt && canPlay(companion)) {
    picSeekTook = picSeekTook * 0.4 + ((performance.now() - picSeekAt) / 1000) * 0.6;
    picSeekAt = 0;
  }
  if (skip) stepSkip();
  const speedNow = rateFor(active.track);
  const lag = audio.currentTime - companion.currentTime; // above 0: the picture is behind
  let rate = speedNow, rest = audio.paused || soundHeld;
  if (pictureOver()) picCatchingUp = false;
  else if (!companion.seeking) {
    const aim = audio.currentTime + (rest ? 0 : Math.min(5, (picSeekTook + 0.2) * speedNow));
    if (lag < -6 || (audio.paused && Math.abs(lag) > 0.3)) seekPicture(aim);
    else if (lag < -IN_STEP || (lag < -0.03 && companion.paused)) rest = true; // early: the sound gets there in a moment
    else if (lag > 0.3 || ((picCatchingUp || skip) && lag > 0.04 && !rest)) {
      // A little late: play it faster until it's there. Too late, or it hasn't loaded that far: jump again.
      picCatchingUp = !rest && lag < 3 && companion.readyState >= 3;
      if (picCatchingUp) rate = Math.min(4, speedNow * 2.5);
      // Give the last jump a chance before trying another one.
      else if (!picSeekAt || performance.now() - picSeekAt > 4000) seekPicture(aim);
    } else picCatchingUp = false;
  }
  if (companion.playbackRate !== rate) companion.playbackRate = rate;
  if (rest && !companion.paused) companion.pause();
  if (!rest && companion.paused && !companion.ended) companion.play().catch(() => {});
  const settled = !skip && !picCatchingUp && !picSeekAt && rest === audio.paused;
  if (!settled && !syncTimer) syncTimer = setTimeout(() => { syncTimer = 0; syncCompanion(); }, 30);
}
setInterval(syncCompanion, 250);
for (const d of decks) d.el.addEventListener('seeking', () => { if (d === active) skipPicture(); });

// ---------- The quick picture ----------
// Opened once the sharp one plays, so it never slows down the start.
companion.addEventListener('playing', () => {
  const url = companionFor?.previewUrl;
  if (url && preview.dataset.url !== url) { preview.dataset.url = url; preview.src = url; }
});
function dropPreview() {
  if (skip) endSkip();
  if (!preview.dataset.url) return;
  delete preview.dataset.url;
  preview.removeAttribute('src');
  preview.load();
}
preview.addEventListener('error', () => { if (preview.dataset.url) preview.classList.remove('show'); });
function showPreview(on) {
  preview.classList.toggle('show', on);
  if (!on || audio.paused) { if (!preview.paused) preview.pause(); return; }
  const speedNow = rateFor(active.track);
  if (preview.playbackRate !== speedNow) preview.playbackRate = speedNow;
  if (Math.abs(audio.currentTime - preview.currentTime) > 0.3) preview.currentTime = audio.currentTime + 0.1;
  if (preview.paused) preview.play().catch(() => {});
}
