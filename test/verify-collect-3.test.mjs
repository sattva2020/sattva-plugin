// verify-collect: part of the test file split for speed (plan fast-tests, Task 9). Helpers shared by the parts: verify-collect-kit.mjs; the tests and their assertions are unchanged.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, utimesSync, rmSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { collect, findBase, taskFiles, git, parseRows, history, trend, releaseRefs, findings, parseAccepted, lateWatch } from '../skills/verify/scripts/collect.mjs';
import { INTENT, MARK, PLAN, RECON, REP3, REPORT, ROWS3, SCRIPT, VERIFY, commit, edited, ids, judged, line, looped, plan, put, repo, roots, taskPlan, vmd } from './verify-collect-kit.mjs';

after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });

test('collect: parseRows never starts a row on an indented line', () => {
  const rows = parseRows('Decisions:\n  - Decision: intent.md:I-2 — wrong — x\nWeakened tests:\n  - t.js:3 — ok — y\n- Task 1 — ok — z');
  assert.deepEqual(rows.map((r) => r.id), ['Task 1']);
});

test('collect: two rules failing on the same file:line are two findings; Unrequested: None and inline lists', () => {
  const { root, base } = looped();
  commit(root, { [VERIFY]: vmd(base, 'rule CLAUDE.md:3 — fail — src/a.js:4\nrule CLAUDE.md:9 — fail — src/a.js:4\nUnrequested: None\n') }, 'verify 2');
  assert.match(history(root, PLAN)[2], /open 2 · new 2/);
  commit(root, { [VERIFY]: vmd(base, 'Unrequested: src/x.js — new; src/y.js — extra\n') }, 'verify 3');
  assert.match(history(root, PLAN)[3], /open 2 · new 2 · closed 2/);
});

test('collect: an untracked file that existed at the last verify is not counted, but is still carried over as changed', () => {
  const { root, base } = looped();
  put(root, { 'notes.txt': 'n' });
  utimesSync(join(root, 'notes.txt'), new Date('2020-01-01'), new Date('2020-01-01'));
  assert.match(judged({ root, base }), /— 0 files changed since the last verify$/m);
  put(root, { 'fresh.txt': 'n' });
  assert.match(judged({ root, base }), /— 1 files changed since the last verify$/m);
});

test('collect: history prints cycle cost n/a when the ledger was reset (cost went down)', () => {
  const { root, base } = looped();
  commit(root, { [VERIFY]: vmd(base, '- Task 1 — wrong — a\n', { checks: '- cost: verify+fix $5.00\n' }) }, 'verify 2');
  commit(root, { [VERIFY]: vmd(base, '- Task 1 — wrong — a\n', { checks: '- cost: verify+fix $1.00\n' }) }, 'verify 3');
  assert.match(history(root, PLAN)[3], /cycle cost n\/a$/);
});

