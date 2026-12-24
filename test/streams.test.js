'use strict';
// Unit tests for choosing a link's picture and sound. Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanMaxRes, isLocked, readyAt, resOf, waysToPlay } = require('../src/main/streams');

const u = (n) => `https://media.example/${n}`;
const picture = (width, height, more) => ({ format_id: `v${height}`, protocol: 'https', url: u(`v${width}x${height}`), vcodec: 'avc1.64', acodec: 'none', width, height, fps: 30, ...more });
const sound = { format_id: 'a', protocol: 'https', url: u('sound'), vcodec: 'none', acodec: 'mp4a', abr: 128 };
const file = (width, height, more) => ({ format_id: `f${height}`, protocol: 'https', url: u(`file${height}`), vcodec: 'avc1.42', acodec: 'mp4a', width, height, ...more });
const hls = (width, height, more) => ({ format_id: `h${height}`, protocol: 'm3u8_native', url: u(`h${height}.m3u8`), manifest_url: u('master.m3u8'), vcodec: 'avc1.64', acodec: 'none', width, height, ...more });
const youtube = (formats, maxRes) => waysToPlay({ formats }, { youtube: true, maxRes });

test('sharpness is the shorter side', () => {
  assert.equal(resOf({ width: 1920, height: 1080 }), 1080);
  assert.equal(resOf({ width: 1080, height: 1920 }), 1080);
  assert.equal(resOf({ height: 720 }), 720);
  assert.equal(resOf({}), 0);
});

test('a vertical video gets 1080p, not the 480p version', () => {
  const [best] = youtube([picture(480, 854), picture(720, 1280), picture(1080, 1920), sound]);
  assert.equal(best.videoUrl, u('v1080x1920'));
});

test('above 1080p only when asked for', () => {
  const formats = [picture(1920, 1080), picture(2560, 1440, { vcodec: 'vp9' }), picture(3840, 2160, { vcodec: 'vp9' }), sound];
  assert.equal(youtube(formats)[0].res, 1080);
  assert.equal(youtube(formats, 1440)[0].res, 1440);
  assert.equal(youtube(formats, 2160)[0].res, 2160);
  assert.equal(cleanMaxRes(1440), 1440);
  assert.equal(cleanMaxRes('9999'), 1080);
  assert.equal(cleanMaxRes(undefined), 1080);
});

test('a sharper HLS stream beats blurry separate files', () => {
  const [best, next] = youtube([picture(640, 360), sound, file(640, 360), hls(1280, 720), hls(1920, 1080)]);
  assert.equal(best.kind, 'master');
  assert.equal(best.url, u('master.m3u8'));
  assert.equal(next.kind, 'split');
});

test('equally sharp: separate files on YouTube, one stream elsewhere', () => {
  const formats = [picture(1920, 1080), sound, hls(1920, 1080, { acodec: 'mp4a' }), file(640, 360)];
  assert.equal(youtube(formats)[0].kind, 'split');
  assert.equal(waysToPlay({ formats })[0].kind, 'variant');
});

test('other sites: a 360p file no longer wins over 1080p in two parts', () => {
  assert.equal(waysToPlay({ formats: [file(640, 360), picture(1920, 1080), sound] })[0].kind, 'split');
  assert.equal(waysToPlay({ formats: [file(1920, 1080), picture(1920, 1080), sound] })[0].kind, 'file');
});

test('files named only hd or sd: hd wins', () => {
  const plain = (id) => ({ format_id: id, protocol: 'https', url: u(id) });
  assert.equal(waysToPlay({ formats: [plain('hd'), plain('sd')] })[0].url, u('hd'));
});

test('HEVC is only used when there is nothing else', () => {
  const hevc = file(1080, 1920, { vcodec: 'hvc1.1', url: u('hevc') });
  assert.equal(waysToPlay({ formats: [hevc, file(720, 1280)] })[0].res, 720);
  assert.equal(waysToPlay({ formats: [hevc] })[0].url, u('hevc'));
});

test('too big is still better than nothing', () => {
  assert.equal(waysToPlay({ formats: [file(3840, 2160), file(2560, 1440)] })[0].res, 1440);
});

test('streams that cannot be opened as a link are left out', () => {
  assert.equal(waysToPlay({ formats: [file(1920, 1080, { protocol: 'http_dash_segments' }), file(640, 360, { url: 'file:///C:/x' })] }).length, 0);
});

test('isLocked: only the 360p file, not a genuinely old low-quality video', () => {
  assert.ok(isLocked({ formats: [file(640, 360)] }));
  assert.ok(!isLocked({ formats: [file(320, 240), picture(320, 240), sound] }));
  assert.ok(!isLocked({ formats: [file(640, 360), hls(1920, 1080)] }));
  assert.ok(!isLocked({ is_live: true, formats: [file(640, 360)] }));
  assert.ok(!isLocked({ formats: [] }));
});

test('readyAt: when YouTube opens the streams, a minute away at most', () => {
  assert.equal(readyAt({ formats: [{ available_at: 100 }] }, 50e3), 100e3);
  assert.equal(readyAt({ formats: [{ available_at: 100 }] }, 200e3), 0);
  assert.equal(readyAt({ formats: [{ available_at: 9999 }] }, 0), 60000);
  assert.equal(readyAt({ formats: [{}] }), 0);
});

test('a sharp picture comes with a small one for skipping ahead', () => {
  const small = picture(640, 360), all = [picture(256, 144), picture(426, 240), small, picture(854, 480), picture(1920, 1080), sound];
  assert.equal(youtube(all)[0].preview, small);
  assert.equal(youtube([picture(854, 480), small, sound])[0].preview, null); // not sharp itself: no need
  assert.equal(youtube([picture(1920, 1080), picture(256, 144), sound])[0].preview, null); // too blurry
  assert.equal(youtube([picture(1920, 1080), picture(640, 360, { vcodec: 'hvc1' }), sound])[0].preview, null); // might not show
});
