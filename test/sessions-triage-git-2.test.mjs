// sessions-triage-git: part of the test file split for speed (plan fast-tests, Task 9). Helpers shared by the parts: sessions-triage-git-kit.mjs; the tests and their assertions are unchanged.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync, utimesSync, copyFileSync } from 'node:fs';
import { join, dirname, delimiter } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { decide, facts } from '../skills/sessions/scripts/triage.mjs';
import { show } from '../skills/implement/scripts/owner.mjs';
import { dirLink } from './dir-link.mjs';
import { PLAN, TRIAGE, WIN, commit, git, planText, put, ran, repo, roots, sessionsFile, sh, stale, tmp, withSubmodule } from './sessions-triage-git-kit.mjs';

after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });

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
    dirLink(wt, join(wt, 'lib', n));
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
