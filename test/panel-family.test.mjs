// The orchestrator view of the side panel (plan orchestrator-panel, Task 5): the family with its lists, the bar that
// follows them, the tasks that wait with no row of their own. Stubs for git except where merging is the point.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { panelData, listOf, humanSkills, readTask } from '../skills/sessions/scripts/panel.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'sessions', 'scripts', 'panel.mjs');
const roots = [];
after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
const temp = () => { const d = mkdtempSync(join(tmpdir(), 'ks-family-')); roots.push(d); return d; };

// ---- stubs: facts() entries, task copies, sessions
const at = (name) => `docs/sattva/${name}/plan.md`;
const pl = (name, o = {}) => ({ name, path: at(name), status: 'implementing', open: 1, blocked: null, release: [], done: 1, total: 2, verify: false, verdict: null, fixedAfterFail: false, ...o });
const DONE = { status: 'verified', open: 0, done: 2, verify: true, verdict: 'PASS' };
const PLANS = {
  a: pl('a'), b: pl('b', { open: 0, done: 2 }), draft: pl('draft', { status: 'draft' }), v: pl('v', DONE),
  r: pl('r', { ...DONE, release: ['R2'] }), r2: pl('r2', { ...DONE, release: ['R1'] }), i: { name: 'i', path: at('i'), intentOnly: true },
  ap: pl('ap', { status: 'approved', done: 0 }),
};
const copy = (p) => ({ plan: p, trail: { intent: null, status: p.status ?? null, done: 0, total: 0, verdict: null, stale: false, release: 0, steps: 0 } });
const F = (names = [], o = {}) => ({ own: true, merged: false, ownCommits: names.length > 0, dirty: false, files: [], ignored: [], plans: names.map((n) => PLANS[n]), ...o });
const kid = (id, o = {}) => ({ sessionId: id, title: `t-${id}`, parentSessionId: 'me', originCwd: '/r', worktreePath: `/r/${id}`, branch: `b/${id}`, sourceBranch: 'main', isRunning: false, createdAt: '2026-12-01T00:00:00Z', lastActivityAt: '2026-12-02T00:00:00Z', ...o });
const MERGED = F([], { ownCommits: false, merged: true });

// facts and tasks by session id; own = the orchestrator's own task names
function run(sessions, { facts = {}, tasks = {}, own = [], ...deps } = {}) {
  return panelData({ self: 'me', originCwd: '/r', own, sessions }, {
    states: new Map(), since: new Map(), sent: {}, early: {}, ownerOf: () => null, repoOf: (d) => (d.includes('other') ? '/other/.git' : '/r/.git'),
    cwd: '/here', now: () => 0, queue: () => ({ run: null, queue: [] }),
    factsOf: (s) => facts[s.sessionId] ?? MERGED, tasksOf: (s) => tasks[s.sessionId] ?? [],
    readTask: (dir, name) => (PLANS[name] ? copy(PLANS[name]) : null), ...deps,
  });
}
const row = (d, id) => d.family.find((r) => r.id === id);
const summary = (d) => ({ total: d.total, tasks: d.tasks.map((t) => t.task).sort() });
const total = (o = {}) => ({ done: 0, doing: 0, waits: 0, rest: 0, ...o });
const early = (id, atMs = 0) => ({ [id]: { reason: 'later', at: atMs } });
const asks = (id, o = {}) => kid(id, { appState: 'needs_input', ...o });

test('human steps: the skills of the plugin that only a person can start', () => {
  const names = humanSkills();
  for (const n of ['implement', 'fix', 'plan', 'review']) assert.ok(names.has(n), n);
  assert.ok(!names.has('verify'));
  const d = run([kid('c'), kid('d'), kid('e')], {
    facts: { c: F(['a']), d: F(['b']), e: F([], { plans: [pl('a', { verdict: 'FAIL' })], ownCommits: true }) },
  });
  assert.deepEqual([row(d, 'c').code, row(d, 'c').wait, row(d, 'c').list, row(d, 'c').next], ['human', true, 'wait', `/sattva:implement ${at('a')}`]);
  assert.deepEqual([row(d, 'd').code, row(d, 'd').list], ['step', 'idle']); // /sattva:verify stays the agent's
  assert.deepEqual([row(d, 'e').code, row(d, 'e').next], ['human', '/sattva:fix verify']);
});

