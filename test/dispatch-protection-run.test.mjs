// dispatch protection — the projects list, phases, safeEnv and the prompt on stdin (I-4, I-5, I-19, I-13, I-10 safeEnv, I-6). Imports only dispatch.mjs and dispatch-protection-kit.mjs (the helpers every part shares) and reads no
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
import { AGENT, EMPTY, WIN, autoCfg, captureCmd, cfgIn, cli, env, git, link, listed, made, manualCfg, marker, noGit, noPath, promptDir, read, readJson, refused, repo, superWithSub, tmp, worktree, write } from './dispatch-protection-kit.mjs';

after(() => { for (const d of made) try { rmSync(d, { recursive: true, force: true }); } catch { /* Windows file locks */ } });

test('I-4: no list, [], a string, a foreign, relative or missing path → noop project-not-listed, silent, nothing runs; unknown agent too', async () => {
  const m = repo();
  for (const projects of [undefined, [], m, [repo()], ['.'], [join(tmp(), 'missing')], [42]]) {
    const mark = marker();
    const claude = tmp();
    cfgIn(claude, autoCfg(mark, projects));
    const label = JSON.stringify(projects);
    const r = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude) });
    assert.equal(r.status, 'noop', label);
    assert.equal(r.reason, 'project-not-listed', label);
    const t = cli(m, env(claude), 'review', '--diff', 'unstaged');
    assert.equal(t.status, 0, label);
    assert.equal(t.stdout + t.stderr, '', label);
    assert.ok(!existsSync(mark), label);
  }
  const claude = tmp();
  cfgIn(claude, { projects: [], phases: { review: { agent: 'nope' } } });
  const u = cli(m, env(claude), 'review', '--diff', 'unstaged', '--json');
  assert.equal(u.status, 0);
  assert.equal(u.j.reason, 'project-not-listed');
});

test('I-5: an entry allows only that repository and its worktrees — not a parent, not the main from a worktree entry', async () => {
  const m = repo();
  mkdirSync(join(m, 'sub'));
  const w = worktree(m);
  assert.equal(await listed(m, [m]), 'ok');
  assert.equal(await listed(w, [m]), 'ok');
  assert.equal(await listed(join(m, 'sub'), [m]), 'ok');
  assert.equal(await listed(w, [w]), 'ok');
  assert.equal(await listed(m, [w]), 'project-not-listed');
  assert.equal(await listed(m, [dirname(m)]), 'project-not-listed');
  assert.equal(await listed(join(m, 'sub'), [join(m, 'sub')]), 'project-not-listed');
});

test('I-5: submodules — a superproject entry does not allow the submodule; the submodule checkout allows its worktree only', async () => {
  const { s, sub } = superWithSub();
  const sw = worktree(sub);
  assert.equal(await listed(sub, [s]), 'project-not-listed');
  assert.equal(await listed(sub, [sub]), 'ok');
  assert.equal(await listed(sw, [sub]), 'ok');
  assert.equal(await listed(s, [sub]), 'project-not-listed');
});

test('I-5: a worktree of a bare repository is allowed by the bare repository path', async () => {
  const b = join(tmp(), 'b.git');
  assert.equal(git(tmp(), 'clone', '-q', '--bare', repo(), b).status, 0);
  const bw = join(tmp(), 'bw');
  assert.equal(git(b, 'worktree', 'add', '-q', '--detach', bw).status, 0);
  assert.equal(await listed(bw, [b]), 'ok');
  assert.equal(await listed(bw, [dirname(b)]), 'project-not-listed');
});

test('I-5: git missing, cwd a subfolder — the root entry allows it, a subfolder entry does not', async () => {
  const m = repo();
  mkdirSync(join(m, 'sub'));
  assert.equal(await listed(join(m, 'sub'), [m], noGit), 'ok');
  assert.equal(await listed(join(m, 'sub'), [join(m, 'sub')], noGit), 'project-not-listed');
  assert.deepEqual(D.projectIds(join(m, 'sub'), { env: noGit(EMPTY) }), [m]);
});

test('I-5: win32 — an entry in another case is the same project', { skip: !WIN && 'win32 only: paths are case-sensitive here' }, async () => {
  const m = repo();
  assert.equal(await listed(m, [m.toUpperCase()]), 'ok');
  assert.ok(D.isListed({ projects: [m.toLowerCase()] }, [m]));
});

