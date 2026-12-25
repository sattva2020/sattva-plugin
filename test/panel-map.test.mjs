// The task map of the side panel: one station per task folder of the whole project, read from files.
// Rules: docs/sattva/2026-12-12-task-map/plan.md, Design § Данные. Real repositories with worktrees, no model.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { aheadOf, finished, mapOf, metaOf, panelData, pickCopy, readTask, stationState } from '../skills/sessions/scripts/panel.mjs';
import { commitAll, initRepo } from './git-copies.mjs';

const roots = [];
after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
const temp = () => { const d = mkdtempSync(join(tmpdir(), 'ks-map-')); roots.push(d); return d; };
const git = (cwd, ...a) => {
  const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const put = (root, files) => { for (const [f, body] of Object.entries(files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), body); } };
const commit = (root, files, msg = 'work') => { commitAll(root, files, msg); };
const repo = () => {
  const root = join(temp(), 'repo');
  mkdirSync(root);
  initRepo(root, '-b', 'main');
  commit(root, { '.gitignore': '.claude/\n', 'README.md': 'x' }, 'start');
  return root;
};
const worktree = (root, name) => { const dir = join(root, '.claude', 'worktrees', name); git(root, 'worktree', 'add', '-q', dir, '-b', `claude/${name}`); return dir; };

const planText = (status, { tasks = '- [x] 1. a', release = '', why = '', title = 'x' } = {}) =>
  `# Plan: ${title}\n\nLevel: L · Mode: feature · Status: ${status}\n${why ? `Why: ${why}\n` : ''}\n## Tasks\n${tasks}\n${release ? `\n## Release\n${release}\n` : ''}`;
const intentText = ({ title = 'x', roadmap = '', why = '', problem = '' } = {}) =>
  `# Intent: ${title}\n\nAuthor: t · Created: 2026-01-01 · Status: accepted\n${roadmap ? `Roadmap: ${roadmap}\n` : ''}Goal check: matches\n${why ? `Why: ${why}\n` : ''}\n## Problem\n${problem}\n`;
const at = (name, file) => `docs/sattva/${name}/${file}.md`;
const DONE = planText('verified');
const RELEASE = planText('verified', { release: '- [ ] R1. push' });
const IMPL = planText('implementing', { tasks: '- [x] 1. a\n- [ ] 2. b' });
const task = (dir, name, plan, intent) => put(dir, { ...(plan ? { [at(name, 'plan')]: plan } : {}), ...(intent ? { [at(name, 'intent')]: intent } : {}) });

test('stationState: one state per copy, never done or none for what cannot be told', () => {
  const copy = (text) => readTask(...(() => { const d = temp(); task(d, '2026-01-01-a', text); return [d, '2026-01-01-a']; })()).plan;
  assert.equal(stationState(copy(DONE)), 'done');
  assert.equal(stationState(copy(RELEASE)), 'waits'); // the release steps are the person's
  assert.equal(stationState(copy(planText('draft'))), 'waits'); // waits for Approve
  assert.equal(stationState(copy(IMPL)), 'doing');
  assert.equal(stationState(copy(planText('approved', { tasks: '- [ ] 1. a' }))), 'doing');
  assert.equal(stationState(copy(planText('implementing', { tasks: '- [ ] 1. a BLOCKED: db' }))), 'waits');
  assert.equal(stationState(copy('# Plan: x\n\nno header at all\n')), 'unknown');
  assert.equal(stationState(copy(planText('weird'))), 'unknown');
  assert.equal(stationState({ intentOnly: true, name: 'a', path: 'p' }), 'waits');
  assert.equal(stationState(null), 'unknown');
  assert.equal(finished(copy(DONE)), true);
});

