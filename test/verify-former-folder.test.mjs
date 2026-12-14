// fix verify (review 1): a former folder of plan.md is the task folder under another parent — same name, same depth.
// A plan moved out of an ancestor (docs/plan.md → docs/sattva/t/plan.md) must not hide that ancestor's files.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { collect, taskFiles, git } from '../skills/verify/scripts/collect.mjs';

const roots = [];
after(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));
const ci = (root, ...a) => git(root, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a);
function commit(root, files, msg) {
  for (const [f, body] of Object.entries(files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), body); }
  git(root, 'add', '-A');
  ci(root, 'commit', '-q', '--no-verify', '-m', msg);
  return git(root, 'rev-parse', 'HEAD');
}
const PLAN_BODY = '# Plan: x\n\nLevel: M · Mode: feature · Status: implementing\nSettings: tests — no\n\n## Tasks\n- [x] 1. a — files: `docs/architecture.md`\n';

function moved(from, to) {
  const root = mkdtempSync(join(tmpdir(), 'ks-former-'));
  roots.push(root);
  git(root, 'init', '-q', '-b', 'main');
  const base = commit(root, { 'README.md': 'x', 'docs/architecture.md': 'a\n' }, 'start');
  commit(root, { [from]: PLAN_BODY }, 'docs(plan): x');
  mkdirSync(join(root, dirname(to)), { recursive: true });
  git(root, 'mv', from, to);
  ci(root, 'commit', '-q', '--no-verify', '-m', 'chore: move');
  commit(root, { 'docs/architecture.md': 'b\n' }, 'feat: architecture');
  return { root, base };
}

test('a plan moved out of an ancestor folder keeps that folder\'s files in the task', () => {
  const { root, base } = moved('docs/plan.md', 'docs/sattva/t/plan.md');
  const { files } = taskFiles(root, base, 'docs/sattva/t/plan.md');
  assert.ok(files.includes('docs/architecture.md'), `files: ${files.join(', ')}`);
  const out = collect(root, 'docs/sattva/t/plan.md', base);
  assert.match(out, /`docs\/architecture\.md`/);
});

test('a plan moved out of the repository root keeps every root file', () => {
  const { root, base } = moved('plan.md', 'docs/sattva/t/plan.md');
  const { files } = taskFiles(root, base, 'docs/sattva/t/plan.md');
  assert.ok(files.includes('docs/architecture.md'), `files: ${files.join(', ')}`);
});

test('a task folder moved between parents is still counted once (new path only)', () => {
  const { root, base } = moved('docs/keystone/t/plan.md', 'docs/sattva/t/plan.md');
  const { files } = taskFiles(root, base, 'docs/sattva/t/plan.md');
  assert.ok(!files.some((f) => f.startsWith('docs/keystone/')), `files: ${files.join(', ')}`);
  assert.ok(files.includes('docs/architecture.md'));
});
