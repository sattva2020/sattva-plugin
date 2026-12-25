// in-turn: a long run is waited for in parts, inside one turn of the agent (plan verify-cost, Task 6).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { repo, put, commit, plan, PLAN, roots } from './verify-collect-kit.mjs';
import { killTree } from '../skills/verify/scripts/run-tree.mjs';

const IN_TURN = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'verify', 'scripts', 'in-turn.mjs');
const tmp = mkdtempSync(join(tmpdir(), 'ks-turn-')); roots.push(tmp);
after(() => { for (const d of roots) try { rmSync(d, { recursive: true, force: true, maxRetries: 5 }); } catch { /* Windows file locks */ } });
const until = async (f, ms) => { for (const end = Date.now() + ms; Date.now() < end;) { if (f()) return true; await new Promise((r) => setTimeout(r, 100)); } return f(); };

let n = 0;
// a project whose only test takes `ms` and counts its runs outside the repository
function project(ms, more = '', extra = {}, files = {}) {
  const root = repo(), id = n++;
  const count = join(tmp, `count${id}`).replace(/\\/g, '/'), lockFile = join(tmp, `lock${id}`);
  const env = { ...process.env, SATTVA_TURN_MS: '1000', SATTVA_TEST_LOCK_FILE: lockFile, ...extra };
  delete env.NODE_TEST_CONTEXT; delete env.SATTVA_TEST_LOCK_HELD;
  commit(root, { 'package.json': '{"scripts":{"test":"node t.cjs"}}', [PLAN]: plan(),
    't.cjs': `require('fs').appendFileSync(${JSON.stringify(count)}, 'x'); console.log('started'); ${more}\nsetTimeout(() => console.log('finished'), ${ms});\n`, ...files }, 'start');
  const inTurn = (...a) => spawnSync(process.execPath, [IN_TURN, ...a], { cwd: root, encoding: 'utf8', env });
  const call = () => inTurn('collect.mjs', PLAN);
  const jobs = join(root, '.git', 'sattva-tests', 'jobs');
  const done = () => existsSync(jobs) && readdirSync(jobs).some((d) => existsSync(join(jobs, d, 'done')));
  return { root, env, lockFile, inTurn, call, done, runs: () => (existsSync(count) ? readFileSync(count, 'utf8').length : 0),
    untilDone: () => { for (let i = 0; i < 60; i++) { const r = call(); if (!/^still running:/m.test(r.stdout)) return r; } throw new Error('never done'); } };
}

