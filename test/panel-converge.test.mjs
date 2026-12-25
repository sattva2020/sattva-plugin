// Side panel, second round of live check R2: a run that could not read everything gave another count every time (the
// unread sessions became units of their own), and nothing a run read was kept for the next. Now a run says how much is
// still unknown (pending), keeps what it read (deps.cache), the next run starts from the rest, and the runs add up to the
// count of a run with all the time there is. A folder outside git never holds the count open.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { panelData, BUDGET_MS } from '../skills/sessions/scripts/panel.mjs';

const at = (name) => `docs/sattva/${name}/plan.md`;
const plan = (name, o = {}) => ({ name, path: at(name), status: 'implementing', open: 1, blocked: null, release: [], done: 1, total: 2, verify: false, verdict: null, fixedAfterFail: false, ...o });
const PLANS = { t0: plan('t0', { status: 'verified', open: 0, done: 2, verify: true, verdict: 'PASS' }), t1: plan('t1', { status: 'verified', open: 0, done: 2, verify: true, verdict: 'PASS', release: ['R1'] }), t2: plan('t2') };
const copy = (p) => ({ plan: p, trail: { intent: null, status: p.status, done: p.done, total: p.total, verdict: null, stale: false, release: p.release.length, steps: 0 } });
const kid = (i, o = {}) => ({ sessionId: `k${i}`, title: `k${i}`, parentSessionId: 'me', originCwd: `/w/k${i}`, branch: `b/k${i}`, isRunning: false, createdAt: '2026-12-01T00:00:00Z', lastActivityAt: '2026-12-02T00:00:00Z', ...o });
const family = (n, o = {}) => Array.from({ length: n }, (_, i) => kid(i, o));
const READY = { own: true, merged: true, ownCommits: false, dirty: false, files: [], ignored: [], plans: [] };

// one run; `cost` ms of the clock go on every read of facts and of tasks
function run(sessions, { cost = 0, calls = { facts: 0, tasks: 0 }, factsOf, clock = { t: 0 }, cache = { memos: {}, whole: null } } = {}) {
  return panelData({ self: 'me', originCwd: '/r', sessions }, {
    cache, states: new Map(), sent: {}, ownerOf: () => null, repoOf: () => '/r/.git', cwd: '/here', now: () => clock.t,
    factsOf: factsOf ?? (() => { calls.facts += 1; clock.t += cost; return READY; }),
    tasksOf: (s) => { calls.tasks += 1; clock.t += cost; return [`t${Number(s.sessionId.slice(1)) % 3}`]; },
    readTask: (dir, name) => (dir === '/here' || dir.startsWith('/w/') ? null : copy(PLANS[name])),
  });
}
// the runs one after another, sharing the cache as the CLI does through its file
function runs(sessions, n, o) {
  const clock = { t: 0 };
  const calls = { facts: 0, tasks: 0 };
  const cache = { memos: {}, whole: null };
  const out = [];
  for (let i = 0; i < n; i++) out.push(run(sessions, { ...o, clock, calls, cache }));
  return { out, calls, cache };
}

test('slow reads: every run says what is still unknown, and the runs add up to the count of a run with all the time', () => {
  const sessions = family(13);
  const whole = run(sessions).total; // no cost, no budget problem
  const { out } = runs(sessions, 8, { cost: BUDGET_MS / 6 });
  assert.ok(out[0].pending > 0 && out[0].checked.read < 13, 'the first run is short');
  const pending = out.map((d) => d.pending);
  assert.deepEqual(pending, [...pending].sort((a, b) => b - a), 'what is unknown only shrinks');
  assert.equal(out.at(-1).pending, 0);
  assert.deepEqual(out.at(-1).checked, { read: 13, of: 13 });
  assert.deepEqual(out.at(-1).total, whole);
  assert.deepEqual(runs(sessions, 8, { cost: BUDGET_MS / 6 }).out.at(-1).total, whole, 'and it stays there');
});

test('the count at the end is the same however slow git was', () => {
  const sessions = family(13);
  const ends = [0, BUDGET_MS / 20, BUDGET_MS / 6, BUDGET_MS / 2].map((cost) => runs(sessions, 14, { cost }).out.at(-1));
  for (const d of ends) assert.equal(d.pending, 0);
  for (const d of ends) assert.deepEqual(d.total, ends[0].total);
  assert.equal(ends[0].total.done + ends[0].total.doing + ends[0].total.waits + ends[0].total.rest, 3, 'three tasks, not thirteen sessions');
});

