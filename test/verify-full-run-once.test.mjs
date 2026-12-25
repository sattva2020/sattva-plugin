// One full run per task (`full run — once` in Settings): a false "counted" would open the push to code nobody tested, so the four tests
// stand on exactly that (docs/sattva/2026-12-16-minimal-tests/plan.md, Task 2). The whole order is shown by demo.mjs of that folder.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { repo, put, commit, line, plan, PLAN, SCRIPT, roots } from './verify-collect-kit.mjs';
import { git } from '../skills/verify/scripts/collect.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'ks-once-')); roots.push(tmp);
after(() => { for (const d of roots) try { rmSync(d, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
const env = { ...process.env, SATTVA_TEST_LOCK_FILE: join(tmp, 'lock') };
for (const k of ['NODE_TEST_CONTEXT', 'SATTVA_TEST_LOCK_HELD']) delete env[k];

const ONCE = 'Settings: tests — tdd · commits — task · full run — once';
const TEST = "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { a } from '../src/a.mjs';\ntest('a is two', () => assert.equal(a(), 2));\n";
let n = 0;
// `main` and a task branch in a linked worktree; every `npm test` adds a letter to a file outside the repository and hangs while `hang` exists
function project({ a = 2, settings = ONCE, start = {}, task = {} } = {}) {
  const main = repo(), wt = join(tmp, `wt${n}`), count = join(tmp, `count${n}`), hang = join(tmp, `hang${n++}`);
  commit(main, { 'package.json': '{"type":"module","scripts":{"test":"node count.mjs && node --test"}}', 'src/a.mjs': 'export const a = () => 0;\n',
    'count.mjs': `import { appendFileSync, existsSync } from 'node:fs';\nappendFileSync(${JSON.stringify(count)}, 'x');\nif (existsSync(${JSON.stringify(hang)})) setTimeout(() => {}, 600_000);\n`, ...start }, 'start');
  git(main, 'worktree', 'add', '-q', '-b', 'task', wt);
  commit(wt, { [PLAN]: plan(settings) }, 'docs(plan)');
  commit(wt, { 'src/a.mjs': `export const a = () => ${a};\n`, 'test/a.test.mjs': TEST, ...task }, 'feat: a');
  const call = (cwd, args, more = {}) => { const r = spawnSync(process.execPath, [SCRIPT, PLAN, ...args], { cwd, encoding: 'utf8', env: { ...env, ...more } }); return r.stdout + r.stderr; };
  return { main, wt, hang, runs: () => (existsSync(count) ? readFileSync(count, 'utf8').length : 0),
    full: (cwd = wt, more) => { const out = call(cwd, ['--tests'], more); return line(out, /^full run: /) || out; },
    touched: (...args) => call(wt, ['--touched', ...args]),
    merge: () => git(main, '-c', 'user.name=t', '-c', 'user.email=t@t', 'merge', '-q', '--no-ff', '-m', 'merge', 'task') };
}

test('1 a full run made in the worktree is counted in the main folder after the merge of the same code', () => {
  const p = project();
  p.full();
  p.merge();
  assert.match(p.full(p.main), /^full run: npm test → pass \(counted: full run of [0-9a-f]{7}, \d{4}-\d\d-\d\d \d\d:\d\d — same code\)$/);
  assert.equal(p.runs(), 1);
});

test('2 one file differs in the main folder: the full run is made again', () => {
  const p = project();
  p.full();
  p.merge();
  commit(p.main, { 'src/b.mjs': 'export const b = 1;\n' }, 'feat: b of another task');
  assert.match(p.full(p.main), /^full run: npm test → pass$/);
  assert.equal(p.runs(), 2);
});

test('3 a red full run is never turned into a pass by asking again: only a real green run is a pass, and its line names the red one', () => {
  const red = join(tmp, 'red');
  // green alone, red in the whole suite: an order of tests, a shared port
  const p = project({ task: { 'test/z.test.mjs': `import { test } from 'node:test';\nimport { existsSync } from 'node:fs';\ntest('z', () => { if (existsSync(${JSON.stringify(red)})) throw new Error('busy'); });\n` } });
  assert.match(p.touched('--', 'node', '--test', 'test/a.test.mjs', 'test/z.test.mjs'), /^touched: .* → pass/m);
  writeFileSync(red, '');
  for (const runs of [1, 2]) {
    assert.match(p.full(), /^full run: npm test → fail/, `--tests, ${runs}`);
    assert.equal(p.runs(), runs);
  }
  rmSync(red);
  assert.match(p.full(), /^full run: npm test → pass \(run anew: an earlier full run on this code was red\)$/);
  assert.equal(p.runs(), 3);
});

test('4 nothing is counted from a run that did not end, from untracked source, or from parts of which one did not end', () => {
  const p = project();
  writeFileSync(p.hang, '');
  assert.match(p.full(p.wt, { SATTVA_CHECK_TIMEOUT_MS: '4000' }), /^full run: npm test → not run \(timeout after 4 s/);
  rmSync(p.hang);
  assert.match(p.full(), /^full run: npm test → pass$/, 'the run that did not end stands for nothing');

  const u = project();
  put(u.wt, { 'src/new.mjs': 'export const n = 1;\n' });
  for (let i = 1; i <= 2; i++) assert.match(u.full(), /^full run: npm test → pass \(not recorded: untracked source `src\/new\.mjs`\)$/, `run ${i}`);
  assert.equal(u.runs(), 2);

  const part = { 'back/package.json': '{"type":"module"}', 'back/src/a.mjs': 'export const a = () => 1;\n', 'back/test/a.test.mjs': TEST, 'front/index.mjs': '' };
  const q = project({ settings: `${ONCE} (\`back: node --test\`; \`front: no-such-tool-here\`)`, task: part });
  assert.match(q.full(), /^full run: back: node --test; front: no-such-tool-here → fail/);
  commit(q.wt, { 'back/src/a.mjs': 'export const a = () => 2;\n' }, 'fix: a');
  q.touched('--in', 'back', '--', 'node', '--test', 'test/a.test.mjs');
  q.touched('--', 'node', '--test', 'test/a.test.mjs');
  assert.match(q.full(), /^full run: .* → not run \(front: no-such-tool-here not found\)/, 'the red part is green now, the other one never ended');
});
