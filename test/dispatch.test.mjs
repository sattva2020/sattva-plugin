import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, realpathSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  buildArgv, resolveExecutable, isShellWrapper, launchSpec, resolvePhase, buildPrompt, dispatch, PHASES, BUILTIN_AGENTS, MAX_TIMEOUT_MS,
} from '../skills/verify/scripts/dispatch.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(ROOT, 'skills', 'verify', 'scripts', 'dispatch.mjs');

const roots = [];
after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'sattva-dispatch-')); roots.push(d); return d; };
const put = (dir, files) => { for (const [p, c] of Object.entries(files)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), c); } };
const git = (cwd, ...a) => spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });

// Test agents live in a temp folder outside every repository: auto refuses a custom command that names a project file
// (project-file, I-28), so each command gives its script by full path, in quotes.
const AGENTS = tmp();
const agent = (name, src) => { put(AGENTS, { [name]: src }); return join(AGENTS, name); };
// a fake agent CLI that echoes its argv and stdin as JSON (or misbehaves on request)
const FAKE_SRC = [
  'const a = process.argv.slice(2);',
  'if (a.includes("--fail")) { process.stderr.write("boom\\n"); process.exit(3); }',
  'if (a.includes("--hang")) setInterval(() => {}, 1000);',
  'else { let s = ""; process.stdin.setEncoding("utf8"); process.stdin.on("data", (d) => { s += d; });',
  '  process.stdin.on("end", () => process.stdout.write(JSON.stringify({ argv: a, stdin: s }) + "\\n")); }',
].join('\n');
const FAKE = agent('fake-agent.mjs', FAKE_SRC);

// a git repo with a plan + intent
function repo(config) {
  const dir = tmp();
  git(dir, 'init', '-q', '-b', 'main');
  put(dir, {
    'docs/sattva/x/plan.md': '# Plan\n- [ ] 1. thing\n',
    'docs/sattva/x/intent.md': '# Intent\n- I-1 thing\n',
  });
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'seed');
  if (config) conf(dir, config);
  return dir;
}
// settings live outside the repository, in a temp CLAUDE_CONFIG_DIR per repo that lists the repo in "projects"
// (a string is written as is — the bad JSON test); a repo without settings gets an empty one, never the real ~/.claude
const cfgs = new Map();
const cfgDir = (dir) => { if (!cfgs.has(dir)) cfgs.set(dir, tmp()); return cfgs.get(dir); };
function conf(dir, config) {
  const file = join(cfgDir(dir), 'sattva-dispatch.json');
  writeFileSync(file, typeof config === 'string' ? config : JSON.stringify({ ...config, projects: [dir] }));
  return file;
}
const envFor = (dir, extra = {}) => ({ ...process.env, CLAUDE_CONFIG_DIR: cfgDir(dir), ...extra });
// the agent script by full path, in quotes; quoted paths with spaces have their own test below
const fake = (extra = '') => ['node', `"${FAKE}"`, extra, '--model {model}'].filter(Boolean).join(' ');
const cli = (cwd, ...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8', env: envFor(cwd) });

test('no config file → silent no-op, exit 0, empty output (text and json)', () => {
  const dir = repo();
  const t = cli(dir, 'verify');
  assert.equal(t.status, 0);
  assert.equal(t.stdout, '');
  assert.equal(t.stderr, '');
  const j = cli(dir, 'verify', '--json');
  assert.deepEqual(JSON.parse(j.stdout), { schema_version: 1, phase: 'verify', status: 'noop', reason: 'no-config' });
});

test('config without an entry for the phase → noop no-phase-entry', () => {
  const dir = repo({ phases: { review: { agent: 'codex' } } });
  const j = JSON.parse(cli(dir, 'verify', '--json').stdout);
  assert.equal(j.status, 'noop');
  assert.equal(j.reason, 'no-phase-entry');
});

test('only judge phases are dispatchable: plan / implement / fix → exit 2', () => {
  assert.deepEqual(PHASES, ['check', 'review', 'verify']);
  const dir = repo({ phases: { verify: { agent: 'codex' } } });
  for (const p of ['plan', 'implement', 'fix']) {
    const r = cli(dir, p);
    assert.equal(r.status, 2, p);
    assert.match(r.stderr, /unknown phase/);
    assert.equal(r.stdout, '');
  }
});

test('unknown agent → exit 2; bad JSON config → exit 1', () => {
  assert.equal(cli(repo({ phases: { verify: { agent: 'nope' } } }), 'verify').status, 2);
  const bad = cli(repo('{ not json'), 'verify');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /bad config/);
});

