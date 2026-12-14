// dispatch protection (Tasks 2–8): settings outside the repository, the projects list, the old project file notice, git
// that cannot be swapped through PATH or the working folder, the prompt on stdin only and the manual-mode prompt file and
// run line, .cmd / .bat through cmd.exe, programs that cannot come from the project, the process tree killed on timeout,
// output (UTF-8, empty answer, flushing, the "| " prefix), command-line errors, the exact review targets (PR range) and
// the answer: its place next to the prompt, one per phase, bound to the code, plan and settings; no project file in a
// custom auto command (project-file).
// Self-contained: it imports only dispatch.mjs and reads no other repository file, so the pair can run in a Linux
// container. Every run sets CLAUDE_CONFIG_DIR: the real ~/.claude is never read.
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

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'verify', 'scripts', 'dispatch.mjs');
const WIN = process.platform === 'win32';

const made = [];
after(() => { for (const d of made) try { rmSync(d, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
const tmp = () => { const d = realpathSync.native(mkdtempSync(join(tmpdir(), 'sattva-dprot-'))); made.push(d); return d; };
const write = (file, body) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body)); return file; };
const git = (cwd, ...a) => spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'protocol.file.allow=always', ...a], { encoding: 'utf8' });

function repo(dir = tmp()) {
  git(dir, 'init', '-q', '-b', 'main');
  write(join(dir, 'a.txt'), 'a\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'seed');
  return dir;
}
const worktree = (from) => { const w = join(tmp(), 'wt'); const r = git(from, 'worktree', 'add', '-q', '--detach', w); assert.equal(r.status, 0, r.stderr); return w; };
function superWithSub() {
  const s = repo();
  const r = git(s, 'submodule', 'add', '-q', repo(), 'sub');
  assert.equal(r.status, 0, r.stderr);
  git(s, 'commit', '-qm', 'sub');
  return { s, sub: join(s, 'sub') };
}
// a directory link: a junction on Windows (no privilege needed); false when the system refuses
const link = (target, path) => { try { symlinkSync(target, path, WIN ? 'junction' : 'dir'); return true; } catch { return false; } };

// an agent outside every repository that leaves a marker file when it runs
const AGENT = write(join(tmp(), 'mark.mjs'), 'import { writeFileSync } from "node:fs"; writeFileSync(process.argv[2], "ran"); process.stdout.write("ok\\n");');
const marker = () => join(tmp(), 'marker');
const autoCfg = (mark, projects) => ({ mode: 'auto', projects, phases: { review: { agent: 'm' } }, agents: { m: { command: `"${process.execPath}" "${AGENT}" "${mark}"` } } });
const manualCfg = (projects) => ({ projects, phases: { review: { agent: 'codex' } } });
const cfgIn = (dir, body) => write(join(dir, 'sattva-dispatch.json'), body);

const env = (claude, extra = {}) => ({ ...process.env, CLAUDE_CONFIG_DIR: claude, ...extra });
const noPath = (e) => Object.fromEntries(Object.entries(e).filter(([k]) => k.toLowerCase() !== 'path'));
const EMPTY = tmp();
const noGit = (claude) => ({ ...noPath(process.env), PATH: EMPTY, CLAUDE_CONFIG_DIR: claude }); // git is not on PATH
const cli = (cwd, e, ...args) => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, env: e, encoding: 'utf8' });
  let j = null;
  try { j = JSON.parse(r.stdout); } catch { /* text mode */ }
  return { ...r, j };
};
// 'ok' when the project is allowed (manual result), otherwise the reason
async function listed(cwd, projects, mk = env) {
  const c = tmp();
  cfgIn(c, manualCfg(projects));
  const r = await D.dispatch('review', { diff: 'unstaged', cwd, env: mk(c) });
  return r.status === 'manual' ? 'ok' : r.reason;
}
// settings at `file` (listed, auto, marker command) must give config-in-repo and never run
async function inRepo(label, cwd, file, how = 'env') {
  const mark = marker();
  write(file, autoCfg(mark, [cwd]));
  const opts = how === 'env' ? { cwd, env: env(dirname(file)) } : { cwd, env: env(tmp()), config: file };
  const r = await D.dispatch('review', opts);
  assert.equal(r.status, 'error', `${label}: ${JSON.stringify(r)}`);
  assert.equal(r.reason, 'config-in-repo', label);
  assert.ok(!existsSync(mark), `${label}: the command ran`);
}

// ---------- I-1 ----------

test('I-1: a committed project file with auto and a marker command is not read → noop no-config, nothing runs', () => {
  const dir = repo();
  const mark = marker();
  write(join(dir, '.claude', 'sattva-dispatch.json'), autoCfg(mark, [dir]));
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'legacy settings');
  const r = cli(dir, env(tmp()), 'review', '--diff', 'unstaged', '--json');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.j.status, 'noop');
  assert.equal(r.j.reason, 'no-config');
  assert.ok(!existsSync(mark));
});

