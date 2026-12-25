// dispatch protection — programs that cannot come from the project, the process tree killed on timeout (I-10, I-11). Imports only dispatch.mjs and dispatch-protection-kit.mjs (the helpers every part shares) and reads no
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
import { CAPTURE, RUN_CHILD, SCRIPT, SECOND, SIGS, TREE, WIN, alive, autoCfg, captureProgram, cfgIn, cli, env, git, gone, made, marker, markerProgram, partial, pidsIn, promptDir, readJson, repo, rev, runNode, stop, tmp, waitPids, withPath, write } from './dispatch-protection-kit.mjs';

after(() => { for (const d of made) try { rmSync(d, { recursive: true, force: true }); } catch { /* Windows file locks */ } });

test('I-10 win32: node.cmd and git.exe in the repository, the variable removed from env → the .cmd agent runs the real node and git', { skip: !WIN && 'win32 only: the current-folder search of cmd.exe' }, async () => {
  const m = repo();
  const mark = marker();
  write(join(m, 'node.cmd'), `@echo ran> "${mark}"\r\n`);
  copyFileSync(join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'whoami.exe'), join(m, 'git.exe'));
  const out = join(tmp(), 'cap.json');
  const gitOut = join(tmp(), 'git.txt');
  const wrapper = write(join(tmp(), 'agent dir', 'agent.cmd'), `@git rev-parse --show-toplevel> "${gitOut}"\r\n@node "${CAPTURE}" "${out}" %*\r\n`);
  const claude = tmp();
  cfgIn(claude, { mode: 'auto', projects: [m], phases: { review: { agent: 'w' } }, agents: { w: { command: `"${wrapper}" one` } } });
  const e = Object.fromEntries(Object.entries(env(claude)).filter(([k]) => k.toLowerCase() !== 'nodefaultcurrentdirectoryinexepath'));
  const r = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: e, prompt: 'P' });
  assert.equal(r.status, 'completed', JSON.stringify(r));
  assert.deepEqual(readJson(out), { argv: ['one'], stdin: 'P' });
  assert.equal(relative(readFileSync(gitOut, 'utf8').trim(), m), '', 'not the real git');
  assert.ok(!existsSync(mark), 'node.cmd from the repository ran');
});

test('I-10: a CLI in a repository folder on PATH → not-found naming the real settings file (default and --config) and the advice; it never runs', async () => {
  const m = repo();
  const mark = marker();
  const bin = join(m, 'bin');
  markerProgram(join(bin, 'repocli'), mark);
  const cfg = { mode: 'auto', projects: [m], phases: { review: { agent: 'r' } }, agents: { r: { command: 'repocli' } } };
  const claude = tmp();
  const file = cfgIn(claude, cfg);
  const r = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: withPath(env(claude), bin) });
  assert.equal(r.reason, 'not-found', JSON.stringify(r));
  assert.ok(r.error.includes(file), r.error);
  assert.match(r.error, /project folders on PATH are skipped: install the r CLI outside the project/);
  const other = cfgIn(tmp(), cfg);
  const c = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: withPath(env(tmp()), bin), config: other });
  assert.equal(c.reason, 'not-found');
  assert.ok(c.error.includes(other), c.error);
  assert.ok(!existsSync(mark), 'the CLI from the repository ran');
});