test('manual is the default: writes the prompt file, prints the run line, starts nothing; codex reads the prompt from stdin', () => {
  const dir = repo({ phases: { verify: { agent: 'codex', model: 'm1' } } });
  const first = git(dir, 'rev-list', '--max-parents=0', 'HEAD').stdout.trim(); // a real base: the answer ID needs its merge-base
  const r = cli(dir, 'verify', '--plan', 'docs/sattva/x/plan.md', '--base', first, '--json');
  assert.equal(r.status, 0);
  const j = JSON.parse(r.stdout);
  assert.equal(j.status, 'manual');
  assert.equal(j.mode, 'manual');
  assert.equal(j.command.file, 'codex');
  assert.deepEqual(j.command.args, ['exec', '--sandbox', 'read-only', '--model', 'm1', '-']);
  assert.ok(j.prompt_file.startsWith(join(cfgDir(dir), 'sattva-dispatch')), j.prompt_file);
  const prompt = readFileSync(j.prompt_file, 'utf8');
  assert.match(prompt, /docs\/sattva\/x\/plan\.md/);
  assert.match(prompt, /docs\/sattva\/x\/intent\.md/);
  assert.ok(prompt.includes(`git diff ${first}...HEAD`), prompt);
  assert.match(prompt, /Do not modify/);
  assert.ok(j.run.includes(j.prompt_file), j.run);
  // the answer place: an absolute path next to the prompt, in the settings folder
  assert.equal(dirname(j.output_file), dirname(j.prompt_file));
  assert.match(basename(j.output_file), /^dispatch-verify\.[0-9a-f]{16}\.answer\.md$/);
  assert.ok(!existsSync(j.output_file), 'manual writes nothing');
  // a base git cannot resolve: the command is still shown, but there is no answer place
  const nb = JSON.parse(cli(dir, 'verify', '--plan', 'docs/sattva/x/plan.md', '--base', 'abc123', '--json').stdout);
  assert.equal(nb.status, 'manual');
  assert.equal(nb.output_file, null);
  const text = cli(dir, 'verify', '--plan', 'docs/sattva/x/plan.md');
  assert.match(text.stdout, /manual — codex \(m1\), Sattva did not start it/);
  assert.ok(text.stdout.split('\n').includes(`  ${j.run}`), text.stdout);
});

test('buildArgv: literal values, empty model drops its flag, nothing is appended', () => {
  const m = 'a $& $$ {phase} "q" ; $(rm -rf /)';
  assert.deepEqual(buildArgv('x --model {model} -p', { model: m, phase: 'review' }), { file: 'x', args: ['--model', m, '-p'] });
  assert.deepEqual(buildArgv('x --model {model} run', { model: '' }), { file: 'x', args: ['run'] });
  assert.deepEqual(buildArgv('x run', {}), { file: 'x', args: ['run'] });
  assert.deepEqual(buildArgv('x --phase={phase}', { phase: 'review' }), { file: 'x', args: ['--phase=review'] });
  assert.throws(() => buildArgv('   ', {}), /empty/);
});

test('buildArgv: quoted tokens keep spaces, backslashes stay literal, values never add tokens, an unclosed quote is an error', () => {
  const v = { model: 'm', phase: 'check' };
  const rows = [
    // template, values, argv
    ['"C:\\Program Files\\nodejs\\node.exe" "D:\\my cli\\a.mjs"', v, ['C:\\Program Files\\nodejs\\node.exe', 'D:\\my cli\\a.mjs']],
    ["'/opt/my cli/run'", v, ['/opt/my cli/run']],
    ['C:\\bin\\x.exe "C:\\my dir\\"', v, ['C:\\bin\\x.exe', 'C:\\my dir\\']],
    ['x "it\'s" \'say "hi"\'', v, ['x', "it's", 'say "hi"']],
    ['x --out="a b"/c\t--n=\'d e\'  ', v, ['x', '--out=a b/c', '--n=d e']],
    ['x ""', v, ['x', '']],
    ['x "--m={model} {phase}"', v, ['x', '--m=m check']],
    ['x --model {model} --phase {phase}', { model: 'a "b\' c', phase: 'p "q\' {model}' }, ['x', '--model', 'a "b\' c', '--phase', 'p "q\' {model}']],
    ['x --model "{model}" run', {}, ['x', 'run']],
    ['"x y" run', {}, ['x y', 'run']],
  ];
  for (const [template, values, [file, ...args]] of rows) assert.deepEqual(buildArgv(template, values), { file, args }, template);
  for (const bad of ['"x y', "x 'a", 'x "a" "b', 'x "it\'s" isn\'t']) {
    assert.throws(() => buildArgv(bad, v), /bad config: unclosed quote/, bad);
  }
  assert.throws(() => buildArgv('""', v), /empty/);
});

