// verify-stage-order: part of the test file split for speed (plan fast-tests, Task 9). Helpers shared by the parts: verify-stage-order-kit.mjs; the tests and their assertions are unchanged.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { collect, findBase, git, trend, findings, ceiling, gateFails } from '../skills/verify/scripts/collect.mjs';
import { CEIL, MARK, PLAN, RECON, TASKS, VERIFY, blocked, commit, fails, judged, lineOf, out, planText, roots, setup, text, vmd } from './verify-stage-order-kit.mjs';

after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });

// --- Task 1: the ceiling (I-7), accepted findings, the late rule (I-3) ---
test('I-7 ceiling after the third judged FAIL', () => {
  assert.doesNotMatch(out(fails(2).root), CEIL, 'two judged FAILs: no ceiling');
  const { root, shas } = fails(3);
  const o = out(root);
  const m = o.match(CEIL);
  assert.ok(m, o);
  assert.deepEqual([m[1], m[2]], ['3', '1']);
  assert.match(o, new RegExp(`last ${shas[2].slice(0, 7)};`));
  const ls = o.split('\n');
  assert.equal(ls[ls.findIndex((l) => CEIL.test(l)) + 1], MARK, 'the marker follows the stop line');
  assert.ok(!ls.some((l) => l.startsWith('judge:')), 'no judge line on the ceiling');
  assert.ok(trend(root, PLAN).includes('ceiling: reached — 3 judged FAIL runs'));
  assert.ok(!trend(fails(2).root, PLAN).some((l) => l.startsWith('ceiling:')));
});

