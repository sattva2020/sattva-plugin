// «Waiting for you» of the orchestrator view holds only the owner's actions (plan owner-only-waits, Task 2): two tests, one
// for each defect that happened — `ignored` hid the intent sign-off and the list held steps of the orchestrator; the command of
// an unsigned intent was /sattva:plan. Stubs for git, as in panel-family.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { panelData } from '../skills/sessions/scripts/panel.mjs';
import { readPlan } from '../skills/sessions/scripts/triage.mjs';

const at = (name) => `docs/sattva/${name}/plan.md`;
const pl = (name, o = {}) => ({ name, path: at(name), status: 'implementing', open: 1, blocked: null, release: [], done: 1, total: 2, verify: false, verdict: null, fixedAfterFail: false, ...o });
const intent = (name, o = {}) => ({ name, path: at(name), intentOnly: true, ...o });
const PLANS = { x: intent('x'), dr: pl('dr', { status: 'draft' }), a: pl('a'), v1: pl('v1', { status: 'verified', open: 0, done: 2, verify: true, verdict: 'PASS', release: ['R1'] }), ap: pl('ap', { status: 'approved', done: 0 }) };
const copy = (p) => ({ plan: p, trail: { intent: null, status: p.status ?? null, done: 0, total: 0, verdict: null, stale: false, release: 0, steps: 0 } });
const F = (plans = [], o = {}) => ({ own: true, merged: false, ownCommits: plans.length > 0, dirty: false, files: [], ignored: [], plans, ...o });
const kid = (id, o = {}) => ({ sessionId: id, title: `t-${id}`, parentSessionId: 'me', originCwd: '/r', worktreePath: `/r/${id}`, branch: `b/${id}`, sourceBranch: 'main', isRunning: false, createdAt: '2026-12-01T00:00:00Z', lastActivityAt: '2026-12-02T00:00:00Z', ...o });
const MERGED = F([], { ownCommits: false, merged: true });

function run(sessions, { facts = {}, own = [], ...deps } = {}) {
  return panelData({ self: 'me', originCwd: '/r', own, sessions }, {
    states: new Map(), since: new Map(), sent: {}, early: {}, ownerOf: () => null, repoOf: () => '/r/.git',
    cwd: '/here', now: () => 0, queue: () => ({ run: null, queue: [] }),
    factsOf: (s) => facts[s.sessionId] ?? MERGED, tasksOf: () => [],
    readTask: (dir, name) => (PLANS[name] ? copy(PLANS[name]) : null), ...deps,
  });
}
const fam = (d, id) => d.family.find((r) => r.id === id);
const pick = (r, ...keys) => keys.map((k) => r[k]);

