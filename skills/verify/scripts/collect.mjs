#!/usr/bin/env node
// Sattva verify — the mechanical steps in one call: the diff base, this task's commits and files, and the
// build / test / lint checks of references/CHECKS.md, which rows of the last verify carry over, and the run history.
// No model spends tokens on them.
// Usage (from the repo root): node collect.mjs <plan path> [base ref] [--full] | node collect.mjs <plan path> --history
//   node collect.mjs <plan path> [base ref] --tests  → only the build / test / lint lines; the run is recorded, so a later verify
//   on the same content counts it (implement and fix make their full run this way)
//   with `full run — once` in Settings (full-run.mjs) --tests makes or counts the one full run of the task, and
//   node collect.mjs <plan path> [base ref] --touched [--in <folder>] -- <command>  → runs the tests of the touched files and records it
//   node collect.mjs <plan path> --form   → the form of a draft plan, no model: `plan form: ok` or the lines to fix (/sattva:plan, before Approve)
//   node collect.mjs <plan path> [base ref] --base   → one line `base: <full sha> — <rule>` (what /sattva:security audits; no checks run)
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { fileURLToPath } from 'node:url';
import { acquire } from './test-lock.mjs';
import { killTree, readTags } from './run-tree.mjs';
import { fit, stubs, unsetIn } from './env-stubs.mjs';
import { failures, more, plain, ranNothing } from './failures.mjs';
import { NO_TESTS, counted, covers, envsDiffer, fileOf, flat, loadFull, mainPoint, moment, movedByMain, named, notAlone, oneRun, proofBase, provenRun, redBefore, refusal, saveFull, settingsOf,
  shownCmd, touchedId, touchedState, touchedTests, treeKey, wasRed } from './full-run.mjs';
import { allEnvFiles, codeNow, knownCode, loadRun, madeBetween, runKey, saveRun, usable } from './run-record.mjs';

// A check is ended only when it hangs: no new output for IDLE_MS, or TIMEOUT_MS in total. The wait for the test lock is in neither.
const TIMEOUT_MS = Number(process.env.SATTVA_CHECK_TIMEOUT_MS) || 3_600_000;
const IDLE_MS = Number(process.env.SATTVA_CHECK_IDLE_MS) || 600_000;

// Every call whose output is read goes through here: above maxBuffer (1 MB by default) Node kills the process.
const MAX_OUTPUT_MB = Number(process.env.SATTVA_CHECK_MAX_OUTPUT_MB) || 256;
const exec = (cwd, file, args, opts) => spawnSync(file, args, { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: MAX_OUTPUT_MB * 1024 * 1024, ...opts });

// A build / test / lint check runs through run-tree.mjs, so no process of it outlives the check and the test lock is not
// released while a test run still lives. The wrapper reports how the check ended (timeout, signal, start error); it is
// turned back into what spawnSync would have given, so notRunReason() alone names the reason (note 2026-12-10). When the
// wrapper itself is killed (its own outer limit), the check's tree is ended here, by its PID.
const RUN_TREE = join(dirname(fileURLToPath(import.meta.url)), 'run-tree.mjs');

// Where the output of a check stays until the next run of the same kind: `<prefix>.out` and `<prefix>.err`, in the git folder
// of this worktree (never in the work tree, never in a commit); outside git, in the temp folder.
export function logPrefix(cwd, kind, part = 1) {
  let r = null;
  try { r = gitTry(cwd, 'rev-parse', '--git-path', 'sattva-tests'); } catch { /* no git here */ }
  const dir = r?.status === 0 ? resolve(cwd, r.stdout.trim())
    : join(tmpdir(), 'sattva-tests', createHash('sha1').update(resolve(cwd)).digest('hex').slice(0, 12));
  return join(dir, part > 1 ? `${kind}-${part}` : kind);
}
// a log over the limit is read from its end: a string of that size would not fit in memory
const LOG_TAIL = 1024 * 1024;
function readLog(file) {
  let fd;
  try {
    const { size } = statSync(file);
    if (size <= MAX_OUTPUT_MB * 1024 * 1024) return readFileSync(file, 'utf8');
    fd = openSync(file, 'r');
    const b = Buffer.alloc(LOG_TAIL);
    return b.toString('utf8', 0, readSync(fd, b, 0, LOG_TAIL, size - LOG_TAIL));
  } catch { return ''; } finally { if (fd !== undefined) closeSync(fd); }
}

