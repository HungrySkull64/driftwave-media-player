'use strict';
// Unit tests for the app process's pure helpers. Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { isYouTube, parseStart, cleanYouTubeUrl, playlistOf, cookieHeader, decodeText, expectedHash, newer } = require('../src/main/util');

test('isYouTube recognises YouTube hosts only', () => {
  assert.ok(isYouTube(new URL('https://www.youtube.com/watch?v=abc')));
  assert.ok(isYouTube(new URL('https://youtu.be/abc')));
  assert.ok(isYouTube(new URL('https://music.youtube.com/watch?v=abc')));
  assert.ok(!isYouTube(new URL('https://notyoutube.com/watch?v=abc')));
  assert.ok(!isYouTube(new URL('https://youtube.com.evil.example/')));
});

test('parseStart reads YouTube timestamps', () => {
  assert.equal(parseStart('2406'), 2406);
  assert.equal(parseStart('2406s'), 2406);
  assert.equal(parseStart('40m6s'), 2406);
  assert.equal(parseStart('1h2m3s'), 3723);
  assert.equal(parseStart(''), 0);
  assert.equal(parseStart('nonsense'), 0);
});

test('cleanYouTubeUrl keeps only the video id and start time', () => {
  assert.deepEqual(cleanYouTubeUrl(new URL('https://www.youtube.com/watch?v=abc123&list=PLx&t=90s')), { url: 'https://www.youtube.com/watch?v=abc123', start: 90 });
  assert.deepEqual(cleanYouTubeUrl(new URL('https://youtu.be/abc123?t=5')), { url: 'https://www.youtube.com/watch?v=abc123', start: 5 });
  assert.equal(cleanYouTubeUrl(new URL('https://www.youtube.com/shorts/abcdef12')).url, 'https://www.youtube.com/watch?v=abcdef12');
});

test('playlistOf finds playlists and mixes, and skips private lists', () => {
  assert.deepEqual(playlistOf(new URL('https://www.youtube.com/playlist?list=PL123')), { url: 'https://www.youtube.com/playlist?list=PL123', startId: null });
  assert.deepEqual(playlistOf(new URL('https://www.youtube.com/watch?v=vid&list=PL123')), { url: 'https://www.youtube.com/playlist?list=PL123', startId: 'vid' });
  // Mixes keep the video (or playnext) they need, and are marked as endless.
  assert.deepEqual(playlistOf(new URL('https://www.youtube.com/watch?v=vid&list=RDvid')), { url: 'https://www.youtube.com/watch?v=vid&list=RDvid', startId: 'vid', mix: true });
  assert.deepEqual(playlistOf(new URL('https://youtube.com/playlist?list=RDATabc&playnext=1&si=x')), { url: 'https://www.youtube.com/playlist?list=RDATabc&playnext=1', startId: null, mix: true });
  assert.equal(playlistOf(new URL('https://www.youtube.com/playlist?list=WL')), null); // watch later
  assert.equal(playlistOf(new URL('https://www.youtube.com/watch?v=vid')), null);
  assert.ok(playlistOf(new URL('https://soundcloud.com/artist/sets/name')));
  assert.ok(playlistOf(new URL('https://artist.bandcamp.com/album/name')));
  assert.equal(playlistOf(new URL('https://artist.bandcamp.com/track/name')), null);
});

test('cookieHeader keeps name=value pairs and drops cookie attributes', () => {
  assert.equal(cookieHeader('a=1; Path=/; Domain=.x.com; b=2; Secure; HttpOnly'), 'a=1; b=2');
  assert.equal(cookieHeader(null), '');
});

test('decodeText handles UTF-8, UTF-16 and old Windows-1252 files', () => {
  assert.equal(decodeText(Buffer.from('héllo', 'utf8')), 'héllo');
  assert.equal(decodeText(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('hi', 'utf16le')])), 'hi');
  assert.equal(decodeText(Buffer.from([0x63, 0x61, 0x66, 0xe9])), 'café'); // 0xE9 = é in Windows-1252
});