test('collect: the CLI rejects an unknown flag with usage and exit 2', () => {
  const { root } = looped();
  const r = spawnSync(process.execPath, [SCRIPT, PLAN, '--ful'], { cwd: root, encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage: node collect\.mjs/);
});

test('collect: release refs name each proved-by row as open, no step, no check or done', () => {
  const text = taskPlan(RECON([
    '| a | intent — I-1 | proved by R1 |',
    '| b | intent — I-2 | `x | y` proved by R5 |',
    '| c | intent — I-3 | proved by R2 |',
    '| d | intent — I-4 | Task 1 test; proved by R3 |',
  ]) + '\n## Release\n- [ ] R1. ship — check: test -f shipped.txt\n- [ ] R2. deploy\n- [x] R3. tag — check: git tag\n');
  assert.deepEqual(releaseRefs(text), ['Row 1 (I-1) → R1 open', 'Row 2 (I-2) → R5 no step', 'Row 3 (I-3) → R2 no check', 'Row 4 (I-4) → R3 done']);
  assert.deepEqual(releaseRefs(taskPlan(RECON(['| a | intent — I-1 | Task 1 test |']))), []);
  // an escaped \| in a cell, a release-mode proof whose output has a | in backticks, two marks in one cell
  assert.deepEqual(releaseRefs(taskPlan(RECON([
    '| a \\| b | intent — I-1 | proved by R1 |',
    '| c | intent — I-2 | proved by R3 — proved 2026-11-05: `out a | b` |',
    '| e | intent — I-5 | proved by R1 and proved by R3 |',
  ]) + '\n## Release\n- [ ] R1. ship — check: test -f shipped.txt\n- [x] R3. tag — check: git tag\n')),
  ['Row 1 (I-1) → R1 open', 'Row 2 (I-2) → R3 done', 'Row 3 (I-5) → R1 open', 'Row 3 (I-5) → R3 done']);
  const root = repo();
  commit(root, { 'README.md': 'x' }, 'start');
  const base = commit(root, { [PLAN]: text }, 'docs(plan)');
  commit(root, { 'src/a.js': '1' }, 'feat: a');
  const ls = judged({ root, base }).split('\n');
  const i = ls.findIndex((l) => l.startsWith('release refs: '));
  assert.equal(ls[i], 'release refs: Row 1 (I-1) → R1 open; Row 2 (I-2) → R5 no step; Row 3 (I-3) → R2 no check; Row 4 (I-4) → R3 done');
  assert.ok(ls.findIndex((l) => l.startsWith('rules scope:')) < i && i < ls.indexOf(MARK), 'after rules scope, above the marker');
});

test('collect: a plan without proved-by marks prints release refs: none; the frozen copy of the real plan reads Row 14 open', () => {
  const { root } = looped();
  commit(root, { 'src/b.js': '2' }, 'fix: b');
  assert.match(collect(root, PLAN), /^release refs: none$/m);
  const real = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'proved-by-plan.md'), 'utf8');
  assert.ok(releaseRefs(real).includes('Row 14 (I-14) → R2 open'), releaseRefs(real).join('; '));
});

test('collect: a pending R<n> row parses, is never carried and is not a finding', () => {
  assert.deepEqual(parseRows('Row 1 — pending R1 — release refs: Row 1 (I-1) → R1 open'), [{ id: 'Row 1', status: 'pending R1', evidence: 'release refs: Row 1 (I-1) → R1 open' }]);
  assert.equal(parseRows('I-2 — pending R1, R3 — rows 1 and 2')[0].status, 'pending R1, R3');
  const root = repo();
  commit(root, { 'README.md': 'x', [INTENT]: 'I-1 a\n' }, 'start');
  const base = commit(root, { [PLAN]: taskPlan() }, 'docs(plan)');
  commit(root, { 'src/a.js': '1', 'src/b.js': '1' }, 'feat: a b');
  commit(root, { [VERIFY]: vmd(base, `${REPORT}- Row 1 — pending R1 — release refs: Row 1 (I-1) → R1 open\n`) }, 'docs: verify 1');
  commit(root, { 'src/b.js': '2' }, 'fix: b');
  const out = collect(root, PLAN);
  assert.ok(line(out, /^judge: /).includes('Row 1'), line(out, /^judge: /));
  assert.doesNotMatch(line(out, /^carried ids: /), /Row 1/);
  assert.match(line(out, /^run 1 /), /open 1 /, 'only the wrong Task 3 is a finding');
});

test('collect: editing ## Debt is not a plan change, in the middle of the plan or as the last section', () => {
  const debt = (s) => `\n## Debt\n- D1 · Row 1 · ${s} · accepted 2026-11-04 by t (verify abc1234) · prove by: the first real report\n`;
  for (const [before, after] of [
    [taskPlan(), taskPlan(debt('open'))],
    [taskPlan(debt('open') + '\n## Release\n- [ ] R1. ship — check: x\n'), taskPlan(debt('closed 2026-11-05 by qa-check TC-001 — passed') + '\n## Release\n- [ ] R1. ship — check: x\n')],
  ]) {
    const root = repo();
    commit(root, { 'README.md': 'x', [INTENT]: 'I-1 a\n' }, 'start');
    const base = commit(root, { [PLAN]: before }, 'docs(plan)');
    commit(root, { 'src/a.js': '1', 'src/b.js': '1' }, 'feat: a b');
    commit(root, { [VERIFY]: vmd(base, REPORT) }, 'docs: verify 1');
    commit(root, { [PLAN]: after }, 'docs(verify): accept x');
    const out = judged({ root, base });
    assert.match(out, /^delta: since [0-9a-f]{7} /m);
    assert.doesNotMatch(out, /plan changed/);
  }
});

