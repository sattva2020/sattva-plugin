// Defect (docs/sattva/2026-12-13-orchestrator-panel/live-run.md:54): 9 tasks of `main` were counted to a session cut from an
// unmerged branch — main merged into its branch brought main's plan commits into `<source>..<branch>`.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { facts } from '../skills/sessions/scripts/triage.mjs';

const roots = [];
after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
const git = (cwd, ...a) => { const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
const commit = (cwd, file, msg) => {
  mkdirSync(dirname(join(cwd, file)), { recursive: true });
  writeFileSync(join(cwd, file), `# Plan: ${msg}\n\nLevel: M · Mode: feature · Status: implementing\n\n## Tasks\n- [ ] 1. a\n`);
  git(cwd, 'add', '-A'); git(cwd, 'commit', '-q', '--no-verify', '-m', msg);
};

test('a session on an unmerged base does not get the plans that main brought into its branch', () => {
  const root = mkdtempSync(join(tmpdir(), 'ks-source-')); roots.push(root);
  const main = join(root, 'main'); mkdirSync(main);
  git(main, 'init', '-q', '-b', 'main');
  commit(main, 'README.md', 'start');
  const wa = join(root, 'a'); // the unmerged base, in a linked worktree: the main branch is read through its commondir
  git(main, 'worktree', 'add', '-q', '-b', 'a', wa);
  commit(wa, 'docs/sattva/2026-12-01-a/plan.md', 'plan a');
  const wb = join(root, 'b');
  git(wa, 'worktree', 'add', '-q', '-b', 'b', wb);
  commit(wb, 'docs/sattva/2026-12-02-b/plan.md', 'plan b');
  commit(main, 'docs/sattva/2026-12-03-m/plan.md', 'plan on main');
  git(wb, 'merge', '-q', '--no-edit', 'main');
  const s = { sessionId: 'local_b', worktreePath: wb, originCwd: wa, branch: 'b', sourceBranch: 'a' };
  assert.deepEqual(facts(s).plans.map((p) => p.name), ['2026-12-02-b']);
});
