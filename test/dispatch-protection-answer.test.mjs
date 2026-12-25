// dispatch protection — the answer: place, one per phase, bound to the code (I-23, I-24, I-25). Imports only dispatch.mjs and dispatch-protection-kit.mjs (the helpers every part shares) and reads no
// other repository file, so it can run in a Linux container. Every run sets CLAUDE_CONFIG_DIR: the real ~/.claude is never read.
// Split from dispatch-protection.test.mjs (plan fast-tests, Task 8); the assertions are the ones of that file.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, existsSync, symlinkSync, realpathSync, copyFileSync, chmodSync,
  unlinkSync, lstatSync, statSync, utimesSync, cpSync,
} from 'node:fs';
import { join, dirname, basename, parse, relative, delimiter, isAbsolute } from 'node:path';
import { tmpdir, homedir } from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as D from '../skills/verify/scripts/dispatch.mjs';
import { PLANF, WIN, agentCfg, answerDir, answersIn, autoCfg, bindCase, cfgIn, cli, env, git, link, made, manualCfg, marker, noFile, objects, partial, planRepo, prRepo, promptDir, replaceIn, repo, repoState, rev, superWithSub, tmp, worktree, write } from './dispatch-protection-kit.mjs';

after(() => { for (const d of made) try { rmSync(d, { recursive: true, force: true }); } catch { /* Windows file locks */ } });

test('I-23: auto, manual and --print, with a plan and without → output_file next to the prompt in claudeDir; git status unchanged', async () => {
  const m = planRepo();
  const before = repoState(m);
  for (const plan of [undefined, PLANF]) {
    const claude = tmp();
    cfgIn(claude, manualCfg([m]));
    const man = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude), plan });
    assert.equal(man.status, 'manual', JSON.stringify(man));
    assert.equal(man.answer, 'none');
    assert.ok(isAbsolute(man.output_file), man.output_file);
    assert.equal(dirname(man.output_file), dirname(man.prompt_file));
    assert.match(basename(man.output_file), /^dispatch-review\.[0-9a-f]{16}\.answer\.md$/);
    cfgIn(claude, autoCfg(marker(), [m]));
    const printed = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude), plan, print: true });
    assert.equal(printed.status, 'manual');
    assert.equal(dirname(printed.output_file), dirname(printed.prompt_file));
    const auto = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude), plan });
    assert.equal(auto.status, 'completed', JSON.stringify(auto));
    assert.equal(dirname(auto.output_file), answerDir(claude, m));
    assert.match(basename(auto.output_file), /^dispatch-review\.[0-9a-f]{16}\.answer\.md$/);
    assert.equal(readFileSync(auto.output_file, 'utf8'), 'ok\n');
    assert.equal(repoState(m), before, `plan ${plan}`);
  }
  // the CLI: one JSON line with the absolute path; the text output names it
  const claude = tmp();
  cfgIn(claude, autoCfg(marker(), [m]));
  const j = cli(m, env(claude), 'review', '--diff', 'unstaged', '--plan', PLANF, '--json');
  assert.equal(j.status, 0, j.stdout + j.stderr);
  assert.ok(D.inside(claude, j.j.output_file), j.j.output_file);
  const t = cli(m, env(claude), 'review', '--diff', 'unstaged', '--plan', PLANF);
  assert.ok(t.stdout.includes(`answer in ${j.j.output_file}`), t.stdout);
  assert.equal(repoState(m), before);
});

test('I-23: --out wins in auto and manual, also inside the repository; auto with --out leaves claudeDir alone', async () => {
  const m = planRepo();
  const claude = tmp();
  cfgIn(claude, autoCfg(marker(), [m]));
  for (const out of [join(tmp(), 'answer.md'), join(m, 'answers', 'review.md')]) {
    const r = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude), out });
    assert.equal(r.status, 'completed', JSON.stringify(r));
    assert.equal(r.output_file, out);
    assert.equal(readFileSync(out, 'utf8'), 'ok\n');
  }
  const rel = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude), out: 'answers/rel.md' });
  assert.equal(rel.output_file, join(m, 'answers', 'rel.md'));
  assert.ok(!existsSync(promptDir(claude)), 'auto with --out wrote into claudeDir');
  const manual = tmp();
  cfgIn(manual, manualCfg([m]));
  const man = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(manual), out: 'answers/manual.md' });
  assert.equal(man.status, 'manual');
  assert.equal(man.output_file, join(m, 'answers', 'manual.md'));
  assert.equal(man.answer, 'none');
});

