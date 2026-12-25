// dispatch protection — the manual prompt file and run line, one prompt file per phase, .cmd / .bat (I-7, I-8, I-9). Imports only dispatch.mjs and dispatch-protection-kit.mjs (the helpers every part shares) and reads no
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
import { AGENT, CAPTURE, LINE, WIN, autoCfg, captureCmd, cfgIn, cli, env, git, link, made, manualCfg, marker, noGit, noPath, oneBreak, promptDir, read, readJson, refused, repo, rev, runLine, tmp, withPath, write } from './dispatch-protection-kit.mjs';

after(() => { for (const d of made) try { rmSync(d, { recursive: true, force: true }); } catch { /* Windows file locks */ } });

test('I-7: manual — one prompt file in claudeDir with or without a plan, --print too; the repository is untouched', async () => {
  const m = repo();
  write(join(m, 'docs', 'p', 'plan.md'), '# Plan\n');
  git(m, 'add', '-A');
  git(m, 'commit', '-qm', 'plan');
  const claude = tmp();
  cfgIn(claude, manualCfg([m]));
  const before = git(m, 'status', '--porcelain', '--ignored').stdout;
  const a = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude) });
  const b = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude), plan: 'docs/p/plan.md' });
  assert.equal(a.status, 'manual');
  assert.equal(a.prompt_file, b.prompt_file);
  assert.ok(D.inside(promptDir(claude), a.prompt_file), a.prompt_file);
  assert.equal(readFileSync(b.prompt_file, 'utf8'), D.buildPrompt('review', { diff: 'unstaged', plan: 'docs/p/plan.md' }));
  assert.deepEqual(b.command.args, ['exec', '--sandbox', 'read-only', '-']);
  assert.equal(git(m, 'status', '--porcelain', '--ignored').stdout, before);
  // --print with mode auto is manual mode too
  const printed = tmp();
  cfgIn(printed, autoCfg(marker(), [m]));
  const p = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(printed), print: true });
  assert.equal(p.status, 'manual');
  assert.ok(existsSync(p.prompt_file));
});

test('I-7, I-15: a prompt file that would land in the repository → state-in-repo, nothing created there', async (t) => {
  const m = repo();
  const outsideCfg = cfgIn(tmp(), manualCfg([m]));
  const check = async (label, claude) => {
    const before = git(m, 'status', '--porcelain', '--ignored').stdout;
    const r = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude), config: outsideCfg });
    assert.equal(r.reason, 'state-in-repo', `${label}: ${JSON.stringify(r)}`);
    assert.equal(git(m, 'status', '--porcelain', '--ignored').stdout, before, label);
  };
  await check('claudeDir in the repository, --config outside', join(m, 'claude'));
  const j = cli(m, env(join(m, 'claude')), 'review', '--diff', 'unstaged', '--config', outsideCfg, '--prompt', 'SECRET-PROMPT-7', '--json');
  assert.equal(j.status, 1);
  assert.equal(j.stdout.trim().split('\n').length, 1);
  assert.equal(j.j.reason, 'state-in-repo');
  assert.ok(!(j.stdout + j.stderr).includes('SECRET-PROMPT-7'));
  mkdirSync(join(m, 'inner'));
  const via = join(tmp(), 'link');
  if (!link(join(m, 'inner'), via)) { t.skip('the system refused to create a directory link'); return; }
  await check('claudeDir itself is a link into the repository', via);
  await check('a not yet created folder under an outside link into the repository', join(via, 'new'));
  const c1 = tmp();
  assert.ok(link(join(m, 'inner'), join(c1, 'sattva-dispatch')));
  await check('<claudeDir>/sattva-dispatch is a link into the repository', c1);
  const c2 = tmp();
  const folder = dirname(D.promptPath({ dir: c2, root: m, phase: 'review' }));
  mkdirSync(dirname(folder), { recursive: true });
  assert.ok(link(join(m, 'inner'), folder));
  await check('the project folder under it is a link into the repository', c2);
});

test('I-7: cwd outside git and claudeDir inside it → the prompt file is written', async (t) => {
  const out = tmp();
  if (git(out, 'rev-parse', '--show-toplevel').status === 0) { t.skip('the temp folder is inside a git repository'); return; }
  cfgIn(join(out, 'cfg'), manualCfg([out]));
  const r = await D.dispatch('review', { diff: 'unstaged', cwd: out, env: env(join(out, 'cfg')) });
  assert.equal(r.status, 'manual', JSON.stringify(r));
  assert.ok(existsSync(r.prompt_file));
  assert.ok(D.inside(join(out, 'cfg'), r.prompt_file));
});

