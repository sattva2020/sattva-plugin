// Class: the task folder is moved (git mv docs/keystone → docs/sattva) — the verify script must read the plan's and
// verify.md's history across the rename: the diff base and the run history stay what they were before the move.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { findBase, history, git } from '../skills/verify/scripts/collect.mjs';
import { pace } from '../skills/implement/scripts/rush.mjs';

const roots = [];
after(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));

function commit(root, files, msg) {
  for (const [f, body] of Object.entries(files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), body); }
  git(root, 'add', '-A');
  git(root, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--no-verify', '-m', msg);
  return git(root, 'rev-parse', 'HEAD');
}
const verify = (verdict) => `# Verify: x\nDate: 2026-11-20 · Base: b · Verdict: ${verdict}\n## Checks\ncost: verify+fix n/a\n## Report\nTask 1 — ${verdict === 'FAIL' ? 'wrong' : 'ok'} — a.js:1\n`;

function movedRepo() {
  const root = mkdtempSync(join(tmpdir(), 'ks-follow-'));
  roots.push(root);
  git(root, 'init', '-q', '-b', 'main');
  commit(root, { 'README.md': 'x' }, 'start');
  const old = 'docs/keystone/2026-11-20-x';
  // the plan commit also touches a file outside the task folder → base = P^ (the rule the rename used to hit wrongly)
  const p = commit(root, { [`${old}/plan.md`]: '# Plan: x\n\nLevel: M · Mode: feature · Status: implementing\nSettings: tests — yes\n', 'docs/index.md': 'x' }, 'docs(plan)');
  commit(root, { 'src/a.js': '1' }, 'feat: a');
  commit(root, { [`${old}/verify.md`]: verify('FAIL') }, 'docs(verify): x');
  commit(root, { 'src/a.js': '2' }, 'fix: a');
  commit(root, { [`${old}/verify.md`]: verify('PASS') }, 'docs(verify): x');
  const before = { base: findBase(root, `${old}/plan.md`).base, history: history(root, `${old}/plan.md`) };
  mkdirSync(join(root, 'docs/sattva'), { recursive: true });
  git(root, 'mv', old, 'docs/sattva/2026-11-20-x');
  git(root, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--no-verify', '-m', 'chore: move docs/keystone to docs/sattva');
  return { root, p, before, plan: 'docs/sattva/2026-11-20-x/plan.md' };
}

test('after the folder move, the base without a given ref is the one before the move', () => {
  const { root, p, before, plan } = movedRepo();
  assert.equal(before.base, git(root, 'rev-parse', `${p}^`));
  const { base, rule } = findBase(root, plan);
  assert.equal(base, before.base, `rule: ${rule}`);
});

test('after the folder move, Pace: rush added after approval is still seen as added after approval', () => {
  const root = mkdtempSync(join(tmpdir(), 'ks-follow-'));
  roots.push(root);
  git(root, 'init', '-q', '-b', 'main');
  const old = 'docs/keystone/2026-11-20-y/plan.md';
  const head = (extra) => `# Plan: y\n\nLevel: M · Mode: feature · Status: approved\n${extra}Settings: tests — yes\n\n## Original Request\nx\n`;
  commit(root, { [old]: head('') }, 'docs(plan): approved');
  commit(root, { [old]: head('Pace: rush\n') }, 'docs(plan): pace');
  mkdirSync(join(root, 'docs/sattva'), { recursive: true });
  git(root, 'mv', 'docs/keystone/2026-11-20-y', 'docs/sattva/2026-11-20-y');
  git(root, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--no-verify', '-m', 'chore: move');
  assert.equal(pace('docs/sattva/2026-11-20-y/plan.md', { cwd: root, env: {} }), 'pace: normal — added after approval');
});

test('after the folder move, --history keeps the runs made under the old path', () => {
  const { root, before, plan } = movedRepo();
  assert.match(before.history[0], /^history: 2 runs · FAIL 1/);
  assert.deepEqual(history(root, plan), before.history);
});
