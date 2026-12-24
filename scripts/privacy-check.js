#!/usr/bin/env node
/**
 * Stops anything private from being published: keys and passwords for other
 * services, and personal email addresses. Run by hand before pushing, and by CI
 * before and after every build.
 *
 *   node scripts/privacy-check.js           the files in git, every commit and who made it
 *   node scripts/privacy-check.js --built   the finished app (dist/installer/…unpacked, or the .app)
 *
 * The code and the build logs are public, so this never prints what it found,
 * only where, and it holds no real address: every email address that isn't on
 * the short list below counts as private.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync, spawn } = require('child_process');

const KEYS = [
  ['a Claude (Anthropic) key', /sk-ant-[A-Za-z0-9_-]{16,}/],
  ['an OpenAI key', /\bsk-(?:proj-[A-Za-z0-9_-]{20,}|[A-Za-z0-9]{40,})/],
  ['a GitHub token', /\bgh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}/],
  ['a Google key', /\bAIza[0-9A-Za-z_-]{35}/],
  ['a Slack token', /\bxox[abprs]-[0-9]{6,}-[0-9A-Za-z-]{10,}/],
  ['an npm token', /\bnpm_[A-Za-z0-9]{36}\b/],
  // Programs that can read private keys contain the heading; a real one has the key after it.
  ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----(?:\s|\\r|\\n)*(?:[A-Za-z-]+: [^\n]*\s+)*[A-Za-z0-9+/=]{40}/],
];
// Programs made by others (Electron, FFmpeg) contain long runs of capitals that look like this one.
const TEXT_KEYS = [...KEYS, ['an Amazon key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/]];

const EMAIL = /[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}/g;
const FINE_EMAIL = /@users\.noreply\.github\.com$|^noreply@(?:github|anthropic)\.com$|@example\.(?:com|org|net)$|@\dx\.\w+$/i;
// Other people's work, with their own public contact addresses in it.
const OTHERS = /(?:^|\/)(?:node_modules|vendor)\/|(?:^|\/)package-lock\.json$|^THIRD_PARTY_NOTICES\.md$|\.min\.js$|(?:LICENSE|SOURCE)[^/]*$/i;

const keysIn = (text, list = TEXT_KEYS) => list.filter(([, re]) => re.test(text)).map(([what]) => what);
const hasEmail = (text) => (text.match(EMAIL) || []).some((e) => !FINE_EMAIL.test(e));
/** What's private in one file: a list of plain descriptions (never the thing itself). */
function privateIn(name, buf) {
  const text = buf.toString('latin1');
  if (text.includes('\0')) return keysIn(text, KEYS);
  const found = keysIn(text);
  if (!OTHERS.test(name) && hasEmail(text)) found.push('an email address');
  return found;
}

/** The files inside an app.asar: a small header (JSON), then the files one after another. */
function* asarFiles(buf) {
  const start = 8 + buf.readUInt32LE(4);
  const walk = function* (node, dir) {
    for (const [name, f] of Object.entries(node.files)) {
      if (f.files) yield* walk(f, `${dir}${name}/`);
      else if (!f.unpacked && !f.link) yield [`${dir}${name}`, buf.subarray(start + +f.offset, start + +f.offset + f.size)];
    }
  };
  yield* walk(JSON.parse(buf.toString('utf8', 16, 16 + buf.readUInt32LE(12))), '');
}

/** Read a big file in overlapping parts, so nothing hides across a seam. */
function* parts(file, size = 32 << 20, overlap = 64 << 10) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(size);
    for (let at = 0, n; (n = fs.readSync(fd, buf, 0, size, at)) > 0; at += size - overlap) {
      yield buf.toString('latin1', 0, n);
      if (n < size) return;
    }
  } finally { fs.closeSync(fd); }
}

const git = (...args) => execFileSync('git', args, { encoding: 'latin1', maxBuffer: 1 << 30 });