test('lists: the first line of the table that matches decides, one list per session', () => {
  const r = (o) => ({ state: 'idle', code: null, wait: false, since: 100, ...o });
  const cases = [
    ['work', r({ state: 'working', wait: true }), { dialog: true, early: { at: 1 }, mergeable: true }],
    ['wait', r({ code: 'release' }), { dialog: true, early: { at: 200 }, mergeable: true }],
    ['early', r({ code: 'release', wait: true }), { early: { at: 1 }, mergeable: true }],
    ['early', r({ code: 'answer', wait: true }), { early: { at: 200 } }], // asked before the mark
    ['wait', r({ code: 'answer', wait: true }), { early: { at: 50 } }], // asked after it
    ['wait', r({ code: 'failed', wait: true }), { early: { at: 50 } }],
    ['merge', r({ code: 'merge', wait: true }), { mergeable: true }],
    ['merge', r({ code: 'release', wait: true }), { mergeable: true }],
    ['merge', r({ code: 'ignored', wait: true }), { mergeable: true }],
    ['wait', r({ code: 'answer', wait: true }), { mergeable: true }],
    ['wait', r({ code: 'approve', wait: true }), {}],
    ['idle', r({ code: 'step' }), {}],
    ['idle', r({ state: 'unknown', code: 'unknown' }), {}],
    ['idle', r({}), {}],
  ];
  for (const [list, got, o] of cases) assert.equal(listOf(got, o), list, JSON.stringify([got, o]));
  const d = run([kid('c'), kid('d', { isRunning: true }), asks('e')], { facts: { c: F(['r']) }, states: new Map([['d', 'busy']]) });
  assert.deepEqual(d.family.map((x) => [x.id, x.list]), [['c', 'merge'], ['d', 'work'], ['e', 'wait']]);
});

test('bar agrees with the lists: a task waits only when a row or an entry says it', () => {
  // a mark: the session's task rests, its second task awaiting a check rests too
  let d = run([kid('c')], { facts: { c: F(['a', 'b']) }, early: early('c') });
  assert.equal(row(d, 'c').list, 'early');
  assert.deepEqual(summary(d), { total: total({ rest: 2 }), tasks: [] });
  // another session waits on the same task → waits; on its own → the marked one rests, no entry
  d = run([kid('c'), asks('d')], { facts: { c: F(['a']), d: F(['a']) }, early: early('c') });
  assert.deepEqual(summary(d), { total: total({ waits: 1 }), tasks: [] });
  d = run([kid('c'), kid('d')], { facts: { c: F(['a']), d: F(['draft']) }, early: early('c') });
  assert.deepEqual(summary(d), { total: total({ waits: 1, rest: 1 }), tasks: [] });
  // the current task is ready to merge, an old merged one still has an open release step
  d = run([kid('c')], { facts: { c: F(['v']) }, tasks: { c: ['r'] } });
  assert.equal(row(d, 'c').list, 'merge');
  assert.deepEqual(summary(d), { total: total({ done: 1, waits: 1 }), tasks: ['r'] });
  // the app says working, the registry idle, a release step open: in work, no entry
  d = run([kid('c', { appState: 'working' })], { facts: { c: F(['r']) }, states: new Map([['c', 'idle']]) });
  assert.deepEqual([row(d, 'c').list, row(d, 'c').state], ['work', 'working']);
  assert.deepEqual(summary(d), { total: total({ doing: 1 }), tasks: [] });
  // a waiting session of a merged branch whose old commits touched a task another one holds: rests, no entry
  for (const o of [{ early: early('d') }, {}]) {
    d = run([asks('c'), kid('d')], { facts: { d: F(['r']) }, tasks: { c: ['r'] }, ...o });
    assert.deepEqual(summary(d), { total: total({ rest: 1 }), tasks: [] });
  }
  // an intent-only folder before a draft: the current task is the draft, the folder waits as an entry
  d = run([kid('c')], { facts: { c: F(['i', 'draft']) } });
  assert.deepEqual(summary(d), { total: total({ waits: 2 }), tasks: ['i'] });
  // every plan of the branch finished, an old merged one with a step open
  d = run([kid('c')], { facts: { c: F(['v']) }, tasks: { c: ['v', 'r'] } });
  assert.deepEqual(summary(d), { total: total({ done: 1, waits: 1 }), tasks: ['r'] });
  // two verified tasks in one branch: the second rests while the branch is held (marked, or asked a question)
  for (const o of [{ early: early('c') }, {}]) {
    d = run([o.early ? kid('c') : asks('c')], { facts: { c: F(['r', 'r2']) }, ...o });
    assert.deepEqual(summary(d), { total: o.early ? total({ rest: 2 }) : total({ waits: 1, rest: 1 }), tasks: [] });
  }
  // the plan is held by another live session: not this family's to wait for
  d = run([kid('c')], { facts: { c: F(['a']) }, ownerOf: () => ({ live: true, mine: false, owner: { place: 'p', branch: 'b', since: 't' } }) });
  assert.equal(row(d, 'c').code, 'owner');
  assert.deepEqual(summary(d), { total: total({ rest: 1 }), tasks: [] });
  // an own task a child leads, finished in its branch or waiting there for a check: covered, no own line
  for (const n of ['v', 'b']) {
    d = run([kid('c')], { facts: { c: F([n]) }, own: [n] });
    assert.deepEqual(d.me.covered, [n]);
  }
  d = run([kid('c')], { facts: { c: F(['a']) }, own: ['a'], ownerOf: () => ({ live: true, mine: false, owner: { place: 'p', branch: 'b', since: 't' } }) });
  assert.deepEqual([d.me.covered, summary(d)], [[], { total: total({ waits: 1 }), tasks: ['a'] }]);
});

