// original Sattva file (MIT)
// Sattva · full-run — one full test run per task: plans whose `Settings:` line has the key ` · full run — once`.
// Until the judge is done only the tests of the touched files run (`collect.mjs <plan> --touched`); then one full run (`--tests`).
// That run is recorded for every worktree of the repository: <git common dir>/sattva-full/<task folder>.json. It is counted after
// the merge when the code is the same. A red one stands for nothing: after it the tests run again, on the same code too.
// Record = { v: 1, runs: [Run] }
// Run = { at, sha, key, node, vars, envs, cmd, result: 'pass' | 'fail' | 'not run', red: [{ name, error, file }], more, main,
//         parts: [{ sub, argv, result, red: [{ name, error }], more, proof? }] }
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, posix, resolve } from 'node:path';
import { detect, git, globRe } from './collect.mjs';
import { plain } from './failures.mjs';
import { MAX_AGE_MS, SOURCE, allEnvFiles, content, digest, namedHere, noEnvFiles, notCode } from './run-record.mjs';

const slash = (s) => s.replace(/\\/g, '/');
const tick = (p) => `\`${p}\``;
const tryGit = (cwd, ...args) => { try { return git(cwd, ...args); } catch { return null; } };
const isAncestor = (cwd, a, b) => tryGit(cwd, 'merge-base', '--is-ancestor', a, b) !== null;

// --- Which plans, and what one full run is ---