test('expectedHash finds a file in a checksum list', () => {
  const h = 'a'.repeat(64);
  assert.equal(expectedHash(`${'b'.repeat(64)}  other.exe\n${h}  yt-dlp.exe\n`, 'yt-dlp.exe'), h);
  assert.equal(expectedHash(`${h} *yt-dlp.exe`, 'yt-dlp.exe'), h);
  assert.equal(expectedHash(`${h}  yt-dlp.exe`, 'missing.exe'), null);
});

test('newer compares version numbers', () => {
  assert.ok(newer('v0.15.3', '0.15.2'));
  assert.ok(newer('1.0.0', '0.99.99'));
  assert.ok(newer('v1.5.10', '1.5.9'));
  assert.ok(!newer('v1.5.9', '1.5.10'));
  assert.ok(!newer('0.15.2', '0.15.2'));
  assert.ok(!newer('0.9.0', '0.10.0'));
});

const { parseM3u, buildM3u } = require('../src/main/util');
const nodePath = require('path');
const { pathToFileURL } = require('url');
// Paths are checked with path.resolve so the tests pass on Windows (CI) and Linux.
test('parseM3u reads files, links and titles, and skips odd schemes', () => {
  const base = nodePath.resolve('/home/me/lists');
  const fileUrl = pathToFileURL(nodePath.resolve('/tmp/x.wav')).href;
  const text = `\uFEFF#EXTM3U\r\n#EXTINF:215,Artist - Song\r\nsong.mp3\r\n#EXTINF:-1,Radio\r\nhttps://example.com/live.m3u8\r\njavascript:alert(1)\r\nmailto:me@example.com\r\n${fileUrl}\r\n`;
  const r = parseM3u(text, base);
  assert.equal(r.length, 3);
  assert.deepEqual(r[0], { location: nodePath.join(base, 'song.mp3'), isLink: false, title: 'Artist - Song', duration: 215 });
  assert.deepEqual(r[1], { location: 'https://example.com/live.m3u8', isLink: true, title: 'Radio', duration: null });
  assert.equal(r[2].location, nodePath.resolve('/tmp/x.wav'));
});
test('parseM3u accepts Windows drive paths', () => {
  const r = parseM3u('C:\\Music\\a.flac\n', '/');
  assert.equal(r.length, 1);
  assert.equal(r[0].isLink, false);
});
test('buildM3u round-trips and strips line breaks', () => {
  const a = nodePath.resolve('/m/a.mp3');
  const text = buildM3u([{ location: a, title: 'One\nTwo', duration: 61.4 }, { location: 'https://x.test/v', title: '', duration: Infinity }]);
  assert.ok(text.startsWith('#EXTM3U\r\n'));
  assert.ok(text.includes(`#EXTINF:61,One Two\r\n${a}`));
  const back = parseM3u(text, '/');
  assert.deepEqual(back.map((b) => b.location), [a, 'https://x.test/v']);
  assert.equal(back[1].title, 'v');
});

const { audioRank } = require('../src/main/util');
test('audioRank picks the original sound track over auto-dubs', () => {
  const fmts = [
    { id: 'es', format_note: 'Spanish (Latin America) dubbed-auto, medium', language: 'es-419', language_preference: -1, abr: 130 },
    { id: 'en', format_note: 'English original (default), medium', language: 'en', language_preference: 10, abr: 128 },
    { id: 'hi', format_note: 'Hindi dubbed-auto, medium', language: 'hi', abr: 160 },
  ];
  const best = (list, lang) => [...list].sort((a, b) => audioRank(b, lang) - audioRank(a, lang))[0].id;
  assert.equal(best(fmts, 'en'), 'en');
  // Some YouTube apps leave out the "original" note: the video's language still wins.
  const bare = fmts.map(({ id, language, abr }) => ({ id, language, abr }));
  assert.equal(best(bare, 'en'), 'en');
  assert.equal(best(bare.slice(0, 1).concat({ id: 'ja', language: 'ja' }), 'ja'), 'ja');
  // A dub is the last choice even when it's the only one marked default.
  assert.equal(best([{ id: 'd', format_note: 'French dubbed (default)' }, { id: 'p', format_note: 'medium' }], null), 'p');
});

