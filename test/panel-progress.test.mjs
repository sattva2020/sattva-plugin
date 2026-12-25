// The overall progress of the side panel: which tasks a session worked on (git's reflog), how each unit is counted, the
// roadmap. Rules: docs/sattva/2026-12-10-panel-progress/plan.md, Design.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { facts } from '../skills/sessions/scripts/triage.mjs';
import { panelData, readTask, roadmapOf, tasksOf, BUDGET_MS, FACTS_MAX } from '../skills/sessions/scripts/panel.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const roots = [];
after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
const temp = () => { const d = mkdtempSync(join(tmpdir(), 'ks-progress-')); roots.push(d); return d; };

// hour n of a made-up day three days ago: the reflog takes its time from the committer date
const DAY = Math.floor(Date.now() / 1000) * 1000 - 3 * 86400000;
const H = (n) => new Date(DAY + n * 3600000).toISOString();
const git = (cwd, at, ...a) => {
  const date = `${Math.floor(Date.parse(H(at)) / 1000)} +0000`;
  const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8', env: { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
function commit(root, at, files, msg = 'work', ...extra) {
  for (const [f, body] of Object.entries(files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), body); }
  git(root, at, 'add', '-A');
  git(root, at, 'commit', '-q', '--no-verify', '-m', msg, ...extra);
}
function repo() {
  const root = join(temp(), 'repo');
  mkdirSync(root);
  git(root, 0, 'init', '-q', '-b', 'main');
  commit(root, 0, { '.gitignore': '.claude/\n' }, 'start');
  return root;
}
const worktree = (root, at, name, branch = `claude/${name}`) => {
  const dir = join(root, '.claude', 'worktrees', name);
  git(root, at, 'worktree', 'add', '-q', dir, '-b', branch);
  return dir;
};
const planText = (status, tasks = '- [x] 1. a', release = '') => `# Plan\n\nLevel: L · Mode: feature · Status: ${status}\n\n## Tasks\n${tasks}\n${release ? `\n## Release\n${release}\n` : ''}`;
const at = (name, file = 'plan.md') => `docs/sattva/${name}/${file}`;

// ---- tasksOf on a real repository
test('tasksOf: the commits of a worktree inside the lifetime of the session, newest first', () => {
  const root = repo();
  const dir = worktree(root, 1, 'one');
  commit(dir, 2, { [at('t1', 'intent.md')]: 'a' });
  commit(dir, 3, { [at('t2')]: 'a', 'src/x.js': '1', [at('t9', 'live-run.md')]: 'x' });
  commit(dir, 6, { [at('t3')]: 'a' });
  const s = { sessionId: 'c', originCwd: root, worktreePath: dir, branch: 'claude/one', createdAt: H(1), lastActivityAt: H(4), state: 'idle' };
  assert.deepEqual(tasksOf(s, root), ['t2', 't1']);
  // two sessions in one worktree, one after the other: the idle one does not get the later one's task
  assert.deepEqual(tasksOf({ ...s, createdAt: H(5), lastActivityAt: H(7) }, root), ['t3']);
  // no upper bound for a session that works or waits for an answer now
  for (const state of ['working', 'waiting']) assert.deepEqual(tasksOf({ ...s, state }, root), ['t3', 't2', 't1']);
  assert.deepEqual(tasksOf({ ...s, state: 'unknown' }, root), ['t2', 't1']);
  // started inside that worktree; an archived one that only gives its cwd
  assert.deepEqual(tasksOf({ ...s, originCwd: dir }, root), ['t2', 't1']);
  assert.deepEqual(tasksOf({ ...s, originCwd: dir, worktreePath: undefined }, root), ['t2', 't1']);
  assert.deepEqual(tasksOf({ sessionId: 'c', isArchived: true, cwd: dir, originCwd: root, createdAt: H(1), lastActivityAt: H(4) }, root), ['t2', 't1']);
  // the lifetime is not known
  for (const o of [{ createdAt: undefined }, { createdAt: 'soon' }, { lastActivityAt: 'later' }, { lastActivityAt: undefined }]) assert.equal(tasksOf({ ...s, ...o }, root), null);
  // the journal begins after the session ended: it says nothing about it
  assert.equal(tasksOf({ ...s, createdAt: H(0), lastActivityAt: H(0) }, root), null);
});

