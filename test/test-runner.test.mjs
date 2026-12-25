// test/run.mjs on a small temporary repository (plan fast-tests, Task 4): counting by record, --fast, --all, CI, failures, the real ~/.claude.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { commitAll, gitStep, initRepo } from './git-copies.mjs';

const TEST = dirname(fileURLToPath(import.meta.url));
const dirs = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'ks-run-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const git = (cwd, ...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8' });
const okTest = (n) => `import test from 'node:test'; test('t${n}', () => {});\n`;

function repo(extra = {}) {
  const root = join(tmp(), 'r');
  mkdirSync(root);
  initRepo(root, '-b', 'main');
  gitStep(root, ['config', 'core.autocrlf', 'false']);
  const files = { 'docs/a.md': 'a\n' };
  for (const f of ['run.mjs', 'test-record.mjs', 'trace-reads.mjs', 'test-env.mjs', 'feedback-off.mjs', 'run-fast.mjs']) files[`test/${f}`] = readFileSync(join(TEST, f), 'utf8');
  const tests = { 'a.test.mjs': okTest('a'), 'b.test.mjs': okTest('b'), 'gate.test.mjs': okTest('gate'), ...extra }; // gate is in SLOW
  for (const [n, t] of Object.entries(tests)) files[`test/${n}`] = t;
  commitAll(root, files, 'init');
  return root;
}
const runner = (cwd, args = [], env = {}) => {
  const e = { ...process.env };
  delete e.SATTVA_TEST_RECORD; delete e.CI;
  Object.assign(e, env);
  const r = spawnSync(process.execPath, ['test/run.mjs', ...args], { cwd, env: e, encoding: 'utf8' });
  const lines = r.stdout.split('\n').filter((l) => l.startsWith('sattva tests:'));
  return { code: r.status, first: lines[0], last: lines[lines.length - 1], out: r.stdout, err: r.stderr };
};

test('first run runs everything and writes the record; the second counts everything and runs nothing (from a second worktree too)', () => {
  const root = repo();
  const a = runner(root);
  assert.equal(a.code, 0, a.out + a.err);
  assert.match(a.first, /^sattva tests: 3 files — 0 counted \(no record\), 3 to run$/);
  assert.match(a.last, /3 run \(3 tests\): pass · git processes \d+ · \d+ s$/);
  const b = runner(root);
  assert.equal(b.code, 0);
  assert.match(b.first, /^sattva tests: 3 files — 3 counted \(3 tests; records of [0-9a-f]{7} \d{4}-\d\d-\d\d\), 0 to run$/);
  assert.match(b.last, /0 run \(0 tests\): pass/);
  const wt = join(tmp(), 'wt');
  assert.equal(git(root, 'worktree', 'add', '-q', '--detach', wt).status, 0);
  const c = runner(wt);
  assert.match(c.last, /3 counted .* 0 run/);
  assert.equal(git(root, 'status', '--porcelain').stdout, '');
});

test('--fast, then no flag: the second run starts only the file outside the fast set', () => {
  const root = repo();
  const f = runner(root, ['--fast']);
  assert.match(f.first, /^sattva tests: 2 files — 0 counted \(no record\), 2 to run$/);
  const n = runner(root);
  assert.match(n.first, /^sattva tests: 3 files — 2 counted .*, 1 to run$/);
  assert.match(n.last, /, 1 run \(1 tests\): pass/);
});

test('a failing file: fail line and exit 1; the repeat runs only it; after the fix only it runs; --all and CI run everything', () => {
  const root = repo({ 'bad.test.mjs': `import test from 'node:test'; import assert from 'node:assert'; test('bad', () => assert.equal(1, 2));\n` });
  const a = runner(root);
  assert.equal(a.code, 1);
  assert.match(a.last, /fail \(1 files: bad\.test\.mjs\)/);
  const b = runner(root);
  assert.match(b.first, /4 files — 3 counted .*, 1 to run$/);
  assert.equal(b.code, 1);
  writeFileSync(join(root, 'test/bad.test.mjs'), okTest('bad'));
  const c = runner(root);
  assert.match(c.first, /, 1 to run$/);
  assert.equal(c.code, 0, c.out);
  const d = runner(root, ['--all']);
  assert.match(d.first, /4 files — 0 counted \(--all\), 4 to run$/);
  const e = runner(root, [], { CI: 'true' });
  assert.match(e.first, /0 counted \(CI\), 4 to run$/);
});

