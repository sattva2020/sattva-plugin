// dispatch protection — output and arguments, what review hands over (I-31, I-32, I-33, I-26, I-27). Imports only dispatch.mjs and dispatch-protection-kit.mjs (the helpers every part shares) and reads no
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
import { ANSWER, BAD, FAKE, LINES, LS, MIB, MIB_AGENT, PS, SCRIPT, agentCfg, allPhases, autoCfg, captureCmd, cfgIn, cli, delayModule, env, envAgent, git, listed, made, manualCfg, marker, noGitVars, objects, oneResult, partial, prRepo, promptDir, read, readJson, repo, runAndReport, shared, tmp, unquote, write } from './dispatch-protection-kit.mjs';

after(() => { for (const d of made) try { rmSync(d, { recursive: true, force: true }); } catch { /* Windows file locks */ } });

test('I-32: a letter split across chunks (0xD0, a pause, 0x9F) stays П in the answer and in the error text, never U+FFFD', async () => {
  const m = repo();
  const split = (stream, code) => `const s = process.${stream}; s.write(Buffer.from([0xd0])); setTimeout(() => { s.write(Buffer.from([0x9f, 0x0a])); process.exitCode = ${code}; }, 300);`;
  const claude = tmp();
  agentCfg(claude, m, split('stdout', 0));
  const out = join(tmp(), 'answer.md');
  const ok = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude), out });
  assert.equal(ok.status, 'completed', JSON.stringify(ok));
  assert.equal(readFileSync(out, 'utf8'), 'П\n');
  const j = cli(m, env(claude), 'review', '--diff', 'unstaged', '--json');
  assert.equal(j.j.status, 'completed', j.stdout + j.stderr);
  assert.equal(readFileSync(j.j.output_file, 'utf8'), 'П\n');
  assert.ok(!j.stderr.includes(BAD), j.stderr);
  const failing = tmp();
  agentCfg(failing, m, split('stderr', 3));
  const e = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(failing) });
  assert.equal(e.reason, 'exit', JSON.stringify(e));
  assert.equal(e.error, 'П');
});

test('I-32: the 1 MiB cut in the middle of a surrogate pair leaves no U+FFFD and adds nothing after it; truncated: true', async () => {
  const src = `process.stdout.write("a".repeat(${MIB - 1}) + String.fromCodePoint(0x1f600) + "z".repeat(5000));`;
  const r = await D.runChild(process.execPath, ['-e', src], { cwd: tmp(), timeoutMs: 60000, env: process.env });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.truncated, true);
  assert.equal(r.stdout, 'a'.repeat(MIB - 1));
  const m = repo();
  const claude = tmp();
  agentCfg(claude, m, src);
  const out = join(tmp(), 'answer.md');
  const d = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude), out });
  assert.equal(d.status, 'completed', JSON.stringify(d));
  assert.equal(d.truncated, true);
  const saved = readFileSync(out, 'utf8');
  assert.ok(saved.startsWith('a'.repeat(MIB - 1)));
  assert.ok(!saved.includes(BAD), 'U+FFFD in the answer');
  assert.ok(!saved.includes('z'), 'text after the cut was added');
  // exactly 1 MiB is not a cut
  const whole = await D.runChild(process.execPath, ['-e', MIB_AGENT], { cwd: tmp(), timeoutMs: 60000, env: process.env });
  assert.equal(whole.truncated, false);
  assert.equal(whole.stdout, ANSWER);
});

