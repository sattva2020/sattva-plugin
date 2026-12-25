// «Too early» marks of the side panel (plan orchestrator-panel, Task 6): the command, the file, and what a mark does to
// the lists and the bar.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { panelData } from '../skills/sessions/scripts/panel.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'sessions', 'scripts', 'panel.mjs');
const roots = [];
after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
const temp = () => { const d = mkdtempSync(join(tmpdir(), 'ks-early-')); roots.push(d); return d; };
const git = (cwd, ...a) => {
  const r = spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
function repo() {
  const main = join(temp(), 'repo');
  mkdirSync(main);
  git(main, 'init', '-q', '-b', 'main');
  git(main, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--no-verify', '--allow-empty', '-m', 'start');
  return main;
}
const cli = (cwd, ...args) => spawnSync(process.execPath, [SCRIPT, 'early', ...args], { cwd, encoding: 'utf8' });
const marks = (cwd) => {
  const r = cli(cwd);
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};

// ---- stubs, as in panel-family.test.mjs
const at = (name) => `docs/sattva/${name}/plan.md`;
const pl = (name, o = {}) => ({ name, path: at(name), status: 'implementing', open: 1, blocked: null, release: [], done: 1, total: 2, verify: false, verdict: null, fixedAfterFail: false, ...o });
const DONE = { status: 'verified', open: 0, done: 2, verify: true, verdict: 'PASS' };
const PLANS = { a: pl('a'), draft: pl('draft', { status: 'draft' }), r: pl('r', { ...DONE, release: ['R2'] }) };
const copy = (p) => ({ plan: p, trail: { intent: null, status: p.status, done: 0, total: 0, verdict: null, stale: false, release: 0, steps: 0 } });
const F = (names = [], o = {}) => ({ own: true, merged: false, ownCommits: names.length > 0, dirty: false, files: [], ignored: [], plans: names.map((n) => PLANS[n]), ...o });
const MERGED = F([], { ownCommits: false, merged: true });
const kid = (id, o = {}) => ({ sessionId: id, title: `t-${id}`, parentSessionId: 'me', originCwd: '/r', worktreePath: `/r/${id}`, branch: `b/${id}`, sourceBranch: 'main', isRunning: false, createdAt: '2026-12-01T00:00:00Z', lastActivityAt: '2026-12-02T00:00:00Z', ...o });
const asks = (id, o = {}) => kid(id, { appState: 'needs_input', ...o });
function run(sessions, { facts = {}, tasks = {}, originCwd = '/r', ...deps } = {}) {
  return panelData({ self: 'me', originCwd, own: [], sessions }, {
    states: new Map(), since: new Map(), sent: {}, early: {}, ownerOf: () => null, repoOf: () => '/r/.git', cwd: '/here', now: () => 0,
    queue: () => ({ run: null, queue: [] }), factsOf: (s) => facts[s.sessionId] ?? MERGED, tasksOf: (s) => tasks[s.sessionId] ?? [],
    readTask: (dir, name) => (PLANS[name] ? copy(PLANS[name]) : null), ...deps,
  });
}
const summary = (d) => ({ total: d.total, tasks: d.tasks.map((t) => t.task).sort() });
const total = (o = {}) => ({ done: 0, doing: 0, waits: 0, rest: 0, ...o });

test('set, list, clear', () => {
  const main = repo();
  assert.deepEqual(marks(main), {});
  assert.equal(cli(main, 'local_a', 'waits', 'for', 'the', 'merge').status, 0);
  assert.equal(cli(main, 'local_b', `${'x'.repeat(100)}\u0007`).status, 0);
  const all = marks(main);
  assert.deepEqual([all.local_a.reason, all.local_b.reason], ['waits for the merge', 'x'.repeat(80)]);
  assert.equal(cli(main, 'local_a', '--clear').status, 0);
  assert.equal(cli(main, 'local_never', '--clear').status, 0);
  assert.deepEqual(Object.keys(marks(main)), ['local_b']);
});

test('file: exactly reason and at, in the common git folder also from a worktree; outside git there are no marks', () => {
  const main = repo();
  const wt = join(dirname(main), 'wt');
  git(main, 'worktree', 'add', '-q', wt, '-b', 'claude/c');
  assert.equal(cli(wt, 'local_a', 'later').status, 0);
  const all = JSON.parse(readFileSync(join(main, '.git', 'sattva-early.json'), 'utf8'));
  assert.deepEqual(Object.keys(all.local_a).sort(), ['at', 'reason']);
  assert.ok(Date.parse(all.local_a.at) > 0);
  assert.deepEqual(readdirSync(join(main, '.git')).filter((f) => f.endsWith('.tmp')), []);
  // the panel reads the file itself; from a folder outside git it answers without marks
  const seen = (originCwd) => run([asks('local_a', { originCwd })], { originCwd, early: undefined }).family[0];
  assert.deepEqual([seen(wt).list, seen(wt).early], ['early', 'later']);
  assert.deepEqual([seen(temp()).list, seen(temp()).early], ['wait', null]);
});

test('bad input: one line and code 1, a broken file stays as it is', () => {
  const main = repo();
  const fails = (cwd, args, word) => {
    const r = cli(cwd, ...args);
    assert.equal(r.status, 1, `${args}`);
    assert.match(r.stderr, word);
    assert.equal(r.stderr.trim().split('\n').length, 1);
  };
  fails(main, ['../x', 'why'], /session id/);
  fails(main, ['local_a'], /reason/);
  fails(main, ['local_a', ' \u0001 '], /reason/);
  fails(temp(), ['local_a', 'why'], /git repository/);
  const file = join(main, '.git', 'sattva-early.json');
  writeFileSync(file, '{ broken');
  for (const args of [['local_a', 'why'], ['local_a', '--clear'], []]) fails(main, args, /cannot be read/);
  assert.equal(readFileSync(file, 'utf8'), '{ broken');
});

test('lists: a mark holds a session back until it asks again or has a question open', () => {
  const mark = { c: { reason: 'later', at: Date.parse('2026-12-10T00:00:00Z') } };
  const list = (session, o = {}) => run([session], { facts: { c: F(['a']) }, early: mark, ...o }).family[0].list;
  assert.equal(list(kid('c')), 'early');
  assert.equal(list(asks('c')), 'early'); // the question is older than the mark
  assert.equal(list(asks('c', { lastActivityAt: '2026-12-11T00:00:00Z' })), 'wait'); // asked after it
  assert.equal(list(kid('c'), { states: new Map([['c', 'waiting']]) }), 'wait');
  assert.equal(list(kid('c', { isRunning: true }), { states: new Map([['c', 'busy']]) }), 'work');
  assert.equal(list(kid('c'), { early: {} }), 'wait'); // cleared
});

test('bar agrees: a marked task is not waited for, whatever else touched it', () => {
  const early = { c: { reason: 'later', at: Date.parse('2026-12-10T00:00:00Z') } };
  const facts = { c: F(['a']) };
  assert.deepEqual(summary(run([kid('c')], { facts, early })), { total: total({ rest: 1 }), tasks: [] });
  assert.deepEqual(summary(run([kid('c')], { facts })), { total: total({ waits: 1 }), tasks: [] });
  // its older merged task still has an open release step
  assert.deepEqual(summary(run([kid('c')], { facts, early, tasks: { c: ['r'] } })), { total: total({ waits: 1, rest: 1 }), tasks: ['r'] });
  // another session touched the marked task and waits on its own, also when its branch is merged
  let d = run([kid('c'), asks('d')], { facts: { ...facts, d: F(['draft']) }, tasks: { d: ['a'] }, early });
  assert.deepEqual(summary(d), { total: total({ waits: 1, rest: 1 }), tasks: [] });
  d = run([kid('c'), asks('d')], { facts, tasks: { d: ['a'] }, early });
  assert.deepEqual(summary(d), { total: total({ rest: 1 }), tasks: [] });
});
