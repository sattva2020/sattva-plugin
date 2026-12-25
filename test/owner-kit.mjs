// owner: part of the test file split for speed (plan fast-tests, Task 9). Helpers shared by the parts: owner-kit.mjs; the tests and their assertions are unchanged.

import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir, hostname } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { take, beat, release, show, STALE_MS } from '../skills/implement/scripts/owner.mjs';
import { commitAll, initRepo } from './git-copies.mjs';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const SCRIPT = join(ROOT, 'skills', 'implement', 'scripts', 'owner.mjs');

export const X = 'docs/sattva/2026-11-01-x/plan.md';

export const Y = 'docs/sattva/2026-11-02-y/plan.md';

export const T0 = Date.parse('2026-11-15T10:00:00Z');

export const ENV = { ...process.env, CLAUDE_CODE_REMOTE: '', SATTVA_GATES: '' };

export const roots = [];

export const git = (cwd, ...a) => {
  const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

export const plan = '# Plan: x\n\nLevel: S · Mode: feature · Status: implementing\n\n## Tasks\n- [ ] 1. a\n';

// bare origin + clones `a`, `b` (and more on demand) with plans X and Y on main
export function world({ remote = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'ks-owner-'));
  roots.push(root);
  const seed = join(root, 'seed');
  mkdirSync(seed);
  initRepo(seed, '-b', 'main');
  commitAll(seed, { [X]: plan, [Y]: plan }, 'plans');
  if (!remote) return { root, seed };
  const origin = join(root, 'origin.git');
  mkdirSync(origin);
  initRepo(origin, '--bare', '-b', 'main');
  git(seed, 'push', '-q', origin, 'main');
  const clone = (name) => { git(root, 'clone', '-q', origin, name); return join(root, name); };
  return { root, origin, clone, a: clone('a'), b: clone('b') };
}

export const o = (cwd, extra = {}) => ({ cwd, env: ENV, now: T0, stage: 'implement', ...extra });

export const recOn = (cwd, ref, key = '2026-11-01-x') => {
  const r = spawnSync('git', ['-C', cwd, 'show', `${ref}:${key}.json`], { encoding: 'utf8' });
  return r.status === 0 ? JSON.parse(r.stdout) : null;
};

export const hook = (dir, name) => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, name), '#!/bin/sh\nexit 1\n', { mode: 0o755 }); };