test('I-7: psQuote doubles every PowerShell quote; manualLine has the exact win32 and linux forms', () => {
  assert.equal(D.psQuote("a'b\u2018c\u2019d\u201Ae\u201Bf"), "'a''b\u2018\u2018c\u2019\u2019d\u201A\u201Ae\u201B\u201Bf'");
  assert.equal(
    D.manualLine({ file: 'C:\\n\\x.exe', args: ['a b', "it's", '-'], promptFile: 'C:\\c\u2019\\p.md', platform: 'win32' }),
    "$env:NoDefaultCurrentDirectoryInExePath='1'; $OutputEncoding=[Text.UTF8Encoding]::new($false); "
      + "Get-Content -Raw -Encoding UTF8 -LiteralPath 'C:\\c\u2019\u2019\\p.md' | & 'C:\\n\\x.exe' 'a b' 'it''s' '-'",
  );
  assert.equal(
    D.manualLine({ file: '/usr/bin/x', args: ['a b', "it's", '-'], promptFile: '/c/p q.md', platform: 'linux' }),
    "/usr/bin/x 'a b' 'it'\\''s' - < '/c/p q.md'",
  );
});

test('I-7, I-15: manual on win32 — empty, " and trailing \\ → unsafe-arg (number only, no prompt file); the same values pass on linux', async () => {
  const m = repo();
  const node = process.execPath;
  const run = async (command, platform, e = env) => {
    const claude = tmp();
    cfgIn(claude, { projects: [m], phases: { review: { agent: 'x' } }, agents: { x: { command } } });
    return { r: await D.dispatch('review', { diff: 'unstaged', cwd: m, env: e(claude), platform }), claude };
  };
  const refused = async (label, command, index, e) => {
    const { r, claude } = await run(command, 'win32', e);
    assert.equal(r.reason, 'unsafe-arg', `${label}: ${JSON.stringify(r)}`);
    assert.match(r.error, new RegExp(`value ${index} `), label);
    assert.ok(!r.error.includes('VAL'), `${label}: the value is in the error`);
    assert.ok(!existsSync(promptDir(claude)), `${label}: a prompt file was written`);
  };
  for (const [label, arg, value] of [['empty', '""', ''], ['quote', `'VAL"one'`, 'VAL"one'], ['trailing backslash', 'VALtwo\\', 'VALtwo\\']]) {
    await refused(label, `"${node}" ok ${arg}`, 2);
    const { r } = await run(`"${node}" ok ${arg}`, 'linux');
    assert.equal(r.status, 'manual', label);
    assert.deepEqual(r.command.args, ['ok', value], label);
  }
  // a .cmd / .bat (by name, by path) or a program that was not found: cmd.exe metacharacters are refused too
  await refused('.cmd, a&b', 'tool.cmd VAL&b', 1);
  await refused('.bat, %PATH%', 'tool.bat %VALPATH%', 1);
  await refused('.cmd with % in its path', `"${join(tmp(), 'x%VAL', 'tool.cmd')}" ok`, 0);
  await refused('not found, a&b', 'no-such-tool-zz VAL&b', 1, noGit);
  // an .exe (a found program that is no wrapper) passes a&b as is; a program that was not found keeps its template name
  const exe = await run(`"${node}" a&b`, 'win32');
  assert.equal(exe.r.status, 'manual', JSON.stringify(exe.r));
  assert.deepEqual(exe.r.command.args, ['a&b']);
  const missing = await run('no-such-tool-zz ok', 'win32', noGit);
  assert.equal(missing.r.status, 'manual');
  assert.ok(missing.r.run.includes(" | & 'no-such-tool-zz' 'ok'"), missing.r.run);
  const missingLinux = await run('no-such-tool-zz ok', 'linux', noGit);
  assert.ok(missingLinux.r.run.startsWith('no-such-tool-zz ok < '), missingLinux.r.run);
});

