'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { helperArgs } = require('../src/main/util');

test('yt-dlp never reads settings files, other helpers are left as they are', () => {
  for (const bin of ['C:\\Users\\me\\AppData\\yt-dlp.exe', '/home/me/.config/yt-dlp']) {
    assert.deepEqual(helperArgs(bin, ['-J', 'x']), ['--ignore-config', '-J', 'x']);
  }
  assert.deepEqual(helperArgs('C:\\Windows\\System32\\tar.exe', ['-xf']), ['-xf']);
  assert.deepEqual(helperArgs('/apps/yt-dlp/ffmpeg', ['-i']), ['-i']);
});
