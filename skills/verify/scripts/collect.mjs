#!/usr/bin/env node
// Sattva verify — the mechanical steps in one call: the diff base, this task's commits and files, and the
// build / test / lint checks of references/CHECKS.md, which rows of the last verify carry over, and the run history.
// No model spends tokens on them.
// Usage (from the repo root): node collect.mjs <plan path> [base ref] [--full] | node collect.mjs <plan path> --history
//   node collect.mjs <plan path> [base ref] --base   → one line `base: <full sha> — <rule>` (what /sattva:security audits; no checks run)
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { acquire } from './test-lock.mjs';
import { killTree, readTags } from './run-tree.mjs';

const TIMEOUT_MS = Number(process.env.SATTVA_CHECK_TIMEOUT_MS) || 600_000;

// Every call whose output is read goes through here: above maxBuffer (1 MB by default) Node kills the process.
const MAX_OUTPUT_MB = Number(process.env.SATTVA_CHECK_MAX_OUTPUT_MB) || 256;
const exec = (cwd, file, args, opts) => spawnSync(file, args, { cwd, encoding: 'utf8', maxBuffer: MAX_OUTPUT_MB * 1024 * 1024, ...opts });

// A build / test / lint check runs through run-tree.mjs, so no process of it outlives the check and the test lock is not
// released while a test run still lives. The wrapper reports how the check ended (timeout, signal, start error); it is
// turned back into what spawnSync would have given, so notRunReason() alone names the reason (note 2026-12-10). When the
// wrapper itself is killed (output over the limit, its own outer limit), the check's tree is ended here, by its PID.
const RUN_TREE = join(dirname(fileURLToPath(import.meta.url)), 'run-tree.mjs');
function execTree(cwd, file, args, { timeout, shell, env }) {
  const r = exec(cwd, process.execPath, [RUN_TREE, String(timeout), file, ...args], {
    env: { ...(env || process.env), ...(shell ? { SATTVA_TREE_SHELL: '1' } : {}) }, timeout: timeout + 15_000 });
  const { pid, outcome, stderr } = readTags(r.stderr || '');
  if (r.error || r.signal) killTree(pid);
  return { ...r, stderr, ...outcome };
}

// Why a command gave no result of its own, or null when it ran to the end (with any exit code).
export function notRunReason(r, cmd) {
  const e = r.error?.code;
  if (e === 'ETIMEDOUT') return `timeout after ${TIMEOUT_MS / 1000} s — raise SATTVA_CHECK_TIMEOUT_MS`;
  if (e === 'ENOBUFS') return `output over ${MAX_OUTPUT_MB} MB`;
  if (e === 'ENOENT') return `${cmd} not found`;
  if (e === 'E2BIG' || e === 'ENAMETOOLONG') return 'command line too long';
  if (r.error) return `could not start: ${e || r.error.message}`;
  return r.signal ? `killed by ${r.signal}` : null;
}