test('sameInstall matches the Default apps entry to this exe on any drive', () => {
  const { sameInstall } = require('../src/main/util');
  const out = '\r\nHKEY_LOCAL_MACHINE\\Software\\Driftwave Media Player\\Capabilities\r\n    ApplicationIcon    REG_SZ    D:\\Apps\\Driftwave Media Player\\Driftwave Media Player.exe,0\r\n\r\n';
  assert.equal(sameInstall(out, 'd:\\apps\\driftwave media player\\Driftwave Media Player.exe'), true);
  assert.equal(sameInstall(out, 'C:\\Users\\Sam\\AppData\\Local\\Programs\\Driftwave Media Player\\Driftwave Media Player.exe'), false);
  assert.equal(sameInstall('', 'C:\\x.exe'), false);
});

test('Clear now only matches music, video and playlist shortcuts in Windows Recent', () => {
  const Module = require('module');
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'electron' ? { app: {} } : orig.call(this, req, ...rest); };
  try {
    const { MEDIA_LNK } = require('../src/main/recent');
    assert.ok(MEDIA_LNK.test('Song.mp3.lnk'));
    assert.ok(MEDIA_LNK.test('Movie (2020).MKV.lnk'));
    assert.ok(MEDIA_LNK.test('Mix.m3u8.lnk'));
    assert.ok(!MEDIA_LNK.test('Report.docx.lnk'));
    assert.ok(!MEDIA_LNK.test('Music.lnk'));
    assert.ok(!MEDIA_LNK.test('song.mp3'));
  } finally { Module._load = orig; }
});

test('playlists can only name network servers you already use', () => {
  const { networkServer, playlistMayOpen } = require('../src/main/util');
  for (const p of ['C:\\Music\\a.mp3', '/home/me/a.mp3', '\\\\?\\C:\\Music\\a.mp3']) assert.equal(networkServer(p), null, p);
  for (const p of ['\\\\NAS\\music\\a.mp3', '//nas/music/a.mp3', '\\\\?\\UNC\\nas\\music\\a.mp3', '\\/nas\\music\\a.mp3']) assert.equal(networkServer(p), 'nas', p);
  for (const p of ['\\\\.\\UNC\\nas\\a.mp3', '\\\\?\\GLOBALROOT\\Device\\Mup\\nas\\a.mp3', '\\\\.\\pipe\\x.mp3']) assert.equal(networkServer(p), '?', p);
  assert.ok(playlistMayOpen('D:\\a.mp3', 'C:\\list.m3u'));
  assert.ok(!playlistMayOpen('\\\\evil\\s\\a.mp3', 'C:\\list.m3u'));
  assert.ok(!playlistMayOpen('\\\\evil\\s\\a.mp3', '\\\\nas\\list.m3u', ['other']));
  assert.ok(playlistMayOpen('\\\\nas\\s\\a.mp3', '\\\\NAS\\lists\\list.m3u'));
  assert.ok(playlistMayOpen('\\\\nas\\s\\a.mp3', 'C:\\list.m3u', ['nas']));
  assert.ok(!playlistMayOpen('\\\\.\\UNC\\nas\\a.mp3', 'C:\\list.m3u', ['?']));
});

test('streams must be web addresses; private log lines hide names', () => {
  const { webUrl, hideNames } = require('../src/main/util');
  assert.equal(webUrl('https://a.test/x'), 'https://a.test/x');
  for (const u of ['file://evil/s/a.mp4', '\\\\evil\\s', 'javascript:1', null, undefined, {}]) assert.equal(webUrl(u), null);
  assert.equal(hideNames('Page error: file:///C:/My%20Song.mp3 failed'), 'Page error: (hidden) failed');
});

