// `collect.mjs --base` and the base of /sattva:security (plan verify-infra, Task 5).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { findBase, git } from '../skills/verify/scripts/collect.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const COLLECT = join(ROOT, 'skills', 'verify', 'scripts', 'collect.mjs');
const PLAN = 'docs/sattva/2026-12-01-x/plan.md';
const plan = '# Plan: x\n\nLevel: M · Mode: feature · Status: implementing\nSettings: tests — yes\n';
const roots = [];
after(() => roots.forEach((r) => { try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } }));

function commit(root, files, msg) {
  for (const [f, body] of Object.entries(files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), body); }
  git(root, 'add', '-A');
  git(root, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--no-verify', '-m', msg);
  return git(root, 'rev-parse', 'HEAD');
}
const merge = (root, ref) => git(root, '-c', 'user.name=t', '-c', 'user.email=t@t', 'merge', '-q', '--no-ff', '--no-edit', ref);
function repo() {
  const root = mkdtempSync(join(tmpdir(), 'ks-secbase-'));
  roots.push(root);
  git(root, 'init', '-q', '-b', 'main');
  commit(root, { 'README.md': 'x' }, 'start');
  return root;
}
const run = (root, ...args) => spawnSync(process.execPath, [COLLECT, PLAN, ...args], { cwd: root, encoding: 'utf8' });

test('a plain repository: --base is the full sha findBase gives, one line, nothing else runs', () => {
  const root = repo();
  commit(root, { [PLAN]: plan }, 'docs(plan)');
  commit(root, { 'src/a.js': '1' }, 'feat: a');
  const want = findBase(root, PLAN);
  const r = run(root, '--base');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), `base: ${want.base} — ${want.rule}`);
  assert.match(want.base, /^[0-9a-f]{40}$/);
  assert.equal(r.stdout.trim().split('\n').length, 1);
});

test('a plan older than the branch: the fork point and the words `fork point from main`', () => {
  const root = repo();
  git(root, 'checkout', '-q', '-b', 'task');
  commit(root, { [PLAN]: plan }, 'docs(plan)');
  commit(root, { 'src/a.js': '1' }, 'feat: a');
  git(root, 'checkout', '-q', 'main');
  commit(root, { 'other/x.js': '1' }, 'feat: another task');
  merge(root, 'task');
  git(root, 'checkout', '-q', '-b', 'fix');
  commit(root, { 'src/a.js': '2' }, 'fix: a');
  git(root, 'checkout', '-q', 'main');
  const fork = commit(root, { 'other/z.js': '1' }, 'feat: a third task');
  git(root, 'checkout', '-q', 'fix');
  merge(root, 'main');
  commit(root, { 'src/b.js': '1' }, 'fix: b');
  const r = run(root, '--base');
  assert.ok(r.stdout.startsWith(`base: ${fork} — fork point from main`), r.stdout);
});

test('a given ref: `given ref`', () => {
  const root = repo();
  const start = git(root, 'rev-parse', 'HEAD');
  commit(root, { [PLAN]: plan }, 'docs(plan)');
  commit(root, { 'src/a.js': '1' }, 'feat: a');
  assert.equal(run(root, start, '--base').stdout.trim(), `base: ${start} — given ref`);
});

test('an unknown plan: `error:` and exit 1', () => {
  const root = repo();
  const r = run(root, '--base');
  assert.match(r.stdout, /^error: /);
  assert.equal(r.status, 1);
});

test('skills/security/SKILL.md takes the base from collect.mjs --base, allows only that read-only form, and no longer walks git history itself', () => {
  const t = readFileSync(join(ROOT, 'skills', 'security', 'SKILL.md'), 'utf8').replace(/\r/g, '');
  assert.ok(t.includes('collect.mjs') && t.includes('--base'));
  assert.ok(!t.includes('git log --follow --diff-filter=A --format=%H'));
  const allowed = t.split('\n').find((l) => l.startsWith('allowed-tools:'));
  const pats = allowed.match(/Bash\(node [^)]*collect\.mjs[^)]*\)/g) || [];
  assert.deepEqual(pats, ['Bash(node *collect.mjs* --base)']);
});
