// Class: the ceiling (0.9.31, was the trend menu) read from the post-commit `--history` output, where the FAIL just committed is already counted.
// 0.9.31 I-7 (replaces 0.9.26 I-10 / 0.9.29 I-8): `ceiling: reached` from the third judged FAIL, read by Step 6
// `trend()` after the commit (this run included, so `>= 3`); Step 1 `history()` prints no menu line.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { delta, findBase, git, history, trend } from '../skills/verify/scripts/collect.mjs';
import { commitAll as commit, initRepo } from './git-copies.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PLAN = 'docs/sattva/2026-10-18-x/plan.md';
const VERIFY = 'docs/sattva/2026-10-18-x/verify.md';
const roots = [];
after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });

const vmd = (base, report, verdict = 'FAIL') =>
  `# Verify: x\nDate: 2026-11-01 · Base: ${base.slice(0, 7)} · Verdict: ${verdict}\n\n## Checks\n- base: ${base.slice(0, 7)}\n\n## Carried\n\n## Report\nSattva verify: ${PLAN} · base ${base.slice(0, 7)}\n${report}\n\n## Verdict\n${verdict}\n`;

function fails(n) {
  const root = mkdtempSync(join(tmpdir(), 'ks-trend-'));
  roots.push(root);
  initRepo(root, '-b', 'main');
  commit(root, { 'README.md': 'x' }, 'start');
  commit(root, { [PLAN]: '# Plan: x\n\nLevel: M · Mode: feature · Status: implementing\nSettings: tests — yes\n\n## Tasks\n- [ ] 1. a — files: src/a.js\n' }, 'docs(plan)');
  commit(root, { 'src/a.js': '1' }, 'feat: a');
  const base = findBase(root, PLAN).base;
  for (let i = 1; i <= n; i++) commit(root, { [VERIFY]: vmd(base, `- Task 1 — wrong — a${i}. Repro: x\n`) }, `verify ${i}`);
  return root;
}
const hasCeiling = (lines) => lines.some((l) => /^ceiling: reached — \d+ judged FAIL runs$/.test(l));

test('class: ceiling: reached comes on the third judged FAIL', () => {
  // 0.9.31 (I-7, intent D9): the ceiling replaces the trend menu. After the Step 5 commit of FAIL k, trend() sees k
  // judged FAIL runs; history() (Step 1) prints no menu line at all — the stop there is collect's `verifier: not called`.
  assert.ok(!hasCeiling(trend(fails(1), PLAN)), 'FAIL 1: no ceiling');
  assert.ok(!hasCeiling(trend(fails(2), PLAN)), 'FAIL 2: no ceiling');
  assert.ok(trend(fails(3), PLAN).includes('ceiling: reached — 3 judged FAIL runs'), 'FAIL 3: the ceiling');
  for (const n of [1, 2, 3]) assert.ok(!history(fails(n), PLAN).some((l) => /menu|ceiling/.test(l)), `history after ${n}: no menu line`);
});

test('defect 609dc59: a commit that only adds lines to ## Checks is not a run', () => {
  // 18.12: agent-mode's verify.md got `refs:` and `open:` lines in a later commit — history counted it as one more
  // FAIL and brought the ceiling a run early.
  const root = fails(2);
  const base = findBase(root, PLAN).base;
  const text = vmd(base, '- Task 1 — wrong — a2. Repro: x\n').replace('## Carried', 'refs: 3 places\nopen: Task 1 — checked by hand\n\n## Carried');
  commit(root, { [VERIFY]: text }, 'docs(verify): refs and open lines');
  assert.match(history(root, PLAN)[0], /^history: 2 runs · FAIL 2/);
  assert.ok(!hasCeiling(trend(root, PLAN)), 'two FAIL runs: no ceiling');
});