test('I-7: the run line, executed by PowerShell (win32) or sh, feeds the exact prompt and args; quotes in the paths inject nothing', async () => {
  const base = tmp();
  const wt = join(base, `wt Кир 'a' [b] \u2019;${WIN ? 'ni' : 'touch'} injected;\u2019`);
  mkdirSync(wt);
  const m = repo(wt);
  const planDir = join(m, 'docs', `План 'p' [q] \u2019`);
  write(join(planDir, 'plan.md'), '# Plan\nUNIQUE-PLAN-LINE-42\n');
  const claude = join(base, `Клод 'c' [d] \u2019 cfg`);
  const out = join(tmp(), 'cap.json');
  const args = ['a b', "it's", 'x\u2019y', '[z]', 'Привет', 'a&b'];
  cfgIn(claude, { projects: [m], phases: { review: { agent: 'c' } }, agents: { c: { command: `${captureCmd(out)} ${args.map((a) => `"${a}"`).join(' ')}` } } });
  const r = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude), plan: join(planDir, 'plan.md') });
  assert.equal(r.status, 'manual', JSON.stringify(r));
  assert.ok(D.inside(claude, r.prompt_file), r.prompt_file);
  const prompt = readFileSync(r.prompt_file, 'utf8');
  assert.ok(prompt.includes(`docs/План 'p' [q] \u2019/plan.md`), prompt);
  const s = runLine(r.run, m);
  assert.equal(s.status, 0, s.stdout + s.stderr);
  const c = readJson(out);
  assert.deepEqual(c.argv, args);
  assert.equal(WIN ? oneBreak(c.stdin) : c.stdin, prompt);
  assert.ok(!existsSync(join(m, 'injected')), 'a quote in a path ended the string and ran a command');
});

test('I-7 win32: x.cmd and x.ps1 on PATH → run names x.cmd by full path and only it runs; a .cmd in a folder with space and parentheses works', { skip: !WIN && 'win32 only: .cmd, .ps1 and PowerShell' }, async () => {
  const m = repo();
  const bin = tmp();
  const out = join(tmp(), 'cap.json');
  const psMark = join(tmp(), 'ps1-ran');
  write(join(bin, 'x.cmd'), `@"${process.execPath}" "${CAPTURE}" "${out}" %*\r\n`);
  write(join(bin, 'x.ps1'), `Set-Content -LiteralPath '${psMark}' ran\r\n`);
  const claude = tmp();
  cfgIn(claude, { projects: [m], phases: { review: { agent: 'x' } }, agents: { x: { command: 'x plain value-2' } } });
  const e = { ...noPath(env(claude)), PATH: `${bin};${process.env.PATH}` };
  const r = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: e });
  assert.equal(r.status, 'manual', JSON.stringify(r));
  assert.equal(r.command.file, 'x');
  assert.ok(r.run.includes(`& ${D.psQuote(join(bin, 'x.cmd'))} 'plain'`), r.run);
  const s = runLine(r.run, m, e);
  assert.equal(s.status, 0, s.stdout + s.stderr);
  const c = readJson(out);
  assert.deepEqual(c.argv, ['plain', 'value-2']);
  assert.equal(oneBreak(c.stdin), readFileSync(r.prompt_file, 'utf8'));
  assert.ok(!existsSync(psMark), 'x.ps1 ran');
  // .cmd under "my (x) dir"
  const dir = join(tmp(), 'my (x) dir');
  const out2 = join(tmp(), 'cap2.json');
  write(join(dir, 'y.cmd'), `@"${process.execPath}" "${CAPTURE}" "${out2}" %*\r\n`);
  cfgIn(claude, { projects: [m], phases: { review: { agent: 'y' } }, agents: { y: { command: `"${join(dir, 'y.cmd')}" plain` } } });
  const r2 = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude) });
  assert.equal(r2.status, 'manual', JSON.stringify(r2));
  const s2 = runLine(r2.run, m);
  assert.equal(s2.status, 0, s2.stdout + s2.stderr);
  const c2 = readJson(out2);
  assert.deepEqual(c2.argv, ['plain']);
  assert.equal(oneBreak(c2.stdin), readFileSync(r2.prompt_file, 'utf8'));
});

test('I-22: an unclosed quote → bad config, exit 1, nothing runs, no prompt file (manual and auto)', () => {
  const m = repo();
  for (const mode of ['manual', 'auto']) {
    const claude = tmp();
    const mark = marker();
    cfgIn(claude, { mode, projects: [m], phases: { review: { agent: 'x' } }, agents: { x: { command: `"${process.execPath}" "${AGENT}" "${mark}` } } });
    const r = cli(m, env(claude), 'review', '--diff', 'unstaged', '--json');
    assert.equal(r.status, 1, mode);
    assert.equal(r.j.reason, 'config', mode);
    assert.match(r.j.error, /unclosed quote/, mode);
    assert.ok(!existsSync(mark), mode);
    assert.ok(!existsSync(promptDir(claude)), mode);
  }
});