test('1 a long run: still running, then the whole result once, one run in total', () => {
  const p = project(4000);
  assert.match(p.call().stdout, /^still running: \d+ s; .*run the same command again$/m);
  const last = p.untilDone();
  assert.equal(last.status, 0);
  assert.match(last.stdout, /^test: npm test → pass$/m);
  assert.match(last.stdout, /^base: /m);
  assert.equal(p.runs(), 1);
  // the result is given once: the next call is a new collect, which counts the recorded run
  assert.match(p.untilDone().stdout, /^test: npm test → pass \(reused: /m);
  assert.equal(p.runs(), 1);
});
test('2 the waiting call was killed with its process tree: the next call attaches to the same run', async () => {
  const p = project(6000);
  const c = spawn(process.execPath, [IN_TURN, 'collect.mjs', PLAN], { cwd: p.root, env: { ...p.env, SATTVA_TURN_MS: '60000' }, stdio: 'ignore', detached: process.platform !== 'win32' });
  assert.ok(await until(() => p.runs() === 1, 60_000), 'the run did not start');
  killTree(c.pid);
  assert.match(p.untilDone().stdout, /^test: npm test → pass$/m);
  assert.equal(p.runs(), 1);
});
test('3 files the tests create do not start a second run', () => {
  const p = project(2500, "require('fs').writeFileSync('artifact.txt', String(Date.now()));");
  p.call();
  assert.match(p.untilDone().stdout, /^test: npm test → pass$/m);
  assert.equal(p.runs(), 1);
});
test('4 a new commit starts the run again', async () => {
  const p = project(4000);
  p.call();
  assert.ok(await until(() => p.runs() === 1, 60_000));
  commit(p.root, { 'a.js': '1' }, 'feat: a');
  assert.match(p.untilDone().stdout, /^test: npm test → pass$/m);
  assert.equal(p.runs(), 2);
});
test('5 nobody comes back: the run ends and the test lock is free', async () => {
  const p = project(60_000, '', { SATTVA_TREE_ORPHAN_MS: '1500' });
  p.call();
  assert.ok(await until(() => existsSync(p.lockFile), 60_000), 'the run did not start');
  assert.ok(await until(() => !existsSync(p.lockFile), 15_000));
});
test('6 --start returns at once, the exit code of the script comes through, an unknown script is refused', () => {
  const p = project(100);
  assert.match(p.inTurn('--start', 'collect.mjs', PLAN).stdout, /^started: run the same command without --start to get the result$/m);
  assert.match(p.untilDone().stdout, /^test: npm test → pass$/m);
  assert.equal(p.runs(), 1);
  let r;
  do r = p.inTurn('collect.mjs', 'docs/sattva/none/plan.md'); while (/^still running/.test(r.stdout));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^error: /m);
  assert.equal(p.inTurn('answer.mjs', 'print', 'x').status, 2);
});
test('7 a result nobody fetched is not given for code edited since', async () => {
  const p = project(1500);
  p.call();
  assert.ok(await until(() => p.runs() === 1, 60_000));
  assert.ok(await until(() => p.done(), 60_000), 'the report is written');
  put(p.root, { 'src/new.js': 'x' });
  p.untilDone();
  assert.equal(p.runs(), 2);
});
test('8 a file edited while the tests run, without a commit: the result is of the new content', async () => {
  const p = project(5000, "if (require('./m.cjs') === 2) { console.log('m is 2'); process.exit(1); }", {}, { 'm.cjs': 'module.exports = 1;\n' });
  p.call();
  assert.ok(await until(() => p.runs() === 1, 60_000));
  put(p.root, { 'm.cjs': 'module.exports = 2;\n' });
  const last = p.untilDone();
  assert.match(last.stdout, /^test: npm test → fail$/m);
  assert.equal(p.runs(), 2);
});
test('9 tests that change a file of the project on every run: no endless restart, and no PASS', () => {
  const p = project(1200, "require('fs').writeFileSync('m.cjs', '// ' + process.hrtime.bigint());", {}, { 'm.cjs': '1\n' });
  const last = p.untilDone();
  assert.equal(p.runs(), 2);
  assert.match(last.stdout, /^cap: PASS-UNPROVEN — files changed while the checks ran: `m\.cjs`/m);
});
test('10 a result nobody fetched is not given after an edit of the plan', async () => {
  const p = project(500);
  p.call();
  assert.ok(await until(() => p.done(), 60_000));
  put(p.root, { [PLAN]: plan() + '\nmore\n' });
  assert.match(p.untilDone().stdout, /^files: \d+ \(\d+ uncommitted\)$/m);
  assert.equal(p.runs(), 1, 'the tests are counted, only the report is new');
});
test('11 an untracked report that was there before the run: one run, no cap, and it is counted next time', () => {
  const p = project(800, "require('fs').writeFileSync('results.json', String(process.hrtime.bigint()));");
  put(p.root, { 'results.json': 'of a run by hand' });
  const last = p.untilDone();
  assert.match(last.stdout, /^test: npm test → pass$/m);
  assert.doesNotMatch(last.stdout, /^cap:/m);
  assert.match(last.stdout, /^left by the checks, not counted as code: `results\.json`$/m);
  assert.match(p.untilDone().stdout, /\(reused: /);
  assert.equal(p.runs(), 1);
});
test('12 a log that another program writes all the time does not start the run again and again', () => {
  const p = project(1500);
  const w = spawn(process.execPath, ['-e', "setInterval(() => require('fs').appendFileSync('dev.log', 'x'), 40)"], { cwd: p.root, stdio: 'ignore' });
  try {
    assert.match(p.untilDone().stdout, /^test: npm test → pass$/m);
    assert.equal(p.runs(), 1);
  } finally { w.kill(); }
});
test('13 no program is started in a way that opens a window on Windows: the job has no console of its own', () => {
  const dir = dirname(IN_TURN);
  for (const f of ['in-turn', 'collect', 'red-in-base', 'run-record', 'run-tree', 'env-stubs', 'failures', 'test-lock', 'dispatch']) {
    const calls = readFileSync(join(dir, `${f}.mjs`), 'utf8').replace(/\r\n/g, '\n').split(/\b(?=(?:spawn|spawnSync|execFile|execFileSync|exec|execSync)\((?:process\.|'|file|cmd|systemExe))/).slice(1);
    for (const c of calls) assert.match(c.slice(0, 600).split(';\n')[0], /windowsHide: true|^exec\(/, `${f}.mjs: ${c.slice(0, 90)}`);
  }
  assert.match(readFileSync(IN_TURN, 'utf8'), /stdio: \['ignore', 'pipe', 'pipe'\], windowsHide: true/, 'windowsHide does nothing when stdout is a file');
});
