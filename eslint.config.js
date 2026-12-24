'use strict';
// Lint rules: ESLint's recommended set. Run with `npm run lint` (CI runs it too).
const js = require('@eslint/js');
const globals = require('globals');
const acorn = require('acorn');
const fs = require('fs');
const path = require('path');

// The window's scripts (src/app/*.js, src/trip-worlds.js and src/visualizers.js) share one global
// scope, so each may use names the others define. Collect those names.
const windowScripts = ['src/trip-worlds.js', 'src/visualizers.js', ...fs.readdirSync(path.join(__dirname, 'src/app')).map((f) => `src/app/${f}`)];
const shared = {};
for (const f of windowScripts) {
  const ast = acorn.parse(fs.readFileSync(path.join(__dirname, f), 'utf8'), { ecmaVersion: 'latest', sourceType: 'script' });
  for (const st of ast.body) {
    if (st.id?.name) shared[st.id.name] = 'writable';
    if (st.type === 'VariableDeclaration') for (const d of st.declarations) if (d.id.type === 'Identifier') shared[d.id.name] = 'writable';
  }
}

module.exports = [
  { ignores: ['dist/**', 'build/**', 'node_modules/**', 'src/vendor/**', 'src/milkdrop/*.min.js'] },
  js.configs.recommended,
  {
    rules: {
      'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none' }],
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
  {
    files: ['src/main.js', 'src/main/**/*.js', 'src/preload.js', 'src/menu/preload.js', 'scripts/**/*.js', 'test/**/*.js', 'eslint.config.js'],
    languageOptions: { sourceType: 'commonjs', globals: { ...globals.node } },
  },
  {
    files: windowScripts,
    languageOptions: { sourceType: 'script', globals: { ...globals.browser, ...shared, Hls: 'readonly' } },
    rules: { 'no-unused-vars': ['warn', { vars: 'local', args: 'none', caughtErrors: 'none' }], 'no-redeclare': 'off' },
  },
  {
    files: ['src/menu/menu.js'],
    languageOptions: { sourceType: 'script', globals: { ...globals.browser } },
  },
  {
    files: ['src/milkdrop/milkdrop.js'],
    languageOptions: { sourceType: 'script', globals: { ...globals.browser, butterchurn: 'readonly', butterchurnPresets: 'readonly', butterchurnPresetsExtra: 'readonly', butterchurnPresetsExtra2: 'readonly', butterchurnPresetsMD1: 'readonly' } },
  },
];