test('tasksOf: merged folders, mass edits, amend and cherry-pick', () => {
  const root = repo();
  const dir = worktree(root, 1, 'one');
  const s = { sessionId: 'c', originCwd: root, worktreePath: dir, branch: 'claude/one', createdAt: H(1), lastActivityAt: H(9), state: 'idle' };
  assert.deepEqual(tasksOf(s, root), []);
  commit(root, 2, { [at('alien')]: 'a' });
  git(dir, 3, 'merge', '-q', 'main'); // a fast-forward: `merge main: Fast-forward`
  assert.match(git(dir, 3, 'reflog', '-1', '--format=%gs'), /^merge main: Fast-forward/);
  assert.deepEqual(tasksOf(s, root), []);
  commit(dir, 4, Object.fromEntries(['m1', 'm2', 'm3', 'm4'].map((n) => [at(n), 'a'])));
  assert.equal(tasksOf(s, root), null); // only a mass edit: the search may have missed
  commit(dir, 5, { [at('t1')]: 'a' });
  commit(dir, 5, { [at('t2')]: 'a' }, 'again', '--amend');
  assert.deepEqual(tasksOf(s, root).sort(), ['t1', 't2']);
  const other = worktree(root, 1, 'other');
  commit(other, 5, { [at('picked')]: 'a' });
  const sha = git(other, 5, 'rev-parse', 'HEAD');
  git(dir, 6, 'cherry-pick', sha);
  assert.deepEqual(tasksOf(s, root)[0], 'picked');
  // a merge with a commit of its own brings the other side's folders too
  commit(other, 7, { [at('alien2')]: 'a' });
  git(dir, 8, 'merge', '-q', '--no-edit', 'claude/other');
  assert.ok(!tasksOf(s, root).includes('alien2'));
});

test('tasksOf: the folder is gone — the branch answers, a guessed name never says "none"', () => {
  const root = repo();
  const dir = worktree(root, 1, 'gone');
  commit(dir, 2, { [at('t1')]: 'a' });
  git(root, 3, 'worktree', 'remove', '--force', dir);
  assert.ok(!existsSync(dir));
  const s = { sessionId: 'c', isArchived: true, originCwd: root, worktreePath: dir, branch: 'claude/gone', createdAt: H(1), lastActivityAt: H(3) };
  assert.deepEqual(tasksOf(s, root), ['t1']);
  assert.deepEqual(tasksOf({ ...s, branch: undefined }, root), ['t1']); // claude/<folder>
  const later = { createdAt: H(4), lastActivityAt: H(5) };
  assert.deepEqual(tasksOf({ ...s, ...later }, root), []);
  assert.equal(tasksOf({ ...s, ...later, branch: undefined }, root), null);
  assert.equal(tasksOf({ ...s, branch: 'claude/never' }, root), null); // neither a folder nor a branch
  // a branch name never becomes an option of git
  for (const branch of ['-x', '--output=planted']) assert.equal(tasksOf({ ...s, branch }, root), null);
  assert.ok(!existsSync(join(root, 'planted')));
  // the app left the empty folder: git there would go up and answer for the main checkout
  mkdirSync(dir, { recursive: true });
  commit(root, 2, { [at('alien')]: 'a' });
  assert.deepEqual(tasksOf(s, root), ['t1']);
  assert.equal(tasksOf({ ...s, branch: 'claude/never' }, root), null);
});

test('tasksOf: the main checkout names nobody', () => {
  const root = repo();
  commit(root, 2, { [at('alien')]: 'a' });
  mkdirSync(join(root, 'sub'));
  for (const originCwd of [root, join(root, 'sub')]) {
    const s = { sessionId: 'c', originCwd, branch: 'main', state: 'idle' };
    assert.equal(tasksOf({ ...s, createdAt: H(1), lastActivityAt: H(3) }, root), null);
    assert.deepEqual(tasksOf({ ...s, createdAt: H(3), lastActivityAt: H(4) }, root), []);
    assert.deepEqual(tasksOf({ ...s, isArchived: true, createdAt: H(3), lastActivityAt: H(4) }, root), []);
  }
  // an emptied journal says nothing
  git(root, 5, 'reflog', 'expire', '--expire=all', '--all');
  assert.equal(tasksOf({ sessionId: 'c', originCwd: root, createdAt: H(3), lastActivityAt: H(4) }, root), null);
});

test('edited: the session changed plan.md or verify.md, not only another file of the task', () => {
  const root = repo();
  const dir = worktree(root, 1, 'one');
  commit(dir, 2, { [at('a', 'intent.md')]: 'Status: draft', [at('b')]: planText('draft'), [at('c', 'verify.md')]: 'x', [at('c', 'intent.md')]: 'x' });
  commit(dir, 3, { [at('d', 'sub/plan.md')]: 'x', [at('d', 'intent.md')]: 'x' });
  mkdirSync(join(dir, 'docs/sattva/e'));
  writeFileSync(join(dir, at('e')), planText('draft')); // not committed
  const { plans } = facts({ sessionId: 'c', originCwd: root, worktreePath: dir, branch: 'claude/one' });
  assert.deepEqual(Object.fromEntries(plans.map((p) => [p.name, p.edited])), { a: false, b: true, c: true, d: false, e: true });
});

