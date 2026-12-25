// Side panel, verify of 2026-12-13 (Task 3): "проверено N из M" counted only the sessions the panel was still waiting for.
// A live session whose read failed the same way twice, a live session without a folder and one outside git left M, so from
// the second run on N = M and the mod wrote «никто не ждёт» from part of the family. "How much was read" is counted over
// every live session; "is anything still waited for" (pending) is a separate answer and still reaches 0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { panelData } from '../skills/sessions/scripts/panel.mjs';

const T0 = '2026-12-01T00:00:00Z';
const T1 = '2026-12-02T00:00:00Z';
const live = (id, extra = {}) => ({ sessionId: id, title: id, parentSessionId: 'me', originCwd: `/w/${id}`, branch: `b/${id}`, isRunning: false, createdAt: T0, lastActivityAt: T1, ...extra });
const FACTS = { own: true, merged: true, ownCommits: false, dirty: false, files: [], ignored: [], plans: [] };
const factsOf = (s) => {
  if (s.sessionId === 'fails') throw new Error('git exited 1');
  if (s.sessionId === 'nogit') throw new Error('fatal: not a git repository (or any of the parent directories): .git');
  return FACTS;
};

// the runs one after another, sharing the cache as the CLI does through its file
function runs(sessions, n) {
  const cache = { memos: {}, whole: null, wholeChats: null, copies: {} };
  return Array.from({ length: n }, () => panelData({ self: 'me', originCwd: '/r', sessions }, {
    cache, states: new Map(), sent: {}, ownerOf: () => null, repoOf: () => '/r/.git', cwd: '/here', now: () => 0,
    factsOf, tasksOf: () => [], readTask: () => null,
  }));
}

const FAMILY = [live('read'), live('fails'), live('nofolder', { originCwd: undefined }), live('nogit')];

test('checked counts every live session: a standing failure, no folder and no git stay in M on every run', () => {
  const [a, b, c] = runs(FAMILY, 3);
  for (const [i, d] of [a, b, c].entries()) assert.deepEqual(d.checked, { read: 1, of: 4 }, `run ${i + 1}`);
  assert.ok(a.pending > 0); // the first failure of git is not an answer yet
  assert.equal(b.pending, 0); // it came back the same: nothing is waited for any more
  assert.equal(c.pending, 0);
});

test('the mod keeps the short-list line: read < of whenever a live session was not read', () => {
  const [, b] = runs(FAMILY, 2);
  assert.ok(b.checked.read < b.checked.of); // hooks/panel.tsx: isShort → no «никто не ждёт»
});

test('a family where everything was read: N = M', () => {
  const [, b] = runs([live('x'), live('y')], 2);
  assert.deepEqual([b.checked, b.pending], [{ read: 2, of: 2 }, 0]);
});