test('0.9.28 collect: a rewritten task is judged alone and listed under edited:', () => {
  const { root, base } = edited(taskPlan(), 'I-1 a\n', REPORT);
  commit(root, { [PLAN]: taskPlan().replace('1. a —', '1. a rewritten —') }, 'plan edit');
  const out = judged({ root, base });
  assert.match(out, /^delta: since /m);
  assert.ok(ids(out, /^judge: /).includes('Task 1'));
  assert.match(out, /^edited: Task 1 \(task text\)$/m);
  assert.ok(ids(out, /^carried ids: /).includes('Task 2'));
});

test('0.9.28 collect: a changed or new I-n judges itself and the rows that cite it; a rewritten row is judged', () => {
  const { root, base } = edited(ROWS3, 'I-1 a\nI-2 b\nI-3 c\n', REP3);
  commit(root, { [INTENT]: 'I-1 a\nI-2 b changed\nI-3 c\n' }, 'intent edit');
  let j = ids(judged({ root, base }), /^judge: /);
  for (const id of ['I-2', 'Row 2']) assert.ok(j.includes(id), `${id} in ${j}`);
  for (const id of ['Row 1', 'Row 3', 'I-1', 'I-3']) assert.ok(!j.includes(id), `${id} not in ${j}`);
  commit(root, { [INTENT]: 'I-1 a\nI-2 b changed\nI-3 c\nI-4 new\n' }, 'intent add');
  assert.match(line(judged({ root, base }), /^edited: /), /I-4 \(intent line\)/);
  commit(root, { [PLAN]: ROWS3.replace('| z |', '| z rewritten |') }, 'row edit');
  j = ids(judged({ root, base }), /^judge: /);
  assert.ok(j.includes('Row 3'), j.join(', '));
});

test('0.9.28 collect: a struck I-n leaves the plan with the rows that cite only it — never judged or carried', () => {
  const { root, base } = edited(ROWS3, 'I-1 a\nI-2 b\nI-3 c\n', REP3);
  commit(root, { [INTENT]: '~~I-1 a~~\nI-2 b\nI-3 c\n' }, 'strike I-1');
  const out = judged({ root, base });
  assert.match(out, /^left the plan: I-1, Row 1$/m);
  assert.ok(!ids(out, /^judge: /).includes('Row 1') && !ids(out, /^carried ids: /).includes('Row 1'));
  assert.ok(!ids(out, /^judge: /).includes('I-1') && !ids(out, /^carried ids: /).includes('I-1'));
  // the first verify, with a struck I-n already in the intent
  const first = repo();
  commit(first, { 'README.md': 'x', [INTENT]: '~~I-1 a~~\nI-2 b\n' }, 'start');
  const firstBase = commit(first, { [PLAN]: taskPlan(RECON(['| x | intent — I-1 | t |'])) }, 'docs(plan)');
  commit(first, { 'src/a.js': '1' }, 'feat');
  assert.match(judged({ root: first, base: firstBase }), /^left the plan: I-1, Row 1$/m);
});

test('0.9.28 collect: an I-n of another intent in Source is not own; "I-2; I-1" after ; is own', () => {
  const plan = taskPlan(RECON(['| x | `other/intent.md` — I-1 | t |', '| y | intent — I-2; I-1 | t |']));
  const { root, base } = edited(plan, 'I-1 a\nI-2 b\n', '- Row 1 — ok — fine\n- Row 2 — ok — fine\n');
  commit(root, { [INTENT]: 'I-1 changed\nI-2 b\n' }, 'intent edit');
  const j = ids(judged({ root, base }), /^judge: /);
  assert.ok(j.includes('Row 2') && !j.includes('Row 1'), j.join(', '));
  commit(root, { [INTENT]: '~~I-1 changed~~\nI-2 b\n' }, 'strike');
  assert.match(judged({ root, base }), /^left the plan: I-1$/m);
});