test('a test that reads the real ~/.claude fails the run with the `real ~/.claude` line', () => {
  const x = join(homedir(), '.claude', 'sattva-test-runner-probe-does-not-exist');
  const root = repo({ 'peek.test.mjs': `import test from 'node:test'; import fs from 'node:fs'; test('peek', () => { try { fs.readFileSync(${JSON.stringify(x)}); } catch {} });\n` });
  const r = runner(root);
  assert.equal(r.code, 1);
  assert.match(r.out, /sattva tests: real ~\/\.claude read by peek\.test\.mjs: .*sattva-test-runner-probe/);
  assert.match(r.last, /fail \(1 files: peek\.test\.mjs\)/);
});

test('a read document and a loaded module are traced: a change of one runs only the file that used it; a change of another file runs nobody', () => {
  const root = repo({
    'reader.test.mjs': `import test from 'node:test'; import fs from 'node:fs'; test('r', () => { fs.readFileSync('docs/a.md'); });\n`,
    'user.test.mjs': `import test from 'node:test'; import { x } from '../lib/x.mjs'; test('u', () => { if (!x) throw new Error('x'); });\n`,
    'child.test.mjs': `import test from 'node:test'; import { spawnSync } from 'node:child_process'; test('c', () => { spawnSync(process.execPath, ['lib/y.mjs']); });\n`,
    '../lib/x.mjs': 'export const x = 1;\n', '../lib/y.mjs': 'import "./x.mjs";\n',
  });
  assert.equal(runner(root).code, 0);
  writeFileSync(join(root, 'docs/other.md'), 'x\n');
  assert.match(runner(root).first, /6 counted .*, 0 to run$/);
  writeFileSync(join(root, 'docs/a.md'), 'changed\n');
  const r = runner(root);
  assert.match(r.first, /5 counted .*, 1 to run$/);
  assert.match(r.last, /1 run/);
  writeFileSync(join(root, 'lib/y.mjs'), '');
  assert.match(runner(root).first, /5 counted .*, 1 to run$/, 'a module of a node child');
  writeFileSync(join(root, 'lib/x.mjs'), 'export const x = 2;\n');
  assert.match(runner(root).first, /5 counted .*, 1 to run$/, 'y.mjs does not import x any more');
});

test('a runner started inside a test process (NODE_TEST_CONTEXT, a tracer already on) still runs the files and records the same', () => {
  const root = repo({ 'reader.test.mjs': `import test from 'node:test'; import fs from 'node:fs'; test('r', () => { fs.readFileSync('docs/a.md'); });\n` });
  const out = tmp();
  const r = runner(root, [], { NODE_TEST_CONTEXT: 'child-v8', SATTVA_TRACE_FILE: 'outer.test.mjs', SATTVA_TRACE_ROOT: TEST, SATTVA_TRACE_OUT: out, NODE_OPTIONS: `--import=${new URL('./trace-reads.mjs', import.meta.url).href}` });
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.last, /4 run \(4 tests\): pass/);
  assert.equal(existsSync(join(out, 'reader.test.mjs.jsonl')), false, 'nothing is written under another runner\'s names');
  assert.match(runner(root).first, /4 counted .*, 0 to run$/);
});