test('I-32, I-15: exit 0 with no output or only whitespace → empty-output, with and without a plan; no answer file; one JSON line, exit 1', async () => {
  const m = repo();
  write(join(m, 'docs', 'p', 'plan.md'), '# Plan\n');
  for (const [label, src] of [['nothing', ''], ['whitespace', 'process.stdout.write(" \\n\\t\\r\\n");']]) {
    const claude = tmp();
    agentCfg(claude, m, src);
    for (const plan of [undefined, 'docs/p/plan.md']) {
      const r = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude), plan });
      assert.equal(r.status, 'error', `${label} ${plan}: ${JSON.stringify(r)}`);
      assert.equal(r.reason, 'empty-output', `${label} ${plan}`);
      assert.equal(r.exit_code, 0);
      assert.equal(r.output_file, null);
      assert.ok(!existsSync(join(m, 'docs', 'p', 'dispatch-review.md')), `${label} ${plan}: an answer file was written`);
    }
    const c = cli(m, env(claude), 'review', '--diff', 'unstaged', '--plan', 'docs/p/plan.md', '--json');
    assert.equal(c.status, 1, label);
    assert.equal(c.stdout.trim().split('\n').length, 1, label);
    assert.equal(c.j.reason, 'empty-output', label);
  }
});

test('I-32: --import delays every stdout / stderr write of dispatch by 200 ms → the JSON line and the 1 MiB answer arrive whole, the exit code is right', () => {
  const m = repo();
  const delay = delayModule('stdout', 'stderr');
  for (const [code, status, exit] of [[0, 'completed', 0], [3, 'error', 1]]) {
    const claude = tmp();
    agentCfg(claude, m, `${MIB_AGENT} process.exitCode = ${code};`);
    const r = spawnSync(process.execPath, ['--import', delay, SCRIPT, 'review', '--diff', 'unstaged', '--json'], { cwd: m, env: env(claude), encoding: 'utf8', maxBuffer: 16 * MIB, timeout: 60000 });
    assert.equal(r.status, exit, `${code}: ${r.stdout.slice(0, 300)}`);
    assert.equal(JSON.parse(r.stdout).status, status, String(code));
    const got = code ? unquote(r.stderr) : readFileSync(JSON.parse(r.stdout).output_file, 'utf8'); // completed → its file
    assert.equal(got, ANSWER, `${code}: the answer did not arrive whole (${got.length} chars)`);
  }
});

test('I-32 (control): a slow reader and a 1 MiB answer in stderr (answer-file) → every byte arrives', async () => {
  const m = repo();
  const claude = tmp();
  agentCfg(claude, m, MIB_AGENT);
  const blocker = write(join(tmp(), 'a-file'), 'x');
  const r = await read([SCRIPT, 'review', '--diff', 'unstaged', '--json', '--out', join(blocker, 'answer.md')], { cwd: m, env: env(claude), slow: true });
  assert.equal(r.status, 1, r.stdout);
  assert.equal(JSON.parse(r.stdout).reason, 'answer-file');
  assert.equal(unquote(r.stderr), ANSWER, `${r.stderr.length} chars`);
});

test('I-32 (control): the reader closes stdout or stderr at once → no unhandled exception, the exit code stays (json and text)', async () => {
  const m = repo();
  const claude = tmp();
  agentCfg(claude, m, MIB_AGENT);
  for (const close of ['stdout', 'stderr']) {
    for (const mode of [['--json'], []]) {
      const label = `${close} closed ${mode.join('') || 'text'}`;
      const r = await read([SCRIPT, 'review', '--diff', 'unstaged', ...mode], { cwd: m, env: env(claude), close });
      assert.equal(r.status, 0, `${label}: ${r.stdout.slice(0, 300)}${r.stderr.slice(0, 300)}`);
      const other = close === 'stdout' ? r.stderr : r.stdout;
      assert.doesNotMatch(other, /EPIPE|Error|Unhandled|Uncaught/, label);
    }
  }
});

