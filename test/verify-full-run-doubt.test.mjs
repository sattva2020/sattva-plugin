// Bugs of `full run — once`: the task's own commit taken for "the code before the task", and a test no runner takes by its path that
// never let the judge be called (docs/sattva/2026-12-16-minimal-tests/verify.md, run 1); a missing green full run answered with
// `nothing to judge` (run 3). No test suite is started here.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { repo, commit, plan, PLAN, VERIFY, vmd, roots } from './verify-collect-kit.mjs';
import { collect, delta, git } from '../skills/verify/scripts/collect.mjs';
import { proofBase } from '../skills/verify/scripts/full-run.mjs';

after(() => { for (const d of roots) try { rmSync(d, { recursive: true, force: true }); } catch { /* Windows file locks */ } });

const ONCE = 'Settings: tests — tdd · commits — task · full run — once';
const src = (name, value) => ({ [`src/${name}.mjs`]: `export const ${name} = () => ${value};\n` });
const root = repo();
commit(root, src('a', 0), 'start');
git(root, 'checkout', '-q', '-b', 'task');
const base = commit(root, { [PLAN]: plan(ONCE) }, 'docs(plan)');
const red = commit(root, src('a', 7), 'feat: a, red');

test('1 work on `main` itself: the code before the task is the base of the plan, never its own commit', () => {
  git(root, 'checkout', '-q', '-B', 'task', red);
  git(root, 'branch', '-f', 'main', red);
  assert.equal(proofBase(root, base), base, 'a branch that is already inside main');
  git(root, 'checkout', '-q', 'main');
  assert.equal(proofBase(root, base), base, 'main itself');
  git(root, 'checkout', '-q', 'task');
  commit(root, src('help', 4), 'feat: more');
  assert.equal(proofBase(root, base), base, 'an earlier commit of the task is in main');
  git(root, 'branch', '-f', 'main', `${base}^`);
});

test('2 tests no runner takes by their path wait for the full run, and the judge is called', () => {
  const r = repo();
  commit(r, { 'pytest.ini': '[pytest]\n' }, 'start');
  commit(r, { [PLAN]: plan(ONCE) }, 'docs(plan)');
  commit(r, { 'src/main/java/Pay.java': 'class Pay {}\n', 'src/test/java/PayTest.java': 'class PayTest {}\n', 'tests/conftest.py': 'X = 1\n' }, 'feat: pay');
  const out = collect(r, PLAN);
  assert.match(out, /^touched: 2 test files → not run \(cannot be run separately, they wait for the full run: `src\/test\/java\/PayTest\.java`, `tests\/conftest\.py`\)/m);
  assert.match(out, /^judge: all rows/m);
});

// verify.md run 3 (6c74377), Task 2 and Task 4: every row `ok`, no green full run, then `main` merged or a stray file gone — the next
// verify answered `nothing to judge` and never made the full run
test('3 a missing green full run is made by the next verify, whatever the reason; `nothing to judge` only after a green one', () => {
  const ok = '- Task 1 — ok — src/a.mjs:1 does it\n- Task 2 — ok — src/b.mjs:1 checks it\n';
  const ONLY = /^verifier: not called — only the full run is left$/m;
  const NOT_RUN = '- full run: npm test → not run (timeout after 600 s)\n';
  // judged: the judge must be called — no `verifier: not called` line at all
  const cases = [
    ['`not run`, `main` merged without overlap', NOT_RUN, ok, { 'src/c.mjs': 'export const c = 1;\n' }, ONLY],
    ['`unproven`, a fixed `main` merged', '- full run: npm test → unproven (red in `main` too: `test/c.test.mjs`)\n', ok, { 'src/c.mjs': 'export const c = 2;\n' }, ONLY],
    ['`pass (not recorded: …)`, the stray file removed', '- full run: npm test → pass (not recorded: untracked source `src/x.mjs`)\n', ok, null, ONLY],
    ['`main` brought `CLAUDE.md`', NOT_RUN, ok, { 'CLAUDE.md': '# rules\n' }, /^rules scope: all task files — rule files changed: `CLAUDE\.md`$/m, 'judged'],
    ['`main` brought a task file no row names', NOT_RUN, ok, { 'src/d.mjs': 'export const d = 1;\n' }, /^judge: none$/m, 'judged'],
    ['`pass` and a BLOCKED row', '- full run: npm test → pass\n', ok.replace('ok — src/b.mjs:1 checks it', 'BLOCKED — the owner decides'), null, /^verifier: not called — nothing to judge since [0-9a-f]{7}; waiting for you: Task 2$/m],
  ];
  const wrong = [];
  for (const [name, full, report, fromMain, want, judged] of cases) {
    const r = repo();
    commit(r, { 'README.md': 'x\n', ...src('a', 0), ...src('b', 0) }, 'start');
    git(r, 'checkout', '-q', '-b', 'task');
    const b = commit(r, { [PLAN]: plan(ONCE) }, 'docs(plan)');
    commit(r, src('a', 1), 'feat: a');
    commit(r, { [VERIFY]: vmd(b, report, { checks: full, verdict: 'PASS-UNPROVEN' }) }, 'docs(verify): run 1');
    if (fromMain) {
      git(r, 'checkout', '-q', 'main');
      commit(r, fromMain, 'main moves on');
      git(r, 'checkout', '-q', 'task');
      git(r, '-c', 'user.name=t', '-c', 'user.email=t@t', 'merge', '-q', '--no-ff', '--no-edit', 'main');
    }
    const out = delta(r, PLAN, b, { files: ['src/a.mjs', 'src/d.mjs', PLAN], once: true }).join('\n');
    const stopped = judged && /^verifier: not called/m.test(out);
    if (!want.test(out) || stopped) wrong.push(`${name}: ${out.split('\n').slice(0, 4).join(' | ')}`);
  }
  assert.deepEqual(wrong, []);
});