test('I-15: the prompt file cannot be written → prompt-file, one JSON line, exit 1, the prompt is not printed', () => {
  const m = repo();
  const claude = tmp();
  cfgIn(claude, manualCfg([m]));
  write(promptDir(claude), 'a file where the folder should be');
  const r = cli(m, env(claude), 'review', '--diff', 'unstaged', '--prompt', 'SECRET-PROMPT-8', '--json');
  assert.equal(r.status, 1, r.stderr);
  assert.equal(r.stdout.trim().split('\n').length, 1);
  assert.equal(r.j.reason, 'prompt-file');
  assert.ok(!(r.stdout + r.stderr).includes('SECRET-PROMPT-8'));
});

test('I-8: a second run (another plan) replaces the one prompt file; the plan text stays out; same file through a link and another drive-letter case', async (t) => {
  const m = repo();
  write(join(m, 'docs', 'a', 'plan.md'), '# Plan A\nUNIQUE-PLAN-A-17\n');
  write(join(m, 'docs', 'b', 'plan.md'), '# Plan B\nUNIQUE-PLAN-B-23\n');
  const claude = tmp();
  cfgIn(claude, manualCfg([m]));
  const a = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude), plan: 'docs/a/plan.md' });
  const b = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude), plan: 'docs/b/plan.md' });
  assert.equal(a.prompt_file, b.prompt_file);
  const text = readFileSync(b.prompt_file, 'utf8');
  assert.ok(text.includes('docs/b/plan.md') && !text.includes('docs/a/plan.md'), text);
  assert.ok(!text.includes('UNIQUE-PLAN'), 'plan text in the prompt');
  assert.deepEqual(readdirSync(dirname(b.prompt_file)), ['dispatch-review.prompt.md']);
  assert.deepEqual(readdirSync(m, { recursive: true }).filter((f) => String(f).endsWith('.prompt.md')), []);
  if (WIN) {
    const flip = (m[0] === m[0].toLowerCase() ? m[0].toUpperCase() : m[0].toLowerCase()) + m.slice(1);
    assert.equal((await D.dispatch('review', { diff: 'unstaged', cwd: flip, env: env(claude) })).prompt_file, b.prompt_file);
  }
  const via = join(tmp(), 'via');
  if (!link(m, via)) { t.skip('the system refused to create a directory link'); return; }
  const v = await D.dispatch('review', { diff: 'unstaged', cwd: via, env: env(claude) });
  assert.equal(v.status, 'manual', JSON.stringify(v));
  assert.equal(v.prompt_file, b.prompt_file);
});

test('I-8: promptPath — a drive or filesystem root gives a valid name; the key ignores slashes and, on win32, case', () => {
  const name = (p) => basename(dirname(p));
  const valid = /^[^<>:"/\\|?*\u0000-\u001f]+-[0-9a-f]{6}$/;
  const here = D.promptPath({ dir: 'X', root: parse(tmp()).root, phase: 'check' });
  assert.match(name(here), valid);
  assert.equal(basename(here), 'dispatch-check.prompt.md');
  assert.match(name(D.promptPath({ dir: 'X', root: 'E:\\', phase: 'check', platform: 'win32' })), /^e_-[0-9a-f]{6}$/);
  assert.match(name(D.promptPath({ dir: 'X', root: '/', phase: 'check', platform: 'linux' })), /^root-[0-9a-f]{6}$/);
  const w = (root) => D.promptPath({ dir: 'X', root, phase: 'check', platform: 'win32' });
  assert.equal(w('C:\\Nowhere-zz\\Proj'), w('c:/nowhere-zz/proj'));
  assert.match(name(w('C:\\Nowhere-zz\\Proj')), /^proj-/);
  assert.equal(relative(dirname(dirname(w('C:\\Nowhere-zz\\Proj'))), join('X', 'sattva-dispatch')), '');
});

test('I-8: a link planted at the prompt file or the answer file is replaced; the file it points to is unchanged', async (t) => {
  const m = repo();
  const claude = tmp();
  cfgIn(claude, manualCfg([m]));
  const pf = D.promptPath({ dir: claude, root: m, phase: 'review' });
  mkdirSync(dirname(pf), { recursive: true });
  const victim = write(join(tmp(), 'victim.txt'), 'victim');
  try { symlinkSync(victim, pf, 'file'); } catch (e) { t.skip(`no right to create a file symlink here (${e.code})`); return; }
  const r = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude) });
  assert.equal(r.status, 'manual', JSON.stringify(r));
  assert.equal(r.prompt_file, pf);
  assert.equal(readFileSync(victim, 'utf8'), 'victim');
  assert.ok(!lstatSync(pf).isSymbolicLink());
  assert.match(readFileSync(pf, 'utf8'), /code reviewer/);
  const out = join(tmp(), 'answer.md');
  symlinkSync(victim, out, 'file');
  cfgIn(claude, autoCfg(marker(), [m]));
  const a = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude), out });
  assert.equal(a.status, 'completed', JSON.stringify(a));
  assert.equal(readFileSync(victim, 'utf8'), 'victim');
  assert.ok(!lstatSync(out).isSymbolicLink());
  assert.equal(readFileSync(out, 'utf8'), 'ok\n');
});

