// Row 35 / I-36: cleaning the PATH costs a realpath per PATH entry and project folder, so triage does it once per project,
// not once per git call: the side panel has 15 s for all child sessions (mod-side-panel I-2, I-3).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { join, delimiter } from 'node:path';
import { tmpdir } from 'node:os';
import childProcess, { spawnSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { facts } from '../skills/sessions/scripts/triage.mjs';
import { gitStep, initRepo } from './git-copies.mjs';

const roots = [];
after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'ks-tcost-')); roots.push(d); return d; };
const git = (cwd, ...a) => {
  const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
};
// a repository with n session worktrees outside it
function project(n) {
  const main = tmp();
  initRepo(main, '-b', 'main');
  gitStep(main, ['commit', '-q', '--allow-empty', '-m', 'start']);
  return Array.from({ length: n }, (_, i) => {
    const wt = join(tmp(), `wt${i}`);
    git(main, 'worktree', 'add', '-q', '-b', `claude/s${i}`, wt);
    return { worktreePath: wt, originCwd: main, branch: `claude/s${i}`, sourceBranch: 'main' };
  });
}

// How many times `run` resolves one folder of PATH: every cleaning of the PATH resolves it once per project folder.
function resolved(run) {
  const probe = join(tmp(), 'on-path');
  mkdirSync(probe);
  const name = Object.keys(process.env).find((k) => k.toLowerCase() === 'path');
  const path = process.env[name];
  const native = realpathSync.native;
  let n = 0;
  process.env[name] = [path, probe].join(delimiter);
  realpathSync.native = (p, ...a) => { if (p === probe) n += 1; return native(p, ...a); };
  try { run(); } finally { realpathSync.native = native; process.env[name] = path; }
  return n;
}

test('the counter works: the first look at a project cleans the PATH', () => {
  const [a] = project(1);
  assert.ok(resolved(() => facts(a)) > 0);
});

test('a second look at the same session does not clean the PATH again', () => {
  const [a] = project(2);
  const once = resolved(() => facts(a));
  const [b] = project(2);
  assert.equal(resolved(() => { facts(b); facts(b); facts(b); }), once);
});

test('a session more in the same project costs the same with 2 and with 8 worktrees', () => {
  const more = (n) => {
    const s = project(n);
    const one = resolved(() => facts(s[0]));
    const t = project(n);
    return resolved(() => { facts(t[0]); facts(t[1]); }) - one;
  };
  assert.equal(more(8), more(2));
});

test('files of a session are still read with the kept environment', () => {
  const [a, b] = project(2);
  writeFileSync(join(b.worktreePath, 'new.txt'), 'x\n');
  assert.equal(facts(a).dirty, false);
  assert.deepEqual(facts(b).files, ['new.txt']);
});

test('a look at a session starts git only a few times', () => {
  const [a] = project(1);
  const real = childProcess.spawnSync;
  const calls = [];
  childProcess.spawnSync = (cmd, args, ...o) => { calls.push(args.filter((x, i) => x !== '-c' && args[i - 1] !== '-c')[0]); return real(cmd, args, ...o); };
  syncBuiltinESMExports();
  try { facts(a); } finally { childProcess.spawnSync = real; syncBuiltinESMExports(); }
  // `config` lists the filter drivers, only before `status`, the one command that reads files
  assert.deepEqual(calls, ['rev-list', 'config', 'status', 'ls-files']);
});