async function checkSource(problem) {
  if (git('rev-parse', '--is-shallow-repository').trim() === 'true') throw new Error('Needs the whole history (fetch-depth: 0)');
  let files = 0;
  for (const f of git('ls-files', '-z').split('\0').filter(Boolean)) {
    if (!fs.existsSync(f)) continue;
    files++;
    for (const what of privateIn(f, fs.readFileSync(f))) problem(`${f}: ${what}`);
  }
  // Every commit that would be published: who made it, its message, and what it added or removed.
  const MARK = '\x01commit ';
  const log = spawn('git', ['log', '-p', '-m', '--no-color', '--no-ext-diff', `--format=${MARK}%h%n%an <%ae>%n%cn <%ce>%n%B`, 'HEAD'], { stdio: ['ignore', 'pipe', 'inherit'] });
  const seen = new Set();
  const read = async (child) => {
    let id = '', file = '';
    const said = new Set();
    const say = (what) => { const s = `commit ${id}: ${what}`; if (!said.has(s)) { said.add(s); problem(s); } };
    const ended = new Promise((ok, no) => { child.on('error', no); child.on('close', (code) => (code ? no(new Error(`git log ended with ${code}`)) : ok())); });
    let block = [];
    const flush = () => { // whole added blocks at once: a private key spans several lines
      const text = block.join('\n');
      block = [];
      for (const what of keysIn(text)) say(what);
      if (!OTHERS.test(file) && hasEmail(text)) say('an email address');
    };
    for await (const line of require('readline').createInterface({ input: child.stdout.setEncoding('latin1'), crlfDelay: Infinity })) {
      if (line.startsWith(MARK)) { flush(); id = line.slice(MARK.length); file = ''; seen.add(id); continue; }
      if (line.startsWith('diff --git ')) { flush(); file = line.replace(/^.* b\//, ''); continue; }
      block.push(file ? line.slice(1) : line);
    }
    flush();
    await ended;
  };
  await read(log);
  return `${files} files and ${seen.size} commits`;
}

function checkBuilt(problem, root = path.join(__dirname, '..', 'dist', 'installer')) {
  const apps = fs.existsSync(root) ? fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && /unpacked$|^mac/.test(e.name)) : [];
  if (!apps.length) throw new Error('No finished app found in dist/installer');
  let files = 0, own = 0;
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const f = path.join(dir, e.name), name = path.relative(root, f).replace(/\\/g, '/');
      if (e.isDirectory()) walk(f);
      if (!e.isFile()) continue; // links lead to files that are checked anyway
      files++;
      if (e.name === 'app.asar') {
        for (const [inner, buf] of asarFiles(fs.readFileSync(f))) {
          own++;
          for (const what of privateIn(inner, buf)) problem(`${name} › ${inner}: ${what}`);
        }
      } else {
        const found = new Set();
        for (const text of parts(f)) for (const what of keysIn(text, KEYS)) found.add(what);
        for (const what of found) problem(`${name}: ${what}`);
      }
    }
  };
  for (const a of apps) walk(path.join(root, a.name));
  if (!own) throw new Error("Couldn't find Driftwave's own files in the finished app");
  return `${files} files in ${apps.map((a) => a.name).join(', ')}, and ${own} inside app.asar`;
}

async function main() {
  const problems = [];
  const problem = (p) => problems.push(p);
  const checked = process.argv.includes('--built') ? checkBuilt(problem) : await checkSource(problem);
  if (!problems.length) return console.log(`✓ Nothing private in ${checked}`);
  for (const p of problems) console.error(`✗ ${p}`);
  console.error('\nSomething private may be in here (not shown, because this log can be public). Do not publish it.\nIf it is a key, cancel it at the service it is for: removing it from the code is not enough.');
  process.exitCode = 1;
}
if (require.main === module) main().catch((err) => { console.error(`✗ Privacy check couldn't run: ${err.message}`); process.exitCode = 1; });
module.exports = { asarFiles, checkBuilt, privateIn };
