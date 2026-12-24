'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { itemLink, nameInLink, playlistKind, splitItem, splitLinks } = require('../src/app/linktext');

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

test('playlistKind knows artist pages, and leaves copy-protected sites out', () => {
  for (const l of ['https://artist.bandcamp.com/', 'https://artist.bandcamp.com/music', 'https://soundcloud.com/artist/sets/name',
    'https://soundcloud.com/artist/tracks', 'https://soundcloud.com/artist/sets']) assert.equal(playlistKind(l), 'list', l);
  for (const l of ['https://artist.bandcamp.com/track/name', 'https://bandcamp.com/', 'https://daily.bandcamp.com/', 'https://soundcloud.com/artist/song',
    'https://open.spotify.com/playlist/abc', 'https://open.spotify.com/album/abc', 'https://music.apple.com/us/album/x/1']) assert.equal(playlistKind(l), null, l);
});

test('a playlist song without an address of its own gets one, and back', () => {
  const page = 'https://archive.org/details/concert';
  assert.deepEqual(splitItem(itemLink(`${page}#top`, 3)), { url: page, item: 3 });
  assert.deepEqual(splitItem(`${page}#top`), { url: `${page}#top`, item: null });
});

test('nameInLink reads a name off a link', () => {
  assert.equal(nameInLink('https://soundcloud.com/artist/my-first_song?in=x'), 'My first song');
  assert.equal(nameInLink('https://a.com/files/Song%20One.mp3'), 'Song One');
  for (const l of ['https://api-v2.soundcloud.com/tracks/123?secret_token=s', 'https://a.com/', 'https://a.com/%E0%', itemLink('https://a.com/list', 2)]) assert.equal(nameInLink(l), null, l);
});
