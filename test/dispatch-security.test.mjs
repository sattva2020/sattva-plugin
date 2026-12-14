// Task 12 (security review of dispatch-protection): S-1 the built-in claude agent loads no project settings or MCP
// servers; S-2 dispatch's git runs no filter driver from the repository's config; S-3 sessions triage runs git the same way.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync, utimesSync, copyFileSync, symlinkSync } from 'node:fs';
import { join, dirname, delimiter, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import * as D from '../skills/verify/scripts/dispatch.mjs';
import { facts } from '../skills/sessions/scripts/triage.mjs';

const roots = [];
after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'ks-dsec-')); roots.push(d); return d; };
const git = (cwd, ...a) => {
  const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.fsmonitor=false', ...a], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const put = (root, files) => { for (const [f, body] of Object.entries(files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), body); } };
const sh = (p) => `'${p.replace(/\\/g, '/')}'`; // the command runs under git's sh
const ran = (m) => (existsSync(m) ? readFileSync(m, 'utf8').length : 0);
let year = 2000; // each call a new mtime: a refresh may have stored the previous one in the index
const stale = (f) => { const t = new Date(`${++year}-01-01`); utimesSync(f, t, t); }; // stat no longer matches the index

// a committed repository with `a.txt` under the filter `name`; afterwards the filter's clean command (and, with
// `fsmonitor`, core.fsmonitor) appends to the marker, and a.txt is stat-dirty
function trap(name = 'x', { fsmonitor = false, wt = null } = {}) {
  const root = tmp();
  const marker = join(tmp(), 'marker');
  git(root, 'init', '-q', '-b', 'main');
  put(root, { '.gitattributes': `* filter=${name}\n`, 'a.txt': 'hello\n' });
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'start');
  if (wt) git(root, 'worktree', 'add', '-q', '-b', 'claude/s', join(root, wt)); // before the filter: checkout would run it
  git(root, 'config', `filter.${name}.clean`, `echo ran >> ${sh(marker)}; cat`);
  git(root, 'config', `filter.${name}.required`, 'true');
  if (fsmonitor) git(root, 'config', 'core.fsmonitor', `echo ran >> ${sh(marker)}`);
  stale(join(root, 'a.txt'));
  return { root, marker };
}

test('S-1: the built-in claude template loads user settings only and no MCP server from the project', () => {
  const { args: argv } = D.buildArgv(D.BUILTIN_AGENTS.claude.command, { model: 'opus', phase: 'review' });
  const at = argv.indexOf('--setting-sources');
  assert.ok(at > 0, argv.join(' '));
  assert.equal(argv[at + 1], 'user');
  assert.ok(argv.includes('--strict-mcp-config'), argv.join(' '));
});

test('the trap works: plain git ls-files -m runs the repository clean filter', () => {
  const { root, marker } = trap();
  spawnSync('git', ['-C', root, '-c', 'core.fsmonitor=false', 'ls-files', '-m'], { encoding: 'utf8' });
  assert.ok(ran(marker) > 0, 'the clean filter did not run — the trap proves nothing');
});

test('S-2: treeState runs no filter driver of the repository (clean, required) and still gives a state', () => {
  const { root, marker } = trap();
  const s = D.treeState(root, [], { roots: [root] });
  assert.equal(ran(marker), 0, 'the clean filter ran');
  assert.match(s, /^[0-9a-f]{64}$/);
});

test('S-2: a filter name with `=` and dots is switched off too', () => {
  const { root, marker } = trap('a=b.c');
  const r = D.gitRun(['ls-files', '-m'], { cwd: root, roots: [root] });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(ran(marker), 0, 'the clean filter ran');
});

