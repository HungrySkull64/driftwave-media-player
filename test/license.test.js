const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('../scripts/license-text.js');

const root = path.join(__dirname, '..');
test('installer license page is current plain text (run node scripts/license-text.js)', () => {
  const page = fs.readFileSync(path.join(root, 'build', 'license.txt'), 'utf8');
  assert.strictEqual(page, build());
  assert.ok(!/\*\*|\]\(#|<https?:/.test(page), 'no Markdown marks on the installer page');
});