test('class: every text that reads the ceiling says the third judged FAIL', () => {
  const read = (f) => readFileSync(join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
  assert.match(read('skills/verify/references/LOOP.md'), /## The ceiling — `ceiling: reached`\n\nFrom the third judged FAIL run/);
  assert.match(read('skills/verify/references/CHECKS.md'), /`ceiling: reached — <f> judged FAIL runs` — [^\n]*(\n[^\n-][^\n]*)*third judged FAIL/);
  const all = read('skills/verify/references/LOOP.md') + read('skills/verify/SKILL.md') + read('skills/verify/references/CHECKS.md');
  assert.doesNotMatch(all, /second FAIL|trend menu: on this FAIL/);
});

// verify-loop-stall I-1: two judged FAIL runs that do not converge stop like the ceiling; the defect is the third round with no progress
// (3.9 verify runs a plan). The table of the plan's Design §1, one row per case.
test('stall: two judged FAIL runs that do not converge stop like the ceiling (verify-loop-stall I-1)', () => {
  const STOP = (base) => `# Verify: x\nDate: 2026-11-01 · Base: ${base.slice(0, 7)} · Verdict: FAIL\n\n## Checks\n- base: ${base.slice(0, 7)}\n- build: npm run build → fail\n\n## Carried\n\n## Report\nnot judged — build failed\n\n## Verdict\nFAIL — build failed\n`;
  const chain = (items) => {
    const root = fails(0);
    const base = findBase(root, PLAN).base;
    items.forEach((it, i) => commit(root, { [VERIFY]: typeof it === 'function' ? it(base) : vmd(base, it[0], it[1]) }, `verify ${i + 1}`));
    return { root, base };
  };
  const first = (s, o) => delta(s.root, PLAN, s.base, o)[0];
  const STALL = /^verifier: not called — stall: 2 judged FAIL runs, not converging, last [0-9a-f]{7}; open: 1$/;
  const NOSTOP = /not called — (stall|ceiling)/;
  const hasStall = (lines) => lines.some((l) => /^stall: reached — 2 judged FAIL runs, not converging$/.test(l));
  const W = (id, t) => [`- ${id} — wrong — ${t}. Repro: x\n`];

  // 2 FAIL, the same open finding: stall in --history and in Step 1, also after a code commit (F1)
  const s = chain([W('Task 1', 'a1'), W('Task 1', 'a2')]);
  assert.ok(hasStall(trend(s.root, PLAN)), 'two FAIL without progress: stall');
  assert.match(first(s), STALL);
  commit(s.root, { 'src/a.js': '2' }, 'fix: a');
  assert.match(first(s), STALL, 'a code commit does not lift the stall (F1)');
  // 1 FAIL and 3 FAIL: no stall (the third one is the ceiling)
  assert.ok(!hasStall(trend(chain([W('Task 1', 'a1')]).root, PLAN)), 'one FAIL: no stall');
  const three = chain([W('Task 1', 'a1'), W('Task 1', 'a2'), W('Task 1', 'a3')]);
  assert.ok(!hasStall(trend(three.root, PLAN)) && trend(three.root, PLAN).includes('ceiling: reached — 3 judged FAIL runs'));
  assert.match(first(three), /^verifier: not called — ceiling: /);
  // a converging pair: open 2 → open 1, nothing new (F2)
  const conv = chain([[`${W('Task 1', 'a1')[0]}- Task 2 — wrong — b1. Repro: x\n`], W('Task 1', 'a2')]);
  assert.ok(trend(conv.root, PLAN).includes('trend: converging') && !hasStall(trend(conv.root, PLAN)));
  assert.doesNotMatch(first(conv), NOSTOP);
  // the last run blames the plan: cause, no stall (F3)
  const cause = chain([W('Task 1', 'a1'), [`- Task 1 — wrong — a2. Cause: plan — \`${PLAN}:6\` — "a" — why Repro: x\n`]]);
  assert.ok(trend(cause.root, PLAN).some((l) => l.startsWith('cause: ')) && !hasStall(trend(cause.root, PLAN)));
  assert.doesNotMatch(first(cause), NOSTOP);
  // the pair of the rules menu: no stall
  const rule = '- Task 1 — ok — SAME\nrule CLAUDE.md:3 — fail — src/a.js:4\n';
  const rules = chain([[rule.replace('SAME', 'a')], [rule.replace('SAME', 'b')]]);
  assert.ok(trend(rules.root, PLAN).includes('rules menu: on this FAIL') && !hasStall(trend(rules.root, PLAN)));
  assert.doesNotMatch(first(rules), NOSTOP);
  // a plan edit, a decision on each open finding and --full lift the stop (F4)
  const edit = chain([W('Task 1', 'a1'), W('Task 1', 'a2')]);
  commit(edit.root, { [PLAN]: readFileSync(join(edit.root, PLAN), 'utf8').replace('1. a —', '1. a, reworded —') }, 'docs(plan): task 1');
  assert.doesNotMatch(first(edit), NOSTOP);
  const decided = chain([W('Task 1', 'a1'), (b) => `${vmd(b, W('Task 1', 'a2')[0])}Accepted finding by t 2026-11-09: Task 1\n`]);
  assert.doesNotMatch(first(decided), NOSTOP);
  assert.doesNotMatch(first(s, { full: true }), NOSTOP);
  // a stop run after two FAIL runs gives no stall; the next judged FAIL is the third (F5)
  const stopped = chain([W('Task 1', 'a1'), W('Task 1', 'a2'), STOP]);
  assert.ok(!hasStall(trend(stopped.root, PLAN)));
  assert.doesNotMatch(first(stopped), NOSTOP);
  // FAIL → PASS → FAIL: against the PASS the open count is higher and new: the stall
  const regress = chain([W('Task 1', 'a1'), [`- Task 1 — ok — a\n`, 'PASS'], W('Task 1', 'a3')]);
  assert.ok(hasStall(trend(regress.root, PLAN)));
  assert.match(first(regress), STALL);
  // FAIL → build stop → FAIL with the same finding: converging, no stall; the next judged FAIL is the ceiling
  const again = chain([W('Task 1', 'a1'), STOP, W('Task 1', 'a3')]);
  assert.ok(trend(again.root, PLAN).includes('trend: converging') && !hasStall(trend(again.root, PLAN)));
  assert.doesNotMatch(first(again), NOSTOP);
});
