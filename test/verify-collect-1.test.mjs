// verify-collect: part of the test file split for speed (plan fast-tests, Task 9). Helpers shared by the parts: verify-collect-kit.mjs; the tests and their assertions are unchanged.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, utimesSync, rmSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { collect, findBase, taskFiles, git, parseRows, history, trend, releaseRefs, findings, parseAccepted, lateWatch } from '../skills/verify/scripts/collect.mjs';
import { INTENT, MARK, PLAN, REPORT, SCRIPT, VERIFY, commit, ids, judged, line, looped, plan, put, repo, roots, taskPlan, vmd } from './verify-collect-kit.mjs';

after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });

test('collect: base is the parent of the first commit after the plan', () => {
  const root = repo();
  commit(root, { 'README.md': 'x' }, 'start');
  const p = commit(root, { [PLAN]: plan() }, 'docs(plan)');
  commit(root, { 'src/a.js': '1' }, 'feat: a');
  commit(root, { 'src/b.js': '2' }, 'feat: b');
  const { base, rule } = findBase(root, PLAN);
  assert.equal(base, p);
  assert.match(rule, /parent of the first commit/);
  assert.deepEqual(taskFiles(root, base).files, ['src/a.js', 'src/b.js']);
});

test('collect: no commit after the plan → base = P; outside files in P → P^; a given ref wins', () => {
  const root = repo();
  const start = commit(root, { 'README.md': 'x' }, 'start');
  const p = commit(root, { [PLAN]: plan() }, 'docs(plan)');
  assert.deepEqual(findBase(root, PLAN), { base: p, rule: 'P — no commit after the plan' });
  assert.equal(findBase(root, PLAN, start).base, start);

  const r2 = repo();
  const s2 = commit(r2, { 'README.md': 'x' }, 'start');
  commit(r2, { [PLAN]: plan(), 'src/early.js': '0' }, 'plan and code together');
  commit(r2, { 'src/a.js': '1' }, 'feat: a');
  const b2 = findBase(r2, PLAN);
  assert.equal(b2.base, s2);
  assert.match(b2.rule, /outside the task folder/);
});

test('collect: a root commit with the plan and code has no P^ — the base is the commit after it, never an error', () => {
  const root = repo();
  const p = commit(root, { [PLAN]: plan(), 'src/seed.js': '0' }, 'base: plan approved');
  commit(root, { 'src/a.js': '1' }, 'impl');
  const b = findBase(root, PLAN);
  assert.equal(b.base, p);
  assert.deepEqual(taskFiles(root, b.base).files, ['src/a.js']);
  assert.doesNotMatch(collect(root, PLAN), /^error:/m);
});

test('collect: files of a merge commit are not counted; uncommitted files are', () => {
  const root = repo();
  commit(root, { 'README.md': 'x' }, 'start');
  const p = commit(root, { [PLAN]: plan() }, 'docs(plan)');
  git(root, 'checkout', '-q', '-b', 'other');
  commit(root, { 'other/x.js': 'o' }, 'other work');
  git(root, 'checkout', '-q', 'main');
  commit(root, { 'src/a.js': '1' }, 'feat: a');
  git(root, '-c', 'user.name=t', '-c', 'user.email=t@t', 'merge', '-q', '--no-ff', '--no-edit', 'other');
  put(root, { 'src/dirty.js': 'd' });
  const t = taskFiles(root, findBase(root, PLAN).base);
  assert.ok(t.commits.some((c) => c.merge));
  assert.deepEqual(t.files, ['src/a.js', 'src/dirty.js']);
  assert.equal(findBase(root, PLAN).base, p);
});

test('collect: a committed file modified without staging is listed under its full path', () => {
  const root = repo();
  commit(root, { 'README.md': 'x' }, 'start');
  commit(root, { [PLAN]: plan() }, 'docs(plan)');
  commit(root, { 'src/a.js': '1' }, 'feat: a');
  put(root, { 'src/a.js': '2' });
  const t = taskFiles(root, findBase(root, PLAN).base);
  assert.deepEqual(t.dirty, ['src/a.js']);
  assert.deepEqual(t.files, ['src/a.js']);
});