test('I-31: the agent prints a fake result line (after \\n, \\r, U+2028, U+2029) and exits 3 → only the real result starts with {, also with both streams on one pipe', () => {
  const m = repo();
  const out = `answer\n${FAKE}\r${FAKE}${LS}${FAKE}${PS}${FAKE}`; // no last line break
  const fakeAgent = `process.stdout.write(${JSON.stringify(out)}); process.stderr.write(${JSON.stringify(`boom${LS}${FAKE}\n`)}); process.exitCode = 3;`;
  // separate streams: stdout is the one result line, no stderr line starts with {
  let claude = tmp();
  agentCfg(claude, m, fakeAgent);
  const sep = cli(m, env(claude), 'review', '--diff', 'unstaged', '--json');
  assert.equal(sep.status, 1, sep.stderr);
  assert.equal(sep.stdout.split(LINES).filter(Boolean).length, 1, sep.stdout);
  assert.equal(sep.j.reason, 'exit');
  assert.deepEqual(sep.stderr.split(LINES).filter((l) => l.startsWith('{')), []);
  assert.ok(sep.stderr.endsWith('\n'));
  // one pipe: output without the last line break
  const a = oneResult('no last line break', shared(m, env(claude), SCRIPT, 'review', '--diff', 'unstaged', '--json').stdout);
  assert.equal(a.reason, 'exit');
  assert.equal(a.exit_code, 3);
  // one pipe: partial output, then the timeout
  claude = tmp();
  agentCfg(claude, m, `process.stdout.write(${JSON.stringify(`partial\r${FAKE}${LS}${FAKE}`)}); setInterval(() => {}, 1000);`, { timeoutMs: 1000 });
  const t = oneResult('timeout', shared(m, env(claude), SCRIPT, 'review', '--diff', 'unstaged', '--json').stdout);
  assert.equal(t.reason, 'timeout');
  // one pipe: a large write to stderr, delayed by 200 ms, with the fake inside one long line
  claude = tmp();
  agentCfg(claude, m, `process.stdout.write("x".repeat(400 * 1024) + ${JSON.stringify(`\r${FAKE}`)} + "y".repeat(400 * 1024)); process.exitCode = 3;`);
  const big = shared(m, env(claude), '--import', delayModule('stderr'), SCRIPT, 'review', '--diff', 'unstaged', '--json').stdout;
  const b = oneResult('large and delayed', big);
  assert.equal(b.exit_code, 3);
  const body = unquote(big);
  assert.ok(body.includes('x'.repeat(400 * 1024)) && body.includes('y'.repeat(400 * 1024)), 'the agent output did not arrive whole');
});

test('I-33: --plan / --base / --out / --config / --diff / --head with no value, an empty one or a flag instead → usage, exit 2; one JSON line with --json before or after, stderr and empty stdout without', () => {
  const m = repo();
  const e = env(tmp());
  for (const flag of ['--plan', '--base', '--out', '--config', '--diff', '--head']) {
    for (const rest of [['--json', flag], [flag, '--json'], [flag, '', '--json'], ['--json', flag, ''], ['--json', flag, '--print'], [flag, '--print', '--json']]) {
      const label = rest.join(' ');
      const r = cli(m, e, 'review', ...rest);
      assert.equal(r.status, 2, label);
      assert.equal(r.stdout.split('\n').length, 2, `${label}: ${r.stdout}`);
      const { error, ...head } = r.j || {};
      assert.deepEqual(head, { schema_version: 1, phase: 'review', status: 'error', reason: 'usage' }, label);
      assert.ok(error.startsWith(`${flag} needs a value`), label);
    }
    for (const rest of [[flag], [flag, ''], [flag, '--print']]) {
      const label = rest.join(' ');
      const r = cli(m, e, 'review', ...rest);
      assert.equal(r.status, 2, label);
      assert.equal(r.stdout, '', label);
      assert.match(r.stderr, /needs a value/, label);
    }
  }
});

