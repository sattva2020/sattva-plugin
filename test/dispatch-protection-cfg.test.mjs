// dispatch protection — settings outside the repository, the old project file notice (I-1, I-2, I-3). Imports only dispatch.mjs and dispatch-protection-kit.mjs (the helpers every part shares) and reads no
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
import { EMPTY, WIN, autoCfg, cfgIn, cli, env, git, inRepo, link, listed, made, manualCfg, marker, noGit, read, refused, repo, rev, superWithSub, tmp, worktree, write } from './dispatch-protection-kit.mjs';

after(() => { for (const d of made) try { rmSync(d, { recursive: true, force: true }); } catch { /* Windows file locks */ } });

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
