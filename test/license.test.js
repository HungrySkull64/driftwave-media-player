const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
test('installer license page includes the full LICENSE text', () => {
  const license = fs.readFileSync(path.join(root, 'LICENSE'), 'utf8');
  const page = fs.readFileSync(path.join(root, 'build', 'license.txt'), 'utf8');
  assert.ok(page.includes(license), 'build/license.txt must end with an exact copy of LICENSE');
});
