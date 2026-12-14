// I-36 (D35): every git that sessions triage starts — owner.mjs included — gets a PATH without the project's folders and
// runs no filter driver or fsmonitor of the project; unsaved work in a session's submodule holds it from the archive.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync, utimesSync, copyFileSync, symlinkSync } from 'node:fs';
import { join, dirname, delimiter } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { decide, facts } from '../skills/sessions/scripts/triage.mjs';
import { show } from '../skills/implement/scripts/owner.mjs';

const TRIAGE = fileURLToPath(new URL('../skills/sessions/scripts/triage.mjs', import.meta.url));
const OWNER = fileURLToPath(new URL('../skills/implement/scripts/owner.mjs', import.meta.url));
const WIN = process.platform === 'win32';
const PLAN = 'docs/sattva/2026-12-01-p/plan.md';
const planText = (status, box) => `# Plan: p\n\nLevel: M · Mode: feature · Status: ${status}\n\n## Tasks\n- [${box}] 1. a\n`;

const roots = [];
after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'ks-tgit-')); roots.push(d); return d; };
const git = (cwd, ...a) => {
  const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.fsmonitor=false', '-c', 'protocol.file.allow=always', ...a], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const put = (root, files) => { for (const [f, body] of Object.entries(files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), body); } };
const commit = (root, msg) => { git(root, 'add', '-A'); git(root, 'commit', '-qm', msg); };
const repo = (files) => { const r = tmp(); git(r, 'init', '-q', '-b', 'main'); put(r, files); commit(r, 'start'); return r; };
const sh = (p) => `'${p.replace(/\\/g, '/')}'`; // the command runs under git's sh
const ran = (m) => (existsSync(m) ? readFileSync(m, 'utf8') : '');
const stale = (f, year) => { const t = new Date(`${year}-01-01`); utimesSync(f, t, t); };

// ---------- a git planted in the project ----------

// A session worktree whose plan has an open task (its step is /sattva:implement, so triage asks owner.mjs), and a git
// planted ahead of the real one in `bin` of the main checkout, of another worktree outside it (`worktree`), or of the
// superproject of a submodule that keeps its own .git folder (`super…`): node under the name git. NODE_OPTIONS makes it
// write its arguments to the marker; the same hook in triage's own node (argv0 is not git) writes nothing.
function planted(place = 'main') {
  let main = repo({ 'a.txt': 'a\n' });
  let holder = main;
  if (place.startsWith('super')) {
    holder = repo({ 'b.txt': 'b\n' });
    const inner = join(holder, 'lib', 'm');
    git(tmp(), 'clone', '-q', main.replace(/\\/g, '/'), inner);
    git(holder, 'submodule', 'add', '-q', main.replace(/\\/g, '/'), 'lib/m'); // adopts the clone, its .git stays a folder
    main = inner;
  }
  if (place === 'home') { // a repository with submodules of its own above the project, which is not one of them
    holder = repo({ '.gitmodules': '[submodule "vim"]\n\tpath = vim\n\turl = ../vim\n' });
    const inner = join(holder, 'code', 'm');
    git(tmp(), 'clone', '-q', main.replace(/\\/g, '/'), inner);
    main = inner;
  }
  if (place === 'worktree') {
    holder = join(tmp(), 'other');
    git(main, 'worktree', 'add', '-q', '-b', 'claude/other', holder);
  }
  const wt = join(['main', 'super', 'home'].includes(place) ? main : tmp(), 'wt');
  git(main, 'worktree', 'add', '-q', '-b', 'claude/p', wt);
  put(wt, { [PLAN]: planText('implementing', ' ') });
  const marker = join(tmp(), 'marker');
  const hook = join(tmp(), 'hook.cjs');
  writeFileSync(hook, `if (/(^|[\\\\/])git(\\.exe)?$/i.test(process.argv0)) require('fs').appendFileSync(${JSON.stringify(marker)}, 'ran ' + process.argv.slice(1).join(' ') + '\\n');\n`);
  const bin = join(holder, 'bin');
  mkdirSync(bin);
  // win32: a copy (a link needs a privilege); elsewhere a link, a copy per test would fill a small tmpfs
  if (WIN) copyFileSync(process.execPath, join(bin, 'git.exe'));
  else symlinkSync(process.execPath, join(bin, 'git'));
  const realGit = spawnSync(WIN ? 'where' : 'which', ['git'], { encoding: 'utf8' }).stdout.split(/\r?\n/)[0].trim();
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== 'path')), PATH: [bin, dirname(realGit)].join(delimiter), NODE_OPTIONS: `--require "${hook.replace(/\\/g, '/')}"` };
  return { main, wt, marker, env };
}
const triage = (cwd, args, env) => {
  const r = spawnSync(process.execPath, [TRIAGE, ...args], { cwd, encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};
const sessionsFile = (main, wt) => {
  const f = join(tmp(), 'sessions.json');
  writeFileSync(f, JSON.stringify([{ sessionId: 'c', title: 'c', state: 'idle', parentSessionId: 'me', worktreePath: wt, originCwd: main, branch: 'claude/p', sourceBranch: 'main' }]));
  return f;
};

test('the trap works: owner show with the caller\'s own PATH starts the planted git', () => {
  const { wt, marker, env } = planted();
  try { show(PLAN, { cwd: wt, offline: true, env }); } catch { /* the planted git answers nothing */ }
  assert.match(ran(marker), /^ran /, 'the planted git did not run — the trap proves nothing');
});

test('I-36: `triage.mjs git` starts no planted git, the owner question included', () => {
  const { main, marker, env } = planted();
  const out = triage(main, ['git'], env);
  assert.match(out, /\/sattva:implement/, 'the session did not reach the owner question');
  assert.equal(ran(marker), '', 'the planted git ran');
});

test('I-36: `triage.mjs classify` starts no planted git, the owner question included', () => {
  const { main, wt, marker, env } = planted();
  const out = JSON.parse(triage(main, ['classify', sessionsFile(main, wt), '--self', 'me'], env));
  assert.equal(out.message[0]?.step, `/sattva:implement ${PLAN}`);
  assert.equal(ran(marker), '', 'the planted git ran');
});

for (const place of ['worktree', 'super', 'super, the session outside it']) test(`I-36: nor one planted in another folder of the project: ${place}`, () => {
  const { main, wt, marker, env } = planted(place);
  assert.match(triage(main, ['git'], env), /\/sattva:implement/);
  assert.equal(ran(marker), '', '`git`: the planted git ran');
  const out = JSON.parse(triage(main, ['classify', sessionsFile(main, wt), '--self', 'me'], env));
  assert.equal(out.message[0]?.step, `/sattva:implement ${PLAN}`);
  assert.equal(ran(marker), '', '`classify`: the planted git ran');
});

test('I-36: nor one in the superproject when the session path is a link from outside', () => {
  const { main, wt, marker, env } = planted('super');
  const link = join(tmp(), 'link');
  symlinkSync(wt, link, 'junction');
  triage(main, ['classify', sessionsFile(main, link), '--self', 'me'], env);
  assert.equal(ran(marker), '', 'the planted git ran');
});

test('a repository above that does not hold the project as a submodule keeps its PATH folders (dotfiles in the home folder)', () => {
  const { main, marker, env } = planted('home');
  spawnSync(process.execPath, [TRIAGE, 'git'], { cwd: main, encoding: 'utf8', env });
  assert.match(ran(marker), /^ran /, 'the folder was taken off PATH');
});

test('I-36: classify reads the owner from origin and runs no filter or fsmonitor of the project', () => {
  const origin = tmp();
  git(origin, 'init', '-q', '--bare', '-b', 'main');
  const main = repo({ '.gitattributes': '* filter=x\n', 'a.txt': 'a\n' });
  git(main, 'remote', 'add', 'origin', origin.replace(/\\/g, '/'));
  git(main, 'push', '-q', 'origin', 'main');
  const wt = join(main, 'wt');
  git(main, 'worktree', 'add', '-q', '-b', 'claude/p', wt);
  put(wt, { [PLAN]: planText('implementing', ' ') });
  const other = join(tmp(), 'other'); // another computer takes the plan: only origin knows it
  git(tmp(), 'clone', '-q', origin.replace(/\\/g, '/'), other);
  put(other, { [PLAN]: planText('implementing', ' ') });
  const r = spawnSync(process.execPath, [OWNER, 'take', PLAN, '--stage', 'implement'], { cwd: other, encoding: 'utf8' });
  assert.match(r.stdout, /"remote":"pushed"/, r.stdout + r.stderr);
  const marker = join(tmp(), 'marker');
  git(main, 'config', 'filter.x.clean', `echo ran >> ${sh(marker)}; cat`);
  git(main, 'config', 'core.fsmonitor', `echo ran >> ${sh(marker)}`);
  stale(join(wt, 'a.txt'), 2001);
  const out = JSON.parse(triage(main, ['classify', sessionsFile(main, wt), '--self', 'me'], process.env));
  assert.equal(out.waiting[0]?.code, 'owner', JSON.stringify(out));
  assert.equal(ran(marker), '', 'a program from the repository config ran');
  spawnSync('git', ['-C', wt, 'status', '--porcelain'], { encoding: 'utf8' });
  assert.match(ran(marker), /^ran/, 'nothing ran under plain git — the trap proves nothing');
});

// ---------- unsaved work in a submodule ----------

// A finished session: an own worktree, plan verified and merged, with the submodule `s`, which has the submodule `n`.
function withSubmodule() {
  const inner = repo({ 'n.txt': 'n\n' });
  const sub = repo({ 'file.txt': 'f\n' });
  git(sub, 'submodule', 'add', '-q', inner.replace(/\\/g, '/'), 'n');
  commit(sub, 'inner');
  const main = repo({ [PLAN]: planText('verified', 'x') });
  git(main, 'submodule', 'add', '-q', sub.replace(/\\/g, '/'), 'lib/s');
  commit(main, 'sub');
  const wt = join(tmp(), 'wt');
  git(main, 'worktree', 'add', '-q', '-b', 'claude/p', wt);
  git(wt, 'submodule', 'update', '-q', '--init', '--recursive');
  const s = { sessionId: 'p', worktreePath: wt, originCwd: main, branch: 'claude/p', sourceBranch: 'main' };
  return { wt, sub: join(wt, 'lib', 's'), judge: () => decide(s, facts(s)) };
}

test('review 1: an edited file inside a submodule holds the session from the archive; clean, it goes', () => {
  const { sub, judge } = withSubmodule();
  assert.equal(judge().group, 'archive', 'a clean submodule holds nothing');
  put(sub, { 'file.txt': 'changed\n' });
  const r = judge();
  assert.equal(r.code, 'dirty', JSON.stringify(r));
  assert.deepEqual(r.files, ['lib/s/file.txt']);
});

test('review 1: an untracked file inside a submodule holds the session', () => {
  const { sub, judge } = withSubmodule();
  put(sub, { 'new/x.txt': 'x\n' });
  assert.deepEqual(judge().files, ['lib/s/new/x.txt']);
});

test('review 1: a nested submodule counts too', () => {
  const { sub, judge } = withSubmodule();
  put(join(sub, 'n'), { 'n.txt': 'changed\n' });
  assert.deepEqual(judge().files, ['lib/s/n/n.txt']);
});

test('review 1: a commit made in the submodule and not recorded outside holds the session', () => {
  const { sub, judge } = withSubmodule();
  put(sub, { 'file.txt': 'changed\n' });
  commit(sub, 'only here');
  assert.deepEqual(judge().files, ['lib/s']);
});

test('review 1: the submodule is read without the fsmonitor and filter of its own config', () => {
  const { sub, judge } = withSubmodule();
  const marker = join(tmp(), 'marker');
  put(sub, { '.gitattributes': '* filter=sf\n' });
  git(sub, 'config', 'filter.sf.clean', `echo ran >> ${sh(marker)}; cat`);
  git(sub, 'config', 'core.fsmonitor', `echo ran >> ${sh(marker)}`);
  stale(join(sub, 'file.txt'), 2001);
  assert.deepEqual(judge().files, ['lib/s/.gitattributes']);
  assert.equal(ran(marker), '', 'a program from the submodule config ran');
  spawnSync('git', ['-C', sub, 'status', '--porcelain'], { encoding: 'utf8' });
  assert.match(ran(marker), /^ran/, 'nothing ran under plain git — the trap proves nothing');
});

test('review 1: a submodule that is not checked out holds nothing', () => {
  const { wt, judge } = withSubmodule();
  git(wt, 'submodule', 'deinit', '-q', '-f', 'lib/s');
  assert.equal(judge().group, 'archive');
});

test('review 1: a submodule whose .git git does not accept is an error, not a clean submodule', () => {
  const { sub, judge } = withSubmodule();
  rmSync(join(sub, '.git'), { force: true });
  mkdirSync(join(sub, '.git')); // git skips it and would answer for the superproject
  put(sub, { 'file.txt': 'changed\n' });
  assert.throws(judge, /its work tree is elsewhere/); // classify shows it as `waiting`
});

test('review 1: a submodule whose config points its work tree elsewhere is an error, not a clean submodule', () => {
  const { sub, judge } = withSubmodule();
  const copy = join(tmp(), 'copy');
  git(tmp(), 'clone', '-q', '--recurse-submodules', sub.replace(/\\/g, '/'), copy);
  git(sub, 'config', 'core.worktree', copy.replace(/\\/g, '/'));
  put(sub, { 'file.txt': 'changed\n' });
  assert.throws(judge, /its work tree is elsewhere/);
});

test('review 1: submodule folders replaced by links to the worktree end the walk', () => {
  const sub = repo({ 'file.txt': 'f\n' });
  const main = repo({ [PLAN]: planText('verified', 'x') });
  for (const n of ['s', 't']) git(main, 'submodule', 'add', '-q', sub.replace(/\\/g, '/'), `lib/${n}`);
  commit(main, 'subs');
  const wt = join(tmp(), 'wt');
  git(main, 'worktree', 'add', '-q', '-b', 'claude/p', wt);
  for (const n of ['s', 't']) {
    rmSync(join(wt, 'lib', n), { recursive: true, force: true });
    symlinkSync(wt, join(wt, 'lib', n), 'junction');
  }
  // two links branch the walk on every level: without the real path as the key it does not end
  const r = spawnSync(process.execPath, [TRIAGE, 'classify', sessionsFile(main, wt), '--self', 'me'], { cwd: main, encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, `${r.signal} ${r.stderr}`);
  assert.equal(JSON.parse(r.stdout).waiting[0]?.code, 'dirty', r.stdout);
});

// names a Windows folder cannot have: not UTF-8 (git's output cannot be turned back into the path), with a CR
for (const [label, name] of [['a name that is not UTF-8', "$(printf 'caf\\351')"], ['a carriage return in its name', "$(printf 'a\\rb')"], ['a CR and LF in its name', "$(printf 'a\\r\\nb')"]]) {
  test(`review 1: a dirty submodule with ${label} holds the session`, { skip: WIN && 'POSIX only' }, () => {
    const sub = repo({ 'file.txt': 'f\n' });
    const main = repo({ [PLAN]: planText('verified', 'x') });
    const wt = join(tmp(), 'wt');
    const r = spawnSync('sh', ['-ec', `n="${name}"
      git clone -q "$1" "$2/$n"; git -C "$2" add -- "$n"; git -C "$2" -c user.name=t -c user.email=t@t commit -qm sub
      git -C "$2" worktree add -q -b claude/p "$3"; rmdir "$3/$n"; git clone -q "$1" "$3/$n"; echo changed > "$3/$n/file.txt"`, 'sh', sub, main, wt], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const s = { sessionId: 'p', worktreePath: wt, originCwd: main, branch: 'claude/p', sourceBranch: 'main' };
    let group;
    try { group = decide(s, facts(s)).group; } catch { group = 'waiting'; } // as classify: an error waits
    assert.equal(group, 'waiting');
  });
}