test('I-7 build-failed run and accept commit do not count', () => {
  const { root, base, shas } = fails(2);
  const stop = vmd(base, '', { checks: '- build: npm run build → fail\n' }).replace(/(## Report\n)Sattva verify: .*\n/, '$1not judged — build failed\n');
  commit(root, { [VERIFY]: stop }, 'verify 3: build failed');
  commit(root, { [VERIFY]: `${stop}Accepted unproven by t 2026-11-09: Task 2\n` }, 'docs(verify): accept');
  assert.equal(ceiling(root, PLAN).f, 2);
  const o = judged({ root, base });
  assert.doesNotMatch(o, CEIL);
  assert.match(o, new RegExp(`^delta: since ${shas[1].slice(0, 7)}`, 'm'));
});

test('I-7 plan edit lifts the ceiling', () => {
  const { root, base } = fails(3);
  commit(root, { [PLAN]: planText({ tasks: TASKS.replace('1. a —', '1. a, reworded —') }) }, 'docs(plan): task 1');
  const o = judged({ root, base });
  assert.doesNotMatch(o, CEIL);
  assert.match(o, /^delta: since [0-9a-f]{7}/m);
  assert.match(o, /^edited: Task 1 \(task text\)$/m);
});

test('I-7 --full lifts the ceiling', () => {
  const { root, base } = fails(3);
  const o = judged({ root, base }, { full: true });
  assert.doesNotMatch(o, CEIL);
  assert.match(o, /^delta: full — --full$/m);
});

test('I-7 header edit plus a merge lifts the ceiling', () => {
  const { root, base } = fails(3);
  commit(root, { [PLAN]: planText({ settings: 'Settings: tests — yes · logging — minimal' }) }, 'docs(plan): settings');
  git(root, 'checkout', '-q', '-b', 'side');
  commit(root, { 'src/c.js': '1' }, 'side');
  git(root, 'checkout', '-q', 'main');
  git(root, '-c', 'user.name=t', '-c', 'user.email=t@t', 'merge', '-q', '--no-ff', '-m', 'merge side', 'side');
  assert.equal(ceiling(root, PLAN).reached, false);
  assert.doesNotMatch(judged({ root, base }), CEIL);
});

test('I-7 all findings accepted lifts the ceiling', () => {
  const { root, base } = fails(3);
  commit(root, { [VERIFY]: `${vmd(base, '- Task 1 — wrong — a3. Repro: x\n- Task 2 — ok — src/b.js:1\n')}Accepted finding by t 2026-11-09: Task 1\n` }, 'docs(verify): decide x');
  const c = ceiling(root, PLAN);
  assert.equal(c.f, 3, 'the decide commit is not a run');
  assert.equal(c.reached, false);
  const o = judged({ root, base });
  assert.doesNotMatch(o, CEIL);
  assert.match(o, /^accepted findings: Task 1$/m);
  assert.match(o, /^accepted violations: none$/m);
  const ls = o.split('\n');
  assert.ok(ls.indexOf('accepted findings: Task 1') === ls.findIndex((l) => l.startsWith('accepted violations:')) + 1);
});

test('I-7 a gate failure keeps the ceiling open even without row findings', () => {
  const { root, base } = setup();
  for (let i = 1; i <= 3; i++) commit(root, { [VERIFY]: vmd(base, `- Task 1 — ok — a${i}\nSecurity gate: fail — S-1\n`) }, `verify ${i}`);
  assert.match(judged({ root, base }), CEIL);
});

test('class: a gate quoted in a row\'s evidence is not a failed gate', () => {
  assert.deepEqual(gateFails('- Task 2 — ok — the test prints `open findings: Security gate: fail` once\nSecurity gate: n/a\nSettings: ok\n'), []);
  assert.deepEqual(gateFails('- Row 1 — ok — says `Settings: violated` and `Architecture gate: fail`\n'), []);
  assert.deepEqual(gateFails('Settings: violated — no tests\n- Architecture gate: fail — src/a.js:2\nSecurity gate: fail — S-1\n'),
    ['Settings: violated', 'Architecture gate: fail', 'Security gate: fail']);
  const { root, base } = setup();
  const body = (i) => `- Task 1 — wrong — a${i}. Repro: x\n- Task 2 — ok — the test prints \`open findings: Security gate: fail\`\nSecurity gate: n/a\n`;
  for (let i = 1; i <= 3; i++) commit(root, { [VERIFY]: vmd(base, body(i)) }, `verify ${i}`);
  commit(root, { [VERIFY]: `${vmd(base, body(3))}Accepted finding by t 2026-11-09: Task 1\n` }, 'docs(verify): decide x');
  const c = ceiling(root, PLAN);
  assert.equal(c.open, 0);
  assert.equal(c.reached, false);
});

test('I-3 late rule on after first PASS', () => {
  const { root, base } = setup();
  assert.match(judged({ root, base }), /^late rule: on — no PASS yet$/m, 'first run');
  commit(root, { [VERIFY]: vmd(base, '- Task 1 — wrong — a. Repro: x\n') }, 'verify 1');
  assert.match(judged({ root, base }), /^late rule: on — no PASS yet$/m);
  const pass = commit(root, { [VERIFY]: vmd(base, '- Task 1 — ok — a\n', { verdict: 'PASS' }) }, 'verify 2');
  commit(root, { [VERIFY]: vmd(base, '- Task 1 — wrong — b. Repro: y\n') }, 'verify 3');
  const o = judged({ root, base });
  assert.match(o, new RegExp(`^late rule: on — first PASS in ${pass.slice(0, 7)}$`, 'm'));
  assert.match(judged({ root, base }, { full: true }), /^late rule: off — --full$/m);
  const ls = o.split('\n');
  assert.ok(ls.findIndex((l) => l.startsWith('late rule:')) === ls.findIndex((l) => l.startsWith('accepted findings:')) + 1);
});

test('I-3 advisory late ids are not findings', () => {
  const t = (late) => `## Report\n- Task 1 — wrong — a. Repro: x\n- Row 2 — missing — b\n\n## Verdict\nFAIL\n${late}\n`;
  const adv = findings(t('Late: Task 1 (advisory), Row 2 (critical)'));
  assert.ok(!adv.has('Task 1'));
  assert.ok(adv.has('Row 2'));
  assert.ok(findings(t('Late: Task 1 (critical)')).has('Task 1'));
  assert.ok(findings(t('Late: Task 1')).has('Task 1'), 'no mark: still a finding');
});

test('I-12 legacy plan: ceiling counts old runs', () => {
  const { root, base } = fails(3, { level: 'L' });
  assert.match(judged({ root, base }), CEIL);
});

test('I-8 M plan: ceiling applies', () => {
  const { root, base } = fails(3, { level: 'M' });
  assert.match(judged({ root, base }), CEIL);
});

test('I-5 BLOCKED carried while untouched', () => {
  const { root, v } = blocked();
  commit(root, { 'src/b.js': '2' }, 'fix: b');
  const o = out(root);
  assert.match(o, new RegExp(`^carried: Row 1 — BLOCKED — waiting for you since verify ${v.slice(0, 7)} — BLOCKED: psql is not installed$`, 'm'));
  assert.match(o, /^waiting: Row 1$/m);
  assert.match(o, /^judge: Task 2$/m);
  assert.match(lineOf(o, /^carried ids:/), /Row 1/);
  assert.doesNotMatch(o, /nothing to judge/, 'a file changed: the verifier runs');
  const ls = o.split('\n');
  assert.ok(ls.indexOf('waiting: Row 1') === ls.findIndex((l) => l.startsWith('late rule:')) + 1);
  // the next run keeps it from ## Carried, with the sha of the run that judged it
  commit(root, { [VERIFY]: vmd(findBase(root, PLAN).base, '- Task 2 — ok — src/b.js:2\n', {
    verdict: 'PASS-UNPROVEN', carried: lineOf(o, /^carried: Row 1/) + '\n' }) }, 'verify 2');
  assert.match(out(root), new RegExp(`^carried: Row 1 — BLOCKED — waiting for you since verify ${v.slice(0, 7)} — `, 'm'));
});

test('I-5 evidence cell edit sends BLOCKED to judge', () => {
  const { root, base } = blocked();
  commit(root, { [PLAN]: planText({ recon: RECON('psql check — now in CI') }) }, 'docs(plan): row 1 cell');
  const o = judged({ root, base });
  assert.match(lineOf(o, /^judge:/), /Row 1/);
  assert.match(o, /^waiting: none$/m);
});