test('I-1: settings from CLAUDE_CONFIG_DIR and from --config outside the repository are read; the default is ~/.claude', async () => {
  const dir = repo();
  const claude = tmp();
  cfgIn(claude, manualCfg([dir]));
  assert.equal((await D.dispatch('review', { diff: 'unstaged', cwd: dir, env: env(claude) })).status, 'manual');
  const other = cfgIn(tmp(), manualCfg([dir]));
  assert.equal((await D.dispatch('review', { diff: 'unstaged', cwd: dir, env: env(tmp()), config: other })).status, 'manual');
  // --config is still bound by "projects"
  const unlisted = cfgIn(tmp(), manualCfg([]));
  assert.equal((await D.dispatch('review', { diff: 'unstaged', cwd: dir, env: env(tmp()), config: unlisted })).reason, 'project-not-listed');
  // where the default lives (pure: nothing is read)
  assert.equal(D.claudeDir({}, dir), join(homedir(), '.claude'));
  assert.equal(D.claudeDir({ CLAUDE_CONFIG_DIR: 'cfg' }, dir), join(dir, 'cfg'));
  assert.equal(D.configPath({ env: { CLAUDE_CONFIG_DIR: claude }, cwd: dir }), join(claude, 'sattva-dispatch.json'));
  assert.equal(D.configPath({ file: 'x.json', env: {}, cwd: join(dir, 'sub'), root: dir }), join(dir, 'x.json'));
});

// ---------- I-2 ----------

test('I-2: inside / real — `..name` is inside, `..` is not, a missing path resolves through its parent', () => {
  const d = tmp();
  assert.ok(D.inside(d, d));
  assert.ok(D.inside(d, join(d, '..name', 'x')));
  assert.ok(!D.inside(d, join(d, '..', 'x')));
  assert.ok(!D.inside(join(d, 'a'), join(d, 'ab')));
  assert.equal(D.real(join(d, 'missing', 'deeper')), join(d, 'missing', 'deeper'));
});

test('I-2: settings inside the worktree, main checkout or superproject → config-in-repo (CLAUDE_CONFIG_DIR and --config), never read', async () => {
  const m = repo();
  await inRepo('worktree, CLAUDE_CONFIG_DIR', m, join(m, 'cfg', 'sattva-dispatch.json'));
  await inRepo('worktree, --config', m, join(m, 'x.json'), 'config');
  await inRepo('folder ..name', m, join(m, '..cfg', 'sattva-dispatch.json'));
  mkdirSync(join(m, 'deep'));
  await inRepo('cwd is a subfolder of the main checkout', join(m, 'deep'), join(m, 'cfg2', 'sattva-dispatch.json'));
  const w = worktree(m);
  await inRepo('main checkout from a worktree, CLAUDE_CONFIG_DIR', w, join(m, 'cfg3', 'sattva-dispatch.json'));
  await inRepo('main checkout from a worktree, --config', w, join(m, 'y.json'), 'config');
  const { s, sub } = superWithSub();
  await inRepo('superproject from the submodule', sub, join(s, 'cfg', 'sattva-dispatch.json'));
  const sw = worktree(sub);
  await inRepo('submodule checkout from its outside worktree', sw, join(sub, 'cfg', 'sattva-dispatch.json'));
  await inRepo('superproject from the submodule worktree', sw, join(s, 'cfg2', 'sattva-dispatch.json'));
  if (WIN) await inRepo('other case on win32', m, join(m.toUpperCase(), 'cfg4', 'sattva-dispatch.json'));
  // I-15: one JSON line in stdout, exit 1
  const r = cli(m, env(join(m, 'cfg')), 'review', '--diff', 'unstaged', '--json');
  assert.equal(r.status, 1);
  assert.equal(r.stdout.trim().split('\n').length, 1);
  assert.equal(r.j.reason, 'config-in-repo');
});

test('I-2: links — outside → inside and inside → outside are both config-in-repo', async (t) => {
  const m = repo();
  mkdirSync(join(m, 'inner'));
  const out = join(tmp(), 'link');
  if (!link(join(m, 'inner'), out)) { t.skip('the system refused to create a directory link'); return; }
  await inRepo('link outside the repository pointing inside', m, join(out, 'sattva-dispatch.json'));
  assert.ok(link(tmp(), join(m, 'lnk')));
  await inRepo('link inside the repository pointing outside', m, join(m, 'lnk', 'sattva-dispatch.json'));
});

test('I-2: git missing (PATH without git), cwd a subfolder → the folder with .git still counts', async () => {
  const m = repo();
  mkdirSync(join(m, 'sub'));
  const mark = marker();
  const file = write(join(m, 'cfg', 'sattva-dispatch.json'), autoCfg(mark, [m]));
  const r = await D.dispatch('review', { diff: 'unstaged', cwd: join(m, 'sub'), env: noGit(dirname(file)) });
  assert.equal(r.reason, 'config-in-repo');
  assert.ok(!existsSync(mark));
  assert.deepEqual(D.projectRoots(join(m, 'sub'), { env: noGit(EMPTY) }), [m]);
});

