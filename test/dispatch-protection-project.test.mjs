// dispatch protection — project files in a custom auto command (I-28). Imports only dispatch.mjs and dispatch-protection-kit.mjs (the helpers every part shares) and reads no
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
import { AGENT_SRC, WIN, captureProgram, cfgIn, cli, env, link, made, markCmd, marker, markerProgram, projectRepo, read, readJson, refused, repo, tmp, withPath, worktree, write } from './dispatch-protection-kit.mjs';

after(() => { for (const d of made) try { rmSync(d, { recursive: true, force: true }); } catch { /* Windows file locks */ } });

test('I-28: auto — a custom or replaced built-in command naming a project file → project-file (number only), nothing runs; manual and --print → manual', async () => {
  const m = projectRepo();
  const t = (p) => join(m, p);
  const cases = [
    ['a program in the project by full path', (mk) => `"${markerProgram(t('tools/prog'), mk)}"`, 0],
    ['node tools/judge.mjs', (mk) => `node tools/judge.mjs "${mk}"`, 1],
    ['the full path to a project script', (mk) => `"${process.execPath}" "${t('tools/judge.mjs')}" "${mk}"`, 1],
    ['tools/cjudge without extension', (mk) => `"${process.execPath}" tools/cjudge "${mk}"`, 1],
    ['--config=tools/a.json', (mk) => markCmd(mk, '--config=tools/a.json'), 3],
    ['-rtools/a.js', (mk) => markCmd(mk, '-rtools/a.js'), 3],
    ['--import file://', (mk) => markCmd(mk, `--import "${pathToFileURL(t('tools/a.js')).href}"`), 4],
    ['@tools/a.txt', (mk) => markCmd(mk, '@tools/a.txt'), 3],
    ['a=1,tools/a.json', (mk) => markCmd(mk, 'a=1,tools/a.json'), 3],
    ['--out:tools/a.txt;x', (mk) => markCmd(mk, '--fast --out:tools/a.txt;x'), 4],
    ['a path with a space, in quotes', (mk) => markCmd(mk, '"my dir/b.txt"'), 3],
  ];
  for (const [label, command, n] of cases) await refused(label, m, command, n);
  await refused('a path from {model}', m, (mk) => markCmd(mk, '--model {model}'), 4, { model: 'tools/a.json' });
  // a replaced built-in command is a custom command too
  for (const [label, command, n] of cases.slice(1, 6)) await refused(`codex replaced: ${label}`, m, command, n, { agent: 'codex' });
  // manual mode and --print are not checked: the same settings give the command to run by hand
  const { mk, claude, cfg } = await refused('manual and --print', m, (k) => markCmd(k, '--config=tools/a.json'), 3);
  // I-15: one JSON line in stdout, exit 1
  const j = cli(m, env(claude), 'review', '--diff', 'unstaged', '--json');
  assert.equal(j.status, 1, j.stderr);
  assert.equal(j.stdout.trim().split('\n').length, 1);
  assert.equal(j.j.reason, 'project-file');
  const p = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude), print: true });
  assert.equal(p.status, 'manual', JSON.stringify(p));
  cfgIn(claude, cfg('manual'));
  const q = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude) });
  assert.equal(q.status, 'manual', JSON.stringify(q));
  assert.ok(!existsSync(mk), 'manual ran the command');
});

test('I-28: a link in the project pointing outside, an outside link into the project, a main-checkout file from a worktree → project-file', async (t) => {
  const m = projectRepo();
  const o = tmp();
  write(join(o, 'f.txt'), 'x');
  const into = join(tmp(), 'into');
  // folder links (a junction on win32, no privilege needed): the file behind them is a regular file
  if (!link(o, join(m, 'out')) || !link(join(m, 'tools'), into)) { t.skip('the system refused a folder link (junction / symlink)'); return; }
  await refused('a project link pointing outside', m, (mk) => markCmd(mk, 'out/f.txt'), 3);
  await refused('an outside link into the project', m, (mk) => markCmd(mk, `"${join(into, 'a.json')}"`), 3);
  const w = worktree(m);
  await refused('a main-checkout file from a worktree', w, (mk) => markCmd(mk, `"${join(m, 'tools', 'a.json')}"`), 3);
});