test('«Waiting for you» of the orchestrator view holds only the owner\'s actions (ignored does not hide the intent sign-off)', () => {
  const one = (facts, o = {}, deps = {}) => fam(run([kid('c'), kid('d')], { facts: { c: facts }, ...deps }), 'c');
  const X = (o) => intent('x', o);
  // (1) ignored files and an unsigned intent: the sign-off is the owner's action (it was hidden behind `ignored`)
  let r = one(F([], { ignored: ['.claude/settings.local.json'], plans: [X({ signed: 'draft', edited: true })] }));
  assert.deepEqual(pick(r, 'list', 'wait', 'code', 'next'), ['wait', true, 'sign', '/sattva:intent accept docs/sattva/x/intent.md']);
  // (2) only ignored files: not the owner's action
  r = one(F([], { ignored: ['.claude/settings.local.json'] }));
  assert.deepEqual(pick(r, 'list', 'wait'), ['idle', false]);
  // (3) a signed intent: the chain goes by Pace (F2)
  r = one(F([], { plans: [X({ signed: 'accepted', pace: 'agent' })] }));
  assert.deepEqual(pick(r, 'list', 'code', 'arg'), ['idle', 'step', '/sattva:start --agent docs/sattva/x/intent.md']);
  r = one(F([], { plans: [X({ signed: 'accepted', pace: 'rush' })] }));
  assert.deepEqual(pick(r, 'list', 'code', 'arg'), ['idle', 'step', '/sattva:plan docs/sattva/x/intent.md']);
  r = one(F([], { plans: [X({ signed: 'accepted' })] }));
  assert.deepEqual(pick(r, 'list', 'code', 'next'), ['wait', 'human', '/sattva:plan docs/sattva/x/intent.md']);
  r = one(F([], { plans: [pl('a', { verdict: 'FAIL', fixedAfterFail: true })] }));
  assert.deepEqual(pick(r, 'list', 'code', 'arg'), ['idle', 'step', `/sattva:verify ${at('a')}`]); // /sattva:verify is never the owner's
  // (4) several reasons: the owner's action shows, the orchestrator's does not
  r = one(F([], { plans: [pl('a', { verdict: 'FAIL', fixedAfterFail: true }), PLANS.dr] }));
  assert.deepEqual(pick(r, 'list', 'code', 'task'), ['wait', 'approve', 'dr']);
  // (5) release steps: whose they are and what they wait for
  const v = (steps) => F([{ ...PLANS.v1, releaseSteps: steps }], { ownCommits: true });
  const orch = { id: 'R1', who: 'orchestrator', after: null };
  const late = { id: 'R3', who: 'owner', after: 'публичный выпуск' };
  r = one(v([orch]));
  assert.deepEqual(pick(r, 'list', 'wait'), ['merge', false]);
  r = one(v([late]));
  assert.deepEqual(pick(r, 'list', 'early'), ['early', 'R3: публичный выпуск']);
  r = one(v([orch, late]));
  assert.equal(r.list, 'merge');
  assert.notEqual(r.merge, null);
  r = one(F([{ ...PLANS.v1, releaseSteps: [orch, late] }], { ownCommits: false, merged: true }));
  assert.deepEqual(pick(r, 'list', 'early'), ['early', 'R3: публичный выпуск']);
  r = one(F([{ ...PLANS.v1, releaseSteps: [{ id: 'R2', who: 'owner', after: null }, orch] }], { ownCommits: false, merged: true }));
  assert.deepEqual(pick(r, 'list', 'code', 'arg', 'next'), ['wait', 'release', 'R2', `/sattva:implement ${at('v1')}`]); // a plan without the marks: the owner's
  // (6) nothing is known: the row stays in the list, marked, with no command (F4)
  let d = run([kid('u'), kid('d')], { factsOf: (s) => { if (s.sessionId === 'u') throw new Error('boom'); return MERGED; } });
  assert.deepEqual(pick(fam(d, 'u'), 'list', 'unsure', 'next'), ['wait', true, null]);
  d = run([kid('r', { isRunning: true })], { facts: { r: F([PLANS.ap]) } }); // the state is unknown: it may be working
  assert.deepEqual(pick(fam(d, 'r'), 'list', 'unsure', 'next'), ['wait', true, null]);
  // (7) the marks of the lines of ## Release (F3)
  const dir = mkdtempSync(join(tmpdir(), 'ks-owner-'));
  try {
    const body = [
      '# Plan: x', '', 'Level: L · Mode: feature · Status: verified', 'Pace: agent', '', '## Release',
      '- [ ] R1. Влить ветку … — by: orchestrator — check: x',
      '- [ ] R2. Влить ветку в локальный `main` и отправить `main` в `origin` — check: x',
      '- [ ] R3. Влить ветку в `main` и публичный релиз, zip — check: x',
      '- [ ] R4. После публичного выпуска с этим правилом посчитать — check: x',
    ].join('\n');
    writeFileSync(join(dir, 'p.md'), body);
    const p = readPlan(body);
    assert.deepEqual(p.releaseSteps, [
      { id: 'R1', who: 'orchestrator', after: null }, { id: 'R2', who: 'orchestrator', after: null },
      { id: 'R3', who: 'owner', after: null }, { id: 'R4', who: 'owner', after: 'После публичного выпуска с этим правилом посчитать' },
    ]);
    assert.equal(p.pace, 'agent');
    assert.equal(readPlan(body.replace('Pace: agent\n', '')).pace, null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  // (8) the shared folder: unsaved files of every session lie in it, a plan seen by two of them is nobody's
  const shared = (o = {}) => F([], { own: false, merged: true, ownCommits: false, dirty: true, files: [at('dr')], plans: [{ ...PLANS.dr, fromFiles: true }], ...o });
  const two = [kid('s1', { worktreePath: '/r' }), kid('s2', { worktreePath: '/r' })];
  d = run(two, { facts: { s1: shared(), s2: shared() } });
  for (const id of ['s1', 's2']) assert.deepEqual(pick(fam(d, id), 'list', 'unsure', 'next'), ['wait', true, null], id);
  const plain = d.rows.find((x) => x.id === 's1');
  assert.deepEqual(pick(plain, 'code', 'next', 'ready'), ['dirty', null, false]);
  d = run([two[0]], { facts: { s1: shared() } }); // alone in the folder: its own unsaved plan (D19)
  assert.deepEqual(pick(fam(d, 's1'), 'code', 'next'), ['approve', `/sattva:plan ${at('dr')}`]);
  d = run([two[0]], { facts: { s1: shared() }, own: ['dr'], cwd: '/r' }); // the orchestrator works in the same folder: the files may be its own
  assert.deepEqual(pick(fam(d, 's1'), 'list', 'unsure', 'next'), ['wait', true, null]);
  d = run([two[0]], { facts: { s1: shared() }, own: ['dr'] }); // the orchestrator is in its own worktree: the plan is the session's
  assert.deepEqual(pick(fam(d, 's1'), 'code', 'next'), ['approve', `/sattva:plan ${at('dr')}`]);
});

test('an unsigned intent offers /sattva:intent accept, an open question no command', () => {
  const asks = (id, o = {}) => kid(id, { appState: 'needs_input', ...o });
  const rowOf = (d, id) => d.rows.find((x) => x.id === id);
  const X = (o) => intent('x', o);
  let d = run([kid('c')], { facts: { c: F([], { plans: [X({ signed: 'draft' })] }) } });
  assert.deepEqual(pick(rowOf(d, 'c'), 'code', 'next'), ['sign', '/sattva:intent accept docs/sattva/x/intent.md']);
  // a record of facts from before the mark was kept: no command, rather than a wrong one (F1)
  d = run([kid('c')], { facts: { c: F([], { plans: [X()] }) } });
  assert.deepEqual(pick(rowOf(d, 'c'), 'code', 'next'), ['intent', null]);
  assert.deepEqual(pick(fam(d, 'c'), 'list', 'code', 'next'), ['wait', 'intent', null]);
  // the plain view does not split by Pace (D13): the person sees the command
  d = run([kid('c')], { facts: { c: F([], { plans: [X({ signed: 'accepted', pace: 'agent' })] }) } });
  assert.deepEqual(pick(rowOf(d, 'c'), 'wait', 'code', 'next'), [true, 'human', '/sattva:start --agent docs/sattva/x/intent.md']);
  // an open question: «answer in the session», the press only opens it
  d = run([asks('q')], { facts: { q: F([PLANS.a]) } });
  assert.deepEqual(pick(rowOf(d, 'q'), 'code', 'next'), ['answer', null]);
  assert.deepEqual(pick(fam(d, 'q'), 'list', 'code', 'next'), ['wait', 'answer', null]);
});
