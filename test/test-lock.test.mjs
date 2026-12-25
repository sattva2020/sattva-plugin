// test-lock.mjs: one test run per machine (plan verify-infra, Task 3).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync, readdirSync, writeFileSync, utimesSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { acquire, readLock, readQueue, lockPath } from '../skills/verify/scripts/test-lock.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'verify', 'scripts', 'test-lock.mjs');
const dirs = [];
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'ks-lock-'));
  dirs.push(dir);
  const file = join(dir, 'lock.json');
  const env = { ...process.env, SATTVA_TEST_LOCK_FILE: file, SATTVA_TEST_WAIT_MS: '300' };
  delete env.SATTVA_TEST_LOCK_HELD;
  delete env.NODE_TEST_CONTEXT;
  return { dir, file, env };
}
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = fn(); if (v) return v; await wait(50); }
  throw new Error('timeout');
}
// a child holding the lock through the CLI for `ms`
async function holder(env, ms, code = '') {
  const child = spawn(process.execPath, [SCRIPT, 'node', '-e', `${code}setTimeout(()=>{},${ms})`], { env, stdio: 'ignore' });
  const closed = new Promise((r) => child.on('close', (c, s) => r({ code: c, signal: s })));
  await until(() => readLock(env)?.pid === child.pid);
  return { child, closed };
}

test('(a) free: the file holds exactly pid and since, and is gone after release', () => {
  const { file, env } = setup();
  const l = acquire({ env, waitMs: 0 });
  assert.equal(l.ok, true);
  assert.equal(l.nested, false);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(file, 'utf8'))).sort(), ['pid', 'since']);
  l.release();
  l.release();
  assert.equal(existsSync(file), false);
});

test('lockPath: the default is in the home folder, not in the temp dir', () => {
  assert.match(lockPath({}).replace(/\\/g, '/'), /\/\.sattva-test\.lock$/);
});

test('(b) a live owner: acquire gives { ok: false, pid, since } and nothing else', async () => {
  const { env } = setup();
  const h = await holder(env, 3000);
  const r = acquire({ env, waitMs: 300, log() {} });
  assert.deepEqual(Object.keys(r).sort(), ['ok', 'pid', 'since']);
  assert.equal(r.ok, false);
  assert.equal(r.pid, h.child.pid);
  h.child.kill();
  await h.closed;
});

test('(c) a dead owner: taken at once', () => {
  const { file, env } = setup();
  const dead = spawnSync(process.execPath, ['-e', '0']);
  writeFileSync(file, JSON.stringify({ pid: dead.pid, since: new Date().toISOString() }));
  const r = acquire({ env, waitMs: 0 });
  assert.equal(r.ok, true);
  assert.equal(readLock(env).pid, process.pid);
  r.release();
});

test('(d) since three hours ago with a live pid: taken', () => {
  const { file, env } = setup();
  writeFileSync(file, JSON.stringify({ pid: process.pid, since: new Date(Date.now() - 3 * 3600_000).toISOString() }));
  const r = acquire({ env, waitMs: 0 });
  assert.equal(r.ok, true);
  r.release();
});

test('(e) nested: the owner pid in SATTVA_TEST_LOCK_HELD → no second take; a foreign pid → busy', async () => {
  const { file, env } = setup();
  const h = await holder(env, 3000);
  const before = readFileSync(file, 'utf8');
  const n = acquire({ env: { ...env, SATTVA_TEST_LOCK_HELD: String(h.child.pid) }, waitMs: 300, log() {} });
  assert.equal(n.ok, true);
  assert.equal(n.nested, true);
  n.release();
  assert.equal(readFileSync(file, 'utf8'), before);
  const f = acquire({ env: { ...env, SATTVA_TEST_LOCK_HELD: String(process.pid) }, waitMs: 300, log() {} });
  assert.equal(f.ok, false);
  h.child.kill();
  await h.closed;
});