test('I-9 launchSpec: win32 .cmd / .bat → full-path cmd.exe /d /s /c with verbatim arguments; .exe and linux run directly', () => {
  const sys = { SystemRoot: 'C:\\Windows' };
  assert.deepEqual(D.launchSpec('C:\\my tools\\x.cmd', ['a b', 'a&b', ''], { cwd: 'C:\\p', env: sys, platform: 'win32' }), {
    file: 'C:\\Windows\\System32\\cmd.exe',
    args: ['/d', '/s', '/c', '""C:\\my tools\\x.cmd" "a b" "a&b" """'],
    options: { windowsVerbatimArguments: true },
  });
  assert.deepEqual(D.launchSpec('C:\\t\\Y.BAT', [], { cwd: 'C:\\p', env: sys, platform: 'win32' }).args, ['/d', '/s', '/c', '""C:\\t\\Y.BAT""']);
  // no wrapper: started as is, values cmd.exe would mangle are fine for a direct start
  assert.deepEqual(D.launchSpec('C:\\t\\y.exe', ['%x%', 'a"b', 'c\\'], { cwd: 'C:\\p', env: sys, platform: 'win32' }), { file: 'C:\\t\\y.exe', args: ['%x%', 'a"b', 'c\\'], options: {} });
  assert.deepEqual(D.launchSpec('/opt/x.cmd', ['a&b', '%x%'], { cwd: '/p', env: {}, platform: 'linux' }), { file: '/opt/x.cmd', args: ['a&b', '%x%'], options: {} });
});

test('I-9, I-15 launchSpec: each of " % ! ^ CR LF NUL and a trailing \\ in an argument or in the path → unsafe-arg with its number only', () => {
  const o = { cwd: 'C:\\p', env: { SystemRoot: 'C:\\Windows' }, platform: 'win32' };
  for (const ch of ['"', '%', '!', '^', '\r', '\n', '\0']) {
    const label = JSON.stringify(ch);
    const a = D.launchSpec('C:\\t\\x.cmd', ['ok', `VAL${ch}x`], o);
    assert.equal(a.reason, 'unsafe-arg', label);
    assert.match(a.error, /^value 2 /, label);
    assert.ok(!a.error.includes('VAL'), `${label}: the value is in the error`);
    const p = D.launchSpec(`C:\\VAL${ch}dir\\x.bat`, ['ok'], o);
    assert.equal(p.reason, 'unsafe-arg', `path ${label}`);
    assert.match(p.error, /^value 0 /, `path ${label}`);
    assert.ok(!p.error.includes('VAL'), `path ${label}`);
  }
  const b = D.launchSpec('C:\\t\\x.cmd', ['VALx\\'], o);
  assert.equal(b.reason, 'unsafe-arg');
  assert.match(b.error, /^value 1 /);
  assert.ok(!b.error.includes('VAL'));
});

test('I-9, I-15 launchSpec: a UNC cwd with .cmd / .bat → unc-cwd; with .exe → direct start; a drive cwd with .cmd → cmd.exe', () => {
  const o = (cwd) => ({ cwd, env: { SystemRoot: 'C:\\Windows' }, platform: 'win32' });
  for (const cwd of ['\\\\srv\\share\\p', '//srv/share/p']) {
    for (const exe of ['C:\\t\\x.cmd', 'C:\\t\\x.bat']) {
      const r = D.launchSpec(exe, ['a'], o(cwd));
      assert.equal(r.reason, 'unc-cwd', `${cwd} ${exe}`);
      assert.match(r.error, /\.exe/);
    }
    assert.deepEqual(D.launchSpec('C:\\t\\x.exe', ['a'], o(cwd)), { file: 'C:\\t\\x.exe', args: ['a'], options: {} });
  }
  assert.equal(D.launchSpec('C:\\t\\x.cmd', ['a'], o('D:\\p')).file, 'C:\\Windows\\System32\\cmd.exe');
});