test('I-23: claudeDir inside the repository — auto without --out → state-in-repo before the run; --config outside with --out → completed', async () => {
  const m = repo();
  const mark = marker();
  const file = cfgIn(tmp(), autoCfg(mark, [m]));
  const inside = join(m, 'claude');
  const before = repoState(m);
  const r = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(inside), config: file });
  assert.equal(r.reason, 'state-in-repo', JSON.stringify(r));
  assert.ok(!existsSync(mark), 'the agent ran');
  assert.equal(repoState(m), before);
  const j = cli(m, env(inside), 'review', '--diff', 'unstaged', '--config', file, '--json');
  assert.equal(j.status, 1);
  assert.equal(j.stdout.trim().split('\n').length, 1);
  assert.equal(j.j.reason, 'state-in-repo');
  const out = join(tmp(), 'answer.md');
  const ok = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(inside), config: file, out });
  assert.equal(ok.status, 'completed', JSON.stringify(ok));
  assert.equal(readFileSync(out, 'utf8'), 'ok\n');
  assert.ok(!existsSync(inside), 'something was created in the repository');
});

test('I-24: auto keeps one answer per phase — a second success on other code replaces it; other phases, worktrees and files stay', async () => {
  const m = repo();
  const w = worktree(m);
  const claude = tmp();
  agentCfg(claude, m, 'process.stdout.write("answer " + Math.random() + "\\n");');
  const folder = answerDir(claude, m);
  const otherPhase = write(join(folder, 'dispatch-check.0123456789abcdef.answer.md'), 'check answer');
  const foreign = write(join(folder, 'notes.txt'), 'mine');
  const otherWt = write(join(answerDir(claude, w), 'dispatch-review.0123456789abcdef.answer.md'), 'other worktree');
  const old = write(join(folder, 'dispatch-review.fedcba9876543210.answer.md'), 'old answer');
  const a = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude) });
  assert.equal(a.status, 'completed', JSON.stringify(a));
  assert.ok(!existsSync(old), 'an earlier answer of the phase stayed');
  const first = readFileSync(a.output_file, 'utf8');
  write(join(m, 'a.txt'), 'changed\n');
  const b = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude) });
  assert.equal(b.status, 'completed', JSON.stringify(b));
  assert.notEqual(b.output_file, a.output_file);
  assert.deepEqual(answersIn(folder).filter((n) => n.startsWith('dispatch-review.')), [basename(b.output_file)]);
  assert.notEqual(readFileSync(b.output_file, 'utf8'), first);
  for (const [f, text] of [[otherPhase, 'check answer'], [foreign, 'mine'], [otherWt, 'other worktree']]) assert.equal(readFileSync(f, 'utf8'), text, f);
});

test('I-24, I-25, I-15: after a success, a run with exit, timeout, an empty answer or code the agent changed leaves no answer; output_file null', async () => {
  const m = repo();
  const fails = [
    ['exit', 'process.stdout.write("partial\\n"); process.exit(3);', {}],
    ['timeout', 'process.stdout.write("partial\\n"); setInterval(() => {}, 1000);', { timeoutMs: 500 }],
    ['empty-output', '', {}],
    ['target-changed', `import { appendFileSync } from "node:fs"; appendFileSync(${JSON.stringify(join(m, 'a.txt'))}, "agent edit\\n"); process.stdout.write("agent answer\\n");`, {}],
  ];
  for (const [reason, src, phase] of fails) {
    const claude = tmp();
    agentCfg(claude, m, 'process.stdout.write("good answer\\n");');
    const ok = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude) });
    assert.equal(ok.status, 'completed', `${reason}: ${JSON.stringify(ok)}`);
    agentCfg(claude, m, src, phase);
    const r = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude) });
    assert.equal(r.status, 'error', reason);
    assert.equal(r.reason, reason, JSON.stringify(r));
    assert.equal(r.output_file, null, reason);
    assert.ok(!existsSync(ok.output_file), `${reason}: the old answer stayed`);
    assert.deepEqual(answersIn(answerDir(claude, m)), [], reason);
    if (reason === 'target-changed') {
      assert.match(r.stdout, /agent answer/); // passed on, not saved
      const j = cli(m, env(claude), 'review', '--diff', 'unstaged', '--json');
      assert.equal(j.status, 1);
      assert.equal(j.stdout.trim().split('\n').length, 1);
      assert.equal(j.j.reason, 'target-changed');
      assert.deepEqual(answersIn(answerDir(claude, m)), []);
    }
  }
  // --out: an error leaves the earlier file at that path as it was
  const claude = tmp();
  const out = write(join(tmp(), 'answer.md'), 'previous answer');
  agentCfg(claude, m, 'process.stdout.write("x\\n"); process.exit(3);');
  const r = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude), out });
  assert.equal(r.reason, 'exit');
  assert.equal(readFileSync(out, 'utf8'), 'previous answer');
});