test('task rows: a step that no session row can say gets an entry of its own', () => {
  let d = run([kid('c')], { tasks: { c: ['r'] } });
  assert.deepEqual(d.tasks, [{ task: 'r', code: 'release', arg: 'R2', next: `/sattva:implement ${at('r')}`, id: 'c' }]);
  // ended with a question: the row and the entry
  d = run([asks('c')], { tasks: { c: ['r'] } });
  assert.deepEqual([row(d, 'c').list, d.tasks.map((t) => t.id)], ['wait', ['c']]);
  // only an archived session knows it: no session to open, so the archive holds it, not «Waiting for you» (panel-archive-cleanup, I-1)
  d = run([kid('gone', { isArchived: true }), kid('c')], { tasks: { gone: ['r'] }, git: () => ({ code: 1, out: '', err: '' }) }); // its branch is deleted
  assert.deepEqual(d.tasks.map((t) => [t.task, t.id]), []);
  assert.deepEqual(d.archive.tasks, [{ task: 'r', release: ['R2'] }]);
  // the orchestrator's own second draft, and every step closed
  d = run([kid('c')], { own: ['a', 'draft'] });
  assert.deepEqual(d.tasks.filter((t) => t.task === 'draft'), [{ task: 'draft', code: 'approve', arg: '', next: `/sattva:plan ${at('draft')}`, id: null }]);
  d = run([kid('c')], { tasks: { c: ['v'] } });
  assert.deepEqual(d.tasks, []);
});

test('an accepted plan (verified, FAIL with accepted findings) waits for its release steps, not for a fix', () => {
  const dir = temp();
  const folder = join(dir, 'docs/sattva/v');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'plan.md'), '# Plan\nLevel: L · Mode: feature · Status: verified\n## Release\n- [ ] R1. push\n');
  const fail = '# Verify\nDate: 2026-12-13 · Base: a · Verdict: FAIL\n';
  writeFileSync(join(folder, 'verify.md'), fail);
  assert.equal(readTask(dir, 'v').plan.verdict, 'FAIL'); // a later run that failed stays a FAIL
  writeFileSync(join(folder, 'verify.md'), `${fail}Accepted finding by o 2026-12-13: Row 1\n`);
  assert.equal(readTask(dir, 'v').plan.verdict, null);
  // facts() of triage.mjs settles the accepted FAIL itself (verdict null; sessions-accepted-fail.test.mjs on git)
  const facts = { c: F([], { plans: [pl('v', { ...DONE, verdict: null, release: ['R1'] })], ownCommits: true }) };
  const d = run([kid('c', { worktreePath: dir })], { facts, tasks: { c: ['v'] }, readTask });
  assert.deepEqual([row(d, 'c').code, row(d, 'c').list], ['release', 'merge']);
});

