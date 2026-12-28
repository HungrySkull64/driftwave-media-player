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

test('Setup warns about flashing lights on its first page', () => {
  const nsh = fs.readFileSync(path.join(root, 'build/installer.nsh'), 'utf8');
  const page = nsh.slice(nsh.indexOf('!macro customWelcomePage'));
  assert.match(page.slice(0, page.indexOf('!macroend')), /flashing lights[\s\S]*photosensitive epilepsy/);
});

test('The desktop shortcut is a choice, and updates keep it', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const nsh = fs.readFileSync(path.join(root, pkg.build.nsis.include), 'utf8');
  // The last page only adjusts the shortcut that electron-builder makes and uninstalls
  assert.equal(pkg.build.nsis.createDesktopShortcut, true);
  assert.match(nsh, /MUI_FINISHPAGE_SHOWREADME_TEXT "Create a desktop shortcut"/);
  const install = nsh.slice(nsh.indexOf('!macro customInstall'));
  assert.match(install.slice(0, install.indexOf('!macroend')), /driftwaveNoShortcut == "true"/);
});