test('I-33: unknown flag, an extra argument, no phase → one JSON line with --json (phase only when the first argument is a phase); stderr and empty stdout without', () => {
  const m = repo();
  const e = env(tmp());
  for (const [args, phase] of [[['review', '--nope'], 'review'], [['--nope', 'review'], null], [['review', 'extra'], 'review'], [[], null], [['plan', 'extra'], null]]) {
    const label = args.join(' ') || '(none)';
    const j = cli(m, e, ...args, '--json');
    assert.equal(j.status, 2, label);
    assert.equal(j.stdout.split('\n').length, 2, `${label}: ${j.stdout}`);
    assert.equal(j.j.phase, phase, label);
    assert.equal(j.j.status, 'error', label);
    assert.equal(j.j.reason, 'usage', label);
    const t = cli(m, e, ...args);
    assert.equal(t.status, 2, label);
    assert.equal(t.stdout, '', label);
    assert.match(t.stderr, /^dispatch: /, label);
  }
});

test('I-33: --prompt takes the next word as is: "--json" is the prompt (text output), "--x" --json gives JSON; --prompt without a value is an error', () => {
  const m = repo();
  const claude = tmp();
  const out = join(tmp(), 'cap.json');
  cfgIn(claude, { mode: 'auto', projects: [m], phases: { review: { agent: 'c' } }, agents: { c: { command: captureCmd(out) } } });
  const t = cli(m, env(claude), 'review', '--diff', 'unstaged', '--prompt', '--json');
  assert.equal(t.status, 0, t.stderr);
  assert.equal(t.j, null, 'JSON output');
  assert.match(t.stdout, /^dispatch review: completed/);
  assert.equal(readJson(out).stdin, '--json');
  const j = cli(m, env(claude), 'review', '--diff', 'unstaged', '--prompt', '--x', '--json');
  assert.equal(j.status, 0, j.stderr);
  assert.equal(j.j.status, 'completed');
  assert.equal(readJson(out).stdin, '--x');
  rmSync(out);
  const nj = cli(m, env(claude), 'review', '--diff', 'unstaged', '--json', '--prompt');
  assert.equal(nj.status, 2);
  assert.equal(nj.j.reason, 'usage');
  assert.match(nj.j.error, /--prompt needs a value/);
  const nt = cli(m, env(claude), 'review', '--diff', 'unstaged', '--prompt');
  assert.equal(nt.status, 2);
  assert.equal(nt.stdout, '');
  assert.match(nt.stderr, /--prompt needs a value/);
  assert.ok(!existsSync(out), 'the agent ran');
});

test('I-26: the PR prompt names git diff <base>...<head> and git show <head>:<path>, forbids the disk, has no HEAD; disk edits change neither prompt nor key', async () => {
  const { m, B, H } = prRepo();
  const claude = tmp();
  cfgIn(claude, manualCfg([m]));
  const a = await D.dispatch('review', { cwd: m, env: env(claude), base: B, head: H });
  assert.equal(a.status, 'manual', JSON.stringify(a));
  const prompt = readFileSync(a.prompt_file, 'utf8');
  assert.ok(prompt.includes(`\`git diff ${B}...${H}\``), prompt);
  assert.ok(prompt.includes(`git show ${H}:<path>`), prompt);
  assert.match(prompt, /do not read files from the disk/);
  assert.match(prompt, /do not run git checkout or git fetch/);
  assert.doesNotMatch(prompt, /HEAD/);
  assert.doesNotMatch(prompt, /git diff HEAD/);
  const key = D.reviewTarget({ phase: 'review', opts: { base: B, head: H }, root: m }).key;
  assert.ok(key.includes(B) && key.includes(H), key);
  // the working tree changes (a tracked file edited, a new file): the PR prompt and key stay
  write(join(m, 'a.txt'), 'edited on disk\n');
  write(join(m, 'new.txt'), 'new\n');
  const b = await D.dispatch('review', { cwd: m, env: env(claude), base: B, head: H });
  assert.equal(readFileSync(b.prompt_file, 'utf8'), prompt);
  assert.equal(D.reviewTarget({ phase: 'review', opts: { base: B, head: H }, root: m }).key, key);
});