test('readTask: the copy of a folder — plan, verdict, trail; an odd name is not read', () => {
  const root = temp();
  const write = (f, body) => { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), body); };
  write(at('t'), planText('verified', '- [x] 1. a\n- [ ] 2. b BLOCKED: db', '- [x] R1. a\n- [ ] R2. b').replace(/\n/g, '\r\n'));
  write(at('t', 'verify.md'), '# Verify\nDate: x · Verdict: PASS-UNPROVEN\n\n## Old\nVerdict: FAIL\n');
  write(at('t', 'intent.md'), '# Intent\nAuthor: a · Status: accepted\n\n## X\nStatus: draft\n');
  const { plan, trail } = readTask(root, 't');
  assert.deepEqual(trail, { intent: 'accepted', status: 'verified', done: 1, total: 2, verdict: 'PASS-UNPROVEN', stale: false, release: 1, steps: 2 });
  assert.deepEqual([plan.name, plan.path, plan.release, plan.verify, plan.fixedAfterFail], ['t', at('t'), ['R2'], true, false]);
  write(at('i', 'intent.md'), 'Status: draft\n');
  assert.deepEqual(readTask(root, 'i'), { plan: { name: 'i', path: at('i'), intentOnly: true, signed: 'draft', pace: null }, trail: { intent: 'draft', status: null, done: 0, total: 0, verdict: null, stale: false, release: 0, steps: 0 } });
  for (const name of ['none', '../sattva/t', '.', '..', '-t', '']) assert.equal(readTask(root, name), null, name);
});

test('notices: the borrowed drawing is named, and the plugin has no dependencies', () => {
  const read = (f) => readFileSync(join(ROOT, f), 'utf8');
  for (const s of ['kevinmedeiros/claude-mods', 'hooks/progress.ts']) assert.ok(read('THIRD_PARTY_NOTICES.md').includes(s), s);
  assert.match(read('hooks/progress.ts'), /THIRD_PARTY_NOTICES\.md/);
  assert.ok(!('dependencies' in JSON.parse(read('package.json'))));
});

// ---- the count, on stubs: a session's folder is /w/<id>, this session's is /here, the main checkout is /r
const pl = (o = {}) => ({ name: 't', path: at('t'), status: 'implementing', open: 1, blocked: null, release: [], done: 1, total: 2, verify: false, verdict: null, fixedAfterFail: false, ...o });
const DONE = { status: 'verified', open: 0, done: 2 };
const RELEASE = { ...DONE, release: ['R1'] };
const INTENT = { name: 't', path: at('t'), intentOnly: true };
const copy = (plan) => ({ plan, trail: { intent: null, status: plan.status ?? null, done: plan.done ?? 0, total: plan.total ?? 0, verdict: null, stale: false, release: 0, steps: 0 } });
const kid = (id, o = {}) => ({ sessionId: id, title: id, parentSessionId: 'me', originCwd: `/w/${id}`, branch: `b/${id}`, isRunning: false, createdAt: H(1), lastActivityAt: H(2), ...o });
const gone = (id, o = {}) => kid(id, { isArchived: true, ...o });
const READY = { own: true, merged: true, ownCommits: false, dirty: false, files: [], ignored: [], plans: [] };
const F = (...plans) => ({ ...READY, merged: false, ownCommits: true, plans });
// tasks: id → what tasksOf answers; facts: id → facts; copies: 'here' | 'root' | id → the plan of task t there
function data({ sessions, own = [], tasks = {}, facts: f = {}, copies = {}, states = {}, deps = {} }) {
  const where = (dir) => (dir === '/here' ? 'here' : dir.startsWith('/w/') ? basename(dir) : 'root');
  return panelData({ self: 'me', originCwd: '/r', own, sessions }, {
    states: new Map(Object.entries(states)), sent: {}, ownerOf: () => null, repoOf: () => '/r/.git', cwd: '/here', now: () => 0,
    factsOf: (s) => f[s.sessionId] ?? READY,
    tasksOf: (s) => (s.sessionId in tasks ? tasks[s.sessionId] : []),
    readTask: (dir, name) => { const p = copies[where(dir)]; const one = Array.isArray(p) ? p.find((x) => x.name === name) : p; return one && one.name === name ? copy(one) : null; },
    ...deps,
  });
}
const T = (done = 0, doing = 0, waits = 0, rest = 0) => ({ done, doing, waits, rest });
const count = (o) => data(o).total;