test('I-28 win32: cmd.exe /d /c tools\\judge with tools/judge.cmd in the project → project-file (value 3, through PATHEXT)', { skip: !WIN && 'win32 only: cmd.exe and PATHEXT' }, async () => {
  const m = projectRepo();
  await refused('cmd.exe /d /c tools\\judge', m, (mk) => { markerProgram(join(m, 'tools', 'judge'), mk); return 'cmd.exe /d /c tools\\judge'; }, 3);
});

test('I-28 projectFile: every path form; the program is value 0; outside files, folders and ordinary values → -1; win32 PATHEXT; resolvePhase custom', () => {
  const m = projectRepo();
  write(join(m, 'tools', 'judge.cmd'), '@echo off\r\n');
  const o = tmp();
  const oa = write(join(o, 'a.json'), '{}');
  const NODE = process.execPath;
  const pf = (values, platform = process.platform, e = {}) => D.projectFile({ values, root: m, roots: [m], env: e, platform });
  assert.equal(pf([join(m, 'tools', 'a.js'), 'x']), 0);
  assert.equal(pf([NODE, 'x', 'tools/judge.mjs']), 2);
  const url = pathToFileURL(join(m, 'tools', 'a.js')).href;
  for (const v of ['tools/a.json', '--config=tools/a.json', '-rtools/a.js', '@tools/a.txt', 'a=1,tools/a.json', 'k=tools/a.json,b',
    'x;tools/a.txt;y', '--out:tools/a.txt', url, `--import=${url}`, 'tools/cjudge', 'tools/a', 'my dir/b.txt', join(m, 'tools', 'a.json')]) {
    assert.equal(pf([NODE, v]), 1, v);
  }
  for (const v of ['--fast', '-x', '3', 'a=b,c', 'tools', '.', m, oa, `--config=${oa}`, `@${oa}`, `-r${oa}`, pathToFileURL(oa).href,
    'file:///tools%2Fa.json', 'missing.json', '']) {
    assert.equal(pf([NODE, v]), -1, v);
  }
  // win32: a name without extension also tries PATHEXT, as cmd.exe finds tools\judge.cmd; elsewhere it does not
  assert.equal(pf([NODE, '/d', '/c', 'tools/judge'], 'win32', { PATHEXT: '.COM;.EXE;.BAT;.CMD' }), 3);
  assert.equal(pf([NODE, '/d', '/c', 'tools/judge'], 'linux', { PATHEXT: '.COM;.EXE;.BAT;.CMD' }), -1);
  // custom: agents.<id>.command is set, for a built-in agent too; only defaultModel keeps the built-in command
  const custom = (agents, agent) => D.resolvePhase({ phases: { review: { agent } }, agents }, 'review').custom;
  assert.equal(custom({ mine: { command: 'x' } }, 'mine'), true);
  assert.equal(custom({ codex: { command: 'x' } }, 'codex'), true);
  assert.equal(custom({}, 'codex'), false);
  assert.equal(custom({ codex: { defaultModel: 'm', command: ' ' } }, 'codex'), false);
});

test('I-28, I-10: cwd in a home folder that is a repository, CLAUDE_CONFIG_DIR in it, --config and --out outside → its CLI JS file or program by full path → project-file', async () => {
  const h = repo();
  const claudeIn = join(h, '.claude');
  mkdirSync(claudeIn);
  const js = write(join(h, 'cli', 'main.mjs'), AGENT_SRC);
  const answer = join(tmp(), 'answer.md');
  const opts = { config: join(tmp(), 'sattva-dispatch.json'), out: answer, env: env(claudeIn) };
  const cases = [
    ['node and the CLI JS file by full path', (mk) => `"${process.execPath}" "${js}" "${mk}"`, 1],
    ['a program in it by full path', (mk) => `"${markerProgram(join(h, 'bin', 'homecli'), mk)}"`, 0],
  ];
  for (const [label, command, n] of cases) {
    const mk = marker();
    write(opts.config, { mode: 'auto', projects: [h], phases: { review: { agent: 'home' } }, agents: { home: { command: command(mk) } } });
    const r = await D.dispatch('review', { diff: 'unstaged', cwd: h, ...opts });
    assert.equal(r.reason, 'project-file', `${label}: ${JSON.stringify(r)}`);
    assert.ok(r.error.startsWith(`value ${n} of the command`), r.error);
    for (const s of [h, 'main.mjs', 'homecli']) assert.ok(!r.error.includes(s), r.error);
    assert.ok(!existsSync(mk), `${label}: the command ran`);
    assert.ok(!existsSync(answer), label);
  }
});

