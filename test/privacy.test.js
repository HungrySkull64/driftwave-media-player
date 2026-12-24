'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { checkBuilt, privateIn } = require('../scripts/privacy-check');

// Made-up examples, put together here so this file doesn't set off the check itself.
const CLAUDE = ['sk', 'ant', 'api03', 'x'.repeat(40)].join('-');
const PEM = `-----BEGIN RSA PRIVATE ${'KEY'}-----\n${'Ab1+'.repeat(16)}\n`;
const MAIL = ['someone', 'mail.test.ca'].join('@');
const look = (text, name = 'src/a.js') => privateIn(name, Buffer.from(text));

test('keys are found, in text and in programs', () => {
  assert.deepEqual(look(`const k = '${CLAUDE}';`), ['a Claude (Anthropic) key']);
  assert.deepEqual(look(`\0\0${CLAUDE}\0`), ['a Claude (Anthropic) key']);
  assert.deepEqual(look(CLAUDE, 'node_modules/x/a.js'), ['a Claude (Anthropic) key']);
  assert.deepEqual(look(`ghp_${'a1'.repeat(18)}`), ['a GitHub token']);
  assert.deepEqual(look(PEM), ['a private key']);
});
test('things that only look like keys are left alone', () => {
  assert.deepEqual(look(`-----BEGIN RSA PRIVATE ${'KEY'}----------BEGIN EC PRIVATE ${'KEY'}-----\0`), []);
  assert.deepEqual(look(`\0AKIA${'Q'.repeat(16)}\0`), []);
  assert.deepEqual(look('ask-anything sk-ant- ghp_short'), []);
});
test('personal email addresses are found, public and example ones are fine', () => {
  assert.deepEqual(look(`by ${MAIL}`), ['an email address']);
  assert.deepEqual(look('noreply@github.com 1+Someone@users.noreply.github.com me@example.com icon@2x.png'), []);
  assert.deepEqual(look(`by ${MAIL}`, 'node_modules/x/README.md'), []);
});
test('a commit is checked for its author, and nothing private is printed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'privacy-'));
  try {
    const git = (mail, ...a) => execFileSync('git', ['-c', 'user.name=T', '-c', `user.email=${mail}`, '-c', 'commit.gpgsign=false', ...a], { cwd: dir, stdio: 'pipe' });
    const run = () => spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'privacy-check.js')], { cwd: dir, encoding: 'utf8' });
    git('t@example.com', 'init', '-q');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'hello\n');
    git('t@example.com', 'add', '.');
    git('t@example.com', 'commit', '-qm', 'one');
    assert.equal(run().status, 0);
    git(MAIL, 'commit', '-qm', 'two', '--allow-empty');
    let r = run();
    assert.equal(r.status, 1);
    assert.match(r.stderr, /commit \w+: an email address/);
    assert.ok(!(r.stdout + r.stderr).includes(MAIL));
    git('t@example.com', 'reset', '-q', '--hard', 'HEAD~1');
    // Added and taken out again: still in the history.
    fs.writeFileSync(path.join(dir, 'a.txt'), `${PEM}${CLAUDE}\n`);
    git('t@example.com', 'commit', '-qam', 'three');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'hello\n');
    git('t@example.com', 'commit', '-qam', 'four');
    r = run();
    assert.equal(r.status, 1);
    assert.match(r.stderr, /a Claude \(Anthropic\) key/);
    assert.match(r.stderr, /a private key/);
    assert.ok(!(r.stdout + r.stderr).includes(CLAUDE));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('a missing build is an error, not a pass', () => {
  assert.throws(() => checkBuilt(() => {}, path.join(os.tmpdir(), 'no-such-build')), /No finished app/);
});