test('side chat: alone no view; next to a child it shows only while it waits, never in the bar', () => {
  const chat = (o = {}) => kid('s', { sideChat: true, ...o });
  assert.equal('family' in run([chat()]), false);
  let d = run([kid('c'), chat({ appState: 'needs_input' })], { facts: { c: F(['a']) } });
  assert.deepEqual(d.family.map((x) => [x.id, x.list]), [['c', 'wait'], ['s', 'wait']]);
  assert.deepEqual(d.total, total({ waits: 1 }));
  d = run([kid('c'), chat()], {});
  assert.deepEqual(d.family.map((x) => x.id), ['c']);
});

test('all levels: grandchildren, also under an archived child, named by who started them; another repository is not seen', () => {
  const d = run([kid('c'), kid('g', { parentSessionId: 'c' }), kid('old', { isArchived: true }), kid('h', { parentSessionId: 'old' }), kid('far', { originCwd: '/other' })]);
  assert.deepEqual(d.family.map((x) => [x.id, x.parent]), [['c', null], ['g', 't-c'], ['h', 't-old']]);
});

test('since: the registry while it works, else the older of the registry and the last activity', () => {
  const last = Date.parse('2026-12-02T00:00:00Z');
  const sinceOf = (state, since) => row(run([kid('c')], { states: new Map(state ? [['c', state]] : []), since: new Map(since === undefined ? [] : [['c', since]]) }), 'c').since;
  assert.equal(sinceOf('busy', last + 5), last + 5);
  assert.equal(sinceOf('busy'), null);
  assert.equal(sinceOf('idle', last - 5), last - 5);
  assert.equal(sinceOf('idle', last + 9), last); // the app restarted: the record is new, the wait is not
  assert.equal(sinceOf(null), last);
});

test('app state: what the app knows beside the registry', () => {
  const state = (reg, appState) => {
    const x = row(run([kid('c', { appState })], { states: new Map(reg ? [['c', reg]] : []), facts: { c: F(['b']) } }), 'c');
    return `${x.state}/${x.code}`;
  };
  for (const reg of ['busy', 'waiting', 'idle', null]) {
    const base = { busy: 'working/null', waiting: 'waiting/answer', idle: 'idle/step', null: 'idle/step' }[reg];
    assert.equal(state(reg, undefined), base, `${reg}`);
    assert.equal(state(reg, 'idle'), base, `${reg} idle`);
    assert.equal(state(reg, 'unread'), base, `${reg} unread`);
    assert.equal(state(reg, 'needs_input'), 'waiting/answer', `${reg} needs_input`);
    assert.equal(state(reg, 'failed'), reg === 'idle' || reg === null ? 'idle/failed' : base, `${reg} failed`);
    assert.equal(state(reg, 'working'), reg === 'idle' || reg === null ? 'working/null' : base, `${reg} working`);
  }
  // a background command of a session whose plan is approved and not started: still the person's step
  const bg = (name) => row(run([kid('c', { appState: 'working' })], { states: new Map([['c', 'idle']]), since: new Map([['c', 5]]), facts: { c: F([name]) } }), 'c');
  assert.deepEqual([bg('ap').list, bg('ap').code], ['wait', 'human']);
  assert.deepEqual([bg('a').list, bg('a').since], ['work', 5]);
});

test('tests: who runs and who waits, a session outside the family has no name', () => {
  const queue = () => ({ run: { since: '2026-12-02T00:00:00.000Z', session: 'me' }, queue: [{ since: '2026-12-02T00:01:00.000Z', session: 'c' }, { since: '2026-12-02T00:02:00.000Z', session: 'local_stranger' }] });
  const d = run([kid('c')], { queue });
  assert.deepEqual([d.tests.run.who, d.tests.queue.map((q) => q.who)], ['self', ['c', null]]);
  assert.equal(d.tests.run.since, Date.parse('2026-12-02T00:00:00.000Z'));
  assert.equal(run([kid('c')]).tests, null);
  assert.equal(run([kid('c')], { queue: () => { throw new Error('no'); } }).tests, null);
});