test('(f) CLI: exit code kept, the child sees the wrapper pid, the file is gone, busy is 75, usage is 2', async () => {
  const { file, env } = setup();
  assert.equal(spawnSync(process.execPath, [SCRIPT, 'node', '-e', 'process.exit(3)'], { env }).status, 3);
  assert.equal(existsSync(file), false);
  const out = spawnSync(process.execPath, [SCRIPT, 'node', '-e', 'console.log(process.env.SATTVA_TEST_LOCK_HELD, process.ppid)'], { env, encoding: 'utf8' });
  const [held, ppid] = out.stdout.trim().split(/\s+/);
  assert.equal(held, ppid, 'SATTVA_TEST_LOCK_HELD is the pid of the wrapper itself');
  const k = spawnSync(process.execPath, [SCRIPT, 'node', '-e', "process.kill(process.pid,'SIGTERM')"], { env });
  if (process.platform === 'win32') assert.notEqual(k.status, 0); else assert.equal(k.status, 143);
  assert.equal(existsSync(file), false);
  const h = await holder(env, 3000);
  const busy = spawnSync(process.execPath, [SCRIPT, 'node', '-e', '0'], { env, encoding: 'utf8' });
  assert.equal(busy.status, 75);
  assert.match(busy.stderr, /sattva: busy — pid \d+, since /);
  assert.ok(!busy.stderr.includes(file), 'no path in the message');
  h.child.kill();
  await h.closed;
  const u = spawnSync(process.execPath, [SCRIPT], { env, encoding: 'utf8' });
  assert.equal(u.status, 2);
  assert.match(u.stderr, /usage/);
});

test('(g) an unreadable file: fresh = busy, older than a minute = taken', () => {
  const { file, env } = setup();
  writeFileSync(file, 'not json');
  assert.equal(acquire({ env, waitMs: 0, log() {} }).ok, false);
  const old = new Date(Date.now() - 60_000);
  utimesSync(file, old, old);
  const r = acquire({ env, waitMs: 0 });
  assert.equal(r.ok, true);
  r.release();
});

test('(h) the owner lets go after 1.5 s: the waiter gets the lock', async () => {
  const { env } = setup();
  const h = await holder(env, 1500);
  const msgs = [];
  const r = acquire({ env, waitMs: 8000, log: (m) => msgs.push(m) });
  assert.equal(r.ok, true);
  assert.equal(msgs.length, 1);
  assert.match(msgs[0], /^sattva: waiting for the test run of pid \d+ \(since .+\), at most \d+ min$/);
  r.release();
  await h.closed;
});

test('queue: the holder and the waiter are seen with their sessions, only {since, session} is written, the folder ends empty', async () => {
  const { dir, file, env } = setup();
  const q = `${file}.d`;
  const h = await holder({ ...env, CLAUDE_CODE_HOST_SESSION_ID: 'local_holder' }, 2500);
  const waiter = spawn(process.execPath, [SCRIPT, 'node', '-e', 'setTimeout(()=>{},2000)'], { env: { ...env, SATTVA_TEST_WAIT_MS: '60000', CLAUDE_CODE_HOST_SESSION_ID: 'local_waiter' }, stdio: 'ignore' });
  const gone = new Promise((r) => waiter.on('close', r));
  const seen = await until(() => { const x = readQueue(env); return x.queue.length === 1 && x.run?.session ? x : null; });
  assert.deepEqual([seen.run.session, seen.queue[0].session], ['local_holder', 'local_waiter']);
  assert.ok(!Number.isNaN(Date.parse(seen.run.since)) && !Number.isNaN(Date.parse(seen.queue[0].since)));
  for (const n of readdirSync(q)) assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(q, n), 'utf8'))).sort(), ['session', 'since']);
  await h.closed;
  await gone;
  assert.deepEqual(readdirSync(q), []);
  assert.deepEqual(readQueue(env), { run: null, queue: [] });

  // a waiter whose wait ran out leaves no record; a dead pid and a live one three hours old are not counted; a path is no session
  const h2 = await holder(env, 6000);
  assert.equal(acquire({ env, waitMs: 100, log() {} }).ok, false);
  assert.ok(!readdirSync(q).includes(`${process.pid}.json`));
  const dead = spawnSync(process.execPath, ['-e', '0']);
  writeFileSync(join(q, `${dead.pid}.json`), JSON.stringify({ since: new Date().toISOString(), session: 'local_dead' }));
  writeFileSync(join(q, `${process.pid}.json`), JSON.stringify({ since: new Date(Date.now() - 3 * 3600_000).toISOString(), session: 'local_old' }));
  assert.deepEqual(readQueue(env).queue, []);
  writeFileSync(join(q, `${process.pid}.json`), JSON.stringify({ since: new Date().toISOString(), session: 'C:/secret' }));
  assert.deepEqual(readQueue(env).queue.map((r) => r.session), [null]);
  h2.child.kill();
  await h2.closed;

  // the folder cannot be made (a file stands there): the run still gets the lock
  const other = setup();
  writeFileSync(`${other.file}.d`, 'x');
  const l = acquire({ env: other.env, waitMs: 0 });
  assert.equal(l.ok, true);
  l.release();
  assert.deepEqual(readQueue(other.env), { run: null, queue: [] });
});
