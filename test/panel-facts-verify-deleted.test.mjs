// facts(), verify of 2026-12-13 (Check 4): a verify.md that was committed, then deleted from the tree of HEAD, and lies on
// disk again with FAIL, after the branch moved on. The earlier whole-history reading said "fixed after the FAIL" (some commit
// once touched it). The stretch reading says false, on purpose: no verdict is committed now, the one on disk is FAIL, so the
// FAIL stands (decision of the orchestrator 2026-12-13, recorded in the fix plan as a deviation).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { facts } from '../skills/sessions/scripts/triage.mjs';

const dirs = [];
after(() => { for (const d of dirs) try { rmSync(d, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
const git = (cwd, ...a) => { const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
let tick = 0;
const commit = (root, files, msg) => {
  for (const [f, body] of Object.entries(files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), body); }
  git(root, 'add', '-A');
  const date = `${1700000000 + 60 * ++tick} +0000`;
  const r = spawnSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--no-verify', '-m', msg], { encoding: 'utf8', env: { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } });
  assert.equal(r.status, 0, r.stderr);
};
const PLAN = '# Plan\n\nLevel: L · Mode: feature · Status: implementing\n\n## Tasks\n- [x] 1. a\n';
const DIR = 'docs/sattva/2026-12-01-t1';
const VERIFY = `${DIR}/verify.md`;

test('a verify.md committed, deleted from the tree of HEAD, on disk with FAIL, the branch moved on: the FAIL stands', () => {
  const root = join(mkdtempSync(join(tmpdir(), 'ks-deleted-')), 'repo');
  dirs.push(join(root, '..'));
  mkdirSync(root);
  git(root, 'init', '-q', '-b', 'main');
  commit(root, { '.gitignore': '.claude/\n' }, 'start');
  git(root, 'checkout', '-q', '-b', 'feat');
  commit(root, { [`${DIR}/plan.md`]: PLAN, [VERIFY]: 'Verdict: FAIL\n\n## Report\nrun 1\n' }, 'plan and verify');
  git(root, 'rm', '-q', VERIFY);
  commit(root, {}, 'verify.md deleted');
  commit(root, { 'src.txt': 'x\n' }, 'work after it'); // the branch moved on after the deleting commit
  writeFileSync(join(root, VERIFY), 'Verdict: FAIL\n\n## Report\nrun 2\n'); // on disk again, not committed
  assert.notEqual(git(root, 'log', '--format=%H', '--', VERIFY), ''); // it was committed once
  assert.equal(spawnSync('git', ['-C', root, 'cat-file', '-e', `HEAD:${VERIFY}`]).status === 0, false); // not in the tree of HEAD
  const f = facts({ sessionId: 's', originCwd: root, branch: 'feat', sourceBranch: 'main' });
  assert.deepEqual(f.plans.map((p) => [p.name, p.verdict, p.fixedAfterFail]), [['2026-12-01-t1', 'FAIL', false]]);
});