test('order: finished first (counted), the started by date, abandoned left out', () => {
  const root = repo();
  task(root, '2026-01-01-a', DONE, intentText({ title: 'Alpha' }));
  task(root, '2026-01-05-e', RELEASE);
  task(root, '2026-01-03-c', planText('draft'));
  task(root, '2026-01-02-b', IMPL);
  task(root, '2026-01-04-d', planText('abandoned'));
  const m = mapOf(root, root);
  assert.deepEqual(m.done, { n: 1, last: [m.done.last[0]] });
  assert.equal(m.done.last[0].title, 'Alpha');
  assert.deepEqual(m.tasks.map((s) => [s.name, s.state, s.date]), [['2026-01-02-b', 'doing', '2026-01-02'], ['2026-01-03-c', 'waits', '2026-01-03'], ['2026-01-05-e', 'waits', '2026-01-05']]);
  assert.deepEqual(m.tasks[0].steps, { intent: null, status: 'implementing', done: 1, total: 2, verdict: null, stale: false, release: 0, steps: 0 });
  assert.equal(m.tasks[0].title, 'x'); // from `# Plan: x`
  assert.equal(m.tasks.at(-1).title, 'x');
});

test('done: nine finished → n 9, the last 8, newest first', () => {
  const root = repo();
  for (let i = 1; i <= 9; i++) task(root, `2026-02-0${i}-t${i}`, DONE);
  const m = mapOf(root, root);
  assert.equal(m.done.n, 9);
  assert.equal(m.done.last.length, 8);
  assert.deepEqual(m.done.last.map((s) => s.date), ['2026-02-09', '2026-02-08', '2026-02-07', '2026-02-06', '2026-02-05', '2026-02-04', '2026-02-03', '2026-02-02']);
  assert.deepEqual(m.tasks, []);
});

test('ahead: milestones with no started task; title and why from the line; no file, no stations', () => {
  const root = repo();
  put(root, { 'docs/roadmap.md': '# Roadmap\n\n## Milestones\n\n- [x] M-1 One — done\n- [ ] M-2 Two — started by a task\n- [ ] M-3 Три — зачем это, и ещё — пояснение\n- [ ] M-4 Four\n- [ ] M-5 Five — taken by an abandoned task\n' });
  task(root, '2026-03-01-a', IMPL, intentText({ roadmap: 'M-2' }));
  task(root, '2026-03-02-b', planText('abandoned'), intentText({ roadmap: 'M-5' }));
  const m = mapOf(root, root);
  assert.deepEqual(m.ahead, [
    { id: 'M-3', title: 'M-3 Три', why: 'зачем это, и ещё — пояснение' },
    { id: 'M-4', title: 'M-4 Four' },
    { id: 'M-5', title: 'M-5 Five', why: 'taken by an abandoned task' },
  ]);
  assert.deepEqual(aheadOf(temp()), []); // no docs/roadmap.md
  const bare = repo();
  task(bare, '2026-03-01-a', IMPL);
  assert.deepEqual(mapOf(bare, bare).ahead, []);
});

test('why: the Why line of the intent, of the plan, the first sentence, nothing', () => {
  const long = 'x'.repeat(200);
  assert.deepEqual(metaOf(planText('draft', { why: 'from the plan' }), intentText({ why: 'from the intent', title: 'T' })), { title: 'T', why: 'from the intent' });
  assert.deepEqual(metaOf(planText('draft', { why: 'from the plan', title: 'P' }), null), { title: 'P', why: 'from the plan' });
  assert.equal(metaOf(null, intentText({ problem: 'Hurts today. And more later.' })).why, 'Hurts today.');
  assert.equal(metaOf('# Plan: x\n\nLevel: L · Status: draft\n\n## Original Request\n«А как тебе такая идея? Вот ещё.»\n', null).why, 'А как тебе такая идея?');
  assert.equal(metaOf(null, intentText({ why: long })).why.length, 160);
  assert.equal(metaOf('# Plan: x\n\nLevel: L · Status: draft\n', null).why, null); // nothing to take
  assert.deepEqual(metaOf(null, null), { title: null, why: null });
});