test('I-10: cwd in a home folder that is a repository, CLAUDE_CONFIG_DIR in it, --config and --out outside → its CLI is not-found, one outside works', async () => {
  const h = repo();
  const claudeIn = join(h, '.claude');
  mkdirSync(claudeIn);
  const mark = marker();
  const inBin = join(h, 'bin');
  const outBin = join(tmp(), 'out bin');
  const cap = join(tmp(), 'cap.json');
  const answer = join(tmp(), 'answer.md');
  markerProgram(join(inBin, 'homecli'), mark);
  captureProgram(join(outBin, 'outcli'), cap);
  const file = cfgIn(tmp(), { mode: 'auto', projects: [h], phases: { review: { agent: 'home' }, check: { agent: 'out' } }, agents: { home: { command: 'homecli' }, out: { command: 'outcli x' } } });
  const e = withPath(env(claudeIn), inBin, outBin);
  const a = await D.dispatch('review', { diff: 'unstaged', cwd: h, env: e, config: file, out: answer });
  assert.equal(a.reason, 'not-found', JSON.stringify(a));
  assert.ok(!existsSync(mark), 'the CLI from the home repository ran');
  const b = await D.dispatch('check', { cwd: h, env: e, config: file, out: answer, prompt: 'Q' });
  assert.equal(b.status, 'completed', JSON.stringify(b));
  assert.deepEqual(readJson(cap), { argv: ['x'], stdin: 'Q' });
  assert.equal(readFileSync(answer, 'utf8'), 'captured\n');
});

// Outside git the answer cannot be tied to the code, so auto stops at no-target (I-25) before the lookup; the lookup itself
// is shown by safeEnv and by the run line of --print, which names the program found by its full path.
test('I-10: cwd outside git — a CLI in <cwd>/bin on PATH is found through safeEnv (the --print run line names it); auto → no-target, nothing runs', async (t) => {
  const o = tmp();
  if (git(o, 'rev-parse', '--show-toplevel').status === 0) { t.skip('the temp folder is inside a git repository'); return; }
  const cap = join(tmp(), 'cap.json');
  const prog = captureProgram(join(o, 'bin', 'loose'), cap);
  const found = D.resolveExecutable('loose', { env: D.safeEnv({ PATH: join(o, 'bin'), PATHEXT: '.CMD;.EXE' }, { roots: D.projectRoots(o) }), cwd: o });
  assert.equal(found, prog);
  const claude = tmp();
  cfgIn(claude, { mode: 'auto', projects: [o], phases: { review: { agent: 'l' } }, agents: { l: { command: 'loose y' } } });
  const e = withPath(env(claude), join(o, 'bin'));
  const p = await D.dispatch('review', { diff: 'unstaged', cwd: o, env: e, prompt: 'Z', print: true });
  assert.equal(p.status, 'manual', JSON.stringify(p));
  assert.ok(p.run.includes(WIN ? D.psQuote(prog) : D.shellQuote(prog)), p.run);
  const r = await D.dispatch('review', { diff: 'unstaged', cwd: o, env: e, prompt: 'Z' });
  assert.equal(r.reason, 'no-target', JSON.stringify(r));
  assert.ok(!existsSync(cap), 'the CLI ran');
});

test('I-10, I-15, I-22: a relative program → relative-command in manual and auto, nothing runs, no prompt file; a full path outside works', async () => {
  for (const [f, platform] of [['./agent', 'linux'], ['tools/agent', 'linux'], ['my cli/agent', 'linux'], ['tools\\agent.cmd', 'win32'],
    ['C:agent.cmd', 'win32'], ['.\\agent', 'win32'], ['tools/agent', 'win32']]) assert.ok(D.isRelativeCommand(f, platform), `${platform} ${f}`);
  for (const [f, platform] of [['agent', 'linux'], ['/usr/bin/agent', 'linux'], ['agent.cmd', 'win32'], ['C:\\t\\agent.cmd', 'win32'],
    ['C:/t/agent.cmd', 'win32'], ['\\\\srv\\share\\agent.cmd', 'win32']]) assert.ok(!D.isRelativeCommand(f, platform), `${platform} ${f}`);
  const m = repo();
  const mark = marker();
  for (const p of ['agent', join('tools', 'agent'), join('my cli', 'agent')]) markerProgram(join(m, p), mark);
  const here = process.platform;
  const cases = [['./agent', here], ['tools/agent', here], ['"./my cli/agent"', here], ['tools\\agent.cmd', 'win32'], ['C:agent.cmd', 'win32']];
  for (const mode of ['manual', 'auto']) {
    for (const [prog, platform] of cases) {
      const label = `${mode} ${platform} ${prog}`;
      const claude = tmp();
      cfgIn(claude, { mode, projects: [m], phases: { review: { agent: 'x' } }, agents: { x: { command: `${prog} arg` } } });
      const r = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude), platform });
      assert.equal(r.reason, 'relative-command', `${label}: ${JSON.stringify(r)}`);
      assert.ok(!existsSync(promptDir(claude)), `${label}: a prompt file was written`);
      assert.ok(!existsSync(mark), `${label}: the program ran`);
    }
  }
  const claude = tmp();
  cfgIn(claude, { mode: 'auto', projects: [m], phases: { review: { agent: 'x' } }, agents: { x: { command: './agent' } } });
  const j = cli(m, env(claude), 'review', '--diff', 'unstaged', '--json');
  assert.equal(j.status, 1);
  assert.equal(j.stdout.trim().split('\n').length, 1);
  assert.equal(j.j.reason, 'relative-command');
  // a full path outside the project runs
  const ok = tmp();
  const okMark = marker();
  cfgIn(ok, autoCfg(okMark, [m]));
  assert.equal((await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(ok) })).status, 'completed');
  assert.ok(existsSync(okMark));
});

