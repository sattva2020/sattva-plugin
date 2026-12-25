// Defect (sattva-sessions.json of the main checkout, record of 2026-12-15): the triage sent a child `/sattva:implement`, a
// skill only a person can start (disable-model-invocation), so the child could not run it. Now such a step waits for the person.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TRIAGE = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'sessions', 'scripts', 'triage.mjs');
const PLAN = 'docs/sattva/2026-12-15-x/plan.md';
const roots = [];
after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
const git = (cwd, ...a) => { const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };

test('an approved plan with open tasks: the triage sends no /sattva:implement, the step waits for the person', () => {
  const root = mkdtempSync(join(tmpdir(), 'ks-human-')); roots.push(root);
  const main = join(root, 'main'); mkdirSync(main);
  git(main, 'init', '-q', '-b', 'main');
  writeFileSync(join(main, 'README.md'), 'x\n');
  git(main, 'add', '-A'); git(main, 'commit', '-q', '--no-verify', '-m', 'start');
  const wt = join(root, 'child');
  git(main, 'worktree', 'add', '-q', '-b', 'claude/child', wt);
  mkdirSync(join(wt, dirname(PLAN)), { recursive: true });
  writeFileSync(join(wt, PLAN), '# Plan: x\n\nLevel: M · Mode: feature · Status: approved\n\n## Tasks\n- [ ] 1. a\n');
  git(wt, 'add', '-A'); git(wt, 'commit', '-q', '--no-verify', '-m', 'plan');
  const sessions = join(root, 'sessions.json');
  writeFileSync(sessions, JSON.stringify([{ sessionId: 'me' }, { sessionId: 'local_c', title: 'child', parentSessionId: 'me', state: 'idle', worktreePath: wt, originCwd: main, branch: 'claude/child', sourceBranch: 'main' }]));
  const r = spawnSync(process.execPath, [TRIAGE, 'classify', sessions, '--self', 'me'], { cwd: main, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out.message, [], 'a step the child cannot start was sent');
  assert.deepEqual([out.waiting[0]?.code, out.waiting[0]?.arg], ['human', `/sattva:implement ${PLAN}`]);
});