test('I-26: manualLine for a PR — the exact sh and PowerShell forms; without pr nothing is added', () => {
  assert.equal(
    D.manualLine({ file: '/usr/bin/x', args: ['a b', '-'], promptFile: '/c/p.md', platform: 'linux', pr: true }),
    "GIT_NO_LAZY_FETCH=1 GIT_ALLOW_PROTOCOL=none /usr/bin/x 'a b' - < /c/p.md",
  );
  assert.equal(
    D.manualLine({ file: 'C:\\n\\x.exe', args: ['-'], promptFile: 'C:\\c\\p.md', platform: 'win32', pr: true }),
    "$env:NoDefaultCurrentDirectoryInExePath='1'; $OutputEncoding=[Text.UTF8Encoding]::new($false); "
      + '$sattvaLazy=$env:GIT_NO_LAZY_FETCH; $sattvaProto=$env:GIT_ALLOW_PROTOCOL; '
      + "try { $env:GIT_NO_LAZY_FETCH='1'; $env:GIT_ALLOW_PROTOCOL='none'; Get-Content -Raw -Encoding UTF8 -LiteralPath 'C:\\c\\p.md' | & 'C:\\n\\x.exe' '-' } "
      + 'finally { $env:GIT_NO_LAZY_FETCH=$sattvaLazy; $env:GIT_ALLOW_PROTOCOL=$sattvaProto }',
  );
  for (const platform of ['linux', 'win32']) {
    assert.doesNotMatch(D.manualLine({ file: 'x', args: [], promptFile: 'p', platform }), /GIT_NO_LAZY_FETCH|GIT_ALLOW_PROTOCOL/, platform);
  }
});

test('I-26, I-15: a missing base, a missing head or no common history → pr-not-local in manual and auto: no marker, no prompt file; one JSON line, exit 1', async () => {
  const { m, B, H, O } = prRepo();
  const ghost = 'f'.repeat(40);
  for (const [label, base, head] of [['no base', ghost, H], ['no head', B, ghost], ['no common history', O, H], ['sha-256 length, missing', B, 'e'.repeat(64)]]) {
    const mark = marker();
    const auto = tmp();
    cfgIn(auto, autoCfg(mark, [m]));
    const r = await D.dispatch('review', { cwd: m, env: env(auto), base, head });
    assert.equal(r.status, 'error', `${label}: ${JSON.stringify(r)}`);
    assert.equal(r.reason, 'pr-not-local', label);
    assert.ok(!existsSync(mark), `${label}: the agent ran`);
    const man = tmp();
    cfgIn(man, manualCfg([m]));
    const p = await D.dispatch('review', { cwd: m, env: env(man), base, head });
    assert.equal(p.reason, 'pr-not-local', label);
    assert.ok(!existsSync(promptDir(man)), `${label}: a prompt file was written`);
    assert.ok(!existsSync(promptDir(auto)), label);
  }
  const claude = tmp();
  cfgIn(claude, manualCfg([m]));
  const j = cli(m, env(claude), 'review', '--base', ghost, '--head', H, '--json');
  assert.equal(j.status, 1);
  assert.equal(j.stdout.split('\n').length, 2, j.stdout);
  assert.equal(j.j.reason, 'pr-not-local');
});

test('I-26: partial copy — no file contents, then no commit → pr-not-local, nothing fetched; plain git diff / cat-file do fetch (the check is not empty)', async () => {
  const { dst, B, H, H2 } = partial();
  const mark = marker();
  const auto = tmp();
  cfgIn(auto, autoCfg(mark, [dst]));
  const man = tmp();
  cfgIn(man, manualCfg([dst]));
  for (const [label, head] of [['no file contents', H], ['no commit', H2]]) {
    const before = objects(dst);
    for (const claude of [auto, man]) {
      const r = await D.dispatch('review', { cwd: dst, env: noGitVars(env(claude)), base: B, head });
      assert.equal(r.reason, 'pr-not-local', `${label}: ${JSON.stringify(r)}`);
    }
    assert.deepEqual(objects(dst), before, `${label}: objects were fetched`);
    assert.ok(!existsSync(mark), label);
    assert.ok(!existsSync(promptDir(man)), label);
    // without the two variables git fetches what is missing
    if (head === H) {
      assert.equal(git(dst, 'diff', '--shortstat', `${B}...${H}`).status, 0);
      assert.ok(objects(dst).missing < before.missing, 'plain git diff fetched nothing: the check proves nothing');
    } else {
      assert.equal(git(dst, 'cat-file', '-e', `${H2}^{commit}`).status, 0);
      assert.ok(objects(dst).have > before.have, 'plain git cat-file fetched nothing: the check proves nothing');
    }
  }
});

