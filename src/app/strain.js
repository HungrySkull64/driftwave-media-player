// Noticing when the visuals strain the computer: the arithmetic behind the Lighter visuals offer (lighter.js).
// Classic script: shares the global scope with the other files in src/app (loaded in order by index.html).
'use strict';

// Frames are counted in 2-second blocks. A block is slow when it showed clearly
// fewer frames than the screen can, or froze several times. One slow block is
// just a hiccup; most of the last 16 seconds is strain.
const STRAIN_BLOCK = 2000, STRAIN_LOOK = 8, STRAIN_SLOW = 6;
function makeStrainWatch() {
  let time = 0, frames = 0, freezes = 0, skip = 0, blocks = [], drawMs = 0;
  return {
    /** Start over (another visual, another size), ignoring the first moments. */
    restart() { time = frames = freezes = 0; blocks = []; skip = 1500; },
    /** A frame came `ms` after the one before it. */
    frame(ms) {
      if (ms > 1500) return this.restart(); // minimized, or the computer slept
      if (skip > 0) { skip -= ms; return; }
      time += ms;
      frames++;
      if (ms > 100) freezes++;
      if (time < STRAIN_BLOCK) return;
      blocks.push({ fps: frames * 1000 / time, freezes });
      if (blocks.length > STRAIN_LOOK) blocks.shift();
      time = frames = freezes = 0;
    },
    /** Drawing one frame took this long. */
    drew(ms) { drawMs += (ms - drawMs) * 0.05; },
    drawMs: () => drawMs,
    /** Slow for a good while, on a screen that shows `hz` pictures a second? */
    slow(hz) {
      const want = Math.min(60, hz) * 0.65;
      return blocks.length >= STRAIN_LOOK && blocks.filter((b) => b.fps < want || b.freezes >= 3).length >= STRAIN_SLOW;
    },
  };
}
/**
 * Is Driftwave the reason, so that lighter visuals would help? Not when another
 * program is keeping the processor busy. `load` comes from src/main/load.js.
 */
function strainIsOurs(load, drawMs) {
  const others = Math.max(0, load.total - load.ours);
  if (others > 0.5 && others > load.ours) return false;
  // Slow with a mostly idle processor means the graphics card can't keep up.
  return drawMs > 10 || load.ours > 0.25 || load.freeMem < 0.1 || load.total < 0.6;
}
/** Smooth, but taking an unreasonable share of the whole processor to do it. */
const strainIsHeavy = (load) => load.ours > 0.5;

// For the tests (in the window, `module` doesn't exist and this does nothing).
if (typeof module !== 'undefined') module.exports = { makeStrainWatch, strainIsOurs, strainIsHeavy }; // eslint-disable-line no-undef