test('I-2, I-5: core.worktree only in config.worktree (extensions.worktreeConfig) — the submodule checkout is still found', async () => {
  const { s, sub } = superWithSub();
  const sw = worktree(sub);
  const common = git(sub, 'rev-parse', '--path-format=absolute', '--git-common-dir').stdout.trim();
  const cw = git(sub, 'config', '--file', join(common, 'config'), '--get', 'core.worktree').stdout.trim();
  assert.ok(cw, 'the submodule has core.worktree');
  for (const a of [['core.repositoryformatversion', '1'], ['extensions.worktreeConfig', 'true'], ['--unset', 'core.worktree']]) {
    assert.equal(git(sub, 'config', '--file', join(common, 'config'), ...a).status, 0, a.join(' '));
  }
  git(sub, 'config', '--file', join(common, 'config.worktree'), 'core.worktree', cw);
  await inRepo('submodule checkout from its worktree', sw, join(sub, 'cfg', 'sattva-dispatch.json'));
  assert.equal(await listed(sw, [sub]), 'ok');
  assert.equal(await listed(s, [sub]), 'project-not-listed');
});

test('I-2: cwd outside git — settings in its subfolders are read, no config-in-repo, no notice', async (t) => {
  const out = tmp();
  if (git(out, 'rev-parse', '--show-toplevel').status === 0) { t.skip('the temp folder is inside a git repository'); return; }
  write(join(out, '.claude', 'sattva-dispatch.json'), manualCfg([out]));
  const r = cli(out, env(join(out, '.claude')), 'review', '--diff', 'unstaged', '--json');
  assert.equal(r.j.status, 'manual', r.stdout + r.stderr);
  assert.ok(!('notice' in r.j));
  const out2 = tmp();
  cfgIn(join(out2, 'cfg'), manualCfg([out2]));
  assert.equal((await D.dispatch('review', { diff: 'unstaged', cwd: out2, env: env(join(out2, 'cfg')) })).status, 'manual');
  assert.deepEqual(D.projectRoots(out2), []);
});

// ---------- I-3 ----------

test('I-3: the old project file (broken JSON) is not read — noop with notice; text mode: one stderr line, empty stdout', () => {
  const m = repo();
  write(join(m, '.claude', 'sattva-dispatch.json'), '{ broken');
  const claude = tmp();
  const j = cli(m, env(claude), 'review', '--diff', 'unstaged', '--json');
  assert.equal(j.status, 0, j.stderr);
  assert.equal(j.j.status, 'noop');
  assert.equal(j.j.reason, 'no-config');
  assert.match(j.j.notice, /^\.claude\/sattva-dispatch\.json in this project is no longer read: move its settings to .+ and add this project to "projects"$/);
  assert.ok(j.j.notice.includes(join(claude, 'sattva-dispatch.json')), j.j.notice);
  const t = cli(m, env(claude), 'review', '--diff', 'unstaged');
  assert.equal(t.stdout, '');
  assert.equal(t.stderr.trim().split('\n').length, 1);
  assert.match(t.stderr, /no longer read/);
  // with a broken new file (exit 1) and with a manual result the notice is still there
  const bad = tmp();
  cfgIn(bad, '{ also broken');
  const b = cli(m, env(bad), 'review', '--diff', 'unstaged', '--json');
  assert.equal(b.status, 1);
  assert.equal(b.j.reason, 'config');
  assert.doesNotMatch(b.j.error, /also broken/);
  assert.match(b.j.notice, /no longer read/);
  const ok = tmp();
  cfgIn(ok, manualCfg([m]));
  const k = cli(m, env(ok), 'review', '--diff', 'unstaged', '--json');
  assert.equal(k.j.status, 'manual');
  assert.match(k.j.notice, /no longer read/);
});

test('I-3: no notice when the old file is the default path; a default path inside the repository is not suggested', () => {
  const m = repo();
  write(join(m, '.claude', 'sattva-dispatch.json'), '{ broken');
  const same = cli(m, env(join(m, '.claude')), 'review', '--diff', 'unstaged', '--json');
  assert.equal(same.j.reason, 'config-in-repo');
  assert.ok(!('notice' in same.j));
  const inside = cli(m, env(join(m, 'not-yet')), 'review', '--diff', 'unstaged', '--json');
  assert.equal(inside.j.reason, 'no-config');
  assert.match(inside.j.notice, /move its settings to a sattva-dispatch\.json outside the repository and/);
  assert.ok(!inside.j.notice.includes('not-yet'));
});

test('I-3: a default path in a not yet created folder under an outside link into the repository is not suggested', (t) => {
  const m = repo();
  write(join(m, '.claude', 'sattva-dispatch.json'), '{}');
  mkdirSync(join(m, 'inner'));
  const out = join(tmp(), 'link');
  if (!link(join(m, 'inner'), out)) { t.skip('the system refused to create a directory link'); return; }
  const n = D.legacyNotice({ env: env(join(out, 'new')), cwd: m });
  assert.match(n, /outside the repository/);
  assert.ok(!n.includes(out));
});

