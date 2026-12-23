'use strict';
// Unit tests for naming the site a link comes from. Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { siteName } = require('../src/app/source');

test('links are named after their site', () => {
  assert.equal(siteName('https://soundcloud.com/a/b'), 'SoundCloud');
  assert.equal(siteName('https://on.soundcloud.com/x'), 'SoundCloud');
  assert.equal(siteName('https://someband.bandcamp.com/track/x'), 'Bandcamp');
  assert.equal(siteName('https://music.youtube.com/watch?v=x'), 'YouTube');
  assert.equal(siteName('https://www.example.org/live.mp3'), 'example.org');
  assert.equal(siteName('https://notbandcamp.com/x'), 'notbandcamp.com');
  for (const l of ['file:///c:/a.mp3', 'javascript:1', '', null]) assert.equal(siteName(l), null);
});
