#!/usr/bin/env node
// original Sattva file (MIT)
// Sattva · main-in — brings the fresh `main` into the task branch, so the one full run (full-run.mjs) is made on the merged code.
// CLI (from the repo root):  main-in.mjs <plan>     prints one line:
//   main: in the branch (<ref> <sha7>) | main: none | main: on main itself
//   main: merged <sha7> — <n> files; overlap: <files of this task> | none[; packages: <files>]
//   main: conflict — <files> | main: not merged — uncommitted changes: <files> | main: not merged — <what git said>
// Exit: 0 go on; 3 stop: nothing was merged (the merge is taken back), or it was and the packages must be installed first;
// 1 an error of git; 2 wrong arguments. The hooks of git stay on.
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { findBase, git, taskFiles } from './collect.mjs';
import { mainRef } from './full-run.mjs';
import { DEP_KEYS, LOCKS } from './red-in-base.mjs';

const FETCH_MS = 20_000;
const NO_ASK = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_MERGE_AUTOEDIT: 'no' };
const split = (s) => s.split('\n').filter(Boolean);
const ticks = (fs) => fs.map((f) => `\`${f}\``).join(', ');
const ok = (cwd, ...args) => { try { git(cwd, ...args); return true; } catch { return false; } };

// what came in changes what is installed: another lock file or Prisma schema, or other dependencies in a package.json
function packages(cwd, before, files) {
  const deps = (rev, f) => { try { const p = JSON.parse(git(cwd, 'show', `${rev}:${f}`)); return JSON.stringify(DEP_KEYS.map((k) => p[k] ?? null)); } catch { return ''; } };
  return files.filter((f) => LOCKS.test(f) || (/(^|\/)package\.json$/.test(f) && deps(before, f) !== deps('HEAD', f)));
}

function bringIn(cwd, plan) {
  const here = mainRef(cwd);
  if (!here) return ['main: none', 0];
  if (git(cwd, 'rev-parse', '--abbrev-ref', 'HEAD') === here.name) return ['main: on main itself', 0];
  // no pipes: a helper process of git that outlives the limit would keep them open
  if (ok(cwd, 'remote', 'get-url', 'origin')) spawnSync('git', ['fetch', '--quiet', 'origin', here.name], { cwd, stdio: 'ignore', windowsHide: true, timeout: FETCH_MS, env: NO_ASK });
  const main = mainRef(cwd);
  if (ok(cwd, 'merge-base', '--is-ancestor', main.sha, 'HEAD')) return [`main: in the branch (${main.ref} ${main.sha.slice(0, 7)})`, 0];

  const folder = dirname(plan);
  const own = [plan, `${folder}/verify.md`]; // verify writes them before the full run and commits them after it
  const dirty = split(git(cwd, 'status', '--porcelain', '--untracked-files=no')).map((l) => l.slice(3).replace(/^.* -> /, '').replace(/^"|"$/g, '')).filter((f) => !own.includes(f));
  if (dirty.length) return [`main: not merged — uncommitted changes: ${ticks(dirty)}`, 3];

  const { files } = taskFiles(cwd, findBase(cwd, plan).base, plan);
  const before = git(cwd, 'rev-parse', 'HEAD');
  const r = spawnSync('git', ['-c', 'core.quotePath=false', 'merge', '--ff', '--no-edit', main.ref], { cwd, encoding: 'utf8', windowsHide: true, env: NO_ASK, maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) {
    const both = split(git(cwd, 'diff', '--name-only', '--diff-filter=U'));
    const said = stripVTControlCharacters(`${r.stderr || ''}\n${r.stdout || ''}`).split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^(hint|warning):/.test(l)).join(' ').slice(0, 300) || r.error?.message || 'no reason given';
    if (ok(cwd, 'rev-parse', '-q', '--verify', 'MERGE_HEAD')) git(cwd, 'merge', '--abort');
    return [both.length ? `main: conflict — ${ticks(both)}` : `main: not merged — ${said}`, 3];
  }
  const came = split(git(cwd, 'diff', '--name-only', '--no-renames', before, 'HEAD'));
  const overlap = came.filter((f) => files.includes(f) && !f.startsWith(`${folder}/`));
  const pack = packages(cwd, before, came);
  return [`main: merged ${main.sha.slice(0, 7)} — ${came.length} files; overlap: ${ticks(overlap) || 'none'}${pack.length ? `; packages: ${ticks(pack)}` : ''}`, pack.length ? 3 : 0];
}

function run(argv) {
  if (argv.length !== 1 || argv[0].startsWith('-')) { process.stderr.write('usage: main-in.mjs <plan>\n'); return 2; }
  try {
    const [line, code] = bringIn(process.cwd(), argv[0].replace(/\\/g, '/').replace(/^(\.\/)+/, ''));
    console.log(line);
    return code;
  } catch (e) { console.log(`error: ${e.message}`); return 1; }
}

if (process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) process.exitCode = run(process.argv.slice(2));
