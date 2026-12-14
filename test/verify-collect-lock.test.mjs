// collect.mjs takes the machine test lock and runs `test:fast` when the project has it (plan verify-infra, Task 4).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { git, detect } from '../skills/verify/scripts/collect.mjs';

const SCRIPTS = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'verify', 'scripts');
const COLLECT = join(SCRIPTS, 'collect.mjs');
const LOCK_CLI = join(SCRIPTS, 'test-lock.mjs').replace(/\\/g, '/');
const PLAN = 'docs/sattva/2026-12-12-x/plan.md';
const plan = (settings = 'Settings: tests — yes') => `# Plan: x\n\nLevel: M · Mode: feature · Status: implementing\n${settings}\n`;

const dirs = [];
after(() => { for (const d of dirs) try { rmSync(d, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'ks-clock-')); dirs.push(d); return d; };

function repo(pkg, settings) {
  const root = tmp();
  git(root, 'init', '-q', '-b', 'main');
  const put = (files) => { for (const [f, b] of Object.entries(files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), b); } };
  const ci = (msg) => { git(root, 'add', '-A'); git(root, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--no-verify', '-m', msg); };
  put({ 'README.md': 'x' }); ci('start');
  put({ [PLAN]: plan(settings) }); ci('docs(plan)');
  put({ 'package.json': JSON.stringify(pkg), 't.js': 'setTimeout(() => {}, 500);\n', 'src/a.js': '1\n' }); ci('feat: a');
  return root;
}
function envFor(lockFile, extra = {}) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  delete env.SATTVA_TEST_LOCK_HELD;
  return { ...env, SATTVA_TEST_LOCK_FILE: lockFile, SATTVA_TEST_WAIT_MS: '300', ...extra };
}
const fresh = (root) => rmSync(join(root, '.git', 'sattva-checks.json'), { force: true }); // a reused pass would skip the lock
const collect = (root, env) => { fresh(root); return spawnSync(process.execPath, [COLLECT, PLAN], { cwd: root, env, encoding: 'utf8' }); };
const sleeper = () => spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
const hold = (file, pid, since = new Date().toISOString()) => writeFileSync(file, JSON.stringify({ pid, since }));
const testLine = (out) => out.split('\n').find((l) => l.startsWith('test:'));

const A = repo({ scripts: { test: 'node t.js' } });
const B = repo({ scripts: { test: 'node t.js', 'test:fast': 'node t.js' } });
const C = repo({ scripts: { test: `node ${LOCK_CLI} node t.js` } });
const N = repo({ scripts: { test: 'node t.js' } }, 'Settings: tests — no');

test('(a) free: the test line is the same as before, no lock file is left', () => {
  const lockFile = join(tmp(), 'lock.json');
  const r = collect(A, envFor(lockFile));
  assert.equal(r.status, 0, r.stderr);
  assert.match(testLine(r.stdout), /^test: npm test → pass/);
  assert.equal(existsSync(lockFile), false);
});

test('(b) a live owner: not run (busy — pid, since), no path in the line, build/lint lines stay, exit 0', () => {
  const dir = tmp(), lockFile = join(dir, 'lock.json');
  const h = sleeper();
  try {
    hold(lockFile, h.pid);
    const r = collect(A, envFor(lockFile));
    assert.equal(r.status, 0, r.stderr);
    const line = testLine(r.stdout);
    assert.match(line, new RegExp(`^test: npm test → not run \\(busy — pid ${h.pid}, since \\d{4}-\\d\\d-\\d\\dT[^)]+\\)$`));
    assert.ok(!line.includes(dir), 'the line holds no path');
    assert.match(r.stdout, /^build: /m);
    assert.match(r.stdout, /^lint: /m);
  } finally { h.kill(); }
});

test('(c) the wait is not part of the run limit: owner leaves after 5 s, limit 4 s, the run takes 0.5 s → pass', async () => {
  const dir = tmp(), lockFile = join(dir, 'lock.json');
  const h = sleeper();
  hold(lockFile, h.pid);
  fresh(A);
  const child = spawn(process.execPath, [COLLECT, PLAN], { cwd: A, env: envFor(lockFile, { SATTVA_TEST_WAIT_MS: '30000', SATTVA_CHECK_TIMEOUT_MS: '4000' }), stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  const closed = new Promise((r) => child.on('close', r));
  await new Promise((r) => setTimeout(r, 5000));
  h.kill();
  rmSync(lockFile, { force: true });
  await closed;
  assert.match(testLine(out), /^test: npm test → pass/);
});

test('(d) a dead owner: pass at once', () => {
  const dir = tmp(), lockFile = join(dir, 'lock.json');
  hold(lockFile, spawnSync(process.execPath, ['-e', '0']).pid);
  assert.match(testLine(collect(A, envFor(lockFile)).stdout), /^test: npm test → pass/);
});

test('(e) SATTVA_TEST_LOCK_HELD names the live owner: no wait', () => {
  const dir = tmp(), lockFile = join(dir, 'lock.json');
  const h = sleeper();
  try {
    hold(lockFile, h.pid);
    assert.match(testLine(collect(A, envFor(lockFile, { SATTVA_TEST_LOCK_HELD: String(h.pid) })).stdout), /^test: npm test → pass/);
  } finally { h.kill(); }
});

test('(f) test:fast in package.json → the fast set line; without it npm test; detect() agrees', () => {
  assert.match(testLine(collect(B, envFor(join(tmp(), 'lock.json'))).stdout), /^test: npm run test:fast \(fast set\) → pass/);
  assert.deepEqual(detect(B, []).test, ['npm', 'run', 'test:fast']);
  assert.deepEqual(detect(A, []).test, ['npm', 'test']);
});

test('(h) the project test script itself goes through test-lock.mjs: pass in a few seconds, not busy', () => {
  const t0 = Date.now();
  const line = testLine(collect(C, envFor(join(tmp(), 'lock.json'))).stdout);
  assert.match(line, /^test: npm test → pass/, line);
  assert.ok(Date.now() - t0 < 60_000);
});

test('(g) tests — no: not run, and no lock is created', () => {
  const lockFile = join(tmp(), 'lock.json');
  const r = collect(N, envFor(lockFile));
  assert.match(testLine(r.stdout), /^test: not run \(Settings tests — no\)/);
  assert.equal(existsSync(lockFile), false);
});