// a git call whose non-zero exit is an answer, not an error (a file missing in a commit, "not an ancestor"); a git that
// did not run to the end gave no answer, so that is an error
function gitTry(cwd, ...args) {
  const r = exec(cwd, 'git', ['-c', 'core.quotePath=false', ...args]);
  const why = notRunReason(r, 'git');
  if (why) throw new Error(`git ${args.join(' ')}: ${why}`);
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
  if (fork && fork !== git(cwd, 'rev-parse', 'HEAD') && gitTry(cwd, 'merge-base', '--is-ancestor', p, fork).status === 0)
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
  : spawnSync(process.platform === 'win32' ? 'where' : 'sh', process.platform === 'win32' ? [cmd] : ['-c', `command -v ${cmd}`], { stdio: 'ignore' }).status === 0;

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

export function run(cwd, kind, argv) {
  if (!argv) return `${kind}: not run (no ${kind} config)`;
  if (typeof argv === 'string') return `${kind}: not run (${argv})`;
  const isFile = (a, i) => i > 0 && /\.\w+$/.test(a) && has(cwd, a);
  const shown = argv.map((a, i) => (isFile(a, i) ? code(a) : a)).join(' ') + (kind === 'test' && argv.join(' ') === 'npm run test:fast' ? ' (fast set)' : '');
  const notRun = (why) => `${kind}: ${shown} → not run (${why})`;
  if (!toolExists(cwd, argv[0])) return notRun(`${argv[0]} not found`);
  // one test run per machine (test-lock.mjs). Inside `node --test` collect runs on temporary repositories: no queue there.
  const lock = kind !== 'test' ? null : process.env.NODE_TEST_CONTEXT ? { ok: true, release() {}, nested: true } : acquire({});
  if (lock && !lock.ok) return notRun(`busy — pid ${lock.pid}, since ${lock.since}`);
  // the project's own `npm run test:fast` goes through test-lock.mjs too: tell it that this process holds the lock
  const env = lock && !lock.nested ? { env: { ...process.env, SATTVA_TEST_LOCK_HELD: String(process.pid) } } : {};
  // Windows needs the shell for npm/npx (.cmd); pass one quoted string so arguments are not concatenated raw
  const q = (a) => (/[\s"&|<>^]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a);
  const deadline = Date.now() + TIMEOUT_MS; // one limit for the whole check, not for each portion; the wait for the lock is not in it
  const passed = [], failed = [];
  try {
  for (const part of portions(argv, isFile)) {
    const timeout = Math.max(1, deadline - Date.now());
    const r = process.platform === 'win32'
      // cmd.exe cannot launch ./vendor/bin/x: use backslashes in the command path
      ? execTree(cwd, [part[0].replace(/\//g, '\\'), ...part.slice(1)].map(q).join(' '), [], { timeout, shell: true, ...env })
      : execTree(cwd, part[0], part.slice(1), { timeout, ...env });
    const out = lines(`${r.stdout || ''}\n${r.stderr || ''}`);
    const why = notRunReason(r, argv[0])
      // a missing tool is caught by toolExists; only `npx --no-install` with a package that is not installed gets here
      ?? (r.status !== 0 && argv[0] === 'npx' && out.some((l) => /could not determine executable|npm error canceled/i.test(l)) && out.length < 8
        ? code(out[out.length - 1]) : null);
    if (why && !failed.length) return notRun(why);
    if (why) { failed.push([`the rest: not run (${why})`]); break; }
    if (r.status === 0) passed.push(...lines(r.stdout || '').slice(-8)); else failed.push(out);
  }
  } finally { lock?.release(); }
  // pass: the end of stdout (where runners print their counts); fail: the end of everything, ~20 lines (CHECKS.md),
  // shared by the failed portions
  const tail = (failed.length ? failed.flatMap((o) => o.slice(-Math.max(2, Math.ceil(20 / failed.length)))) : passed.slice(-8))
    .map((l) => `    ${code(l)}`).join('\n');
  return `${kind}: ${shown} → ${failed.length ? 'fail' : 'pass'}${tail ? `\n${tail}` : ''}`;
}

// Fingerprint of everything a check can depend on: tracked and untracked files and uncommitted changes, without this
// task's folder and docs/**/*.md — verify.md, ticks and notes change between runs and no build or test reads them.
// ponytail: a test that reads docs/*.md gets a stale pass; the line says `reused`, and any code change drops it.
function codeKey(cwd, plan) {
  const skip = [`:(exclude)${dirname(plan).replace(/\\/g, '/')}`, ':(exclude,glob)docs/**/*.md'];
  return createHash('sha1')
    .update(git(cwd, 'ls-files', '-s', '--', '.', ...skip))
    .update(git(cwd, 'diff', 'HEAD', '--', '.', ...skip))
    .update(git(cwd, 'ls-files', '-o', '--exclude-standard', '--', '.', ...skip))
    .digest('hex');
}

// A pass on the same code is not run again. Only passes are kept: a failure or a timeout is always measured afresh.
function checks(cwd, plan) {
  const file = join(cwd, git(cwd, 'rev-parse', '--git-path', 'sattva-checks.json'));
  const key = codeKey(cwd, plan);
  let seen = {};
  try { seen = JSON.parse(readFileSync(file, 'utf8')); } catch { /* first run */ }
  const known = seen.key === key ? seen.passes : {};
  const passes = {};
  const once = (kind, argv) => {
    const id = `${kind}:${JSON.stringify(argv)}`;
    if (known[id]) { passes[id] = known[id]; return known[id].replace(/ → pass/, ' → pass (reused: code unchanged since that run)'); }
    const line = run(cwd, kind, argv);
    if (/ → pass/.test(line.split('\n')[0])) passes[id] = line;
    return line;
  };
  return { once, save: () => { try { writeFileSync(file, JSON.stringify({ key, passes })); } catch { /* the cache is optional */ } } };
}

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
  const head = gitTry(cwd, 'rev-parse', 'HEAD').stdout.trim(); // a later commit makes a new history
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
const showAt = (cwd, rev, path) => { const r = gitTry(cwd, 'show', `${rev}:${pathAt(cwd, rev, path)}`); return r.status === 0 ? r.stdout : null; };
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
const ROW_ID = /^(Task \d+|Done means\b.*|Row\b.*|I-\d+)$/;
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
const mentions = (evidence, files) => tokens(evidence).some((t) => files.some((f) => f === t || f.endsWith(`/${t}`) || f.endsWith(`.${t}`) || t.endsWith(`/${f}`)));
// A task's `files:` entry owns a changed file: the same path, a folder above it, its short name, or a glob (`*`, `**`, `?`).
const globRe = (g) => new RegExp(`^${g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\//g, '\0').replace(/\*\*/g, '\x01')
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

function fullReason(cwd, plan, base, prev, prevText, full) {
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
  if (!b || !base.startsWith(b)) return 'base moved';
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
// `I-n` lines of an intent (`- I-n …` or `I-n …`, struck `~~I-n …~~`) with indented continuation lines.
function intentLines(text) {
  const out = new Map();
  let cur = null;
  for (const l of (text || '').replace(/\r\n/g, '\n').split('\n')) {
    const m = l.match(/^(?:- )?(~~)?I-(\d+)\b/);
    if (m) { cur = `I-${m[2]}`; out.set(cur, { struck: !!m[1], text: [l.trimEnd()] }); continue; }
    if (cur && /^\s+\S/.test(l)) out.get(cur).text.push(l.trimEnd());
    else cur = null;
  }
  return out;
}
// Own `I-n` of a Source: segments split on `;`; a segment `<path> — I-3` cites another file's intent and does not count.
const ownIds = (source) => (source || '').split(';').filter((s) => !/^\s*`?[^\s`]*[/.][^\s`]*`?\s+—\s/.test(s))
  .flatMap((s) => s.match(/I-\d+/g) || []);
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
export function delta(cwd, plan, base, opts = {}) {
  const out = deltaLines(cwd, plan, base, opts);
  const at = out.indexOf(MARKER);
  const sec = at < 0 ? null : securityLine(cwd, plan, runs(cwd, plan));
  if (sec) out.splice(at + 1, 0, sec);
  return out;
}

function deltaLines(cwd, plan, base, { full = false, checks = [], files = [] } = {}) {
  plan = plan.replace(/^(\.\/)+/, '');
  const vpath = `${folderOf(plan)}/verify.md`;
  const rs = runs(cwd, plan);
  const record = (parked) => [...acceptedLine(cwd, plan, rs, parked), lateRule(rs, full)];
  const sweepLine = () => sweep(cwd, plan, { full }, rs);
  // I-7: the third judged FAIL with open findings and no plan edit since — the verifier is not called
  const ceil = ceiling(cwd, plan, { full }, rs);
  if (ceil.reached) return [`verifier: not called — ceiling: ${ceil.f} judged FAIL runs, last ${ceil.last}; open: ${ceil.open}`,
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
  const reason = prev ? fullReason(cwd, plan, base, prev, prevText, full) : 'first verify';
  const scope = rulesChanged.length ? `rules scope: all task files — rule files changed: ${rulesChanged.map(tick).join(', ')}`
    : reason ? 'rules scope: all task files'
    : `rules scope: files changed since ${prev.slice(0, 7)} + files on the last run's failing rule lines: ${
      [...new Set(failingRules(section(prevText, 'Report')).map((r) => r.fl.replace(/:\d+$/, '')))].map(tick).join(', ') || 'none'}`;
  const planText = read(cwd, plan);
  const refs = `release refs: ${releaseRefs(planText).join('; ') || 'none'}`;
  const ip = intentPath(cwd, plan);
  const intentText = read(cwd, ip);
  const left = prev ? [] : leftThePlan(planText, intentText);
  if (!prev) return [`delta: full — ${reason}`, 'judge: all rows (full run)', scope, refs, `left the plan: ${left.join(', ') || 'none'}`,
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
  const notRun = checks.some((l) => /^(build|test): .* → not run/.test(l));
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
    if (reason || (r.status !== 'ok' && !waits) || touched || edits.judge.has(r.id) || (notRun && TESTY.test(r.evidence))
      || mentions(r.evidence, wrongFiles) || ownsAny(r.id, wrongFiles)) judge.push(r.id);
    else carried.push(r);
  }
  for (const id of edits.judge.keys()) if (!judge.includes(id)) judge.push(id);
  const edited = `edited: ${[...edits.judge].map(([id, why]) => `${id} (${why})`).join(', ') || 'none'}`;
  const late = () => `late watch: ${judge.filter((id) => quiet.has(id)).join(', ') || 'none'}`;
  if (reason) return [`delta: full — ${reason}`, 'judge: all rows (full run)', scope, refs, `left the plan: ${left.join(', ') || 'none'}`,
    'carried ids: none', MARKER, edited, late(), ...record(), 'waiting: none', sweepLine()];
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
  const stop = !judge.length && counted === 0;
  return [
    ...(stop ? [`verifier: not called — nothing to judge since ${sha}; waiting for you: ${waiting}`] : []),
    `delta: since ${sha} — ${counted} files changed since the last verify${byMerge ? `; ${byMerge} more came in by merge (not counted)` : ''}`,
    `judge: ${judge.join(', ') || 'none'}`,
    scope,
    refs,
    `left the plan: ${left.join(', ') || 'none'}`,
    `carried ids: ${carried.map((r) => r.id).join(', ') || 'none'}`,
    MARKER,
    edited,
    late(),
    ...record(new Set(carried.filter((r) => r.status === 'accepted').map((r) => r.id))),
    `waiting: ${waiting}`,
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
      // a second command the plan names (`second: <cmd> → fail`) is a test failure
      const m = l.match(/^(?:[-*] )?(?:(build|test): |second: ).* → fail/);
      if (m) keys.add(`check: ${m[1] || 'test'} failed`);
    }
  }
  parseRows(report).filter((r) => r.status === 'wrong' || r.status === 'missing').forEach((r) => keys.add(r.id));
  failingRules(report).forEach((r) => keys.add(`rule ${r.source} ${r.fl}`));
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
  return new Set([...keys].map((k) => k.replace(/`/g, '')).filter((k) => !acc.has(acceptKey(k))));
}

// The one place where a key meets the accepted ones. An accepted `rule <source> <file:line>` covers that rule in the
// same file at any line: the judge names another line of the same file from run to run (the first `it(`, the
// describe, the block), so the line never takes part. Other keys match as they are.
const acceptKey = (k) => k.replace(/`/g, '').replace(/^(rule \S+ \S+?):\d+$/, '$1');

// A commit that only adds `Accepted unproven / violation / finding by …` (verify accept, Decide at the ceiling) records a
// decision, not a run.
const unaccepted = (t) => t.replace(/^Accepted (?:unproven|violation|finding) by .*\r?\n?/gm, '').trimEnd();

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
    if (out.length && unaccepted(out.at(-1).text) === unaccepted(text)) return;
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
export function sweep(cwd, plan, { full = false } = {}, rs = runs(cwd, plan)) {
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

// I-3: after the first judged PASS / PASS-UNPROVEN a late non-critical row goes to Advisory; --full turns it off.
function lateRule(rs, full) {
  if (full) return 'late rule: off — --full';
  const p = rs.find((r) => r.judged && /^PASS/.test(r.verdict));
  return p ? `late rule: on — first PASS in ${p.sha.slice(0, 7)}` : 'late rule: off — no PASS yet';
}

// I-7: the ceiling — 3+ judged FAIL runs, the last judged run is a FAIL with open findings, and neither the plan (tasks,
// rows, Done means, I-n, header) nor --full changed anything since. Build-failed runs and accept commits are not runs.
export function ceiling(cwd, plan, { full = false } = {}, rs = runs(cwd, plan)) {
  plan = plan.replace(/^(\.\/)+/, '');
  const judgedRuns = rs.filter((r) => r.judged);
  const f = judgedRuns.filter((r) => r.verdict === 'FAIL').length;
  const last = judgedRuns.at(-1);
  // failed gates anywhere in the run's text (## Sweep included) count once each
  const open = last ? last.keys.size + gateFails(last.text).length : 0;
  let reached = !full && f >= 3 && last?.verdict === 'FAIL' && open > 0;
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

export const history = (cwd, plan) => story(cwd, plan).out;

// --history: after the current run is committed — its trend line, worked out here and not by the model.
export function trend(cwd, plan) {
  const { rs, out } = story(cwd, plan);
  const [p, c] = rs.slice(-2);
  // this run is committed: the ceiling (third judged FAIL) is checked first and replaces the rules menu
  const ceil = ceiling(cwd, plan, {}, rs);
  const menu = ceil.reached ? [`ceiling: reached — ${ceil.f} judged FAIL runs`] : p && c && rulesOnly(p) && rulesOnly(c) ? ['rules menu: on this FAIL'] : [];
  return [...out, ...menu,`trend: ${p && c && c.open < p.open && c.new === 0 ? 'converging' : 'not converging'}`];
}

export function collect(cwd, plan, given, { full = false } = {}) {
  const { base, rule } = findBase(cwd, plan, given);
  const { commits, files, dirty } = taskFiles(cwd, base, plan.replace(/^(\.\/)+/, ''));
  const out = [`base: ${base.slice(0, 7)} — ${rule}`, `commits: ${commits.filter((c) => !c.merge).length}`];
  for (const c of commits) out.push(`  ${c.merge ? 'merge (files not counted): ' : ''}${c.sha.slice(0, 7)} ${c.subject}`);
  out.push(`files: ${files.length}${dirty.length ? ` (${dirty.length} uncommitted)` : ''}`, ...files.map((f) => `  ${tick(f)}`));
  const settings = lines(read(cwd, plan)).find((l) => l.startsWith('Settings:')) || '';
  const d = detect(cwd, files);
  const c = checks(cwd, plan);
  const checkLines = [c.once('build', d.build),
    /tests\s*—\s*no/.test(settings) ? 'test: not run (Settings tests — no)' : c.once('test', d.test),
    c.once('lint', d.lint)];
  c.save();
  out.push(...checkLines, 'imports: not run (the verifier reads the diff)');
  out.push(...architecture(cwd, files));
  // a failed build or test stops the run: nothing is judged on code that does not build or pass its tests
  const failed = checkLines.filter((l) => /^(build|test): .* → fail/.test(l.split('\n')[0])).map((l) => l.split(':')[0]);
  // I-10: the sweep is not run on a failed build or test, and stays due
  if (failed.length) out.push(`verifier: not called — ${failed.join(', ')} failed`, MARKER, sweep(cwd, plan, { full }));
  else out.push(...delta(cwd, plan, base, { full, checks: checkLines, files }));
  out.push(...history(cwd, plan));
  return out.join('\n');
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  const args = process.argv.slice(2);
  const flags = new Set(args.filter((a) => a.startsWith('--')));
  const [plan, given] = args.filter((a) => !a.startsWith('--'));
  if (!plan || [...flags].some((f) => !['--full', '--history', '--strict', '--base'].includes(f))) { console.error('usage: node collect.mjs <plan path> [base ref] [--full] | <plan path> --history | <plan path> [base ref] --base'); process.exit(2); }
  try { if (flags.has('--base')) { const b = findBase(process.cwd(), plan.replace(/\\/g, '/'), given); console.log(`base: ${b.base} — ${b.rule}`); } else console.log(flags.has('--history') ? trend(process.cwd(), plan.replace(/\\/g, '/')).join('\n') : collect(process.cwd(), plan.replace(/\\/g, '/'), given, { full: flags.has('--full') })); }
  catch (e) { console.log(`error: ${e.message}`); process.exit(1); }
}
