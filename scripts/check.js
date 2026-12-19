#!/usr/bin/env node
/**
 * Quick health check, run by `npm run check` and by CI before every build:
 *  1. every JavaScript file in src/ parses;
 *  2. the window's scripts (loaded one after another by index.html, sharing one
 *     global scope) never use, while loading, something a LATER file defines.
 *     That mistake only shows up as a blank or half-working window at runtime.
 *  3. no two window scripts declare the same top-level name, and none reuses a
 *     name the preload puts on window (e.g. `driftwave`): either one stops the
 *     whole script from loading, and the player freezes or goes blank.
 */
'use strict';
const acorn = require('acorn');
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'src');
let failed = false;
const fail = (msg) => { failed = true; console.error(`✗ ${msg}`); };

// 1. Syntax.
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
  const f = path.join(d, e.name);
  return e.isDirectory() ? walk(f) : /\.js$/.test(e.name) && !/\.min\.js$/.test(e.name) ? [f] : [];
});
for (const f of walk(SRC)) {
  try { acorn.parse(fs.readFileSync(f, 'utf8'), { ecmaVersion: 'latest', sourceType: 'script', allowHashBang: true, allowAwaitOutsideFunction: true }); }
  catch (e) { fail(`${path.relative(SRC, f)}: ${e.message}`); }
}

// 2. Load order of the window's own scripts.
const html = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
const files = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]).filter((f) => !f.startsWith('vendor/'));
const decls = new Map();
const exposed = [...fs.readFileSync(path.join(SRC, 'preload.js'), 'utf8').matchAll(/exposeInMainWorld\(\s*['"](\w+)['"]/g)].map((m) => m[1]);
const declare = (name, info) => {
  const prev = decls.get(name);
  if (prev) fail(`${files[info.file]} declares ${name}, already declared in ${files[prev.file]}`);
  if (exposed.includes(name)) fail(`${files[info.file]} declares ${name}, which the preload already puts on window (rename it)`);
  decls.set(name, info);
};
const asts = files.map((f, i) => {
  const ast = acorn.parse(fs.readFileSync(path.join(SRC, f), 'utf8'), { ecmaVersion: 'latest', sourceType: 'script', locations: true });
  for (const st of ast.body) {
    if (st.type === 'FunctionDeclaration' || st.type === 'ClassDeclaration') declare(st.id.name, { file: i, kind: 'function', node: st });
    else if (st.type === 'VariableDeclaration') {
      for (const d of st.declarations) {
        const names = [];
        const grab = (p) => {
          if (!p) return;
          if (p.type === 'Identifier') names.push(p.name);
          else if (p.type === 'ObjectPattern') p.properties.forEach((q) => grab(q.value || q.argument));
          else if (p.type === 'ArrayPattern') p.elements.forEach(grab);
          else if (p.type === 'AssignmentPattern') grab(p.left);
          else if (p.type === 'RestElement') grab(p.argument);
        };
        grab(d.id);
        for (const n of names) declare(n, { file: i, kind: st.kind, node: d });
      }
    }
  }
  return ast;
});
const isFn = (n) => n && /^(FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/.test(n.type);
/** Names used right away by `node` (not inside functions that run later), and functions it calls. */
function scan(node, refs, calls) {
  const visit = (n, parent, key) => {
    if (!n || typeof n.type !== 'string') return;
    if (isFn(n) && parent) return;
    if (n.type === 'Identifier') {
      const skip = (parent?.type === 'MemberExpression' && key === 'property' && !parent.computed)
        || (parent?.type === 'Property' && key === 'key' && !parent.computed)
        || (parent?.type === 'VariableDeclarator' && key === 'id');
      if (!skip) refs.push(n);
    }
    if (n.type === 'CallExpression' && n.callee.type === 'Identifier') calls.push(n.callee.name);
    for (const k of Object.keys(n)) {
      if (k === 'loc' || k === 'start' || k === 'end') continue;
      const v = n[k];
      if (Array.isArray(v)) v.forEach((c) => visit(c, n, k));
      else if (v && typeof v.type === 'string') visit(v, n, k);
    }
  };
  if (isFn(node)) { visit(node.body, node, 'body'); node.params.forEach((p) => visit(p, node, 'params')); } else visit(node, null, null);
}
asts.forEach((ast, i) => {
  for (const st of ast.body) {
    if (st.type === 'FunctionDeclaration') continue;
    const seen = new Set();
    const queue = [{ node: st, via: [] }];
    while (queue.length) {
      const { node, via } = queue.shift();
      const refs = [], calls = [];
      scan(node, refs, calls);
      for (const r of refs) {
        const d = decls.get(r.name);
        if (d && d.file > i) fail(`${files[i]}:${st.loc.start.line} uses ${r.name} from ${files[d.file]}, which loads later${via.length ? ` (via ${via.join(' > ')})` : ''}`);
      }
      for (const c of calls) {
        const d = decls.get(c);
        if (d && d.kind === 'function' && d.file <= i && !seen.has(c)) { seen.add(c); queue.push({ node: d.node, via: [...via, c] }); }
      }
    }
  }
});

if (failed) process.exit(1);
console.log(`✓ ${walk(SRC).length} files parse; ${files.length} window scripts load in a safe order`);