test('units: a task, every line of the table', () => {
  const live = { sessions: [kid('c')], tasks: { c: ['t'] } };
  const arch = { sessions: [gone('a')], tasks: { a: ['t'] } };
  // the state cannot be read: no copy, also while its session works; git does not answer about an archived one's branch
  assert.deepEqual(count(live), T(0, 0, 0, 1));
  assert.deepEqual(count({ ...live, states: { c: 'busy' } }), T(0, 0, 0, 1));
  assert.deepEqual(count({ ...arch, copies: { root: pl() } }), T(0, 0, 0, 1));
  // abandoned: not counted, so nothing is left to count
  for (const o of [live, { ...live, states: { c: 'busy' } }]) assert.equal(count({ ...o, copies: { root: pl({ status: 'abandoned' }) } }), null);
  // verified, no open release step
  for (const o of [live, { ...live, states: { c: 'busy' } }, arch]) assert.deepEqual(count({ ...o, copies: { root: pl(DONE) } }), T(1));
  // a working session; for its own task, this session
  assert.deepEqual(count({ ...live, copies: { root: pl() }, states: { c: 'busy' } }), T(0, 1));
  assert.deepEqual(count({ ...live, copies: { root: pl(RELEASE) }, states: { c: 'busy' } }), T(0, 1));
  // verified, release steps open (an archived session: the test «archive»)
  assert.deepEqual(count({ ...live, copies: { root: pl(RELEASE) } }), T(0, 0, 1));
  // its session is in "Waiting for you", or waits for an answer
  assert.deepEqual(count({ ...live, facts: { c: F(pl({ status: 'draft', edited: true })) }, copies: { c: pl({ status: 'draft' }) } }), T(0, 0, 1));
  assert.deepEqual(count({ ...live, copies: { root: pl() }, states: { c: 'waiting' } }), T(0, 0, 1));
  // a live session that does nothing; every task ticked and the check failed is never done
  assert.deepEqual(count({ ...live, copies: { root: pl() } }), T(0, 0, 1)); // /sattva:implement: only the person can
  assert.deepEqual(count({ ...live, copies: { root: pl({ open: 0, done: 2, verify: true, verdict: 'FAIL' }) } }), T(0, 0, 1)); // /sattva:fix
});

test('units: the task of this session', () => {
  const own = (plan, o = {}) => count({ sessions: [kid('x')], own: ['t'], copies: plan ? { here: plan } : {}, ...o });
  const X = (...n) => (n.some(Boolean) ? T(...n) : null); // the ready session `x` beside it is a chat, not a task (user, 2026-12-12)
  assert.deepEqual(own(null), X(0, 0, 0, 1));
  assert.deepEqual(own(pl(DONE)), X(1));
  assert.deepEqual(own(pl({ status: 'abandoned' })), X());
  for (const p of [pl(), INTENT]) assert.deepEqual(own(p, { states: { me: 'busy' } }), X(0, 1));
  assert.deepEqual(own(pl(RELEASE)), X(0, 0, 1));
  const blocked = pl({ open: 0, blocked: 'db' });
  for (const p of [blocked, pl({ status: 'draft' }), pl({ verdict: 'PASS-UNPROVEN' }), INTENT]) assert.deepEqual(own(p, { states: { me: 'idle' } }), X(0, 0, 1));
  assert.deepEqual(own(pl(), { states: { me: 'waiting' } }), X(0, 0, 1));
  for (const p of [pl(), pl({ status: 'approved' }), pl({ verdict: 'FAIL' })]) assert.deepEqual(own(p), X(0, 0, 1));
  assert.deepEqual(own(null, { own: ['../t', ''] }), X()); // not a folder name
  // without child sessions there is no count, whatever its own task is
  assert.equal(count({ sessions: [], own: ['t'], copies: { here: pl() } }), null);
});

