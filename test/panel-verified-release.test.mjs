// Side panel count: a verified task whose release steps are open waits for the person ("ждёт вас"); a working session is
// credited to the one task it is on, not to every folder its commits ever touched. Found by live check R2 of
// docs/sattva/2026-12-10-panel-progress (CRM family: 13 of 16 such tasks were counted "в работе", 2 really were).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { panelData } from '../skills/sessions/scripts/panel.mjs';

const at = (name) => `docs/sattva/${name}/plan.md`;
const plan = (name, o = {}) => ({ name, path: at(name), status: 'implementing', open: 1, blocked: null, release: [], done: 1, total: 2, verify: false, verdict: null, fixedAfterFail: false, ...o });
const ACTIVE = (name) => plan(name);
const RELEASE = (name) => plan(name, { status: 'verified', open: 0, done: 2, verify: true, verdict: 'PASS', release: ['R1'] });
const DONE = (name) => plan(name, { status: 'verified', open: 0, done: 2, verify: true, verdict: 'PASS' });
const copy = (p) => ({ plan: p, trail: { intent: null, status: p.status, done: p.done, total: p.total, verdict: null, stale: false, release: p.release.length, steps: p.release.length } });
const kid = (id, o = {}) => ({ sessionId: id, title: id, parentSessionId: 'me', originCwd: `/w/${id}`, branch: `b/${id}`, isRunning: false, createdAt: '2026-12-01T00:00:00Z', lastActivityAt: '2026-12-02T00:00:00Z', ...o });
const READY = { own: true, merged: true, ownCommits: false, dirty: false, files: [], ignored: [], plans: [] };
const T = (done = 0, doing = 0, waits = 0, rest = 0) => ({ done, doing, waits, rest });

// tasks: session → the names its commits touched (newest first); plans: name → its plan
function count({ sessions, tasks, plans, own = [], states = {} }) {
  return panelData({ self: 'me', originCwd: '/r', own, sessions }, {
    states: new Map(Object.entries(states)), sent: {}, ownerOf: () => null, repoOf: () => '/r/.git', cwd: '/here', now: () => 0,
    factsOf: () => READY,
    tasksOf: (s) => tasks[s.sessionId] ?? [],
    readTask: (dir, name) => (dir === '/here' || dir.startsWith('/w/') ? null : plans[name] ? copy(plans[name]) : null), // only the main checkout holds the folders
  }).total;
}

test('a working session is credited to the task it is on; its older verified tasks with open release steps wait for the person', () => {
  const plans = { now: ACTIVE('now'), r1: RELEASE('r1'), r2: RELEASE('r2'), r3: RELEASE('r3') };
  const total = count({ sessions: [kid('c')], tasks: { c: ['now', 'r1', 'r2', 'r3'] }, plans, states: { c: 'busy' } });
  assert.deepEqual(total, T(0, 1, 3, 0));
});

test('the newest task of a working session may be the one waiting for release: the work is on the older open one', () => {
  const plans = { rel: RELEASE('rel'), work: ACTIVE('work') };
  assert.deepEqual(count({ sessions: [kid('c')], tasks: { c: ['rel', 'work'] }, plans, states: { c: 'busy' } }), T(0, 1, 1, 0));
});

test('a working session whose only task waits for release is still on it', () => {
  const plans = { rel: RELEASE('rel') };
  assert.deepEqual(count({ sessions: [kid('c')], tasks: { c: ['rel'] }, plans, states: { c: 'busy' } }), T(0, 1));
  // two such tasks and nothing else: it works on the newest, the other one waits
  assert.deepEqual(count({ sessions: [kid('c')], tasks: { c: ['a', 'b'] }, plans: { a: RELEASE('a'), b: RELEASE('b') }, states: { c: 'busy' } }), T(0, 1, 1));
});

test('verified tasks of a session that does nothing wait; finished ones are done whoever works', () => {
  const plans = { r1: RELEASE('r1'), r2: RELEASE('r2'), ok: DONE('ok'), now: ACTIVE('now') };
  assert.deepEqual(count({ sessions: [kid('c'), kid('d')], tasks: { c: ['r1', 'r2'], d: ['now', 'ok'] }, plans, states: { d: 'busy' } }), T(1, 1, 2));
});

test('this session works, and its own verified task still waits for release', () => {
  const plans = { rel: RELEASE('rel'), now: ACTIVE('now') };
  const total = count({ sessions: [kid('x')], own: ['rel', 'now'], tasks: { x: [] }, plans: Object.fromEntries(Object.entries(plans)), states: { me: 'busy' } });
  // x is a chat (not a task, user 2026-12-12), `now` is in progress, `rel` waits
  assert.deepEqual(total, T(0, 1, 1));
});

test('a doubt about the plan changes nothing: no copy of a task is still "cannot be read", never waits or doing by guess', () => {
  assert.deepEqual(count({ sessions: [kid('c')], tasks: { c: ['gone'] }, plans: {}, states: { c: 'busy' } }), T(0, 0, 0, 1));
});
