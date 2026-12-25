// The test runner behind `npm test`, `npm run test:fast` and `npm run test:full` (plan fast-tests, Task 4).
// Runs the test files of test/ one process per file, counts a file whose green run is on record (test/test-record.mjs) instead of running it
// again, and records every file that passes. `--fast`: only the fast set (test/run-fast.mjs); `--all` (or CI=true): every file, nothing counted from the record.
// Prints a first and a last line that start with `sattva tests:`; exit code 1 on any failed file or any read of the real ~/.claude.
import { run } from 'node:test';
import { spec } from 'node:test/reporters';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { availableParallelism, homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import * as rec from './test-record.mjs';
import { fastFiles } from './run-fast.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const root = process.cwd();
const argv = process.argv.slice(2);
const all = argv.includes('--all') || process.env.CI === 'true';
const allReason = argv.includes('--all') ? '--all' : 'CI';
const fast = argv.includes('--fast');
const say = (s) => process.stdout.write(`sattva tests: ${s}\n`);

// ---- before anything else: the environment of the files -------------------------------------------------------------------
// SATTVA_TREE_SHELL tells collect's wrapper (skills/verify/scripts/run-tree.mjs) to start the check through a shell; it is
// meant for that wrapper alone, and left in place it would reach every test and make a run by verify and a run by hand differ
delete process.env.SATTVA_TREE_SHELL;
const env0 = rec.envKey(); // once, before the trace variables are set
const realHome = process.env.SATTVA_TRACE_HOME || homedir();
const runPath = process.env.SATTVA_TRACE_PATH ?? (process.env.PATH || process.env.Path || ''); // see test/trace-reads.mjs
delete process.env.NODE_TEST_CONTEXT; // a runner inside a test process would otherwise not start its files
for (const k of Object.keys(process.env)) if (k.startsWith('SATTVA_TRACE_')) delete process.env[k];
const stripTrace = (o) => (o || '').replace(/--import[= ]\S*trace-reads\S*/g, '').replace(/\s+/g, ' ').trim();

const git = (...a) => spawnSync('git', a, { cwd: root, encoding: 'utf8' });
const sha7 = (c) => String(c || '').slice(0, 7);

// ---- which files, which are counted ----------------------------------------------------------------------------------------
const testDir = join(root, 'test');
const names = (fast ? fastFiles(testDir).map((f) => basename(f)) : readdirSync(testDir).filter((f) => f.endsWith('.test.mjs'))).sort();
const files = rec.listFiles(root);
const memo = new Map();
const base = rec.baseHash(root);
let allMemo;
const everything = () => (allMemo ??= rec.allHash(root, files, memo));
// --all reads the record too, but counts nothing from it: its entries give the order (longest first) and stay for other worktrees
const record = rec.load(root);
const counted = new Map(), reasons = new Map();
for (const n of names) {
  if (all) { reasons.set(n, allReason); continue; }
  const entries = record.files[n] || [];
  if (!entries.length) { reasons.set(n, record.reason || 'no record'); continue; }
  const cur = { root, env: env0, base, test: rec.testHash(root, n), all: everything, memo };
  let why;
  for (const e of entries) { const v = rec.valid(e, Date.now(), cur); if (v === true) { counted.set(n, e); break; } why ??= v; }
  if (!counted.has(n)) reasons.set(n, why);
}
const toRun = names.filter((n) => !counted.has(n));
const dur = (n) => Math.max(0, ...((record.files[n] || []).map((e) => e.ms || 0))) || Infinity; // a file without a past run first
toRun.sort((a, b) => (dur(b) === dur(a) ? a.localeCompare(b) : dur(b) - dur(a)));

const countedTests = [...counted.values()].reduce((s, e) => s + (e.counts?.tests || 0), 0);
let head;
if (counted.size) {
  const es = [...counted.values()].sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  const commits = [...new Set(es.map((e) => sha7(e.commit) + (e.dirty ? '+changes' : '')))];
  const shown = commits.slice(0, 3).join(', ') + (commits.length > 3 ? ` +${commits.length - 3}` : '');
  head = `${counted.size} counted (${countedTests} tests; records of ${shown} ${String(es[0].date).slice(0, 10)})`;
} else {
  const tally = new Map();
  for (const r of reasons.values()) tally.set(r, (tally.get(r) || 0) + 1);
  head = `0 counted (${[...tally].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'no files'})`;
}
say(`${names.length} files — ${head}, ${toRun.length} to run`);

// ---- the run ----------------------------------------------------------------------------------------------------------------
// what each file runs against, taken before it starts: an edit during the run must not be recorded as passed
const testBefore = new Map(toRun.map((n) => [n, rec.testHash(root, n)]));
const allBefore = toRun.length ? everything() : null; // and `memo` holds the content of every file
const gitBefore = toRun.length ? rec.readFacts(root, { 'git:HEAD': '', 'git:*': '' }) : {};
const started = Date.now();
const commit = git('rev-parse', 'HEAD').stdout.trim();
const dirty = git('status', '--porcelain').stdout.trim() !== '';
const outDir = mkdtempSync(join(tmpdir(), 'sattva-trace-'));
const results = new Map(); // file -> { ok, counts }
let failedAny = false;

if (toRun.length) {
  process.env.NODE_OPTIONS = `${stripTrace(process.env.NODE_OPTIONS)} --import=${pathToFileURL(join(HERE, 'trace-reads.mjs')).href}`.trim();
  Object.assign(process.env, { SATTVA_TRACE_ROOT: root, SATTVA_TRACE_OUT: outDir, SATTVA_TRACE_HOME: realHome, SATTVA_TRACE_PATH: runPath });
  const stream = run({ files: toRun.map((n) => join(testDir, n)), concurrency: availableParallelism(), isolation: 'process', cwd: root, execArgv: ['--import', './test/test-env.mjs'] });
  const rel = (f) => basename(String(f || ''));
  const failedFiles = new Set(), passedFiles = new Set(), wall = new Map(); // wall: the duration of a file, for the order of the next run
  const own = new Map(); // file -> the counts of its own report (`ℹ tests 3` of spec, `# tests 3` of tap)
  // a file that deletes NODE_TEST_CONTEXT prints its own report: no per-file summary arrives, only the file-level pass / fail
  stream.on('test:pass', (d) => { if (d.nesting === 0 && d.file && basename(String(d.name)) === rel(d.file)) { passedFiles.add(rel(d.file)); wall.set(rel(d.file), d.details?.duration_ms || 0); } });
  // a failing todo test is reported as test:fail, yet node:test does not count it as a failure
  stream.on('test:fail', (d) => { if (d.file && (d.todo === undefined || d.todo === false)) failedFiles.add(rel(d.file)); });
  stream.on('test:stdout', (d) => {
    if (!d.file) return;
    // one message can hold several lines of the report
    for (const m of stripVTControlCharacters(String(d.message || '')).matchAll(/^(?:ℹ|#) (tests|pass|skipped|todo) (\d+)\s*$/gm)) {
      const c = own.get(rel(d.file)) || {};
      c[{ tests: 'tests', pass: 'passed', skipped: 'skipped', todo: 'todo' }[m[1]]] = Number(m[2]);
      own.set(rel(d.file), c);
    }
  });
  stream.on('test:summary', (d) => { if (d.file) { results.set(rel(d.file), { ok: d.success === true, counts: d.counts || {}, ms: d.duration_ms || 0 }); } });
  await new Promise((resolve, reject) => {
    const out = stream.compose(new spec());
    out.on('data', (c) => process.stdout.write(c));
    out.on('end', resolve);
    out.on('error', reject);
  });
  for (const n of toRun) {
    const r = results.get(n);
    if (!r && passedFiles.has(n) && !failedFiles.has(n)) { results.set(n, { ok: true, counts: own.get(n)?.tests ? own.get(n) : { tests: 1 }, ms: wall.get(n) || 0 }); continue; }
    if (!r || !r.ok || failedFiles.has(n)) { results.set(n, { ok: false, counts: r?.counts || {} }); failedAny = true; }
  }
}

// ---- what the tracer saw ----------------------------------------------------------------------------------------------------
let gitProcesses = 0;
const homeHits = new Map();
const fresh = [];
for (const n of toRun) {
  const lines = [], opaque = [];
  const f = join(outDir, n + '.jsonl');
  if (existsSync(f)) for (const l of readFileSync(f, 'utf8').split('\n')) { if (l) try { lines.push(JSON.parse(l)); } catch { opaque.push('a torn line of the trace'); } }
  gitProcesses += lines.filter((l) => l.git).length;
  const home = [...new Set(lines.filter((l) => l.home).map((l) => l.home))];
  if (home.length) { homeHits.set(n, home); results.set(n, { ...(results.get(n) || {}), ok: false }); }
  const r = results.get(n);
  if (!r?.ok) continue;
  opaque.push(...new Set(lines.filter((l) => l.opaque).map((l) => l.opaque)));
  if (!lines.some((l) => l.on)) opaque.push('the tracer did not start');
  const planted = lines.find((l) => l.planted), prog = lines.find((l) => l.prog);
  if (planted && prog) opaque.push(`${planted.planted} with a path of the repository and ${prog.prog} (not node)`);
  const traced = new Set(lines.filter((l) => l.on).map((l) => l.on));
  if (lines.some((l) => l.node && !traced.has(l.node))) opaque.push('a node child ended before the tracer started');
  if (existsSync(join(outDir, n + '.err'))) opaque.push('trace-write-failed');
  fresh.push({ n, opaque, reads: [...new Set(lines.filter((l) => l.read).map((l) => l.read))] });
}
rmSync(outDir, { recursive: true, force: true });
if (homeHits.size) {
  failedAny = true;
  say(`real ~/.claude read by ${[...homeHits.keys()].join(', ')}: ${[...new Set([...homeHits.values()].flat())].join(', ')}`);
}

// ---- the record --------------------------------------------------------------------------------------------------------------
// A passed file is recorded only for what it ran against: the runner, its own text and every file it read must be as they were
// when the run started (read after the run, an edit made meanwhile would be recorded as passed); in doubt nothing is recorded.
const now = new Map();
const baseSame = rec.baseHash(root) === base;
let allAfter;
const absOf = (p) => (isAbsolute(p) ? p : join(root, p));
// a path that is gone now: deleted or renamed if it was there when the run started (`files`), or, outside the repository, if
// its folder changed during the run; a path that never was there (an existsSync probe) stays `absent`
// (ctime: a file moved into place keeps its old mtime)
const changed = (p) => { try { const s = statSync(p); return Math.max(s.mtimeMs, s.ctimeMs) >= started; } catch { return false; } };
// the time too: a file broken and put back during the run has the same content, and the tests ran against the broken one
const allSame = () => {
  if (allAfter === undefined) { const l = rec.listFiles(root); allAfter = l.some((f) => changed(join(root, f))) ? '' : rec.allHash(root, l, now); }
  return allAfter === allBefore;
};
const touched = (key) => {
  const p = rec.pathOf(key);
  if (p === null) return key in gitBefore && rec.readFacts(root, { [key]: '' }, now)[key] !== gitBefore[key]; // else a tag
  if (!existsSync(absOf(p))) return isAbsolute(p) ? changed(dirname(p)) : files.some((f) => f === p || f.startsWith(p + '/'));
  if (memo.has(p)) { try { return rec.contentHash(root, p, now) !== memo.get(p) || changed(absOf(p)); } catch { return true; } }
  // a folder that is only asked for or stat'ed: what is written into it meanwhile is not a change of the answer
  if (key !== p && statSync(absOf(p)).isDirectory()) return !isAbsolute(p) && !files.some((f) => f.startsWith(p + '/')) && changed(absOf(p));
  return changed(absOf(p));
};
record.files = rec.load(root).files; // what another run wrote or dropped meanwhile stays so
for (const n of toRun) {
  const r = results.get(n);
  if (!r?.ok) { rec.drop(record, n); continue; }
  const f = fresh.find((x) => x.n === n);
  if (!f || !baseSame || changed(join(testDir, n)) || rec.testHash(root, n) !== testBefore.get(n) || f.reads.some(touched) || (f.opaque.length && !allSame())) continue;
  const reads = rec.readFacts(root, Object.fromEntries(f.reads.map((p) => [p, ''])), now);
  rec.put(record, n, {
    env: env0, base, test: testBefore.get(n), reads, opaque: f.opaque, ...(f.opaque.length ? { all: allBefore } : {}),
    commit, dirty, date: new Date().toISOString(), ms: Math.round(r.ms || 0), counts: { tests: r.counts.tests || 0, pass: r.counts.passed || 0, skip: r.counts.skipped || 0, todo: r.counts.todo || 0 },
  });
}
try { if (toRun.length || all) rec.save(root, record); } catch (e) { process.stderr.write(`sattva tests: record not saved: ${e.message}\n`); }

const bad = toRun.filter((n) => !results.get(n)?.ok);
const ranTests = toRun.reduce((s, n) => s + (results.get(n)?.counts?.tests || 0), 0);
say(`${names.length} files — ${head}, ${toRun.length} run (${ranTests} tests): ${bad.length ? `fail (${bad.length} files: ${bad.join(', ')})` : 'pass'} · git processes ${gitProcesses} · ${Math.round((Date.now() - started) / 1000)} s`);
process.exitCode = failedAny || bad.length ? 1 : 0;