test('a session without a task is no task: not in the scale, one line of chats (user, 2026-12-12)', () => {
  const one = (o, more = {}) => data({ sessions: [kid('c', o)], ...more });
  const chats = (r) => [r.total, r.chats];
  for (const [o, more] of [[{}, { states: { c: 'busy' } }], [{}, { states: { c: 'waiting' } }], [{}, { facts: { c: { ...READY, dirty: true, files: ['a'] } } }], [{}, {}], [{ isRunning: true }, {}]]) {
    assert.deepEqual(chats(one(o, more)), [null, { n: 1, unknown: 0 }], JSON.stringify([o, more]));
  }
  // the git facts failed, but the question about its tasks was answered: a known chat
  assert.deepEqual(chats(one({}, { deps: { factsOf: () => { throw new Error('git'); } } })), [null, { n: 1, unknown: 0 }]);
  const many = Array.from({ length: FACTS_MAX + 2 }, (_, i) => kid(`k${i}`));
  assert.deepEqual(chats(data({ sessions: many })), [null, { n: FACTS_MAX + 2, unknown: 0 }]);
  let n = 0;
  const late = { now: () => n, factsOf: () => { n = BUDGET_MS; return READY; }, tasksOf: () => assert.fail('no time') };
  const r = data({ sessions: [kid('c'), kid('d'), gone('a')], deps: late });
  assert.deepEqual([r.total, r.chats, r.looked], [null, { n: 2, unknown: 2 }, {}]); // not looked up: cannot be told, never "no task"
  // archived: no task → a chat; cannot be told → a chat that is counted as unknown
  const a = (o, answer) => data({ sessions: [gone('a', o)], tasks: { a: answer } });
  assert.deepEqual([a({}, []).total, a({}, []).chats, a({}, []).looked], [null, { n: 1, unknown: 0 }, { a: [] }]);
  assert.deepEqual([a({}, null).total, a({}, null).chats, a({}, null).looked], [null, { n: 1, unknown: 1 }, { a: 'unknown' }]);
});

test('the memory between refreshes: tasks and last', () => {
  const a = (o, answer = null, more = {}) => data({ sessions: [gone('a', o)], tasks: { a: answer }, ...more });
  const never = { deps: { tasksOf: () => assert.fail('looked up again') } };
  const C = (r) => [r.total, r.chats]; // chats without a task are no task (user, 2026-12-12)
  const NONE = [null, { n: 1, unknown: 0 }];
  const UNKNOWN = [null, { n: 1, unknown: 1 }];
  assert.deepEqual([...C(a({ tasks: 'unknown' }, null, never)), a({ tasks: 'unknown' }, null, never).looked], [...UNKNOWN, {}]);
  assert.deepEqual(C(a({ tasks: [] }, null, never)), NONE);
  assert.deepEqual(a({ tasks: ['t'] }, null, { ...never, copies: { root: pl(DONE) } }).total, T(1));
  assert.equal(a({ tasks: false }, null, never).total, null); // another repository
  // what it was when live holds while it did nothing since
  const last = { tasks: [], at: H(2) };
  assert.deepEqual([...C(a({ last })), a({ last }).looked], [...NONE, { a: [] }]);
  assert.deepEqual(C(a({ last: { ...last, at: H(1) } })), UNKNOWN);
  assert.deepEqual(a({ last: { tasks: ['t'], at: H(2) } }, null, { copies: { root: pl(DONE) } }).looked, { a: ['t'] });
  // not final without the creation time: asked again next time
  assert.deepEqual([...C(a({ last, createdAt: undefined })), a({ last, createdAt: undefined }).looked], [...NONE, {}]);
  assert.deepEqual(a({ createdAt: undefined }).looked, {});
  // a live session's answer comes back as it is
  for (const answer of [['t'], [], null]) assert.deepEqual(data({ sessions: [kid('c')], tasks: { c: answer } }).looked, { c: answer });
});

test('one task, two sessions: one unit', () => {
  const two = { sessions: [kid('c'), kid('d')], tasks: { c: ['t'], d: ['t'] } };
  assert.deepEqual(count({ ...two, copies: { root: pl(DONE) } }), T(1));
  assert.deepEqual(count({ ...two, copies: { root: pl() }, states: { c: 'busy', d: 'waiting' } }), T(0, 1)); // one works, one waits
  assert.deepEqual(count({ ...two, own: ['t'], copies: { root: pl(DONE) } }), T(1));
  // a live and an archived one
  assert.deepEqual(count({ sessions: [kid('c'), gone('a')], tasks: { c: ['t'], a: ['t'] }, copies: { root: pl(DONE) } }), T(1));
  // two tasks of one session are two units
  const u = pl({ ...DONE, name: 'u', path: at('u') });
  assert.deepEqual(count({ sessions: [kid('c')], tasks: { c: ['t', 'u'] }, copies: { root: [pl(), u] } }), T(1, 0, 1));
});