test('why: the first sentence without markdown — list marks, bold, code, unpaired quotes (verify 2026-12-15)', () => {
  const w = (problem) => metaOf(null, intentText({ problem })).why;
  assert.equal(w('- Из панели не видно картины: что делается. Дальше.'), 'Из панели не видно картины: что делается.');
  assert.equal(w('- **A b.** C d. E f.'), 'A b.');
  assert.equal(w('* `npm test` идёт долго. Ещё.'), 'npm test идёт долго.');
  assert.equal(w('1. First item. Second.'), 'First item.');
  assert.equal(w('«да, делай P0» — по исследованию. Дальше.'), '«да, делай P0» — по исследованию.'); // paired: kept
  assert.equal(w('«Да, делай. Потом.»'), 'Да, делай.'); // cut inside the quote: the lone mark goes
  assert.equal(w('Пользователь сказал «стоп». Потом.'), 'Пользователь сказал «стоп».');
  assert.equal(w('__Важно__ — это. Потом.'), 'Важно — это.');
  assert.equal(w('__bold words__ here. Next.'), 'bold words here.');
  assert.equal(w('**Запуск `npm test` идёт долго.** Ещё.'), 'Запуск npm test идёт долго.'); // bold around a code span
  // marks that are part of a name or a path stay (review of the fix, 2026-12-16)
  assert.equal(w('The __init__ hook in my_mod fails. Next.'), 'The __init__ hook in my_mod fails.');
  assert.equal(w('Правила docs/**/*.md не читаются. Ещё.'), 'Правила docs/**/*.md не читаются.');
  assert.equal(w('Файл `src/**/*.ts` и `__main__` пропали. Ещё.'), 'Файл src/**/*.ts и __main__ пропали.');
  // a huge first line is cut before the cleanup: the pair search is quadratic, and the panel waits 30 s for the script
  const t0 = Date.now();
  const long = w('**a '.repeat(50000));
  assert.ok(Date.now() - t0 < 3000, `${Date.now() - t0} ms`);
  assert.ok(long.length <= 160);
});

test('copies: pickCopy follows the order of the bar, and a fresh worktree with an old copy does not win', () => {
  const rd = (table) => (d, n) => (table[d]?.[n] ? { plan: table[d][n], trail: null } : null);
  const P = (status, o = {}) => ({ name: 't', path: 'p', status, open: 0, release: [], done: 0, total: 0, ...o });
  const read = rd({ edit: { t: P('implementing') }, here: { t: P('verified') }, root: { t: P('draft') }, w1: { t: P('approved') }, w2: { t: P('implementing', { done: 3, total: 4 }) }, w3: { t: P('implementing', { done: 1, total: 4 }) }, w4: { t: { intentOnly: true } } });
  const pick = (o) => pickCopy('t', { read, ...o })?.plan.status ?? null;
  assert.equal(pick({ edited: ['edit'], near: ['here', 'root'] }), 'implementing'); // the session that edited it beats a finished copy
  assert.equal(pick({ near: ['root', 'here'] }), 'verified'); // finished first
  assert.equal(pick({ near: ['x', 'root'], others: ['w1'] }), 'draft'); // the near copy, not the others
  assert.equal(pick({ near: ['x'], others: ['w4', 'w1', 'w3', 'w2'] }), 'implementing');
  assert.equal(pickCopy('t', { read, near: ['x'], others: ['w4', 'w1', 'w3', 'w2'] }).plan.done, 3); // more done, higher
  assert.equal(pick({ near: ['x'], others: ['w4'] }), null); // an intent-only copy has no status
  assert.equal(pick({ near: ['x'], others: ['y'] }), null);
  // real folders: root has no copy, the older worktree has the advanced plan, the newer one only the intent
  const root = repo();
  const old = worktree(root, 'old');
  task(old, '2026-04-01-t', IMPL, intentText());
  const fresh = worktree(root, 'fresh');
  task(fresh, '2026-04-01-t', null, intentText());
  const m = mapOf(root, root);
  assert.deepEqual(m.tasks.map((s) => [s.name, s.state, s.steps.status]), [['2026-04-01-t', 'doing', 'implementing']]);
  // abandoned in root: an approved copy in an older worktree does not bring it back
  task(root, '2026-04-02-u', planText('abandoned'));
  task(old, '2026-04-02-u', planText('approved', { tasks: '- [ ] 1. a' }));
  assert.ok(!mapOf(root, root).tasks.some((s) => s.name === '2026-04-02-u'));
  // only in other worktrees, abandoned in one: an older approved copy does not bring it back (review 8)
  const w5 = worktree(root, 'w5');
  task(w5, '2026-04-03-z', planText('abandoned'));
  task(old, '2026-04-03-z', planText('approved', { tasks: '- [ ] 1. a' }));
  assert.ok(!mapOf(root, root).tasks.some((s) => s.name === '2026-04-03-z'));
});

