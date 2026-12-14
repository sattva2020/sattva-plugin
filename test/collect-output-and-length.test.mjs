// collect.mjs: a big output is not a timeout, and a long list of changed files is not a failed check.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname, delimiter } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as collector from '../skills/verify/scripts/collect.mjs';

const { git } = collector;
const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'verify', 'scripts', 'collect.mjs');
const PLAN = 'docs/sattva/2026-12-10-x/plan.md';
const WIN = process.platform === 'win32';

const roots = [];
after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
function put(root, files) {
  for (const [f, body] of Object.entries(files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), body); }
}
function commit(root, files, msg) {
  put(root, files);
  git(root, 'add', '-A');
  git(root, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--no-verify', '-m', msg);
}
// a repository with a plan, then one more commit with the task's files
function repo(start, change = { 'src/a.js': '1' }) {
  const root = mkdtempSync(join(tmpdir(), 'ks-big-'));
  roots.push(root);
  git(root, 'init', '-q', '-b', 'main');
  commit(root, { 'README.md': 'x', '.gitignore': 'node_modules\nbin\n*.log\n', ...start }, 'start');
  commit(root, { [PLAN]: '# Plan: x\n\nLevel: M · Mode: feature · Status: implementing\nSettings: tests — yes\n' }, 'docs(plan)');
  commit(root, change, 'feat: a');
  return root;
}
const run = (root, env = {}) => spawnSync(process.execPath, [SCRIPT, PLAN], { cwd: root, encoding: 'utf8', maxBuffer: 1e8, env: { ...process.env, ...env } });
const line = (out, kind) => out.split('\n').find((l) => l.startsWith(`${kind}: `)) ?? `no ${kind} line in: ${out}`;
const npmTest = (js) => ({ 'package.json': JSON.stringify({ scripts: { test: 'node t.js' } }), 't.js': js });

test('3 MB of output (1.5 million short lines) and exit code 0 is a pass, and the tail is the real end', () => {
  const root = repo(npmTest("console.log(('x' + String.fromCharCode(10)).repeat(1.5e6)); console.log('# pass 30000');"));
  const r = run(root);
  assert.equal(line(r.stdout, 'test'), 'test: npm test → pass');
  assert.match(r.stdout, /^ {4}`# pass 30000`$/m);
});

test('3 MB of output and exit code 1 is a fail, not a timeout', () => {
  const root = repo(npmTest("for (let i = 0; i < 30000; i++) console.log('x'.repeat(100)); console.log('boom'); process.exitCode = 1;"));
  const r = run(root);
  assert.equal(line(r.stdout, 'test'), 'test: npm test → fail');
  assert.match(r.stdout, /^ {4}`boom`$/m);
});

test('a real timeout is still called a timeout', () => {
  const root = repo(npmTest("console.log('x'.repeat(1000)); setTimeout(() => {}, 4000);"));
  assert.equal(line(run(root, { SATTVA_CHECK_TIMEOUT_MS: '500' }).stdout, 'test'),
    'test: npm test → not run (timeout after 0.5 s — raise SATTVA_CHECK_TIMEOUT_MS)');
});

test('3 MB of uncommitted changes do not break the git calls', () => {
  const root = repo({ 'big.txt': 'a\n' });
  writeFileSync(join(root, 'big.txt'), `${'y'.repeat(99)}\n`.repeat(30000));
  const r = run(root);
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /^files: 2 \(1 uncommitted\)$/m);
});

test('each way a command does not finish has its own name', () => {
  const node = (js, opts) => spawnSync(process.execPath, ['-e', js], { encoding: 'utf8', ...opts });
  const reason = (r) => collector.notRunReason(r, 'tool');
  assert.match(reason(node("process.stdout.write('x'.repeat(5000))", { maxBuffer: 1000 })), /^output over /);
  assert.match(reason(node('setTimeout(() => {}, 4000)', { timeout: 200 })), /^timeout after /);
  assert.equal(reason({ status: null, signal: 'SIGKILL' }), 'killed by SIGKILL');
  assert.equal(reason(spawnSync('no-such-tool-ks', [], { encoding: 'utf8' })), 'tool not found');
  for (const code of ['E2BIG', 'ENAMETOOLONG']) assert.equal(reason({ status: null, signal: null, error: { code } }), 'command line too long');
  assert.equal(reason({ status: null, signal: null, error: { code: 'EACCES' } }), 'could not start: EACCES');
  assert.equal(reason({ status: 0, signal: null }), null);
  assert.equal(reason({ status: 1, signal: null }), null);
});

