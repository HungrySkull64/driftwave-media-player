'use strict';
// Unit tests for the subtitle parser used by the window. Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseTime, parseSubs } = require('../src/app/subparse');

test('parseTime reads SRT and VTT times', () => {
  assert.equal(parseTime('00:01:02,500'), 62.5);
  assert.equal(parseTime('01:02.250'), 62.25);
  assert.equal(parseTime('1:00:00.000'), 3600);
  assert.ok(Number.isNaN(parseTime('nope')));
});

test('parseSubs reads SRT, strips tags and keeps line breaks', () => {
  const cues = parseSubs('1\r\n00:00:01,000 --> 00:00:03,000\r\nHello <i>there</i>\r\nsecond line\r\n\r\n2\r\n00:00:04,000 --> 00:00:05,000\r\n{\\an8}Top &amp; more\r\n');
  assert.deepEqual(cues, [
    { start: 1, end: 3, text: 'Hello there\nsecond line' },
    { start: 4, end: 5, text: 'Top & more' },
  ]);
});

test('parseSubs reads WebVTT and drops YouTube filler cues and word timings', () => {
  const vtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:01.010\nfiller\n\n00:00:01.010 --> 00:00:03.000 align:start\nhello<00:00:01.500><c> world</c>\n';
  assert.deepEqual(parseSubs(vtt), [{ start: 1.01, end: 3, text: 'hello world' }]);
});

test('parseSubs sorts cues and ignores broken blocks', () => {
  const cues = parseSubs('00:00:05,000 --> 00:00:06,000\nB\n\ngarbage\n\n00:00:01,000 --> 00:00:02,000\nA\n');
  assert.deepEqual(cues.map((c) => c.text), ['A', 'B']);
});
