// verify-collect: part of the test file split for speed (plan fast-tests, Task 9). Helpers shared by the parts: verify-collect-kit.mjs; the tests and their assertions are unchanged.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, utimesSync, rmSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { collect, findBase, taskFiles, git, parseRows, history, trend, releaseRefs, findings, parseAccepted, lateWatch } from '../skills/verify/scripts/collect.mjs';
import { INTENT, MARK, PLAN, REPORT, SCRIPT, VERIFY, commit, edited, ids, judged, line, looped, plan, planned, repo, roots, taskPlan, vmd } from './verify-collect-kit.mjs';

after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });

test('collect: paths verify writes are in backticks (Prettier keeps them); findings read the same with or without them', () => {
  const root = repo();
  commit(root, { 'README.md': 'x', [INTENT]: 'I-1 a\n' }, 'start');
  const base = commit(root, { [PLAN]: taskPlan() }, 'docs(plan)');
  commit(root, { 'src/__tests__/a.test.js': '1' }, 'feat');
  assert.match(collect(root, PLAN), /^ {2}`src\/__tests__\/a\.test\.js`$/m);
  const bare = '- Task 1 — wrong — Class: x — src/__tests__/a.test.js:1 — y Repro: z\nrule CLAUDE.md:3 — fail — src/__tests__/a.test.js:4\nUnrequested: src/__tests__/b.js — new file\n';
  const ticked = bare.replace(/(src\/__tests__\/[\w.]+(?::\d+)?)/g, '`$1`').replace('CLAUDE.md:3', '`CLAUDE.md:3`');
  assert.deepEqual([...findings(vmd(base, ticked))].sort(), [...findings(vmd(base, bare))].sort());
  assert.deepEqual([...parseAccepted('Accepted violation by me 2026-11-12: rule `CLAUDE.md:3` — `src/__tests__/a.test.js:4`\n')], ['rule CLAUDE.md:3 src/__tests__/a.test.js:4']);
  commit(root, { [VERIFY]: vmd(base, ticked) }, 'docs: verify');
  commit(root, { 'src/c.js': '1' }, 'fix');
  assert.match(collect(root, PLAN), /^rules scope: files changed since [0-9a-f]{7} \+ files on the last run's failing rule lines: `src\/__tests__\/a\.test\.js`$/m);
});

test('collect: a verify.md without Base is a full run, never an error', () => {
  const root = repo();
  commit(root, { 'README.md': 'x' }, 'start');
  const base = commit(root, { [PLAN]: plan() }, 'docs(plan)');
  commit(root, { 'src/a.js': '1', [VERIFY]: 'x' }, 'feat + verify');
  const out = judged({ root, base });
  assert.match(out, /^delta: full — base moved$/m);
  assert.doesNotMatch(out, /^error:/m);
});

test('collect: an amended task commit below the verify commit → history rewritten', () => {
  const root = repo();
  commit(root, { 'README.md': 'x' }, 'start');
  const p = commit(root, { [PLAN]: taskPlan() }, 'docs(plan)');
  const a = commit(root, { 'src/a.js': '1' }, 'feat: a');
  const base = p;
  const body = vmd(base, REPORT, { checks: `- commits: 1 — ${a.slice(0, 7)}\n` });
  commit(root, { [VERIFY]: body }, 'docs: verify');
  git(root, 'reset', '-q', '--hard', p);
  commit(root, { 'src/a.js': '1 amended' }, 'feat: a');
  commit(root, { [VERIFY]: body }, 'docs: verify again');
  assert.match(judged({ root, base }), /^delta: full — history rewritten$/m);
});

test('collect: a failing test stops the run before the verifier; a timed-out test sends test-backed ok rows to judge', () => {
  const root = repo();
  commit(root, { 'README.md': 'x', 'package.json': JSON.stringify({ scripts: { test: 'node -e "process.exit(1)"' } }) }, 'start');
  const base = commit(root, { [PLAN]: taskPlan() }, 'docs(plan)');
  commit(root, { 'src/a.js': '1' }, 'feat: a');
  commit(root, { [VERIFY]: vmd(base, '- Task 1 — ok — src/a.js:1\n- Task 9 — ok — npm test 5 pass\n') }, 'docs: verify');
  const stop = collect(root, PLAN);
  assert.match(stop, /^verifier: not called — test failed$/m);
  assert.doesNotMatch(stop, /^delta: /m);
  commit(root, { 'package.json': JSON.stringify({ scripts: { test: 'node -e "setTimeout(()=>{},4000)"' } }) }, 'slow test');
  const r = spawnSync(process.execPath, [SCRIPT, PLAN], { cwd: root, encoding: 'utf8', env: { ...process.env, SATTVA_CHECK_TIMEOUT_MS: '500' } });
  assert.match(r.stdout, /^test: npm test → not run \(timeout/m);
  assert.match(r.stdout, /^delta: since /m);
  assert.ok(line(r.stdout, /^judge: /).includes('Task 9'));
  assert.match(r.stdout, /^carried: Task 1 — ok/m);
});

test('collect: test-backed evidence in other spellings goes to judge when the test is not run', () => {
  const root = repo();
  commit(root, { 'README.md': 'x', 'package.json': JSON.stringify({ scripts: { test: 'node -e "setTimeout(()=>{},4000)"' } }) }, 'start');
  const base = commit(root, { [PLAN]: taskPlan() }, 'docs(plan)');
  commit(root, { 'src/a.js': '1' }, 'feat: a');
  const rows = ['- Task 1 — ok — src/a.js:1', '- Task 6 — ok — covered by tests/test_api.py::test_x, passed', '- Task 7 — ok — handler_test.go:40 TestCreate passes', '- Task 8 — ok — pytest green'];
  commit(root, { [VERIFY]: vmd(base, rows.join('\n') + '\n') }, 'docs: verify');
  commit(root, { 'src/b.js': '1' }, 'feat: b');
  const r = spawnSync(process.execPath, [SCRIPT, PLAN], { cwd: root, encoding: 'utf8', env: { ...process.env, SATTVA_CHECK_TIMEOUT_MS: '500' } });
  const judge = line(r.stdout, /^judge: /);
  for (const id of ['Task 6', 'Task 7', 'Task 8']) assert.ok(judge.includes(id), `${id} in ${judge}`);
  assert.match(r.stdout, /^carried: Task 1 — ok/m);
});

test('collect: a row that only cites a judged row ("see Row N") is judged with it, along the chain', () => {
  const { root, base } = looped();
  const report = '- Task 2 — ok — src/b.js:1\n- I-1 — ok — see Task 2.\n- I-2 — ok — see I-1.\n- I-3 — ok — src/a.js:1\n- I-12 — ok — fine\n';
  commit(root, { [VERIFY]: vmd(base, report) }, 'docs: verify 2');
  commit(root, { 'src/b.js': '2' }, 'fix: b');
  const out = judged({ root, base });
  const judge = line(out, /^judge: /);
  for (const id of ['Task 2', 'I-1', 'I-2']) assert.ok(judge.includes(id), `${id} in ${judge}`);
  assert.match(out, /^carried ids: I-3, I-12$/m, 'I-12 is not a citation of I-1');
});

test('collect: a fix that only edits the plan is not "0 files changed"', () => {
  const { root, base, v1 } = looped();
  commit(root, { [PLAN]: taskPlan() + '\n## Implementation notes\n- 2026-11-03 Task 1 — a drift recorded\n' }, 'docs(plan): note');
  const out = judged({ root, base });
  assert.match(out, new RegExp(`^delta: since ${v1.slice(0, 7)} — 1 files changed since the last verify$`, 'm'));
});

test('collect: a changed rule file widens the Rules gate to all task files', () => {
  const { root, base } = looped();
  commit(root, { '.claude/rules/x.md': '- MUST: y\n' }, 'rules');
  assert.match(judged({ root, base }), /^rules scope: all task files — rule files changed: `\.claude\/rules\/x\.md`$/m);
});

test('collect: report rows as written by real verifiers parse into ids', () => {
  const sample = [
    '- Task 7 — ok — LogoMenu.tsx:12 renders the chevron',
    '- Done means / build and typecheck green — ok',
    "- task 1 — ok — The task's check is in place:",
    '  - `src/app.ts` exports it;',
    'Row "logo chevron" — wrong — the chevron does not rotate. Repro: click the logo',
    'Advisory: src/x.ts:3 — wrong name in an old comment',
  ].join('\n');
  const rows = parseRows(sample);
  assert.deepEqual(rows.map((r) => r.id), ['Task 7', 'Done means / build and typecheck green', 'Task 1', 'Row "logo chevron"']);
  assert.match(rows[2].evidence, /src\/app\.ts/);
});

test('collect: history counts open, new and closed findings and the cost of each cycle', () => {
  const root = repo();
  commit(root, { 'README.md': 'x' }, 'start');
  const base = commit(root, { [PLAN]: taskPlan() }, 'docs(plan)');
  commit(root, { 'src/a.js': '1' }, 'feat: a');
  const cost = (x) => `- cost: verify+fix $${x}\n`;
  commit(root, { [VERIFY]: vmd(base, '- Task 1 — wrong — a. Repro: x\n- Task 2 — missing — b\nrule CLAUDE.md:3 — fail — src/a.js:4\nAdvisory: src/old.js:1 — old\nMinor: src/a.js:2 — typo\nUnrequested: none\n', { checks: cost('1.00') }) }, 'verify 1');
  assert.doesNotMatch(history(root, PLAN).join('\n'), /trend menu/, 'one FAIL: no menu');
  commit(root, { [VERIFY]: vmd(base, '- Task 1 — wrong — a. Repro: x\n- Task 2 — wrong — reworded b. Repro: y\nUnrequested: src/z.js — new file\n', { checks: cost('1.30') }) }, 'verify 2');
  commit(root, { [VERIFY]: vmd(base, '- Task 1 — wrong — a. Repro: x\nMinor: src/a.js:2 — typo\n', { checks: cost('1.70'), verdict: 'PASS-UNPROVEN' }) }, 'verify 3');
  const h = history(root, PLAN);
  assert.equal(h[0], 'history: 3 runs · FAIL 2');
  assert.match(h[1], /^run 1 · \d{4}-\d\d-\d\d · FAIL · open 3 · new 3 · closed 0 · cycle cost n\/a$/);
  assert.match(h[2], /^run 2 · \d{4}-\d\d-\d\d · FAIL · open 3 · new 1 · closed 1 · cycle cost \$0\.30$/);
  assert.match(h[3], /^run 3 · \d{4}-\d\d-\d\d · PASS-UNPROVEN · open 1 · new 0 · closed 2 · cycle cost \$0\.40$/);
  assert.match(h.at(-1), /^run 3 /, 'history() prints no menu line (0.9.31: the ceiling is in --history only)');
  const cli = spawnSync(process.execPath, [SCRIPT, PLAN, '--history'], { cwd: root, encoding: 'utf8' });
  assert.match(cli.stdout, /^trend: converging$/m);
  const out = collect(root, PLAN).split('\n');
  assert.ok(out.indexOf(MARK) < out.indexOf('history: 3 runs · FAIL 2'));
  commit(root, { [VERIFY]: vmd(base, '- Task 3 — missing — c\n') }, 'verify 4');
  assert.equal(trend(root, PLAN).at(-1), 'trend: not converging');
});

test('collect: an accept commit that only appends "Accepted unproven by" is not a run', () => {
  const root = repo();
  commit(root, { 'README.md': 'x' }, 'start');
  const base = commit(root, { [PLAN]: taskPlan() }, 'docs(plan)');
  commit(root, { 'src/a.js': '1' }, 'feat: a');
  const v = vmd(base, '- Task 1 — not proven — a\n', { verdict: 'PASS-UNPROVEN' });
  commit(root, { [VERIFY]: vmd(base, '- Task 1 — wrong — a. Repro: x\n') }, 'verify 1');
  commit(root, { [VERIFY]: v }, 'verify 2');
  commit(root, { [VERIFY]: `${v}Accepted unproven by me 2026-11-03: Task 1\n` }, 'docs(verify): accept x');
  const h = history(root, PLAN);
  assert.equal(h[0], 'history: 2 runs · FAIL 1');
  assert.equal(h.length, 3);
});

test('collect: a run without a cost line has cycle cost n/a', () => {
  const { root, base } = looped();
  commit(root, { [VERIFY]: vmd(base, '- Task 1 — wrong — a\n', { checks: '- cost: verify+fix $2.00\n' }) }, 'verify 2');
  assert.match(history(root, PLAN)[2], /cycle cost n\/a$/);
});

test('collect: a renamed file sends its task to judge (git diff lists the old path too)', () => {
  const root = planned('src/old.js');
  commit(root, { 'src/old.js': 'content that is long enough to be detected as a rename\n'.repeat(3) }, 'feat');
  const base = findBase(root, PLAN).base;
  commit(root, { [VERIFY]: vmd(base, '- Task 1 — ok — src/old.js:3\n') }, 'docs: verify');
  git(root, 'mv', 'src/old.js', 'src/new.js');
  git(root, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--no-verify', '-m', 'rename');
  assert.ok(line(judged({ root, base }), /^judge: /).includes('Task 1'));
  assert.ok(taskFiles(root, base).files.includes('src/old.js'), 'taskFiles lists the old path of a rename');
});

test('collect: evidence spelled as an absolute path, backslashes or « » still names the changed file', () => {
  const { root, base } = looped();
  const rows = ['- Task 1 — ok — E:/proj/src/b.js:3 works', '- Row 2 — ok — src\\b.js:3 works', '- Task 3 — ok — «src/b.js» works', '- Task 4 — ok — src/b.js… works', '- Task 5 — ok — src/a.js:1 only'];
  commit(root, { [VERIFY]: vmd(base, rows.join('\n') + '\n') }, 'verify 2');
  commit(root, { 'src/b.js': '2' }, 'fix: b');
  const out = judged({ root, base });
  const judge = line(out, /^judge: /);
  for (const id of ['Task 1', 'Row 2', 'Task 3', 'Task 4']) assert.ok(judge.includes(id), `${id} in ${judge}`); // Row 2 has no files: net
  assert.match(out, /^carried ids: Task 5$/m);
});

test('collect: a non-ASCII path is recognised even with core.quotepath on', () => {
  const root = planned('src/файл.js');
  git(root, 'config', 'core.quotepath', 'true');
  commit(root, { 'src/файл.js': '1' }, 'feat');
  const base = findBase(root, PLAN).base;
  commit(root, { [VERIFY]: vmd(base, '- Task 1 — ok — fine\n') }, 'docs: verify');
  commit(root, { 'src/файл.js': '2' }, 'fix');
  assert.ok(line(judged({ root, base }), /^judge: /).includes('Task 1'));
});

test('collect: Authority is read from the header line only — a body mention of CLAUDE.md is not the intent', () => {
  const root = repo();
  commit(root, { 'README.md': 'x', [INTENT]: 'I-1 a\n', 'CLAUDE.md': 'r\n' }, 'start');
  const body = taskPlan().replace(/Authority: .*\n/, '') + '\nAuthority: see the rules (`CLAUDE.md`, ADR 1)\n';
  const base = commit(root, { [PLAN]: body }, 'docs(plan)');
  commit(root, { 'src/a.js': '1' }, 'feat');
  commit(root, { [VERIFY]: vmd(base, '- Task 1 — ok — src/a.js:1\n') }, 'docs: verify');
  commit(root, { 'CLAUDE.md': 'r2\n' }, 'rules');
  assert.match(judged({ root, base }), /^edited: none$/m);
  commit(root, { [INTENT]: 'I-1 b\n' }, 'intent edit');
  assert.match(judged({ root, base }), /^edited: I-1 \(intent line\)$/m);
});

test('collect: only fixed row ids are rows — no line of the verifier template becomes a row or a finding', () => {
  const template = ['Original goal: met — x', 'Unconfirmed — missing sample — looked in the repo', 'Settings: violated — missing tests',
    'Weakened test: t.js:3 — wrong assert', 'Security gate: warn — ok for now', 'Rules gate: pass', 'Leftovers / env: none',
    'Advisory: a.js:1 — wrong name', 'Minor: a.js:2 — missing comma', 'Sattva verify: 3 rows — ok 1, missing 1',
    'Task 2: ok — fine', '- Task 1 — wrong — y', 'I-12 — missing — z', 'Row "logo chevron" — ok — w', 'Done means 2 — not proven — v'];
  assert.deepEqual(parseRows(template.join('\n')).map((r) => r.id), ['Task 1', 'I-12', 'Row "logo chevron"', 'Done means 2']);
  const { root, base } = looped();
  commit(root, { [VERIFY]: vmd(base, '- Task 3 — wrong — a\nUnconfirmed — missing sample — looked\nSettings: violated — missing tests\n') }, 'verify 2');
  assert.match(history(root, PLAN)[2], /open 1 · new 0 · closed 0/);
});