test('which copy tells the state', () => {
  const edited = (o) => F(pl({ ...o, edited: true }));
  // the live branch is behind what main says: the live copy wins
  assert.equal(count({ sessions: [kid('c')], tasks: { c: ['t'] }, facts: { c: edited({}) }, copies: { c: pl(), root: pl(DONE) } }).done, 0);
  // this session's folder is behind main
  assert.deepEqual(count({ sessions: [kid('c')], tasks: { c: ['t'] }, copies: { here: pl(), root: pl(DONE) } }), T(1));
  // two live copies: the session active last, in either order of the list
  const c = kid('c', { lastActivityAt: H(5) });
  const d = kid('d', { lastActivityAt: H(4) });
  const both = { facts: { c: edited({ status: 'draft' }), d: edited(DONE) }, tasks: { c: ['t'], d: ['t'] }, copies: { c: pl({ status: 'draft' }), d: pl(DONE) } };
  for (const sessions of [[c, d], [d, c]]) assert.deepEqual(count({ ...both, sessions }), T(0, 0, 1));
  for (const sessions of [[{ ...c, lastActivityAt: H(3) }, d], [d, { ...c, lastActivityAt: H(3) }]]) assert.deepEqual(count({ ...both, sessions }), T(1));
  // it only changed the intent of a task that is finished in main; its copy is the last resort
  const intent = { sessions: [kid('c')], tasks: { c: ['t'] }, facts: { c: F({ ...pl(), edited: false }) } };
  assert.deepEqual(count({ ...intent, copies: { c: pl(), root: pl(DONE) } }), T(1));
  assert.deepEqual(count({ ...intent, copies: { c: pl(DONE) } }), T(1));
});

test('family: every level, also below an archived parent; side chats and other repositories do not count', () => {
  const tree = [
    kid('c'), kid('grand', { parentSessionId: 'c' }),
    gone('a'), kid('below', { parentSessionId: 'a' }), gone('deep', { parentSessionId: 'below' }),
    kid('chat', { sideChat: true }), kid('inchat', { parentSessionId: 'chat' }), gone('oldchat', { sideChat: true }),
    kid('boss', { parentSessionId: undefined }), kid('sibling', { parentSessionId: 'boss' }),
  ];
  const r = data({ sessions: tree });
  assert.deepEqual([r.total, r.chats], [null, { n: 4, unknown: 0 }]); // c, grand, below, inchat: chats, no task; a and deep are archived: the archive, not the chats
  assert.deepEqual(r.rows.map((x) => x.id), ['c', 'chat']); // rows: direct live ones, as before
  assert.deepEqual(Object.keys(r.looked).sort(), ['a', 'below', 'c', 'chat', 'deep', 'grand', 'inchat']);
  assert.equal(count({ sessions: [kid('chat', { sideChat: true })] }), null);
  // an archived child with a live one below it: no row, its waiting still counts
  const draft = data({ sessions: [gone('a'), kid('g', { parentSessionId: 'a' })], tasks: { a: ['t'], g: ['t'] }, facts: { g: F(pl({ status: 'draft', edited: true })) }, copies: { g: pl({ status: 'draft' }) } });
  assert.deepEqual([draft.total, draft.rows], [T(0, 0, 1), []]);
  // another repository, live or archived; told once
  const repoOf = (dir) => (/other/.test(dir) ? '/other/.git' : '/r/.git');
  const far = { originCwd: '/other/.claude/worktrees/x' };
  const f = data({ sessions: [kid('c'), kid('l', far), gone('o', far), kid('g', { ...far, parentSessionId: 'c' })], deps: { repoOf } });
  assert.deepEqual([f.total, f.chats, f.looked, f.rows.map((x) => x.id)], [null, { n: 1, unknown: 0 }, { c: [], o: false }, ['c']]); // the other repository's sessions are no chats of this family
});

test('a row has the trail of its task, a merged one too; never of a shared folder', () => {
  const trail = (o) => data({ sessions: [kid('c', o.kid)], ...o }).rows[0].trail;
  const plan = pl({ open: 0, done: 2, verify: true, verdict: 'FAIL', fixedAfterFail: true, release: ['R1'] });
  assert.deepEqual(trail({ facts: { c: F(plan) } }), { intent: null, status: 'implementing', done: 2, total: 2, verdict: 'FAIL', stale: true, release: 1, steps: 1 });
  const more = { ...copy(plan), trail: { ...copy(plan).trail, intent: 'accepted', steps: 3 } };
  const got = trail({ facts: { c: F(plan) }, deps: { readTask: () => more } });
  assert.deepEqual([got.intent, got.steps, got.release, got.stale], ['accepted', 3, 1, true]);
  assert.deepEqual(trail({ facts: { c: F(INTENT) } }), { intent: null, status: null, done: 0, total: 0, verdict: null, stale: false, release: 0, steps: 0 });
  // nothing unmerged: the first unfinished task of its commits, else the first; its folder before the main checkout
  const u = pl({ name: 'u', path: at('u'), status: 'approved' });
  assert.equal(trail({ tasks: { c: ['t', 'u'] }, copies: { root: [pl(DONE), u] } }).status, 'approved');
  assert.equal(trail({ tasks: { c: ['t'] }, copies: { root: pl(DONE), c: pl(RELEASE) } }).status, 'verified');
  assert.equal(trail({ tasks: { c: ['t'] } }), null);
  assert.equal(trail({}), null);
  for (const f of [{}, { c: F(plan) }]) assert.equal(trail({ kid: { originCwd: '/here' }, facts: f, tasks: { c: ['t'] }, copies: { here: pl(), root: pl() } }), null);
});