test('0.9.28 collect: a changed Done means line judges the past Done means rows; a Design edit judges nothing', () => {
  const dm = (s) => taskPlan('\n## Design\n- d1\n').replace('Settings: tests — yes\n', `Settings: tests — yes\nDone means: ${s}\n`);
  const { root, base } = edited(dm('x'), 'I-1 a\n', '- Task 1 — ok — src/a.js:1\n- Done means 1 — ok — fine\n');
  commit(root, { [PLAN]: dm('x').replace('- d1', '- d2') }, 'design edit');
  let out = judged({ root, base });
  assert.match(out, /^delta: since /m);
  assert.match(out, /^edited: none$/m);
  assert.match(out, /^judge: none$/m);
  commit(root, { [PLAN]: dm('y').replace('- d1', '- d2') }, 'done means edit');
  out = judged({ root, base });
  assert.ok(ids(out, /^judge: /).includes('Done means 1'), line(out, /^judge: /));
});

test('0.9.28 collect: an ok row on a file of a past wrong row is judged even if the file did not change (I-13)', () => {
  const rep = '- Task 1 — ok — src/a.js:1 does it\n- Task 2 — wrong — Class: c — src/b.js:1 Repro: x\n- Row 1 — ok — src/b.js:3 covers it\n';
  const { root } = edited(taskPlan(), 'I-1 a\n', rep);
  const out = collect(root, PLAN); // end to end: the list of files collect gives to the delta decides here
  assert.match(out, /^delta: since [0-9a-f]{7} — 0 files changed/m);
  assert.ok(ids(out, /^judge: /).includes('Row 1'), line(out, /^judge: /));
  assert.deepEqual(ids(out, /^carried ids: /), ['Task 1']);
});

test('0.9.28 collect: a failed test stops before the verifier; the next delta counts from the last judged run', () => {
  const { root, base, v } = edited(taskPlan(), 'I-1 a\n', REPORT);
  commit(root, { 'package.json': JSON.stringify({ scripts: { test: 'node -e "process.exit(1)"' } }) }, 'break');
  const stop = collect(root, PLAN);
  assert.match(stop, /^verifier: not called — test failed$/m);
  assert.doesNotMatch(stop, /^(delta|judge): /m);
  assert.match(stop, /^history: /m);
  const stopped = `# Verify: x\nDate: 2026-11-02 · Base: ${base.slice(0, 7)} · Verdict: FAIL\n\n## Checks\n- test: npm test → fail\n## Carried\nnone\n## Report\n\n\`\`\`text\nnot judged — test failed (verifier not called)\n\`\`\`\n\n## Verdict\nFAIL — test failed\n`;
  commit(root, { [VERIFY]: stopped }, 'docs: verify stop');
  commit(root, { 'package.json': JSON.stringify({ scripts: { test: 'node -e "process.exit(0)"' } }) }, 'fix');
  assert.match(collect(root, PLAN), new RegExp(`^delta: since ${v.slice(0, 7)} `, 'm'));
});

test('0.9.28 collect: late watch lists past ok rows judged again although their files and text did not change', () => {
  const { root, base } = edited(taskPlan(), 'I-1 a\n', '- Task 1 — ok — src/a.js:1\n- Task 2 — ok — src/b.js:1\n');
  let out = judged({ root, base }, { full: true });
  assert.deepEqual(ids(out, /^late watch: /), ['Task 1', 'Task 2']);
  commit(root, { 'src/b.js': '2' }, 'fix b');
  out = judged({ root, base }, { full: true });
  assert.deepEqual(ids(out, /^late watch: /), ['Task 1']);
  commit(root, { [PLAN]: taskPlan().replace('1. a —', '1. a rewritten —') }, 'plan edit');
  out = judged({ root, base }, { full: true });
  assert.match(out, /^late watch: none$/m);
  // edited: and late watch: are for the record; left the plan: is for the verifier
  const ls = out.split('\n');
  assert.ok(ls.findIndex((l) => l.startsWith('left the plan:')) < ls.indexOf(MARK));
  for (const k of ['edited:', 'late watch:']) assert.ok(ls.findIndex((l) => l.startsWith(k)) > ls.indexOf(MARK), k);
  assert.match(judged({ root, base }), /^late watch: none$/m, 'a delta run judges no quiet row here');
});