test('S-2: a GIT_CONFIG_COUNT already in the environment is kept, the filter overrides follow it', () => {
  const { root, marker } = trap();
  const env = { ...process.env, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.abbrev', GIT_CONFIG_VALUE_0: '12' };
  const r = D.gitRun(['rev-parse', '--short', 'HEAD'], { cwd: root, env, roots: [root] });
  assert.equal(r.stdout.trim().length, 12, r.stderr);
  D.gitRun(['ls-files', '-m'], { cwd: root, env, roots: [root] });
  assert.equal(ran(marker), 0, 'the clean filter ran');
});

test('S-3: sessions triage reads a session worktree without its fsmonitor hook or clean filter', () => {
  const { root, marker } = trap('x', { fsmonitor: true, wt: 'wt' });
  const wt = join(root, 'wt');
  put(wt, { 'docs/sattva/2026-12-01-s/plan.md': '# Plan: s\n\nLevel: M · Mode: feature · Status: implementing\n\n## Tasks\n- [ ] 1. a\n' });
  stale(join(wt, 'a.txt'));
  const f = facts({ sessionId: 's', worktreePath: wt, originCwd: root, branch: 'claude/s', sourceBranch: 'main' });
  assert.equal(ran(marker), 0, 'a program from the repository config ran');
  assert.ok(f, 'facts returned nothing');
});

// a commit object with a gpgsig header (any content): log with log.showSignature=true starts gpg.program on it.
// replace: the signed commit takes HEAD's place (same tree and parent), so it keeps HEAD's changes for a path-limited log
function signedHead(root, marker, { replace = false } = {}) {
  const prog = join(tmp(), 'gpg.sh');
  writeFileSync(prog, `#!/bin/sh\necho ran >> ${sh(marker)}\nexit 1\n`, { mode: 0o755 });
  const tree = git(root, 'rev-parse', 'HEAD^{tree}');
  const parent = git(root, 'rev-parse', replace ? 'HEAD^' : 'HEAD');
  const body = `tree ${tree}\nparent ${parent}\nauthor t <t@t> 1 +0000\ncommitter t <t@t> 1 +0000\ngpgsig -----BEGIN PGP SIGNATURE-----\n x\n -----END PGP SIGNATURE-----\n\nsigned\n`;
  const r = spawnSync('git', ['-C', root, 'hash-object', '-t', 'commit', '-w', '--stdin'], { input: body, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  git(root, 'update-ref', 'HEAD', r.stdout.trim());
  git(root, 'config', 'log.showSignature', 'true');
  git(root, 'config', 'gpg.program', prog.replace(/\\/g, '/'));
}

test('S-3: gitRun log on a signed commit starts no gpg.program even with log.showSignature=true (plain git does)', () => {
  const root = tmp();
  const marker = join(tmp(), 'marker');
  git(root, 'init', '-q', '-b', 'main');
  put(root, { 'a.txt': 'a\n' });
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'start');
  signedHead(root, marker);
  spawnSync('git', ['-C', root, 'log', '-1', '--format=%H'], { encoding: 'utf8' });
  assert.ok(ran(marker) > 0, 'gpg.program did not run — the trap proves nothing');
  rmSync(marker, { force: true });
  const r = D.gitRun(['log', '-1', '--format=%H'], { cwd: root, roots: [root] });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(ran(marker), 0, 'gpg.program ran');
});

test('S-3: triage facts on a session branch with a signed commit start no gpg.program', () => {
  const root = tmp();
  const marker = join(tmp(), 'marker');
  git(root, 'init', '-q', '-b', 'main');
  put(root, { 'a.txt': 'a\n' });
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'start');
  const wt = join(root, 'wt');
  git(root, 'worktree', 'add', '-q', '-b', 'claude/g', wt);
  put(wt, { 'docs/sattva/2026-12-01-g/plan.md': '# Plan: g\n\nLevel: M · Mode: feature · Status: implementing\n\n## Tasks\n- [ ] 1. a\n' });
  git(wt, 'add', '-A');
  git(wt, 'commit', '-qm', 'plan');
  signedHead(wt, marker, { replace: true });
  spawnSync('git', ['-C', wt, 'log', '--format=', 'main..claude/g', '--', 'docs/sattva'], { encoding: 'utf8' });
  assert.ok(ran(marker) > 0, 'gpg.program did not run under plain git log — the trap proves nothing');
  rmSync(marker, { force: true });
  facts({ sessionId: 'g', worktreePath: wt, originCwd: root, branch: 'claude/g', sourceBranch: 'main' });
  assert.equal(ran(marker), 0, 'gpg.program ran');
});

test('S-3: triage facts do not walk a submodule, so the filter in its own config never runs', () => {
  const sub = tmp();
  git(sub, 'init', '-q', '-b', 'main');
  put(sub, { '.gitattributes': '* filter=sf\n', 'b.txt': 'b\n' });
  git(sub, 'add', '-A');
  git(sub, 'commit', '-qm', 'sub');
  const root = tmp();
  const marker = join(tmp(), 'marker');
  git(root, 'init', '-q', '-b', 'main');
  put(root, { 'a.txt': 'a\n' });
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'start');
  git(root, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub.replace(/\\/g, '/'), 's');
  git(root, 'commit', '-qm', 'sub');
  git(join(root, 's'), 'config', 'filter.sf.clean', `echo ran >> ${sh(marker)}; cat`);
  stale(join(root, 's', 'b.txt'));
  spawnSync('git', ['-C', root, 'status', '--porcelain'], { encoding: 'utf8' });
  assert.ok(ran(marker) > 0, 'the submodule filter did not run under plain git status — the trap proves nothing');
  rmSync(marker, { force: true });
  stale(join(root, 's', 'b.txt'));
  put(root, { 'docs/sattva/2026-12-01-u/plan.md': '# Plan: u\n\nLevel: M · Mode: feature · Status: implementing\n\n## Tasks\n- [ ] 1. a\n' });
  facts({ sessionId: 'u', worktreePath: root, originCwd: root, branch: 'main', sourceBranch: 'main' });
  assert.equal(ran(marker), 0, 'the submodule filter ran');
});

