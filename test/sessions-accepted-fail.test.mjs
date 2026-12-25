// Defect (docs/sattva/2026-12-13-orchestrator-panel/live-run.md:57): a plan verified with its FAIL findings accepted got
// `/sattva:fix verify` from the triage instead of its open release steps. facts() now reads the acceptance in verify.md.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { classify, facts } from '../skills/sessions/scripts/triage.mjs';

const DIR = 'docs/sattva/2026-12-13-v';
const roots = [];
after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
const git = (cwd, ...a) => { const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };

test('verified with accepted findings: no /sattva:fix verify, the release step waits', () => {
  const root = mkdtempSync(join(tmpdir(), 'ks-accepted-')); roots.push(root);
  const main = join(root, 'main'); mkdirSync(main);
  git(main, 'init', '-q', '-b', 'main');
  writeFileSync(join(main, 'README.md'), 'x\n');
  git(main, 'add', '-A'); git(main, 'commit', '-q', '--no-verify', '-m', 'start');
  const wt = join(root, 'child');
  git(main, 'worktree', 'add', '-q', '-b', 'claude/child', wt);
  mkdirSync(join(wt, DIR), { recursive: true });
  writeFileSync(join(wt, DIR, 'plan.md'), '# Plan: v\n\nLevel: L · Mode: feature · Status: verified\n\n## Tasks\n- [x] 1. a\n\n## Release\n- [ ] R1. push\n');
  writeFileSync(join(wt, DIR, 'verify.md'), '# Verify\nDate: 2026-12-13 · Base: a · Verdict: FAIL\n\n## Rows\nAccepted finding by owner 2026-12-13: Row 1\n');
  git(wt, 'add', '-A'); git(wt, 'commit', '-q', '--no-verify', '-m', 'verified, accepted');
  const s = { sessionId: 'local_c', title: 'child', parentSessionId: 'me', state: 'idle', worktreePath: wt, originCwd: main, branch: 'claude/child', sourceBranch: 'main' };
  assert.equal(facts(s).plans[0].verdict, null);
  const out = classify([{ sessionId: 'me' }, s], { self: 'me' });
  assert.deepEqual(out.message, [], 'an accepted plan was sent a fix');
  assert.equal(out.waiting[0]?.code, 'release');
});