test('I-24: manual keeps one answer — of two stale ones the newest, of the current and a newer stale one the current', async () => {
  const m = repo();
  const claude = tmp();
  cfgIn(claude, manualCfg([m]));
  const call = () => D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude) });
  const a = await call();
  const folder = dirname(a.output_file);
  const now = Date.now() / 1000;
  const older = write(join(folder, 'dispatch-review.1111111111111111.answer.md'), 'older');
  const newer = write(join(folder, 'dispatch-review.2222222222222222.answer.md'), 'newer');
  utimesSync(older, now - 100, now - 100);
  utimesSync(newer, now - 10, now - 10);
  const b = await call();
  assert.equal(b.answer, 'stale');
  assert.deepEqual(answersIn(folder), [basename(newer)]);
  write(a.output_file, 'current answer');
  utimesSync(a.output_file, now - 1000, now - 1000); // older than the stale one
  const c = await call();
  assert.equal(c.answer, 'current');
  assert.equal(c.output_file, a.output_file);
  assert.deepEqual(answersIn(folder), [basename(a.output_file)]);
  assert.match(D.formatText(c), /^Answer: current — /m);
});

test('I-24 POSIX: the answer file is 600 (next to the prompt and at --out)', { skip: WIN && 'POSIX only: no Unix file modes on win32' }, async () => {
  const m = repo();
  const claude = tmp();
  cfgIn(claude, autoCfg(marker(), [m]));
  const r = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude) });
  assert.equal(r.status, 'completed', JSON.stringify(r));
  assert.equal(statSync(r.output_file).mode & 0o777, 0o600);
  const out = join(tmp(), 'answer.md');
  await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude), out });
  assert.equal(statSync(out).mode & 0o777, 0o600);
});

test('I-24: a link at the answer place is removed before the run, also when the run fails; the file it points to is unchanged', async (t) => {
  const m = repo();
  const claude = tmp();
  const cfg = autoCfg(marker(), [m]); // the same settings throughout: the same ID, the same answer place
  cfgIn(claude, cfg);
  const a = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude) });
  assert.equal(a.status, 'completed', JSON.stringify(a));
  const victim = write(join(tmp(), 'victim.txt'), 'victim');
  unlinkSync(a.output_file);
  try { symlinkSync(victim, a.output_file, 'file'); } catch (e) { t.skip(`no right to create a file symlink here (${e.code})`); return; }
  const failing = write(join(tmp(), 'fail.mjs'), 'process.exit(3);');
  const again = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude) });
  assert.equal(again.status, 'completed', JSON.stringify(again));
  assert.equal(again.output_file, a.output_file);
  assert.ok(!lstatSync(again.output_file).isSymbolicLink());
  assert.equal(readFileSync(victim, 'utf8'), 'victim');
  // a failed run: the link goes before the agent starts
  unlinkSync(again.output_file);
  symlinkSync(victim, again.output_file, 'file');
  cfgIn(claude, { ...cfg, agents: { m: { command: `"${process.execPath}" "${failing}"` } } });
  const bad = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude) });
  assert.equal(bad.reason, 'exit', JSON.stringify(bad));
  assert.ok(noFile(again.output_file), 'the link stayed after a failed run');
  assert.equal(readFileSync(victim, 'utf8'), 'victim');
});

test('I-25: verify.md next to the plan and the Sattva records in the plan (Coverage after Project rules check, Status in the Level line) keep the answer current', async () => {
  const verifyMd = 'docs/p/verify.md';
  await bindCase('verify.md created, added, committed', [
    ({ m }) => write(join(m, verifyMd), 'Verdict: FAIL\n'),
    ({ m }) => git(m, 'add', verifyMd),
    ({ m }) => git(m, 'commit', '-qm', 'verify'),
  ], { expect: 'current' });
  await bindCase('Coverage and Status edited, added, committed', [
    ({ m }) => replaceIn(m, PLANF, 'Coverage: 1/1 = 100%', 'Coverage: 0/1 = 0%'),
    ({ m }) => replaceIn(m, PLANF, 'Status: implementing', 'Status: verified'),
    ({ m }) => git(m, 'add', PLANF),
    ({ m }) => git(m, 'commit', '-qm', 'records'),
  ], { expect: 'current' });
  const coverage = 'Coverage: 1/1 = 100% (partial counts 0.5) · verdict: PASS · 2026-12-01\n';
  await bindCase('a Coverage line added for the first time', ({ m }) => replaceIn(m, PLANF, 'none\n', `none\n${coverage}`), {
    expect: 'current',
    setup: ({ m }) => { replaceIn(m, PLANF, coverage, ''); git(m, 'commit', '-qam', 'no coverage'); },
  });
});