test('no children: no new keys', () => {
  const d = run([kid('p', { parentSessionId: undefined })]);
  assert.deepEqual(['family', 'tasks', 'tests', 'human', 'me'].filter((k) => k in d), []);
  assert.deepEqual(d.rows, []);
});

test('own task: with a child session the bar says what waits; a FAIL that was fixed waits for no one', () => {
  const root = temp();
  const put = (name, verify, newer) => {
    const dir = join(root, 'docs/sattva', name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'plan.md'), '# Plan: x\n\nLevel: L · Mode: feature · Status: implementing\n\n## Tasks\n- [x] 1. a\n');
    writeFileSync(join(dir, 'verify.md'), verify);
    const time = new Date(Date.now() - (newer ? -60_000 : 60_000));
    utimesSync(join(dir, 'plan.md'), time, time);
  };
  put('fresh', 'Verdict: FAIL\n', false);
  put('fixed', 'Verdict: FAIL\n', true);
  put('passed', 'Verdict: PASS\n', true);
  assert.deepEqual(['fresh', 'fixed', 'passed'].map((n) => readTask(root, n).plan.fixedAfterFail), [false, true, false]);
  const own = (name, sessions = [kid('c')]) => run(sessions, { own: [name], readTask: (d, n) => readTask(root, n) ?? (PLANS[n] ? copy(PLANS[n]) : null) });
  assert.deepEqual([own('fresh').total, own('fresh').tasks.map((t) => t.next)], [total({ waits: 1 }), ['/sattva:fix verify']]);
  assert.deepEqual([own('fixed').total, own('fixed').tasks], [total({ rest: 1 }), []]);
  assert.deepEqual(own('ap').tasks.map((t) => t.code), ['human']);
  assert.deepEqual(own('ap', [kid('gone', { isArchived: true })]).total, total({ rest: 1 })); // no live child: the old rule
});