test('I-11: timeout — the agent and its grandchild holding stdout are killed, dispatch returns well within 30 s; unwritable --out stays timeout', async () => {
  const m = repo();
  const claude = tmp();
  const pids = join(tmp(), 'pids');
  const blocker = write(join(tmp(), 'a-file'), 'x');
  cfgIn(claude, { mode: 'auto', projects: [m], phases: { review: { agent: 't', timeoutMs: 1500 } }, agents: { t: { command: `"${process.execPath}" "${TREE}" "${pids}"` } } });
  try {
    const r = await runNode([SCRIPT, 'review', '--diff', 'unstaged', '--json', '--out', join(blocker, 'answer.md')], { cwd: m, env: env(claude) });
    const [agent, grand] = pidsIn(pids);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.ok(r.ms < 30000, `${r.ms} ms`);
    assert.equal(r.j.reason, 'timeout');
    assert.equal(r.j.error, 'killed after 1500 ms');
    assert.match(r.stderr, /partial answer/);
    assert.ok(await gone(grand), 'the grandchild survived');
    assert.ok(await gone(agent), 'the agent survived');
  } finally { stop(...pidsIn(pids)); }
});

test('I-11 win32: timeout through a .cmd — cmd.exe, the agent and the grandchild are killed', { skip: !WIN && 'win32 only: .cmd' }, async () => {
  const m = repo();
  const claude = tmp();
  const pids = join(tmp(), 'pids');
  const wrapper = write(join(tmp(), 'tree dir', 'tree.cmd'), `@"${process.execPath}" "${TREE}" %*\r\n`);
  cfgIn(claude, { mode: 'auto', projects: [m], phases: { review: { agent: 't', timeoutMs: 1500 } }, agents: { t: { command: `"${wrapper}" "${pids}"` } } });
  try {
    const r = await runNode([SCRIPT, 'review', '--diff', 'unstaged', '--json'], { cwd: m, env: env(claude) });
    const [agent, grand] = pidsIn(pids);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.ok(r.ms < 30000, `${r.ms} ms`);
    assert.equal(r.j.reason, 'timeout');
    assert.equal(r.j.error, 'killed after 1500 ms');
    assert.equal(r.j.command.file, D.systemExe('cmd.exe'));
    assert.ok(await gone(grand), 'the grandchild survived');
    assert.ok(await gone(agent), 'the agent survived');
  } finally { stop(...pidsIn(pids)); }
});