test('I-25: an empty file or a folder at the answer place is not current; with --out the answer is always none', async () => {
  const m = repo();
  const claude = tmp();
  cfgIn(claude, manualCfg([m]));
  const call = (o = {}) => D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude), ...o });
  const a = await call();
  writeFileSync(a.output_file, '');
  const b = await call();
  assert.notEqual(b.answer, 'current');
  assert.equal(b.output_file, a.output_file);
  assert.ok(!existsSync(a.output_file), 'an empty file is no answer: manual mode removes it');
  mkdirSync(a.output_file);
  const c = await call();
  assert.notEqual(c.answer, 'current');
  assert.ok(statSync(a.output_file).isDirectory(), 'the folder was removed');
  const out = write(join(tmp(), 'answer.md'), 'an answer saved by hand');
  const d = await call({ out });
  assert.equal(d.answer, 'none');
  assert.equal(d.output_file, out);
});

test('I-25, I-15: outside git and with no commit — auto → no-target before the run (also with --out), manual → output_file null', async () => {
  const fresh = tmp();
  git(fresh, 'init', '-q');
  const cases = [['no commit', fresh]];
  const loose = tmp();
  if (git(loose, 'rev-parse', '--show-toplevel').status !== 0) cases.push(['outside git', loose]);
  for (const [label, dir] of cases) {
    const mark = marker();
    const claude = tmp();
    cfgIn(claude, autoCfg(mark, [dir]));
    for (const out of [undefined, join(tmp(), 'answer.md')]) {
      const r = await D.dispatch('review', { diff: 'unstaged', cwd: dir, env: env(claude), out });
      assert.equal(r.reason, 'no-target', `${label} ${out}: ${JSON.stringify(r)}`);
      assert.ok(!existsSync(mark), `${label}: the agent ran`);
      if (out) assert.ok(!existsSync(out), label);
    }
    const j = cli(dir, env(claude), 'review', '--diff', 'unstaged', '--json');
    assert.equal(j.status, 1, label);
    assert.equal(j.stdout.trim().split('\n').length, 1, label);
    assert.equal(j.j.reason, 'no-target', label);
    const manual = tmp();
    cfgIn(manual, manualCfg([dir]));
    const m = await D.dispatch('review', { diff: 'unstaged', cwd: dir, env: env(manual) });
    assert.equal(m.status, 'manual', `${label}: ${JSON.stringify(m)}`);
    assert.equal(m.output_file, null, label);
    assert.equal(m.answer, 'none', label);
  }
});

test('I-25: computing the ID writes nothing — git status, git count-objects -v and the index stay the same', async () => {
  const { s, sub } = superWithSub();
  write(join(s, 'a.txt'), 'edited\n');
  write(join(s, 'staged.txt'), 'staged\n');
  git(s, 'add', 'staged.txt');
  write(join(s, 'new.txt'), 'new\n');
  write(join(sub, 'a.txt'), 'edited in the submodule\n');
  const state = () => [s, sub].map((d) => repoState(d) + git(d, 'count-objects', '-v').stdout).join('\n');
  const index = () => [join(s, '.git', 'index'), join(s, '.git', 'modules', 'sub', 'index')].map((f) => statSync(f).mtimeMs);
  const before = state();
  const idx = index();
  const one = D.treeState(s);
  assert.match(one, /^[0-9a-f]{64}$/);
  assert.equal(D.treeState(s), one);
  const claude = tmp();
  cfgIn(claude, manualCfg([s]));
  const r = await D.dispatch('review', { diff: 'unstaged', cwd: s, env: env(claude) });
  assert.equal(r.status, 'manual', JSON.stringify(r));
  assert.ok(r.output_file);
  assert.deepEqual(index(), idx);
  assert.equal(state(), before);
});

test('I-26, I-25: a PR answer stays current when files on disk change — treeState is not in its ID', async () => {
  const { m, B, H } = prRepo();
  const claude = tmp();
  cfgIn(claude, manualCfg([m]));
  const a = await D.dispatch('review', { cwd: m, env: env(claude), base: B, head: H });
  assert.equal(a.status, 'manual', JSON.stringify(a));
  writeFileSync(a.output_file, 'PR answer\n');
  write(join(m, 'a.txt'), 'edited on disk\n');
  write(join(m, 'new.txt'), 'new\n');
  const b = await D.dispatch('review', { cwd: m, env: env(claude), base: B, head: H });
  assert.equal(b.answer, 'current');
  assert.equal(b.output_file, a.output_file);
});