// ---- merging, on a real repository
const git = (cwd, ...a) => {
  const r = spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
function commit(root, files, msg) {
  for (const [f, body] of Object.entries(files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), body); }
  git(root, 'add', '-A');
  git(root, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--no-verify', '-m', msg);
}
const PLAN = (release) => `# Plan: x\n\nLevel: L · Mode: feature · Status: verified\n\n## Tasks\n- [x] 1. a\n${release ? '\n## Release\n- [ ] R1. merge\n' : ''}`;

test('real git: a child and a grandchild — one list each, /sattva:implement waits for you, a marked one is too early', () => {
  const main = join(temp(), 'repo');
  mkdirSync(main);
  git(main, 'init', '-q', '-b', 'main');
  commit(main, { 'README.md': 'x' }, 'start');
  const open = '# Plan: x\n\nLevel: L · Mode: feature · Status: approved\n\n## Tasks\n- [ ] 1. a\n';
  const tree = (id, parentSessionId) => {
    const wt = join(dirname(main), id);
    git(main, 'worktree', 'add', '-q', wt, '-b', `claude/${id}`);
    commit(wt, { [`docs/sattva/2026-12-01-${id}/plan.md`]: open }, 'plan');
    return kid(`local_${id}`, { parentSessionId, originCwd: main, worktreePath: wt, branch: `claude/${id}` });
  };
  const child = tree('c', 'me');
  const grand = tree('g', 'local_c');
  const mark = spawnSync(process.execPath, [SCRIPT, 'early', 'local_g', 'waits for the merge of c'], { cwd: main, encoding: 'utf8' });
  assert.equal(mark.status, 0, mark.stderr);
  const d = panelData({ self: 'me', originCwd: main, sessions: [child, grand] }, { states: new Map(), since: new Map(), sent: {}, ownerOf: () => null, cwd: main, queue: () => ({ run: null, queue: [] }) });
  assert.deepEqual(d.family.map((r) => r.id).sort(), ['local_c', 'local_g']); // each live session once, in one list
  assert.deepEqual([row(d, 'local_c').list, row(d, 'local_c').next], ['wait', '/sattva:implement docs/sattva/2026-12-01-c/plan.md']);
  assert.deepEqual([row(d, 'local_g').list, row(d, 'local_g').early], ['early', 'waits for the merge of c']);
});

test('mergeable: a verified branch waits for the merge, not after it, also from cached facts; the cache file keeps its keys', () => {
  const main = join(temp(), 'repo');
  mkdirSync(main);
  git(main, 'init', '-q', '-b', 'main');
  commit(main, { 'README.md': 'x' }, 'start');
  const wt = join(dirname(main), 'wt');
  git(main, 'worktree', 'add', '-q', wt, '-b', 'claude/c');
  commit(wt, { 'docs/sattva/2026-12-01-t/plan.md': PLAN(true) }, 'plan');
  const session = (o = {}) => kid('c', { originCwd: main, worktreePath: wt, branch: 'claude/c', ...o });
  const look = (o = {}, cache = { memos: {}, whole: null }) => row(panelData({ self: 'me', originCwd: main, sessions: [session(o)] }, { states: new Map(), since: new Map(), sent: {}, early: {}, ownerOf: () => null, cwd: main, queue: () => ({ run: null, queue: [] }), cache }), 'c');
  const cache = { memos: {}, whole: null };
  let x = look({}, cache);
  assert.deepEqual([x.list, x.code, x.merge], ['merge', 'release', { branch: 'claude/c', base: 'main' }]);
  assert.deepEqual([look({ appState: 'needs_input' }).list, look({ appState: 'needs_input' }).merge?.branch], ['wait', 'claude/c']);
  writeFileSync(join(wt, 'stray.txt'), 'x');
  assert.notEqual(look().list, 'merge'); // uncommitted files
  rmSync(join(wt, 'stray.txt'));
  git(main, 'update-ref', 'refs/remotes/origin/main', 'main');
  const origin = { memos: {}, whole: null };
  assert.equal(look({ sourceBranch: 'origin/main' }, origin).list, 'merge'); // no local branch of that name
  git(main, '-c', 'user.name=t', '-c', 'user.email=t@t', 'merge', '-q', '--no-ff', '--no-verify', '-m', 'merge', 'claude/c');
  x = look({}, cache); // same cache, same lastActivityAt: the orchestrator merged without the session knowing
  assert.deepEqual([x.list !== 'merge' && x.list !== 'wait', x.merge], [true, null]);
  assert.deepEqual([look().list, look().merge], ['idle', null]);
  git(main, 'worktree', 'remove', '--force', wt);
  git(main, 'branch', '-q', '-D', 'claude/c');
  assert.ok(look({ sourceBranch: 'origin/main' }, origin).id); // branch gone, cached facts: the answer stands
  // a branch without a plan is not checked: it waits with «merge»
  const bare = join(dirname(main), 'bare');
  git(main, 'worktree', 'add', '-q', bare, '-b', 'claude/b');
  commit(bare, { 'note.txt': 'x' }, 'work');
  x = row(panelData({ self: 'me', originCwd: main, sessions: [kid('c', { originCwd: main, worktreePath: bare, branch: 'claude/b' })] }, { states: new Map(), sent: {}, early: {}, ownerOf: () => null, cwd: main }), 'c');
  assert.deepEqual([x.list, x.code], ['idle', 'merge']); // a step of the orchestrator is not «Waiting for you» (owner-only-waits I-2)
  // the CLI's cache file has the keys it had
  const cfg = temp();
  const r = spawnSync(process.execPath, [SCRIPT], { input: JSON.stringify({ self: 'me', originCwd: main, sessions: [kid('c', { originCwd: main, worktreePath: bare, branch: 'claude/b' })] }), encoding: 'utf8', cwd: main, env: { ...process.env, CLAUDE_CONFIG_DIR: cfg } });
  assert.equal(r.status, 0, r.stderr);
  const [file] = readdirSync(join(cfg, 'sattva-panel'));
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(cfg, 'sattva-panel', file), 'utf8'))).sort(), ['archived', 'copies', 'fails', 'memos', 'stalled', 'v', 'whole', 'wholeChats']);
});