// ---- archiving, on a real repository
// the real clock and git: one run may be short (no time, a first failure of git); runs share one cache, as the CLI does, until
// nothing is waited for. A test that means a short run calls panelData itself.
const real = (root, sessions, o = {}) => {
  const cache = { memos: {}, whole: null };
  let d;
  for (let i = 0; i < 5; i += 1) {
    d = panelData({ self: 'me', originCwd: root, sessions, ...o }, { cache, states: new Map(), sent: {}, ownerOf: () => null, cwd: root });
    if (!d.pending) return d;
  }
  throw new Error('panelData: pending is still ' + d.pending + ' after 5 runs with one cache; the count of this test was never whole');
};

test('archive: a finished task stays done, with and without its folder; a given up one is not counted', () => {
  const root = repo();
  const ticks = '- [x] 1. a\n- [x] 2. b';
  const plans = {
    done: planText('verified', ticks, '- [x] R1. push'), open: planText('implementing', '- [x] 1. a\n- [ ] 2. b'), steps: planText('verified', ticks, '- [ ] R1. push'),
    failed: planText('implementing', ticks), again: planText('verified', ticks),
  };
  commit(root, 1, Object.fromEntries(Object.keys(plans).map((n) => [at(n), planText('approved', '- [ ] 1. a')])));
  const want = { done: T(1), open: T(0, 0, 1), steps: T(0, 0, 1), failed: T(0, 0, 1), again: T(1), idea: T(0, 0, 1) };
  const s = {};
  for (const name of [...Object.keys(plans), 'idea']) {
    const dir = worktree(root, 2, name);
    commit(dir, 3, name === 'idea' ? { [at(name, 'intent.md')]: 'Status: draft' } : { [at(name)]: plans[name] }, 'plan');
    if (name === 'failed') commit(dir, 3, { [at(name, 'verify.md')]: 'Verdict: FAIL\n' });
    s[name] = { sessionId: name, parentSessionId: 'me', originCwd: root, worktreePath: dir, branch: `claude/${name}`, sourceBranch: 'main', isRunning: false, createdAt: H(2), lastActivityAt: H(4) };
  }
  const total = (name, o = {}) => real(root, [{ ...s[name], ...o }]).total;
  const gone = { isArchived: true };
  const main = git(root, 4, 'rev-parse', 'HEAD');
  const seen = (o) => Object.fromEntries(Object.keys(s).map((n) => [n, total(n, o)]));
  // main says `approved`, the branches are not merged: live, archived, and archived with the folder gone
  const given = { done: T(1), open: null, steps: null, failed: null, again: T(1), idea: null }; // not finished, nobody works on it
  assert.deepEqual(seen({}), { ...want, steps: T(0, 0, 0, 1) }); // live, verified, not merged, clean: ready to merge
  assert.deepEqual(seen(gone), given);
  for (const n of Object.keys(s)) git(root, 5, 'worktree', 'remove', '--force', s[n].worktreePath);
  assert.deepEqual(seen(gone), given);
  assert.equal(git(root, 5, 'rev-parse', 'HEAD'), main);

  // merged: main is the newer copy
  for (const n of ['done', 'steps', 'again']) git(root, 6, 'merge', '-q', '--no-edit', `claude/${n}`);
  for (const n of ['done', 'again', 'steps']) assert.deepEqual(total(n, gone), want[n], n);
  commit(root, 7, { [at('again')]: planText('implementing', '- [x] 1. a\n- [ ] 2. b') });
  assert.equal(total('again', gone), null); // taken up again in main: the branch's `verified` is old
  // the branch was deleted after the merge, the app still names it: the answer found earlier holds
  git(root, 8, 'branch', '-D', 'claude/steps');
  assert.deepEqual(total('steps', { ...gone, tasks: ['steps'] }), T(0, 0, 1));
  assert.deepEqual(total('steps', { ...gone, tasks: ['steps'], branch: undefined }), T(0, 0, 0, 1)); // a guessed name that is not there says nothing
});

