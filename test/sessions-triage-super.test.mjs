// I-36: layouts in which a planted git is easy to miss when the project's folders are read without git (fsFolders): a
// submodule's worktree outside the superproject, a session path that is a link, a main checkout without its .git.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync, renameSync, copyFileSync, symlinkSync } from 'node:fs';
import { join, delimiter } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { facts } from '../skills/sessions/scripts/triage.mjs';
import { dirLink } from './dir-link.mjs';
import { gitStep, initRepo } from './git-copies.mjs';

const WIN = process.platform === 'win32';
const roots = [];
after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'ks-tsup-')); roots.push(d); return d; };
const git = (cwd, ...a) => {
  const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'protocol.file.allow=always', ...a], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
};
const repo = () => { const r = tmp(); initRepo(r, '-b', 'main'); gitStep(r, ['commit', '-q', '--allow-empty', '-m', 'start']); return r; };
const worktree = (of, branch) => { const d = join(tmp(), 'wt'); git(of, 'worktree', 'add', '-q', '-b', branch, d); return d; };
// the superproject, another worktree of it, and a session worktree of its submodule, outside both
const nested = () => {
  const up = repo();
  git(up, 'submodule', 'add', '-q', repo().replace(/\\/g, '/'), 'm');
  git(up, 'commit', '-qm', 'm');
  return { up, other: worktree(up, 'other'), wt: worktree(join(up, 'm'), 'claude/s') };
};
// repository with a link in it to `target`
const linked = (target) => { const up = repo(); const link = join(up, 'ln'); dirLink(target, link); return { up, link }; };

// Plants node under the name git in `holder`/bin, ahead of the real git on PATH, and looks at the sessions in `dirs` one
// after another. NODE_OPTIONS makes the planted git leave a marker. → did it start while triage looked at the last one?
function started(holder, ...dirs) {
  const bin = join(holder, 'bin');
  mkdirSync(bin);
  if (WIN) copyFileSync(process.execPath, join(bin, 'git.exe')); else symlinkSync(process.execPath, join(bin, 'git'));
  const marker = join(tmp(), 'marker');
  const hook = join(tmp(), 'hook.cjs');
  writeFileSync(hook, `if (/(^|[\\\\/])git(\\.exe)?$/i.test(process.argv0)) require('fs').writeFileSync(${JSON.stringify(marker)}, 'ran');\n`);
  const name = Object.keys(process.env).find((k) => k.toLowerCase() === 'path');
  const was = { [name]: process.env[name], NODE_OPTIONS: process.env.NODE_OPTIONS };
  process.env[name] = [bin, was[name]].join(delimiter);
  process.env.NODE_OPTIONS = `--require "${hook.replace(/\\/g, '/')}"`;
  try {
    for (const d of dirs) {
      rmSync(marker, { force: true });
      try { facts({ originCwd: d, branch: 'main', sourceBranch: 'main' }); } catch { /* not a repository, or the planted git answered nothing */ }
    }
  } finally {
    for (const [k, v] of Object.entries(was)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  return existsSync(marker);
}

// first: an environment kept by another test would hide the fault
test('folders outside git do not share one environment', () => {
  const y = tmp();
  assert.ok(!started(y, tmp(), y));
});

test('the trap works: a git planted outside the project starts', () => {
  assert.ok(started(tmp(), repo()));
});

test('a worktree of a submodule: nor one in the superproject', () => {
  const { up, wt } = nested();
  assert.ok(!started(up, wt));
});

test('a worktree of a submodule: nor one in another worktree of the superproject', () => {
  const { other, wt } = nested();
  assert.ok(!started(other, wt));
});

test('a session path that is a link inside the project: nor one in the project that holds the link', () => {
  const plain = linked(tmp());
  assert.ok(!started(plain.up, plain.link), 'link to a folder outside git');
  const b = repo();
  mkdirSync(join(b, 'sub'));
  const other = linked(join(b, 'sub'));
  assert.ok(!started(other.up, other.link), 'link into another repository');
});

test('a worktree whose main checkout lost its .git: nor one in that checkout', () => {
  const main = repo();
  const wt = worktree(main, 'claude/s');
  renameSync(join(main, '.git'), join(main, 'was.git'));
  assert.ok(!started(main, wt));
});
