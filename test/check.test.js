'use strict';
// The window's scripts must load in a safe order (see scripts/check.js). Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');

test('npm run check passes', () => {
  const out = execFileSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'check.js')], { encoding: 'utf8' });
  assert.match(out, /safe order/);
});