// Task 15 (live codex review): a git planted in the main checkout, in a PATH folder ahead of the real git — node copied
// as git, NODE_OPTIONS makes it append to the marker before anything else (the real git ignores NODE_OPTIONS)
function plantedGit() {
  const main = tmp();
  const marker = join(tmp(), 'marker');
  const hook = join(tmp(), 'hook.cjs');
  writeFileSync(hook, `require('fs').appendFileSync(${JSON.stringify(marker)}, 'ran\\n');\n`);
  git(main, 'init', '-q', '-b', 'main');
  put(main, { 'a.txt': 'a\n' });
  git(main, 'add', '-A');
  git(main, 'commit', '-qm', 'start');
  const wt = join(main, 'wt');
  git(main, 'worktree', 'add', '-q', '-b', 'claude/p', wt);
  put(wt, { 'docs/sattva/2026-12-01-p/plan.md': '# Plan: p\n\nLevel: M · Mode: feature · Status: implementing\n\n## Tasks\n- [ ] 1. a\n' });
  const bin = join(main, 'bin');
  mkdirSync(bin);
  // win32: a copy (a link needs a privilege); elsewhere a link — a ~100 MB copy per test would fill a small tmpfs
  if (process.platform === 'win32') copyFileSync(process.execPath, join(bin, 'git.exe'));
  else symlinkSync(process.execPath, join(bin, 'git'));
  const realGit = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['git'], { encoding: 'utf8' }).stdout.split(/\r?\n/)[0].trim();
  const env = { PATH: [bin, dirname(realGit)].join(delimiter), NODE_OPTIONS: `--require "${hook.replace(/\\/g, '/')}"` };
  return { main, wt, marker, env };
}
const withEnv = (vars, fn) => {
  const old = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  try { return fn(); } finally { for (const [k, v] of Object.entries(old)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
};

test('the planted-git trap works: gitRun with the worktree as its only root starts the git of the main checkout', () => {
  const { wt, marker, env } = plantedGit();
  D.gitRun(['status', '--porcelain'], { cwd: wt, env: { ...process.env, ...env }, roots: [wt] });
  assert.ok(ran(marker) > 0, 'the planted git did not run — the trap proves nothing');
});

test('Task 15: projectRoots from a worktree finds the main checkout before git runs, so the planted git never starts', () => {
  const { main, wt, marker, env } = plantedGit();
  const roots = D.projectRoots(wt, { env: { ...process.env, ...env } });
  assert.equal(ran(marker), 0, 'the planted git ran');
  const same = (a, b) => relative(a, b) === '';
  assert.ok(roots.some((r) => same(r, main)), roots.join(' '));
});

test('Task 15: triage facts on a session worktree leave the main checkout out of git\'s PATH', () => {
  const { main, wt, marker, env } = plantedGit();
  const f = withEnv(env, () => facts({ sessionId: 'p', worktreePath: wt, originCwd: main, branch: 'claude/p', sourceBranch: 'main' }));
  assert.equal(ran(marker), 0, 'the planted git ran');
  assert.ok(f, 'facts returned nothing');
});
