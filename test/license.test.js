const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('../scripts/license-text.js');

const root = path.join(__dirname, '..');
test('installer license page is current plain text (run node scripts/license-text.js)', () => {
  // Windows checkouts may turn line endings into CRLF; compare the text itself.
  const lf = (t) => t.replace(/\r\n/g, '\n');
  const page = fs.readFileSync(path.join(root, 'build', 'license.txt'), 'utf8');
  assert.strictEqual(lf(page), lf(build()));
  assert.ok(!/\*\*|\]\(#|<https?:/.test(page), 'no Markdown marks on the installer page');
});