test('auto: a quoted executable and script under paths with spaces run; an unclosed quote is a config error', () => {
  const dir = repo();
  const outside = tmp(); // the folder `my cli` lies outside the repository (project-file, I-28)
  const script = join(outside, 'my cli', 'agent one.mjs');
  put(outside, { 'my cli/agent one.mjs': FAKE_SRC });
  const run = (command) => {
    conf(dir, { mode: 'auto', phases: { review: { agent: 'f' } }, agents: { f: { command } } });
    return cli(dir, 'review', '--diff', 'unstaged', '--json');
  };
  const ok = run(`"${process.execPath}" '${script}'`);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  const j = JSON.parse(ok.stdout);
  assert.equal(j.status, 'completed');
  assert.equal(j.command.args[0], script);
  const bad = run(`"${process.execPath} '${script}'`);
  assert.equal(bad.status, 1);
  const b = JSON.parse(bad.stdout);
  assert.equal(b.reason, 'config');
  assert.match(b.error, /unclosed quote/);
});

test('built-in agents: codex, gemini, claude — each asks its CLI for a read-only run', () => {
  assert.deepEqual(Object.keys(BUILTIN_AGENTS).sort(), ['claude', 'codex', 'gemini']);
  assert.match(BUILTIN_AGENTS.codex.command, /--sandbox read-only/);
  assert.match(BUILTIN_AGENTS.claude.command, /--permission-mode plan/);
  assert.match(BUILTIN_AGENTS.gemini.command, /--approval-mode default/);
});

test('resolvePhase: model falls back to defaultModel, bad timeout → default, custom agent overrides command', () => {
  const r = resolvePhase({ mode: 'auto', phases: { review: { agent: 'claude', timeoutMs: -5 } } }, 'review');
  assert.equal(r.model, 'opus');
  assert.equal(r.timeoutMs, 600000);
  assert.equal(r.mode, 'auto');
  assert.equal(resolvePhase({ mode: 'AUTO', phases: { review: { agent: 'claude' } } }, 'review').mode, 'manual');
  const c = resolvePhase({ phases: { check: { agent: 'mine' } }, agents: { mine: { command: 'mine --x', defaultModel: 'z' } } }, 'check');
  assert.equal(c.command, 'mine --x');
  assert.equal(c.model, 'z');
});

test('auto: runs the agent without a shell, saves its answer in the settings folder, JSON stdout is only the result', () => {
  const dir = repo();
  conf(dir, { mode: 'auto', phases: { review: { agent: 'f', model: 'm2' } }, agents: { f: { command: fake() } } });
  const r = cli(dir, 'review', '--diff', 'unstaged', '--plan', 'docs/sattva/x/plan.md', '--json');
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split('\n');
  assert.equal(lines.length, 1);
  const j = JSON.parse(lines[0]);
  assert.equal(j.status, 'completed');
  assert.ok(j.output_file.startsWith(join(cfgDir(dir), 'sattva-dispatch')), j.output_file);
  assert.match(basename(j.output_file), /^dispatch-review\.[0-9a-f]{16}\.answer\.md$/);
  const saved = JSON.parse(readFileSync(j.output_file, 'utf8'));
  assert.deepEqual(saved.argv, ['--model', 'm2']);
  assert.match(saved.stdin, /independent read-only code reviewer/);
  // read-only: the repository has no new file, not even the answer
  assert.equal(git(dir, 'status', '--porcelain').stdout, '');
});