test('no git, no tasks, a failing git', () => {
  const outside = temp();
  task(outside, '2026-05-01-a', IMPL);
  assert.equal(mapOf(outside, outside), null); // not a repository: no map
  const root = repo();
  put(root, { 'docs/roadmap.md': '## Milestones\n\n- [ ] M-1 One — x\n' });
  assert.equal(mapOf(root, root), null); // no task in any folder: no map, the milestones are not shown alone
  task(root, '2026-05-01-a', IMPL);
  const down = () => { throw new Error('git did not start'); };
  const m = mapOf(root, root, { git: down });
  assert.equal(m.tasks.length, 1); // a transient failure: here and root only
  const worse = () => ({ code: 128, out: '', err: 'fatal: unable to read index' });
  assert.equal(mapOf(root, root, { git: worse }).tasks.length, 1);
});

test('names: a folder outside the rule is not a station, a dated odd one and one with no files are unknown', () => {
  const root = repo();
  task(root, 'plain', IMPL);
  put(root, { [at('2026-06-01-é', 'plan')]: IMPL, 'docs/sattva/2026-06-02-empty/report.md': 'x', 'docs/sattva/not a task/plan.md': IMPL, 'docs/sattva/security-ignores.md': 'x' });
  const m = mapOf(root, root);
  assert.deepEqual(m.tasks.map((s) => [s.name, s.state, s.title, s.date]).sort(), [
    ['2026-06-01-é', 'unknown', 'é', '2026-06-01'], ['2026-06-02-empty', 'unknown', 'empty', '2026-06-02'], ['plain', 'doing', 'x', ''],
  ]);
  assert.ok(!m.tasks.some((s) => s.name === 'not a task'));
  assert.equal(m.tasks.find((s) => s.state === 'unknown').why, undefined);
  // a folder with no date and no task file is not a task (`/sattva:qa` writes docs/sattva/qa/<date>-<slug>/): the bar does not take it either
  put(root, { 'docs/sattva/qa/2026-06-03-x/test-cases.md': 'x' });
  assert.ok(!mapOf(root, root).tasks.some((s) => s.name === 'qa'));
});

test('failed and budget: a read that throws is mapFailed, a spent budget is partial', () => {
  const root = repo();
  task(root, '2026-07-01-a', IMPL);
  task(root, '2026-07-02-b', IMPL);
  const boom = () => { throw new Error('disk'); };
  const data = panelData({ self: 'me', originCwd: root, sessions: [] }, { cwd: root, now: () => 0, states: new Map(), sent: {}, readTask: boom });
  assert.equal(data.mapFailed, true);
  assert.ok(!('map' in data));
  assert.deepEqual(data.rows, []);
  put(root, { 'docs/roadmap.md': '## Milestones\n\n- [ ] M-3 Three — x\n' });
  task(root, '2026-07-02-b', IMPL, intentText({ roadmap: 'M-3' }));
  let n = 0;
  const m = mapOf(root, root, { spent: () => n++ >= 1 });
  assert.equal(m.partial, true);
  assert.deepEqual(m.tasks.map((s) => s.name), ['2026-07-02-b']); // what was read stays; the newest are read first
  n = 0;
  const older = mapOf(root, root, { spent: () => n++ >= 1, read: (d, name) => (name === '2026-07-02-b' ? null : readTask(d, name)) });
  assert.deepEqual(older.ahead, []); // a partial read does not know every started milestone: none is shown as ahead (review 4)
  const empty = mapOf(root, root, { spent: () => true });
  assert.deepEqual(empty, { done: { n: 0, last: [] }, tasks: [], ahead: [], partial: true }); // nothing read yet: not "no tasks"
  const slow = panelData({ self: 'me', originCwd: root, sessions: [] }, { cwd: root, now: () => 0, states: new Map(), sent: {}, mapSpent: () => true });
  assert.equal(slow.mapFailed, true); // the mod keeps the old map, marked stale (I-10, review 2)
});

