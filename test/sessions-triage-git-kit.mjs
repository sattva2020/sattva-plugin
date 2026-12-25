// sessions-triage-git: part of the test file split for speed (plan fast-tests, Task 9). Helpers shared by the parts: sessions-triage-git-kit.mjs; the tests and their assertions are unchanged.

import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync, utimesSync, copyFileSync, symlinkSync } from 'node:fs';
import { join, dirname, delimiter } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { decide, facts } from '../skills/sessions/scripts/triage.mjs';
import { show } from '../skills/implement/scripts/owner.mjs';
import { commitAll, initRepo } from './git-copies.mjs';

export const TRIAGE = fileURLToPath(new URL('../skills/sessions/scripts/triage.mjs', import.meta.url));

export const OWNER = fileURLToPath(new URL('../skills/implement/scripts/owner.mjs', import.meta.url));

export const WIN = process.platform === 'win32';

export const PLAN = 'docs/sattva/2026-12-01-p/plan.md';

export const planText = (status, box) => `# Plan: p\n\nLevel: M · Mode: feature · Status: ${status}\n\n## Tasks\n- [${box}] 1. a\n`;

export const roots = [];

export const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'ks-tgit-')); roots.push(d); return d; };

export const git = (cwd, ...a) => {
  const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.fsmonitor=false', '-c', 'protocol.file.allow=always', ...a], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

export const put = (root, files) => { for (const [f, body] of Object.entries(files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), body); } };

export const commit = (root, msg) => { git(root, 'add', '-A'); git(root, 'commit', '-qm', msg); };

export const repo = (files) => { const r = tmp(); initRepo(r, '-b', 'main'); commitAll(r, files, 'start'); return r; };

export const sh = (p) => `'${p.replace(/\\/g, '/')}'`; // the command runs under git's sh

export const ran = (m) => (existsSync(m) ? readFileSync(m, 'utf8') : '');

export const stale = (f, year) => { const t = new Date(`${year}-01-01`); utimesSync(f, t, t); };

// ---------- a git planted in the project ----------
// A session worktree whose plan has an open task (its step is /sattva:implement, so triage asks owner.mjs), and a git
// planted ahead of the real one in `bin` of the main checkout, of another worktree outside it (`worktree`), or of the
// superproject of a submodule that keeps its own .git folder (`super…`): node under the name git. NODE_OPTIONS makes it
// write its arguments to the marker; the same hook in triage's own node (argv0 is not git) writes nothing.
export function planted(place = 'main') {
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
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== 'path')), PATH: [bin, dirname(realGit)].join(delimiter), NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --require "${hook.replace(/\\/g, '/')}"` };
  return { main, wt, marker, env };
}

export const triage = (cwd, args, env) => {
  const r = spawnSync(process.execPath, [TRIAGE, ...args], { cwd, encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};

export const sessionsFile = (main, wt) => {
  const f = join(tmp(), 'sessions.json');
  writeFileSync(f, JSON.stringify([{ sessionId: 'c', title: 'c', state: 'idle', parentSessionId: 'me', worktreePath: wt, originCwd: main, branch: 'claude/p', sourceBranch: 'main' }]));
  return f;
};

// ---------- unsaved work in a submodule ----------
// A finished session: an own worktree, plan verified and merged, with the submodule `s`, which has the submodule `n`.
// `s` and `n` are only cloned from, so they are built once; git keeps the paths inside `main` relative, so `main` can be copied.
let superRepo;
export function withSubmodule() {
  if (!superRepo) {
    const inner = repo({ 'n.txt': 'n\n' });
    const sub = repo({ 'file.txt': 'f\n' });
    git(sub, 'submodule', 'add', '-q', inner.replace(/\\/g, '/'), 'n');
    commit(sub, 'inner');
    superRepo = repo({ [PLAN]: planText('verified', 'x') });
    git(superRepo, 'submodule', 'add', '-q', sub.replace(/\\/g, '/'), 'lib/s');
    commit(superRepo, 'sub');
  }
  const main = tmp();
  cpSync(superRepo, main, { recursive: true });
  const wt = join(tmp(), 'wt');
  git(main, 'worktree', 'add', '-q', '-b', 'claude/p', wt);
  git(wt, 'submodule', 'update', '-q', '--init', '--recursive');
  const s = { sessionId: 'p', worktreePath: wt, originCwd: main, branch: 'claude/p', sourceBranch: 'main' };
  return { wt, sub: join(wt, 'lib', 's'), judge: () => decide(s, facts(s)) };
}