test('auto without --plan/--out: the answer is saved in the settings folder, never printed (not in stdout, not in stderr)', () => {
  const dir = repo();
  conf(dir, { mode: 'auto', phases: { review: { agent: 'f' } }, agents: { f: { command: fake() } } });
  const r = cli(dir, 'review', '--diff', 'unstaged', '--json');
  const j = JSON.parse(r.stdout);
  assert.equal(j.status, 'completed');
  assert.ok(j.output_file.startsWith(join(cfgDir(dir), 'sattva-dispatch')), j.output_file);
  assert.match(readFileSync(j.output_file, 'utf8'), /^\{"argv"/);
  assert.doesNotMatch(r.stderr, /argv/);
});

test('auto: exit 0 but --out cannot be written → answer-file, output_file null, the answer in stderr (json) or stdout (text)', () => {
  const dir = repo();
  const markerAgent = agent('marker-agent.mjs', 'process.stdout.write("ANSWER-MARKER-7\\n");'); // never repeats stdin
  conf(dir, { mode: 'auto', phases: { review: { agent: 'm' } }, agents: { m: { command: `node "${markerAgent}"` } } });
  const blocker = join(tmp(), 'a-file');
  writeFileSync(blocker, 'x');
  const out = join(blocker, 'answer.md'); // a path under a regular file: no folder can be made there
  const prompt = 'UNIQUE-PROMPT-TEXT-91';
  const j = cli(dir, 'review', '--diff', 'unstaged', '--prompt', prompt, '--out', out, '--json');
  assert.equal(j.status, 1);
  assert.equal(j.stdout.trim().split('\n').length, 1);
  const res = JSON.parse(j.stdout);
  assert.equal(res.status, 'error');
  assert.equal(res.reason, 'answer-file');
  assert.equal(res.output_file, null);
  assert.match(j.stderr, /ANSWER-MARKER-7/);
  const t = cli(dir, 'review', '--diff', 'unstaged', '--prompt', prompt, '--out', out);
  assert.equal(t.status, 1);
  assert.match(t.stdout, /error — answer-file/);
  assert.match(t.stdout, /ANSWER-MARKER-7/);
  for (const s of [j.stdout, j.stderr, t.stdout, t.stderr]) assert.ok(!s.includes(prompt), 'the script printed the prompt');
});

test('auto: an agent that prints and exits 3 → exit, output_file null, no answer file at a writable --out', () => {
  const dir = repo();
  const three = agent('three.mjs', 'process.stdout.write("partial answer\\n"); process.exit(3);');
  conf(dir, { mode: 'auto', phases: { review: { agent: 't' } }, agents: { t: { command: `node "${three}"` } } });
  const out = join(tmp(), 'new', 'answer.md');
  const r = cli(dir, 'review', '--diff', 'unstaged', '--out', out, '--json');
  assert.equal(r.status, 1);
  const j = JSON.parse(r.stdout);
  assert.equal(j.reason, 'exit');
  assert.equal(j.exit_code, 3);
  assert.equal(j.output_file, null);
  assert.ok(!existsSync(out), 'an answer file was written after a failure');
  assert.match(r.stderr, /^\| partial answer$/m);
});

test('auto: non-zero exit and timeout are errors (exit 1), --print stays manual', async () => {
  const dir = repo();
  conf(dir, {
    mode: 'auto',
    phases: { review: { agent: 'bad' }, check: { agent: 'slow', timeoutMs: 300 }, verify: { agent: 'bad' } },
    agents: { bad: { command: fake('--fail') }, slow: { command: fake('--hang') } },
  });
  const e = cli(dir, 'review', '--diff', 'unstaged', '--json');
  assert.equal(e.status, 1);
  const ej = JSON.parse(e.stdout);
  assert.equal(ej.reason, 'exit');
  assert.equal(ej.exit_code, 3);
  assert.match(ej.error, /boom/);
  const t = await dispatch('check', { cwd: dir, env: envFor(dir) });
  assert.equal(t.status, 'error');
  assert.equal(t.reason, 'timeout');
  const p = JSON.parse(cli(dir, 'verify', '--print', '--json').stdout);
  assert.equal(p.status, 'manual');
});

test('auto: CLI not on PATH → error not-found with a hint that names the real settings file, no crash', async () => {
  // PATH stays usable (git is needed for the answer ID); the CLI name exists nowhere
  const config = { mode: 'auto', phases: { verify: { agent: 'x' } }, agents: { x: { command: 'sattva-no-such-cli --model {model}' } } };
  const dir = repo(config);
  const r = await dispatch('verify', { cwd: dir, env: envFor(dir) });
  assert.equal(r.status, 'error');
  assert.equal(r.reason, 'not-found');
  assert.match(r.error, /not on PATH/);
  assert.ok(r.error.includes(realpathSync.native(join(cfgDir(dir), 'sattva-dispatch.json'))), r.error);
  // --config: the hint names that file, not the default one
  const other = join(tmp(), 'other.json');
  writeFileSync(other, JSON.stringify({ ...config, projects: [dir] }));
  const c = await dispatch('verify', { cwd: dir, config: other, env: { ...process.env, CLAUDE_CONFIG_DIR: tmp() } });
  assert.equal(c.reason, 'not-found');
  assert.ok(c.error.includes(realpathSync.native(other)), c.error);
  assert.ok(!c.error.includes('sattva-dispatch.json'), c.error);
});

test('PATH lookup: POSIX finds the executable; Windows honours PATHEXT and a found .cmd runs through cmd.exe (launchSpec)', () => {
  const bin = tmp();
  put(bin, { codex: '#!/bin/sh\n', 'gemini.cmd': '@echo off\n', 'claude.exe': 'MZ' });
  assert.equal(resolveExecutable('codex', { env: { PATH: bin }, platform: 'linux' }), join(bin, 'codex'));
  assert.equal(resolveExecutable('missing', { env: { PATH: bin }, platform: 'linux' }), null);
  const winEnv = { Path: `C:\\nowhere;${bin}`, PATHEXT: '.COM;.EXE;.BAT;.CMD' };
  const gemini = resolveExecutable('gemini', { env: winEnv, platform: 'win32' });
  assert.equal(gemini, join(bin, 'gemini.cmd'));
  assert.equal(resolveExecutable('claude', { env: winEnv, platform: 'win32' }), join(bin, 'claude.exe'));
  assert.ok(isShellWrapper('C:\\x\\gemini.cmd'));
  assert.ok(!isShellWrapper('/usr/bin/gemini'));
  assert.deepEqual(launchSpec(gemini, ['--model', 'm'], { cwd: bin, env: { SystemRoot: 'C:\\Windows' }, platform: 'win32' }), {
    file: 'C:\\Windows\\System32\\cmd.exe',
    args: ['/d', '/s', '/c', `""${gemini}" "--model" "m""`],
    options: { windowsVerbatimArguments: true },
  });
  const claude = join(bin, 'claude.exe');
  assert.deepEqual(launchSpec(claude, ['-p'], { cwd: bin, env: {}, platform: 'win32' }), { file: claude, args: ['-p'], options: {} });
});

test('prompts: each phase has its own output contract', () => {
  assert.match(buildPrompt('verify', { plan: 'p.md' }), /Verdict: PASS \| PASS-UNPROVEN \| FAIL/);
  assert.match(buildPrompt('check', { plan: 'p.md' }), /intent-gap/);
  assert.match(buildPrompt('review', {}), /critical \| suggestion/);
});

test('prompts: review names exactly its target; check and verify keep their diff (I-27, I-26)', () => {
  const oid = (c) => c.repeat(40);
  const staged = buildPrompt('review', { diff: 'staged' });
  assert.match(staged, /`git diff --cached`/);
  const unstaged = buildPrompt('review', { diff: 'unstaged' });
  assert.match(unstaged, /`git diff`/);
  assert.doesNotMatch(unstaged, /--cached|HEAD/);
  const branch = buildPrompt('review', { base: 'origin/main' });
  assert.match(branch, /`git diff origin\/main\.\.\.HEAD`/);
  assert.doesNotMatch(branch, /uncommitted/);
  const pr = buildPrompt('review', { base: oid('a'), head: oid('b') });
  assert.match(pr, new RegExp(`\`git diff ${oid('a')}\\.\\.\\.${oid('b')}\``));
  assert.ok(pr.includes(`git show ${oid('b')}:<path>`), pr);
  assert.match(pr, /do not read files from the disk/);
  assert.doesNotMatch(pr, /HEAD|read files and git only/);
  for (const r of [staged, unstaged, branch, pr]) assert.match(r, /critical \| suggestion/);
  assert.match(buildPrompt('verify', { plan: 'p.md', base: 'main' }), /`git diff main\.\.\.HEAD` plus uncommitted changes/);
  assert.equal(buildPrompt('check', { plan: 'p.md', base: 'main' }), buildPrompt('check', { plan: 'p.md' }));
});

test('timeoutMs above the 32-bit limit is capped; bad values fall back to the default (I-21)', () => {
  assert.equal(MAX_TIMEOUT_MS, 2147483647);
  const t = (timeoutMs) => resolvePhase({ phases: { review: { agent: 'codex', timeoutMs } } }, 'review').timeoutMs;
  for (const v of [2147483646, 2147483647]) assert.equal(t(v), v);
  for (const v of [2147483648, 3000000000]) assert.equal(t(v), 2147483647);
  for (const v of [0, -1, 1.5, '900000', undefined]) assert.equal(t(v), 600000);
});

test('timeoutMs 3000000000: an agent that works 1.5 s and answers completes, no TimeoutOverflowWarning (I-21)', () => {
  const dir = repo();
  const slow = agent('slow-agent.mjs', 'setTimeout(() => process.stdout.write("answer"), 1500);');
  conf(dir, { mode: 'auto', phases: { review: { agent: 's', timeoutMs: 3000000000 } }, agents: { s: { command: `node "${slow}"` } } });
  const r = cli(dir, 'review', '--diff', 'unstaged', '--json');
  assert.equal(JSON.parse(r.stdout).status, 'completed', r.stdout + r.stderr);
  assert.doesNotMatch(r.stderr, /TimeoutOverflowWarning/);
});