// ---- the same task in the bar and on the map: a family of sessions on one repository
const family = (root, wts, tasks, facts = {}, archived = {}, { side = [], ...deps } = {}) => panelData({
  self: 'me', originCwd: root,
  sessions: [...Object.entries(wts), ...Object.entries(archived)].map(([id, dir]) => ({ sessionId: id, title: id, parentSessionId: 'me', originCwd: root, worktreePath: dir, branch: `claude/${id}`, isRunning: false, isArchived: id in archived, ...(side.includes(id) ? { sideChat: true } : {}), createdAt: new Date(Date.now() - 3600000).toISOString(), lastActivityAt: new Date().toISOString() })),
}, {
  cwd: root, now: () => 0, states: new Map(), sent: {}, ownerOf: () => null, repoOf: () => `${root}/.git`,
  factsOf: (s) => facts[s.sessionId] ?? { own: true, merged: false, ownCommits: true, dirty: false, files: [], ignored: [], plans: [] },
  tasksOf: (s) => tasks[s.sessionId] ?? [],
  ...deps,
});
const plansOf = (...edited) => ({ own: true, merged: false, ownCommits: true, dirty: false, files: [], ignored: [], plans: edited.map((name) => ({ name, path: at(name, 'plan'), status: 'implementing', open: 1, blocked: null, release: [], done: 1, total: 2, verify: false, verdict: null, fixedAfterFail: false, edited: true })) });

test('same task: the bar and the map agree on done and on abandoned, on the same copies', () => {
  const root = repo();
  const wt = worktree(root, 'c');
  const both = (d) => ({ done: d.total?.done ?? 0, map: d.map?.done.n ?? 0 });
  // a finished task in root, nobody touches it
  task(root, '2026-08-01-a', DONE);
  assert.deepEqual(both(family(root, { c: wt }, { c: ['2026-08-01-a'] })), { done: 1, map: 1 });
  // the same task reopened in the worktree of a live session that edits it: not done on either
  task(wt, '2026-08-01-a', IMPL);
  assert.deepEqual(both(family(root, { c: wt }, { c: ['2026-08-01-a'] }, { c: plansOf('2026-08-01-a') })), { done: 0, map: 0 });
  // an old worktree keeps a finished copy, root has the task open again: not done on either
  const old = worktree(root, 'old');
  task(old, '2026-08-02-b', DONE);
  task(root, '2026-08-02-b', IMPL);
  const d = family(root, { c: wt, old }, { old: ['2026-08-02-b'] });
  assert.equal(d.total.done, 0);
  assert.ok(d.map.tasks.some((s) => s.name === '2026-08-02-b' && s.state === 'doing'));
  assert.ok(!d.map.done.last.some((s) => s.name === '2026-08-02-b'));
  // abandoned in root: on neither
  task(root, '2026-08-03-c', planText('abandoned'));
  task(old, '2026-08-03-c', planText('approved', { tasks: '- [ ] 1. a' }));
  const e = family(root, { c: wt, old }, { old: ['2026-08-03-c'] });
  assert.ok(!e.map.tasks.some((s) => s.name === '2026-08-03-c') && !e.map.done.last.some((s) => s.name === '2026-08-03-c'));
  // known limit: finished only on the branch of an archived session whose worktree is gone — the bar reads it with `git show`, the map does not
  const dead = worktree(root, 'dead');
  commit(dead, { [at('2026-08-04-gone', 'plan')]: DONE });
  git(root, 'worktree', 'remove', '--force', dead);
  const g = family(root, { c: wt }, { dead: ['2026-08-04-gone'] }, {}, { dead });
  assert.equal(g.total.done, 1); // the bar counts it
  assert.ok(!g.map.done.last.some((s) => s.name === '2026-08-04-gone') && !g.map.tasks.some((s) => s.name === '2026-08-04-gone')); // the map has no station for it: the known limit
});