test('archive: a session without a task; no time for the branch', () => {
  const root = repo();
  const dir = worktree(root, 1, 'look', 'claude/named-otherwise');
  const s = { sessionId: 'c', parentSessionId: 'me', originCwd: root, worktreePath: dir, branch: 'claude/named-otherwise', sourceBranch: 'main', isRunning: false, createdAt: H(1), lastActivityAt: H(2) };
  const live = real(root, [s]);
  const C = (r) => [r.total, r.chats]; // no task: a chat (user, 2026-12-12)
  assert.deepEqual([...C(live), live.looked], [null, { n: 1, unknown: 0 }, { c: [] }]);
  git(root, 3, 'worktree', 'remove', '--force', dir);
  const old = { ...s, isArchived: true, branch: undefined };
  const last = { tasks: live.looked.c, at: s.lastActivityAt };
  assert.deepEqual(C(real(root, [{ ...old, last }])), [null, { n: 1, unknown: 0 }]);
  assert.deepEqual(C(real(root, [{ ...old, last: { ...last, at: H(1) } }])), [null, { n: 1, unknown: 1 }]);
  assert.deepEqual(C(real(root, [old])), [null, { n: 1, unknown: 1 }]);
  // the time ends between finding the task and reading its branch
  let n = 0;
  const deps = { now: () => n, tasksOf: () => { n = BUDGET_MS; return ['t']; } };
  assert.deepEqual(data({ sessions: [gone('a')], copies: { root: pl() }, deps }).total, T(0, 0, 0, 1));
});

// ---- docs/roadmap.md
const MAP = `# Roadmap

> x

## Milestones

- [x] M-1 a
- [X] M-2 b
- [ ] M-3 c
- [ ] M-4 d
- [ ] M-5 e
- [ ] ~~M-6 f~~ — dropped 2026-01-01: x
  - [ ] M-7 nested
- [ ] no id

## Completed

- [x] M-9 not here
`;
test('roadmap: ticked milestones, the ones a task has started, struck-out ones left out', () => {
  const root = temp();
  const write = (f, body) => { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), body); };
  assert.equal(roadmapOf(root), null);
  write('docs/roadmap.md', '# Roadmap\n\n## Milestones\n\n- [ ] ~~M-1 a~~\n');
  assert.equal(roadmapOf(root), null);
  write('docs/roadmap.md', MAP.replace(/\n/g, '\r\n'));
  assert.deepEqual(roadmapOf(root), { done: 2, doing: 0, total: 5 });
  const intent = (m) => `# Intent\nStatus: accepted\nRoadmap: ${m}\n\n## Problem\nRoadmap: M-5\n`;
  write(at('a', 'intent.md'), intent('M-3'));
  write(at('a2', 'intent.md'), intent('M-3')); // two tasks of one milestone
  write(at('b', 'intent.md'), intent('M-1')); // already done
  write(at('c', 'intent.md'), intent('M-4'));
  write(at('c'), planText('abandoned'));
  assert.deepEqual(roadmapOf(root), { done: 2, doing: 1, total: 5 });
  // the unmerged task of a live child session
  const other = temp();
  mkdirSync(join(other, 'docs/sattva/d'), { recursive: true });
  writeFileSync(join(other, 'docs/sattva/d/intent.md'), intent('M-4'));
  assert.deepEqual(roadmapOf(root, [join(other, 'docs/sattva/d'), join(other, 'none')]), { done: 2, doing: 2, total: 5 });
  // also without child sessions, and through them
  assert.deepEqual(data({ sessions: [], deps: { cwd: root } }), { rows: [], total: null, roadmap: { done: 2, doing: 1, total: 5 }, looked: {}, map: null });
  const child = kid('c', { originCwd: other });
  assert.deepEqual(data({ sessions: [child], facts: { c: F({ ...INTENT, name: 'd', path: at('d') }) }, deps: { cwd: root } }).roadmap, { done: 2, doing: 2, total: 5 });
});

// The public tree is built without the private folders (docs/notes: "private paths of the public tree"), and the whole
// suite runs in it before a public push: a roadmap without docs/sattva beside it means it leaked.
const roadmapPrivate = (dir) => existsSync(join(dir, 'docs/sattva')) || !existsSync(join(dir, 'docs/roadmap.md'));
test('the roadmap stays private', () => {
  const [mine, shared] = [temp(), temp()];
  for (const d of [mine, shared]) { mkdirSync(join(d, 'docs'), { recursive: true }); writeFileSync(join(d, 'docs/roadmap.md'), '# Roadmap'); }
  mkdirSync(join(mine, 'docs/sattva'));
  assert.deepEqual([roadmapPrivate(mine), roadmapPrivate(shared), roadmapPrivate(temp())], [true, false, true]);
  assert.ok(roadmapPrivate(ROOT), 'docs/roadmap.md is private: take it out of the public tree');
});
