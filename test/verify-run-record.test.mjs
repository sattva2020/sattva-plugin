// collect counts a run recorded by the script on the same content (plan verify-cost, Task 3).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { repo, put, commit, plan, PLAN, SCRIPT, roots } from './verify-collect-kit.mjs';
import { git } from '../skills/verify/scripts/collect.mjs';
import { codeKey, codeNow, runKey } from '../skills/verify/scripts/run-record.mjs';

after(() => { for (const d of roots) try { rmSync(d, { recursive: true, force: true }); } catch { /* Windows file locks */ } });

// a repository whose test script counts its runs in a file outside the repository
function project(exit = 0, more = '') {
  const root = repo();
  const out = mkdtempSync(join(tmpdir(), 'ks-rec-')); roots.push(out);
  const count = join(out, 'count').replace(/\\/g, '/');
  commit(root, { 'package.json': '{"scripts":{"test":"node t.cjs"}}', [PLAN]: plan(),
    't.cjs': `require('fs').appendFileSync(${JSON.stringify(count)}, 'x'); ${more} process.exit(${exit});\n` }, 'start');
  return { root, runs: () => (existsSync(count) ? readFileSync(count, 'utf8').length : 0),
    collect: (...a) => spawnSync(process.execPath, [SCRIPT, PLAN, ...a], { cwd: root, encoding: 'utf8' }),
    withEnv: (e) => spawnSync(process.execPath, [SCRIPT, PLAN, '--tests'], { cwd: root, encoding: 'utf8', env: { ...process.env, ...e } }).stdout };
}