test('collect: a missing tool is "not run", and a ./ plan path gives the same base', () => {
  const root = repo();
  commit(root, { 'README.md': 'x', 'phpunit.xml': '<phpunit/>' }, 'start');
  const p = commit(root, { [PLAN]: plan() }, 'docs(plan)');
  commit(root, { 'src/a.js': '1' }, 'feat: a');
  assert.match(collect(root, PLAN), /^test: \.\/vendor\/bin\/phpunit → not run \(\.\/vendor\/bin\/phpunit not found\)/m);
  assert.equal(findBase(root, './' + PLAN).base, findBase(root, PLAN).base);
  assert.equal(findBase(root, PLAN).base, p);
});

test('collect: a ./vendor/bin tool that exists is run (cmd.exe cannot launch a ./ path)', () => {
  const win = process.platform === 'win32';
  const root = repo();
  const body = win ? '@echo phpunit-ran\r\n' : '#!/bin/sh\necho phpunit-ran\n';
  commit(root, { 'README.md': 'x', 'phpunit.xml': '<phpunit/>', [win ? 'vendor/bin/phpunit.cmd' : 'vendor/bin/phpunit']: body }, 'start');
  if (!win) chmodSync(join(root, 'vendor/bin/phpunit'), 0o755);
  commit(root, { [PLAN]: plan() }, 'docs(plan)');
  commit(root, { 'src/a.js': '1' }, 'feat: a');
  const out = collect(root, PLAN);
  assert.match(out, /^test: \.\/vendor\/bin\/phpunit → pass/m);
  assert.match(out, /phpunit-ran/);
});

test('collect: test pass / fail from package.json, tests — no, nothing configured', () => {
  const ok = repo();
  commit(ok, { 'README.md': 'x', 'package.json': JSON.stringify({ scripts: { test: 'node -e "process.exit(0)"' } }) }, 'start');
  commit(ok, { [PLAN]: plan() }, 'docs(plan)');
  commit(ok, { 'src/a.js': '1' }, 'feat: a');
  const out = collect(ok, PLAN);
  assert.match(out, /^test: npm test → pass/m);
  assert.match(out, /^build: not run \(no build config\)/m);
  assert.match(out, /^lint: not run \(no lint config\)/m);
  assert.match(out, /^imports: not run/m);
  assert.match(out, /^Architecture gate: n\/a/m);

  const bad = repo();
  commit(bad, { 'README.md': 'x', 'package.json': JSON.stringify({ scripts: { test: 'node -e "console.log(\'boom\');process.exit(1)"' } }) }, 'start');
  commit(bad, { [PLAN]: plan() }, 'docs(plan)');
  commit(bad, { 'src/a.js': '1' }, 'feat: a');
  const fail = collect(bad, PLAN);
  assert.match(fail, /^test: npm test → fail/m);
  assert.match(fail, /boom/);

  const nf = repo();
  commit(nf, { 'README.md': 'x', 'package.json': JSON.stringify({ scripts: { test: 'node -e "console.log(\'user not found\');process.exit(1)"' } }) }, 'start');
  commit(nf, { [PLAN]: plan() }, 'docs(plan)');
  commit(nf, { 'src/a.js': '1' }, 'feat: a');
  assert.match(collect(nf, PLAN), /^test: npm test → fail/m);

  const off = repo();
  commit(off, { 'README.md': 'x', 'package.json': JSON.stringify({ scripts: { test: 'node -e "process.exit(1)"' } }) }, 'start');
  commit(off, { [PLAN]: plan('Settings: tests — no (none) · logging — minimal · docs — no') }, 'docs(plan)');
  assert.match(collect(off, PLAN), /^test: not run \(Settings tests — no\)/m);
});

