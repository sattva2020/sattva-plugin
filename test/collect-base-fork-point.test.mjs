// Class: the plan is older than the branch verify runs on (it came with main, or a merged task went on in a new branch).
// The old base walked main's own line back to the plan and counted dozens of other tasks' commits as this task's.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { findBase, taskFiles, git } from '../skills/verify/scripts/collect.mjs';

const PLAN = 'docs/sattva/2026-12-01-x/plan.md';
const roots = [];
after(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));

function commit(root, files, msg) {
  for (const [f, body] of Object.entries(files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), body); }
  git(root, 'add', '-A');
  git(root, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--no-verify', '-m', msg);
  return git(root, 'rev-parse', 'HEAD');
}
const merge = (root, ref) => git(root, '-c', 'user.name=t', '-c', 'user.email=t@t', 'merge', '-q', '--no-ff', '--no-edit', ref);
function repo() {
  const root = mkdtempSync(join(tmpdir(), 'ks-fork-'));
  roots.push(root);
  git(root, 'init', '-q', '-b', 'main');
  commit(root, { 'README.md': 'x' }, 'start');
  return root;
}
const plan = '# Plan: x\n\nLevel: M · Mode: feature · Status: implementing\nSettings: tests — yes\n';

test('the plan came with main: the base is the fork point, main\'s own commits are not the task\'s', () => {
  const root = repo();
  // the task's first round on its branch, merged into main
  git(root, 'checkout', '-q', '-b', 'task');
  commit(root, { [PLAN]: plan }, 'docs(plan)');
  commit(root, { 'src/a.js': '1' }, 'feat: a');
  git(root, 'checkout', '-q', 'main');
  commit(root, { 'other/x.js': '1' }, 'feat: another task');
  merge(root, 'task');
  commit(root, { 'other/y.js': '1' }, 'feat: another task again');
  // a fix round on a new branch; main moves on and is merged in: the fork point is then main's merged tip
  git(root, 'checkout', '-q', '-b', 'fix');
  commit(root, { 'src/a.js': '2' }, 'fix: a');
  git(root, 'checkout', '-q', 'main');
  const fork = commit(root, { 'other/z.js': '1' }, 'feat: a third task');
  git(root, 'checkout', '-q', 'fix');
  merge(root, 'main');
  commit(root, { 'src/b.js': '1' }, 'fix: b');

  const { base, rule } = findBase(root, PLAN);
  assert.equal(base, fork);
  assert.match(rule, /^fork point from main — the plan is older than this branch; give a base ref/);
  assert.deepEqual(taskFiles(root, base).files, ['src/a.js', 'src/b.js']);
});

test('the plan committed straight on main before the branch: main\'s commits before the fork point are not counted', () => {
  const root = repo();
  commit(root, { [PLAN]: plan }, 'docs(plan)');
  commit(root, { 'other/x.js': '1' }, 'feat: another task');
  const fork = git(root, 'rev-parse', 'HEAD');
  git(root, 'checkout', '-q', '-b', 'work');
  commit(root, { 'src/a.js': '1' }, 'feat: a');
  assert.equal(findBase(root, PLAN).base, fork);
  assert.deepEqual(taskFiles(root, fork).files, ['src/a.js']);
});

test('the plan on its own branch, main merged in: the old rule stays, merged files are not counted', () => {
  const root = repo();
  git(root, 'checkout', '-q', '-b', 'task');
  const p = commit(root, { [PLAN]: plan }, 'docs(plan)');
  commit(root, { 'src/a.js': '1' }, 'feat: a');
  git(root, 'checkout', '-q', 'main');
  commit(root, { 'other/x.js': '1' }, 'feat: another task');
  git(root, 'checkout', '-q', 'task');
  merge(root, 'main');
  const { base, rule } = findBase(root, PLAN);
  assert.equal(base, p);
  assert.match(rule, /parent of the first commit after the plan/);
  assert.deepEqual(taskFiles(root, base).files, ['src/a.js']);
});

test('on main itself, and on a branch main already contains, the old rule stays; a given ref still wins', () => {
  const root = repo();
  const p = commit(root, { [PLAN]: plan }, 'docs(plan)');
  commit(root, { 'src/a.js': '1' }, 'feat: a');
  assert.equal(findBase(root, PLAN).base, p);
  git(root, 'checkout', '-q', '-b', 'merged');
  assert.equal(findBase(root, PLAN).base, p);
  commit(root, { 'src/b.js': '1' }, 'feat: b');
  assert.equal(findBase(root, PLAN, p).base, p);
});
