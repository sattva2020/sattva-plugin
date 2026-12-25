// facts(): "has the branch moved on since the verify.md was committed" reads only the tip and the commits after it, not the whole
// history (7000 commits cost 6 s per worktree). The answer is the one the whole-history reading gave — checked here against that
// reading itself (the oracle below is the earlier algorithm), on the shapes that differ: a merge at the tip, a HEAD ahead of the
// branch, a root commit, a verify.md never committed, a side branch merged inside the stretch.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { facts } from '../skills/sessions/scripts/triage.mjs';

const dirs = [];
after(() => { for (const d of dirs) try { rmSync(d, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
const run = (cwd, ...a) => spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
const git = (cwd, ...a) => { const r = run(cwd, ...a); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
let tick = 0;
const commit = (root, files, msg) => {
  for (const [f, body] of Object.entries(files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), body); }
  git(root, 'add', '-A');
  const date = `${1700000000 + 60 * ++tick} +0000`;
  const r = spawnSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--no-verify', '-m', msg], { encoding: 'utf8', env: { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } });
  assert.equal(r.status, 0, r.stderr);
};
const PLAN = '# Plan\n\nLevel: L · Mode: feature · Status: implementing\n\n## Tasks\n- [x] 1. a\n';
const FAIL = (n) => `Verdict: FAIL\n\n## Report\nrun ${n}\n`;
const at = (n) => `docs/sattva/2026-12-0${n}-t${n}`;
const both = (n, v = 1) => ({ [`${at(n)}/plan.md`]: PLAN, [`${at(n)}/verify.md`]: FAIL(v) });
const repo = (root0 = true) => {
  const root = join(mkdtempSync(join(tmpdir(), 'ks-range-')), 'repo');
  dirs.push(join(root, '..'));
  mkdirSync(root);
  git(root, 'init', '-q', '-b', 'main');
  commit(root, root0 ? { '.gitignore': '.claude/\n' } : { '.gitignore': '.claude/\n', ...both(1) }, 'start');
  return root;
};

// the earlier algorithm, whole history
function oracle(root, branch) {
  const tipHead = git(root, 'rev-parse', 'HEAD', branch).split('\n');
  const [head, tip] = tipHead;
  const newest = new Map();
  for (const chunk of git(root, 'log', '--cc', '--name-only', '--format=%x00%H', '--', 'docs/sattva/*/verify.md').split('\0').slice(1)) {
    const [sha, ...names] = chunk.split('\n');
    for (const n of names) if (n && !newest.has(n)) newest.set(n, sha);
  }
  const later = head === tip ? new Set() : new Set(git(root, 'rev-list', '--ancestry-path', `${tip}..${head}`).split('\n'));
  return (rel) => { const last = newest.get(`${rel}/verify.md`) ?? git(root, 'log', '-1', '--format=%H', '--', `${rel}/verify.md`); return !!last && last !== tip && !later.has(last); };
}
function same(root, branch = 'feat') {
  const f = facts({ sessionId: 's', originCwd: root, branch, sourceBranch: 'main' });
  const old = oracle(root, branch);
  const got = f.plans.filter((p) => p.verdict === 'FAIL').map((p) => [p.name, p.fixedAfterFail]);
  assert.ok(got.length > 0, 'the scenario has a FAIL');
  assert.deepEqual(got, f.plans.filter((p) => p.verdict === 'FAIL').map((p) => [p.name, old(`docs/sattva/${p.name}`)]));
  return got;
}

test('a merge commit at the tip of the branch (conflict-free and with a conflict in verify.md)', () => {
  const root = repo();
  git(root, 'checkout', '-q', '-b', 'feat');
  commit(root, both(1), 'plan 1');
  git(root, 'checkout', '-q', '-b', 'side', 'main');
  commit(root, both(2), 'side plan 2');
  git(root, 'checkout', '-q', 'feat');
  commit(root, { 'src.txt': 'x\n' }, 'work');
  git(root, 'merge', '-q', '--no-edit', 'side');
  same(root);
  // a conflict in verify.md resolved in the merge: the merge itself touches it
  git(root, 'checkout', '-q', '-b', 'feat2', 'main');
  commit(root, { [`${at(3)}/plan.md`]: PLAN, [`${at(3)}/verify.md`]: FAIL(1) }, 'plan 3');
  git(root, 'checkout', '-q', '-b', 'side2', 'main');
  commit(root, { [`${at(3)}/plan.md`]: PLAN, [`${at(3)}/verify.md`]: FAIL(2) }, 'side 3');
  git(root, 'checkout', '-q', 'feat2');
  run(root, 'merge', '--no-edit', 'side2');
  writeFileSync(join(root, at(3), 'verify.md'), FAIL(3));
  git(root, 'add', '-A');
  git(root, '-c', 'core.editor=true', 'commit', '-q', '--no-edit');
  same(root, 'feat2');
});

test('HEAD ahead of the branch tip, and HEAD not holding the tip', () => {
  const root = repo();
  git(root, 'checkout', '-q', '-b', 'feat');
  commit(root, both(1), 'plan 1');
  commit(root, both(2), 'plan 2');
  commit(root, { 'src.txt': 'x\n' }, 'work');
  commit(root, both(2, 2), 'again');
  git(root, 'checkout', '-q', '--detach');
  git(root, 'branch', '-f', 'feat', 'HEAD~2');
  same(root);
  // HEAD on a line of its own, the branch on another: the tip is not in the past of HEAD
  git(root, 'checkout', '-q', '-b', 'other', 'main');
  commit(root, { [`${at(4)}/plan.md`]: PLAN }, 'other: plan 4');
  git(root, 'checkout', '-q', '-b', 'h', 'main');
  commit(root, both(4), 'h: plan 4 with a FAIL');
  git(root, 'checkout', '-q', '--detach', 'h');
  git(root, 'branch', '-f', 'feat', 'other');
  same(root);
});

test('the first commit has no parent and holds the verify.md', () => {
  const root = repo();
  git(root, 'checkout', '-q', '--orphan', 'feat');
  git(root, 'rm', '-rfq', '.');
  commit(root, both(1), 'root of the branch'); // the tip is a root commit
  same(root);
  commit(root, { 'src.txt': 'x\n' }, 'work');
  commit(root, { [`${at(1)}/plan.md`]: PLAN + '\n' }, 'plan edit');
  same(root);
});

test('a verify.md never committed gives false', () => {
  const root = repo();
  git(root, 'checkout', '-q', '-b', 'feat');
  commit(root, { [`${at(1)}/plan.md`]: PLAN }, 'plan 1 only');
  writeFileSync(join(root, at(1), 'verify.md'), FAIL(1)); // on disk, not in any commit
  const f = facts({ sessionId: 's', originCwd: root, branch: 'feat', sourceBranch: 'main' });
  assert.deepEqual(f.plans.map((p) => [p.name, p.verdict, p.fixedAfterFail]), [['2026-12-01-t1', 'FAIL', false]]);
  assert.equal(oracle(root, 'feat')(at(1)), false);
});

test('a side branch merged inside the stretch after the tip', () => {
  const root = repo();
  git(root, 'checkout', '-q', '-b', 'feat');
  commit(root, both(1), 'plan 1');
  git(root, 'branch', 'tipmark');
  git(root, 'checkout', '-q', '-b', 'side', 'feat');
  commit(root, both(2), 'side plan 2');
  git(root, 'checkout', '-q', 'feat');
  commit(root, { 'src.txt': 'x\n' }, 'work');
  git(root, 'merge', '-q', '--no-edit', 'side');
  git(root, 'checkout', '-q', '--detach', 'HEAD');
  git(root, 'branch', '-f', 'feat', 'tipmark'); // the branch is behind: HEAD (detached) holds the merge after it
  same(root);
});
