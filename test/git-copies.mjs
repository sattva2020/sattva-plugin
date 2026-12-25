// Ready copies of test repositories (docs/adr/2026-12-16-test-suite-cost.md, D9): on Windows a launch of git is the cost of the suite,
// a copy of a small folder is not. `initRepo`, `commitAll` and `gitStep` run `git init`, `git add -A` + `git commit` and any other git
// command; a state that this process has already built by the same steps is copied instead of being built again.
// A copy is used only while the repository is exactly as these functions left it: any other change (a file, a branch, a
// git command, the code under test) makes every later step of that repository a real one.
// Not for worktrees, submodules and clones: they keep absolute paths.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const ID = ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false'];
const states = new Map(); // root → { key, seen }: the steps that made it, and its files right after them
const ready = new Map(); // key → the folder with a copy of that state
let store;

function git(root, args, env = {}) {
  const r = spawnSync('git', ['-C', root, ...ID, ...args], { encoding: 'utf8', windowsHide: true, env: { ...process.env, ...env } });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${(r.stderr || r.error?.message || '').trim()}`);
  return r.stdout.trim();
}

// every file and folder with its mode, size and times: any write, also one by git itself, changes it
const files = (root) => readdirSync(root, { recursive: true }).sort()
  .map((f) => { const s = statSync(join(root, f), { throwIfNoEntry: false }); return `${f} ${s?.isDirectory() ? 'dir' : `${s?.mode} ${s?.size} ${s?.mtimeMs} ${s?.ctimeMs}`}`; }).join('\n');

const clear = (dir) => { for (const f of readdirSync(dir)) rmSync(join(dir, f), { recursive: true, force: true, maxRetries: 5 }); };

// brings `root` to the state `key`: from its copy, else by `build`, and keeps a copy
function reach(root, key, build) {
  if (ready.has(key)) {
    clear(root);
    cpSync(ready.get(key), root, { recursive: true, preserveTimestamps: true });
  } else {
    build();
    if (!store) {
      store = mkdtempSync(join(tmpdir(), 'ks-copies-'));
      process.on('exit', () => { try { rmSync(store, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
    }
    const copy = join(store, String(ready.size));
    cpSync(root, copy, { recursive: true, preserveTimestamps: true });
    ready.set(key, copy);
  }
  states.set(root, { key, seen: files(root) });
}

// the GIT_* variables of the process (dates, config) are a part of the step
const next = (...step) => createHash('sha1').update(JSON.stringify([step, Object.entries(process.env).filter(([k]) => k.startsWith('GIT_')).sort()])).digest('hex');

// `git init -q <args>` in an empty existing folder
export function initRepo(root, ...args) {
  const build = () => git(root, ['init', '-q', ...args]);
  if (readdirSync(root).length) build();
  else reach(root, next('init', args), build);
  return root;
}

export function putFiles(root, map) {
  for (const [f, body] of Object.entries(map)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), body); }
}

function step(root, key, build) {
  const was = states.get(root);
  if (was && files(root) === was.seen) reach(root, next(was.key, ...key), build);
  else { states.delete(root); build(); }
}

// writes the files and commits everything → the sha of the new commit; env: the dates of the commit
export function commitAll(root, map, msg, env = {}) {
  step(root, ['commit', Object.entries(map), msg, env], () => { putFiles(root, map); git(root, ['add', '-A']); git(root, ['commit', '-q', '--no-verify', '-m', msg], env); });
  return headOf(root);
}

// one git command whose result depends on the repository alone (config, tag, an empty commit)
export const gitStep = (root, args, env = {}) => step(root, ['git', args, env], () => git(root, args, env));

// `git rev-parse HEAD`, read from the files when HEAD is a branch with a loose ref
export function headOf(root) {
  try {
    const ref = /^ref: (refs\/\S+)\s*$/.exec(readFileSync(join(root, '.git', 'HEAD'), 'utf8'))[1];
    const sha = readFileSync(join(root, '.git', ref), 'utf8').trim();
    if (/^[0-9a-f]{40}$/.test(sha)) return sha;
  } catch { /* a worktree, a detached HEAD, packed refs */ }
  return git(root, ['rev-parse', 'HEAD']);
}
