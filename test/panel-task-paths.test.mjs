// The side panel: a commit of a task file whose path the panel cannot turn into a task (a project in a subfolder, a
// folder name outside ASCII, a nested folder) is a doubt — the session is never "without a task", so never "done".
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { panelData, tasksOf } from '../skills/sessions/scripts/panel.mjs';

const base = mkdtempSync(join(tmpdir(), 'ks-paths-'));
after(() => { try { rmSync(base, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
const DAY = Math.floor(Date.now() / 1000) * 1000 - 3 * 86400000;
const H = (n) => new Date(DAY + n * 3600000).toISOString();
const git = (cwd, at, ...a) => {
  const date = `${Date.parse(H(at)) / 1000} +0000`;
  const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8', env: { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } });
  assert.equal(r.status, 0, r.stderr);
};
function commit(dir, at, file, body) {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), body);
  git(dir, at, 'add', '-A');
  git(dir, at, 'commit', '-q', '--no-verify', '-m', 'work');
}
const PLAN = '# Plan\n\nLevel: L · Mode: feature · Status: implementing\n\n## Tasks\n- [x] 1. a\n- [ ] 2. b\n';
const root = join(base, 'repo');
mkdirSync(root);
git(root, 0, 'init', '-q', '-b', 'main');
commit(root, 0, '.gitignore', '.claude/\n');
let n = 0;
// an archived session whose only commit is `file`
function session(file, config = []) {
  const name = `w${n += 1}`;
  const dir = join(root, '.claude', 'worktrees', name);
  git(root, 1, 'worktree', 'add', '-q', dir, '-b', `claude/${name}`);
  if (config.length) git(root, 1, 'config', ...config);
  commit(dir, 2, file, PLAN);
  return { sessionId: name, parentSessionId: 'me', isArchived: true, originCwd: root, worktreePath: dir, branch: `claude/${name}`, sourceBranch: 'main', isRunning: false, createdAt: H(1), lastActivityAt: H(3) };
}
// the scale holds tasks only (user, 2026-12-12): a session whose task cannot be told is a chat with unknown, not a task
const total = (s) => { const d = panelData({ self: 'me', originCwd: root, sessions: [s] }, { states: new Map(), sent: {}, ownerOf: () => null, cwd: root }); return [d.total, d.chats]; };

const SHAPES = [
  'sub/docs/sattva/t/plan.md', 'packages/a/docs/sattva/t/intent.md', 'sub/docs/sattva/2026-12-10-оплата/verify.md',
  'docs/sattva/2026-12-10-оплата/plan.md', 'docs/sattva/my task/plan.md', 'docs/sattva/_t/plan.md', 'docs/sattva/group/t/plan.md',
];
for (const file of SHAPES) {
  test(`an unfinished task at ${file} is never done`, () => {
    const s = session(file);
    assert.equal(tasksOf(s, root), null);
    assert.deepEqual(total(s), [null, { n: 1, unknown: 1 }]);
  });
}

test('the same without quoted paths, and in the main checkout', () => {
  const s = session('docs/sattva/2026-12-10-доставка/plan.md', ['core.quotePath', 'false']);
  assert.equal(tasksOf(s, root), null);
  commit(root, 5, 'sub/docs/sattva/t/plan.md', PLAN);
  assert.equal(tasksOf({ sessionId: 'm', originCwd: root, createdAt: H(4), lastActivityAt: H(6), state: 'idle' }, root), null);
});

test('a path that is no task file is no doubt; a task that is found still has its name', () => {
  for (const file of ['src/plan.md', 'docs/sattva/t/live-run.md', 'docs/mysattva/t/plan.md', 'notdocs/sattva/t/plan.md', 'docs/sattva/t/plan.md.bak']) assert.deepEqual(tasksOf(session(file), root), [], file);
  const s = session('sub/docs/sattva/u/plan.md');
  commit(s.worktreePath, 2, 'docs/sattva/named/plan.md', PLAN);
  assert.deepEqual(tasksOf(s, root), ['named']);
});
