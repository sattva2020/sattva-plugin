// Side panel, decision of the user 2026-12-12 («Да, считать только настоящие задачи»): "Готово N из M" and its bars count
// tasks only — folders docs/sattva/<date>-<name>, each once. A session with no task folder (live or archived), and one
// whose task cannot be told, is not in M: it is one line of chats, with how many of them are unread. Everything about
// waiting stays in the rows. The cache of the whole count has a version: a count made by the old rule is never shown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { panelData } from '../skills/sessions/scripts/panel.mjs';

const plan = (name, o = {}) => ({ name, path: `docs/sattva/${name}/plan.md`, status: 'implementing', open: 1, blocked: null, release: [], done: 1, total: 2, verify: false, verdict: null, fixedAfterFail: false, ...o });
const PLANS = { '2026-12-01-a': plan('2026-12-01-a'), '2026-12-02-b': plan('2026-12-02-b', { status: 'verified', open: 0, done: 2, verify: true, verdict: 'PASS' }), '2026-12-03-c': plan('2026-12-03-c', { status: 'verified', open: 0, done: 2, verify: true, verdict: 'PASS', release: ['R1'] }) };
const copy = (p) => ({ plan: p, trail: { intent: null, status: p.status, done: p.done, total: p.total, verdict: null, stale: false, release: p.release.length, steps: 0 } });
const kid = (i, o = {}) => ({ sessionId: `k${i}`, title: `k${i}`, parentSessionId: 'me', originCwd: `/w/k${i}`, branch: `b/k${i}`, isRunning: false, createdAt: '2026-12-01T00:00:00Z', lastActivityAt: '2026-12-02T00:00:00Z', ...o });
const READY = { own: true, merged: true, ownCommits: false, dirty: false, files: [], ignored: [], plans: [] };
const names = ['2026-12-01-a', '2026-12-02-b', '2026-12-03-c'];

function run(sessions, { tasks = (s) => [names[Number(s.sessionId.slice(1)) % 3]], cost = 0, clock = { t: 0 }, cache = { memos: {}, whole: null, wholeChats: null }, factsOf } = {}) {
  return panelData({ self: 'me', originCwd: '/r', sessions }, {
    cache, states: new Map(), sent: {}, ownerOf: () => null, repoOf: () => '/r/.git', cwd: '/here', now: () => clock.t,
    factsOf: factsOf ?? (() => { clock.t += cost; return READY; }),
    tasksOf: (s) => { clock.t += cost; return tasks(s); },
    readTask: (dir, name) => (dir === '/here' || dir.startsWith('/w/') ? null : copy(PLANS[name])),
  });
}
const M = (t) => (t ? t.done + t.doing + t.waits + t.rest : 0);

test('M is the number of different task folders, however many sessions touched them', () => {
  const d = run(Array.from({ length: 9 }, (_, i) => kid(i)));
  assert.equal(M(d.total), 3);
  assert.equal(d.chats, null);
});

test('sessions without a task are not in M: live, archived, and those nobody could tell', () => {
  const sessions = [kid(0), kid(1), kid(2), kid(3, { isArchived: true }), kid(4)];
  const tasks = (s) => (['k3'].includes(s.sessionId) ? [] : s.sessionId === 'k4' ? null : [names[Number(s.sessionId.slice(1)) % 3]]);
  const d = run(sessions, { tasks });
  assert.equal(M(d.total), 3);
  assert.deepEqual(d.chats, { n: 1, unknown: 1 }, 'the live one unknown; the archived one is in the archive, not in the chats (panel-archive-cleanup, I-4)');
});

test('no task at all: no scale, the line of chats stays; no sessions that count: nothing', () => {
  const d = run([kid(0), kid(1)], { tasks: () => [] });
  assert.deepEqual([d.total, d.chats], [null, { n: 2, unknown: 0 }]);
});

test('a chat that waits for you is still a row that waits; it just is not a task', () => {
  const d = run([kid(0)], { tasks: () => [] });
  d.rows.forEach((r) => assert.equal(typeof r.id, 'string'));
  assert.equal(d.rows.length, 1);
});

test('M does not move with the load: the same family, slow and fast, ends with the same M', () => {
  const sessions = Array.from({ length: 9 }, (_, i) => kid(i)).concat([kid(20, { isArchived: true })]);
  const tasks = (s) => (s.sessionId === 'k20' ? [] : [names[Number(s.sessionId.slice(1)) % 3]]);
  const fast = run(sessions, { tasks });
  let slow = null;
  const cache = { memos: {}, whole: null, wholeChats: null };
  const clock = { t: 0 };
  for (let i = 0; i < 8; i++) slow = run(sessions, { tasks, cost: 3000, clock, cache });
  assert.equal(M(slow.total), M(fast.total));
  assert.deepEqual(slow.chats, fast.chats);
  assert.equal(M(slow.total), 3);
});

test('the cache of the whole count: a file of the old rule (version 1) is not trusted', () => {
  const cfg = mkdtempSync(join(tmpdir(), 'to-'));
  const input = { self: 'me', originCwd: cfg, sessions: [{ sessionId: 'x', title: 'x', parentSessionId: 'me', isRunning: false }] }; // no folder: never read, pending
  const file = join(cfg, 'sattva-panel', `${createHash('sha1').update('me').digest('hex').slice(0, 16)}.json`);
  mkdirSync(join(cfg, 'sattva-panel'));
  const WHOLE = { done: 5, doing: 0, waits: 0, rest: 0 };
  const go = (v) => {
    writeFileSync(file, JSON.stringify({ v, memos: {}, whole: WHOLE, wholeChats: { n: 4, unknown: 0 } }));
    const r = spawnSync(process.execPath, [new URL('../skills/sessions/scripts/panel.mjs', import.meta.url).pathname.replace(/^\/(\w:)/, '$1')], { input: JSON.stringify(input), cwd: cfg, env: { ...process.env, CLAUDE_CONFIG_DIR: cfg }, encoding: 'utf8' });
    return JSON.parse(r.stdout);
  };
  assert.ok(go(2).pending > 0);
  assert.deepEqual(go(2).whole, WHOLE, 'version 2 is read');
  assert.equal(go(1).whole, null, 'version 1 is dropped');
});