test('same task: the copies the bar reads on disk decide the map too (verify 2026-12-15, Row 15)', () => {
  const both = (d, name) => ({ done: d.total?.done ?? 0, map: d.map?.done.last.some((s) => s.name === name) ? 'done' : d.map?.tasks.find((s) => s.name === name)?.state ?? null });
  // root has the task open; an archived session's worktree still stands, its branch not merged, with the finished copy
  const root = repo();
  commit(root, { [at('2026-08-05-t', 'plan')]: planText('approved', { tasks: '- [ ] 1. a' }) });
  const arc = worktree(root, 'arc');
  commit(arc, { [at('2026-08-05-t', 'plan')]: DONE }, 'done');
  assert.deepEqual(both(family(root, {}, { arc: ['2026-08-05-t'] }, {}, { arc }), '2026-08-05-t'), { done: 1, map: 'done' });
  // merged into main, then reopened in root: the old worktree's finished copy is history, on neither
  git(root, 'merge', '-q', '--no-edit', 'claude/arc');
  commit(root, { [at('2026-08-05-t', 'plan')]: IMPL }, 'reopen');
  assert.deepEqual(both(family(root, {}, { arc: ['2026-08-05-t'] }, {}, { arc }), '2026-08-05-t'), { done: 0, map: 'doing' });
  // not in root: a live session of the family holds an open copy, a stranger worktree a finished one — the session's copy
  const r2 = repo();
  const c = worktree(r2, 'c');
  const w2 = worktree(r2, 'w2');
  task(c, '2026-08-06-t', IMPL);
  task(w2, '2026-08-06-t', DONE);
  const d = family(r2, { c }, { c: ['2026-08-06-t'] });
  assert.equal(d.total.done, 0);
  assert.equal(d.map.done.n, 0);
  assert.ok(d.map.tasks.some((s) => s.name === '2026-08-06-t'));
});

test('same task: the map takes the bar\'s answer about archived copies — also when its time is spent or git fails (review 2026-12-16)', () => {
  const root = repo();
  commit(root, { [at('2026-08-05-t', 'plan')]: planText('approved', { tasks: '- [ ] 1. a' }) });
  const arc = worktree(root, 'arc');
  commit(arc, { [at('2026-08-05-t', 'plan')]: DONE }, 'done');
  const state = (d) => (d.map.done.last.some((s) => s.name === '2026-08-05-t') ? 'done' : d.map.tasks.find((s) => s.name === '2026-08-05-t')?.state ?? null);
  const run = (deps) => family(root, {}, { arc: ['2026-08-05-t'] }, {}, { arc }, deps);
  // the script's 20 s run out at the L-th look at the clock: the bar read the finished copy (done on both), or could not
  // look at it (unknown on the map), or never learned the session's tasks (the map says it is still reading) — never an
  // open copy shown as "in work" without a mark
  const seen = new Set();
  for (let L = 1; L <= 14; L++) {
    let n = 0;
    const d = run({ now: () => (++n >= L ? 20001 : 0), mapSpent: () => false });
    const kind = d.total?.done === 1 ? 'done' : d.map.partial ? 'unasked' : 'unread';
    if (kind === 'done') assert.ok(state(d) === 'done' && !d.map.partial, `look ${L}: ${state(d)}`);
    if (kind === 'unread') assert.equal(state(d), 'unknown', `look ${L}`);
    seen.add(kind);
  }
  assert.deepEqual([...seen].sort(), ['done', 'unasked', 'unread']); // every branch was hit
  const real = (cwd, ...a) => { const r = spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8' }); return { code: r.status, out: r.stdout, err: r.stderr }; };
  const broken = run({ git: (cwd, ...a) => (a[0] === 'merge-base' ? { code: 128, out: '', err: 'fatal: boom' } : real(cwd, ...a)) });
  assert.equal(state(broken), 'unknown');
});

test('same task: a side chat does not decide the map — the bar does not count it', () => {
  const root = repo();
  const chat = worktree(root, 'chat');
  task(root, '2026-08-07-s', DONE);
  task(chat, '2026-08-07-s', IMPL);
  const d = family(root, { chat }, { chat: ['2026-08-07-s'] }, { chat: plansOf('2026-08-07-s') }, {}, { side: ['chat'] });
  assert.deepEqual(d.map.done.last.map((s) => s.name), ['2026-08-07-s']);
});

test('the row carries the task its session works on', () => {
  const root = repo();
  const wt = worktree(root, 'c');
  task(wt, '2026-09-01-a', IMPL);
  const d = family(root, { c: wt }, { c: ['2026-09-01-a'] }, { c: plansOf('2026-09-01-a') });
  assert.equal(d.rows[0].task, '2026-09-01-a');
  assert.equal(family(root, { c: wt }, {}).rows[0].task, null);
});
