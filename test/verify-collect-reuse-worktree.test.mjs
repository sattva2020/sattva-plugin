// A green run on unchanged code is not repeated. In a linked worktree it always was: `git rev-parse --git-path` answers with an
// absolute path there, `join(cwd, …)` glued it to the folder, and the failed write was swallowed, so nothing was ever kept.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { collect, git } from '../skills/verify/scripts/collect.mjs';

const PLAN = 'docs/sattva/2026-12-14-x/plan.md';
const top = mkdtempSync(join(tmpdir(), 'ks-reuse-'));
after(() => { try { rmSync(top, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
const commit = (root, files, msg) => {
  for (const [f, body] of Object.entries(files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), body); }
  git(root, 'add', '-A');
  git(root, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--no-verify', '-m', msg);
};

test('collect: in a linked worktree a pass is reused while the code is unchanged, and measured again after a change', () => {
  const main = join(top, 'main'), wt = join(top, 'wt');
  mkdirSync(main);
  git(main, 'init', '-q', '-b', 'main');
  commit(main, { 'src/a.js': '1', 'package.json': JSON.stringify({ scripts: { test: 'node -e "process.exit(0)"' } }) }, 'start');
  git(main, 'worktree', 'add', '-q', '-b', 'task', wt);
  commit(wt, { [PLAN]: '# Plan: x\n\nLevel: M · Mode: feature · Status: implementing\nSettings: tests — yes\n' }, 'docs(plan)');
  commit(wt, { 'src/a.js': '2' }, 'feat: a');
  const line = () => collect(wt, PLAN).match(/^test: .*$/m)[0];
  assert.match(line(), /^test: npm test → pass$/, 'the first run measures');
  assert.match(line(), /^test: npm test → pass \(reused: code unchanged since that run\)/);
  commit(wt, { 'docs/sattva/2026-12-14-x/verify.md': 'x' }, 'docs(verify)');
  assert.match(line(), /\(reused/, 'a new HEAD with the same code');
  assert.equal(git(wt, 'status', '--porcelain'), '', 'nothing is written into the worktree');
  writeFileSync(join(wt, 'src/a.js'), '3');
  assert.match(line(), /^test: npm test → pass$/, 'a code change drops it');
});
