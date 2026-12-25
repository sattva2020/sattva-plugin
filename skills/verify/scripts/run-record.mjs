// original Sattva file (MIT)
// Sattva · run-record — the last run of each check, written by the script itself: what it ran on, when, with what result.
// A later collect counts it instead of running again, whoever called the script (implement, fix or verify): the content of
// the code, the node version and the variables must be the same and the run not older than 7 days. The record is
// `sattva-checks.json` in the git folder of this worktree: another worktree has its own, and it never gets into a commit.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, readlinkSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { git } from './collect.mjs';

export const MAX_AGE_MS = 7 * 24 * 3_600_000;
const sha1 = (s) => createHash('sha1').update(s).digest('hex');
const nul = (s) => s.split('\0').filter(Boolean);

// what git would store for these files now (line-ending filters applied, as for a commit)
function blobs(cwd, files) {
  if (!files.length) return [];
  const r = spawnSync('git', ['hash-object', '--stdin-paths'], { cwd, encoding: 'utf8', windowsHide: true, input: files.join('\n') + '\n', maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git hash-object: ${(r.stderr || r.error?.message || '').trim()}`);
  return r.stdout.trim().split(/\r?\n/);
}

// Fingerprint of everything a check can depend on: path and content of every tracked and untracked file, without this
// task's folder and docs/**/*.md — verify.md, ticks and notes change between runs and no build or test reads them.
// By content, so a commit of the same files keeps the key.
// ponytail: a test that reads docs/*.md gets a stale pass; the line says `reused`, and any code change drops it.
export const notCode = (plan) => [`:(exclude)${dirname(plan).replace(/\\/g, '/')}`, ':(exclude,glob)docs/**/*.md'];
// → { seen: Map path → content, loose: Set of the untracked paths }; except: git pathspecs to leave out
export function content(cwd, except = []) {
  const at = ['--', '.', ...except];
  const loose = new Set(nul(git(cwd, 'ls-files', '-o', '--exclude-standard', '-z', ...at)));
  const seen = new Map(nul(git(cwd, 'ls-files', '-s', '-z', ...at)).map((l) => [l.slice(l.indexOf('\t') + 1), l.split(' ')[1]]));
  const files = [];
  for (const f of new Set(nul(git(cwd, 'ls-files', '-m', '-o', '--exclude-standard', '-z', ...at)))) {
    let st;
    try { st = lstatSync(join(cwd, f)); } catch { seen.delete(f); continue; } // deleted
    if (st.isFile()) files.push(f);
    else if (st.isSymbolicLink()) seen.set(f, `link ${readlinkSync(join(cwd, f))}`);
    else { // a submodule or a nested repository; one without a commit has no name, so nothing is counted there
      try { seen.set(f, `repo ${git(join(cwd, f), 'describe', '--always', '--dirty', '--abbrev=40')}`); } catch { seen.set(f, `repo ${Date.now()}`); }
    }
  }
  blobs(cwd, files).forEach((b, i) => seen.set(files[i], b));
  return { seen, loose };
}
export const digest = (entries) => sha1([...entries].sort(([a], [b]) => (a < b ? -1 : 1)).map((e) => e.join('\0')).join('\n'));
export const codeKey = (cwd, plan, made = {}) => digest(without(codeNow(cwd, plan), made));

// Data files the tests leave in the repository (reports, dumps). `made`: path → content at the end of the recorded run. As
// long as such a file is untracked and exactly as the run left it, it is not a change. New source is never taken for such a
// file: it may be an edit made while the tests ran, and doubt means a new run.
export const SOURCE = /\.([cm]?[jt]sx?|vue|svelte|py|go|rs|php|rb|java|kt|cs|c|h|cpp|sh|ps1|sql|prisma|graphql|toml|lock)$|(^|\/)package(-lock)?\.json$/i;
const without = ({ seen, loose }, made) => new Map([...seen].filter(([f, b]) => !(loose.has(f) && made[f] === b)));
// what the run left between two states of the code, new or written again: before (already without the files of earlier runs) and after
export const madeBetween = (before, after) => Object.fromEntries([...after.seen].filter(([f, b]) => after.loose.has(f) && before.get(f) !== b && !SOURCE.test(f)));
// `.env` files of any folder are not opened, not even for a hash: runKey takes their size and time.
// The list costs two git calls: a caller that asks several things about one moment takes it once and passes it on as `envs`.
const TEMPLATE = /\.(example|sample|template|dist)$/;
export const allEnvFiles = (cwd) => [...new Set([...envFiles(cwd), ...nul(git(cwd, 'ls-files', '-c', '-o', '--exclude-standard', '-z', '--', ':(glob)**/.env', ':(glob)**/.env.*')).filter((f) => !TEMPLATE.test(f))])].sort();
export const noEnvFiles = (cwd, envs = allEnvFiles(cwd)) => envs.map((f) => `:(exclude)${f}`);
export const codeNow = (cwd, plan, envs) => content(cwd, [...notCode(plan), ...noEnvFiles(cwd, envs)]);
export const knownCode = (cwd, plan, made = loadRun(cwd)?.made || {}, envs) => without(codeNow(cwd, plan, envs), made);

// The `.env` and `.env.*` files of the root and of every folder with a package.json / pyproject.toml: found by name, never read.
// Templates (`.env.example` …) are ordinary files of the repository.
export function envFiles(cwd) {
  const dirs = new Set(['.', ...nul(git(cwd, 'ls-files', '-z')).filter((f) => /(^|\/)(package\.json|pyproject\.toml)$/.test(f)).map((f) => dirname(f))]);
  return [...dirs].flatMap((d) => {
    try { return readdirSync(join(cwd, d)).filter((n) => /^\.env(\.|$)/.test(n) && !TEMPLATE.test(n)).map((n) => join(d, n).replace(/\\/g, '/')); } catch { return []; }
  }).sort();
}

// The variables of this environment that any file of the repository names, in whatever language and form: whether each is set
// (an unset one is not in the list) and, for a switch (true, 0, off …), its value. Other values never get in, even hashed.
// Variables of the shell, of npm and of Sattva itself differ from call to call and say nothing about the project.
const NOISE = /^(_|SHLVL|P?PID|PWD|OLDPWD|COLUMNS|LINES|TERM\w*|INIT_CWD|NODE|NODE_TEST_CONTEXT|SATTVA_\w*|CLAUDE\w*|npm_\w*)$/i;
const SWITCH = /^(|true|false|yes|no|on|off|\d{1,5}|test|production|development)$/i;
const ALWAYS = ['NODE_OPTIONS', 'PYTEST_ADDOPTS']; // they change a run, and no file names them
// except: more pathspecs whose files do not count (full-run.mjs: the papers of the task differ between worktrees)
export function namedHere(cwd, env, envs, except = []) {
  const names = Object.keys(env).filter((n) => /^[A-Za-z_]\w*$/.test(n) && !NOISE.test(n) && !ALWAYS.includes(n));
  if (!names.length) return ALWAYS.map((n) => [n, env[n] ?? null]);
  // lines that may name a variable; a search for a hundred names at once takes git 40 s on a large repository, this one 1 s
  const r = spawnSync('git', ['grep', '--untracked', '-hIE', 'env|ENV|[$%][{A-Z]|[A-Z]_[A-Z]', '--', '.', ...noEnvFiles(cwd, envs), ...except], { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0 && r.status !== 1) return [['unknown', Date.now()]]; // not known: nothing is counted
  const found = new Set(r.stdout.match(/[A-Za-z_]\w*/g));
  return [...ALWAYS.map((n) => [n, env[n] ?? null]), ...names.filter((n) => found.has(n)).sort().map((n) => [n, SWITCH.test(env[n]) ? env[n] : true])];
}

// names: variables the project needs (only "set or not" counts, not the value); stubs: the placeholders the run gets.
export function runKey(cwd, plan, { names = [], stubs = {}, env = process.env, envs = allEnvFiles(cwd), code = knownCode(cwd, plan, undefined, envs) } = {}) {
  const facts = envs.map((f) => { try { const s = statSync(join(cwd, f)); return [f, s.size, Math.round(s.mtimeMs)]; } catch { return [f]; } });
  return sha1(JSON.stringify([digest(code), process.version, [...new Set(names)].sort().map((n) => [n, !!env[n]]), namedHere(cwd, env, envs), Object.entries(stubs).sort(), facts]));
}

const recordFile = (cwd) => resolve(cwd, git(cwd, 'rev-parse', '--git-path', 'sattva-checks.json')); // absolute in a linked worktree
// Rec = { v: 2, key, made: { path: content }, runs: { '<kind>:<JSON argv>': { result: 'pass' | 'fail', line, at, sha, red?, more?, proof? } } } | null
// 'touched:<JSON argv>' ('touched:<folder>:<JSON argv>'; plans with `full run — once`, full-run.mjs) also has sub, files, why and the result 'not run'
export function loadRun(cwd) {
  try { const r = JSON.parse(readFileSync(recordFile(cwd), 'utf8')); return r?.v === 2 && r.runs ? r : null; } catch { return null; }
}
export function saveRun(cwd, rec) {
  try { writeFileSync(recordFile(cwd), JSON.stringify(rec)); } catch { /* the record is optional: without it the checks run again */ }
}
// A recorded run that stands for a new one, or null. A failure counts only with a proof that it is not this task's (red-in-base.mjs).
export function usable(rec, key, id, now = Date.now()) {
  const r = rec?.key === key ? rec.runs[id] : null;
  if (!r || !(now - Date.parse(r.at) <= MAX_AGE_MS)) return null;
  return r.result === 'pass' || r.proof ? r : null;
}