// One check, started the way its platform needs → { status, signal, error, stdout, stderr, ms }; its output stays in logPrefix().
// logIn: the repository whose git folder takes the output, when the check runs in a temporary copy.
export function launch(cwd, kind, argv, { timeout = TIMEOUT_MS, env = process.env, part = 1, logIn = cwd } = {}) {
  const prefix = logPrefix(logIn, kind, part);
  mkdirSync(dirname(prefix), { recursive: true });
  if (part === 1) for (const f of readdirSync(dirname(prefix))) { // the output of the previous run of this kind
    if (f.startsWith(kind) && /^(-\d+)?\.(out|err)$/.test(f.slice(kind.length))) try { rmSync(join(dirname(prefix), f)); } catch { /* still open elsewhere */ }
  }
  // Windows needs the shell for npm/npx (.cmd); pass one quoted string so arguments are not concatenated raw;
  // cmd.exe cannot launch ./vendor/bin/x: use backslashes in the command path
  const win = process.platform === 'win32';
  const q = (a) => (/[\s"&|<>^]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a);
  const cmd = win ? [[argv[0].replace(/\//g, '\\'), ...argv.slice(1)].map(q).join(' ')] : argv;
  const started = Date.now();
  const r = exec(cwd, process.execPath, [RUN_TREE, String(timeout), ...cmd], { timeout: timeout + 15_000, env: { ...env,
    ...(win ? { SATTVA_TREE_SHELL: '1' } : {}), SATTVA_TREE_LOG: prefix, SATTVA_TREE_IDLE_MS: String(IDLE_MS), SATTVA_TREE_MAX_MB: String(MAX_OUTPUT_MB) } });
  const { pid, outcome, stderr } = readTags(r.stderr || '');
  if (r.error || r.signal) killTree(pid);
  return { status: r.status, signal: r.signal, error: r.error, ...outcome, ms: Date.now() - started,
    stdout: readLog(`${prefix}.out`), stderr: readLog(`${prefix}.err`) + stderr };
}

// Why a command gave no result of its own, or null when it ran to the end (with any exit code).
export function notRunReason(r, cmd) {
  const e = r.error?.code;
  if (e === 'ETIMEDOUT') return `timeout after ${TIMEOUT_MS / 1000} s — raise SATTVA_CHECK_TIMEOUT_MS`;
  if (e === 'EIDLE') return `no output for ${IDLE_MS / 1000} s — raise SATTVA_CHECK_IDLE_MS`;
  if (e === 'EORPHAN') return 'nobody waited for this run';
  if (e === 'ENOBUFS') return `output over ${MAX_OUTPUT_MB} MB`;
  if (e === 'ENOENT') return `${cmd} not found`;
  if (e === 'E2BIG' || e === 'ENAMETOOLONG') return 'command line too long';
  if (r.error) return `could not start: ${e || r.error.message}`;
  return r.signal ? `killed by ${r.signal}` : null;
}

// Answers about a commit named by its full 40-digit sha cannot change: kept for the life of the process (only successful ones).
// `show`, `cat-file -e` and `rev-parse` of `<sha>[:path]`, `merge-base --is-ancestor` and `rev-list --parents` of shas only.
// So is `rev-parse --git-path <name>`: the git folder of a worktree does not move while the process lives.
const FULL_SHA = /^[0-9a-f]{40}(:.*)?$/;
const memo = new Map();
function memoKey(cwd, args) {
  if (args[0] === 'rev-parse' && ['--git-path', '--git-common-dir'].includes(args[1])) return `${cwd}\0${args.join('\0')}`;
  if (!['show', 'cat-file', 'rev-parse', 'merge-base', 'rev-list'].includes(args[0])) return null;
  const pos = args.slice(1).filter((a) => !a.startsWith('-') && !/^\d+$/.test(a));
  if (!pos.length || !pos.every((a) => FULL_SHA.test(a))) return null;
  if (args[0] !== 'show' && args[0] !== 'cat-file' && pos.some((a) => a.includes(':'))) return null;
  return `${cwd}\0${args.join('\0')}`;
}
// `git rev-parse HEAD` is asked once per operation of the top level (collect, delta, history, sweep, ceiling, trend)
const heads = new Map();
const perOperation = (cwd, fn) => {
  const top = !heads.has(cwd);
  if (top) heads.set(cwd, undefined);
  try { return fn(); } finally { if (top) heads.delete(cwd); }
};
const headOf = (cwd) => {
  const h = heads.get(cwd);
  if (h) return h;
  const v = gitTry(cwd, 'rev-parse', 'HEAD').stdout.trim();
  if (heads.has(cwd)) heads.set(cwd, v);
  return v;
};

// a git call whose non-zero exit is an answer, not an error (a file missing in a commit, "not an ancestor"); a git that
// did not run to the end gave no answer, so that is an error
function gitTry(cwd, ...args) {
  const key = memoKey(cwd, args);
  if (key && memo.has(key)) return memo.get(key);
  const r = exec(cwd, 'git', ['-c', 'core.quotePath=false', ...args]);
  const why = notRunReason(r, 'git');
  if (why) throw new Error(`git ${args.join(' ')}: ${why}`);
  if (key && r.status === 0) memo.set(key, r);
  return r;
}
export function git(cwd, ...args) {
  const r = gitTry(cwd, ...args);
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${(r.stderr || '').trim()}`);
  return r.stdout.trimEnd(); // not trimStart: a porcelain line may begin with a space (` M a.js`)
}
const lines = (s) => (s ? s.split(/\r?\n/).filter(Boolean) : []);
// A path written to verify.md goes in backticks: a formatter (Prettier via lint-staged) rewrites a bare `__tests__` as
// bold and breaks `file:line`. Every parser below reads a path with or without them.
const tick = (p) => `\`${p}\``;

// Step 1 of verify: P = first commit that added the plan, C = first commit after P, base = C^.
export function findBase(cwd, plan, given) {
  plan = plan.replace(/^(\.\/)+/, '');
  if (given) return { base: git(cwd, 'rev-parse', '--verify', given), rule: 'given ref' };
  // --follow: after a move of the task folder P is still the commit that first added the plan, under its old name
  const p = lines(git(cwd, 'log', '--follow', '--diff-filter=A', '--format=%H', '--', plan)).pop();
  if (!p) throw new Error(`${plan} is not in the git history`);
  // The plan is older than this branch's fork point from main (it came with main, or the task went on in a new branch after
  // a merge): the commits main has before the fork point are main's, often other tasks' — the branch starts at the fork point.
  const main = ['main', 'master'].find((b) => gitTry(cwd, 'rev-parse', '-q', '--verify', `refs/heads/${b}`).status === 0);
  const fork = main && gitTry(cwd, 'merge-base', 'HEAD', main).stdout.trim();
  if (fork && fork !== headOf(cwd) && gitTry(cwd, 'merge-base', '--is-ancestor', p, fork).status === 0)
    return { base: fork, rule: `fork point from ${main} — the plan is older than this branch; give a base ref to judge earlier commits too` };
  const folder = dirname(pathAt(cwd, p, plan)).replace(/\\/g, '/') + '/';
  const outside = lines(git(cwd, 'show', '--name-only', '--format=', p)).some((f) => !f.startsWith(folder));
  const root = !lines(git(cwd, 'rev-list', '--parents', '-n', '1', p)).join(' ').trim().includes(' ');
  if (outside && !root) return { base: git(cwd, 'rev-parse', `${p}^`), rule: 'P^ — the plan commit has files outside the task folder' };
  // first parent: a merged-in commit older than the task's own first commit is not C (the base would move into main)
  const c = lines(git(cwd, 'rev-list', '--reverse', '--first-parent', `${p}..HEAD`))[0];
  if (!c) return { base: p, rule: 'P — no commit after the plan' };
  return { base: git(cwd, 'rev-parse', `${c}^`), rule: 'parent of the first commit after the plan' };
}

// Only this task's commits (first parent); files of merge commits are not counted. A rename counts as old path + new
// path, except the move of the task folder itself: its old paths are the same files (`plan` given → they are dropped).
export function taskFiles(cwd, base, plan) {
  const commits = lines(git(cwd, 'log', '--first-parent', '--format=%H %P|%s', `${base}..HEAD`)).map((l) => {
    const [head, subject] = [l.slice(0, l.indexOf('|')), l.slice(l.indexOf('|') + 1)];
    const [sha, ...parents] = head.split(' ');
    return { sha, merge: parents.length > 1, subject };
  });
  const files = new Set();
  for (const c of commits) if (!c.merge) lines(git(cwd, 'show', '--name-only', '--no-renames', '--format=', c.sha)).forEach((f) => files.add(f));
  const dirty = lines(git(cwd, 'status', '--porcelain', '-uall')).map((l) => l.slice(3).replace(/^.* -> /, ''));
  dirty.forEach((f) => files.add(f));
  const gone = plan ? formerFolders(cwd, plan) : [];
  return { commits, files: [...files].filter((f) => !gone.some((g) => f.startsWith(g))).sort(), dirty };
}

const has = (cwd, f) => existsSync(join(cwd, f));
const read = (cwd, f) => (has(cwd, f) ? readFileSync(join(cwd, f), 'utf8') : '');
const scripts = (cwd) => { try { return JSON.parse(read(cwd, 'package.json')).scripts || {}; } catch { return {}; } };
const anyFile = (cwd, re) => readdirSync(cwd).some((f) => re.test(f));

// The detection tables of references/CHECKS.md. Each entry: [label, argv] or null.
export function detect(cwd, changed) {
  const py = changed.filter((f) => f.endsWith('.py') && has(cwd, f));
  const js = changed.filter((f) => /\.(m?[jt]sx?|cjs)$/.test(f) && has(cwd, f));
  const pyproject = read(cwd, 'pyproject.toml');
  const s = scripts(cwd);
  const build = has(cwd, 'go.mod') ? ['go', 'build', './...']
    : has(cwd, 'tsconfig.json') ? ['npx', '--no-install', 'tsc', '--noEmit']
    : s.build ? ['npm', 'run', 'build']
    : pyproject && py.length ? ['python', '-m', 'py_compile', ...py]
    : has(cwd, 'Cargo.toml') ? ['cargo', 'check']
    : has(cwd, 'composer.json') ? ['composer', 'validate'] : null;
  const test = s['test:fast'] ? ['npm', 'run', 'test:fast'] // the fast set of the project; the full `npm test` stays for a merge
    : s.test ? ['npm', 'test']
    : has(cwd, 'pytest.ini') || pyproject.includes('[tool.pytest') ? ['pytest']
    : has(cwd, 'go.mod') ? ['go', 'test', './...']
    : anyFile(cwd, /^phpunit\.xml/) ? ['./vendor/bin/phpunit']
    : has(cwd, 'Cargo.toml') ? ['cargo', 'test'] : null;
  const lint = anyFile(cwd, /^(eslint\.config\.|\.eslintrc)/) ? (js.length ? ['npx', '--no-install', 'eslint', ...js] : 'no changed JS/TS files')
    : has(cwd, '.golangci.yml') ? ['golangci-lint', 'run', './...']
    : /\bruff\b/.test(pyproject) ? (py.length ? ['ruff', 'check', ...py] : 'no changed Python files')
    : anyFile(cwd, /^\.php-cs-fixer/) ? ['./vendor/bin/php-cs-fixer', 'fix', '--dry-run', '--diff'] : null;
  return { build, test, lint };
}

// Locale-independent "is the tool there": a path inside the repo, or a lookup on PATH (where / command -v).
const toolExists = (cwd, cmd) => /[\\/]/.test(cmd) ? ['', '.cmd', '.bat', '.exe'].some((e) => has(cwd, cmd + e)) // on Windows vendor/bin/x is x.bat or x.cmd
  : spawnSync(process.platform === 'win32' ? 'where' : 'sh', process.platform === 'win32' ? [cmd] : ['-c', `command -v ${cmd}`], { stdio: 'ignore', windowsHide: true }).status === 0;

// verify.md copies these lines; Prettier turns a bare `__tests__` into `**tests**`, so file arguments and tool output
// go in backticks (a text with a backtick gets a double-backtick span).
const code = (s) => (s.includes('`') ? '`` ' + s + ' ``' : '`' + s + '`');

// The file arguments at the end of a command go in portions: cmd.exe takes 8191 characters, and that also holds for the
// lines npx and the .cmd shims build from ours — there a special character takes up to 4 (`(` → `^^^(`) and the tool's own
// path is added. Elsewhere one argument may hold 128 KB (npx → sh -c).
const MAX_FILE_ARGS = process.platform === 'win32' ? 7000 : 100_000;
const argCost = (f) => f.length + 3 * f.replace(/[\w./-]/g, '').length + 9; // + a space and the quotes, escaped too
function portions(argv, isFile) {
  const at = argv.findIndex(isFile);
  if (at < 0) return [argv];
  const out = [];
  let size = Infinity;
  for (const f of argv.slice(at)) {
    if (size + argCost(f) > MAX_FILE_ARGS) { out.push(argv.slice(0, at)); size = 0; }
    out.at(-1).push(f);
    size += argCost(f);
  }
  return out;
}

// how far a check got before it was stopped
function gotTo(r) {
  const [out, err] = [r.stdout, r.stderr].map((s) => lines(stripVTControlCharacters(s)).filter((l) => l.trim()));
  if (!out.length && !err.length) return '';
  return `\n    got to: ${Math.round(r.ms / 1000)} s, ${out.length + err.length} lines of output; last: ${code((out.length ? out : err).at(-1).trim().slice(0, 200))}`;
}

// The files with the whole output of the last test run, when the `test:` line speaks of that run.
function testLog(cwd, line, started) {
  const files = ['out', 'err'].map((e) => `${logPrefix(cwd, 'test')}.${e}`).filter((f) => existsSync(f));
  const own = / → /.test(line.split('\n')[0]) && files.some((f) => /\(reused: | → unproven /.test(line) || statSync(f).mtimeMs >= started - 1000);
  return own ? [`test log: ${files.map((f) => tick(relative(cwd, f).replace(/\\/g, '/'))).join(', ')}`] : [];
}

// The same for the run this call has just made, of `kind`: every part of it has its own two files.
function runLogs(cwd, kind, started) {
  const dir = dirname(logPrefix(cwd, kind));
  const files = !existsSync(dir) ? [] : readdirSync(dir).filter((f) => f.startsWith(kind) && /^(-\d+)?\.(out|err)$/.test(f.slice(kind.length)) && statSync(join(dir, f)).mtimeMs >= started - 1000);
  return files.length ? [`test log: ${files.map((f) => tick(relative(cwd, join(dir, f)).replace(/\\/g, '/'))).join(', ')}`] : [];
}

// without a terminal pytest cuts the errors of its summary at 80 columns, and a cut error proves nothing (red-in-base.mjs)
export const wide = (argv) => (/(^|[\s/\\])pytest(\.exe)?(\s|$)/.test(argv.join(' ')) ? { COLUMNS: '2000' } : {});

export const run = (cwd, kind, argv) => check(cwd, kind, argv).line;
// → { line, result, text }: the report line with the end of the output; 'pass' | 'fail', null when the check gave no result;
// the whole output; also for the one full run (full-run.mjs): why — the reason of "not run", tail — the end of the output, started,
// cut — a part of it did not end, used — how many pairs of logs it wrote after the first `logAt`.
// extraEnv: placeholders for variables this machine does not have (env-stubs.mjs)
function check(cwd, kind, argv, extraEnv = {}, logAt = 0) {
  const tests = kind === 'test' || kind === 'touched';
  let used = 0, cut = false;
  if (!argv) return { line: `${kind}: not run (no ${kind} config)`, result: null };
  if (typeof argv === 'string') return { line: `${kind}: not run (${argv})`, result: null };
  const isFile = (a, i) => i > 0 && /\.\w+$/.test(a) && has(cwd, a);
  const shown = argv.map((a, i) => (isFile(a, i) ? code(a) : a)).join(' ') + (kind === 'test' && argv.join(' ') === 'npm run test:fast' ? ' (fast set)' : '');
  const notRun = (why, more = '') => ({ line: `${kind}: ${shown} → not run (${why})${more}`, result: null, why, tail: more, started: used > 0, used });
  if (!toolExists(cwd, argv[0])) return notRun(`${argv[0]} not found`);
  // one test run per machine (test-lock.mjs). Inside `node --test` collect runs on temporary repositories: no queue there.
  const lock = !tests ? null : process.env.NODE_TEST_CONTEXT ? { ok: true, release() {}, nested: true } : acquire({});
  if (lock && !lock.ok) return notRun(`busy — pid ${lock.pid}, since ${lock.since}`);
  // the project's own `npm run test:fast` goes through test-lock.mjs too: tell it that this process holds the lock
  const env = { ...process.env, ...wide(argv), ...extraEnv, ...(lock && !lock.nested ? { SATTVA_TEST_LOCK_HELD: String(process.pid) } : {}) };
  const deadline = Date.now() + TIMEOUT_MS; // one limit for the whole check, not for each portion; the wait for the lock is not in it
  const passed = [], failed = [], texts = [];
  let runnerLine = ''; // the last `sattva tests:` line of the project's own test runner (test/run.mjs of this repository)
  try {
  for (const [i, part] of portions(argv, isFile).entries()) {
    const r = launch(cwd, kind, part, { timeout: Math.max(1, deadline - Date.now()), part: logAt + i + 1, env });
    used++;
    texts.push(r.stdout, r.stderr);
    const out = lines(`${r.stdout || ''}\n${r.stderr || ''}`);
    if (kind === 'test') runnerLine = lines(r.stdout || '').filter((l) => l.startsWith('sattva tests:')).at(-1) || runnerLine;
    const why = notRunReason(r, argv[0])
      // a missing tool is caught by toolExists; only `npx --no-install` with a package that is not installed gets here
      ?? (r.status !== 0 && argv[0] === 'npx' && out.some((l) => /could not determine executable|npm error canceled/i.test(l)) && out.length < 8
        ? code(out[out.length - 1]) : null);
    if (why && !failed.length) return notRun(why, ['ETIMEDOUT', 'EIDLE'].includes(r.error?.code) ? gotTo(r) : '');
    if (why) { cut = true; failed.push([`the rest: not run (${why})`]); break; }
    if (r.status === 0) passed.push(...lines(r.stdout || '').slice(-8)); else failed.push(out);
  }
  } finally { lock?.release(); }
  // pass: the end of stdout (where runners print their counts); fail: the end of everything, ~20 lines (CHECKS.md),
  // shared by the failed portions
  const tail = (failed.length ? failed.flatMap((o) => o.slice(-Math.max(2, Math.ceil(20 / failed.length)))) : passed.slice(-8))
    .map((l) => `    ${code(l)}`).join('\n');
  const result = failed.length ? 'fail' : 'pass';
  return { line: `${kind}: ${shown} → ${result}${runnerLine ? ` — ${runnerLine}` : ''}${tail ? `\n${tail}` : ''}`, result, text: texts.join('\n'), tail: tail && `\n${tail}`, started: true, cut, used };
}

const stamp = (iso) => { const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16).replace('T', ' '); }; // local time

// A run the script recorded on the same content is counted, not made again (run-record.mjs says when). A run that did not end
// is always measured afresh, and so is a failure, unless red-in-base.mjs proved on this base that it is not this task's:
// such a run is `unproven` — neither a pass nor a reason to keep the judge away.
function checks(cwd, plan, base, stub) {
  const known = loadRun(cwd);
  const envs = allEnvFiles(cwd); // one list for the state before the checks, another one after them (save)
  const code = knownCode(cwd, plan, known?.made, envs);
  const key = runKey(cwd, plan, { names: stub.needed, stubs: stub.env, envs, code });
  const rec = known?.key === key ? known : { v: 2, key, made: known?.made || {}, runs: {} };
  let ran = false;
  const sha = headOf(cwd);
  const notes = []; // lines about the test run that go after the checks
  const unset = (text) => {
    const names = unsetIn(text, cwd, { ...process.env, ...stub.env });
    if (names.length) notes.push(`env: the output names unset variables: ${names.join(', ')}`);
  };
  // a run of the touched tests; the last one in time is the last in the list
  // while it waited for its turn another command may have written its own (`--in backend` beside `--in frontend`): those are taken in first
  const keep = (id, entry) => {
    const other = loadRun(cwd);
    if (other?.key === key) for (const [i, r] of Object.entries(other.runs)) if (!(rec.runs[i]?.at >= r.at)) { delete rec.runs[i]; rec.runs[i] = r; }
    delete rec.runs[id];
    rec.runs[id] = { ...entry, at: new Date().toISOString(), sha };
  };
  const once = (kind, argv) => {
    const id = `${kind}:${JSON.stringify(argv)}`;
    const r = usable(rec, key, id);
    if (r && (r.result === 'pass' || r.proof.sha === base)) {
      const [first, ...tail] = r.line.split('\n');
      const n = r.proof?.tests;
      if (r.result !== 'pass') notes.push(`red before this task: ${r.red.slice(0, 20).map((t) => tick(t.name)).join('; ')}${n > 20 ? `; … ${n - 20} more` : ''}`);
      return [r.result === 'pass' ? first.replace(/ → pass/, ' → pass (reused: code unchanged since that run)')
        : first.replace(/ → fail.*$/, ` → unproven (${n} red ${n === 1 ? 'test' : 'tests'}, all red in base ${base.slice(0, 7)} with the same error; cause: ${r.proof.cause})`), `    counted: run of ${r.sha.slice(0, 7)}, ${stamp(r.at)}`, ...tail].join('\n');
    }
    const { line, result, text } = check(cwd, kind, argv, kind === 'test' ? stub.env : {});
    if (kind === 'test' && result === 'pass') fit(cwd, stub.names);
    if (kind === 'test' && result === 'fail') unset(text);
    delete rec.runs[id];
    if (Array.isArray(argv)) ran = true; // without a command (no config) nothing is started and nothing can change
    // a line with the test runner's own `sattva tests:` tail is never kept: the runner answers from its own record each time
    if (result && !/ — sattva tests:/.test(line.split('\n')[0])) {
      rec.runs[id] = { result, line, at: new Date().toISOString(), sha, ...(kind === 'test' && result === 'fail' ? redOf(plain(text, cwd)) : {}) };
    }
    saveRun(cwd, rec);
    return line;
  };
  // after the last check: what the checks left in the repository is not a change of the code
  const save = () => {
    if (ran) {
      const now = allEnvFiles(cwd);
      rec.made = madeBetween(code, codeNow(cwd, plan, now));
      rec.key = runKey(cwd, plan, { names: stub.needed, stubs: stub.env, envs: now, code: new Map([...code].filter(([f]) => !(f in rec.made))) });
      saveRun(cwd, rec);
    } else { // nothing was started: a file that is gone, changed or committed since is no longer what the checks left
      rec.made = Object.fromEntries(Object.entries(rec.made || {}).filter(([f]) => !code.has(f) && existsSync(join(cwd, f))));
      saveRun(cwd, rec);
    }
    const made = Object.keys(rec.made || {}).filter((f) => existsSync(join(cwd, f)));
    if (made.length) notes.push(`left by the checks, not counted as code: ${made.slice(0, 10).map(tick).join(', ')}${made.length > 10 ? `, … ${made.length - 10} more` : ''}`);
  };
  return { once, notes, save, rec, keep, unset, started: () => { ran = true; } };
}
// more: why the run is red for more than the tests in `red` ('' — it is not)
function redOf(text) { const red = failures(text); return { red, more: more(text, red) }; }

// Architecture gate: each `MUST NOT:` line written by /sattva:architecture carries `check: <grep>`.
export function architecture(cwd, changed) {
  const doc = read(cwd, 'docs/architecture.md');
  if (!doc) return ['Architecture gate: n/a — no docs/architecture.md'];
  const rules = lines(doc).filter((l) => /MUST NOT:/.test(l) && /check:\s*`?([^`]+)`?/.test(l));
  if (!rules.length) return ['Architecture gate: n/a — no MUST NOT rules with a check'];
  const out = [], fails = [];
  for (const rule of rules) {
    const check = rule.match(/check:\s*`?([^`]+)`?/)[1].trim();
    if (check === 'review') { out.push(`review: ${rule.trim()}`); continue; }
    // one file per run, so every hit can carry its file name (grep omits it for a single file)
    for (const f of changed.filter((f) => has(cwd, f))) {
      const r = exec(cwd, `${check} ${JSON.stringify(f)}`, [], { shell: true });
      for (const hit of lines(r.stdout)) {
        const n = hit.match(/^(\d+):(.*)$/); // `grep -n` → file:line, then the matched text
        fails.push(`${rule.replace(/\s*check:.*$/, '').trim()}, ${n ? `${tick(`${f}:${n[1]}`)} ${n[2]}` : `${tick(f)} ${hit}`}`);
      }
    }
  }
  return [fails.length ? `Architecture gate: fail — ${fails.join('; ')}` : 'Architecture gate: pass', ...out];
}

// --- Between runs: what the last committed verify.md proved, and what has to be judged again ---

const MARKER = '--- record only (not for the verifier) ---';
const RULE_FILES = /^(CLAUDE\.md|\.claude\/CLAUDE\.md|docs\/architecture\.md|AGENTS\.md|\.claude\/rules\/.*)$/;
// over-matching only sends a row to judge, so `test` is a plain substring (tests, pytest, test_x.py, x_test.go)
const TESTY = /test|\bbuild\b|\.spec\.|\bpass(?:es|ed|ing)?\b|\bgreen\b/i;
// A task folder can be moved (docs/keystone → docs/sattva): the file's history goes through the rename, and at an older
// commit the file is read by the name it had there.
const follows = new Map();
function follow(cwd, path) {
  const head = headOf(cwd); // a later commit makes a new history
  const key = `${cwd}\0${head}\0${path}`;
  if (!follows.has(key)) {
    const r = gitTry(cwd, 'log', '--follow', '--name-only', '--format=%x00%H %cs', '--', path);
    follows.set(key, r.status !== 0 ? [] : r.stdout.split('\0').filter((b) => b.trim()).map((b) => {
      const [head, ...names] = lines(b);
      const [sha, date] = head.split(' ');
      return { sha, date, path: names.at(-1) || path };
    }));
  }
  return follows.get(key); // newest first
}
function pathAt(cwd, rev, path) {
  if (gitTry(cwd, 'cat-file', '-e', `${rev}:${path}`).status === 0) return path;
  const e = follow(cwd, path).find((x) => x.path !== path && gitTry(cwd, 'merge-base', '--is-ancestor', x.sha, rev).status === 0);
  return e ? e.path : path;
}
// the direct path first: pathAt (a history walk) is only needed when the file was moved
const showAt = (cwd, rev, path) => {
  let r = gitTry(cwd, 'show', `${rev}:${path}`);
  if (r.status !== 0) { const at = pathAt(cwd, rev, path); if (at !== path) r = gitTry(cwd, 'show', `${rev}:${at}`); }
  return r.status === 0 ? r.stdout : null;
};
const folderOf = (plan) => dirname(plan).replace(/\\/g, '/');
// the names the task folder had before a move (`docs/keystone/<task>/`), each with a trailing slash. Only the same
// folder under another parent (same name, same depth): a plan moved out of `docs/` must not hide `docs/` itself.
function formerFolders(cwd, plan) {
  plan = plan.replace(/^(\.\/)+/, '');
  const now = folderOf(plan).split('/');
  const same = (d) => { const p = d.split('/'); return d !== '.' && p.length === now.length && p.at(-1) === now.at(-1); };
  return [...new Set(follow(cwd, plan).map((x) => folderOf(x.path)))].filter((d) => d !== folderOf(plan) && same(d)).map((d) => `${d}/`);
}

const section = (text, name) => {
  const m = (text || '').replace(/\r\n/g, '\n').match(new RegExp(`^## ${name}[^\\n]*\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'm'));
  return m ? m[1] : '';
};
// a row starts with a fixed id (verifier.md); any other line of the template (Unconfirmed, Settings, gates…) is not a row
const ROW_ID = /^(Task \d+|Done means\b.*|Row\b.*|I-\d+|E-\d+)$/;
const cleanId = (id) => id.replace(/\*\*|`/g, '').trim().replace(/^task (\d+)\b/i, 'Task $1');

// Rows of a report: `<id> — <status> — <evidence>` plus indented continuation lines up to the next row.
export function parseRows(text) {
  const rows = [];
  let cur = null;
  for (const raw of (text || '').replace(/\r\n/g, '\n').split('\n')) {
    if (cur && (/^\s/.test(raw) || !raw.trim())) { if (raw.trim()) cur.evidence.push(raw.trim()); continue; }
    cur = null;
    if (/^\s/.test(raw)) continue;
    const l = raw.replace(/^(?:[-*] )?(?:\*\*)?/, '');
    const m = l.match(/^(.+?) — (ok|missing|wrong|not proven|BLOCKED|pending R\d+(?:, R\d+)*)\b(.*)$/);
    if (!m || !ROW_ID.test(cleanId(m[1]))) continue;
    cur = { id: cleanId(m[1]), status: m[2], evidence: [m[3].replace(/^\s*—\s*/, '')] };
    rows.push(cur);
  }
  return rows.map((r) => ({ ...r, evidence: r.evidence.filter(Boolean).join(' ') }));
}

// `Cause: plan | intent — <path:line> …` of the open wrong / missing rows (verifier.md §3): where the error sits when it is not the code.
// `open` — the keys of the run's open findings: a row that went to `Late: … (advisory)` or was accepted is not in it.
// Like silentLines, it takes the judge's departures from the template: `**` is dropped, the dash is `—`, `–` or `-`.
// '' when no open row blames the plan or the intent, so the output for a plan without a `Cause:` does not change.
export function causes(text, open) {
  const by = { plan: [], intent: [] };
  for (const r of parseRows(text)) {
    if (r.status !== 'wrong' && r.status !== 'missing') continue;
    if (!open.has(r.id)) continue;
    const s = r.evidence.replace(/\*\*/g, '');
    const at = causeLabel(s);
    if (at < 0) continue;
    const m = s.slice(at).match(/^Cause:\s*(plan|intent)\s*[—–-]\s*`?([^`\s]+:\d+)`?/);
    if (m) by[m[1]].push(`${r.id} at ${m[2]}`);
  }
  const parts = Object.entries(by).filter(([, v]) => v.length).map(([k, v]) => `${k} — ${v.join(', ')}`);
  return parts.length ? `cause: ${parts.join('; ')}` : '';
}

// Where the label of a row sits: the first `Cause:` outside a quote (`…`, "…", «…»). The evidence may quote a plan line or an
// output that holds `Cause: plan — …`; that is not the label (verify 5d54bc0, ## Sweep). -1 when there is none.
function causeLabel(s) {
  for (const m of s.matchAll(/Cause:/g)) {
    const before = s.slice(0, m.index);
    const n = (c) => before.split(c).length - 1;
    if (n('`') % 2 || n('"') % 2 || n('«') > n('»')) continue;
    return m.index;
  }
  return -1;
}

// Carried rows keep the sha of the run that really judged them, and that run's evidence; a BLOCKED row waits for the human.
function parseCarried(text) {
  return lines(section(text, 'Carried')).map((l) => l.replace(/^(?:[-*] )?(?:carried: )?/, ''))
    .map((l) => l.match(/^(.+?) — (ok|advisory|accepted) — carried from verify ([0-9a-f]{7,40}) — (.*)$/)
      || l.match(/^(.+?) — (BLOCKED) — waiting for you since verify ([0-9a-f]{7,40}) — (.*)$/))
    .filter(Boolean).map((m) => ({ id: cleanId(m[1]), status: m[2], sha: m[3].slice(0, 7), evidence: m[4] }));
}
// The ` BLOCKED: …` tail of task N's `- [ ] N.` line in ## Tasks ('' when none).
function blockedTail(text, n) {
  const l = section(text, 'Tasks').split('\n').find((x) => new RegExp(`^- \\[[ xX]\\] ${n}\\.`).test(x)) || '';
  return (l.match(/ BLOCKED: .*$/) || [''])[0].trimEnd();
}

// A path-like token names a file when it equals its path or is its suffix at a `/` or `.` boundary.
const tokens = (s) => s.replace(/\\/g, '/').split(/[\s`'"(),;<>[\]{}]+/).map((t) => t.replace(/:\d.*$/, '').replace(/^[^\w./-]+|[^\w./-]+$/g, '').replace(/[.:]+$/, '')).filter((t) => /[./]/.test(t) && /\w/.test(t));
export const mentions = (evidence, files) => tokens(evidence).some((t) => files.some((f) => f === t || f.endsWith(`/${t}`) || f.endsWith(`.${t}`) || t.endsWith(`/${f}`)));
// A task's `files:` entry owns a changed file: the same path, a folder above it, its short name, or a glob (`*`, `**`, `?`).
export const globRe = (g) => new RegExp(`^${g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\//g, '\0').replace(/\*\*/g, '\x01')
  .replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\0/g, '(?:.*/)?').replace(/\x01/g, '.*')}$`);
const owns = (entry, f) => {
  const e = entry.replace(/\/+$/, '');
  if (/[*?]/.test(e)) return globRe(e).test(f);
  return f === e || f.startsWith(`${e}/`) || f.endsWith(`/${e}`);
};
// `rule <source> — fail — <file:line>; …` lines of a report.
// Places are the `file:line` before ` — sites to cover:` / ` — Class:` (the sites after it are for fix, not findings);
// a hand-written `` `file.ts:45-57` `` reads as `file.ts:45`.
const places = (s) => s.replace(/ — (?:sites to cover|Class):[\s\S]*$/, '').replace(/`/g, '').replace(/:(\d+)-\d+/g, ':$1')
  .split(';').map((p) => (p.trim().match(/^\S+:\d+/) || [])[0]).filter(Boolean);
const failingRules = (report) => lines(report).map((l) => l.replace(/^(?:[-*] )?/, '').match(/^rule (\S+) — fail — (.*)$/)).filter(Boolean)
  .flatMap((m) => places(m[2]).map((fl) => ({ source: m[1].replace(/`/g, ''), fl })));

// `silent <file:line> — critical — <topic> — Case: <case> — Class: … — <file:line>; … Repro: …` (verifier.md §5d): a critical
// finding about what the plan is silent on. Whatever the line misses, it has a key: a critical line is never lost, also nested,
// numbered or wrapped. One key per file of its list, so an accepted line does not hide a new file of the same class.
// `files` — of every place before `Repro:`, so a class fixed in one place stays in the area.
function silentLines(text) {
  const items = [];
  let open = false;
  for (const raw of lines(section(text, 'Report').replace(/`|\*\*/g, ''))) {
    const l = raw.replace(/^\s*(?:[-*+] |\d+[.)] )?/, '');
    if (/^silent\s/i.test(l)) { items.push(l); open = true; }
    else if (open && /^(?:\s+\S|[—–] |- (?=critical\b|advisory\b|(?:Case|Class|Repro|Impact):|\S+:\d)|(?:Case|Class|Repro|Impact):|\S+:\d)/.test(raw) && !/^(?:Advisory|Silence \S+|Declined to judge):/.test(l)) items.push(`${items.pop()} ${raw.trim()}`);
    else open = false;
  }
  // `— advisory — lease — critical section …` is advisory
  return items.map((l) => l.replace(/ [–-] /g, ' — ').match(/^silent\s+(.+?) — critical\b(.*)$/i)).filter((m) => m && !/ — advisory\b/i.test(m[1])).map((m0) => {
    const [, head, rest] = m0;
    // a place is a whole list entry `<anything>:<number>[-<number>]`, a remark in brackets after the number is not part of it;
    // no guess by the look of the path (a bracket, a capital letter, a dot, a slash)
    const place = (s) => { const m = s.trim().match(/^(.+?):(\d+)(?:[-–]\d+)?(?:\s*\([^)]*\))?$/); return m && `${m[1]}:${m[2]}`; };
    const file = (x) => x.replace(/:\d+$/, '');
    const heads = head.split(';').map(place).filter(Boolean);
    const at = heads[0] || head.trim();
    // the list is the first field that opens with a place; a bare line number belongs to the place before it, other words end the list
    const field = rest.split(/\bRepro:/)[0].split(' — ').find((p) => place(p.split(/[;,]| and /)[0])) || '';
    const mine = [];
    for (const p of field.split(/[;,]| and /).map((x) => x.trim()).filter(Boolean)) {
      if (/^\d+(?:[-–]\d+)?$/.test(p)) continue;
      if (!place(p)) break;
      mine.push(place(p));
    }
    const firsts = [at, ...heads.slice(1), ...mine].filter((x, i, a) => a.findIndex((y) => file(y) === file(x)) === i);
    const kind = (rest.match(/\bCase:\s*(\w+)/) || [])[1]?.toLowerCase() || 'n/a';
    return { keys: firsts.map((x) => `silent ${x} ${kind}`), files: firsts.map(file), line: m0[0] };
  });
}
// An open critical line of the last run whose places did not change since is carried by verify itself, after the judge's answer,
// never through the judge's prompt (his independence): one `carried silent:` line each, under the record-only marker.
const carriedSilent = (last, changed) => silentLines(last.text).filter((s) => s.keys.some((k) => last.keys.has(k)) && s.files.every((f) => !changed.includes(f)))
  .map((s) => `carried silent: ${s.line}`);
// What the judge asks about the plan's silence: the whole code once, then what changed and what is still open (not accepted).
function silenceScope(planText, rs, last, reason) {
  if (/^Level:\s*S\b/m.test(planText)) return 'silence scope: n/a — level S';
  const asked = rs.some((r) => r.judged && /^\s*(?:[-*] )?(?:\*\*)?Silence /m.test(section(r.text, 'Report')));
  if (!last || !asked || (reason && reason !== 'plan header changed')) return 'silence scope: all task files';
  const open = silentLines(last.text).filter((s) => s.keys.some((k) => last.keys.has(k))).flatMap((s) => s.files);
  return `silence scope: files changed since ${last.sha.slice(0, 7)} + files on the last run's open silent lines: ${[...new Set(open)].map(tick).join(', ') || 'none'}`;
}

function taskFilesOfPlan(text) {
  const out = {};
  for (const l of lines(text)) {
    const m = l.match(/^- \[[ xX]\] (\d+)\..*? — files: (.*?)(?: — check:|$)/);
    if (m) out[m[1]] = m[2].split(',').map((f) => f.replace(/\(.*?\)|`/g, '').trim()).filter(Boolean);
  }
  return out;
}

function intentPath(cwd, plan) {
  const auth = (read(cwd, plan).match(/^Authority: intent\.md — `[^`]+`/m) || [''])[0];
  const m = auth.match(/`([^`]+\.md)`/);
  return m ? m[1] : `${folderOf(plan)}/intent.md`;
}

function fullReason(cwd, plan, base, prev, prevText, full, once) {
  if (full) return '--full';
  const commitsSec = section(prevText, 'Checks').split('\n');
  const shas = [];
  commitsSec.forEach((l, i) => {
    if (!/^(?:- )?commits:/.test(l)) return;
    (l.split(' — ')[1] || '').match(/\b[0-9a-f]{7,40}\b/g)?.forEach((s) => shas.push(s));
    for (const n of commitsSec.slice(i + 1)) {
      const m = n.match(/^\s+(?:merge \(files not counted\): )?([0-9a-f]{7,40})\b/);
      if (!m) break;
      shas.push(m[1]);
    }
  });
  if (shas.some((s) => gitTry(cwd, 'merge-base', '--is-ancestor', s, 'HEAD').status !== 0)) return 'history rewritten';
  const b = (prevText.match(/Base:\s*([0-9a-f]{7,40})/) || [])[1];
  if (!b || (!base.startsWith(b) && !(once && movedByMain(cwd, b, base)))) return 'base moved';
  // a merge (main into the task branch) is no reason: rows naming a file it changed are judged, the rest are carried
  if (header(showAt(cwd, prev, plan)) !== header(read(cwd, plan))) return 'plan header changed';
  return null;
}
// the strictness (Level) and Settings change how every row is judged; a plan or intent text edit judges only what it touched
const header = (s) => ['Level', 'Settings', 'Authority'].map((k) => (lines((s || '').replace(/\r\n/g, '\n')).find((l) => l.startsWith(`${k}:`)) || '')
  .replace(/(Status:\s*)[^·\n]*/, '$1').trimEnd()).join('\n');

// --- Plan and intent edits between runs: which rows a text edit sends to judge, which rows left the plan ---

// `- [ ] N.` with its indented sub-items; the tick and a BLOCKED tail are not the text.
function taskBlocks(text) {
  const out = new Map();
  let cur = null;
  for (const l of section(text, 'Tasks').split('\n')) {
    const m = l.match(/^- \[[ xX]\] (\d+)\./);
    if (m) { cur = m[1]; out.set(cur, [l.replace(/^- \[[ xX]\] /, '- ').replace(/ BLOCKED: .*$/, '').trimEnd()]); continue; }
    if (cur && /^\s+\S/.test(l)) out.get(cur).push(l.trimEnd());
    else if (l.trim()) cur = null;
  }
  return out;
}
// Data rows of ## Requirements Reconciliation, numbered from 1 as the verifier and releaseRefs count them.
const reconRows = (text) => lines(section(text, 'Requirements Reconciliation'))
  .filter((l) => /^\|/.test(l) && !/^\|\s*:?-{3}/.test(l) && !/^\|\s*Decision\s*\|/.test(l)).map((l) => l.trim());
// `I-n` lines of an intent (`- I-n …` or `I-n …`, struck `~~I-n …~~`) and `E-n` acceptance examples, with indented continuation lines.
function intentLines(text) {
  const out = new Map();
  let cur = null;
  for (const l of (text || '').replace(/\r\n/g, '\n').split('\n')) {
    const m = l.match(/^(?:- )?(~~)?([IE])-(\d+)\b/);
    if (m) { cur = `${m[2]}-${m[3]}`; out.set(cur, { struck: !!m[1], text: [l.trimEnd()] }); continue; }
    if (cur && /^\s+\S/.test(l)) out.get(cur).text.push(l.trimEnd());
    else cur = null;
  }
  return out;
}
// Own `I-n` of a Source: segments split on `;`; a segment `<path> — I-3` cites another file's intent and does not count.
const ownIds = (source) => (source || '').split(';').filter((s) => !/^\s*`?[^\s`]*[/.][^\s`]*`?\s+—\s/.test(s))
  .flatMap((s) => s.match(/[IE]-\d+/g) || []);
function sources(text) { // id → its own I-n: `Task N` from `- Source:`, `Row n` from the second cell
  const out = new Map();
  for (const [n, block] of taskBlocks(text)) out.set(`Task ${n}`, ownIds((block.find((l) => /^\s+- Source:/.test(l)) || '').replace(/^\s+- Source:/, '')));
  reconRows(text).forEach((l, i) => out.set(`Row ${i + 1}`, ownIds(cells(l)[1])));
  return out;
}

// Rows whose intent line is struck: the struck I-n and every row whose own I-n are all struck. Current texts only.
export function leftThePlan(plan, intent) {
  const struck = [...intentLines(intent)].filter(([, v]) => v.struck).map(([k]) => k);
  if (!struck.length) return [];
  const rows = [...sources(plan)].filter(([id, ids]) => id.startsWith('Row ') && ids.length && ids.every((i) => struck.includes(i))).map(([id]) => id);
  return [...struck, ...rows];
}

export function planEdits(prevPlan, plan, prevIntent, intent) {
  const judge = new Map();
  const [pt, ct] = [taskBlocks(prevPlan), taskBlocks(plan)];
  for (const [n, b] of ct) if (pt.get(n)?.join('\n') !== b.join('\n')) judge.set(`Task ${n}`, 'task text');
  const [pr, cr] = [reconRows(prevPlan), reconRows(plan)];
  cr.forEach((l, i) => { if (pr[i] !== l) judge.set(`Row ${i + 1}`, 'row text'); });
  const dm = (s) => lines((s || '').replace(/\r\n/g, '\n')).find((l) => l.startsWith('Done means:')) || '';
  if (dm(prevPlan) !== dm(plan)) judge.set('Done means', 'Done means line');
  const [pi, ci] = [intentLines(prevIntent), intentLines(intent)];
  const changedI = [...ci].filter(([k, v]) => !v.struck && pi.get(k)?.text.join('\n') !== v.text.join('\n')).map(([k]) => k);
  changedI.forEach((k) => judge.set(k, 'intent line'));
  for (const [id, ids] of sources(plan)) {
    const hit = ids.find((i) => changedI.includes(i));
    if (hit && !judge.has(id)) judge.set(id, `cites ${hit}`);
  }
  const left = leftThePlan(plan, intent);
  left.forEach((id) => judge.delete(id));
  return { judge, left };
}

// `proved by R<k>` in a Reconciliation evidence cell: is step R<k> of ## Release open, done, missing or without a check?
// Cells split on | outside backticks and not escaped as \|; Row <n> counts data rows from 1, as the verifier does.
const cells = (l) => {
  const out = [];
  let cur = '', tick = false;
  for (const ch of l.trim().replace(/^\||\|$/g, '')) {
    if (ch === '`') tick = !tick;
    if (ch === '|' && !tick && !cur.endsWith('\\')) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  out.push(cur.trim());
  return out;
};
export function releaseRefs(text) {
  const steps = new Map();
  for (const l of lines(section(text, 'Release'))) {
    const m = l.match(/^- \[([ xX])\] R(\d+)\.(.*)$/);
    if (m) steps.set(m[2], { done: m[1] !== ' ', check: / — check: \S/.test(m[3]) });
  }
  const out = [];
  let n = 0;
  for (const l of lines(section(text, 'Requirements Reconciliation'))) {
    if (!/^\|/.test(l) || /^\|\s*:?-{3}/.test(l) || /^\|\s*Decision\s*\|/.test(l)) continue;
    n++;
    const c = cells(l);
    const ids = [...new Set((c[1] || '').match(/I-\d+/g) || [])];
    for (const [, k] of (c.at(-1) || '').matchAll(/proved by R(\d+)/g)) {
      const st = steps.get(k);
      out.push(`Row ${n}${ids.length ? ` (${ids.join(', ')})` : ''} → R${k} ${!st ? 'no step' : !st.check ? 'no check' : st.done ? 'done' : 'open'}`);
    }
  }
  return out;
}

// The form of a draft plan, no model (plan-check-by-code): what is missing that a script can see. One line `plan form: ok`, or
// `plan form: <n> to fix` and a line `- <place>: <what is missing>` each. Built on the parsers above; reads two texts, writes nothing.
export function planForm(planText, intentText, intentPath = 'intent.md') {
  const text = (planText || '').replace(/\r\n/g, '\n');
  const level = (text.match(/^Level:\s*([A-Za-z]+)/m) || [])[1];
  if (!level) return ['plan form: skipped — no Level: line'];
  if (level === 'S') return ['plan form: skipped — Level S'];
  const fix = /^Level:.*\bMode:\s*fix\b/m.test(text);
  const out = [];
  if (!/^Settings:/m.test(text)) out.push('- header: no Settings:');
  if (!fix && !/^Done means:/m.test(text)) out.push('- header: no Done means:');
  const taskLines = section(text, 'Tasks').split('\n').filter((l) => /^- \[[ xX]\] /.test(l));
  const whole = taskLines.filter((l) => /^- \[[ xX]\] \d+\.(?=\s|$)/.test(l));
  if (!whole.length) out.push('- Tasks: no task line');
  const odd = taskLines.filter((l) => !whole.includes(l)); // `7a.`, `4.1.`: collect.mjs does not know them as tasks
  for (const l of odd) out.push(`- Task line "${l.slice(0, 30)}": not a whole number`);
  const skip = new Set(odd.map((l) => (l.match(/^- \[[ xX]\] (\d+)\./) || [])[1]).filter(Boolean)); // `4.1.` is read as task 4: its sub-items are not 4's
  const blocks = taskBlocks(text);
  // The value of a ` — <key>:` field runs to the next ` — <name>:` field (`check:`, `BLOCKED:`) or the end of the line;
  // a stray `\r` in it is text. Empty: no text, or dashes alone (the `—` a cut ` BLOCKED: …` tail leaves). A leading dash
  // says "none": `files: — (без правок)` is a task without edits, but a check is never "none" (`check: — later` is empty).
  // `files (repo X): …` is a files list with a note. null = no such field.
  const field = (line, key) => {
    const m = ` ${line}`.match(new RegExp(` — ${key}(?: \\([^\\n]*?\\))?:([^\\n]*?)(?= — [A-Za-z][^\\s:—]*(?: \\([^)]*\\))?:|$)`));
    if (!m) return null;
    const v = m[1].trim();
    return key === 'check' && /^[—-]/.test(v) ? '' : v.replace(/[—-]/g, '').trim();
  };
  for (const [n, block] of blocks) {
    if (skip.has(n)) continue;
    // `— check:` at the end of the line (or the `—` a cut ` BLOCKED: …` tail leaves) with the check on the indented bullets under it is a check
    const given = (key) => !!field(block[0], key) || (new RegExp(` — ${key}:[\\s—-]*$`).test(block[0]) && block.length > 1);
    if (!given('files')) out.push(`- Task ${n}: no files:`);
    if (!given('check')) out.push(`- Task ${n}: no check:`);
    const dep = block.find((l) => /^\s+- Depends on:/.test(l));
    for (const k of [...new Set(((dep || '').replace(/^\s+- Depends on:/, '').split(/[(;—]/)[0].match(/\d+/g)) || [])]) if (!blocks.has(k)) out.push(`- Task ${n}: Depends on ${k} — no such task`);
  }
  // Authority lines that all name another source (a list of the orchestrator's decisions…): no intent to look for, so no
  // `intent … not found`. An intent that is there is checked whatever the Authority lines say (`Authority: none declared`).
  const auth = (text.match(/^Authority:.*$/gm) || []).filter((l) => !/^Authority:\s*none declared\b/i.test(l)); // the format's blank names no source
  const other = auth.length > 0 && !auth.some((l) => /intent\.md/.test(l));
  if (!fix) {
    if (level === 'L' && intentText === null) { if (!other) out.push(`- intent: ${intentPath} not found`); }
    else if (intentText !== null && intentText !== undefined) {
      const span = (s) => s.replace(/I-(\d+)\s*(?:…|\.{2,3}|–|—)\s*I-(\d+)/g, (_, a, b) => Array.from({ length: Math.max(0, +b - +a + 1) }, (__, i) => `I-${+a + i}`).join(', '));
      const rows = reconRows(text).map((l) => cells(l));
      const named = new Set(rows.flatMap((c) => ownIds(span(c[1] || ''))));
      for (const [id, v] of intentLines(intentText)) if (!v.struck && !named.has(id)) out.push(`- ${id}: no Reconciliation row`);
      rows.forEach((c, i) => {
        const ids = [...new Set(ownIds(span(c[1] || '')))];
        if (ids.length && /^[—-]*$/.test(c.at(-1) || '')) out.push(`- Row ${i + 1} (${ids.join(', ')}): no evidence`);
      });
    }
  }
  // `releaseRefs` keeps its body (I-7) and calls `— check: — later` a check; the step's own field value decides here
  // (verify's `release refs:` line still reads it as `open`)
  const step = new Map(lines(section(text, 'Release')).map((l) => l.match(/^- \[[ xX]\] R(\d+)\.(.*)$/)).filter(Boolean).map((m) => [m[1], m[2]]));
  for (const r of releaseRefs(text)) {
    const k = (r.match(/ → R(\d+) /) || [])[1];
    const lack = (r.match(/ (no (?:step|check))$/) || [])[1] || (step.has(k) && !field(step.get(k), 'check') ? 'no check' : null);
    if (lack) out.push(`- ${r.replace(/ (?:open|done|no step|no check)$/, `: ${lack}`)}`);
  }
  return out.length ? [`plan form: ${out.length} to fix`, ...out] : ['plan form: ok'];
}

// The last audit line `Security gate: pass | warn | fail` of an earlier judged run (Checks, Report or Sweep) and what changed since.
// Facts only: whether the audit still counts is the model's call, by references/GATES.md. No earlier audit → no line (every verify.md
// of every project would grow a line).
function securityLine(cwd, plan, rs) {
  const hit = rs.filter((r) => r.judged).reverse().map((r) => ({ r, m: r.text.match(/^(?:[-*] )?(Security gate: (?:pass|warn|fail)\b.*)$/m) })).find((x) => x.m);
  if (!hit) return null;
  const touched = [...new Set([...lines(git(cwd, 'diff', '--name-only', '--no-renames', hit.r.sha)), ...lines(git(cwd, 'ls-files', '-o', '--exclude-standard'))])];
  const moved = formerFolders(cwd, plan);
  const changed = touched.filter((f) => !f.startsWith(`${folderOf(plan)}/`) && !moved.some((g) => f.startsWith(g)));
  return `security: previous ${hit.m[1].trim().slice(0, 200)} in verify ${hit.r.sha.slice(0, 7)}; changed since: ${changed.length ? `${changed.length} files: ${changed.slice(0, 10).join(', ')}` : 'none'}`;
}

// ponytail: runs() is read a second time here; fold it into the one call if delta gets slow on a long history
function deltaImpl(cwd, plan, base, opts = {}) {
  const out = deltaLines(cwd, plan, base, opts);
  const at = out.indexOf(MARKER);
  const sec = at < 0 ? null : securityLine(cwd, plan, runs(cwd, plan));
  if (sec) out.splice(at + 1, 0, sec);
  return out;
}

function deltaLines(cwd, plan, base, { full = false, checks = [], files = [], once = false, open = [] } = {}) {
  plan = plan.replace(/^(\.\/)+/, '');
  const vpath = `${folderOf(plan)}/verify.md`;
  const rs = runs(cwd, plan);
  const record = (parked) => [...acceptedLine(cwd, plan, rs, parked), lateRule(rs, full)];
  const sweepLine = () => sweep(cwd, plan, { full }, rs);
  // I-7: the third judged FAIL with open findings and no plan edit since — the verifier is not called
  const ceil = ceiling(cwd, plan, { full }, rs);
  if (ceil.reached) return [`verifier: not called — ceiling: ${ceil.f} judged FAIL runs, last ${ceil.last}; open: ${ceil.open}`,
    MARKER, 'edited: none', 'late watch: none', ...record(), sweepLine()];
  // I-1 (verify-loop-stall): two judged FAIL runs that do not converge stop the same way
  const st = stall(cwd, plan, { full }, rs);
  if (st.reached) return [`verifier: not called — stall: ${st.f} judged FAIL runs, not converging, last ${st.last}; open: ${st.open}`,
    MARKER, 'edited: none', 'late watch: none', ...record(), sweepLine()];
  // the last judged run, not the last commit: an accept commit is not a run (runs()), a run that stopped on a failed
  // build or test judged nothing
  const last = rs.filter((r) => r.judged).at(-1);
  const prev = last?.sha;
  const prevText = last ? last.text : '';
  const untracked = prev ? lines(git(cwd, 'ls-files', '-o', '--exclude-standard')) : [];
  const touched = prev ? [...new Set([...lines(git(cwd, 'diff', '--name-only', '--no-renames', prev)), ...untracked])] : [];
  // the old paths of a moved task folder are the task folder: neither changed nor counted
  const moved = prev ? formerFolders(cwd, plan) : [];
  const changed = touched.filter((f) => !f.startsWith(`${folderOf(plan)}/`) && !moved.some((g) => f.startsWith(g)));
  // the count also has plan / intent edits (a fix may only record a note), so `0 files changed` means nothing changed
  // an untracked file older than the last verify commit was already there when it ran: kept in `changed`, not counted
  const since = prev ? Number(git(cwd, 'log', '-1', '--format=%ct', prev)) * 1000 : 0;
  const old = new Set(untracked.filter((f) => { try { return statSync(join(cwd, f)).mtimeMs < since; } catch { return false; } }));
  // files only a merge brought since the last run (main into the task branch): not this task's change, not counted;
  // rows naming them are still judged (they stay in `changed`)
  const own = prev ? new Set([...lines(git(cwd, 'log', '--first-parent', '--no-merges', '--no-renames', '--name-only', '--format=', `${prev}..HEAD`)),
    ...lines(git(cwd, 'diff', '--name-only', '--no-renames', 'HEAD')), ...untracked]) : new Set();
  const merged = new Set(prev ? lines(git(cwd, 'rev-list', '--first-parent', '--merges', `${prev}..HEAD`))
    .flatMap((m) => lines(git(cwd, 'diff', '--name-only', '--no-renames', `${m}^1`, m))).filter((f) => !own.has(f)) : []);
  const counted = touched.filter((f) => f !== vpath && !old.has(f) && !merged.has(f) && !moved.some((g) => f.startsWith(g))).length;
  const byMerge = touched.filter((f) => merged.has(f)).length;
  const rulesChanged = changed.filter((f) => RULE_FILES.test(f));
  const reason = prev ? fullReason(cwd, plan, base, prev, prevText, full, once) : 'first verify';
  const scope = rulesChanged.length ? `rules scope: all task files — rule files changed: ${rulesChanged.map(tick).join(', ')}`
    : reason ? 'rules scope: all task files'
    : `rules scope: files changed since ${prev.slice(0, 7)} + files on the last run's failing rule lines: ${
      [...new Set(failingRules(section(prevText, 'Report')).map((r) => r.fl.replace(/:\d+$/, '')))].map(tick).join(', ') || 'none'}`;
  const planText = read(cwd, plan);
  const silence = silenceScope(planText, rs, last, reason);
  const refs = `release refs: ${releaseRefs(planText).join('; ') || 'none'}`;
  const ip = intentPath(cwd, plan);
  const intentText = read(cwd, ip);
  const left = prev ? [] : leftThePlan(planText, intentText);
  if (!prev) return [`delta: full — ${reason}`, 'judge: all rows (full run)', scope, silence, refs, `left the plan: ${left.join(', ') || 'none'}`,
    'carried ids: none', MARKER, 'edited: none', 'late watch: none', ...record(), 'waiting: none', sweepLine()];

  const sha = prev.slice(0, 7);
  const [prevPlan, prevIntent] = [showAt(cwd, prev, plan), showAt(cwd, prev, ip)];
  const edits = planEdits(prevPlan, planText, prevIntent, intentText);
  left.push(...edits.left);
  const rows = new Map();
  parseCarried(prevText).forEach((r) => rows.set(r.id, r));
  // Design §10 — parked rows: a past wrong / missing row the run routed to `Late: … (advisory)`, or a row id accepted
  // after that run, is carried like `ok` while nothing touches it
  const advisory = new Set((prevText.match(/^(?:[-*] )?Late: (.*)$/m)?.[1] || '').split(',').map((s) => s.trim())
    .filter((s) => / \(advisory\)$/.test(s)).map((s) => cleanId(s.replace(/ \(advisory\)$/, ''))));
  const acceptedNow = new Set(rs.rowAccepts.filter((a) => a.idx > last.idx).map((a) => a.id));
  const park = (r) => (r.status === 'wrong' || r.status === 'missing')
    ? (acceptedNow.has(r.id) ? { ...r, status: 'accepted' } : advisory.has(r.id) ? { ...r, status: 'advisory' } : r) : r;
  parseRows(section(prevText, 'Report')).forEach((r) => rows.set(r.id, park({ ...r, sha })));
  // a changed Done means line sends every past `Done means …` row to judge
  if (edits.judge.has('Done means')) {
    const why = edits.judge.get('Done means');
    edits.judge.delete('Done means');
    [...rows.keys()].filter((id) => /^Done means\b/.test(id)).forEach((id) => edits.judge.set(id, why));
  }
  const taskFilesMap = taskFilesOfPlan(planText);
  const ownsAny = (id, fs) => { const t = id.match(/^Task (\d+)$/); return !!t && (taskFilesMap[t[1]] || []).some((e) => fs.some((f) => owns(e, f))); };
  // I-13: the files of a past `wrong` row — task files its evidence names or its Task owns — send `ok` rows on them to judge
  const ownFiles = files.filter((f) => !f.startsWith(`${folderOf(plan)}/`));
  const wrongFiles = [...new Set([...rows.values()].filter((r) => r.status === 'wrong')
    .flatMap((r) => ownFiles.filter((f) => mentions(r.evidence, [f]) || ownsAny(r.id, [f]))))];
  const notRun = checks.some((l) => /^(build|test): .* → (?:not run|unproven)/.test(l));
  // a task, row or I-n that was in the plan / intent of that run and is deleted since is gone: neither carried nor judged
  const ids = (p, i) => new Set([...[...taskBlocks(p).keys()].map((n) => `Task ${n}`),
    ...reconRows(p).map((_, k) => `Row ${k + 1}`), ...intentLines(i).keys()]);
  const [was, now] = [ids(prevPlan, prevIntent), ids(planText, intentText)];
  const gone = (id) => was.has(id) && !now.has(id);
  const carried = [], judge = [], quiet = new Set(); // quiet: past `ok`, files unchanged, not edited
  // I-5: a BLOCKED row waits for the human — carried while its evidence cell (a row edit), the BLOCKED tail of its task
  // line and its files are unchanged; the same rules as for `ok` send it back to judge
  const sameTail = (id) => { const t = id.match(/^Task (\d+)$/); return !t || blockedTail(prevPlan, t[1]) === blockedTail(planText, t[1]); };
  for (const r of rows.values()) {
    if (left.includes(r.id) || gone(r.id)) continue;
    const touched = mentions(r.evidence, changed) || ownsAny(r.id, changed);
    const parked = r.status === 'advisory' || r.status === 'accepted';
    if ((r.status === 'ok' || parked) && !touched && !edits.judge.has(r.id)) quiet.add(r.id);
    const waits = r.status === 'BLOCKED' && sameTail(r.id);
    // a parked row's code did not change: the wrong-neighbour and not-run routes do not apply to it
    if (parked) { if (reason || touched || edits.judge.has(r.id)) judge.push(r.id); else carried.push(r); continue; }
    // open: the touched tests that gave no result on this code
    if (reason || (r.status !== 'ok' && !waits) || touched || edits.judge.has(r.id) || (notRun && TESTY.test(r.evidence)) || mentions(r.evidence, open)
      || mentions(r.evidence, wrongFiles) || ownsAny(r.id, wrongFiles)) judge.push(r.id);
    else carried.push(r);
  }
  for (const id of edits.judge.keys()) if (!judge.includes(id)) judge.push(id);
  const edited = `edited: ${[...edits.judge].map(([id, why]) => `${id} (${why})`).join(', ') || 'none'}`;
  const late = () => `late watch: ${judge.filter((id) => quiet.has(id)).join(', ') || 'none'}`;
  if (reason) return [`delta: full — ${reason}`, 'judge: all rows (full run)', scope, silence, refs, `left the plan: ${left.join(', ') || 'none'}`,
    'carried ids: none', MARKER, edited, late(), ...record(), 'waiting: none', sweepLine()];
  // `full run — once`: the judge left nothing open, and the last judged run has no green full run (none, fail, unproven, not
  // run, not recorded — whatever the reason) — the full run is owed, and `nothing to judge` is never the answer. Nothing of the
  // task changed since (a merged `main` alone does not count) → that run is made now without the judge; the rows that wait for
  // it are named, verify settles them by its result. A task file or a rule file from the merge → the judge, then the full run.
  const pending = judge.filter((id) => rows.get(id)?.status === 'not proven' && /waits for the full run/.test(rows.get(id).evidence));
  const lastFull = lines(section(prevText, 'Checks')).filter((l) => /^(?:[-*] )?full run: /.test(l)).at(-1) || '';
  const owed = once && last.verdict !== 'PASS' && !openFindings(last).some((k) => k !== FULL_FAILED)
    && !/^(?:[-*] )?full run: .* → pass(?! \(not recorded)/.test(lastFull);
  const onlyFull = owed && counted === 0 && judge.length === pending.length
    && ![...rulesChanged, ...files].some((f) => merged.has(f));
  if (onlyFull) judge.length = 0;
  // a row whose evidence cites a judged row ("see Row 13") is judged with it, along the chain
  const cites = (ev, id) => new RegExp(`(?<!\\w)${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\w)`).test(ev);
  for (let moved = true; moved;) {
    moved = false;
    for (let i = carried.length - 1; i >= 0; i--) {
      if (judge.some((id) => cites(carried[i].evidence, id))) { judge.push(carried[i].id); carried.splice(i, 1); moved = true; }
    }
  }
  const waiting = carried.filter((r) => r.status === 'BLOCKED').map((r) => r.id).join(', ') || 'none';
  // I-5, I-11 (Design §11): no row to judge and nothing changed — the verifier is not called, and the sweep does not
  // run alone: it goes with the next judged run (after a code fix, or on --full); the carried lines still follow, and
  // `open findings:` lists what the last judged run left open (its own ## Sweep included).
  const stop = !judge.length && counted === 0 && !owed;
  return [
    ...(onlyFull ? ['verifier: not called — only the full run is left', `waits for the full run: ${pending.join(', ') || 'none'}`]
      : stop ? [`verifier: not called — nothing to judge since ${sha}; waiting for you: ${waiting}`] : []),
    `delta: since ${sha} — ${counted} files changed since the last verify${byMerge ? `; ${byMerge} more came in by merge (not counted)` : ''}`,
    `judge: ${judge.join(', ') || 'none'}`,
    scope,
    silence,
    refs,
    `left the plan: ${left.join(', ') || 'none'}`,
    `carried ids: ${carried.map((r) => r.id).join(', ') || 'none'}`,
    MARKER,
    edited,
    late(),
    ...record(new Set(carried.filter((r) => r.status === 'accepted').map((r) => r.id))),
    `waiting: ${waiting}`,
    ...(last ? carriedSilent(last, changed) : []),
    ...(stop ? [`open findings: ${openFindings(last).join('; ') || 'none'}`] : []),
    sweepLine(),
    ...carried.map((r) => r.status === 'BLOCKED' ? `carried: ${r.id} — BLOCKED — waiting for you since verify ${r.sha} — ${r.evidence}`
      : `carried: ${r.id} — ${r.status} — carried from verify ${r.sha} — ${r.evidence}`),
  ];
}

// Findings of a judged run that are not plan rows (I-5 stop, Design §11): its keys (its own `review …` included)
// without row ids, plus the failed gates anywhere in the run's text, ## Sweep included (they have no key) — each once.
// A gate line starts its line: a row's evidence that only quotes `Security gate: fail` is not a failed gate.
export const gateFails = (text) => ['Settings: violated', 'Architecture gate: fail', 'Security gate: fail']
  .filter((g) => new RegExp(`^(?:[-*] )?${g}`, 'm').test(text || ''));
const openFindings = (r) => [...[...r.keys].filter((k) => !ROW_ID.test(k)), ...gateFails(r.text)];

// a red full run after the judge: a finding of the run, but not one of the judge's, and nobody can accept it
const FULL_FAILED = 'check: full run failed';

// --- Run history: findings per committed verify.md, what is new and closed, the cost of each cycle ---

// A run that stopped on a failed build or test writes `## Report` = `not judged — …` (blank lines and a ``` fence of a
// hand-written report are skipped first).
const judged = (text) => !/^not judged\b/.test(lines(section(text, 'Report')).filter((l) => l.trim() && !/^\s*```/.test(l))[0] || '');

// `Accepted violation by <name> <date>: rule <source> — <file:line>; …` (verify, rules menu) → keys `rule <source> <file:line>`;
// `Accepted finding by <name> <date>: <key>` (Decide at the ceiling, ACCEPT.md) → `<key>` as is.
const ACC_FINDING = /^Accepted finding by .*? \d{4}-\d\d-\d\d: (.+?)\s*$/;
export function parseAccepted(text, { findingsOnly = false } = {}) {
  const keys = new Set();
  for (const l of lines((text || '').replace(/\r\n/g, '\n'))) {
    const m = !findingsOnly && l.match(/^Accepted violation by .*?: rule (\S+) — (.*)$/);
    if (m) places(m[2]).forEach((fl) => keys.add(`rule ${m[1].replace(/`/g, '')} ${fl}`));
    const f = l.match(ACC_FINDING);
    if (f) keys.add(f[1]);
  }
  return keys;
}

// `late watch:` of a run's ## Checks, also inside a line glued with ` · `.
export const lateWatch = (text) => {
  const m = section(text, 'Checks').match(/late watch: (.*?)(?: · |$)/m);
  return m && !/^none\b/.test(m[1].trim()) ? m[1].split(',').map((s) => s.trim()).filter(Boolean) : [];
};

export function findings(text, accepted = new Set()) {
  const keys = new Set();
  const report = section(text, 'Report');
  if (!judged(text)) {
    for (const l of lines(section(text, 'Checks'))) {
      // a second command the plan names (`second: <cmd> → fail`) is a test failure, and so are the red tests of the touched files
      const m = l.match(/^(?:[-*] )?(?:(build|test): |second: |touched: ).* → fail/);
      if (m) keys.add(`check: ${m[1] || 'test'} failed`);
    }
  }
  parseRows(report).filter((r) => r.status === 'wrong' || r.status === 'missing').forEach((r) => keys.add(r.id));
  failingRules(report).forEach((r) => keys.add(`rule ${r.source} ${r.fl}`));
  silentLines(text).flatMap((s) => s.keys).forEach((k) => keys.add(k));
  let block = null; // an empty `Decisions:` / `Unrequested:` header: its indented items are the findings
  for (const raw of lines(report)) {
    const l = raw.replace(/^(?:[-*] )?/, '');
    if (/^\s/.test(raw) && block) {
      const item = raw.trim().replace(/^[-*] /, '');
      if (block === 'un') keys.add(`Unrequested: ${item}`);
      else if (/^Decision: /.test(item)) keys.add(item);
      continue;
    }
    block = /^Decisions?:\s*$/.test(l) ? 'dec' : /^Unrequested:\s*$/.test(l) ? 'un' : null;
    const dec = l.match(/^Decisions?: (Decision: .*)$/) || l.match(/^(Decision: .*)$/);
    if (dec) keys.add(dec[1].trim());
    const un = l.match(/^Unrequested: (.*)$/);
    if (un && !/^none\b/i.test(un[1].trim())) un[1].split(';').map((s) => s.trim()).filter(Boolean).forEach((s) => keys.add(`Unrequested: ${s}`));
  }
  // I-1, I-2: an open critical review item of the run's ## Sweep is a finding; suggestions are not
  for (const l of lines(section(text, 'Sweep'))) {
    const m = l.replace(/^(?:[-*] )?/, '').match(SWEEP_CRITICAL);
    if (m) keys.add(`review ${m[2]}`);
  }
  // I-3: a late row the run routed to Advisory (`Late: Task 3 (advisory), Row 5 (critical)`) is not a finding
  for (const l of lines(text)) {
    const m = l.replace(/^(?:[-*] )?/, '').match(/^Late: (.*)$/);
    if (m) for (const a of m[1].matchAll(/(?:^|,)\s*([^,]+?) \(advisory\)/g)) keys.delete(cleanId(a[1]));
  }
  // a run with backticked paths and one without give one key
  const acc = new Set([...accepted].map(acceptKey));
  const left = new Set([...keys].map((k) => k.replace(/`/g, '')).filter((k) => !acc.has(acceptKey(k))));
  if (judged(text) && /^(?:[-*] )?full run: .* → fail/.test(lines(section(text, 'Checks')).filter((l) => /^(?:[-*] )?full run: /.test(l)).at(-1) || '')) left.add(FULL_FAILED);
  return left;
}

// The one place where a key meets the accepted ones. An accepted `rule <source> <file:line>` covers that rule in the
// same file at any line: the judge names another line of the same file from run to run (the first `it(`, the
// describe, the block), so the line never takes part. Other keys match as they are.
const acceptKey = (k) => k.replace(/`/g, '').replace(/^(rule \S+ \S+?):\d+$/, '$1');

// A commit that only adds `Accepted unproven / violation / finding by …` (verify accept, Decide at the ceiling) records a
// decision, not a run.
const unaccepted = (t) => t.replace(/^Accepted (?:unproven|violation|finding) by .*\r?\n?/gm, '').trimEnd();
// A commit that only adds lines to ## Checks (`refs:`, `open:` — 609dc59) is the same run too: a new run changes the
// header (Date · Base · Verdict), ## Report, ## Verdict or the `cost:` ledger of ## Checks, which grows with each cycle.
// A stop run's Report is a fixed line, so all its Checks still count.
const runText = (t) => unaccepted(!judged(t) ? t : t.replace(/\r\n/g, '\n').replace(/^## Checks[^\n]*\n[\s\S]*?(?=^## |(?![\s\S]))/m,
  () => `${(section(t, 'Checks').match(/cost: verify\+fix \$\S+/) || [''])[0]}\n`));

// Runs of the task's verify.md, oldest first; `.accepted` = accepted violations from every commit (accept commits too).
function runs(cwd, plan) {
  const vpath = `${folderOf(plan.replace(/^(\.\/)+/, ''))}/verify.md`;
  const all = [...follow(cwd, vpath)].reverse().map(({ sha, date, path }) => ({ sha, date, text: showAt(cwd, sha, path) || '' }));
  // Design §10: an accepted row id covers only the runs up to its accept commit; a later run that judges the row
  // again makes it a finding again. Other keys (rule places, review, Unrequested, Decision) hold for every run.
  const accepted = new Set(all.flatMap((c) => [...parseAccepted(c.text)]).filter((k) => !ROW_ID.test(k)));
  const rowAccepts = all.flatMap((c, idx) => [...parseAccepted(c.text, { findingsOnly: true })].filter((k) => ROW_ID.test(k)).map((id) => ({ id, idx })));
  const out = [];
  all.forEach(({ sha, date, text }, idx) => {
    if (out.length && runText(out.at(-1).text) === runText(text)) return;
    const cost = section(text, 'Checks').match(/cost: verify\+fix \$(\d+(?:\.\d+)?)/);
    const acc = new Set([...accepted, ...rowAccepts.filter((a) => a.idx >= idx).map((a) => a.id)]);
    out.push({ sha, date, text, idx, verdict: (text.match(/Verdict:\s*(PASS-UNPROVEN|PASS|FAIL)/) || [])[1] || 'n/a',
      keys: findings(text, acc), cost: cost ? Number(cost[1]) : null, judged: judged(text) });
  });
  out.rowAccepts = rowAccepts;
  out.accepted = accepted;
  out.acceptedFindings = new Set(all.flatMap((c) => [...parseAccepted(c.text, { findingsOnly: true })]));
  return out;
}

// `accepted findings:` lists an accepted row id only while that row is carried as `accepted` in this run (`parked`),
// so Step 4 and fix, which skip the keys listed there, never skip a row the verifier judged again.
export function acceptedLine(cwd, plan, rs = runs(cwd, plan), parked = new Set()) {
  const by = new Map();
  for (const k of rs.accepted) {
    const m = !rs.acceptedFindings.has(k) && k.match(/^rule (\S+) (\S+)$/);
    if (m) by.set(m[1], [...(by.get(m[1]) || []), m[2]]);
  }
  return [`accepted violations: ${[...by].map(([s, fls]) => `rule ${tick(s)} — ${fls.map(tick).join('; ')}`).join('; ') || 'none'}`,
    `accepted findings: ${[...rs.acceptedFindings].filter((k) => !ROW_ID.test(k) || parked.has(k)).join('; ') || 'none'}`];
}

// --- The sweep (review + project rules + security once, L only): is it due ---

const SWEEP_CRITICAL = /^review (\d+) — critical — (\S+?)(?: — |\s*$)/;
const hasSweep = (text) => /^## Sweep\b/m.test(text || '') || /^(?:[-*] )?sweep: /m.test(section(text, 'Checks'));
const sweepHead = (text) => (lines(section(text, 'Sweep'))[0] || '').trim();

// I-1, I-6, I-8, I-10, I-11, I-12, I-14 — the rule of Design §1, step by step.
function sweepImpl(cwd, plan, { full = false } = {}, rs = runs(cwd, plan)) {
  plan = plan.replace(/^(\.\/)+/, '');
  const planText = read(cwd, plan);
  const level = (planText.match(/^Level:\s*(\w+)/m) || [])[1] || 'n/a';
  if (level !== 'L') return `sweep: n/a — level ${level}`;
  if (full) return 'sweep: due — --full';
  if (!rs.length) return 'sweep: due — first verify';
  // a plan verified before the sweep existed: its earliest run has neither ## Sweep nor a `sweep:` line in ## Checks
  if (!hasSweep(rs[0].text)) return 'sweep: n/a — runs before the sweep';
  const done = rs.filter((r) => /^Sweep: done\b/.test(sweepHead(r.text))).at(-1);
  if (!done) return `sweep: due — not done yet (${sweepHead(rs.at(-1).text) || 'no record'})`;
  const sha = done.sha.slice(0, 7);
  const before = taskBlocks(showAt(cwd, done.sha, plan) || '');
  const added = [...taskBlocks(planText).keys()].filter((n) => !before.has(n));
  if (!added.length) return `sweep: done in ${sha}`;
  const fm = taskFilesOfPlan(planText);
  const fs = [...new Set(added.flatMap((n) => fm[n] || []))];
  return `sweep: due — tasks added since ${sha}: ${added.map((n) => `Task ${n}`).join(', ')} — files: ${fs.join(', ') || 'none'}`;
}

// I-3, I-4 (verify-loop-stall): a late non-critical row goes to Advisory, before the first PASS too; --full turns it off.
function lateRule(rs, full) {
  if (full) return 'late rule: off — --full';
  const p = rs.find((r) => r.judged && /^PASS/.test(r.verdict));
  return p ? `late rule: on — first PASS in ${p.sha.slice(0, 7)}` : 'late rule: on — no PASS yet';
}

// I-7: the ceiling — 3+ judged FAIL runs, the last judged run is a FAIL with open findings, and neither the plan (tasks,
// rows, Done means, I-n, header) nor --full changed anything since. Build-failed runs and accept commits are not runs.
function ceilingImpl(cwd, plan, { full = false } = {}, rs = runs(cwd, plan)) {
  plan = plan.replace(/^(\.\/)+/, '');
  const judgedRuns = rs.filter((r) => r.judged);
  // a run the judge left without open findings and only the full run failed is not a round with the judge
  const onlyFull = (r) => r.keys.size === 1 && r.keys.has(FULL_FAILED) && !gateFails(r.text).length;
  const f = judgedRuns.filter((r) => r.verdict === 'FAIL' && !onlyFull(r)).length;
  const last = judgedRuns.at(-1);
  // failed gates anywhere in the run's text (## Sweep included) count once each
  const open = last ? last.keys.size + gateFails(last.text).length : 0;
  let reached = !full && f >= 3 && last?.verdict === 'FAIL' && open > 0 && !onlyFull(last);
  if (reached) {
    const [planText, ip] = [read(cwd, plan), intentPath(cwd, plan)];
    const prevPlan = showAt(cwd, last.sha, plan);
    if (planEdits(prevPlan, planText, showAt(cwd, last.sha, ip), read(cwd, ip)).judge.size || header(prevPlan) !== header(planText)) reached = false;
  }
  return { reached, f, last: last?.sha.slice(0, 7), open };
}

// A FAIL that rests only on unaccepted Rules gate lines: no wrong / missing / Decision / Unrequested / check finding,
// no Settings, Architecture or Security gate failure.
const rulesOnly = (r) => r.verdict === 'FAIL' && r.keys.size > 0 && [...r.keys].every((k) => k.startsWith('rule '))
  && !gateFails(r.text).length;

// I-1 (verify-loop-stall): two judged FAIL runs that do not converge stop like the ceiling; cause and the rules menu come first (I-14).
function stallImpl(cwd, plan, { full = false } = {}, rs = runs(cwd, plan)) {
  plan = plan.replace(/^(\.\/)+/, '');
  const judgedRuns = rs.filter((r) => r.judged);
  const onlyFull = (r) => r.keys.size === 1 && r.keys.has(FULL_FAILED) && !gateFails(r.text).length;
  const f = judgedRuns.filter((r) => r.verdict === 'FAIL' && !onlyFull(r)).length;
  const last = rs.at(-1);
  const open = last ? last.keys.size + gateFails(last.text).length : 0;
  const p = rs.at(-2);
  let reached = !full && f >= 2 && !!last?.judged && last.verdict === 'FAIL' && open > 0 && !onlyFull(last)
    && !converging(rs) && !causes(section(last.text, 'Report'), last.keys) && !(p && rulesOnly(p) && rulesOnly(last));
  if (reached) {
    const [planText, ip] = [read(cwd, plan), intentPath(cwd, plan)];
    const prevPlan = showAt(cwd, last.sha, plan);
    if (planEdits(prevPlan, planText, showAt(cwd, last.sha, ip), read(cwd, ip)).judge.size || header(prevPlan) !== header(planText)) reached = false;
  }
  return { reached, f, last: last?.sha.slice(0, 7), open };
}

// one trend formula for the `trend:` line and the stall: the open findings of the last run are fewer than the run before
// it and all of them were open there (a run without the judge keeps what was open, as in story())
function converging(rs) {
  const eff = [];
  rs.forEach((r, i) => eff.push(r.judged || !i ? new Set(r.keys) : new Set([...r.keys, ...eff[i - 1]])));
  const [p, c] = eff.slice(-2);
  return !!(p && c && rs.length > 1 && c.size < p.size && [...c].every((k) => p.has(k)));
}

function story(cwd, plan) {
  const rs = runs(cwd, plan);
  if (!rs.length) return { rs, out: [] };
  const out = [`history: ${rs.length} runs · FAIL ${rs.filter((r) => r.verdict === 'FAIL').length}`];
  rs.forEach((r, i) => {
    const p = rs[i - 1];
    if (!r.judged && p) p.keys.forEach((k) => r.keys.add(k)); // nothing was judged: what was open stays open
    r.open = r.keys.size;
    r.new = [...r.keys].filter((k) => !p?.keys.has(k)).length;
    r.closed = p ? [...p.keys].filter((k) => !r.keys.has(k)).length : 0;
    const cost = p && p.cost !== null && r.cost !== null && r.cost >= p.cost ? `$${(r.cost - p.cost).toFixed(2)}` : 'n/a';
    const watch = lateWatch(r.text);
    const late = parseRows(section(r.text, 'Report')).filter((x) => (x.status === 'wrong' || x.status === 'missing') && watch.includes(x.id)).length;
    out.push(`run ${i + 1} · ${r.date} · ${r.verdict} · open ${r.open} · new ${r.new} · closed ${r.closed} · cycle cost ${cost}${late ? ` · late ${late}` : ''}`);
  });
  return { rs, out };
}

const historyImpl = (cwd, plan) => story(cwd, plan).out;

// --history: after the current run is committed — its trend line, worked out here and not by the model.
function trendImpl(cwd, plan) {
  const { rs, out } = story(cwd, plan);
  const [p, c] = rs.slice(-2);
  // this run is committed: the ceiling (third judged FAIL) is checked first and replaces the rules menu
  const ceil = ceiling(cwd, plan, {}, rs);
  const st = stallImpl(cwd, plan, {}, rs);
  const menu = ceil.reached ? [`ceiling: reached — ${ceil.f} judged FAIL runs`] : p && c && rulesOnly(p) && rulesOnly(c) ? ['rules menu: on this FAIL']
    : st.reached ? [`stall: reached — ${st.f} judged FAIL runs, not converging`] : [];
  // the last run, also the only one (the first FAIL): a judged FAIL whose open rows blame the plan or the intent
  const last = rs.at(-1);
  const cause = last && last.judged && last.verdict === 'FAIL' ? causes(section(last.text, 'Report'), last.keys) : '';
  return [...out, ...menu,`trend: ${converging(rs) ? 'converging' : 'not converging'}`, ...(cause ? [cause] : [])];
}

// the build / test / lint lines of one call, the line about variables before them and the notes after them
function runChecks(cwd, plan, base, files) {
  const settings = lines(read(cwd, plan)).find((l) => l.startsWith('Settings:')) || '';
  const d = detect(cwd, files);
  const started = Date.now();
  const stub = stubs(cwd);
  const c = checks(cwd, plan, base, stub);
  const checkLines = [c.once('build', d.build),
    NO_TESTS.test(settings) ? 'test: not run (Settings tests — no)' : c.once('test', d.test),
    c.once('lint', d.lint)];
  c.save();
  if (/ → unproven /.test(checkLines[1])) checkLines.push('cap: PASS-UNPROVEN — the full run is red for a reason outside this task');
  const env = stub.names.length ? `env: placeholders for ${stub.names.join(', ')} (not set here; values stay on this machine)` : 'env: nothing missing';
  return { env, checkLines, after: [...c.notes, ...testLog(cwd, checkLines[1], started)] };
}

// --- One full run per task (full-run.mjs): the touched tests before the judge, the full run after him ---

const envLine = (stub) => (stub.names.length ? `env: placeholders for ${stub.names.join(', ')} (not set here; values stay on this machine)` : 'env: nothing missing');
const times = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const unproven = (n, sha, cause) => `unproven (${times(n, 'red test')}, all red in base ${sha.slice(0, 7)} with the same error; cause: ${cause})`;

// the tests of the touched files and what the recorded runs say about them → { tests, alone, waits, shas, state, missing, red, never, lines, cap }
// alone: the tests a runner takes by their path; waits: the others, which only the full run can settle
function touchedNow(cwd, plan, base, files, runs) {
  const shas = [base, proofBase(cwd, base)];
  const before = redBefore(cwd, plan, shas);
  const { tests, without } = touchedTests(cwd, files.filter((f) => !f.startsWith(`${folderOf(plan)}/`)), before);
  const waits = notAlone(tests), alone = tests.filter((t) => !waits.includes(t));
  const s = touchedState(runs, alone, shas);
  if (waits.length && /^(pass|unproven)$/.test(s.state)) s.state = 'not run'; // green is not said of what did not run
  const ticks = (fs) => fs.map(tick).join(', ');
  const tried = s.missing.filter((t) => !s.never.includes(t));
  const result = s.state === 'unproven' ? unproven(s.proofs.reduce((n, p) => n + p.tests, 0), s.proofs[0].sha, [...new Set(s.proofs.map((p) => p.cause))].join('; '))
    : s.state !== 'not run' ? s.state
    : `not run (${[s.never.length ? `no run on this code: ${ticks(s.never)}` : '', tried.length ? `${s.why.join('; ')}: ${ticks(tried)}` : '',
      waits.length ? `cannot be run separately, they wait for the full run: ${ticks(waits)}` : ''].filter(Boolean).join('; ')})`;
  return { tests, alone, waits, shas, ...s, lines: [tests.length ? `touched: ${times(tests.length, 'test file')} → ${result} — ${ticks(tests)}${before.length ? `; red before: ${ticks(before)}` : ''}` : 'touched: none',
    `no tests found for: ${ticks(without) || 'none'}`], cap: s.state === 'unproven' ? ['cap: PASS-UNPROVEN — the touched tests are red for a reason outside this task'] : [] };
}

// Step 1: build, lint and the recorded runs of the touched tests; no test is started
function stepOne(cwd, plan, base, files, parts) {
  const d = detect(cwd, files);
  const stub = stubs(cwd);
  const c = checks(cwd, plan, base, stub);
  const [build, lint] = [c.once('build', d.build), c.once('lint', d.lint)];
  c.save();
  const t = touchedNow(cwd, plan, base, files, c.rec.runs);
  const bad = parts.find((p) => p.bad);
  const test = !bad && !parts[0].argv ? 'test: not run (no test config)'
    : `test: ${shownCmd(parts)} → later (full run — once: after the judge${bad ? `; unreadable part: ${bad.bad}` : ''})`;
  const red = [/ → fail/.test(build.split('\n')[0]) ? 'build' : '', t.state === 'fail' ? 'touched tests' : ''].filter(Boolean);
  return { env: envLine(stub), checkLines: [build, test, ...t.lines, `full runs of this task: ${loadFull(cwd, plan).runs.length}`, lint, ...t.cap], after: c.notes,
    stop: red.length ? `${red.join(', ')} failed` : t.state === 'not run' && t.never.length ? 'touched tests not run' : null, open: [...t.missing, ...t.red, ...t.waits] };
}

// --touched: the command runs when it names only files of the list; its result is recorded for each file it names
function touchedImpl(cwd, plan, given, { sub, command }) {
  plan = plan.replace(/^(\.\/)+/, '');
  if (!oneRun(cwd, settingsOf(cwd, plan))) return 'touched: not run (the key `full run — once` is not in force for this plan — use --tests)';
  const { base } = findBase(cwd, plan, given);
  const { files } = taskFiles(cwd, base, plan);
  const started = Date.now();
  const stub = stubs(cwd);
  const c = checks(cwd, plan, base, stub);
  const { alone: tests, lines: nothing } = touchedNow(cwd, plan, base, files, c.rec.runs);
  if (!tests.length) return nothing.join('\n');
  const no = refusal(cwd, command, sub, tests);
  if (no) return [`touched: ${named(sub, command.join(' '))} → not run (${no})`, ...nothing].join('\n');
  c.started();
  const r = check(join(cwd, sub), 'touched', command, stub.env);
  if (r.result === 'fail') c.unset(r.text);
  // neither green nor red: a file the runner takes for no test of its own (a helper, left out by the settings)
  if (r.result && ranNothing(r.text) && !failures(r.text).length) { const why = 'the runner found no tests in the named files'; Object.assign(r, { result: null, why, line: r.line.replace(/→ (pass|fail)/, `→ not run (${why})`) }); }
  c.keep(touchedId(sub, command), { result: r.result || 'not run', sub, files: covers(command, sub, tests).covered, ...(r.result ? {} : { why: r.why }),
    ...(r.result === 'fail' ? redOf(flat(r.text, cwd, sub)) : {}), ...(r.cut ? { more: 'not finished' } : {}) });
  c.save();
  const t = touchedNow(cwd, plan, base, files, c.rec.runs);
  return [envLine(stub), sub === '.' ? r.line : r.line.replace('touched: ', `touched: ${sub}: `), ...t.lines, ...t.cap, ...c.notes, ...runLogs(cwd, 'touched', started)].join('\n');
}

// The one full run: a recorded run on this code, else a new one → its lines
function fullRun(cwd, plan, base, files, parts, stub, c) {
  const total = (more = '') => `full runs of this task: ${loadFull(cwd, plan).runs.length}${more}`;
  const bad = parts.find((p) => p.bad);
  if (bad) return [`full run: ${shownCmd(parts)} → not run (unreadable part: ${bad.bad})`, total()];
  if (!parts[0].argv) return ['full run: not run (no test config)', total()];
  const head = `full run: ${shownCmd(parts)} →`;
  const now = moment(cwd, plan, parts, stub.needed);
  const shas = [base, proofBase(cwd, base)];
  const of = (r) => `full run of ${r.sha.slice(0, 7)}, ${stamp(r.at)}`;
  const done = counted(cwd, plan, now, shas);
  if (done) {
    const other = envsDiffer(done, now);
    const env = other.length ? `; other .env files here: ${other.map(tick).join(', ')}` : '';
    const p = done.result === 'fail' && provenRun(done, shas);
    return p ? [`${head} ${unproven(p.tests, p.sha, p.cause)}`, `    counted: ${of(done)} — same code${env}`, total(), CAP]
      : [`${head} pass (counted: ${of(done)} — same code${env})`, total()];
  }
  const stampNow = { at: new Date().toISOString(), sha: headOf(cwd), key: now.key, node: now.node, vars: now.vars, envs: now.envs, cmd: now.cmd };
  const again = wasRed(cwd, plan, now);
  let logs = 0;
  c.started();
  const ran = parts.map(({ sub, argv }) => {
    const r = check(join(cwd, sub), 'test', argv, stub.env, logs);
    logs += r.used || 0;
    const red = r.result === 'fail' ? redOf(flat(r.text, cwd, sub)) : { red: [], more: '' };
    if (r.result === 'fail') c.unset(r.text);
    return { ...r, part: { sub, argv, result: r.result || 'not run', red: red.red, more: !r.result || r.cut ? 'not finished' : red.more } };
  });
  const open = ran.filter((r) => !r.result);
  const result = ran.some((r) => r.result === 'fail') ? 'fail' : open.length ? 'not run' : 'pass';
  if (result === 'pass') fit(cwd, stub.names);
  const red = ran.flatMap(({ part: p }) => p.red.map((x) => ({ name: p.sub === '.' ? x.name : `${p.sub}/${x.name}`, error: x.error, file: fileOf(cwd, p.sub, x.name) })));
  const why = now.loose.length ? `untracked source ${now.loose.slice(0, 5).map(tick).join(', ')}` : treeKey(cwd, plan).key !== now.key ? 'files changed while the tests ran' : '';
  if (!why && ran.some((r) => r.started)) {
    const rec = loadFull(cwd, plan);
    rec.runs.push({ ...stampNow, result, red, more: ran.filter((r) => r.part.more).map((r) => `${r.part.sub}: ${r.part.more}`).join('; '), main: mainPoint(cwd), parts: ran.map((r) => r.part) });
    saveFull(cwd, plan, rec);
  }
  const about = [why && `not recorded: ${why}`, again && 'run anew: an earlier full run on this code was red'].filter(Boolean).join('; ');
  const reason = open.map((r) => named(r.part.sub, r.why)).join('; ');
  return [`${head} ${result === 'not run' ? `not run (${reason})${about ? ` — ${about}` : ''}` : `${result}${about ? ` (${about})` : ''}`}${parts.length === 1 ? ran[0].tail
    : ran.map((r) => `\n    ${r.part.sub}: ${r.part.argv.join(' ')} → ${r.result || `not run (${r.why})`}${r.result === 'pass' ? '' : r.tail}`).join('')}`, total(why ? ' (and this one, not recorded)' : '')];
}
const CAP = 'cap: PASS-UNPROVEN — the full run is red for a reason outside this task';

function fullRunOnly(cwd, plan, base, files, parts) {
  const d = detect(cwd, files);
  const started = Date.now();
  const stub = stubs(cwd);
  const c = checks(cwd, plan, base, stub);
  const build = c.once('build', d.build);
  const full = fullRun(cwd, plan, base, files, parts, stub, c);
  const lint = c.once('lint', d.lint);
  c.save();
  return [envLine(stub), build, ...full, lint, ...c.notes, ...runLogs(cwd, 'test', started)].join('\n');
}

function testsOnlyImpl(cwd, plan, given) {
  const { base } = findBase(cwd, plan, given);
  const parts = oneRun(cwd, settingsOf(cwd, plan));
  if (parts) { plan = plan.replace(/^(\.\/)+/, ''); return fullRunOnly(cwd, plan, base, taskFiles(cwd, base, plan).files, parts); }
  const { env, checkLines, after } = runChecks(cwd, plan, base, taskFiles(cwd, base, plan.replace(/^(\.\/)+/, '')).files);
  return [env, ...checkLines, ...after].join('\n');
}

function collectImpl(cwd, plan, given, { full = false } = {}) {
  const { base, rule } = findBase(cwd, plan, given);
  const { commits, files, dirty } = taskFiles(cwd, base, plan.replace(/^(\.\/)+/, ''));
  const out = [`base: ${base.slice(0, 7)} — ${rule}`, `commits: ${commits.filter((c) => !c.merge).length}`];
  for (const c of commits) out.push(`  ${c.merge ? 'merge (files not counted): ' : ''}${c.sha.slice(0, 7)} ${c.subject}`);
  out.push(`files: ${files.length}${dirty.length ? ` (${dirty.length} uncommitted)` : ''}`, ...files.map((f) => `  ${tick(f)}`));
  const parts = oneRun(cwd, settingsOf(cwd, plan)); // `full run — once`: the full run comes after the judge
  const { env, checkLines, after, stop, open = [] } = parts ? stepOne(cwd, plan.replace(/^(\.\/)+/, ''), base, files, parts) : runChecks(cwd, plan, base, files);
  out.push(env, ...checkLines, 'imports: not run (the verifier reads the diff)', ...after);
  out.push(...architecture(cwd, files));
  // a failed build or test stops the run: nothing is judged on code that does not build or pass its tests
  const failed = checkLines.filter((l) => /^(build|test): .* → fail/.test(l.split('\n')[0])).map((l) => l.split(':')[0]);
  // I-10: the sweep is not run on a failed build or test, and stays due
  if (stop || failed.length) out.push(`verifier: not called — ${stop || `${failed.join(', ')} failed`}`, MARKER, sweep(cwd, plan, { full }));
  else out.push(...delta(cwd, plan, base, { full, checks: checkLines, files, once: !!parts, open }));
  out.push(...history(cwd, plan));
  return out.join('\n');
}

// each operation of the top level asks `git rev-parse HEAD` once (perOperation/headOf above)
export const delta = (cwd, ...a) => perOperation(cwd, () => deltaImpl(cwd, ...a));
export const sweep = (cwd, ...a) => perOperation(cwd, () => sweepImpl(cwd, ...a));
export const ceiling = (cwd, ...a) => perOperation(cwd, () => ceilingImpl(cwd, ...a));
export const stall = (cwd, ...a) => perOperation(cwd, () => stallImpl(cwd, ...a));
export const history = (cwd, ...a) => perOperation(cwd, () => historyImpl(cwd, ...a));
export const trend = (cwd, ...a) => perOperation(cwd, () => trendImpl(cwd, ...a));
export const collect = (cwd, ...a) => perOperation(cwd, () => collectImpl(cwd, ...a));
const testsOnly = (cwd, ...a) => perOperation(cwd, () => testsOnlyImpl(cwd, ...a));
const touched = (cwd, ...a) => perOperation(cwd, () => touchedImpl(cwd, ...a));

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  let args = process.argv.slice(2);
  // --touched: the words after `--` are the command, not arguments of this script
  const cutAt = args.indexOf('--'), narrow = args.slice(0, cutAt < 0 ? args.length : cutAt).includes('--touched');
  const command = narrow && cutAt >= 0 ? args.slice(cutAt + 1) : [];
  let sub = '.';
  if (narrow) {
    args = args.slice(0, cutAt < 0 ? args.length : cutAt).filter((a) => a !== '--touched');
    const i = args.indexOf('--in');
    if (i >= 0) sub = (args.splice(i, 2)[1] || '').replace(/\\/g, '/').replace(/^(\.\/)+(?=.)|\/+$/g, '');
    if (!command.length || args.some((a) => a.startsWith('--')) || !args.length || !sub || /^(\/|[A-Za-z]:|(.*\/)?\.\.(\/|$))/.test(sub) || !existsSync(sub)) {
      console.error('usage: node collect.mjs <plan path> [base ref] --touched [--in <folder>] -- <test command that names the files of the `touched:` line>');
      process.exit(2);
    }
  }
  const flags = new Set(args.filter((a) => a.startsWith('--')));
  const [plan, given] = args.filter((a) => !a.startsWith('--'));
  if (!plan || [...flags].some((f) => !['--full', '--history', '--strict', '--base', '--tests', '--form'].includes(f))) {
    console.error('usage: node collect.mjs <plan path> [base ref] [--full | --tests | --base] | <plan path> --history | <plan path> --form');
    process.exit(2);
  }
  try {
    const [cwd, p] = [process.cwd(), plan.replace(/\\/g, '/')];
    if (flags.has('--form')) { // the form of a draft plan, no model; writes nothing
      const f = /^([A-Za-z]:|\/)/.test(p) ? relative(cwd, resolve(p)).replace(/\\/g, '/') : p;
      if (!has(cwd, f)) throw new Error(`plan not found: ${p}`);
      const plan = read(cwd, f), status = (plan.match(/^Level:.*?\bStatus:\s*([^\s·]+)/m) || [])[1];
      if (status && status !== 'draft') console.log(`plan form: skipped — Status: ${status}, not draft`);
      else { const ip = intentPath(cwd, f); console.log(planForm(plan, has(cwd, ip) ? read(cwd, ip) : null, ip).join('\n')); }
    }
    else if (flags.has('--base')) { const b = findBase(cwd, p, given); console.log(`base: ${b.base} — ${b.rule}`); }
    else if (narrow) console.log(touched(cwd, p, given, { sub, command }));
    else if (flags.has('--history')) console.log(trend(cwd, p).join('\n'));
    else console.log(flags.has('--tests') ? testsOnly(cwd, p, given) : collect(cwd, p, given, { full: flags.has('--full') }));
  }
  catch (e) { console.log(`error: ${e.message}`); process.exit(1); }
}