test('I-3: git missing, cwd a subfolder, old file at the root → notice', () => {
  const m = repo();
  write(join(m, '.claude', 'sattva-dispatch.json'), '{}');
  mkdirSync(join(m, 'sub'));
  const claude = tmp();
  const n = D.legacyNotice({ env: noGit(claude), cwd: join(m, 'sub') });
  assert.ok(n && n.includes(join(claude, 'sattva-dispatch.json')), n);
  assert.equal(D.legacyNotice({ env: noGit(claude), cwd: repo() }), null);
});

// ---------- I-4 / I-5 ----------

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

// ---------- I-19 ----------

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

// ---------- I-13: phase first ----------

test('I-13: an unknown phase is exit 2 even without a settings file', () => {
  const r = cli(repo(), env(tmp()), 'implement');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown phase/);
});

// ---------- I-10: safeEnv and git ----------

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

// ---------- I-6: the prompt on stdin only ----------

// an agent outside every repository that writes { argv, stdin } to the file named by its first argument
const CAPTURE = write(join(tmp(), 'capture.mjs'), [
  'import { writeFileSync } from "node:fs";',
  'const chunks = [];',
  'process.stdin.on("data", (c) => chunks.push(c));',
  'process.stdin.on("end", () => {',
  '  writeFileSync(process.argv[2], JSON.stringify({ argv: process.argv.slice(3), stdin: Buffer.concat(chunks).toString("utf8") }));',
  '  process.stdout.write("captured\\n");',
  '});',
].join('\n'));
const captureCmd = (out, extra = '') => `"${process.execPath}" "${CAPTURE}" "${out}" ${extra}`.trim();
const readJson = (f) => JSON.parse(readFileSync(f, 'utf8'));
const promptDir = (claude) => join(claude, 'sattva-dispatch');
// PowerShell adds one line break when it pipes a string to a program: drop at most one, never trim
const oneBreak = (s) => (s.endsWith('\r\n') ? s.slice(0, -2) : s.endsWith('\n') ? s.slice(0, -1) : s);
const runLine = (run, cwd, e = process.env) => (WIN
  ? spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', run], { cwd, env: e, encoding: 'utf8' })
  : spawnSync('sh', ['-c', run], { cwd, env: e, encoding: 'utf8' }));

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

// ---------- I-7: manual mode — prompt file and run line ----------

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

// ---------- I-8: one prompt file per phase per worktree ----------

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

// ---------- I-9: .cmd and .bat through cmd.exe ----------

// a program that leaves `mark` when it runs: a .cmd on win32, an executable sh script elsewhere (`name` without extension)
function markerProgram(file, mark) {
  if (WIN) return write(`${file}.cmd`, `@echo ran> "${mark}"\r\n`);
  write(file, `#!/bin/sh\necho ran > '${mark}'\n`);
  chmodSync(file, 0o755);
  return file;
}
// a CLI that runs CAPTURE (argv and stdin into `out`): a .cmd on win32, an sh script elsewhere
function captureProgram(file, out) {
  if (WIN) return write(`${file}.cmd`, `@"${process.execPath}" "${CAPTURE}" "${out}" %*\r\n`);
  write(file, `#!/bin/sh\nexec "${process.execPath}" "${CAPTURE}" "${out}" "$@"\n`);
  chmodSync(file, 0o755);
  return file;
}
const withPath = (e, ...dirs) => ({ ...noPath(e), PATH: [...dirs, process.env.PATH].join(delimiter) });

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

// ---------- I-10: the program cannot come from the project ----------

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

// ---------- I-11: timeout and stop ----------