// A fake linter: writes down the files it got, reports every file whose text has BAD.
const FAKE = `const fs = require('fs');
const files = process.argv.slice(2).filter((a) => a !== 'check');
fs.appendFileSync('calls.log', JSON.stringify(files) + '\\n');
const bad = files.filter((f) => fs.readFileSync(f, 'utf8').includes('BAD'));
for (const f of bad) console.log(f + ': BAD');
if (bad.length) { console.log(bad.length + ' problems'); process.exitCode = 1; }
`;
function fakeTool(root, dir, name) {
  const js = join(root, dir, `${name}.js`);
  put(root, { [`${dir}/${name}.js`]: FAKE, [`${dir}/${name}`]: `#!/bin/sh\nexec node "${js}" "$@"\n` });
  chmodSync(join(root, dir, name), 0o755);
  if (WIN) writeFileSync(join(root, dir, `${name}.cmd`), `@node "${js}" %*\r\n`);
}
// `(group)` and a space: npx escapes them once more, so the line it starts is longer than ours
const longPaths = (n, ext) => Array.from({ length: n }, (_, i) =>
  `src/app/(a) (b) (c) (d)/(dashboard)/a folder/some-long-feature-name/components/nested/very-long-component-name-${String(i).padStart(4, '0')}.${ext}`);
const calls = (root) => readFileSync(join(root, 'calls.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));

const TOOLS = {
  // 100 files: over the 8191 characters of cmd.exe; 320: over the 32767 of Windows itself
  eslint: { n: 100, ext: 'js', start: { 'eslint.config.js': '' }, dir: 'node_modules/.bin', shown: 'npx --no-install eslint' },
  ruff: { n: 320, ext: 'py', start: { 'pyproject.toml': '[tool.ruff]\n' }, dir: 'bin', shown: 'ruff check' },
};
for (const [name, t] of Object.entries(TOOLS)) {
  const lint = (files) => {
    const root = repo(t.start, files);
    fakeTool(root, t.dir, name);
    const key = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH');
    const r = run(root, { [key]: `${join(root, t.dir)}${delimiter}${process.env[key]}` });
    return { root, out: r.stdout };
  };
  test(`${name}: ${t.n} long paths pass, one line, every file checked once`, () => {
    const files = longPaths(t.n, t.ext);
    const { root, out } = lint(Object.fromEntries(files.map((f) => [f, 'ok'])));
    assert.equal(line(out, 'lint'), `lint: ${t.shown} ${files.map((f) => `\`${f}\``).join(' ')} → pass`);
    assert.equal(out.split('\n').filter((l) => l.startsWith('lint: ')).length, 1);
    assert.deepEqual(calls(root).flat(), files);
  });

  test(`${name}: an error in the first and in the last portion is a fail that shows both`, () => {
    const files = longPaths(100, t.ext);
    const { out } = lint(Object.fromEntries(files.map((f, i) => [f, i === 0 || i === 99 ? 'BAD' : 'ok'])));
    assert.match(line(out, 'lint'), / → fail$/);
    assert.ok(out.includes(`    \`${files[0]}: BAD\``) && out.includes(`    \`${files[99]}: BAD\``), out.slice(-1500));
  });
}

test('a few files still go in one call', () => {
  const root = repo({ 'eslint.config.js': '' }, { 'src/a.js': 'ok', 'src/b.js': 'ok' });
  fakeTool(root, 'node_modules/.bin', 'eslint');
  assert.equal(line(run(root).stdout, 'lint'), 'lint: npx --no-install eslint `src/a.js` `src/b.js` → pass');
  assert.ok(existsSync(join(root, 'calls.log')));
  assert.deepEqual(calls(root), [['src/a.js', 'src/b.js']]);
});
