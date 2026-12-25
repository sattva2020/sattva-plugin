// Side panel, defect 1 of live check R2: facts of the live sessions were read one after another inside a 15 s budget, so
// on a family of 13 only 4 were read, and the panel wrote "никто не ждёт" without knowing. Now the live sessions are read
// in parallel, and the answer says how many were read (checked: { read, of }), whatever stopped the rest: the budget,
// FACTS_MAX, an error, a session with no folder.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { panelData, BUDGET_MS, FACTS_MAX } from '../skills/sessions/scripts/panel.mjs';
import { mapSync } from '../skills/sessions/scripts/pool.mjs';

const kid = (id, o = {}) => ({ sessionId: id, title: id, parentSessionId: 'me', originCwd: `/w/${id}`, branch: `b/${id}`, isRunning: false, createdAt: '2026-12-01T00:00:00Z', lastActivityAt: '2026-12-02T00:00:00Z', ...o });
const many = (n) => Array.from({ length: n }, (_, i) => kid(`k${i}`));
const READY = { own: true, merged: true, ownCommits: false, dirty: false, files: [], ignored: [], plans: [] };
const run = (sessions, deps = {}) => panelData({ self: 'me', originCwd: '/r', sessions }, {
  states: new Map(), sent: {}, ownerOf: () => null, repoOf: () => '/r/.git', cwd: '/here', tasksOf: () => [], readTask: () => null, ...deps,
});

test('the budget ends after 4 of 13 sessions: the answer says 4 of 13', () => {
  let t = 0;
  const d = run(many(13), { now: () => t, factsOf: () => { t += BUDGET_MS / 4; return READY; } }); // each read takes a quarter of the budget
  assert.deepEqual(d.checked, { read: 4, of: 13 });
});

test('FACTS_MAX, an error and a session with no folder are not "read" either', () => {
  assert.deepEqual(run(many(FACTS_MAX + 5), { now: () => 0, factsOf: () => READY }).checked, { read: FACTS_MAX, of: FACTS_MAX + 5 });
  const sessions = [kid('a'), kid('b'), kid('c'), kid('d', { originCwd: undefined })];
  const d = run(sessions, { now: () => 0, factsOf: (s) => { if (s.sessionId === 'b') throw new Error('git'); return READY; } });
  assert.deepEqual(d.checked, { read: 2, of: 4 });
});

test('every live session read: read equals of; archived ones and no sessions at all are not in it', () => {
  assert.deepEqual(run(many(3), { now: () => 0, factsOf: () => READY }).checked, { read: 3, of: 3 });
  const d = run([kid('a'), kid('old', { isArchived: true })], { now: () => 0, factsOf: () => READY });
  assert.deepEqual(d.checked, { read: 1, of: 1 });
  assert.equal(run([], { now: () => 0 }).checked, undefined);
});

// ---- the pool: functions run in worker threads while the caller waits
const FIXTURE = new URL('./pool-fixture.mjs', import.meta.url).href;
const job = (fn, ...args) => ({ mod: FIXTURE, fn, args });

test('pool: blocking calls run side by side, answers in order, a thrown error is an answer of its own', () => {
  const t = Date.now();
  const r = mapSync([1, 2, 3, 4, 5, 6].map((x) => job('slow', 400, x)), { size: 6, timeoutMs: 10000 });
  assert.deepEqual(r.map((x) => x.value), [2, 4, 6, 8, 10, 12]);
  assert.ok(Date.now() - t < 2000, `six calls of 400 ms took ${Date.now() - t} ms`); // one after another: 2400 ms and the start of the threads
  const e = mapSync([job('boom', 1), job('boom', 2), job('nothing', 3)], { size: 2, timeoutMs: 10000 });
  assert.deepEqual(e.map((x) => [x.ok, x.error]), [[false, 'no 1'], [false, 'no 2'], [false, 'nothing is not a function']]);
});

test('pool: at the deadline the finished answers are kept and the rest is null', () => {
  const t = Date.now();
  const r = mapSync([job('slow', 100, 1), job('slow', 30000, 2), job('slow', 100, 3)], { size: 3, timeoutMs: 6000 }); // room for slow thread starts
  assert.ok(Date.now() - t < 20000, `the caller waited ${Date.now() - t} ms`);
  assert.deepEqual(r.map((x) => x?.value ?? null), [2, null, 6]);
});

test('pool: more calls than threads are all done; none, or a zero deadline, return at once', () => {
  const r = mapSync(Array.from({ length: 9 }, (_, i) => job('slow', 50, i)), { size: 2, timeoutMs: 10000 });
  assert.deepEqual(r.map((x) => x.value), [0, 2, 4, 6, 8, 10, 12, 14, 16]);
  assert.deepEqual(mapSync([], { size: 2, timeoutMs: 1000 }), []);
  assert.deepEqual(mapSync([job('slow', 10, 1)], { size: 2, timeoutMs: 0 }), [null]);
});

// ---- the whole script on real repositories: no stubs, so the pool reads real facts
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const dirs = [];
after(() => { for (const d of dirs) try { rmSync(d, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
const git = (cwd, ...a) => {
  const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
};

test('the script reads the facts of every live session in a real repository, and says so', () => {
  const root = join(mkdtempSync(join(tmpdir(), 'ks-budget-')), 'repo');
  dirs.push(join(root, '..'));
  mkdirSync(root);
  git(root, 'init', '-q', '-b', 'main');
  writeFileSync(join(root, '.gitignore'), '.claude/\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '--no-verify', '-m', 'start');
  const sessions = ['a', 'b', 'c', 'd', 'e'].map((n) => {
    const wt = join(root, '.claude', 'worktrees', n);
    git(root, 'worktree', 'add', '-q', wt, '-b', `claude/${n}`);
    mkdirSync(join(wt, 'docs/sattva/2026-12-01-t'), { recursive: true });
    writeFileSync(join(wt, 'docs/sattva/2026-12-01-t/plan.md'), '# Plan\n\nLevel: L · Mode: feature · Status: draft\n\n## Tasks\n- [x] 1. a\n- [ ] 2. b\n');
    return { sessionId: n, title: n, branch: `claude/${n}`, isArchived: false, isRunning: false, parentSessionId: 'me', originCwd: root, worktreePath: wt, sourceBranch: 'main', createdAt: '2026-12-01T00:00:00Z', lastActivityAt: '2026-12-02T00:00:00Z' };
  });
  const r = spawnSync(process.execPath, [join(ROOT, 'skills/sessions/scripts/panel.mjs')], { input: JSON.stringify({ self: 'me', originCwd: root, own: [], sessions }), encoding: 'utf8', cwd: root, timeout: 120000 });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out.checked, { read: 5, of: 5 });
  assert.deepEqual(out.rows.map((x) => [x.id, x.code]).sort(), ['a', 'b', 'c', 'd', 'e'].map((n) => [n, 'approve']));
});