test('a session that did nothing since is not read again; one that did, or a part older than MEMO_MS (10 min), is', () => {
  const sessions = family(4);
  const { cache } = runs(sessions, 1, {});
  const calls = { facts: 0, tasks: 0 };
  run(sessions, { calls, cache });
  assert.deepEqual(calls, { facts: 0, tasks: 0 });
  run([{ ...sessions[0], lastActivityAt: '2026-12-03T00:00:00Z' }, ...sessions.slice(1)], { calls, cache });
  assert.deepEqual(calls, { facts: 1, tasks: 1 });
  run(sessions, { calls, cache, clock: { t: 11 * 60 * 1000 } });
  assert.deepEqual(calls, { facts: 5, tasks: 5 });
});

test('a folder outside git never holds the count open; a read that failed for another reason does', () => {
  const sessions = family(5);
  const nogit = (s) => { if (s.sessionId === 'k1' || s.sessionId === 'k3') throw new Error('fatal: not a git repository (or any of the parent directories): .git'); return READY; };
  const d = run(sessions, { factsOf: nogit });
  assert.deepEqual([d.checked, d.pending], [{ read: 3, of: 5 }, 0]);
  const broken = run(sessions, { factsOf: (s) => { if (s.sessionId === 'k1') throw new Error('git exited 1'); return READY; } });
  assert.deepEqual([broken.checked, broken.pending], [{ read: 4, of: 5 }, 1]);
});

test('while a run is short the answer carries the last whole count; a session that left is forgotten', () => {
  const sessions = family(13);
  const clock = { t: 0 };
  const cache = { memos: {}, whole: null };
  const short = run(sessions, { cost: BUDGET_MS / 6, clock, cache });
  assert.ok(short.pending > 0);
  assert.equal(short.whole, null, 'nothing whole yet');
  let d = short;
  for (let i = 0; i < 8 && d.pending > 0; i++) d = run(sessions, { cost: BUDGET_MS / 6, clock, cache });
  assert.deepEqual([d.pending, d.whole], [0, d.total]);
  // a later short run (the sessions did something, the reads are slow again): its own count is not the one to show
  const later = run(sessions.map((s) => ({ ...s, lastActivityAt: '2026-12-05T00:00:00Z' })), { cost: BUDGET_MS / 6, clock, cache });
  assert.ok(later.pending > 0);
  assert.deepEqual(later.whole, d.total);
  run(sessions.slice(0, 2), { cache });
  assert.deepEqual(Object.keys(cache.memos).sort(), ['k0', 'k1']);
});

test('an owner record nobody had time to read is unknown, not "no owner"', () => {
  const clock = { t: 0 };
  const plan1 = { ...PLANS.t2, status: 'implementing' };
  // the tasks of the session are known from an earlier run; the facts eat the whole budget, the owners come last
  const cache = { memos: { k0: { at: '2026-12-02T00:00:00Z', tasks: ['t2'], tasksAt: 0 } }, whole: null };
  const d = panelData({ self: 'me', originCwd: '/r', sessions: family(1) }, {
    cache, states: new Map(), sent: {}, repoOf: () => '/r/.git', cwd: '/here', now: () => clock.t,
    factsOf: () => { clock.t += BUDGET_MS; return { ...READY, merged: false, ownCommits: true, plans: [plan1] }; },
    tasksOf: () => [], ownerOf: () => ({ remote: 'x' }), readTask: () => null,
  });
  assert.equal(d.pending, 1, 'the owner record was skipped: the count is not whole');
});

test('the cache file: two panels of one session, files of gone sessions', async () => {
  const { spawnSync } = await import('node:child_process');
  const { mkdtempSync, existsSync, writeFileSync, utimesSync, readdirSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const cfg = mkdtempSync(join(tmpdir(), 'pc-'));
  const dir = join(cfg, 'sattva-panel');
  (await import('node:fs')).mkdirSync(dir, { recursive: true });
  const old = join(dir, 'gone.json');
  writeFileSync(old, '{}'); const week = (Date.now() - 8 * 24 * 3600 * 1000) / 1000; utimesSync(old, week, week);
  const input = JSON.stringify({ self: 'me', originCwd: cfg, sessions: [] });
  const run = () => spawnSync(process.execPath, [new URL('../skills/sessions/scripts/panel.mjs', import.meta.url).pathname.replace(/^\/(\w:)/, '$1')], { input, cwd: cfg, env: { ...process.env, CLAUDE_CONFIG_DIR: cfg } });
  const a = run(), b = run(); // two copies, one after another here; each writes a temp file of its own pid
  assert.equal(a.status, 0); assert.equal(b.status, 0);
  assert.ok(!existsSync(old), 'a file a week old is removed');
  assert.deepEqual(readdirSync(dir).filter((n) => n.endsWith('.tmp')), [], 'no temp file is left');
  assert.equal(readdirSync(dir).filter((n) => n.endsWith('.json')).length, 1);
});