test('I-26: the shown PR command (sh / powershell.exe) gives the agent both variables, restores them after (agent exit 3); git show of a missing file fails, nothing fetched', async () => {
  const { dst, B, H } = partial();
  git(dst, 'diff', '--shortstat', `${B}...${H}`); // the diff contents are fetched; keep.txt of H stays missing
  const claude = tmp();
  const out = join(tmp(), 'env.json');
  cfgIn(claude, { projects: [dst], phases: { review: { agent: 'e' } }, agents: { e: { command: envAgent(out, `${H}:keep.txt`, 3) } } });
  const r = await D.dispatch('review', { cwd: dst, env: env(claude), base: B, head: H });
  assert.equal(r.status, 'manual', JSON.stringify(r));
  assert.match(r.run, /GIT_NO_LAZY_FETCH/);
  const before = objects(dst);
  assert.ok(before.missing > 0, 'nothing is missing: git show proves nothing');
  // GIT_ALLOW_PROTOCOL had a value before the command, GIT_NO_LAZY_FETCH had none
  const s = runAndReport(r.run, dst, { ...noGitVars(process.env), GIT_ALLOW_PROTOCOL: 'file' });
  assert.deepEqual(readJson(out).lazy, '1', s.stdout + s.stderr);
  assert.equal(readJson(out).proto, 'none');
  assert.notEqual(readJson(out).show, 0, 'git show of a missing file succeeded');
  assert.ok(s.stdout.includes('LAZY=[] PROTO=[file]'), s.stdout + s.stderr);
  assert.deepEqual(objects(dst), before, 'objects were fetched');
});

test('I-26, I-27: auto — the agent gets both variables in a PR review, none with --base; a shown --base command adds none', async () => {
  const { m, B, H } = prRepo();
  const claude = tmp();
  cfgIn(claude, { mode: 'auto', projects: [m], phases: { review: { agent: 'e' } }, agents: { e: { command: envAgent(join(tmp(), 'env.json')) } } });
  const e = noGitVars(env(claude));
  const pr = await D.dispatch('review', { cwd: m, env: e, base: B, head: H });
  assert.equal(pr.status, 'completed', JSON.stringify(pr));
  assert.deepEqual(JSON.parse(readFileSync(pr.output_file, 'utf8')), { lazy: '1', proto: 'none', show: null });
  const br = await D.dispatch('review', { cwd: m, env: e, base: B });
  assert.equal(br.status, 'completed', JSON.stringify(br));
  assert.deepEqual(JSON.parse(readFileSync(br.output_file, 'utf8')), { lazy: null, proto: null, show: null });
  // manual, --base: the run line sets nothing
  const man = tmp();
  const out = join(tmp(), 'env.json');
  cfgIn(man, { projects: [m], phases: { review: { agent: 'e' } }, agents: { e: { command: envAgent(out) } } });
  const r = await D.dispatch('review', { cwd: m, env: noGitVars(env(man)), base: B });
  assert.equal(r.status, 'manual');
  assert.doesNotMatch(r.run, /GIT_NO_LAZY_FETCH|GIT_ALLOW_PROTOCOL/);
  const s = runAndReport(r.run, m, noGitVars(process.env));
  assert.equal(s.status, 0, s.stdout + s.stderr);
  assert.deepEqual(readJson(out), { lazy: null, proto: null, show: null });
});

