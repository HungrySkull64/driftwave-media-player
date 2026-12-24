'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { playlistKind, splitLinks } = require('../src/app/linktext');

test('splitLinks finds every link, however they were pasted', () => {
  const a = 'https://www.youtube.com/watch?v=aaaaaa', b = 'https://soundcloud.com/x/y';
  assert.deepEqual(splitLinks(`${a}\n${b}\r\n`), [a, b]);
  assert.deepEqual(splitLinks(`${a} ${b}, ${a}`), [a, b]);              // spaces, commas, repeats
  assert.deepEqual(splitLinks(a + b), [a, b]);                          // stuck together
  assert.deepEqual(splitLinks(`Listen: <${a}> and "${b}"`), [a, b]);    // out of a message
  assert.deepEqual(splitLinks('just words'), []);
});

test('splitLinks keeps a link inside a link whole', () => {
  for (const l of ['https://a.com/go?url=https://b.com/x', 'https://web.archive.org/web/2020/https://b.com/']) assert.deepEqual(splitLinks(l), [l]);
});

test('playlistKind tells a playlist from a video opened in one', () => {
  assert.equal(playlistKind('https://www.youtube.com/playlist?list=PL123'), 'list');
  assert.equal(playlistKind('https://www.youtube.com/watch?v=vid&list=PL123'), 'both');
  assert.equal(playlistKind('https://youtu.be/vid?list=PL123'), 'both');
  assert.equal(playlistKind('https://www.youtube.com/watch?v=vid&list=RDvid'), 'both'); // a mix
  assert.equal(playlistKind('https://artist.bandcamp.com/album/name'), 'list');
  assert.equal(playlistKind('not a link'), null);
});