test('0.9.28 collect: a changed Level or Settings header is a full run — plan header changed', () => {
  for (const edit of [(p) => p.replace('Level: M', 'Level: L'), (p) => p.replace('Settings: tests — yes', 'Settings: tests — no')]) {
    const { root, base } = edited(taskPlan(), 'I-1 a\n', REPORT);
    commit(root, { [PLAN]: edit(taskPlan()) }, 'header edit');
    assert.match(judged({ root, base }), /^delta: full — plan header changed$/m);
  }
  const { root, base } = edited(taskPlan(), 'I-1 a\n', REPORT);
  commit(root, { [PLAN]: taskPlan().replace('Status: implementing', 'Status: verified') }, 'status');
  assert.match(judged({ root, base }), /^delta: since /m, 'Status is not the header');
});

// --- 0.9.28 history: late findings, stop runs, accepted violations, rules menu, sites to cover, a real verify.md ---
test('0.9.28 history: a late-watch id given wrong adds · late <l> to its run; a run without late ones has no tail', () => {
  const { root, base } = edited(taskPlan(), 'I-1 a\n', REPORT);
  commit(root, { [VERIFY]: vmd(base, '- Task 1 — wrong — x. Repro: y\n- Task 2 — ok — fine\n', { checks: '- late watch: Task 1, Task 2\n' }) }, 'verify 2');
  const h = history(root, PLAN);
  assert.match(h[1], /cycle cost n\/a$/);
  assert.match(h[2], / · late 1$/);
});

test('0.9.28 history: a stop run keeps every open finding and adds check: test failed', () => {
  const { root, base } = edited(taskPlan(), 'I-1 a\n', REPORT);
  commit(root, { [VERIFY]: vmd(base, '- Task 1 — wrong — a\n- Task 2 — missing — b\nrule CLAUDE.md:3 — fail — src/a.js:4\n') }, 'verify 2');
  const stopped = `# Verify: x\nDate: 2026-11-02 · Base: ${base.slice(0, 7)} · Verdict: FAIL\n\n## Checks\n- test: npm test → fail\n## Carried\nnone\n## Report\nnot judged — test failed (verifier not called)\n\n## Verdict\nFAIL — test failed\n`;
  commit(root, { [VERIFY]: stopped }, 'verify stop');
  assert.match(history(root, PLAN)[3], /open 4 · new 1 · closed 0/);
  assert.ok(findings(stopped).has('check: test failed'));
});

test('0.9.28 history: places after sites to cover: / Class: on a rule line are not findings', () => {
  const k = findings(vmd('a'.repeat(7), 'rule .claude/rules/x.md:3 — fail — src/a.js:1; src/b.js:2 — sites to cover: src/c.js:9 — Class: c\n'));
  assert.deepEqual([...k].sort(), ['rule .claude/rules/x.md:3 src/a.js:1', 'rule .claude/rules/x.md:3 src/b.js:2']);
});

test('0.9.28 history: the real M37 verify.md lines parse — fenced report, glued Checks, `file.ts:45-57` places', () => {
  const real = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'm37-verify-lines.md'), 'utf8');
  const keys = findings(real);
  assert.deepEqual([...keys].sort(), ['rule .claude/rules/sattva.md:10 frontend/lib/hooks/use-site-backups.ts:45',
    'rule .claude/rules/sattva.md:10 frontend/lib/hooks/use-site-backups.ts:90']);
  assert.deepEqual(lateWatch(real), ['Done means 2']);
  const acc = parseAccepted('Accepted violation by t 2026-11-06: rule .claude/rules/sattva.md:10 — `frontend/lib/hooks/use-site-backups.ts:45`; frontend/lib/hooks/use-site-backups.ts:90');
  assert.equal(findings(real, acc).size, 0, 'the accepted places match the backticked, ranged ones');
  // judged: the fenced report after a blank line is a judged run; `not judged` inside the fence is a stop run
  const failed = real.replace(/\r\n/g, '\n').replace('→ pass', '→ fail');
  assert.ok(!findings(failed).has('check: build failed'), 'a judged run has no check: key');
  assert.ok(findings(failed.replace('```text\nSattva verify:', '```text\nnot judged — build failed\nSattva verify:')).has('check: build failed'));
});

