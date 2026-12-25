// The side panel: a finished session whose task cannot be told is "idle or unknown" while it is live too, so the number
// of done units does not drop when it is archived.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { panelData } from '../skills/sessions/scripts/panel.mjs';

const base = mkdtempSync(join(tmpdir(), 'ks-doubt-'));
after(() => { try { rmSync(base, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
const DAY = Math.floor(Date.now() / 1000) * 1000 - 3 * 86400000;
const H = (n) => new Date(DAY + n * 3600000).toISOString();
const git = (cwd, at, ...a) => {
  const date = `${Date.parse(H(at)) / 1000} +0000`;
  const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8', env: { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } });
  assert.equal(r.status, 0, r.stderr);
};
function commit(dir, at, files) {
  for (const f of files) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), 'Status: verified\n'); }
  git(dir, at, 'add', '-A');
  git(dir, at, 'commit', '-q', '--no-verify', '-m', 'work');
}
function repo(name) {
  const root = join(base, name);
  mkdirSync(root);
  git(root, 0, 'init', '-q', '-b', 'main');
  commit(root, 0, ['a.txt']);
  writeFileSync(join(root, '.git/info/exclude'), '.claude/\n');
  return root;
}
// the scale holds tasks only (user, 2026-12-12): a session whose task cannot be told is a chat counted as unknown
const REST = [null, { n: 1, unknown: 1 }];
// the session live, then archived with what the mod kept of the live answer (hooks/panel.tsx: null drops `last`)
function liveThenArchived(root, s) {
  const run = (o) => panelData({ self: 'me', originCwd: root, sessions: [{ ...s, ...o }] }, { states: new Map(), sent: {}, ownerOf: () => null, cwd: root });
  const live = run({});
  assert.equal(live.rows[0].ready, true); // the case: it may be archived
  const found = live.looked[s.sessionId];
  const old = run({ isArchived: true, ...(found ? { last: { tasks: found, at: s.lastActivityAt } } : {}) });
  return { found, live: [live.total, live.chats], archived: [old.total, old.chats] };
}
const child = (root, o) => ({ sessionId: 'c', parentSessionId: 'me', originCwd: root, sourceBranch: 'main', isRunning: false, createdAt: H(1), lastActivityAt: H(3), ...o });

test('in the main checkout while somebody commits a task there', () => {
  const root = repo('main');
  commit(root, 2, ['docs/sattva/other/plan.md']);
  assert.deepEqual(liveThenArchived(root, child(root, { branch: 'main' })), { found: null, live: REST, archived: REST });
});

test('a merged worktree session with nothing but a mass edit of tasks', () => {
  const root = repo('mass');
  const dir = join(root, '.claude/worktrees/w');
  git(root, 1, 'worktree', 'add', '-q', dir, '-b', 'claude/w');
  commit(dir, 2, ['a', 'b', 'c', 'd'].map((n) => `docs/sattva/${n}/plan.md`));
  git(root, 3, 'merge', '-q', 'claude/w');
  assert.deepEqual(liveThenArchived(root, child(root, { worktreePath: dir, branch: 'claude/w' })), { found: null, live: REST, archived: REST });
});

test('a session that worked on no task is a known chat in both states', () => {
  const root = repo('none');
  const done = [null, { n: 1, unknown: 0 }]; // no task, and that is known: a chat, not unknown
  assert.deepEqual(liveThenArchived(root, child(root, { branch: 'main' })), { found: [], live: done, archived: done });
});
