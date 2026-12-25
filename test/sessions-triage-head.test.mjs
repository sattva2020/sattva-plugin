// An archive removes the session's own worktree, so work that only its HEAD holds must hold the session; and a tag must
// not answer for a branch of the same name.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { classify } from '../skills/sessions/scripts/triage.mjs';
import { gitStep, initRepo } from './git-copies.mjs';

const roots = [];
after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'ks-thead-')); roots.push(d); return d; };
const git = (cwd, ...a) => {
  const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
};
const commit = (cwd, msg) => git(cwd, 'commit', '-q', '--no-verify', '--allow-empty', '-m', msg);
// main with one commit and a session worktree on claude/c at the same commit
function project() {
  const main = tmp();
  initRepo(main, '-b', 'main');
  gitStep(main, ['commit', '-q', '--no-verify', '--allow-empty', '-m', 'start']);
  const wt = join(tmp(), 'c');
  git(main, 'worktree', 'add', '-q', '-b', 'claude/c', wt);
  return { main, wt };
}
function result({ main, wt }, o = {}) {
  const s = { sessionId: 'c', parentSessionId: 'root', state: 'idle', worktreePath: wt, originCwd: main, branch: 'claude/c', sourceBranch: 'main', ...o };
  const out = classify([s], { self: 'root' });
  return out.archive.length ? 'archive' : out.waiting[0] ? `${out.waiting[0].code}: ${out.waiting[0].arg}` : JSON.stringify(out);
}

test('branch merged, the own worktree on a detached HEAD with a newer commit → waits', () => {
  const p = project();
  git(p.wt, 'checkout', '-q', '--detach');
  commit(p.wt, 'only here');
  assert.equal(result(p), 'merge: HEAD → main');
});

test('branch merged, the own worktree on another branch with a newer commit → waits', () => {
  const p = project();
  git(p.wt, 'checkout', '-q', '-b', 'claude/other');
  commit(p.wt, 'not in main');
  assert.equal(result(p), 'merge: HEAD → main');
});

test('branch merged, a detached HEAD without commits of its own → archive', () => {
  const p = project();
  git(p.wt, 'checkout', '-q', '--detach');
  assert.equal(result(p), 'archive');
});

test('a tag named like the base branch does not stand for it', () => {
  const p = project();
  commit(p.wt, 'not in main');
  git(p.wt, 'tag', 'main');
  assert.equal(result(p), 'merge: claude/c → main');
});

test('a tag named like the base branch does not hide the commit of a detached HEAD', () => {
  const p = project();
  git(p.wt, 'checkout', '-q', '--detach');
  commit(p.wt, 'only here');
  git(p.wt, 'tag', 'main');
  assert.equal(result(p), 'merge: HEAD → main');
});

test('a tag named like the session branch does not stand for it', () => {
  const p = project();
  git(p.wt, 'tag', 'claude/c');
  commit(p.wt, 'not in main');
  assert.equal(result(p), 'merge: claude/c → main');
});

test('a base that is no local branch still works', () => {
  const p = project();
  git(p.main, 'update-ref', 'refs/remotes/origin/main', 'main');
  assert.equal(result(p, { sourceBranch: 'origin/main' }), 'archive');
  commit(p.wt, 'not in origin/main');
  assert.equal(result(p, { sourceBranch: 'origin/main' }), 'merge: claude/c → origin/main');
});

test('a detached session (no branch, or HEAD as its name) is judged by its HEAD', () => {
  const p = project();
  git(p.wt, 'checkout', '-q', '--detach');
  for (const branch of [undefined, 'HEAD']) assert.equal(result(p, { branch }), 'archive');
  commit(p.wt, 'only here');
  for (const branch of [undefined, 'HEAD']) assert.equal(result(p, { branch }), 'merge: HEAD → main');
});