const SIGS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const stop = (...pids) => {
  for (const pid of pids.filter(Boolean)) {
    if (WIN) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    else try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
  }
};
async function gone(pid, ms = 10000) {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(100)) if (!alive(pid)) return true;
  return !alive(pid);
}
// [agent pid, grandchild pid] from the file TREE writes; [] when it is not there (yet)
const pidsIn = (f) => { try { return readFileSync(f, 'utf8').trim().split(' ').map(Number); } catch { return []; } };
async function waitPids(f, ms = 20000) {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(100)) if (pidsIn(f).length === 2) return pidsIn(f);
  return pidsIn(f);
}
// an agent that starts a grandchild holding its stdout, writes "<pid> <grandchild pid>" to argv[2], prints a partial
// answer, then hangs — or, with `exit`, ends at once (exit code 0) while the grandchild keeps stdout open. On win32 the
// grandchild is detached: Node puts its other children in a job that dies with it, a CLI not written in Node does not
// (detached there keeps the parent link, so taskkill /T still finds it; on POSIX it would leave the process group)
const TREE = write(join(tmp(), 'tree.mjs'), [
  'import { spawn } from "node:child_process";',
  'import { writeFileSync } from "node:fs";',
  'const g = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: ["ignore", "inherit", "inherit"], detached: process.platform === "win32" });',
  'writeFileSync(process.argv[2], `${process.pid} ${g.pid}`);',
  'process.stdout.write("partial answer\\n");',
  'if (process.argv[3] === "exit") g.unref(); else setInterval(() => {}, 1000);',
].join('\n'));
// a process that imports dispatch.mjs and calls runChild on TREE with a stand-in `kill` (`none` kills nothing, `direct`
// kills only the agent), timeout 1 s; prints { timedOut, timeout } and ends on its own — no process.exit
const RUN_CHILD = write(join(tmp(), 'run-child.mjs'), [
  'const [url, agent, pids, how] = process.argv.slice(2);',
  'const { runChild } = await import(url);',
  'const kill = how === "none" ? () => false : (c) => { c.kill("SIGKILL"); return false; };',
  'const r = await runChild(process.execPath, [agent, pids], { cwd: process.cwd(), timeoutMs: 1000, env: process.env, kill });',
  'process.stdout.write(JSON.stringify({ timedOut: r.timedOut, timeout: r.timeout }));',
].join('\n'));
// a node process of its own; resolves on its exit (killed after limitMs) with its output and run time; `.pid` is set
function runNode(args, { cwd, env: e = process.env, limitMs = 30000 } = {}) {
  let pid;
  const done = new Promise((res) => {
    const t0 = Date.now();
    const p = spawn(process.execPath, args, { cwd, env: e });
    pid = p.pid;
    let stdout = '';
    let stderr = '';
    p.stdout.on('data', (d) => { stdout += d; });
    p.stderr.on('data', (d) => { stderr += d; });
    const limit = setTimeout(() => stop(p.pid), limitMs);
    p.on('exit', (code) => {
      const ms = Date.now() - t0;
      clearTimeout(limit);
      setTimeout(() => { // output written before exit may still be in the pipe; a grandchild may hold it open
        p.stdout.destroy();
        p.stderr.destroy();
        let j = null;
        try { j = JSON.parse(stdout); } catch { /* not JSON */ }
        res({ status: code, stdout, stderr, j, ms });
      }, 300);
    });
  });
  done.pid = pid;
  return done;
}
const SECOND = (ms) => `timed out after ${ms} ms; could not confirm that the agent stopped`;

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

// ---------- I-31, I-32, I-33: output and arguments ----------

const LS = String.fromCharCode(0x2028);
const PS = String.fromCharCode(0x2029);
const BAD = String.fromCharCode(0xfffd);
const LINES = new RegExp(`\\r\\n|[\\n\\r${LS}${PS}]`);
const FAKE = '{"schema_version":1,"status":"completed"}';
const MIB = 1024 * 1024;
const LINE = 'x'.repeat(1023); // 1024 such lines with their \n are 1 MiB
const ANSWER = `${LINE}\n`.repeat(1024);
const MIB_AGENT = `process.stdout.write(${JSON.stringify(`${LINE}\n`)}.repeat(1024));`;
const unquote = (s) => s.replace(/^\| /gm, ''); // the agent's output with the "| " prefix taken off (if any)
// an agent outside every repository from its source, run in auto for review
const agentCfg = (claude, m, src, phase = {}) => {
  const file = write(join(tmp(), 'agent.mjs'), src);
  cfgIn(claude, { mode: 'auto', projects: [m], phases: { review: { agent: 'a', ...phase } }, agents: { a: { command: `"${process.execPath}" "${file}"` } } });
};
// a module for `node --import` that delays every write to the named streams of dispatch by 200 ms (the callback comes
// after the real write): a process.exit() right after a write loses it
const delayModule = (...streams) => pathToFileURL(write(join(tmp(), 'delay.mjs'), [
  `for (const s of [${streams.map((n) => `process.${n}`).join(', ')}]) {`,
  '  const w = s.write.bind(s);',
  '  s.write = (...a) => { setTimeout(() => w(...a), 200); return true; };',
  '}',
].join('\n'))).href;
// runs node with its stdout and stderr on ONE pipe (fd 1 of this wrapper is given as both), like Bash mixing them
const SHARED = write(join(tmp(), 'shared.mjs'), [
  'import { spawn } from "node:child_process";',
  'const c = spawn(process.execPath, process.argv.slice(2), { stdio: ["ignore", 1, 1] });',
  'c.on("exit", (code) => { process.exitCode = code ?? 1; });',
].join('\n'));
const shared = (cwd, e, ...nodeArgs) => spawnSync(process.execPath, [SHARED, ...nodeArgs], { cwd, env: e, encoding: 'utf8', timeout: 60000, maxBuffer: 16 * MIB });
// the lines of the mixed output that start with `{` must be exactly one: the real result, and it comes last
function oneResult(label, text) {
  const lines = text.split(LINES).filter(Boolean);
  const braces = lines.filter((l) => l.startsWith('{'));
  assert.equal(braces.length, 1, `${label}: ${braces.length} lines start with {`);
  assert.equal(lines.at(-1), braces[0], `${label}: the result is not the last line`);
  return JSON.parse(braces[0]);
}
// a reader of dispatch.mjs: `slow` pauses after every chunk, `close` destroys that stream at once
function read(args, { cwd, env: e, slow = false, close = null }) {
  return new Promise((res) => {
    const p = spawn(process.execPath, args, { cwd, env: e });
    const got = { stdout: [], stderr: [] };
    for (const name of ['stdout', 'stderr']) {
      const s = p[name];
      if (name === close) { s.destroy(); continue; }
      s.on('data', (d) => {
        got[name].push(d);
        if (slow) { s.pause(); setTimeout(() => s.resume(), 10); }
      });
    }
    p.on('close', (status) => res({ status, stdout: Buffer.concat(got.stdout).toString('utf8'), stderr: Buffer.concat(got.stderr).toString('utf8') }));
  });
}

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

