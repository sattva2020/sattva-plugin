// Defects (docs/sattva/2026-12-17-orchestrator-mode/verify.md, 2026-12-18: review 1–4 and I-13): a task a session put in
// the queue looked ready; a branch without commits of its own that took a newer main counted as merged; the same triage print
// hid a step that was never sent; a refused task came back under the other file of its folder or with no file; a stopped
// task showed only its last cause.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPTS = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'sessions', 'scripts');
const QUEUE = join(SCRIPTS, 'queue.mjs');
const TRIAGE = join(SCRIPTS, 'triage.mjs');
const roots = [];
after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
const git = (cwd, ...a) => { const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
const commit = (cwd, f) => { writeFileSync(join(cwd, f), `${f}\n`); git(cwd, 'add', '-A'); git(cwd, 'commit', '-q', '--no-verify', '-m', f); };
function repo() {
  const root = mkdtempSync(join(tmpdir(), 'ks-qfix-')); roots.push(root);
  const dir = join(root, 'repo'); mkdirSync(dir);
  git(dir, 'init', '-q', '-b', 'main');
  commit(dir, 'a.txt');
  return dir;
}
const q = (cwd, ...args) => spawnSync(process.execPath, [QUEUE, ...args], { cwd, encoding: 'utf8' });
const ok = (cwd, ...args) => { const r = q(cwd, ...args); assert.equal(r.status, 0, `${args.join(' ')}: ${r.stderr}`); return r.stdout; };
const refused = (cwd, ...args) => { const r = q(cwd, ...args); assert.equal(r.status, 1, `${args.join(' ')} went through: ${r.stdout}`); return r.stderr; };
const list = (cwd) => JSON.parse(ok(cwd, 'list'));
const names = (l, k) => l[k].map((x) => x.name);

test('review 1: a task a session put in the queue is never ready, and start --check refuses before any session starts', () => {
  const dir = repo();
  ok(dir, 'add', 'mine', '--by', 'owner', '--done', 'x', '--who', 'session', '--close', 'merge');
  ok(dir, 'add', 'theirs', '--by', 'session', '--done', 'x', '--who', 'session', '--close', 'merge');
  const l = list(dir);
  assert.deepEqual(names(l, 'ready'), ['mine']);
  assert.match(l.waiting.find((x) => x.name === 'theirs')?.why ?? '', /запускает владелец/);
  const before = readFileSync(join(dir, '.git', 'sattva-queue.json'), 'utf8');
  assert.match(refused(dir, 'start', 'theirs', '--check', '--live', '0', '--seen', l.seen), /владел/);
  assert.match(refused(dir, 'start', 'mine', '--check', '--live', '4', '--seen', l.seen), /живых уже 4/);
  assert.match(ok(dir, 'start', 'mine', '--check', '--live', '0', '--seen', l.seen), /можно запускать/);
  assert.equal(readFileSync(join(dir, '.git', 'sattva-queue.json'), 'utf8'), before, 'start --check wrote the queue');
});

test('review 2: a branch without commits of its own that takes a newer main is not merged; real work merged still is', () => {
  const dir = repo();
  git(dir, 'branch', 'empty');
  git(dir, 'branch', 'work');
  ok(dir, 'add', 'p', '--by', 'owner', '--done', 'x', '--who', 'session', '--close', 'merge', '--after', 'empty');
  ok(dir, 'add', 'w', '--by', 'owner', '--done', 'x', '--who', 'session', '--close', 'merge', '--after', 'work');
  // a running task on a branch with nothing of its own yet
  ok(dir, 'add', 'r', '--by', 'owner', '--done', 'x', '--who', 'session', '--close', 'merge');
  git(dir, 'branch', 'run');
  const seen = list(dir).seen;
  ok(dir, 'start', 'r', 'local_r', '--branch', 'run', '--live', '0', '--seen', seen);
  list(dir); // the queue sees the branches as they are
  commit(dir, 'm1.txt'); // main moves on
  git(dir, 'branch', '-f', 'empty', 'main'); // fast-forward to the newer main: nothing of its own
  git(dir, 'branch', '-f', 'run', 'main');
  let l = list(dir);
  assert.ok(!names(l, 'ready').includes('p'), 'a fast-forward to main counted as merged');
  assert.ok(names(l, 'running').includes('r'), 'a running task became done on a fast-forward');
  // real work: a commit on the branch, then merged into main
  git(dir, 'checkout', '-q', 'work'); commit(dir, 'w.txt'); git(dir, 'checkout', '-q', 'main');
  list(dir);
  git(dir, 'merge', '-q', '--no-edit', 'work');
  git(dir, 'checkout', '-q', 'run'); commit(dir, 'r.txt'); git(dir, 'checkout', '-q', 'main');
  list(dir);
  git(dir, 'merge', '-q', '--no-edit', 'run');
  l = list(dir);
  assert.ok(names(l, 'ready').includes('w'), 'merged work is not seen');
  assert.ok(names(l, 'done').includes('r'), 'a merged running task is not done');
});

test('review 3: the triage is not «same» while a step is still to be sent', () => {
  const root = mkdtempSync(join(tmpdir(), 'ks-same-')); roots.push(root);
  const main = join(root, 'main'); mkdirSync(main);
  git(main, 'init', '-q', '-b', 'main');
  commit(main, 'README.md');
  const wt = join(root, 'child');
  git(main, 'worktree', 'add', '-q', '-b', 'claude/child', wt);
  const plan = 'docs/sattva/2026-12-18-x/plan.md';
  mkdirSync(join(wt, dirname(plan)), { recursive: true });
  writeFileSync(join(wt, plan), '# Plan: x\n\nLevel: M · Mode: feature · Status: implementing\n\n## Tasks\n- [x] 1. a\n');
  git(wt, 'add', '-A'); git(wt, 'commit', '-q', '--no-verify', '-m', 'plan');
  const sessions = join(root, 'sessions.json');
  writeFileSync(sessions, JSON.stringify([{ sessionId: 'me' }, { sessionId: 'local_c', title: 'child', parentSessionId: 'me', state: 'idle', worktreePath: wt, originCwd: main, branch: 'claude/child', sourceBranch: 'main' }]));
  const run = () => { const r = spawnSync(process.execPath, [TRIAGE, 'classify', sessions, '--self', 'me'], { cwd: main, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout); };
  const first = run();
  assert.equal(first.message.length, 1, `expected one step to send: ${JSON.stringify(first.waiting)}`);
  const second = run(); // the send failed: nothing recorded, the same groups again
  assert.equal(second.message.length, 1);
  assert.equal(second.same, false, 'a step never sent was hidden by same: true');
});

test('review 4: after a refusal the task does not come back under the other file of its folder or without a file', () => {
  const dir = repo();
  ok(dir, 'add', 'a', '--by', 'owner', '--done', 'x', '--who', 'session', '--close', 'merge', '--file', 'docs/sattva/2026-12-20-a/plan.md');
  const seen = list(dir).seen;
  ok(dir, 'start', 'a', 'local_one', '--branch', 'b-a', '--live', '0', '--seen', seen);
  ok(dir, 'fail', 'a', 'нет прав', '--session', 'local_one', '--denied');
  assert.match(refused(dir, 'add', 'a2', '--by', 'owner', '--done', 'x', '--who', 'session', '--close', 'merge', '--file', 'docs/sattva/2026-12-20-a/intent.md'), /уже в очереди как a/);
  assert.match(refused(dir, 'add', 'a3', '--by', 'owner', '--done', 'x', '--who', 'session', '--close', 'merge'), /отказ/);
});

test('I-13: a stopped task shows the causes of all its attempts', () => {
  const dir = repo();
  ok(dir, 'add', 'a', '--by', 'owner', '--done', 'x', '--who', 'session', '--close', 'merge');
  const seen = list(dir).seen;
  ok(dir, 'start', 'a', 'local_s1', '--branch', 'b-a', '--live', '0', '--seen', seen);
  ok(dir, 'fail', 'a', 'раз', '--session', 'local_s1');
  ok(dir, 'retry', 'a', 'после раз', '--state', 'idle');
  ok(dir, 'fail', 'a', 'два', '--session', 'local_s1');
  ok(dir, 'retry', 'a', 'после два', '--state', 'idle');
  ok(dir, 'fail', 'a', 'три', '--session', 'local_s1');
  const s = list(dir).stopped[0];
  assert.equal(s.attempts, 3);
  for (const w of ['раз', 'два', 'три']) assert.match(s.why, new RegExp(w), `cause «${w}» is missing: ${s.why}`);
});
