// Side panel, verify of 2026-12-12 (Task 3, Check 5): a read that no later run can finish held `pending` above 0 for ever, so
// the panel said "считаю…" without end; and a failure of git was taken as a standing answer at once. Now a failure of git is
// unread (pending) on its first run and a standing answer — the task is "стоит или неизвестно", the chat "задача неизвестна" —
// when the same failure comes back on the next run. Running out of time is never a standing answer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { panelData, BUDGET_MS } from '../skills/sessions/scripts/panel.mjs';
import { isAncestor } from '../skills/sessions/scripts/triage.mjs';

const PLAN = '# Plan\n\nLevel: L · Mode: feature · Status: verified\n\n## Tasks\n- [x] 1. a\n';
const NAME = '2026-12-01-t';
const T0 = '2026-12-01T00:00:00Z';
const T1 = '2026-12-02T00:00:00Z';
const live = (id, extra = {}) => ({ sessionId: id, title: id, parentSessionId: 'me', originCwd: `/w/${id}`, branch: `b/${id}`, isRunning: false, createdAt: T0, lastActivityAt: T1, ...extra });
const gone = { sessionId: 'a', title: 'a', parentSessionId: 'me', isArchived: true, originCwd: '/r', worktreePath: '/gone/.claude/worktrees/w', branch: 'claude/w', createdAt: T0, lastActivityAt: T1, tasks: [NAME] };
const FACTS = { own: true, merged: true, ownCommits: false, dirty: false, files: [], ignored: [], plans: [] };
const ok = (out) => ({ code: 0, out, err: '' });
const gitFine = (cwd, ...a) => (a[0] === 'rev-parse' ? ok('abc\n') : a[0] === 'merge-base' ? { code: 1, out: '', err: '' } : a[0] === 'show' ? ok(PLAN) : ok(''));

function twice(sessions, deps) {
  const cache = { memos: {}, whole: null, wholeChats: null, copies: {} };
  const go = () => panelData({ self: 'me', originCwd: '/r', sessions }, {
    cache, states: new Map(), sent: {}, ownerOf: () => null, repoOf: () => '/r/.git', cwd: '/here', now: () => 0,
    git: gitFine, factsOf: () => FACTS, tasksOf: () => [], readTask: () => null, ...deps,
  });
  return [go(), go(), go()];
}

test('facts that fail the same way twice: unread once, then a standing answer', () => {
  const [a, b, c] = twice([live('l')], { factsOf: () => { throw new Error('fatal: bad object HEAD'); } });
  assert.ok(a.pending > 0);
  assert.equal(b.pending, 0);
  assert.equal(c.pending, 0);
});

test('a live session without a folder: unread once, then a standing answer', () => {
  const [a, b] = twice([live('l', { originCwd: undefined })], {});
  assert.ok(a.pending > 0);
  assert.equal(b.pending, 0);
});

test('tasksOf: git fails the same way twice → the chat is "task unknown", not unread for ever', () => {
  const [a, b] = twice([live('l')], { tasksOf: () => undefined });
  assert.ok(a.pending > 0);
  assert.equal(b.pending, 0);
  assert.deepEqual(b.chats, { n: 1, unknown: 1 });
});

test('the copy of an archived branch git cannot give twice: the task is "стоит или неизвестно", not a count held for ever', () => {
  const git = (cwd, ...a) => (a[0] === 'show' ? { code: 128, out: '', err: 'fatal: unable to read tree abc' } : gitFine(cwd, ...a));
  const [a, b] = twice([gone, live('l')], { git });
  assert.ok(a.pending > 0);
  assert.equal(b.pending, 0);
  assert.deepEqual(b.total, { done: 0, doing: 0, waits: 0, rest: 1 });
});

test('a guessed branch that is gone (rev-parse exit 1): unread once, then a standing answer', () => {
  const guessed = { ...gone, branch: undefined };
  const git = (cwd, ...a) => (a[0] === 'rev-parse' ? { code: 1, out: '', err: '' } : gitFine(cwd, ...a));
  const [a, b] = twice([guessed, live('l')], { git });
  assert.ok(a.pending > 0);
  assert.equal(b.pending, 0);
});

test('running out of time is never a standing answer', () => {
  let t = 0;
  const cache = { memos: {}, whole: null, wholeChats: null, copies: {} };
  const go = () => { t = 0; return panelData({ self: 'me', originCwd: '/r', sessions: [gone, live('l')] }, {
    cache, states: new Map(), sent: {}, ownerOf: () => null, repoOf: () => '/r/.git', cwd: '/here', now: () => t,
    git: (cwd, ...a) => { const r = gitFine(cwd, ...a); if (a[0] === 'rev-parse') t = BUDGET_MS; return r; }, // the time ends inside the read of the copy
    factsOf: () => FACTS, tasksOf: () => [], readTask: () => null,
  }); };
  assert.ok(go().pending > 0);
  assert.ok(go().pending > 0);
  assert.ok(go().pending > 0);
});

test('which repository a folder is in: git that cannot start is unread, not "ours"; "not a git repository" is an answer', () => {
  const other = live('o', { originCwd: '/other/x' });
  const [a] = twice([other], { repoOf: (d) => { if (d === '/r') return '/r/.git'; throw new Error('spawnSync git ENOENT'); } });
  assert.ok(a.pending > 0);
  const [n] = twice([other], { repoOf: (d) => { if (d === '/r') return '/r/.git'; throw new Error('fatal: not a git repository (or any of the parent directories): .git'); } });
  assert.equal(n.pending, 0);
});

test('isAncestor: 0 yes, 1 no, anything else is a failure, never "no"', () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'ks-anc-')), 'r');
  mkdirSync(dir);
  const g = (...a) => { const r = spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  g('init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'a'), 'a'); g('add', '-A'); g('commit', '-q', '-m', 'a');
  const one = g('rev-parse', 'HEAD');
  writeFileSync(join(dir, 'a'), 'b'); g('commit', '-qam', 'b');
  const two = g('rev-parse', 'HEAD');
  assert.equal(isAncestor(dir, one, two), true);
  assert.equal(isAncestor(dir, two, one), false);
  assert.throws(() => isAncestor(dir, '0123456789abcdef0123456789abcdef01234567', two));
  rmSync(dirname(dir), { recursive: true, force: true });
});
