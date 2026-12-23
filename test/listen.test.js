'use strict';
// "Listen to my PC": what the app process passes on to the window. Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { coverUrl, mediaChanged } = require('../src/main/util');

test('coverUrl only lets pictures through', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString('base64');
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64');
  const webp = Buffer.from('RIFF\x01\x02\x03\x04WEBPVP8 ', 'latin1').toString('base64');
  assert.equal(coverUrl(png), `data:image/png;base64,${png}`);
  assert.ok(coverUrl(jpg).startsWith('data:image/jpeg;'));
  assert.ok(coverUrl(webp).startsWith('data:image/webp;'));
  assert.equal(coverUrl(Buffer.from('<svg onload=x>').toString('base64')), null);
  assert.equal(coverUrl(`${png}" onerror="x`), null);
});

test('mediaChanged: news, but not the time simply running on', () => {
  const m = { app: 'a', title: 't', artist: 'x', album: '', playing: true, at: 10, length: 200, canSeek: true, canNext: true, canPrev: true };
  assert.ok(mediaChanged(null, m, 0));
  assert.ok(!mediaChanged(m, { ...m, at: 15.3 }, 5));
  assert.ok(mediaChanged(m, { ...m, at: 90 }, 5));
  assert.ok(mediaChanged(m, { ...m, title: 'next' }, 0));
  assert.ok(mediaChanged(m, { ...m, playing: false }, 0));
  const paused = { ...m, playing: false };
  assert.ok(!mediaChanged(paused, { ...paused }, 60));
});