test('the mini player stays on screen and keeps the edge it sits at', () => {
  const { MINI_WIDTH, miniInner, placeMini, cornerSpot } = require('../src/main/util');
  const wa = { x: 0, y: 0, width: 1920, height: 1040 };
  assert.deepEqual(miniInner('audio', 'medium'), { width: 460, height: 112 });
  assert.deepEqual(miniInner('video', 'medium'), { width: 460, height: 371 });
  assert.deepEqual(miniInner('slim', 'medium'), { width: 460, height: 297 });
  assert.equal(miniInner('audio', 'nope').width, MINI_WIDTH.medium);
  const bar = { width: 460, height: 112 };
  // Opening the picture at the top left grows down; at the bottom right it grows up.
  assert.deepEqual(placeMini(cornerSpot('tl', bar, wa), 460, 371, wa), cornerSpot('tl', { width: 460, height: 371 }, wa));
  assert.deepEqual(placeMini(cornerSpot('br', bar, wa), 640, 472, wa), cornerSpot('br', { width: 640, height: 472 }, wa));
  assert.deepEqual(placeMini({ x: 700, y: 400, ...bar }, 640, 112, wa), { x: 700, y: 400, width: 640, height: 112 });
  assert.equal(placeMini({ x: 700, y: 850, ...bar }, 460, 371, wa).y, 1040 - 371);
});

test('the mini player snaps to the edges it is let go near', () => {
  const { snapSpot } = require('../src/main/util');
  const wa = { x: -1920, y: 40, width: 1920, height: 1000 }; // a second screen on the left, taskbar on top
  const at = (x, y) => snapSpot({ x, y, width: 460, height: 112 }, wa);
  const size = { width: 460, height: 112 };
  assert.equal(at(-1200, 500), null);
  assert.deepEqual(at(-1890, 500), { x: -1920, y: 500, ...size });
  assert.deepEqual(at(-1200, 10), { x: -1200, y: 40, ...size }); // a little past the edge
  assert.deepEqual(at(-480, 900), { x: -460, y: 928, ...size }); // near two edges: the corner
  assert.equal(at(-460, 928), null); // already there
  assert.equal(at(-300, 500), null); // pushed well off the screen on purpose
});

test('copy-protected links get a plain explanation', () => {
  const { isProtected, protectedText } = require('../src/main/util');
  assert.ok(isProtected('Please DO NOT open an issue, unless you have evidence that the video is not DRM protected'));
  assert.ok(isProtected('[DRM] The requested site is known to use DRM protection.'));
  assert.ok(!isProtected('Video unavailable'));
  assert.match(protectedText('https://open.spotify.com/track/abc?si=1', true), /Spotify.*monitor button/);
  assert.doesNotMatch(protectedText('https://open.spotify.com/track/abc', false), /monitor button/);
  assert.doesNotMatch(protectedText('https://notspotify.com/a', true), /Spotify/);
});

test('open-ended requests are cut into 10 MB pieces', () => {
  const { rangePiece } = require('../src/main/util');
  assert.equal(rangePiece('bytes=0-'), 'bytes=0-10485759');
  assert.equal(rangePiece('bytes=500-'), 'bytes=500-10486259');
  assert.equal(rangePiece('bytes=0-99'), 'bytes=0-99');
  assert.equal(rangePiece(undefined), undefined);
});

test('whyLocked: only what trying again would not change', () => {
  const { whyLocked } = require('../src/main/util');
  assert.match(whyLocked('[Bandcamp] 123: No video formats found!', 'https://a.bandcamp.com/track/x'), /bought on Bandcamp/);
  assert.match(whyLocked('[soundcloud] 1: This video is DRM protected', 'https://soundcloud.com/a/b'), /copy-protected/);
  assert.match(whyLocked('This video is not available from your location due to geo restriction', 'https://soundcloud.com/a/b'), /country/);
  // An extractor that broke, or a bad connection: worth another try.
  for (const [msg, url] of [['No video formats found!', 'https://soundcloud.com/a/b'], ['HTTP Error 503', 'https://a.bandcamp.com/track/x'], ['Got client challenge webpage response', 'https://a.bandcamp.com/album/x']]) assert.equal(whyLocked(msg, url), null, msg);
});