test('1 a run made before the commit counts after it', () => {
  const p = project();
  put(p.root, { 'src/a.js': 'export const a = 1;\n' });
  const sha7 = git(p.root, 'rev-parse', 'HEAD').slice(0, 7);
  p.collect('--tests');
  commit(p.root, {}, 'feat: a');
  const out = p.collect().stdout;
  assert.match(out, /^test: npm test → pass \(reused: code unchanged since that run\)$/m);
  assert.match(out, new RegExp(`^ {4}counted: run of ${sha7}, \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d$`, 'm'));
  assert.match(out, /^test log: /m, 'the output of the counted run is still there');
  assert.equal(p.runs(), 1);
});
test('2 new content of an untracked file is a new run', () => {
  const p = project();
  put(p.root, { 'new.js': '1' }); p.collect('--tests');
  put(p.root, { 'new.js': '2' }); p.collect('--tests');
  assert.equal(p.runs(), 2);
});
test('3 a record older than 7 days is not used', () => {
  const p = project();
  p.collect('--tests');
  const f = resolve(p.root, git(p.root, 'rev-parse', '--git-path', 'sattva-checks.json'));
  const rec = JSON.parse(readFileSync(f, 'utf8'));
  assert.equal(rec.v, 2);
  for (const r of Object.values(rec.runs)) r.at = new Date(Date.now() - 8 * 24 * 3_600_000).toISOString();
  writeFileSync(f, JSON.stringify(rec));
  assert.doesNotMatch(p.collect('--tests').stdout, /reused/);
  assert.equal(p.runs(), 2);
});
test('4 another node version, a variable set since, a changed .env file: a new run each', () => {
  const { root } = project();
  const k = (o) => runKey(root, PLAN, { names: ['API_URL'], env: {}, ...o });
  const plain = k({});
  assert.notEqual(plain, k({ env: { API_URL: 'x' } }));
  assert.equal(k({ env: { API_URL: 'x' } }), k({ env: { API_URL: 'y' } }), 'the value itself is not part of the key');
  assert.notEqual(plain, k({ stubs: { API_URL: 'http://localhost:54321' } }));
  const v = Object.getOwnPropertyDescriptor(process, 'version');
  Object.defineProperty(process, 'version', { ...v, value: 'v1.0.0' });
  try { assert.notEqual(plain, k({})); } finally { Object.defineProperty(process, 'version', v); }
  put(root, { '.gitignore': '.env\n' });
  const before = k({});
  put(root, { '.env': 'A=1\n' });
  const one = k({});
  assert.notEqual(before, one);
  put(root, { '.env': 'A=12\n' });
  assert.notEqual(one, k({}));
});
test('5 --tests prints the checks only', () => {
  const r = project().collect('--tests');
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^test: npm test → pass$/m);
  assert.match(r.stdout, /^test log: /m);
  assert.doesNotMatch(r.stdout, /^(base|delta|judge|history):/m);
});
test('6 a failure without a proof is measured again', () => {
  const p = project(1);
  assert.match(p.collect('--tests').stdout, /^test: npm test → fail$/m);
  assert.match(p.collect('--tests').stdout, /^test: npm test → fail$/m);
  assert.equal(p.runs(), 2);
});
test('7 the key follows the content: an edit and its undo, a deletion, a file name with a space and letters of another script', () => {
  const { root } = project();
  put(root, { 'a b/файл.js': '1\n' });
  const one = codeKey(root, PLAN);
  put(root, { 'a b/файл.js': '2\n' });
  const two = codeKey(root, PLAN);
  assert.notEqual(one, two);
  commit(root, {}, 'feat: file');
  assert.equal(codeKey(root, PLAN), two);
  put(root, { 'a b/файл.js': '1\n' });
  assert.equal(codeKey(root, PLAN), one);
  rmSync(join(root, 'a b/файл.js'));
  assert.notEqual(codeKey(root, PLAN), two);
  put(root, { [PLAN]: plan() + 'note\n', 'docs/x/y.md': 'z' });
  const docs = codeKey(root, PLAN);
  put(root, { 'docs/x/y.md': 'zz' });
  assert.equal(codeKey(root, PLAN), docs, 'the task folder and docs/**/*.md are not code');
});
test('8 a run made with a variable the code reads is not counted without it, nor with another switch', () => {
  const p = project(0, 'if (!process.env.SKIP_SLOW) process.exitCode = 1;');
  p.withEnv({ SKIP_SLOW: '1' });
  assert.match(p.withEnv({ SKIP_SLOW: '1' }), /reused/);
  assert.doesNotMatch(p.withEnv({ SKIP_SLOW: '0' }), /reused/);
  assert.doesNotMatch(p.withEnv({}), /reused/);
  assert.equal(p.runs(), 3);
  p.withEnv({});
  assert.match(p.withEnv({ KS_NOT_IN_THE_CODE: '1' }), /reused/, 'a variable no file names changes nothing');
});
test('8b an .env file that git does not ignore is never opened: its names do not get into the key', () => {
  const { root } = project();
  put(root, { '.env': 'KS_ONLY_IN_ENV=secret\n' });
  const k = (env) => runKey(root, PLAN, { env });
  assert.equal(k({}), k({ KS_ONLY_IN_ENV: '1' }));
  assert.ok(!codeNow(root, PLAN).seen.has('.env'));
});
test('9 a data file the tests leave does not start a second run, its edit and new source do', () => {
  const p = project(0, "require('fs').writeFileSync('results.json', String(process.hrtime.bigint()));");
  p.collect('--tests'); p.collect('--tests');
  assert.equal(p.runs(), 1);
  put(p.root, { 'src.js': '1' }); p.collect('--tests'); p.collect('--tests');
  assert.equal(p.runs(), 2, 'the file of the run before is not a change either');
  put(p.root, { 'results.json': 'by hand' }); p.collect('--tests');
  assert.equal(p.runs(), 3);
  const q = project(0, "require('fs').writeFileSync('made.js', String(process.hrtime.bigint()));");
  q.collect('--tests'); q.collect('--tests');
  assert.equal(q.runs(), 2, 'new source may be an edit made during the run: doubt means a new run');
});
test('10 options of the runner are in the key with their value; an .env file in any folder is never opened', () => {
  const { root } = project();
  const k = (env) => runKey(root, PLAN, { env });
  assert.notEqual(k({ PYTEST_ADDOPTS: '-k a' }), k({ PYTEST_ADDOPTS: '-k b' }));
  put(root, { 'infra/.env': 'A=1\n', 'infra/.env.example': 'A=\n' });
  const { seen } = codeNow(root, PLAN);
  assert.ok(!seen.has('infra/.env') && seen.has('infra/.env.example'));
});
