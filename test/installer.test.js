const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
test('Default apps registration lists every file association', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const nsh = fs.readFileSync(path.join(root, pkg.build.nsis.include), 'utf8');
  for (const a of pkg.build.fileAssociations) {
    assert.ok(nsh.includes(`Capabilities\\FileAssociations" ".${a.ext}" "${a.name}"`),
      `build/installer.nsh is missing .${a.ext} -> ${a.name}`);
  }
});

test('Uninstall removes the Private mode flag from every file type', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const nsh = fs.readFileSync(path.join(root, pkg.build.nsis.include), 'utf8');
  for (const name of new Set(pkg.build.fileAssociations.map((a) => a.name))) {
    assert.ok(nsh.includes(`DeleteRegValue HKCU "Software\\Classes\\${name}" "NoRecentDocs"`), `uninstaller keeps NoRecentDocs on ${name}`);
  }
});
