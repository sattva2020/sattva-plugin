// Side panel, check of 2026-12-12: "could not look" is not "not there". An archived session's plan copy that git could not
// give (git failed, no time) was turned into "rest" without a trace, so the split moved between runs with pending 0.
// Now it counts into pending and the count stays the last whole one; a file the commit does not have is an answer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { panelData, tasksOf, BUDGET_MS, poolSizeFor, POOL, POOL_SLOW } from '../skills/sessions/scripts/panel.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const PLAN = '# Plan\n\nLevel: L · Mode: feature · Status: verified\n\n## Tasks\n- [x] 1. a\n';
const NAME = '2026-12-01-t';
const gone = { sessionId: 'a', title: 'a', parentSessionId: 'me', isArchived: true, originCwd: '/r', worktreePath: '/gone/.claude/worktrees/w', branch: 'claude/w', createdAt: '2026-12-01T00:00:00Z', lastActivityAt: '2026-12-02T00:00:00Z', tasks: [NAME] };
const WHOLE = { done: 9, doing: 0, waits: 0, rest: 0 };

function run({ git, cache = { memos: {}, whole: WHOLE, wholeChats: null, copies: {} }, clock = { t: 0 } }) {
  return panelData({ self: 'me', originCwd: '/r', sessions: [gone, { sessionId: 'l', title: 'l', parentSessionId: 'me', originCwd: '/w/l', branch: 'b/l', isRunning: false, createdAt: '2026-12-01T00:00:00Z', lastActivityAt: '2026-12-02T00:00:00Z' }] }, {
    cache, states: new Map(), sent: {}, ownerOf: () => null, repoOf: () => '/r/.git', cwd: '/here', now: () => clock.t, git,
    factsOf: () => ({ own: true, merged: true, ownCommits: false, dirty: false, files: [], ignored: [], plans: [] }),
    tasksOf: () => [], readTask: () => null,
  });
}
const ok = (out) => ({ code: 0, out, err: '' });
const fine = (calls = []) => (cwd, ...args) => {
  calls.push(args[0]);
  if (args[0] === 'rev-parse') return ok('abc123\n');
  if (args[0] === 'merge-base') return { code: 1, out: '', err: '' };
  if (args[0] === 'show') return ok(PLAN);
  throw new Error(args[0]);
};

test('the copy is read: nothing is missed, the unit is counted from it', () => {
  const d = run({ git: fine() });
  assert.deepEqual([d.pending, d.total], [0, { done: 1, doing: 0, waits: 0, rest: 0 }]);
});

test('git fails to show the file (not "no such file"): unknown — pending, the last whole count stays', () => {
  const git = (cwd, ...a) => (a[0] === 'show' ? { code: 128, out: '', err: 'fatal: unable to read tree' } : fine()(cwd, ...a));
  const d = run({ git });
  assert.ok(d.pending > 0);
  assert.deepEqual(d.whole, WHOLE);
});

test('the commit has no such file: that is an answer, not a miss', () => {
  const git = (cwd, ...a) => (a[0] === 'show' ? { code: 128, out: '', err: "fatal: path 'docs/sattva/x/plan.md' does not exist in 'abc123'" } : fine()(cwd, ...a));
  assert.equal(run({ git }).pending, 0);
});

test('git fails at any of its calls, or the time runs out in the middle: pending, whole stays', () => {
  for (const fail of ['rev-parse', 'merge-base']) {
    const git = (cwd, ...a) => (a[0] === fail ? { code: 129, out: '', err: 'fatal: boom' } : fine()(cwd, ...a));
    const d = run({ git });
    assert.ok(d.pending > 0, fail);
    assert.deepEqual(d.whole, WHOLE, fail);
  }
  const clock = { t: 0 };
  const slow = (cwd, ...a) => { clock.t += BUDGET_MS; return fine()(cwd, ...a); };
  const d = run({ git: slow, clock });
  assert.ok(d.pending > 0);
  assert.deepEqual(d.whole, WHOLE);
});

test('the same sha is not shown again; what nobody asked for is forgotten', () => {
  const cache = { memos: {}, whole: null, wholeChats: null, copies: {} };
  const calls = [];
  run({ git: fine(calls), cache });
  assert.equal(calls.filter((c) => c === 'show').length, 1);
  run({ git: fine(calls), cache });
  assert.equal(calls.filter((c) => c === 'show').length, 1, 'second run: from the cache');
  assert.deepEqual(Object.keys(cache.copies), [`abc123:${NAME}`]);
});