test('I-11: the agent answers and exits 0 while its grandchild holds stdout → completed long before the timeout, dispatch.mjs exits', async () => {
  const m = repo();
  const claude = tmp();
  const pids = join(tmp(), 'pids');
  cfgIn(claude, { mode: 'auto', projects: [m], phases: { review: { agent: 't', timeoutMs: 120000 } }, agents: { t: { command: `"${process.execPath}" "${TREE}" "${pids}" exit` } } });
  try {
    const r = await runNode([SCRIPT, 'review', '--diff', 'unstaged', '--json'], { cwd: m, env: env(claude) });
    const [, grand] = pidsIn(pids);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.ms < 30000, `${r.ms} ms`);
    assert.equal(r.j.status, 'completed');
    assert.match(readFileSync(r.j.output_file, 'utf8'), /partial answer/);
    assert.ok(alive(grand), 'the scenario needs the grandchild still running');
  } finally { stop(...pidsIn(pids)); }
});

test('I-11: kill stops nothing → the timeout text says the stop is unconfirmed and the process still ends on its own', async () => {
  const pids = join(tmp(), 'pids');
  try {
    const r = await runNode([RUN_CHILD, pathToFileURL(SCRIPT).href, TREE, pids, 'none'], { cwd: tmp() });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.ms < 30000, `${r.ms} ms`);
    assert.deepEqual(r.j, { timedOut: true, timeout: SECOND(1000) });
    assert.ok(r.ms >= 6000, `${r.ms} ms: the 5 s wait for exit did not happen`); // the agent itself dies with this process on win32 (job)
  } finally { stop(...pidsIn(pids)); }
});

test('I-11: kill stops only the agent and returns false → unconfirmed text although exit came; the test ends the grandchild', async () => {
  const pids = join(tmp(), 'pids');
  try {
    const r = await runNode([RUN_CHILD, pathToFileURL(SCRIPT).href, TREE, pids, 'direct'], { cwd: tmp() });
    const [agent, grand] = pidsIn(pids);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.ms < 30000, `${r.ms} ms`);
    assert.deepEqual(r.j, { timedOut: true, timeout: SECOND(1000) });
    assert.ok(await gone(agent), 'the agent survived');
    assert.ok(alive(grand), 'the scenario needs the grandchild still running');
  } finally { stop(...pidsIn(pids)); }
});

test('I-11 runChild: real killTree → killed after N ms; SIGINT / SIGTERM / SIGHUP handlers only during the run; killTree of a gone child → false', async () => {
  const before = SIGS.map((s) => process.listenerCount(s));
  const run = D.runChild(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { cwd: tmp(), timeoutMs: 500, env: process.env });
  assert.deepEqual(SIGS.map((s) => process.listenerCount(s)), before.map((n) => n + 1));
  const r = await run;
  assert.equal(r.timeout, 'killed after 500 ms');
  assert.deepEqual(SIGS.map((s) => process.listenerCount(s)), before);
  const child = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
  await new Promise((res) => child.on('exit', res));
  assert.equal(D.killTree(child), false);
});

test('I-11 POSIX: SIGTERM and SIGHUP to dispatch kill the agent tree', { skip: WIN && 'POSIX only: проверяет Task 14 на Linux' }, async () => {
  for (const sig of ['SIGTERM', 'SIGHUP']) {
    const m = repo();
    const claude = tmp();
    const pids = join(tmp(), 'pids');
    cfgIn(claude, { mode: 'auto', projects: [m], phases: { review: { agent: 't', timeoutMs: 120000 } }, agents: { t: { command: `"${process.execPath}" "${TREE}" "${pids}"` } } });
    try {
      const run = runNode([SCRIPT, 'review', '--diff', 'unstaged', '--json'], { cwd: m, env: env(claude) });
      const [agent, grand] = await waitPids(pids);
      assert.ok(grand, `${sig}: the agent did not start`);
      process.kill(run.pid, sig);
      const r = await run;
      assert.equal(r.status, 1, `${sig}: ${r.stdout}${r.stderr}`);
      assert.ok(await gone(grand), `${sig}: the grandchild survived`);
      assert.ok(await gone(agent), `${sig}: the agent survived`);
    } finally { stop(...pidsIn(pids)); }
  }
});