test('I-19: removing the phase, the project or the whole file switches dispatch off', async () => {
  const m = repo();
  const claude = tmp();
  const mark = marker();
  const cfg = autoCfg(mark, [m]);
  cfgIn(claude, cfg);
  assert.equal((await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude) })).status, 'completed');
  assert.ok(existsSync(mark));
  unlinkSync(mark);
  cfgIn(claude, { ...cfg, phases: {} });
  assert.equal((await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude) })).reason, 'no-phase-entry');
  cfgIn(claude, { ...cfg, projects: [] });
  assert.equal((await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude) })).reason, 'project-not-listed');
  unlinkSync(join(claude, 'sattva-dispatch.json'));
  assert.equal((await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude) })).reason, 'no-config');
  assert.ok(!existsSync(mark));
});

test('I-13: an unknown phase is exit 2 even without a settings file', () => {
  const r = cli(repo(), env(tmp()), 'implement');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown phase/);
});

test('I-10 safeEnv (linux): one PATH; empty, relative and in-repository entries dropped, outside kept; only dangerous → /usr/bin:/bin', () => {
  const e = D.safeEnv({ Path: '/ignored', path: '/ignored2', PATH: '/usr/local/bin::rel/bin:./x:/r/bin:/r:/r-other:/opt/b', HOME: '/h' }, { roots: ['/r'], platform: 'linux' });
  assert.equal(e.PATH, '/usr/local/bin:/r-other:/opt/b');
  assert.equal(e.Path, undefined);
  assert.equal(e.path, undefined);
  assert.equal(e.HOME, '/h');
  assert.equal(D.safeEnv({ Path: '/a:/b' }, { platform: 'linux' }).PATH, '/a:/b');
  assert.equal(D.safeEnv({ Path: '/p', path: '/q' }, { platform: 'linux' }).PATH, '/p');
  assert.equal(D.safeEnv({ PATH: ':rel:/r/x' }, { roots: ['/r'], platform: 'linux' }).PATH, '/usr/bin:/bin');
  assert.equal(D.safeEnv({}, { platform: 'linux' }).PATH, '/usr/bin:/bin');
  assert.ok(!('NoDefaultCurrentDirectoryInExePath' in D.safeEnv({}, { platform: 'linux' })));
});

test('I-10 safeEnv (win32): Path/PATH merged, quotes removed, NoDefaultCurrentDirectoryInExePath=1, fallback from SystemRoot in any case', () => {
  const e = D.safeEnv({
    Path: 'C:\\Tools;"D:\\Quoted Dir";;rel\\bin;C:agent;C:\\r\\bin;C:\\R;C:\\r-other',
    nodefaultcurrentdirectoryinexepath: '0',
    SystemRoot: 'C:\\Windows',
  }, { roots: ['C:\\r'], platform: 'win32' });
  assert.equal(e.PATH, 'C:\\Tools;D:\\Quoted Dir;C:\\r-other');
  assert.equal(e.Path, undefined);
  assert.equal(e.nodefaultcurrentdirectoryinexepath, undefined);
  assert.equal(e.NoDefaultCurrentDirectoryInExePath, '1');
  assert.equal(D.safeEnv({ PATH: 'C:\\a', Path: 'C:\\b' }, { platform: 'win32' }).PATH, 'C:\\a');
  assert.equal(D.safeEnv({ PATH: ';rel;C:\\r\\x', SystemRoot: 'C:\\Win2' }, { roots: ['C:\\r'], platform: 'win32' }).PATH, 'C:\\Win2\\System32');
  assert.equal(D.safeEnv({ SYSTEMROOT: 'D:\\Win' }, { platform: 'win32' }).PATH, 'D:\\Win\\System32');
  assert.equal(D.safeEnv({}, { platform: 'win32' }).PATH, 'C:\\Windows\\System32');
  assert.equal(D.safeEnv({ SystemRoot: 'rel' }, { platform: 'win32' }).PATH, 'C:\\Windows\\System32');
});

