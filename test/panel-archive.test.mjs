// The archive of the orchestrator view (plan panel-archive-cleanup): a verified task with release steps open, whose
// sessions are all archived, leaves «Waiting for you» for the archive line, and «this session» names the command of its
// own task. One test for the defect: eight old tasks stood among those that wait. Stubs for git, as panel-family.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { panelData } from '../skills/sessions/scripts/panel.mjs';
import { waitNext } from '../hooks/plan.ts';

const at = (name) => `docs/sattva/${name}/plan.md`;
const pl = (name, o = {}) => ({ name, path: at(name), status: 'implementing', open: 1, blocked: null, release: [], done: 1, total: 2, verify: false, verdict: null, fixedAfterFail: false, ...o });
const PLANS = { r: pl('r', { status: 'verified', open: 0, done: 2, verify: true, verdict: 'PASS', release: ['R2'] }) };
const copy = (p) => ({ plan: p, trail: { intent: null, status: p.status ?? null, done: 0, total: 0, verdict: null, stale: false, release: 0, steps: 0 } });
const MERGED = { own: true, merged: true, ownCommits: false, dirty: false, files: [], ignored: [], plans: [] };
const kid = (id, o = {}) => ({ sessionId: id, title: `t-${id}`, parentSessionId: 'me', originCwd: '/r', worktreePath: `/r/${id}`, branch: `b/${id}`, sourceBranch: 'main', isRunning: false, createdAt: '2026-12-01T00:00:00Z', lastActivityAt: '2026-12-02T00:00:00Z', ...o });
const noBranch = () => ({ code: 1, out: '', err: '' }); // the branch of an archived session is deleted

function run(sessions, { tasks = {}, own = [], ...deps } = {}) {
  return panelData({ self: 'me', originCwd: '/r', own, sessions }, {
    states: new Map(), since: new Map(), sent: {}, early: {}, ownerOf: () => null, repoOf: () => '/r/.git',
    cwd: '/here', now: () => 0, queue: () => ({ run: null, queue: [] }), git: noBranch,
    factsOf: () => MERGED, tasksOf: (s) => tasks[s.sessionId] ?? [],
    readTask: (dir, name) => (PLANS[name] ? copy(PLANS[name]) : null), ...deps,
  });
}

test('archived tasks leave «Waiting for you» and «this session» names its own task', () => {
  // A (panel.mjs): the only session of the verified task is archived → the archive, «done» in the bar (I-1, I-5)
  let d = run([kid('gone', { isArchived: true }), kid('c')], { tasks: { gone: ['r'] } });
  assert.deepEqual(d.tasks.map((t) => t.task), []);
  assert.deepEqual(d.archive.tasks, [{ task: 'r', release: ['R2'] }]);
  assert.deepEqual(d.total, { done: 1, doing: 0, waits: 0, rest: 0 });
  // archived sessions with no task: counted in the archive, not in the chats line; a task nobody can tell is «unknown» (I-3, I-4, I-10)
  const unread = (s) => (s.sessionId === 'x' ? null : { gone: ['r'] }[s.sessionId] ?? []);
  d = run([kid('gone', { isArchived: true }), kid('old', { isArchived: true }), kid('x', { isArchived: true }), kid('c')], { tasksOf: unread });
  assert.deepEqual(d.archive.sessions, [{ id: 'old', title: 't-old', unknown: false }, { id: 'x', title: 't-x', unknown: true }]);
  assert.deepEqual(d.chats, { n: 1, unknown: 0 });
  // F1 (I-6, I-10): the session is not marked archived → it is alive, the task stays in «Waiting for you»
  d = run([kid('gone'), kid('c')], { tasks: { gone: ['r'] } });
  assert.ok(d.tasks.some((t) => t.task === 'r'));
  assert.deepEqual(d.archive.tasks, []);
  // F2: one session of the task archived, another alive → not archived
  d = run([kid('gone', { isArchived: true }), kid('c')], { tasks: { gone: ['r'], c: ['r'] } });
  assert.ok(d.tasks.some((t) => t.task === 'r'));
  assert.deepEqual(d.archive.tasks, []);
  // F3: the orchestrator's own task keeps to its live session → not archived
  d = run([kid('gone', { isArchived: true }), kid('c')], { tasks: { gone: ['r'] }, own: ['r'] });
  assert.deepEqual(d.archive.tasks, []);
  // I-12: no live child, no orchestrator view, no archive
  d = run([kid('gone', { isArchived: true })], { tasks: { gone: ['r'] } });
  assert.equal('archive' in d, false);
  // B (hooks/plan.ts, I-7 / F4): the reason of «this session» is from its own plan, so the command is too: a command with the
  // path of another task is replaced by the command of its own plan; one with no path, and none, stay as they are
  const F = 'docs/sattva/a/plan.md';
  const OWN = '/sattva:implement docs/sattva/a/plan.md';
  assert.equal(waitNext(F, '/sattva:intent accept docs/sattva/b/intent.md', OWN), OWN);
  assert.equal(waitNext(F, OWN, '/x'), OWN);
  assert.equal(waitNext(F, '/sattva:fix verify', OWN), '/sattva:fix verify');
  assert.equal(waitNext(F, null, OWN), null);
});
