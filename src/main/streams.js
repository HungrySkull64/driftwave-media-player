'use strict';
// Choosing the picture and sound of a link: pure helpers (no Electron), so they can be tested.
const { audioRank, webUrl } = require('./util');

/**
 * How sharp a format is: the shorter side, the way "1080p" is meant. A vertical
 * video (a Short, a TikTok) is 1080 wide and 1920 high, and is 1080p too.
 */
function resOf(f) {
  const sides = [f.width, f.height].filter((n) => n > 0);
  return sides.length ? Math.min(...sides) : 0;
}

const hasPicture = (f) => f.vcodec !== 'none';
const hasSound = (f) => f.acodec !== 'none';
const isDirect = (f) => /^https?$/.test(f.protocol || '');
const isHls = (f) => /^m3u8/.test(f.protocol || '');

/** Sharpest first, up to `maxRes`; then the codec that plays most smoothly; then the higher bitrate. */
function score(f, maxRes) {
  // Some sites only name their files ("hd", "sd") without giving a size.
  const r = resOf(f) || (/hd/i.test(f.format_id || '') ? 720 : 500);
  // Sizes are sometimes padded (1088 for 1080). Too big is only used when there's nothing else, smallest first.
  const fits = r <= maxRes * 1.05 ? r : -r;
  const v = f.vcodec || '';
  // The engine often can't show HEVC at all, so anything else goes first.
  const codec = /^(hvc|hev|h265|bytevc1|dvh)/i.test(v) ? -50000 : /^(avc|h264)/i.test(v) ? 5 : /^vp0?9/i.test(v) ? 3 : 0;
  return fits * 10 + codec + (f.fps > 30 ? 1 : 0);
}

/**
 * The ways a link can be played, best first. Each is { kind, res, score, url, ... }:
 *   split    picture and sound as separate files, played in step
 *   master   an HLS playlist with every size; follows the connection's speed
 *   variant  one HLS size with sound
 *   file     one ordinary file with picture and sound
 */
function waysToPlay(json, { maxRes = 1080, youtube = false } = {}) {
  const fmts = (json.formats || []).filter((f) => webUrl(f.url) && (isDirect(f) || isHls(f)));
  const best = (list) => list.sort((a, b) => score(b, maxRes) - score(a, maxRes) || (b.tbr || 0) - (a.tbr || 0))[0];
  const ways = [];
  const add = (kind, f, more) => ways.push({ kind, res: resOf(f), score: score(f, maxRes), format: f, url: f.url, ...more });

  const picture = best(fmts.filter((f) => isDirect(f) && hasPicture(f) && !hasSound(f)));
  const sound = bestSound(fmts.filter(isDirect), json.language);
  const master = best(fmts.filter((f) => isHls(f) && hasPicture(f) && webUrl(f.manifest_url)));
  const variant = best(fmts.filter((f) => isHls(f) && hasPicture(f) && hasSound(f)));
  const file = best(fmts.filter((f) => isDirect(f) && hasPicture(f) && hasSound(f)));

  if (picture && sound) add('split', picture, { url: sound.url, sound, videoUrl: picture.url, preview: quickPicture(fmts, picture) });
  if (master) add('master', master, { url: webUrl(master.manifest_url) });
  if (variant) add('variant', variant);
  if (file) add('file', file);
  // Equally sharp? YouTube's separate files are its best; elsewhere one stream is simplest.
  const order = youtube ? ['split', 'master', 'variant', 'file'] : ['variant', 'file', 'split', 'master'];
  const rank = (w) => Math.floor(w.score / 10); // sharpness only: the codec doesn't decide between ways
  return ways.sort((a, b) => rank(b) - rank(a) || order.indexOf(a.kind) - order.indexOf(b.kind));
}

/**
 * A small version of the same picture (about 360p), shown for a moment after
 * skipping ahead while the sharp one loads. None if the picture is small itself.
 */
function quickPicture(fmts, picture) {
  if (resOf(picture) < 720) return null;
  const small = fmts.filter((f) => isDirect(f) && hasPicture(f) && !hasSound(f) && resOf(f) >= 240 && resOf(f) <= 480 && score(f, 480) > 0);
  return small.sort((a, b) => Math.abs(resOf(a) - 360) - Math.abs(resOf(b) - 360) || score(b, 480) - score(a, 480))[0] || null;
}

/** The video's own language first (never a dub), then the best bitrate. */
function bestSound(fmts, lang) {
  return fmts.filter((f) => !hasPicture(f) && hasSound(f))
    .sort((a, b) => audioRank(b, lang) - audioRank(a, lang) || (b.abr || b.tbr || 0) - (a.abr || a.tbr || 0))[0] || null;
}

/** YouTube gave only its simple low-quality file: it hasn't unlocked the real streams. */
function isLocked(json) {
  if (json.is_live) return false;
  const ways = waysToPlay(json, { youtube: true });
  return ways.length > 0 && ways.every((w) => w.kind === 'file') && ways[0].res < 480;
}

/**
 * When the streams may be opened, in ms (0 = now). YouTube refuses them until
 * the ad before a video would have ended.
 */
function readyAt(json, now = Date.now()) {
  const at = Math.max(0, ...(json.formats || []).map((f) => (Number(f.available_at) || 0) * 1000));
  return at > now ? Math.min(at, now + 60000) : 0;
}

/** The sharpest picture asked for: 1080p, or more when the window says the screen shows it. */
const cleanMaxRes = (n) => ([1440, 2160].includes(n) ? n : 1080);

module.exports = { bestSound, cleanMaxRes, isLocked, readyAt, resOf, waysToPlay };
