// facts(): the git starts for the plans with a FAIL verdict do not grow with their number (live check R2: a session with 15
// of them took 28 s, 2 starts each, and the panel read 4 of 13 sessions). The answer stays what it was.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { facts } from '../skills/sessions/scripts/triage.mjs';
import { commitAll as commit, gitStep, initRepo } from './git-copies.mjs';

const dirs = [];
after(() => { for (const d of dirs) try { rmSync(d, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
const git = (cwd, ...a) => {
  const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const PLAN = '# Plan\n\nLevel: L · Mode: feature · Status: implementing\n\n## Tasks\n- [x] 1. a\n';
const FAIL = (n) => `Verdict: FAIL\n\n## Report\nrun ${n}\n`;

// a branch in the main checkout with `n` plans, each verified FAIL in a commit of its own; `last` is FAIL in the tip commit
function repoWith(n) {
  const root = join(mkdtempSync(join(tmpdir(), 'ks-starts-')), 'repo');
  dirs.push(join(root, '..'));
  mkdirSync(root);
  initRepo(root, '-b', 'main');
  commit(root, { '.gitignore': '.claude/\n' }, 'start');
  gitStep(root, ['checkout', '-q', '-b', 'feat']);
  for (let i = 0; i < n; i++) commit(root, { [`docs/sattva/2026-12-0${i + 1}-t${i}/plan.md`]: PLAN, [`docs/sattva/2026-12-0${i + 1}-t${i}/verify.md`]: FAIL(1) }, `plan ${i}`);
  commit(root, { 'src.txt': 'work\n' }, 'work after the FAIL');
  commit(root, { [`docs/sattva/2026-12-0${n}-t${n - 1}/verify.md`]: FAIL(2) }, 'the newest plan fails again, in the tip commit');
  return root;
}
const session = (root) => ({ sessionId: 's', originCwd: root, branch: 'feat', sourceBranch: 'main' });
function starts(root) {
  const trace = join(dirname(root), 'trace.json');
  process.env.GIT_TRACE2_EVENT = trace;
  try {
    const f = facts(session(root));
    const n = readFileSync(trace, 'utf8').split('\n').filter((l) => l.includes('"event":"start"')).length;
    return { f, n };
  } finally { delete process.env.GIT_TRACE2_EVENT; }
}

test('plans with a FAIL: the same git starts for 2 plans and for 6, and fixedAfterFail is what it was', () => {
  const [a, b] = [starts(repoWith(2)), starts(repoWith(6))];
  assert.equal(b.n, a.n, `2 plans: ${a.n} starts, 6 plans: ${b.n}`);
  const fixed = (x) => x.f.plans.map((p) => [p.name, p.verdict, p.fixedAfterFail]);
  // all but the newest were fixed after their FAIL; the newest failed in the tip commit
  assert.deepEqual(fixed(b), [
    ['2026-12-06-t5', 'FAIL', false], ['2026-12-05-t4', 'FAIL', true], ['2026-12-04-t3', 'FAIL', true],
    ['2026-12-03-t2', 'FAIL', true], ['2026-12-02-t1', 'FAIL', true], ['2026-12-01-t0', 'FAIL', true],
  ]);
  assert.deepEqual(fixed(a), [['2026-12-02-t1', 'FAIL', false], ['2026-12-01-t0', 'FAIL', true]]);
});

test('a HEAD that is not the branch tip is judged by the commits, as before', () => {
  const root = repoWith(2);
  git(root, 'checkout', '-q', '--detach', 'HEAD~1'); // HEAD one commit behind the branch: the second FAIL of the newest plan is in the branch only
  const f = facts(session(root));
  assert.deepEqual(f.plans.map((p) => [p.name, p.fixedAfterFail]), [['2026-12-02-t1', true], ['2026-12-01-t0', true]]);
});

test('a branch behind HEAD: the plans are judged against the branch tip, as before', () => {
  const root = repoWith(2);
  git(root, 'checkout', '-q', '--detach');
  git(root, 'branch', '-f', 'feat', 'HEAD~2'); // the branch ends at the commit of the second plan; HEAD holds the work and the second FAIL after it
  const f = facts(session(root));
  // t1: its newest verify.md commit is after the branch tip; t0: the branch has the second plan after the FAIL of the first
  assert.deepEqual(f.plans.map((p) => [p.name, p.fixedAfterFail]), [['2026-12-02-t1', false], ['2026-12-01-t0', true]]);
});