test('I-27: one prompt per review target (staged, unstaged, --base) and verify --base still adds uncommitted changes; key per target', async () => {
  const { m, B } = prRepo();
  const claude = tmp();
  cfgIn(claude, allPhases([m]));
  const prompt = async (phase, opts) => {
    const r = await D.dispatch(phase, { cwd: m, env: env(claude), ...opts });
    assert.equal(r.status, 'manual', JSON.stringify(r));
    assert.doesNotMatch(r.run, /GIT_NO_LAZY_FETCH/);
    return readFileSync(r.prompt_file, 'utf8');
  };
  const staged = await prompt('review', { diff: 'staged' });
  assert.match(staged, /`git diff --cached`/);
  const unstaged = await prompt('review', { diff: 'unstaged' });
  assert.match(unstaged, /`git diff`/);
  assert.doesNotMatch(unstaged, /--cached|HEAD/);
  const branch = await prompt('review', { base: 'feature' });
  assert.match(branch, /`git diff feature\.\.\.HEAD`/);
  assert.doesNotMatch(branch, /uncommitted/);
  assert.match(await prompt('verify', { base: 'feature' }), /`git diff feature\.\.\.HEAD` plus uncommitted changes/);
  const key = (phase, opts) => D.reviewTarget({ phase, opts, root: m }).key;
  assert.equal(key('review', { diff: 'staged' }), 'staged');
  assert.equal(key('review', { diff: 'unstaged' }), 'unstaged');
  assert.equal(key('review', { base: 'feature' }), B); // the merge-base of feature and main
  assert.equal(key('verify', {}), '');
});

test('I-26, I-27, I-33: review with no target, two targets, a short SHA, --head without --base or with --plan / --diff, --diff or --head for check / verify → exit 2; dispatch off → noop', () => {
  const { m, B, H } = prRepo();
  const claude = tmp();
  cfgIn(claude, allPhases([m]));
  const short = H.slice(0, 12);
  for (const [args, why] of [
    [['review'], /exactly one target/],
    [['review', '--diff', 'staged', '--base', B], /exactly one target/],
    [['review', '--diff', 'staged', '--base', B, '--head', H], /exactly one target|takes no/],
    [['review', '--diff', 'both'], /staged or unstaged/],
    [['review', '--base', B, '--head', short], /full commit ids/],
    [['review', '--base', B.slice(0, 7), '--head', H], /full commit ids/],
    [['review', '--head', H], /--head needs --base/],
    [['review', '--base', B, '--head', H, '--plan', 'p.md'], /takes no --plan/],
    [['check', '--diff', 'staged'], /review only/],
    [['verify', '--base', B, '--head', H], /review only/],
  ]) {
    const label = args.join(' ');
    const j = cli(m, env(claude), ...args, '--json');
    assert.equal(j.status, 2, `${label}: ${j.stdout}`);
    assert.equal(j.j.reason, 'usage', label);
    assert.match(j.j.error, why, label);
    assert.ok(!existsSync(promptDir(claude)), `${label}: a prompt file was written`);
  }
  // dispatch switched off (no settings, project not listed, no entry for the phase): the same calls are a silent noop
  const off = [tmp(), cfgIn(tmp(), allPhases([])), cfgIn(tmp(), { projects: [m], phases: {} })].map((p) => (p.endsWith('.json') ? dirname(p) : p));
  for (const dir of off) {
    for (const args of [['review'], ['review', '--diff', 'staged', '--base', B], ['review', '--head', short], ['check', '--diff', 'staged']]) {
      const j = cli(m, env(dir), ...args, '--json');
      assert.equal(j.status, 0, `${args.join(' ')}: ${j.stdout}`);
      assert.equal(j.j.status, 'noop', args.join(' '));
    }
  }
});
