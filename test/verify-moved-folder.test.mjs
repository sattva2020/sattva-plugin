// Class: the task folder is moved (git mv docs/keystone/<task> → docs/sattva/<task>) after the task's own commits.
// The base stays the one before the move, every task commit made before the move is in the diff, the folder's files
// are counted once (new path only), files a merge from main brought are still not the task's work.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { collect, findBase, taskFiles, git } from '../skills/verify/scripts/collect.mjs';

const roots = [];
after(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));

const OLD = 'docs/keystone/2026-11-27-x';
const NEW = 'docs/sattva/2026-11-27-x';
const PLAN = `${NEW}/plan.md`;
const ci = (root, ...a) => git(root, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a);
function commit(root, files, msg) {
  for (const [f, body] of Object.entries(files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), body); }
  git(root, 'add', '-A');
  ci(root, 'commit', '-q', '--no-verify', '-m', msg);
  return git(root, 'rev-parse', 'HEAD');
}
function move(root) {
  mkdirSync(join(root, 'docs/sattva'), { recursive: true });
  git(root, 'mv', OLD, NEW);
  ci(root, 'commit', '-q', '--no-verify', '-m', 'chore: move the task folder to docs/sattva');
}
const vmd = (base) => `# Verify: x\nDate: 2026-11-28 · Base: ${base.slice(0, 7)} · Verdict: PASS\n## Checks\ncost: verify+fix n/a\n## Report\n- Task 1 — ok — \`src/a.js:1\`\n`;

// plan → task commit (src/a.js) → [merge of main bringing src/m.js] → move of the folder → one more commit (src/b.js)
function repo({ mergeMain = false, verifyBeforeMove = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'ks-moved-'));
  roots.push(root);
  git(root, 'init', '-q', '-b', 'main');
  commit(root, { 'README.md': 'x' }, 'start');
  git(root, 'checkout', '-q', '-b', 'task');
  const p = commit(root, { [`${OLD}/plan.md`]: '# Plan: x\n\nLevel: M · Mode: feature · Status: implementing\nSettings: tests — no\n\n## Tasks\n- [x] 1. a — files: `src/a.js`\n' }, 'docs(plan): x');
  const a = commit(root, { 'src/a.js': '1\n' }, 'feat: a');
  if (verifyBeforeMove) commit(root, { [`${OLD}/verify.md`]: vmd(p) }, 'docs(verify): x');
  if (mergeMain) {
    git(root, 'checkout', '-q', 'main');
    commit(root, { 'src/m.js': 'main\n' }, 'main: m');
    git(root, 'checkout', '-q', 'task');
    ci(root, 'merge', '-q', '--no-ff', '--no-edit', 'main');
  }
  move(root);
  const b = commit(root, { 'src/b.js': '1\n' }, 'feat: b');
  return { root, p, a, b };
}

test('moved task folder: the base is the plan commit and the task commit before the move is in the diff', () => {
  const { root, p, a } = repo();
  const { base } = findBase(root, PLAN);
  assert.equal(base, p);
  const t = taskFiles(root, base, PLAN);
  assert.ok(t.commits.some((c) => c.sha === a), 'the commit made before the move is a task commit');
  assert.deepEqual(t.files, [PLAN, 'src/a.js', 'src/b.js'], 'the folder files once, by the new path');
});

test('moved task folder after a merge of main: files of main are still not the task work', () => {
  const { root, p, a } = repo({ mergeMain: true });
  const { base } = findBase(root, PLAN);
  assert.equal(base, p);
  const t = taskFiles(root, base, PLAN);
  assert.ok(t.commits.some((c) => c.sha === a));
  assert.deepEqual(t.files, [PLAN, 'src/a.js', 'src/b.js']);
});

test('moved task folder: collect lists the folder once and the delta does not count its old paths', () => {
  const { root, p } = repo({ verifyBeforeMove: true });
  const out = collect(root, PLAN);
  assert.match(out, new RegExp(`^base: ${p.slice(0, 7)} `, 'm'));
  assert.ok(!out.includes(OLD), `no old path in the output:\n${out}`);
  // since the last run: the move (the plan by its new path) and src/b.js; verify.md is never counted
  assert.match(out, /^delta: since [0-9a-f]{7} — 2 files changed/m);
});

test('given base in a moved repo: unchanged', () => {
  const { root, a } = repo();
  assert.deepEqual(findBase(root, PLAN, a), { base: a, rule: 'given ref' });
  assert.deepEqual(taskFiles(root, a, PLAN).files, [PLAN, 'src/b.js']);
});

test('a plan never moved: unchanged', () => {
  const r2 = mkdtempSync(join(tmpdir(), 'ks-moved-'));
  roots.push(r2);
  git(r2, 'init', '-q', '-b', 'main');
  commit(r2, { 'README.md': 'x' }, 'start');
  const p = commit(r2, { [PLAN]: '# Plan: x\n' }, 'docs(plan)');
  commit(r2, { 'src/a.js': '1\n' }, 'feat: a');
  assert.equal(findBase(r2, PLAN).base, p);
  assert.deepEqual(taskFiles(r2, p, PLAN).files, ['src/a.js']);
});
