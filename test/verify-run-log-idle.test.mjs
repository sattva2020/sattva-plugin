// collect keeps the whole output of a check in files and stops only a run that went silent (plan verify-cost, Task 2).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { repo, commit, plan, PLAN, SCRIPT, roots } from './verify-collect-kit.mjs';

after(() => { for (const d of roots) try { rmSync(d, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'ks-log-')); roots.push(d); return d; };

let root;
// a repository whose `npm test` is `node t.js`; → the output of collect, run as its own process
function collectWith(js, env = {}) {
  root = repo();
  commit(root, { 'package.json': '{"scripts":{"test":"node t.js"}}', 't.js': js, [PLAN]: plan() }, 'start');
  return spawnSync(process.execPath, [SCRIPT, PLAN], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).stdout;
}
// on a loaded machine the start of npm and node alone takes many seconds, so no test here may need them to print in time
const IDLE = { SATTVA_CHECK_IDLE_MS: '1500', SATTVA_CHECK_TIMEOUT_MS: '120000' };

test('1 a silent run is cut by the idle limit and says how far it got', () => {
  const out = collectWith("console.log('file 1 ok'); console.log('file 2 ok'); setInterval(() => {}, 1000);", IDLE);
  assert.match(out, /^test: npm test → not run \(no output for 1\.5 s — raise SATTVA_CHECK_IDLE_MS\)$/m);
  const [, o, e] = out.match(/^test log: `(.+\.out)`, `(.+\.err)`$/m);
  const printed = [o, e].map((f) => readFileSync(resolve(root, f), 'utf8').split(/\r?\n/).filter((l) => l.trim()));
  if (!printed.flat().length) return assert.doesNotMatch(out, /^ {4}got to:/m); // cut before npm printed anything
  const [, n, last] = out.match(/^ {4}got to: \d+ s, (\d+) lines of output; last: `(.+)`$/m);
  // the report is a snapshot: on a loaded machine the dying run may still add lines to its log after it was read
  assert.ok(Number(n) >= 1 && Number(n) <= printed.flat().length, `${n} of ${printed.flat().length}`);
  assert.ok(printed.flat().some((l) => l.trim() === last), last);
});
test('2 a run that keeps printing outlives the idle limit', async () => {
  // this process writes the lines into the log of the wrapper: it already runs, so there is no start to wait for
  const log = join(tmp(), 'test');
  const env = { ...process.env, SATTVA_TREE_LOG: log, SATTVA_TREE_IDLE_MS: '3000' };
  const run = spawn(process.execPath, [join(dirname(SCRIPT), 'run-tree.mjs'), '120000', process.execPath, '-e', 'setTimeout(() => {}, 6500)'], { env, stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  run.stderr.on('data', (d) => { err += d; });
  const ticks = setInterval(() => appendFileSync(`${log}.out`, 'tick\n'), 200);
  const code = await new Promise((r) => run.on('close', r));
  clearInterval(ticks);
  assert.equal(code, 0, err);
  assert.doesNotMatch(err, /idle|timeout/);
});
test('3 the whole output stays readable, the report names the files', () => {
  const out = collectWith("for (let i = 0; i < 500; i++) console.log('line', i); console.error('warn');");
  const [, o, e] = out.match(/^test log: `(.+\.out)`, `(.+\.err)`$/m);
  assert.match(readFileSync(resolve(root, o), 'utf8'), /^line 0\r?\n[\s\S]*line 499\r?\n$/m);
  assert.match(readFileSync(resolve(root, e), 'utf8'), /warn/);
});
test('4 defaults: 60 min in total, 10 min of silence', () => {
  const src = readFileSync(SCRIPT, 'utf8');
  assert.match(src, /SATTVA_CHECK_TIMEOUT_MS\) \|\| 3_600_000/);
  assert.match(src, /SATTVA_CHECK_IDLE_MS\) \|\| 600_000/);
});
test('5 nobody waits: the run ends itself when the beat file is old', () => {
  const beat = join(tmp(), 'beat'); writeFileSync(beat, ''); utimesSync(beat, new Date(Date.now() - 10_000), new Date(Date.now() - 10_000));
  const out = collectWith('setInterval(() => {}, 1000);', { SATTVA_TREE_BEAT: beat, SATTVA_TREE_ORPHAN_MS: '1000', SATTVA_CHECK_TIMEOUT_MS: '15000' });
  assert.match(out, /^test: npm test → not run \(nobody waited for this run\)$/m);
});
test('6 a run that was not started names no log of an earlier run', () => {
  collectWith("console.log('old');");
  commit(root, { [PLAN]: plan('Settings: tests — no') }, 'docs: no tests');
  const out = spawnSync(process.execPath, [SCRIPT, PLAN], { cwd: root, encoding: 'utf8' }).stdout;
  assert.match(out, /^test: not run \(Settings tests — no\)$/m);
  assert.doesNotMatch(out, /^test log:/m);
});