test('a file that deletes NODE_TEST_CONTEXT (it prints its own report) is counted as passed, and recorded with its own number of tests', () => {
  const root = repo({ 'ctx.test.mjs': `delete process.env.NODE_TEST_CONTEXT;\nconst { test } = await import('node:test'); test('c1', () => {}); test('c2', () => {}); test('c3', () => {});\n` });
  const a = runner(root);
  assert.equal(a.code, 0, a.out + a.err);
  assert.match(a.last, /4 run \(6 tests\): pass/);
  assert.match(runner(root).first, /4 counted \(6 tests; .*, 0 to run$/);
});

test('a run started by verify (collect sets SATTVA_TREE_SHELL for its wrapper) and a run by hand count each other', () => {
  const root = repo();
  assert.equal(runner(root, [], { SATTVA_TREE_SHELL: '1' }).code, 0);
  assert.match(runner(root).first, /3 counted .*, 0 to run$/);
  assert.match(runner(root, [], { SATTVA_TREE_SHELL: '1' }).first, /3 counted .*, 0 to run$/);
});

test('a test file or a read document changed while the run goes on is not recorded with the new content', () => {
  const root = repo({
    'self.test.mjs': `import test from 'node:test'; import fs from 'node:fs'; test('s', () => { fs.appendFileSync('test/self.test.mjs', '// edited during the run\\n'); });\n`,
    'docw.test.mjs': `import test from 'node:test'; import fs from 'node:fs'; test('d', () => { fs.readFileSync('docs/a.md'); fs.appendFileSync('docs/a.md', 'x\\n'); });\n`,
  });
  assert.equal(runner(root).code, 0);
  const b = runner(root);
  assert.match(b.first, /, 2 to run$/, 'both files run again: what they ran against is not what is on disk now');
});

test('--all keeps the other entries of the record', () => {
  const root = repo({ 'reader.test.mjs': `import test from 'node:test'; import fs from 'node:fs'; test('r', () => { fs.readFileSync('docs/a.md'); });\n` });
  assert.equal(runner(root).code, 0); // entry 1 of reader: docs/a.md = 'a'
  writeFileSync(join(root, 'docs/a.md'), 'b\n');
  assert.equal(runner(root).code, 0); // entry 2: 'b'
  assert.equal(runner(root, ['--all']).code, 0);
  writeFileSync(join(root, 'docs/a.md'), 'a\n');
  assert.match(runner(root).first, /4 counted .*, 0 to run$/, 'the entry of the other document survives --all');
});

test('a failing todo test does not fail its file (as with node --test)', () => {
  const root = repo({ 'todo.test.mjs': `import test from 'node:test'; test('later', { todo: true }, () => { throw new Error('not yet'); });\n` });
  const r = runner(root);
  assert.equal(r.code, 0, r.out);
  assert.match(r.last, /4 run .*: pass/);
});

test('a read document deleted during the run is not recorded as absent', () => {
  const root = repo({ 'gone.test.mjs': `import test from 'node:test'; import fs from 'node:fs'; test('g', () => { fs.readFileSync('docs/a.md'); fs.rmSync('docs/a.md'); });\n` });
  assert.equal(runner(root).code, 0);
  assert.match(runner(root).first, /, 1 to run$/, 'the file read a document that is gone now');
});

test('a colouring terminal changes no result: a test reads plain output of its children, and an own report is still counted', () => {
  const root = repo({
    'colour.test.mjs': `import test from 'node:test'; import assert from 'node:assert/strict'; import { spawnSync } from 'node:child_process'; test('c', () => assert.equal(spawnSync(process.execPath, ['-p', '1'], { encoding: 'utf8' }).stdout, '1\\n'));\n`,
    'ctx.test.mjs': `delete process.env.NODE_TEST_CONTEXT;\nprocess.env.FORCE_COLOR = '1';\nconst { test } = await import('node:test'); test('c1', () => {}); test('c2', () => {});\n`,
  });
  const a = runner(root, [], { FORCE_COLOR: '1' });
  assert.equal(a.code, 0, a.out + a.err);
  assert.match(a.last, /5 run \(6 tests\): pass/);
});