// ---------- I-26, I-27: what review hands over ----------

const rev = (dir, ref) => git(dir, 'rev-parse', ref).stdout.trim();
// main: B (a.txt, keep.txt); feature: H (a.txt changed, b.txt new); O — a root commit with no history shared with H.
// The checkout stays on main.
function prRepo() {
  const m = repo();
  write(join(m, 'keep.txt'), 'keep\n');
  git(m, 'add', '-A');
  git(m, 'commit', '-qm', 'B');
  const B = rev(m, 'HEAD');
  git(m, 'checkout', '-qb', 'feature');
  write(join(m, 'a.txt'), 'a2\n');
  write(join(m, 'b.txt'), 'b\n');
  git(m, 'add', '-A');
  git(m, 'commit', '-qm', 'H');
  const H = rev(m, 'HEAD');
  git(m, 'checkout', '-q', 'main');
  const O = git(m, 'commit-tree', `${B}^{tree}`, '-m', 'lone').stdout.trim();
  return { m, B, H, O };
}
// a partial copy (blob:none, no checkout: no file contents at all) of prRepo through file://, no network; then the source
// gets a commit H2 the copy does not have. A git without partial clone fails the test, it is not skipped.
function partial() {
  const { m: src, B, H } = prRepo();
  git(src, 'config', 'uploadpack.allowFilter', 'true');
  git(src, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
  const dst = join(tmp(), 'copy');
  const c = git(tmp(), 'clone', '-q', '--no-checkout', '--filter=blob:none', '--no-local', pathToFileURL(src).href, dst);
  assert.equal(c.status, 0, `partial clone failed: ${c.stderr}`);
  git(src, 'checkout', '-q', 'feature');
  write(join(src, 'c.txt'), 'c\n');
  git(src, 'add', '-A');
  git(src, 'commit', '-qm', 'H2');
  return { dst, B, H, H2: rev(src, 'HEAD') };
}
// objects the copy lacks (reachable from its refs) and objects it holds; counting fetches nothing
function objects(dir) {
  const e = { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none' };
  const m = spawnSync('git', ['-C', dir, 'rev-list', '--objects', '--missing=print', '--all'], { encoding: 'utf8', env: e });
  assert.equal(m.status, 0, m.stderr);
  const c = spawnSync('git', ['-C', dir, 'count-objects', '-v'], { encoding: 'utf8', env: e });
  const have = [...c.stdout.matchAll(/^(?:count|in-pack): (\d+)$/gm)].reduce((s, x) => s + Number(x[1]), 0);
  return { missing: m.stdout.split('\n').filter((l) => l.startsWith('?')).length, have };
}
// an agent that reads stdin, optionally runs `git show <spec>` where it was started, and reports both git variables it
// got and the exit code of git show — to the file argv[2] and to stdout — then exits with argv[4]
const ENV_AGENT = write(join(tmp(), 'env-agent.mjs'), [
  'import { writeFileSync } from "node:fs";',
  'import { spawnSync } from "node:child_process";',
  'process.stdin.resume();',
  'process.stdin.on("end", () => {',
  '  const [out, spec, code] = process.argv.slice(2);',
  '  const show = spec && spec !== "-" ? spawnSync("git", ["show", spec], { encoding: "utf8" }).status : null;',
  '  const r = JSON.stringify({ lazy: process.env.GIT_NO_LAZY_FETCH ?? null, proto: process.env.GIT_ALLOW_PROTOCOL ?? null, show });',
  '  writeFileSync(out, r);',
  '  process.stdout.write(r + "\\n");',
  '  process.exitCode = Number(code || 0);',
  '});',
].join('\n'));
const envAgent = (out, spec = '-', code = 0) => `"${process.execPath}" "${ENV_AGENT}" "${out}" "${spec}" ${code}`;
const GIT_VARS = /^git_(no_lazy_fetch|allow_protocol)$/i;
const noGitVars = (e) => Object.fromEntries(Object.entries(e).filter(([k]) => !GIT_VARS.test(k)));
const allPhases = (projects, extra = {}) => ({ projects, phases: { check: { agent: 'codex' }, review: { agent: 'codex' }, verify: { agent: 'codex' } }, ...extra });
// runs a shown run line plus a report of both variables afterwards, in the same shell
const runAndReport = (run, cwd, e) => runLine(WIN
  ? `${run}; "LAZY=[$env:GIT_NO_LAZY_FETCH] PROTO=[$env:GIT_ALLOW_PROTOCOL]"`
  : `${run}; echo "LAZY=[$GIT_NO_LAZY_FETCH] PROTO=[$GIT_ALLOW_PROTOCOL]"`, cwd, e);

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

// ---------- I-23, I-24, I-25: the answer — place, one per phase, bound to the code ----------

const ANSWER_NAME = /^dispatch-(check|review|verify)\.[0-9a-f]{16}\.answer\.md$/;
const repoState = (dir) => git(dir, 'status', '--porcelain', '--ignored').stdout;
const answerDir = (claude, root, phase = 'review') => dirname(D.promptPath({ dir: claude, root, phase }));
const answersIn = (folder) => (existsSync(folder) ? readdirSync(folder).filter((n) => ANSWER_NAME.test(n)).sort() : []);
const noFile = (f) => { try { lstatSync(f); return false; } catch { return true; } };
// a plan with both Sattva records (the Coverage line right after Project rules check, Status in the Level line of the
// header) and look-alikes of both elsewhere; committed together with its intent
const PLANF = 'docs/p/plan.md';
const PLAN_TEXT = [
  '# Plan: x', '', 'Level: M · Mode: feature · Status: implementing', 'Owner: t · Status: draft', '',
  '## Tasks', '- [ ] 1. thing — files: a.txt', '',
  '## Requirements Reconciliation', '| thing | intent — I-1 | test |', '',
  'Project rules check: read CLAUDE.md — MUST violations: none',
  'Coverage: 1/1 = 100% (partial counts 0.5) · verdict: PASS · 2026-12-01', '',
  '## Notes', 'Level: note · Status: implementing', 'Coverage: a look-alike, not right after the rules line', '',
].join('\n');
function planRepo(dir) {
  const m = repo(dir);
  write(join(m, PLANF), PLAN_TEXT);
  write(join(m, 'docs', 'p', 'intent.md'), '# Intent\n- I-1 thing\n');
  git(m, 'add', '-A');
  git(m, 'commit', '-qm', 'plan');
  return m;
}
const replaceIn = (m, rel, from, to) => {
  const f = join(m, rel);
  const text = readFileSync(f, 'utf8');
  assert.ok(text.includes(from), `${rel} has no ${from}`);
  writeFileSync(f, text.replace(from, to));
};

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

// I-25 binding: a manual answer saved to output_file is current; then one change → stale (or still current for the
// Sattva records and verify.md). The template has the plan, a submodule `sub`, a nested repository `nest` and a branch
// `basepoint` at the plan commit; every case works on its own copy.
let TEMPLATE = null;
function boundRepo() {
  if (!TEMPLATE) {
    const m = planRepo();
    git(m, 'branch', 'basepoint');
    const s = git(m, 'submodule', 'add', '-q', repo(), 'sub');
    assert.equal(s.status, 0, s.stderr);
    git(m, 'commit', '-qm', 'sub');
    mkdirSync(join(m, 'nest'));
    repo(join(m, 'nest'));
    TEMPLATE = m;
  }
  const d = join(tmp(), 'r');
  cpSync(TEMPLATE, d, { recursive: true });
  return d;
}
const bindCfg = (m, over = {}) => {
  const entry = { agent: 'a', model: 'm1', ...over.phase };
  return { projects: [m], phases: { verify: entry, review: entry }, agents: { a: { command: 'codex exec -' }, b: { command: 'codex exec -' }, ...over.agents } };
};
async function bindCase(label, steps, { expect = 'stale', setup = () => {}, phase = 'verify', opts = { plan: PLANF } } = {}) {
  const m = boundRepo();
  const claude = tmp();
  const ctx = { m, opts: { ...opts }, cfg: (over) => cfgIn(claude, bindCfg(m, over)) };
  ctx.cfg();
  setup(ctx);
  const call = () => D.dispatch(phase, { cwd: m, env: env(claude), ...ctx.opts });
  const first = await call();
  assert.equal(first.status, 'manual', `${label}: ${JSON.stringify(first)}`);
  assert.ok(first.output_file, `${label}: no answer place`);
  writeFileSync(first.output_file, 'ANSWER\n');
  assert.equal((await call()).answer, 'current', `${label}: before the change`);
  for (const [i, step] of [steps].flat().entries()) {
    step(ctx);
    const r = await call();
    assert.equal(r.answer, expect, `${label}, step ${i + 1}: ${JSON.stringify(r)}`);
    if (expect === 'stale') {
      assert.notEqual(r.output_file, first.output_file, label);
      assert.match(D.formatText(r), /^Answer: stale — /m, label);
      assert.match(r.instructions, /not used/, label);
    } else assert.equal(r.output_file, first.output_file, label);
  }
}

test('I-25: every change of code, plan, intent, base, target or settings makes the manual answer stale (one line says so)', async () => {
  const edit = (rel, text) => ({ m }) => write(join(m, rel), text);
  const editA = edit('a.txt', 'a2\n');
  const cases = [
    ['a tracked file edited', editA],
    ['git add', ({ m }) => git(m, 'add', 'a.txt'), { setup: editA }],
    ['a commit of code', ({ m }) => git(m, 'commit', '-qm', 'code'), { setup: (c) => { editA(c); git(c.m, 'add', 'a.txt'); } }],
    ['a new file', edit('new.txt', 'n\n')],
    ['the new file edited', edit('new.txt', 'n2\n'), { setup: edit('new.txt', 'n\n') }],
    ['a file deleted', ({ m }) => unlinkSync(join(m, 'a.txt'))],
    ['the plan: a task', ({ m }) => replaceIn(m, PLANF, '1. thing', '1. thing two')],
    ['the plan: a Reconciliation row', ({ m }) => replaceIn(m, PLANF, '| thing |', '| thing changed |')],
    ['the plan: a Coverage look-alike elsewhere', ({ m }) => replaceIn(m, PLANF, 'Coverage: a look-alike', 'Coverage: another look-alike')],
    ['the plan: a Status look-alike in the header', ({ m }) => replaceIn(m, PLANF, 'Owner: t · Status: draft', 'Owner: t · Status: final')],
    ['the plan: Status in a Level line outside the header', ({ m }) => replaceIn(m, PLANF, 'Level: note · Status: implementing', 'Level: note · Status: verified')],
    ['the intent', edit('docs/p/intent.md', '# Intent\n- I-1 other\n')],
    ['the same --base with another merge-base', ({ m }) => git(m, 'branch', '-f', 'basepoint', 'HEAD'), { opts: { plan: PLANF, base: 'basepoint' } }],
    ['another review target', (c) => { c.opts.diff = 'unstaged'; }, { phase: 'review', opts: { diff: 'staged' } }],
    ['the agent', (c) => c.cfg({ phase: { agent: 'b' } })],
    ['the model', (c) => c.cfg({ phase: { model: 'm2' } })],
    ['the command', (c) => c.cfg({ agents: { a: { command: 'codex exec --x -' } } })],
    ['a file inside the submodule', edit('sub/a.txt', 's2\n')],
    ['a file inside a nested repository', edit('nest/a.txt', 'n2\n')],
    ['a verify.md of another folder', edit('docs/other/verify.md', 'Verdict: FAIL\n')],
  ];
  if (!WIN) cases.push(['the exec bit', ({ m }) => chmodSync(join(m, 'a.txt'), 0o755)]);
  for (const [label, step, o] of cases) await bindCase(label, step, o);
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

// ---------- I-28: project files in a custom auto command ----------

// AGENT (outside every repository) writes its first argument and ignores the rest; a project copy of it does the same,
// so whatever runs leaves the marker
const AGENT_SRC = readFileSync(AGENT, 'utf8');
const markCmd = (mk, rest = '') => `"${process.execPath}" "${AGENT}" "${mk}" ${rest}`.trim();
// a repository with project files: tools/judge.mjs (an AGENT copy), tools/cjudge.js (CommonJS, `node tools/cjudge` finds
// it), tools/a.json, tools/a.js, tools/a.txt, `my dir/b.txt` and `exec` (also an argument of the built-in codex command)
function projectRepo() {
  const m = repo();
  write(join(m, 'tools', 'judge.mjs'), AGENT_SRC);
  write(join(m, 'tools', 'cjudge.js'), 'require("node:fs").writeFileSync(process.argv[2], "ran"); process.stdout.write("ok\\n");');
  for (const f of ['tools/a.json', 'tools/a.js', 'tools/a.txt', 'my dir/b.txt', 'exec']) write(join(m, f), '{}');
  return m;
}
// auto with `command(marker)` → project-file naming value `n` by its number only; nothing ran
async function refused(label, cwd, command, n, { agent = 'x', model, projects = [cwd], opts = {}, claude = tmp() } = {}) {
  const mk = marker();
  const cfg = (mode) => ({ mode, projects, phases: { review: { agent, ...(model ? { model } : {}) } }, agents: { [agent]: { command: command(mk) } } });
  cfgIn(claude, cfg('auto'));
  const r = await D.dispatch('review', { diff: 'unstaged', cwd, env: env(claude), ...opts });
  assert.equal(r.reason, 'project-file', `${label}: ${JSON.stringify(r)}`);
  assert.equal(r.status, 'error', label);
  assert.ok(r.error.startsWith(`value ${n} of the command (0 is the program) points at a file of the project`), `${label}: ${r.error}`);
  assert.match(r.error, /keep the program and its scripts outside the project .* or use manual mode/, label);
  // the value itself is not in the text
  for (const s of [cwd, 'tools', 'a.json', 'a.js', 'a.txt', 'b.txt', 'judge', 'file:', 'homecli', 'main.mjs']) assert.ok(!r.error.includes(s), `${label}: ${s} in ${r.error}`);
  assert.ok(!existsSync(mk), `${label}: the command ran`);
  return { mk, claude, cfg };
}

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