test('I-10 safeEnv (this system): a program in the repository is not found through PATH, also through an outside link', (t) => {
  const m = repo();
  write(join(m, 'bin', WIN ? 'tool.cmd' : 'tool'), WIN ? '@echo off\r\n' : '#!/bin/sh\n');
  const base = { PATHEXT: '.CMD;.EXE', SystemRoot: process.env.SystemRoot };
  assert.ok(D.resolveExecutable('tool', { env: { ...base, PATH: join(m, 'bin') }, cwd: m }), 'sanity: found without safeEnv');
  assert.equal(D.resolveExecutable('tool', { env: D.safeEnv({ ...base, PATH: join(m, 'bin') }, { roots: [m] }), cwd: m }), null);
  const out = join(tmp(), 'link');
  if (!link(join(m, 'bin'), out)) { t.skip('the system refused to create a directory link'); return; }
  const outside = tmp();
  const e = D.safeEnv({ PATH: [out, outside].join(WIN ? ';' : ':') }, { roots: [m] });
  assert.equal(e.PATH, outside);
});

test('I-10: a fake git in the nearest repository folder on PATH (absolute, relative, empty entry / working folder) never runs', () => {
  const m = repo();
  const w = worktree(m); // projects lists only the main checkout: allowed only when the real git found it from the worktree
  const mark = join(tmp(), 'git-ran');
  const realPath = process.env.PATH;
  const claude = tmp();
  cfgIn(claude, manualCfg([m]));
  const off = tmp();
  cfgIn(off, manualCfg([]));
  let cases;
  let base;
  if (WIN) {
    // git.exe = a copy of whoami.exe (fails on git's arguments, so the project would not be found); git.cmd would leave a marker
    copyFileSync(join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'whoami.exe'), join(w, 'git.exe'));
    write(join(w, 'git.cmd'), `@echo ran> "${mark}"\r\n@exit /b 1\r\n`);
    base = (c) => Object.fromEntries(Object.entries(env(c)).filter(([k]) => !/^(path|nodefaultcurrentdirectoryinexepath)$/i.test(k)));
    cases = [['absolute', `${w};${realPath}`], ['relative', `.;${realPath}`], ['working folder, variable removed', realPath]];
  } else {
    write(join(w, 'git'), `#!/bin/sh\necho ran > '${mark}'\nexit 1\n`);
    chmodSync(join(w, 'git'), 0o755);
    base = (c) => noPath(env(c));
    cases = [['absolute', `${w}:${realPath}`], ['relative', `.:${realPath}`], ['empty entry', `:${realPath}`]];
  }
  for (const [label, PATH] of cases) {
    const r = cli(w, { ...base(claude), PATH }, 'review', '--diff', 'unstaged', '--json');
    assert.equal(r.j && r.j.status, 'manual', `${label}: ${r.stdout}${r.stderr}`);
    const n = cli(w, { ...base(off), PATH }, 'review', '--diff', 'unstaged', '--json');
    assert.equal(n.j && n.j.reason, 'project-not-listed', label);
    assert.ok(!existsSync(mark), `${label}: the fake git ran`);
  }
});

test('I-6: built-in templates take no prompt argument', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(D.BUILTIN_AGENTS).map(([k, v]) => [k, v.command])), {
    codex: 'codex exec --sandbox read-only --model {model} -',
    gemini: 'gemini --approval-mode default --model {model}',
    claude: 'claude -p --setting-sources user --strict-mcp-config --permission-mode plan --model {model}',
  });
});

test('I-6: auto — no prompt in argv, the whole prompt on stdin (built and --prompt); auto without --print writes no prompt file', async () => {
  const m = repo();
  write(join(m, 'docs', 'p', 'plan.md'), '# Plan\n');
  const claude = tmp();
  const out = join(tmp(), 'cap.json');
  cfgIn(claude, { mode: 'auto', projects: [m], phases: { review: { agent: 'c', model: 'mm' } }, agents: { c: { command: captureCmd(out, '--model {model}') } } });
  const r = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude), plan: 'docs/p/plan.md' });
  assert.equal(r.status, 'completed', JSON.stringify(r));
  const c = readJson(out);
  assert.deepEqual(c.argv, ['--model', 'mm']);
  assert.equal(c.stdin, D.buildPrompt('review', { diff: 'unstaged', plan: 'docs/p/plan.md' }));
  const own = 'my own prompt — Привет\nline two';
  const p = cli(m, env(claude), 'review', '--diff', 'unstaged', '--prompt', own, '--json');
  assert.equal(p.j.status, 'completed', p.stdout + p.stderr);
  const c2 = readJson(out);
  assert.deepEqual(c2.argv, ['--model', 'mm']);
  assert.equal(c2.stdin, own);
  assert.ok(!existsSync(D.promptPath({ dir: claude, root: m, phase: 'review' })), 'auto wrote a prompt file');
});

