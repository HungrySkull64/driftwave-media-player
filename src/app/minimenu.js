// The mini player's right-click menu.
// Classic script: shares the global scope with the other files in src/app (loaded in order by index.html).
'use strict';
// Opens anywhere on the mini player. The page gets the click over the picture
// and the buttons; over the parts you drag the window by, Windows keeps it and
// the app passes it on (onMiniMenu).
const MINI_CORNERS = [['tl', '↖', 'Top left'], ['tr', '↗', 'Top right'], ['bl', '↙', 'Bottom left'], ['br', '↘', 'Bottom right']];
async function openMiniMenu(at) {
  const dw = window.driftwave;
  if (!miniOn || !dw?.miniOptions) return;
  const look = await dw.miniOptions();
  if (!miniOn) return;
  const shown = isVideo ? miniVideo : miniVis;
  const seeText = (v) => (v ? `${v}%` : 'Off');
  const snapText = () => (look.snap ? '✓ Snap to screen edges' : 'Snap to screen edges');
  const topText = () => (look.top ? '✓ Always on top' : 'Always on top');
  // Picking a visual shows it, if the picture is hidden.
  const parts = visMenuParts(at, null, () => { if (!miniVis) showMiniVis(true); });
  const visuals = isVideo ? [] : shown ? [...parts.step, parts.pick, parts.fav, 'sep'] : [parts.pick, 'sep'];
  openMenu(els.bar, [
    ...(hasVideo ? [{ label: isVideo ? 'Visualizer instead of the video' : 'Back to the video', action: () => showVisOverVideo(isVideo) }, 'sep'] : []),
    ...visuals,
    { label: `${shown ? 'Hide' : 'Show'} the ${isVideo ? 'video' : 'visualizer'}`, action: () => (isVideo ? showMiniVideo(!shown) : showMiniVis(!shown)) },
    { label: shown && miniSlim ? 'Regular bar' : `Just the ${isVideo ? 'video' : 'visualizer'} and a thin bar`, action: () => showMiniSlim(!(shown && miniSlim)) },
    'sep',
    { title: 'Size' },
    { chips: [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']].map(([v, label]) => ({
      label, on: look.size === v, close: true, action: async () => { await dw.setMiniOption('size', v); updateMarquee(); },
    })) },
    ...(look.canFade ? [
      { title: 'See-through', value: { id: 'mSee', text: seeText(Math.round((1 - look.opacity) * 100)) } },
      { slider: { min: 0, max: 70, step: 5, value: Math.round((1 - look.opacity) * 100), onInput: (v) => {
        menuSet('mSee', seeText(v));
        dw.setMiniOption('opacity', 1 - v / 100);
      } } },
    ] : []),
    { title: 'Move to a corner' },
    { actions: true, chips: MINI_CORNERS.map(([c, label, tip]) => ({ label, tip, close: true, action: () => dw.snapMini(c) })) },
    { label: topText(), id: 'mTop', keep: true, tip: 'Stays in front of your other windows', action: () => {
      look.top = !look.top;
      dw.setMiniOption('top', look.top);
      menuSet('mTop', topText());
    } },
    { label: snapText(), id: 'mSnap', keep: true, tip: 'Let go near an edge of the screen and it slides up against it', action: () => {
      look.snap = !look.snap;
      dw.setMiniOption('snap', look.snap);
      menuSet('mSnap', snapText());
    } },
    'sep',
    ...(pcCan ? [{ label: pcOn ? '✓ Listen to my PC' : 'Listen to my PC', tip: 'The visuals react to whatever your computer is playing', action: toggleListening }] : []),
    { label: 'Full player', key: 'P', action: toggleMini },
    { label: 'Fullscreen', key: 'F', action: () => toggleFullscreen(true) },
  ], { at, compact: true });
}
document.addEventListener('contextmenu', (e) => {
  if (!miniOn) return;
  e.preventDefault();
  openMiniMenu({ x: e.clientX, y: e.clientY });
});
window.driftwave?.onMiniMenu?.((x, y) => openMiniMenu({ x, y }));