test('I-28 (control): the same files outside the project, ordinary arguments and the project folder as an argument → completed, the agent ran', async () => {
  const m = projectRepo();
  const o = tmp();
  const js = write(join(o, 'tools', 'judge.mjs'), AGENT_SRC);
  const oa = write(join(o, 'tools', 'a.json'), '{}');
  const ob = write(join(o, 'my dir', 'b.txt'), 'x');
  const cases = [
    ['the full path to a script outside', (mk) => `"${process.execPath}" "${js}" "${mk}"`],
    ['outside files in every form', (mk) => markCmd(mk, `"--config=${oa}" "-r${oa}" "@${oa}" "a=1,${oa}" "${pathToFileURL(oa).href}" "${ob}"`)],
    ['ordinary arguments', (mk) => markCmd(mk, '--fast -x 3 a=b,c missing.json')],
    ['the project folder as an argument', (mk) => markCmd(mk, `tools . "${m}" "--dir=${join(m, 'tools')}"`)],
  ];
  for (const [label, command] of cases) {
    const mk = marker();
    const claude = tmp();
    cfgIn(claude, { mode: 'auto', projects: [m], phases: { review: { agent: 'x' } }, agents: { x: { command: command(mk) } } });
    const r = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude) });
    assert.equal(r.status, 'completed', `${label}: ${JSON.stringify(r)}`);
    assert.ok(existsSync(mk), `${label}: the agent did not run`);
  }
});

test('I-28 (control): built-in codex without its own command (CLI on PATH outside) and with only defaultModel run, though their arguments name project files', async () => {
  const m = projectRepo(); // `exec` and tools/a.json are project files
  const bin = tmp();
  const cap = join(tmp(), 'cap.json');
  captureProgram(join(bin, 'codex'), cap);
  for (const [label, agents, argv] of [
    ['built-in codex', {}, ['exec', '--sandbox', 'read-only', '-']],
    ['codex with only defaultModel', { codex: { defaultModel: 'tools/a.json' } }, ['exec', '--sandbox', 'read-only', '--model', 'tools/a.json', '-']],
  ]) {
    rmSync(cap, { force: true });
    const claude = tmp();
    cfgIn(claude, { mode: 'auto', projects: [m], phases: { review: { agent: 'codex' } }, agents });
    const r = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: withPath(env(claude), bin), prompt: 'P' });
    assert.equal(r.status, 'completed', `${label}: ${JSON.stringify(r)}`);
    assert.deepEqual(readJson(cap), { argv, stdin: 'P' }, label);
  }
});

// Finding 2: the 0.10.1 project file is never read, so neither a replaced built-in command nor an own agent in it runs.
// On dispatch.mjs from main (which read that file) both tests are red.
for (const [label, agent] of [['a replaced codex command', 'codex'], ['an own agent', 'mine']]) {
  test(`I-28 finding 2: an old .claude/sattva-dispatch.json in the project with auto and ${label} → no marker`, async () => {
    const m = repo();
    const mk = marker();
    write(join(m, '.claude', 'sattva-dispatch.json'), { mode: 'auto', phases: { review: { agent } }, agents: { [agent]: { command: markCmd(mk) } } });
    const r = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(tmp()) });
    assert.ok(!existsSync(mk), `the command from the project file ran: ${JSON.stringify(r)}`);
    assert.equal(r.status, 'noop');
  });
}