test('no time to ask which repository a folder belongs to is a miss, not "ours"', () => {
  const clock = { t: 0 };
  const memo = { at: '2026-12-02T00:00:00Z', facts: { own: true, merged: true, ownCommits: false, dirty: false, files: [], ignored: [], plans: [] }, factsAt: 0, tasks: [], tasksAt: 0 };
  const d = panelData({ self: 'me', originCwd: '/r', sessions: [{ sessionId: 'l', title: 'l', parentSessionId: 'me', originCwd: '/w/l', branch: 'b/l', isRunning: false, createdAt: '2026-12-01T00:00:00Z', lastActivityAt: '2026-12-02T00:00:00Z' }] }, {
    cache: { memos: { l: memo }, whole: WHOLE, wholeChats: null, copies: {} }, states: new Map(), sent: {}, ownerOf: () => null, cwd: '/here', now: () => clock.t, git: fine(),
    repoOf: () => { clock.t += BUDGET_MS; return '/r/.git'; }, // the first answer eats the time; the next folder cannot be asked
    factsOf: () => assert.fail('memoed'), tasksOf: () => assert.fail('memoed'), readTask: () => null,
  });
  assert.ok(d.pending > 0);
});

test('git did not answer about the tasks of a session (undefined): unread, pending; "cannot be told" (null) is an answer', () => {
  const go = (answer) => panelData({ self: 'me', originCwd: '/r', sessions: [{ sessionId: 'l', title: 'l', parentSessionId: 'me', originCwd: '/w/l', branch: 'b/l', isRunning: false, createdAt: '2026-12-01T00:00:00Z', lastActivityAt: '2026-12-02T00:00:00Z' }] }, {
    cache: { memos: {}, whole: WHOLE, wholeChats: null, copies: {} }, states: new Map(), sent: {}, ownerOf: () => null, repoOf: () => '/r/.git', cwd: '/here', now: () => 0, git: fine(),
    factsOf: () => ({ own: true, merged: true, ownCommits: false, dirty: false, files: [], ignored: [], plans: [] }), tasksOf: () => answer, readTask: () => null,
  });
  assert.ok(go(undefined).pending > 0);
  assert.equal(go(null).pending, 0);
  assert.equal(go([]).pending, 0);
});

test('progress: a run that finished no new session makes the next one narrower; one that did, wide again', () => {
  const cache = { memos: {}, whole: null, wholeChats: null, copies: {}, archived: {} };
  assert.equal(poolSizeFor(cache), POOL);
  const sessions = ['a', 'b', 'c'].map((id) => ({ sessionId: id, title: id, parentSessionId: 'me', originCwd: '/w/' + id, branch: 'b/' + id, isRunning: false, createdAt: '2026-12-01T00:00:00Z', lastActivityAt: '2026-12-02T00:00:00Z' }));
  const go = (factsOf) => panelData({ self: 'me', originCwd: '/r', sessions }, { cache, states: new Map(), sent: {}, ownerOf: () => null, repoOf: () => '/r/.git', cwd: '/here', now: () => 0, git: fine(), factsOf, tasksOf: () => [], readTask: () => null });
  go(() => { throw new Error('git exited 1'); }); // nothing was read, something is unread
  assert.equal(cache.stalled, true);
  assert.equal(poolSizeFor(cache), POOL_SLOW);
  go((s) => { if (s.sessionId === 'a') return { own: true, merged: true, ownCommits: false, dirty: false, files: [], ignored: [], plans: [] }; throw new Error('git exited 1'); }); // one finished
  assert.equal(cache.stalled, false);
  assert.equal(poolSizeFor(cache), POOL);
});

test('tasksOf: a folder that is no git repository is an answer (null), not an unread session', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ks-nogit-'));
  assert.equal(tasksOf({ sessionId: 'n', originCwd: dir, createdAt: '2026-12-01T00:00:00Z', lastActivityAt: '2026-12-02T00:00:00Z', state: 'idle' }, dir), null);
  rmSync(dir, { recursive: true, force: true });
});