test('I-9 systemExe: <SystemRoot>\\System32\\<name>, SystemRoot in any case; missing or relative → C:\\Windows', () => {
  assert.equal(D.systemExe('cmd.exe', { SYSTEMROOT: 'D:\\Win' }), 'D:\\Win\\System32\\cmd.exe');
  assert.equal(D.systemExe('taskkill.exe', { SYSTEMROOT: 'D:\\Win' }), 'D:\\Win\\System32\\taskkill.exe');
  assert.equal(D.systemExe('cmd.exe', { systemroot: 'E:\\W' }), 'E:\\W\\System32\\cmd.exe');
  assert.equal(D.systemExe('cmd.exe', {}), 'C:\\Windows\\System32\\cmd.exe');
  assert.equal(D.systemExe('cmd.exe', { SystemRoot: 'rel' }), 'C:\\Windows\\System32\\cmd.exe');
});

test('I-9 win32: a .cmd found by name and a .bat by full path, in a folder with a space, an & argument → completed, exact argv and stdin; command is cmd.exe', { skip: !WIN && 'win32 only: .cmd and .bat' }, async () => {
  const m = repo();
  const dir = join(tmp(), 'my tools');
  const out = join(tmp(), 'cap.json');
  const body = `@"${process.execPath}" "${CAPTURE}" "${out}" %*\r\n`;
  const cmdFile = write(join(dir, 'capx.cmd'), body);
  const batFile = write(join(dir, 'capy.bat'), body);
  const claude = tmp();
  const prompt = 'PROMPT & "quoted" %PATH% ^ !x! | <a> Привет\nline two';
  for (const [command, wrapper] of [['capx plain "a&b" "a b" --model {model}', cmdFile], [`"${batFile}" plain "a&b" "a b" --model {model}`, batFile]]) {
    cfgIn(claude, { mode: 'auto', projects: [m], phases: { review: { agent: 'w', model: 'm-1' } }, agents: { w: { command } } });
    const r = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: withPath(env(claude), dir), prompt });
    assert.equal(r.status, 'completed', JSON.stringify(r));
    assert.equal(r.command.file, D.systemExe('cmd.exe'));
    assert.match(r.command.file, /^[A-Za-z]:\\.+\\System32\\cmd\.exe$/);
    assert.ok(r.command.args.at(-1).includes(wrapper), JSON.stringify(r.command));
    const c = readJson(out);
    assert.deepEqual(c.argv, ['plain', 'a&b', 'a b', '--model', 'm-1']);
    assert.equal(c.stdin, prompt);
  }
  // a direct start names the program itself
  cfgIn(claude, { mode: 'auto', projects: [m], phases: { review: { agent: 'w' } }, agents: { w: { command: captureCmd(out) } } });
  const d = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude) });
  assert.equal(d.status, 'completed', JSON.stringify(d));
  assert.equal(d.command.file, process.execPath);
});

test('I-9, I-15: a dangerous model for a .cmd agent → unsafe-arg (number only), nothing runs', async () => {
  const m = repo();
  const mark = marker();
  const wrapper = write(join(tmp(), 'w dir', 'mk.cmd'), `@echo ran> "${mark}"\r\n`);
  const claude = tmp();
  cfgIn(claude, { mode: 'auto', projects: [m], phases: { review: { agent: 'w', model: 'VAL%PATH%' } }, agents: { w: { command: `"${wrapper}" --model {model}` } } });
  const r = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude), platform: 'win32' });
  assert.equal(r.reason, 'unsafe-arg', JSON.stringify(r));
  assert.match(r.error, /^value 2 /);
  assert.ok(!r.error.includes('VAL'));
  assert.ok(!existsSync(mark), 'the .cmd ran');
  if (WIN) {
    const j = cli(m, env(claude), 'review', '--diff', 'unstaged', '--json');
    assert.equal(j.status, 1);
    assert.equal(j.stdout.trim().split('\n').length, 1);
    assert.equal(j.j.reason, 'unsafe-arg');
    assert.ok(!existsSync(mark), 'the .cmd ran');
  }
});