export const NO_TESTS = /(^Settings:|·)\s*tests\s*—\s*no(?![\w-])/;
const KEY = / · full run — once(?![\w-])/;
// The words of a command; null for what only a shell can do (`&&`, a pipe, a variable): the parts are started without one.
function words(s) {
  const out = [];
  let cur = null, quote = '';
  for (const c of s) {
    if (quote) { if (c === quote) quote = ''; else cur += c; }
    else if (c === '"' || c === "'") { quote = c; cur ??= ''; }
    else if (/\s/.test(c)) { if (cur !== null) out.push(cur); cur = null; }
    else if (/[&|;<>$`]/.test(c)) return null;
    else cur = (cur ?? '') + c;
  }
  if (cur !== null) out.push(cur);
  return quote || !out.length ? null : out;
}
// `<folder>: <command>` → { sub, argv }, with `bad` when it cannot be started; null for any other text in backticks (an explanation)
function readPart(cwd, text) {
  const m = text.match(/^([^:]+):\s+(\S.*)$/);
  if (!m) return null;
  const sub = posix.normalize(slash(m[1].trim())).replace(/(.)\/$/, '$1');
  const argv = words(m[2]);
  const there = !isAbsolute(sub) && !/^\.\.(\/|$)/.test(sub) && statSync(join(cwd, sub), { throwIfNoEntry: false })?.isDirectory();
  return argv && there ? { sub, argv } : { sub, argv: null, bad: text };
}
// The parts of the one full run by the `Settings:` line → [{ sub, argv, bad? }]; null — the plan lives by the former order.
export function oneRun(cwd, settings) {
  const key = settings.match(KEY);
  if (!key || NO_TESTS.test(settings)) return null;
  let scripts = {};
  try { scripts = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')).scripts || {}; } catch { /* no package.json */ }
  if (scripts['test:fast']) return null;
  const value = settings.slice(key.index + key[0].length).match(/^(?:`[^`]*`|(?! · )[^`])*/)[0];
  const parts = [...value.matchAll(/`([^`]+)`/g)].map((m) => readPart(cwd, m[1])).filter(Boolean);
  return parts.length ? parts : [{ sub: '.', argv: detect(cwd, []).test }];
}
export const settingsOf = (cwd, plan) => { try { return readFileSync(join(cwd, plan), 'utf8').split(/\r?\n/).find((l) => l.startsWith('Settings:')) || ''; } catch { return ''; } };
// the folder before a command or a test, none for the root
export const named = (sub, s) => (sub === '.' ? s : `${sub}: ${s}`);
export const shownCmd = (parts) => parts.map((p) => named(p.sub, p.bad ? p.bad.replace(/^[^:]+:\s+/, '') : p.argv.join(' '))).join('; ');

// --- The tests of the touched files ---

const IN_TESTS = /(^|\/)(__tests__|tests?|spec|e2e)\//;
const TEST_NAME = /\.(test|spec)\.[^/]+$|(^|\/)test_[^/]*\.py$|_test\.(py|go)$|Test\.php$/;
// manifests, locks, schemas and runner configs in a folder of tests are not tests: no runner takes them
const NO_TEST = /\.(toml|lock|sql|prisma|graphql)$|(^|\/)package(-lock)?\.json$|\.config\.[^/]+$/i;
const isTest = (f) => TEST_NAME.test(f) || (IN_TESTS.test(f) && SOURCE.test(f) && !NO_TEST.test(f));
const TEST_PLACES = ['__tests__', 'test', 'tests', 'spec', 'e2e'].map((d) => `:(glob)**/${d}/**`)
  .concat(['*.test.*', '*.spec.*', 'test_*.py', '*_test.py', '*_test.go', '*Test.php'].map((n) => `:(glob)**/${n}`));
export const allTests = (cwd) => [...new Set(git(cwd, 'ls-files', '-c', '-o', '--exclude-standard', '-z', '--', ...TEST_PLACES).split('\0').filter(Boolean))]
  .filter((f) => isTest(f) && existsSync(join(cwd, f))).sort();

const stem = (f) => posix.basename(f).replace(/\.[^.]+$/, '');
// the name others import a file by: of an index file — its folder
const importName = (f) => (/^(index|main|mod|__init__)$/.test(stem(f)) && posix.dirname(f) !== '.' ? posix.basename(posix.dirname(f)) : stem(f));
const bare = (f) => stem(f).replace(/\.(test|spec)$|_test$|Test$/, '').replace(/^test_/, ''); // a test → the name of what it tests
const IMPORTS = /(?<![A-Za-z])(import|from|require|use|mock|include)(?![A-Za-z])/;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The lines of the test files with one of these names in them → [{ file, text }]
function linesWith(cwd, names) {
  if (!names.length) return [];
  const r = spawnSync('git', ['-c', 'core.quotePath=false', 'grep', '--untracked', '-IFz', '-f', '-', '--', ...TEST_PLACES],
    { cwd, encoding: 'utf8', windowsHide: true, input: `${names.join('\n')}\n`, maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0 && r.status !== 1) throw new Error(`git grep: ${(r.stderr || r.error?.message || '').trim()}`);
  return r.stdout.split('\n').filter(Boolean).map((l) => ({ file: l.slice(0, l.indexOf('\0')), text: l.slice(l.indexOf('\0') + 1) }));
}
// files: the files of the task; redFiles: the test files that were red in its last full run → { tests, without }: the test files to
// run, only existing ones, and the source files no test was found for. An approximation: what it misses the full run catches.
export function touchedTests(cwd, files, redFiles = []) {
  const all = allTests(cwd), have = new Set(all);
  const source = files.filter((f) => SOURCE.test(f));
  const tests = new Set([...files, ...redFiles].filter((f) => have.has(f)));
  const hits = linesWith(cwd, [...new Set(source.map(importName))]).filter((h) => have.has(h.file));
  const without = [];
  for (const f of source) {
    const [name, own, dir] = [importName(f), stem(f), posix.dirname(f)];
    const word = new RegExp(`(?<![\\w-])${esc(name)}(?![\\w-])`);
    const inImport = { test: (s) => IMPORTS.test(s) && word.test(s) };
    const asPath = new RegExp(`['"\`](?:[^'"\`]*[\\\\/])?${esc(name)}(?:\\.\\w+)*['"\`]`);
    const found = new Set(hits.filter((h) => h.file !== f && (inImport.test(h.text) || asPath.test(h.text))).map((h) => h.file));
    for (const t of all) {
      if (t === f) continue;
      const beside = posix.dirname(t) === dir;
      if ((bare(t) === name && (beside || IN_TESTS.test(t))) || (bare(t) === own && beside) || (/\.go$/.test(f) && beside && /_test\.go$/.test(t))) found.add(t);
    }
    found.forEach((t) => tests.add(t));
    if (!found.size && !have.has(f) && existsSync(join(cwd, f))) without.push(f);
  }
  return { tests: [...tests].sort(), without };
}

// The tests that no runner takes by their path (Rust, Java, C#, a conftest.py, a helper in Python): only the full run says anything about them.
export const notAlone = (tests) => tests.filter((f) => !/\.([cm]?[jt]sx?|vue|svelte|go|php|rb)$|(^|\/)(test_[^/]*|[^/]*_test)\.py$/i.test(f));

const RUNNERS = /^(npm|pnpm|yarn|bun|deno|go|cargo|make)$/; // their first word is a command of theirs, not a folder
const TAKES_FILE = /^(-c|-r|--config|--import|--require|--loader|--experimental-loader|--setup\w*|--rootDir|--root|--project)$/;
// Which files of the list a command names, and what it names beyond the list. all: every test file of the repository.
// → { covered, outside: [{ place, holds }] }: a folder (or a file, holds 1) with tests that are not in the list
export function covers(command, sub, tests, all = tests) {
  const covered = new Set(), outside = [];
  const cmd = posix.basename(slash(command[0])).replace(/\.(cmd|exe|bat)$/i, '');
  let args = command.slice(1);
  if (RUNNERS.test(cmd)) {
    const i = args.findIndex((a) => !a.startsWith('-'));
    if (i >= 0) args.splice(i, /^(run|run-script|exec|x)$/.test(args[i]) ? 2 : 1);
  }
  // the word after `playwright` is its command, not the folder of that name
  args = args.filter((a, i) => !a.startsWith('-') && args[i - 1] !== 'playwright' && !TAKES_FILE.test(args[i - 1] || ''));
  for (const raw of args) {
    const deep = !/\.go$/.test(raw) && (cmd !== 'go' || /\/\.\.\.$/.test(raw));
    const p = posix.normalize(posix.join(sub || '.', slash(raw).replace(/::.*$/, '').replace(/(\.\w+)(:\d+)+$/, '$1').replace(/\/\.\.\.$/, '') || '.')).replace(/(.)\/$/, '$1');
    const inside = /[*?]/.test(p) ? (f) => globRe(p).test(f) : (f) => f === p || (deep ? p === '.' || f.startsWith(`${p}/`) : posix.dirname(f) === p);
    const hit = all.filter(inside);
    hit.filter((f) => tests.includes(f)).forEach((f) => covered.add(f));
    // go runs whole packages: the other tests of a package with a test on the list are not "beyond" it
    const beyond = hit.filter((f) => !tests.includes(f) && !(cmd === 'go' && tests.some((t) => posix.dirname(t) === posix.dirname(f))));
    if (beyond.length) outside.push({ place: p, holds: hit.length });
  }
  return { covered: [...covered].sort(), outside };
}
// Why a command may not run as `--touched`, or null.
export function refusal(cwd, command, sub, tests) {
  const all = allTests(cwd);
  const { covered, outside } = covers(command, sub, tests, all);
  const at = outside[0] || (covered.length ? null : { place: sub, holds: all.filter((f) => sub === '.' || f.startsWith(`${sub}/`)).length });
  if (!at) return null;
  return all.includes(at.place) ? `${tick(at.place)} is not in the list of ${tests.length} — name the files of the list`
    : `${tick(at.place)} holds ${at.holds} test files, the list has ${tests.length} — name the files`;
}

const recent = (r) => Date.now() - Date.parse(r.at) <= MAX_AGE_MS;
export const touchedId = (sub, argv) => `touched:${sub === '.' ? '' : `${sub}:`}${JSON.stringify(argv)}`;
// What the recorded `touched:` runs on this code (run-record.mjs) say about the list: for every file its last run in time.
// shas: the commits on which a proof of "red before this task" is accepted.
export function touchedState(runs, tests, shas = []) {
  const ran = Object.entries(runs).filter(([id, r]) => id.startsWith('touched:') && recent(r)).map(([, r]) => r);
  const last = new Map(tests.map((t) => [t, ran.filter((r) => r.files.includes(t)).at(-1)]));
  const of = (ok) => tests.filter((t) => ok(last.get(t)));
  const proven = (r) => r?.result === 'fail' && shas.includes(r.proof?.sha);
  const missing = of((r) => !r || r.result === 'not run');
  const red = of(proven);
  const state = of((r) => r?.result === 'fail' && !proven(r)).length ? 'fail' : missing.length ? 'not run' : red.length ? 'unproven' : 'pass';
  return { state, missing, red, never: of((r) => !r), why: [...new Set(missing.map((t) => last.get(t)?.why).filter(Boolean))],
    proofs: [...new Set(red.map((t) => last.get(t).proof))] };
}

// --- `main` ---

// The `main` this branch meets: the local one, or origin's when it is ahead of the local one → { name, ref, sha } | null. No network.
export function mainRef(cwd) {
  const sha = (ref) => tryGit(cwd, 'rev-parse', '-q', '--verify', `${ref}^{commit}`);
  const name = ['main', 'master'].find((n) => sha(`refs/heads/${n}`));
  if (!name) return null;
  const [own, far] = [sha(`refs/heads/${name}`), sha(`refs/remotes/origin/${name}`)];
  return far && far !== own && isAncestor(cwd, own, far) ? { name, ref: `origin/${name}`, sha: far } : { name, ref: name, sha: own };
}
// The last commit of `main` this branch has, or null when that is HEAD itself: on `main`, or on a branch already inside it, the commit
// of this task would stand for "the code before the task". Then the base of the plan does.
export function mainPoint(cwd) {
  const m = mainRef(cwd), p = m && tryGit(cwd, 'merge-base', 'HEAD', m.sha);
  return p && p !== tryGit(cwd, 'rev-parse', 'HEAD') ? p : null;
}
// `main` merged into the branch after `base`: a test may have come red from there, so it is proven there → the commit, else `base`.
// A `main` that already has a commit of this branch made after `base` has the code of the task, not the code before it.
export function proofBase(cwd, base) {
  const p = mainPoint(cwd);
  if (!p || isAncestor(cwd, p, base)) return base;
  const list = (...args) => git(cwd, 'rev-list', ...args).split('\n').filter(Boolean);
  const there = new Set(list(`${base}..${p}`));
  return list('--first-parent', `${base}..HEAD`).some((c) => there.has(c)) ? base : p;
}
// the base moved only because `main` was merged in: the old one is behind the new one, and the new one is on `main`
export const movedByMain = (cwd, was, base) => { const p = mainPoint(cwd); return !!p && isAncestor(cwd, was, base) && isAncestor(cwd, base, p) && proofBase(cwd, was) === p; };

// --- The record of the full runs ---

// key: the content of the tracked files without the task folder and docs/**/*.md; loose: untracked source, with it nothing is counted
export function treeKey(cwd, plan, envs = allEnvFiles(cwd)) {
  const { seen, loose } = content(cwd, [...notCode(plan), ...noEnvFiles(cwd, envs)]);
  return { key: digest([...seen].filter(([f]) => !loose.has(f))), loose: [...loose].filter((f) => SOURCE.test(f)).sort() };
}
// What a run is compared by. vars: the variables of the process, the rule of runKey; `.env` files differ between folders by
// their nature: their names and sizes are only compared to name the difference.
export function moment(cwd, plan, parts, needed = []) {
  const envs = allEnvFiles(cwd);
  const facts = [...new Set(needed)].sort().map((n) => [n, !!process.env[n]]);
  return { ...treeKey(cwd, plan, envs), node: process.version, cmd: shownCmd(parts),
    vars: createHash('sha1').update(JSON.stringify([facts, namedHere(cwd, process.env, envs, notCode(plan))])).digest('hex'),
    envs: envs.map((f) => [f, statSync(join(cwd, f), { throwIfNoEntry: false })?.size ?? 0]) };
}
const recordFile = (cwd, plan) => join(resolve(cwd, git(cwd, 'rev-parse', '--git-common-dir')), 'sattva-full', `${basename(dirname(resolve(cwd, plan)))}.json`);
export function loadFull(cwd, plan) {
  try { const r = JSON.parse(readFileSync(recordFile(cwd, plan), 'utf8')); if (r?.v === 1 && Array.isArray(r.runs)) return { v: 1, runs: r.runs }; } catch { /* no record */ }
  return { v: 1, runs: [] };
}
export function saveFull(cwd, plan, rec) {
  const file = recordFile(cwd, plan), part = `${file}.${process.pid}.tmp`;
  try { mkdirSync(dirname(file), { recursive: true }); writeFileSync(part, JSON.stringify(rec)); renameSync(part, file); } catch { // without it the run is made again
    try { rmSync(part, { force: true }); } catch { /* nothing was written */ }
  }
}

const same = (r, now) => !now.loose.length && recent(r) && r.key === now.key && sameHow(r, now);
const sameHow = (r, now) => r.node === now.node && r.vars === now.vars && r.cmd === now.cmd;
// every red part of a run was red before this task → { tests, sha, cause } | null
export function provenRun(run, shas) {
  const red = run.parts.filter((p) => p.result !== 'pass');
  const ok = run.result === 'fail' && red.every((p) => p.result === 'fail' && p.proof && [...shas, run.main].includes(p.proof.sha));
  return ok ? { tests: red.reduce((n, p) => n + p.proof.tests, 0), sha: red[0].proof.sha, cause: [...new Set(red.map((p) => p.proof.cause))].join('; ') } : null;
}
// The recorded run that stands for a new one: the last one on the same code is green or proven red before this task. Of any worktree.
export function counted(cwd, plan, now, shas = []) {
  const r = loadFull(cwd, plan).runs.filter((x) => same(x, now)).at(-1);
  return r && (r.result === 'pass' || provenRun(r, shas)) ? r : null;
}
// `.env` files that are not the ones the counted run had
export const envsDiffer = (r, now) => [...new Set([...r.envs, ...now.envs].filter((e, _, all) => all.filter((x) => x.join() === e.join()).length < 2).map(([f]) => f))].sort();

// The test files that were red in the last full run and are this task's: a proven part is not.
export function redBefore(cwd, plan, shas = []) {
  const last = loadFull(cwd, plan).runs.at(-1);
  if (last?.result !== 'fail') return [];
  const own = (f) => !last.parts.some((p) => p.proof && [...shas, last.main].includes(p.proof.sha) && p.red.some((t) => fileOf(cwd, p.sub, t.name) === f));
  return [...new Set(last.red.map((t) => t.file).filter(Boolean))].filter(own).sort();
}
// A run on this code was red: a green one after it may be luck, so the line of the new run says it.
export const wasRed = (cwd, plan, now) => loadFull(cwd, plan).runs.some((x) => same(x, now) && x.result === 'fail');

// The file of a red test by the name failures.mjs gives it (`<file>:<line>:<col> > …`, `<file> › …`, `<file>::…`), or null.
export function fileOf(cwd, sub, name) {
  const head = slash(name).replace(/(:\d+)* [>›] .*$|::.*$/, '').trim();
  for (const f of [head, head.split(/\s+/).at(-1)]) for (const p of [posix.join(sub, f), f])
    if (/\.\w+$/.test(p) && !isAbsolute(p) && !p.startsWith('..') && statSync(join(cwd, p), { throwIfNoEntry: false })?.isFile()) return posix.normalize(p);
  return null;
}

// the output of a run in `<root>/<sub>` without the folder it ran in: names of tests are relative to the folder of the part
export const flat = (text, root, sub = '.') => plain(plain(text, join(root, sub)), root);
