// collect: the `sattva tests:` line of the project's own runner is shown in the `test:` line and is never reused (plan fast-tests, Task 6).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { collect, git } from '../skills/verify/scripts/collect.mjs';

const PLAN = 'docs/sattva/2026-12-14-x/plan.md';
const top = mkdtempSync(join(tmpdir(), 'ks-tline-'));
after(() => { try { rmSync(top, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
const commit = (root, files, msg) => {
  for (const [f, body] of Object.entries(files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), body); }
  git(root, 'add', '-A');
  git(root, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--no-verify', '-m', msg);
};
// a project whose test script counts its own runs in a file outside the repository and prints `line` (or nothing)
function project(name, { line, exit = 0 }) {
  const root = join(top, name), count = join(top, `${name}.count`).replace(/\\/g, '/');
  mkdirSync(root);
  git(root, 'init', '-q', '-b', 'main');
  const script = `import { appendFileSync } from 'node:fs'; appendFileSync(${JSON.stringify(count)}, 'x');\n${line ? `console.log(${JSON.stringify(line)});\n` : 'console.log("1 test passed");\n'}process.exit(${exit});\n`;
  commit(root, { 't.mjs': script, 'package.json': JSON.stringify({ scripts: { test: 'node t.mjs' } }), [PLAN]: '# Plan: x\n\nLevel: M · Mode: feature · Status: implementing\nSettings: tests — yes\n' }, 'start');
  return { root, runs: () => (existsSync(count) ? readFileSync(count, 'utf8').length : 0), line: () => collect(root, PLAN).match(/^test: .*$/m)[0] };
}
const RUNNER = 'sattva tests: 104 files — 90 counted (812 tests; records of 3e906bf 2026-12-14), 14 run (167 tests): pass · git processes 3120 · 41 s';

test('a runner line is appended to the `test:` line, and the command runs again on the next call', () => {
  const p = project('with', { line: RUNNER });
  assert.equal(p.line(), `test: npm test → pass — ${RUNNER}`);
  assert.equal(p.line(), `test: npm test → pass — ${RUNNER}`, 'never "(reused: …)"');
  assert.equal(p.runs(), 2);
});

test('a project without the line keeps the old text and the old reuse of a pass', () => {
  const p = project('without', {});
  assert.equal(p.line(), 'test: npm test → pass');
  assert.match(p.line(), /^test: npm test → pass \(reused: code unchanged since that run\)$/);
  assert.equal(p.runs(), 1);
});

test('a failing run with the line shows it after `fail`', () => {
  const p = project('failing', { line: 'sattva tests: 3 files — 0 counted (no record), 3 run (3 tests): fail (1 files: a.test.mjs) · git processes 1 · 1 s', exit: 1 });
  assert.match(p.line(), /^test: npm test → fail — sattva tests: 3 files .* fail \(1 files: a\.test\.mjs\)/);
});