test('I-6, I-15: {prompt} or "{prompt}" in the chosen template → prompt-in-argv in manual and auto; nothing runs, no prompt file', () => {
  const m = repo();
  const secret = 'SECRET-PROMPT-TEXT-5';
  for (const mode of ['manual', 'auto']) {
    for (const tpl of ['{prompt}', '"{prompt}"', '--p={prompt}']) {
      const label = `${mode} ${tpl}`;
      const claude = tmp();
      const mark = marker();
      cfgIn(claude, { mode, projects: [m], phases: { review: { agent: 'x' } }, agents: { x: { command: `"${process.execPath}" "${AGENT}" "${mark}" ${tpl}` } } });
      const r = cli(m, env(claude), 'review', '--diff', 'unstaged', '--prompt', secret, '--json');
      assert.equal(r.status, 1, label);
      assert.equal(r.stdout.trim().split('\n').length, 1, label);
      assert.equal(r.j.reason, 'prompt-in-argv', label);
      assert.match(r.j.error, /stdin/, label);
      assert.ok(!existsSync(mark), `${label}: the command ran`);
      assert.ok(!existsSync(promptDir(claude)), `${label}: a prompt file was written`);
      assert.ok(!(r.stdout + r.stderr).includes(secret), `${label}: the prompt was printed`);
    }
  }
  // the template of an agent that is not chosen is not checked
  const claude = tmp();
  cfgIn(claude, { projects: [m], phases: { review: { agent: 'codex' } }, agents: { other: { command: 'y {prompt}' } } });
  assert.equal(cli(m, env(claude), 'review', '--diff', 'unstaged', '--json').j.status, 'manual');
});

test('I-6: an agent that closes stdin at once and answers → the result follows its exit code (0 completed, 3 exit), 2 MiB prompt', async () => {
  const m = repo();
  const closer = write(join(tmp(), 'closer.mjs'), 'process.stdin.destroy(); process.stdout.write("answer\\n"); process.exitCode = Number(process.argv[2]);');
  for (const code of [0, 3]) {
    const claude = tmp();
    cfgIn(claude, { mode: 'auto', projects: [m], phases: { review: { agent: 'c' } }, agents: { c: { command: `"${process.execPath}" "${closer}" ${code}` } } });
    const r = await D.dispatch('review', { diff: 'unstaged', cwd: m, env: env(claude), prompt: 'p'.repeat(2 * 1024 * 1024) });
    assert.equal(r.status, code ? 'error' : 'completed', `${code}: ${r.reason} ${r.error || ''}`);
    if (code) assert.equal(r.reason, 'exit');
    assert.match(code ? r.stdout : readFileSync(r.output_file, 'utf8'), /answer/);
  }
});

test('I-6: runChild — 1 MiB of input reaches a reader whole; an agent that does not read, closes stdin and exits 0 or 3 → one result, no unhandled error', async () => {
  const errors = [];
  const onError = (e) => errors.push(e);
  process.on('uncaughtException', onError);
  process.on('unhandledRejection', onError);
  try {
    const input = 'й'.repeat(600 * 1024); // 1.2 MiB in UTF-8
    const reader = await D.runChild(process.execPath, ['-e', 'let n = 0; process.stdin.on("data", (d) => { n += d.length; }); process.stdin.on("end", () => process.stdout.write(String(n)));'], { cwd: tmp(), timeoutMs: 60000, env: process.env, input });
    assert.equal(reader.code, 0, reader.stderr);
    assert.equal(Number(reader.stdout), Buffer.byteLength(input));
    for (const code of [0, 3]) {
      const res = await D.runChild(process.execPath, ['-e', `process.stdin.destroy(); process.exit(${code});`], { cwd: tmp(), timeoutMs: 60000, env: process.env, input: 'x'.repeat(2 * 1024 * 1024) });
      assert.equal(res.error, undefined, String(code));
      assert.equal(res.code, code);
    }
    await new Promise((r) => setTimeout(r, 300)); // a late stdin error would surface here
    assert.deepEqual(errors, []);
  } finally {
    process.off('uncaughtException', onError);
    process.off('unhandledRejection', onError);
  }
});