test('0.9.28 history: an accept-violation commit is not a run; accepted places are not findings, a new place is', () => {
  const { root, base } = edited(taskPlan(), 'I-1 a\n', REPORT);
  const run = vmd(base, 'rule .claude/rules/x.md:3 — fail — src/a.js:1; src/b.js:2\n');
  commit(root, { [VERIFY]: run }, 'verify 2');
  commit(root, { [VERIFY]: `${run}Accepted violation by t 2026-11-06: rule .claude/rules/x.md:3 — src/a.js:1; src/b.js:2\n` }, 'docs(verify): accept violation x');
  assert.match(history(root, PLAN)[0], /^history: 2 runs/);
  assert.match(judged({ root, base }), /^accepted violations: rule `\.claude\/rules\/x\.md:3` — `src\/a\.js:1`; `src\/b\.js:2`$/m);
  commit(root, { [VERIFY]: vmd(base, 'rule .claude/rules/x.md:3 — fail — src/a.js:1; src/c.js:5\n') }, 'verify 3');
  const h = history(root, PLAN);
  assert.match(h[2], /open 0 /, 'run 2 rests only on accepted places');
  assert.match(h[3], /open 1 · new 1 /, 'only src/c.js:5 is a finding');
  const ls = judged({ root, base }).split('\n');
  assert.ok(ls.findIndex((l) => l.startsWith('accepted violations:')) > ls.indexOf(MARK));
});

test('0.10.2 an accepted rule place covers the same rule in the same file at any line, not another rule or file', () => {
  const acc = parseAccepted('Accepted violation by t 2026-11-30: rule `X` — `a.ts:10`\n');
  const run = '## Report\n\nrule X — fail — a.ts:42\nrule Y — fail — a.ts:42\nrule X — fail — b.ts:42\n';
  assert.deepEqual([...findings(run, acc)].sort(), ['rule X b.ts:42', 'rule Y a.ts:42']);
  assert.deepEqual([...findings(run, new Set(['rule X a.ts:7']))].sort(), ['rule X b.ts:42', 'rule Y a.ts:42'], 'Accepted finding keys too');
});

test('0.9.28 trend: two rules-only FAIL runs print rules menu: on this FAIL; history does not', () => {
  // 0.9.31: the first run is PASS-UNPROVEN, so only two judged FAILs — under the ceiling, the rules menu stays
  const root = repo();
  commit(root, { 'README.md': 'x', [INTENT]: 'I-1 a\n' }, 'start');
  const base = commit(root, { [PLAN]: taskPlan() }, 'docs(plan)');
  commit(root, { 'src/a.js': '1', 'src/b.js': '1' }, 'feat: a b');
  commit(root, { [VERIFY]: vmd(base, '- Task 1 — not proven — a\n', { verdict: 'PASS-UNPROVEN' }) }, 'docs: verify 1');
  commit(root, { [VERIFY]: vmd(base, 'rule .claude/rules/x.md:3 — fail — src/a.js:1\n') }, 'verify 2');
  commit(root, { [VERIFY]: vmd(base, 'rule .claude/rules/x.md:3 — fail — src/b.js:2\n') }, 'verify 3');
  assert.ok(trend(root, PLAN).includes('rules menu: on this FAIL'));
  assert.ok(trend(root, PLAN).indexOf('rules menu: on this FAIL') < trend(root, PLAN).findIndex((l) => l.startsWith('trend: ')));
  assert.ok(!history(root, PLAN).includes('rules menu: on this FAIL'));
  for (const extra of ['- Task 1 — wrong — a\n', 'Settings: violated — no tests\n']) {
    const r = edited(taskPlan(), 'I-1 a\n', REPORT);
    commit(r.root, { [VERIFY]: vmd(r.base, 'rule .claude/rules/x.md:3 — fail — src/a.js:1\n') }, 'verify 2');
    commit(r.root, { [VERIFY]: vmd(r.base, `rule .claude/rules/x.md:3 — fail — src/b.js:2\n${extra}`) }, 'verify 3');
    assert.ok(!trend(r.root, PLAN).includes('rules menu: on this FAIL'), extra);
  }
  // 0.9.31 (I-7): three rules-only judged FAILs reach the ceiling, which replaces the rules menu
  commit(root, { [VERIFY]: vmd(base, 'rule .claude/rules/x.md:3 — fail — src/c.js:3\n') }, 'verify 4');
  const t = trend(root, PLAN);
  assert.ok(t.includes('ceiling: reached — 3 judged FAIL runs'), t.join('\n'));
  assert.ok(!t.includes('rules menu: on this FAIL'));
});
