// red-in-base: tests that were red before the task do not keep the judge away, and never give a PASS (plan verify-cost, Task 5).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirLink } from './dir-link.mjs';
import { repo, put, commit, taskPlan, vmd, PLAN, VERIFY, INTENT, SCRIPT, roots } from './verify-collect-kit.mjs';
import { findBase, git, wide } from '../skills/verify/scripts/collect.mjs';
import { failures, more, plain } from '../skills/verify/scripts/failures.mjs';

const RED = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'verify', 'scripts', 'red-in-base.mjs');
const tmp = mkdtempSync(join(tmpdir(), 'ks-red-')); roots.push(tmp);
after(() => { for (const d of roots) try { rmSync(d, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
const env = { ...process.env, SATTVA_TEST_LOCK_FILE: join(tmp, 'lock') };
for (const k of ['NODE_TEST_CONTEXT', 'SATTVA_TEST_LOCK_HELD', 'OTHER_TOKEN']) delete env[k];

const A = `import { test } from 'node:test';
import { msg } from '../src/msg.mjs';
test('one', () => { throw new Error(msg()); });
test('two', () => { throw new Error('boom two'); });
test('three', () => {});
`;
let n = 0;
// a repository whose test file is red before the task; `task`: the files the task changes
function project(task, { before = {}, a = A } = {}) {
  const root = repo();
  const count = join(tmp, `count${n++}`).replace(/\\/g, '/');
  commit(root, { 'package.json': '{"type":"module","scripts":{"test":"node count.mjs && node --test t/a.test.mjs"}}', '.gitignore': 'node_modules\n',
    'count.mjs': `import { appendFileSync } from 'node:fs'; appendFileSync(${JSON.stringify(count)}, 'x');\n`,
    'src/msg.mjs': "export const msg = () => 'boom one';\n", 't/a.test.mjs': a, [INTENT]: 'I-1 a\n', ...before }, 'start');
  commit(root, { [PLAN]: taskPlan() }, 'docs(plan)');
  commit(root, task, 'feat: task');
  const node = (...args) => spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', env });
  return { root, collect: () => node(SCRIPT, PLAN).stdout, fullRuns: () => readFileSync(count, 'utf8').length,
    prove: (...args) => { const r = node(RED, PLAN, ...(args.length ? args : ['--', 'node', '--test', 't/a.test.mjs'])); return r.stdout + r.stderr; } };
}

test('1 all red tests are red in base with the same error: the judge is called, PASS is capped', () => {
  const p = project({ 'src/b.js': '1' });
  const first = p.collect(), proof = p.prove(), second = p.collect();
  assert.match(first, /^verifier: not called — test failed$/m);
  assert.match(proof, /^red in base [0-9a-f]{7}: 2 of 2 red tests — same test, same error$/m);
  assert.match(second, /^test: npm test → unproven \(2 red tests, all red in base [0-9a-f]{7} with the same error; cause: red before this task\)$/m);
  assert.match(second, /^ {4}counted: run of [0-9a-f]{7}, /m);
  assert.match(second, /^cap: PASS-UNPROVEN — the full run is red for a reason outside this task$/m);
  assert.match(second, /^judge: /m);
  assert.doesNotMatch(second, /^verifier: not called/m);
  assert.ok(second.indexOf('cap: PASS-UNPROVEN') < second.indexOf('--- record only'), 'the verifier sees the cap');
  assert.equal(p.fullRuns(), 1, 'the second collect does not run the suite again');
});
test('2 the same test with another error is not a proof', () => {
  const p = project({ 'src/msg.mjs': "export const msg = () => 'broken by the task';\n" });
  p.collect();
  const proof = p.prove(), second = p.collect();
  assert.match(proof, /^not proven: 1 of 2 — /m);
  assert.match(second, /^verifier: not called — test failed$/m);
  assert.doesNotMatch(second, /^cap:/m);
});
test('3 a red test in a file this task changed is refused without a run', () => {
  const p = project({ 't/a.test.mjs': A + '// touched\n' });
  p.collect();
  assert.match(p.prove('--', 'node', 'no-such-file.mjs'), /^not proven: changed by this task — `t\/a\.test\.mjs`$/m);
});
test('4 the real node_modules survives the cleanup and no worktree is left', () => {
  const p = project({ 'src/b.js': '1' }, { a: A.replace("import { msg }", "import '../node_modules/dep/index.js';\nimport { msg }") });
  put(p.root, { 'node_modules/dep/index.js': 'module.exports = 1;\n', 'node_modules/dep/package.json': '{}' });
  p.collect();
  assert.match(p.prove(), /^red in base [0-9a-f]{7}: 2 of 2 /m, 'the run on base has the packages of the project');
  assert.equal(readFileSync(join(p.root, 'node_modules/dep/index.js'), 'utf8'), 'module.exports = 1;\n');
  assert.equal(git(p.root, 'worktree', 'list').split('\n').length, 1);
});
test('5 an unset variable named in the errors gives the environment cause', () => {
  const p = project({ 'src/b.js': '1' }, { before: { '.env.example': 'OTHER_TOKEN=\n', 'src/msg.mjs': "export const msg = () => 'OTHER_TOKEN is not set';\n" } });
  p.collect(); p.prove();
  assert.match(p.collect(), /cause: environment — OTHER_TOKEN\)$/m);
});
test('6 failures() reads the known runners, an unknown text gives nothing', () => {
  assert.deepEqual(failures('\x1b[31m FAIL \x1b[39m a.test.ts > s > one\n FAIL  a.test.ts > s > two\nError: no key 42\n'),
    [{ name: 'a.test.ts > s > one', error: 'Error: no key 42' }, { name: 'a.test.ts > s > two', error: 'Error: no key 42' }]);
  assert.deepEqual(failures('  ● s › one\n\n    Error: boom\n'), [{ name: 's › one', error: 'Error: boom' }]);
  assert.deepEqual(failures('FAIL src/a.test.js (5.1 s)\n  ● s › one\n\n    Error: boom\n'), [{ name: 'src/a.test.js › s › one', error: 'Error: boom' }]);
  assert.deepEqual(failures('✖ one (3.1ms)\n  Error: boom\n'), [{ name: 'one', error: 'Error: boom' }]);
  assert.deepEqual(failures('FAILED t/a.py::test_x - ValueError: boom\n'), [{ name: 't/a.py::test_x', error: 'ValueError: boom' }]);
  assert.deepEqual(failures('--- FAIL: TestX (0.00s)\n    a_test.go:9: boom\n'), [{ name: 'TestX', error: 'a_test.go:#: boom' }]);
  assert.deepEqual(failures('--- FAIL: TestX (0.00s)\n    a_test.go:9: boom\nFAIL\nFAIL\texample.com/m/a\t0.1s\n--- FAIL: TestX (0.00s)\n    a_test.go:9: boom\nFAIL\nFAIL\texample.com/m/b\t0.1s\n').map((f) => f.name),
    ['example.com/m/a TestX', 'example.com/m/b TestX'], 'the same name in two Go packages is two tests');
  assert.deepEqual(failures('not ok 1 - one\n  ---\n  location: "/r/t/a.mjs:3:1"\n  error: \'boom\'\n  ...\nok 2 - two\n'), [{ name: '/r/t/a.mjs:3:1 > one', error: 'boom' }]);
  assert.deepEqual(failures('something broke\n'), []);
  assert.notEqual(...["'a' !== 'b'", "'a' !== 'c'"].map((d) => failures(`✖ one (1ms)\n  AssertionError: Expected values to be strictly equal:\n\n  ${d}\n\n      at x\n`)[0].error), 'a first line that says nothing is not the error');
  assert.equal(plain('at C:\\r\\a.js and C:/r/b.js', 'C:\\r'), 'at a.js and b.js');
});
test('7 test-backed rows are judged again while the run is unproven', () => {
  const p = project({ 'src/b.js': '1' });
  const base = findBase(p.root, PLAN).base;
  commit(p.root, { [VERIFY]: vmd(base, '- Task 1 — ok — t/a.test.mjs passes\n- Task 2 — ok — the call is there\n') }, 'docs: verify 1');
  commit(p.root, { 'src/other.js': '1' }, 'fix: other');
  p.collect(); p.prove();
  const second = p.collect();
  assert.match(second, /^judge: .*\bTask 1\b/m);
  assert.doesNotMatch(second, /^carried: Task 1 /m);
  assert.match(second, /^carried: Task 2 /m);
});
test('8 without a recorded red run, with an unreadable output or a wrong call nothing is proven', () => {
  const p = project({ 'src/b.js': '1' });
  assert.match(p.prove(), /^not proven: no red test run is recorded for this code/m);
  assert.match(p.prove('node', '--test'), /^usage: /m);
  const q = project({ 'src/b.js': '1' }, { before: { 'count.mjs': "console.log('something broke'); process.exit(1);\n" } });
  q.collect();
  assert.match(q.prove(), /^not proven: the red tests cannot be read from the output/m);
});
test('9 a workspace package is taken from base, not from the code of the task', () => {
  const a = `import { test } from 'node:test';\nimport { v } from 'shared';\ntest('one', () => { throw new Error('v is ' + v); });\n`;
  const p = project({ 'shared/index.mjs': "export const v = 'new';\n" }, { a, before: { 'shared/index.mjs': "export const v = 'old';\n",
    'shared/package.json': '{"name":"shared","type":"module","main":"index.mjs"}' } });
  mkdirSync(join(p.root, 'node_modules'));
  dirLink(join(p.root, 'shared'), join(p.root, 'node_modules', 'shared'));
  put(p.root, { 'node_modules/dep/index.js': '1' });
  p.collect();
  assert.match(p.prove(), /^not proven: 1 of 1 — /m, 'base throws "v is old", the task "v is new"');
  assert.ok(existsSync(join(p.root, 'shared/index.mjs')) && existsSync(join(p.root, 'node_modules/dep/index.js')));
  assert.equal(git(p.root, 'worktree', 'list').split('\n').length, 1);
});
const dep = (v) => ({ 'node_modules/dep/index.js': `module.exports = ${v};\n`, 'node_modules/dep/package.json': '{}' });
test('10 a task that changes the installed packages gets no proof: base would run with the new ones', () => {
  const pkg = (v, more = '') => `{"type":"module",${more}"scripts":{"test":"node --test t/a.test.mjs"},"dependencies":{"dep":"${v}"}}`;
  const p = project({ 'package.json': pkg(2) }, { before: { 'package.json': pkg(1) } });
  put(p.root, dep(2)); p.collect();
  assert.match(p.prove(), /^not proven: this task changes the installed packages — `package\.json`$/m);
  const q = project({ 'package.json': pkg(1, '"description":"x",') }, { before: { 'package.json': pkg(1) } });
  put(q.root, dep(1)); q.collect();
  assert.match(q.prove(), /^red in base /m, 'another edit of package.json is no obstacle');
  const l = project({ 'package-lock.json': '{"a":2}' }, { before: { 'package-lock.json': '{"a":1}' } });
  l.collect();
  assert.match(l.prove(), /^not proven: this task changes the installed packages — `package-lock\.json`$/m);
});
test('11 a Python package installed from the folder of the project gets no proof', () => {
  const p = project({ 'src/b.js': '1' });
  put(p.root, { '.venv/Lib/site-packages/__editable__.app.pth': join(p.root, 'src') + '\n', '.gitignore': 'node_modules\n.venv\n' });
  p.collect();
  assert.match(p.prove(), /^not proven: .*\.venv.* leads to the code of this task$/m);
  const q = project({ 'src/b.js': '1' }, { before: { 'backend/pyproject.toml': '[project]\n', '.gitignore': 'node_modules\n.venv\n' } });
  put(q.root, { 'backend/.venv/lib/python3.12/site-packages/app.pth': join(q.root, 'backend', 'src') + '\n' });
  q.collect();
  assert.match(q.prove(), /^not proven: .*backend\/\.venv.* leads to the code of this task$/m);
});
test('12 a command that names the folder of the project is refused', () => {
  const p = project({ 'src/b.js': '1' });
  p.collect();
  for (const f of [p.root, p.root.replace(/\\/g, '/')]) assert.match(p.prove('--', 'npm', '--prefix', f, 'test'), /^not proven: the command names the folder of the project/m);
});
test('13 an old red test does not cover a new one with the same name', () => {
  const a = `import { test, describe } from 'node:test';\nimport { msg } from '../src/msg.mjs';
describe('old', () => { test('same', () => { throw new Error('boom'); }); });
describe('new', () => { test('same', () => { if (msg() !== 'boom one') throw new Error('boom'); }); });\n`;
  const p = project({ 'src/msg.mjs': "export const msg = () => 'x';\n" }, { a });
  p.collect();
  assert.match(p.prove(), /^not proven: 1 of 2 — /m);
});
test('14 a suite that is red for more than the tests that can be read gets no proof', () => {
  const one = ' FAIL  a.test.ts > one\nError: x\n';
  const why = (t) => more(t, failures(t));
  for (const t of [`${one}\n Tests  1 failed | 3 passed (4)\n`, '✖ failing tests:\n\ntest at t/a.mjs:1:1\n✖ one (1ms)\n  Error: x\nℹ fail 1\n',
    'FAILED t/a.py::test_x - ValueError: boom\n=== 1 failed, 2 passed in 0.10s ===\n']) assert.equal(why(t), '', t);
  for (const t of [`${one}\n Tests  2 failed | 3 passed (5)\n`, `${one}\n  1 failing\n`, `${one}\n⎯⎯ Unhandled Errors ⎯⎯\n`, `${one}\nsrc/a.ts(1,2): error TS2322: no\n`,
    `${one}\nERROR: Coverage for lines (50%) does not meet global threshold (80%)\n`, `${one}\nJest: "global" coverage threshold for lines (80%) not met: 50%\n`,
    'FAILED t/a.py::test_x - ValueError: boom\n=== 1 failed, 1 error in 0.10s ===\n', '--- FAIL: TestX (0.00s)\n    a_test.go:9: boom\nFAIL\tm/a\t0.1s\nFAIL\tm/b [build failed]\n']) assert.notEqual(why(t), '', t);
  for (const t of [`${one}\ntest result: FAILED. 1 passed; 1 failed\n`, `${one}\nTests: 3, Assertions: 3, Failures: 1.\n`, `${one}\n3 examples, 1 failure\n`]) assert.notEqual(why(t), '', t);
  for (const t of [`${one}\nUnhandled Error in job 7, retried\n`, `${one}\n2 failed, 3 imported\n`]) assert.equal(why(t), '', `a line of a log: ${t}`);
  const p = project({ 'src/b.js': '1' }, { before: { 'count.mjs': "console.log('  1 failing');\n" } });
  p.collect();
  assert.match(p.prove(), /^not proven: the run is red for more than these tests — /m);
});
test('15 numbers and the lines after the first one are part of the error; times, ports and places are not', () => {
  const err = (e) => failures(`  ● s › one\n\n    ${e}\n\n      at Object.<anonymous> (a.js:1:2)\n`)[0].error;
  assert.notEqual(err('Error: got 404'), err('Error: got 500'));
  assert.notEqual(...['1', '2'].map((n) => err(`expect(received).toBe(expected) // Object.is equality\n\n    Expected: 1\n    Received: ${n}`)));
  assert.equal(err('Error: connect ECONNREFUSED 127.0.0.1:5011 after 12ms'), err('Error: connect ECONNREFUSED 127.0.0.1:6022 after 7ms'));
  assert.notEqual(err('Error: {"status":404}'), err('Error: {"status":500}'));
  assert.notEqual(err("AssertionError: expected '5s' to be '9s'"), err("AssertionError: expected '7s' to be '9s'"));
  assert.deepEqual(failures('FAILED t/a.py::test_x - AssertionError: assert {...\n')[0].error, '', 'a cut error is not an error that was read');
});
test('16 the report names the tests that were red before the task', () => {
  const p = project({ 'src/b.js': '1' });
  p.collect(); p.prove();
  assert.match(p.collect(), /^red before this task: `t\/a\.test\.mjs:3:1 > one`; `t\/a\.test\.mjs:4:1 > two`$/m);
});
test('17 a red subtest of node: its parent, which the runner counts too, is no obstacle', () => {
  const a = `import { test } from 'node:test';\ntest('parent', async (t) => { await t.test('child', () => { throw new Error('boom'); }); });\n`;
  const p = project({ 'src/b.js': '1' }, { a });
  p.collect();
  assert.match(p.prove(), /^red in base [0-9a-f]{7}: 1 of 1 /m);
});
test('18 pytest gets a wide terminal: it would cut the errors at 80 columns', () => {
  assert.equal(wide(['pytest']).COLUMNS, '2000');
  assert.equal(wide(['python', '-m', 'pytest', 'a.py']).COLUMNS, '2000');
  assert.deepEqual(wide(['npm', 'test']), {});
});
