'use strict';
// Unit tests for the editor link's message checking and the --at= flag. Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseLinkMessage, atFromArgv } = require('../src/main/util');

test('parseLinkMessage accepts known commands and keeps only their fields', () => {
  assert.deepEqual(parseLinkMessage('{"id":1,"cmd":"seek","time":12.5,"extra":true}'), { id: 1, cmd: 'seek', args: { time: 12.5 } });
  assert.deepEqual(parseLinkMessage('{"id":"a","cmd":"open","path":"/x.mp4"}'), { id: 'a', cmd: 'open', args: { path: '/x.mp4' } });
  assert.deepEqual(parseLinkMessage('{"cmd":"hello"}'), { id: null, cmd: 'hello', args: {} });
});

test('parseLinkMessage rejects bad input', () => {
  assert.equal(parseLinkMessage('nope').error, 'Not JSON');
  assert.equal(parseLinkMessage('[1]').error, 'Expected an object');
  assert.match(parseLinkMessage('{"id":2,"cmd":"format"}').error, /Unknown command/);
  assert.match(parseLinkMessage('{"cmd":"__proto__"}').error, /Unknown command/);
  assert.equal(parseLinkMessage('{"id":3,"cmd":"seek"}').error, 'seek needs time');
  assert.equal(parseLinkMessage('{"cmd":"seek","time":"10"}').error, 'time must be a number');
  assert.equal(parseLinkMessage('{"cmd":"open","path":"/a","at":"x"}').error, 'at must be a number');
  assert.equal(parseLinkMessage('{"id":3,"cmd":"seek"}').id, 3);
});

test('atFromArgv reads seconds and m:ss', () => {
  assert.equal(atFromArgv(['app', '--at=83.5', 'f.mp4']), 83.5);
  assert.equal(atFromArgv(['app', '--at=1:23.5']), 83.5);
  assert.equal(atFromArgv(['app', '--at=1:00:00']), 3600);
  assert.equal(atFromArgv(['app', 'f.mp4']), 0);
  assert.equal(atFromArgv(['app', '--at=-5']), 0);
  assert.equal(atFromArgv(['app', '--at=abc']), 0);
});