test('collect: the architecture gate runs each MUST NOT check on the changed files', () => {
  const root = repo();
  commit(root, { 'docs/architecture.md': '- MUST NOT: ui imports db — check: `grep -n "from \'db\'"`\n- MUST NOT: layers leak — check: review\n' }, 'start');
  commit(root, { [PLAN]: plan() }, 'docs(plan)');
  commit(root, { 'src/ui.js': "import x from 'db'\n" }, 'feat: ui');
  const out = collect(root, PLAN);
  assert.match(out, /^Architecture gate: fail — - MUST NOT: ui imports db —, `src\/ui\.js:1` /m);
  assert.match(out, /^review: - MUST NOT: layers leak/m);
});

test('collect: the CLI prints the lines, and an unknown plan is an error with exit 1', () => {
  const root = repo();
  commit(root, { 'README.md': 'x' }, 'start');
  commit(root, { [PLAN]: plan() }, 'docs(plan)');
  const ok = spawnSync(process.execPath, [SCRIPT, PLAN], { cwd: root, encoding: 'utf8' });
  assert.equal(ok.status, 0);
  assert.match(ok.stdout, /^base: [0-9a-f]{7} — P — no commit after the plan/m);
  const bad = spawnSync(process.execPath, [SCRIPT, 'docs/sattva/none/plan.md'], { cwd: root, encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /^error: /m);
});

test('collect: a pass is reused only while the code is unchanged; a failure is measured again', () => {
  const root = repo();
  const runs = (s) => /^test: npm test → pass\b/m.test(s) && !/reused/.test(s);
  commit(root, { 'src/a.js': '1', 'package.json': JSON.stringify({ scripts: { test: 'node -e "process.exit(0)"' } }) }, 'start');
  commit(root, { [PLAN]: plan() }, 'docs(plan)');
  commit(root, { 'src/a.js': '2' }, 'feat: a');
  assert.ok(runs(collect(root, PLAN)), 'first run measures');
  assert.match(collect(root, PLAN), /^test: npm test → pass \(reused: code unchanged since that run\)/m);
  commit(root, { 'docs/sattva/2026-10-18-x/verify.md': 'x', 'docs/notes/n.md': 'x' }, 'docs: verify');
  assert.match(collect(root, PLAN), /^test: npm test → pass \(reused/m, 'task folder and docs do not count');
  writeFileSync(join(root, 'src/a.js'), '3');
  assert.ok(runs(collect(root, PLAN)), 'an uncommitted code change drops it');
  commit(root, { 'package.json': JSON.stringify({ scripts: { test: 'node -e "process.exit(1)"' } }) }, 'break');
  assert.match(collect(root, PLAN), /^test: npm test → fail/m);
  assert.match(collect(root, PLAN), /^test: npm test → fail/m, 'a failure is never reused');
});

test('collect: a check over the time limit is "not run", not a failure', () => {
  const root = repo();
  commit(root, { 'src/a.js': '1', 'package.json': JSON.stringify({ scripts: { test: 'node -e "setTimeout(()=>{},4000)"' } }) }, 'start');
  commit(root, { [PLAN]: plan() }, 'docs(plan)');
  const r = spawnSync(process.execPath, [SCRIPT, PLAN], { cwd: root, encoding: 'utf8', env: { ...process.env, SATTVA_CHECK_TIMEOUT_MS: '500' } });
  assert.match(r.stdout, /^test: npm test → not run \(timeout after 0\.5 s — raise SATTVA_CHECK_TIMEOUT_MS\)$/m);
});

test('collect: the first verify is a full run', () => {
  const root = repo();
  commit(root, { 'README.md': 'x' }, 'start');
  commit(root, { [PLAN]: taskPlan() }, 'docs(plan)');
  commit(root, { 'src/a.js': '1' }, 'feat: a');
  assert.match(collect(root, PLAN), /^delta: full — first verify$/m);
});

test('collect: a second run carries ok rows whose files did not change', () => {
  const { root, v1 } = looped();
  commit(root, { 'src/b.js': '2' }, 'fix: b');
  const out = collect(root, PLAN);
  assert.match(out, new RegExp(`^delta: since ${v1.slice(0, 7)} — 1 files changed since the last verify$`, 'm'));
  assert.doesNotMatch(out, /base moved/);
  assert.match(out, new RegExp(`^carried: Task 1 — ok — carried from verify ${v1.slice(0, 7)} — src/a\\.js:1 does it$`, 'm'));
  const judge = line(out, /^judge: /);
  for (const id of ['Task 2', 'Task 3', 'Task 4', 'Task 5']) assert.ok(judge.includes(id), `${id} in ${judge}`);
  assert.match(out, /^carried ids: Task 1$/m);
  const ls = out.split('\n');
  assert.ok(ls.findIndex((l) => l.startsWith('carried ids:')) < ls.indexOf(MARK));
  assert.ok(ls.indexOf(MARK) < ls.findIndex((l) => l.startsWith('carried: ')));
  assert.match(out, /^rules scope: files changed since [0-9a-f]{7} \+ files on the last run's failing rule lines: none$/m);
});

test('collect: a task whose files: names a folder or a short file name is judged again when a file under it changes', () => {
  const root = repo();
  commit(root, { 'README.md': 'x', [INTENT]: 'I-1 a\n' }, 'start');
  const base = commit(root, { [PLAN]: taskPlan('- [ ] 3. c — files: lib/ — check: npm test\n- [ ] 4. d — files: deep.js — check: npm test\n- [ ] 5. e — files: pkg — check: npm test\n') }, 'docs(plan)');
  commit(root, { 'src/a.js': '1', 'lib/x.js': '1', 'src/deep.js': '1', 'pkg/y.js': '1', 'src/notdeep.js': '1' }, 'feat');
  commit(root, { [VERIFY]: vmd(base, '- Task 1 — ok — fine\n- Task 3 — ok — the call works\n- Task 4 — ok — fine\n- Task 5 — ok — fine\n') }, 'docs: verify');
  commit(root, { 'lib/x.js': '2', 'src/deep.js': '2', 'pkg/y.js': '2' }, 'fix');
  const judge = line(judged({ root, base }), /^judge: /);
  for (const id of ['Task 3', 'Task 4', 'Task 5']) assert.ok(judge.includes(id), `${id} in ${judge}`);
  assert.ok(!judge.includes('Task 1'), judge);
  commit(root, { 'src/notdeep.js': '2' }, 'fix 2');
  const v2 = commit(root, { [VERIFY]: vmd(base, '- Task 4 — ok — fine\n') }, 'docs: verify 2');
  commit(root, { 'src/notdeep.js': '3' }, 'fix 3');
  assert.match(judged({ root, base }), new RegExp(`^carried: Task 4 — ok — carried from verify ${v2.slice(0, 7)}`, 'm'), 'deep.js is not a suffix of notdeep.js');
});

test('collect: a task whose files: is a glob is judged again when a matching file changes', () => {
  const root = repo();
  commit(root, { 'README.md': 'x', [INTENT]: 'I-1 a\n' }, 'start');
  const base = commit(root, { [PLAN]: taskPlan('- [ ] 3. c — files: skills/*/SKILL.md — check: npm test\n- [ ] 4. d — files: old/** — check: npm test\n- [ ] 5. e — files: docs/*.md — check: npm test\n') }, 'docs(plan)');
  commit(root, { 'skills/fix/SKILL.md': '1', 'old/a/b.yml': '1', 'docs/deep/x.md': '1' }, 'feat');
  commit(root, { [VERIFY]: vmd(base, '- Task 3 — ok — fine\n- Task 4 — ok — fine\n- Task 5 — ok — fine\n') }, 'docs: verify');
  commit(root, { 'skills/fix/SKILL.md': '2', 'old/a/b.yml': '2', 'docs/deep/x.md': '2' }, 'fix');
  const out = judged({ root, base });
  const judge = line(out, /^judge: /);
  for (const id of ['Task 3', 'Task 4']) assert.ok(judge.includes(id), `${id} in ${judge}`);
  assert.match(out, /^carried: Task 5 — ok/m, 'docs/*.md does not reach docs/deep/x.md');
});

test('collect: block-form Decisions and Unrequested count one finding per item; notes under "none" do not', () => {
  const { root, base } = looped();
  const block = '- Task 3 — wrong — a\nUnrequested:\n  - src/z.js — new file\n  - docs/x.md — extra\nDecisions:\n  - Decision: intent.md:I-2 — contradicted\n';
  commit(root, { [VERIFY]: vmd(base, block) }, 'verify 2');
  assert.match(history(root, PLAN)[2], /open 4 · new 3 · closed 0/);
  commit(root, { [VERIFY]: vmd(base, '- Task 3 — wrong — a\nDecisions: none — I grepped:\n  - Decision: old wording is honoured\nUnrequested: none (all traced)\n  - src/z.js traces to Task 1\n') }, 'verify 3');
  assert.match(history(root, PLAN)[3], /open 1 · new 0 · closed 3/);
});

test('collect: "Unrequested: none (…)" is not a finding', () => {
  const { root, base } = looped();
  commit(root, { [VERIFY]: vmd(base, '- Task 3 — wrong — a\nUnrequested: none (each changed file traces to a task)\n') }, 'verify 2');
  assert.match(history(root, PLAN)[2], /open 1 · new 0 · closed 0/);
});

test('collect: the delta Rules gate names the files of the last run\'s failing rule lines', () => {
  const { root, base } = looped({ verdict: 'PASS-UNPROVEN' });
  const v = commit(root, { [VERIFY]: vmd(base, '- Task 1 — ok — fine\nrule CLAUDE.md:3 — fail — src/a.js:4; src/b.js:7\n') }, 'docs: verify 2');
  commit(root, { 'src/c.js': '1' }, 'fix: c');
  assert.match(judged({ root, base }), new RegExp(`^rules scope: files changed since ${v.slice(0, 7)} \\+ files on the last run's failing rule lines: \`src/a\\.js\`, \`src/b\\.js\`$`, 'm'));
});

test('collect: --history with one committed run prints its trend line, never an error', () => {
  const { root } = looped();
  assert.equal(trend(root, PLAN).at(-1), 'trend: not converging');
  const cli = spawnSync(process.execPath, [SCRIPT, PLAN, '--history'], { cwd: root, encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stdout);
  assert.match(cli.stdout, /^trend: not converging$/m);
});

test('collect: after an accept commit the delta and carried rows name the run, not the accept', () => {
  const { root, base, v1 } = looped();
  commit(root, { [VERIFY]: `${vmd(base, REPORT)}Accepted unproven by me 2026-11-03: Task 3\n` }, 'docs(verify): accept x');
  commit(root, { 'src/b.js': '2' }, 'fix: b');
  const out = judged({ root, base });
  assert.match(out, new RegExp(`^delta: since ${v1.slice(0, 7)} — 1 files changed since the last verify$`, 'm'));
  assert.match(out, new RegExp(`^carried: Task 1 — ok — carried from verify ${v1.slice(0, 7)} — `, 'm'));
});

test('collect: three runs — a re-carried row keeps the sha of the run that judged it; a change to its file sends it back', () => {
  const { root, base, v1 } = looped();
  commit(root, { 'src/b.js': '2' }, 'fix: b');
  const carried = judged({ root, base }).split('\n').filter((l) => l.startsWith('carried: ')).join('\n');
  commit(root, { [VERIFY]: vmd(base, '- Task 2 — ok — src/b.js:1 works\n', { carried }) }, 'docs: verify 2');
  commit(root, { 'src/c.js': '1' }, 'feat: c');
  const third = judged({ root, base });
  assert.match(third, new RegExp(`^carried: Task 1 — ok — carried from verify ${v1.slice(0, 7)} — src/a\\.js:1 does it$`, 'm'));
  writeFileSync(join(root, 'src/a.js'), '2');
  const fourth = judged({ root, base });
  assert.ok(line(fourth, /^judge: /).includes('Task 1'));
  assert.doesNotMatch(fourth, /^carried: Task 1/m);
});

test('collect: full-run reasons — --full, another base; a merge, plan text and intent judge only what they touch', () => {
  let r = looped();
  assert.match(collect(r.root, PLAN, undefined, { full: true }), /^delta: full — --full$/m);
  assert.match(collect(r.root, PLAN, git(r.root, 'rev-list', '--max-parents=0', 'HEAD')), /^delta: full — base moved$/m);

  r = looped();
  git(r.root, 'checkout', '-q', '-b', 'other');
  commit(r.root, { 'other/x.js': 'o' }, 'other work');
  git(r.root, 'checkout', '-q', 'main');
  git(r.root, '-c', 'user.name=t', '-c', 'user.email=t@t', 'merge', '-q', '--no-ff', '--no-edit', 'other');
  assert.match(collect(r.root, PLAN), /^delta: since [0-9a-f]{7} — 0 files changed since the last verify; 1 more came in by merge \(not counted\)$/m, 'a merge alone is not a full run');

  r = looped();
  commit(r.root, { [PLAN]: taskPlan().replace('- [ ] 1. a', '- [x] 1. a').replace('Status: implementing', 'Status: verified') + '\n## Implementation notes\n- 2026-11-01 Task 1 — x\n' }, 'fix: notes');
  assert.match(collect(r.root, PLAN), /^delta: since /m, 'ticks, Status and notes are not a plan change');
  commit(r.root, { [PLAN]: taskPlan().replace('1. a', '1. a and more') }, 'plan edit');
  const pe = collect(r.root, PLAN);
  assert.match(pe, /^delta: since /m, 'a task text edit judges that task, not every row');
  assert.ok(ids(pe, /^judge: /).includes('Task 1'), line(pe, /^judge: /));
  assert.ok(line(pe, /^carried ids: /).includes('Task 2'), line(pe, /^carried ids: /));

  r = looped();
  commit(r.root, { [INTENT]: 'I-1 b\n' }, 'intent edit');
  const ie = collect(r.root, PLAN);
  assert.match(ie, /^delta: since /m);
  assert.ok(ids(ie, /^judge: /).includes('I-1'), line(ie, /^judge: /));
});

test('collect: merging main without own changes is no full run; a merged commit older than the task does not move the base', () => {
  const root = repo();
  commit(root, { 'README.md': 'x', [INTENT]: 'I-1 a\n' }, 'start');
  git(root, 'checkout', '-q', '-b', 'up');
  process.env.GIT_COMMITTER_DATE = process.env.GIT_AUTHOR_DATE = '2001-01-01T00:00:00Z'; // older than every task commit
  try { commit(root, { 'up/u.js': '1', 'src/__tests__/u.test.js': '1' }, 'upstream'); } finally { delete process.env.GIT_COMMITTER_DATE; delete process.env.GIT_AUTHOR_DATE; }
  git(root, 'checkout', '-q', 'main');
  const p = commit(root, { [PLAN]: taskPlan() }, 'docs(plan)');
  commit(root, { 'src/a.js': '1', 'src/b.js': '1' }, 'feat: a b');
  const v1 = commit(root, { [VERIFY]: vmd(p, REPORT) }, 'docs: verify 1');
  git(root, '-c', 'user.name=t', '-c', 'user.email=t@t', 'merge', '-q', '--no-ff', '--no-edit', 'up');
  assert.equal(findBase(root, PLAN).base, p, 'the base stays on the task line');
  const out = judged({ root, base: p });
  assert.doesNotMatch(out, /^delta: full/m);
  assert.match(out, new RegExp(`^delta: since ${v1.slice(0, 7)} — 0 files changed since the last verify; 2 more came in by merge \\(not counted\\)$`, 'm'));
  assert.match(out, /^carried: Task 1 — ok/m);
  assert.ok(!line(out, /^judge: /).includes('Task 1'), line(out, /^judge: /));
});
