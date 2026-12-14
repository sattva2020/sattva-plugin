// After collect's run limit the whole process tree of the check is gone, so the test lock (one run per machine) is not
// released while a test run is still alive.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { git } from '../skills/verify/scripts/collect.mjs';

const COLLECT = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'verify', 'scripts', 'collect.mjs');
const PLAN = 'docs/sattva/2026-12-13-x/plan.md';
const dirs = [];
after(() => { for (const d of dirs) try { rmSync(d, { recursive: true, force: true }); } catch { /* Windows file locks */ } });

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const until = async (f, ms) => { for (const end = Date.now() + ms; Date.now() < end;) { if (f()) return true; await new Promise((r) => setTimeout(r, 100)); } return f(); };

test('a check that outlives the limit: its child and grandchild are gone, the line says timeout', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ks-tree-'));
  dirs.push(root);
  git(root, 'init', '-q', '-b', 'main');
  const put = (files) => { for (const [f, b] of Object.entries(files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), b); } };
  const ci = (msg) => { git(root, 'add', '-A'); git(root, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--no-verify', '-m', msg); };
  put({ 'README.md': 'x' }); ci('start');
  put({ [PLAN]: '# Plan: x\n\nLevel: M · Mode: feature · Status: implementing\nSettings: tests — yes\n' }); ci('docs(plan)');
  // test script → node parent.js → node child.js (writes its pid, then hangs 60 s)
  put({
    'package.json': JSON.stringify({ scripts: { test: 'node parent.js' } }),
    'parent.js': "require('child_process').spawn(process.execPath, ['child.js'], { stdio: 'inherit' }); setTimeout(() => {}, 60000);\n",
    'child.js': "require('fs').writeFileSync('child.pid', String(process.pid)); setTimeout(() => {}, 60000);\n",
  });
  ci('feat: hang');
  const env = { ...process.env, SATTVA_CHECK_TIMEOUT_MS: '3000', SATTVA_TEST_LOCK_FILE: join(root, 'lock.json') };
  delete env.NODE_TEST_CONTEXT; delete env.SATTVA_TEST_LOCK_HELD;
  const r = spawnSync(process.execPath, [COLLECT, PLAN], { cwd: root, env, encoding: 'utf8' });
  const pidFile = join(root, 'child.pid');
  const pid = existsSync(pidFile) ? Number(readFileSync(pidFile, 'utf8')) : 0;
  try {
    assert.ok(pid > 0, `the grandchild did not start: ${r.stdout}`);
    assert.match(r.stdout, /^test: npm test → not run \(timeout after 3 s/m);
    assert.ok(await until(() => !alive(pid), 5000), `grandchild ${pid} is still alive after the timeout`);
    assert.equal(existsSync(join(root, 'lock.json')), false, 'the lock stays only while a test run lives');
  } finally { if (pid && alive(pid)) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
});
