// Ban (intent 2026-12-17-orchestrator-mode I-15, case of 17.12): after a refusal of permissions or of the system the task is
// neither repeated nor got round — not by retry or start, not under a new name with the same file, not by remove and add.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const QUEUE = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'sessions', 'scripts', 'queue.mjs');
const roots = [];
after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
const git = (cwd, ...a) => { const r = spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
function repo() {
  const root = mkdtempSync(join(tmpdir(), 'ks-queue-')); roots.push(root);
  const dir = join(root, 'repo'); mkdirSync(dir);
  git(dir, 'init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'a.txt'), 'a\n');
  git(dir, 'add', '-A');
  git(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--no-verify', '-m', 'start');
  return dir;
}
const q = (cwd, ...args) => spawnSync(process.execPath, [QUEUE, ...args], { cwd, encoding: 'utf8' });
const ok = (cwd, ...args) => { const r = q(cwd, ...args); assert.equal(r.status, 0, r.stderr); return r.stdout; };
const refused = (cwd, ...args) => { const r = q(cwd, ...args); assert.equal(r.status, 1, `${args.join(' ')} went through: ${r.stdout}`); return r.stderr; };
function deniedTask(file) {
  const dir = repo();
  ok(dir, 'add', 'a', '--by', 'owner', '--done', 'x', '--who', 'session', '--close', 'merge', ...(file ? ['--file', file] : []));
  const seen = JSON.parse(ok(dir, 'list')).seen;
  ok(dir, 'start', 'a', 'local_one', '--branch', 'b-a', '--live', '0', '--seen', seen);
  ok(dir, 'fail', 'a', 'нет прав на запись', '--session', 'local_one', '--denied');
  return dir;
}

test('after fail --denied nothing starts the task again', () => {
  const dir = deniedTask('docs/sattva/2026-12-20-a/plan.md');
  assert.match(refused(dir, 'retry', 'a', 'попробую иначе', '--state', 'idle'), /отказ: нет прав на запись/);
  const seen = JSON.parse(ok(dir, 'list')).seen;
  assert.match(refused(dir, 'start', 'a', 'local_two', '--branch', 'b-a2', '--live', '0', '--seen', seen), /остановлена/);
  assert.match(refused(dir, 'add', 'a-new', '--by', 'owner', '--done', 'x', '--who', 'session', '--close', 'merge', '--file', 'docs/sattva/2026-12-20-a/plan.md'), /уже в очереди как a/);
  assert.match(refused(dir, 'remove', 'a'), /reset словами владельца/);
  assert.match(refused(dir, 'add', 'a', '--by', 'owner', '--done', 'x', '--who', 'session', '--close', 'merge', '--file', 'docs/sattva/2026-12-20-a/plan.md'), /уже есть/);
});

test('a denied task without a file blocks a new task without a file', () => {
  const dir = deniedTask(null);
  assert.match(refused(dir, 'add', 'b', '--by', 'owner', '--done', 'x', '--who', 'session', '--close', 'merge'), /остановленная задача без файла a/);
  assert.match(refused(dir, 'remove', 'a'), /reset словами владельца/);
});
