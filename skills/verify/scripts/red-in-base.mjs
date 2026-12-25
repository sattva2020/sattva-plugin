#!/usr/bin/env node
// original Sattva file (MIT)
// Sattva · red-in-base — were the red tests of the last full run red before this task? They are run on the code of the base
// commit, in a temporary worktree, and compared by name and error. Only this run proves it: nobody's word does.
// CLI (from the repo root):  red-in-base.mjs <plan> [--base <ref>] [--in <subdir>] -- <narrow test command…>
//   the command runs only the red test files, the way the full run runs them; --in: the folder it is started in (a package)
// Prints `red in base <sha7>: n of n red tests — same test, same error` and adds the proof to the record of the run
// (run-record.mjs), so the next collect says `→ unproven` and calls the judge; or `not proven: …` and changes nothing.
// A plan with `full run — once` (full-run.mjs): the red run is the last full run on this code, part by part (`--in` is the folder of
// the part), else a red `touched:` run; with `main` merged into the branch the tests run on that commit of `main`, not on the base.
// Exit: 0 for both answers, 1 for an error, 2 for wrong arguments.
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, rmdirSync, symlinkSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { detect, findBase, git, launch, mentions, notRunReason, taskFiles, wide } from './collect.mjs';
import { stubs, unsetIn } from './env-stubs.mjs';
import { failures } from './failures.mjs';
import { flat, loadFull, mainPoint, oneRun, proofBase, saveFull, settingsOf, treeKey } from './full-run.mjs';
import { loadRun, runKey, saveRun } from './run-record.mjs';
import { acquire } from './test-lock.mjs';

const DEPS = ['node_modules', '.venv', 'vendor'];
const NO_LINK = ['.cache', '.vite', '.vitest']; // caches: the run on base makes its own
const inside = (dir, p) => { const r = relative(dir, p); return !!r && !r.startsWith('..') && !isAbsolute(r); };
const isThere = (p) => { try { lstatSync(p); return true; } catch { return false; } };

// the root and every folder with a manifest: a package folder may lie in each
const projects = (cwd) => new Set(['.', ...git(cwd, 'ls-files', '-z').split('\0').filter((f) => /(^|\/)(package\.json|pyproject\.toml|setup\.py|requirements[^/]*\.txt|composer\.json|go\.mod)$/.test(f)).map((f) => dirname(f))]);

// Windows refuses a junction with EBUSY while another program still looks into the folder made a moment ago: only that is tried again.
function dirLink(to, at) {
  const win = process.platform === 'win32';
  for (let n = 1; ; n++) {
    try { return symlinkSync(to, at, win ? 'junction' : 'dir'); } catch (e) {
      if (!win || e.code !== 'EBUSY' || n === 10) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * n);
    }
  }
}

// Installed packages of the project for the base copy, by links. A workspace package (a link from node_modules to a folder
// of the repository) must come from base too, or base would run with the code of this task: such a node_modules is built
// entry by entry.
function linkDeps(cwd, wt, links) {
  const link = (to, at) => { dirLink(to, at); links.push(at); };
  const own = (p) => { // the path inside the repository a link leads to, when it is not an installed package
    try {
      if (!lstatSync(p).isSymbolicLink()) return null;
      const r = relative(realpathSync(cwd), realpathSync(p));
      return r && !r.startsWith('..') && !isAbsolute(r) && !r.split(sep).includes('node_modules') ? r : null;
    } catch { return null; }
  };
  const entries = (d) => readdirSync(d).filter((n) => !NO_LINK.includes(n));
  for (const d of projects(cwd)) for (const name of DEPS) {
    const [from, at] = [join(cwd, d, name), join(wt, d, name)];
    if (!existsSync(from) || !existsSync(join(wt, d)) || isThere(at)) continue;
    const all = entries(from).flatMap((n) => (n.startsWith('@') ? entries(join(from, n)).map((m) => join(n, m)) : [n]));
    if (!all.some((n) => own(join(from, n)))) { link(realpathSync(from), at); continue; }
    mkdirSync(at);
    for (const n of all) {
      const ws = own(join(from, n));
      const to = ws ? join(wt, ws) : realpathSync(join(from, n));
      if (!existsSync(to) || !lstatSync(to).isDirectory()) continue; // a file, or a package that base does not have yet
      mkdirSync(dirname(join(at, n)), { recursive: true });
      link(to, join(at, n));
    }
  }
}

// The copy of base runs with the packages installed now. When the task changes what is installed, base would be red for the
// reason of this task: no proof. Go and Cargo take their packages by the manifest of the copy itself.
export const LOCKS = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|pnpm-workspace\.yaml|bun\.lockb?|composer\.(json|lock)|pyproject\.toml|(uv|poetry|pdm|Pipfile)\.lock|Pipfile|setup\.(py|cfg)|requirements[^/]*\.(txt|in)|[^/]+\.prisma)$/;
export const DEP_KEYS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'overrides', 'resolutions', 'pnpm', 'workspaces'];
function installs(cwd, base, files) {
  const deps = (s) => { const p = JSON.parse(s); return JSON.stringify(DEP_KEYS.map((k) => p[k] ?? null)); };
  return files.find((f) => {
    if (LOCKS.test(f)) return true;
    if (!/(^|\/)package\.json$/.test(f)) return false;
    try { return deps(readFileSync(join(cwd, f), 'utf8')) !== deps(git(cwd, 'show', `${base}:${f}`)); } catch { return true; }
  });
}

// `text` names the folder of the project, in any form of the path
function names(text, cwd) {
  const win = process.platform === 'win32';
  const flat = (s) => { const t = s.replace(/[\\/]+/g, '/'); return win ? t.toLowerCase() : t; };
  const roots = [...new Set([cwd, realpathSync(cwd)])].map(flat);
  return [...roots, ...(win ? roots.map((r) => r.replace(/^([a-z]):/, '/$1')) : [])].some((r) => new RegExp(`${r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w.-])`).test(flat(decode(text))));
}
const decode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

// A Python package installed from the folder of the project (pip install -e, uv, poetry) leads to the code of this task from
// any copy → the file that says so.
function editable(cwd) {
  const list = (d) => { try { return readdirSync(d); } catch { return []; } };
  for (const venv of new Set([...[...projects(cwd)].map((d) => join(cwd, d, '.venv')), process.env.VIRTUAL_ENV, process.env.CONDA_PREFIX].filter(Boolean))) {
    for (const site of [join(venv, 'Lib', 'site-packages'), ...list(join(venv, 'lib')).map((p) => join(venv, 'lib', p, 'site-packages'))]) {
      for (const n of list(site)) {
        const f = /\.pth$|^__editable__.*\.py$/.test(n) ? join(site, n) : /\.dist-info$/.test(n) ? join(site, n, 'direct_url.json') : null;
        let t = '';
        try { if (f) t = readFileSync(f, 'utf8'); } catch { /* most packages have no direct_url.json */ }
        if (t && names(t, cwd)) return f;
      }
    }
  }
  return null;
}

// Every link is taken off first and checked: only then may the folder be removed, so nothing behind a link is touched.
function cleanUp(cwd, tmp, wt, links) {
  for (const l of links) { try { unlinkSync(l); } catch { try { rmdirSync(l); } catch { /* checked below */ } } }
  if (links.some(isThere)) return [`left behind: ${wt} — a link to the project's packages could not be removed; remove the links first, then the folder`];
  try { git(cwd, 'worktree', 'remove', '--force', wt); } catch { /* a file is still open: removed as a plain folder below */ }
  try { rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* reported below */ }
  try { git(cwd, 'worktree', 'prune'); } catch { /* the next git gc does it */ }
  return existsSync(wt) ? [`left behind: ${wt}`] : [];
}

// The run on base waits for its turn and takes minutes: the record is read again before the proof is written, so what other commands
// saved in between stays. → false: the red run is no longer in it
function saveProof(cwd, key, run, proof) {
  const now = loadRun(cwd), r = now?.key === key && Object.values(now.runs).find((x) => x.at === run.at && x.result === 'fail');
  if (r) { r.proof = proof; saveRun(cwd, now); }
  return !!r;
}

// The red run to prove for a plan with `full run — once` → { run, save, sub, part? } | null. sub: the folder the names of its tests start at.
function redRun(cwd, plan, rec, shas, at) {
  const pick = (list) => list.find((p) => p.sub === at) || (list.length === 1 ? list[0] : null);
  const open = (r) => r.result === 'fail' && ![...shas].includes(r.proof?.sha);
  const full = loadFull(cwd, plan), last = full.runs.at(-1);
  const tree = last?.result === 'fail' ? treeKey(cwd, plan) : null;
  const part = tree && !tree.loose.length && tree.key === last.key && pick(last.parts.filter(open));
  // of the touched runs only the last one of each file speaks (touchedState): an older red one is out of date
  const ran = Object.entries(rec?.runs || {}).filter(([id]) => id.startsWith('touched:')).map(([, r]) => r);
  const run = pick(ran.filter((r) => open(r) && r.files.some((f) => ran.filter((x) => x.files.includes(f)).at(-1) === r)));
  // the later of the two speaks
  if (part && !(run && Date.parse(run.at) > Date.parse(last.at))) return { run: part, sub: part.sub, save: (proof) => {
    const now = loadFull(cwd, plan), p = now.runs.find((r) => r.at === last.at && r.sha === last.sha)?.parts.find((x) => x.sub === part.sub);
    if (p) { p.proof = proof; saveFull(cwd, plan, now); }
    return !!p;
  } };
  return run && { run, sub: run.sub, save: (proof) => saveProof(cwd, rec.key, run, proof) };
}

function prove(cwd, plan, { given, sub, command }) {
  const start = findBase(cwd, plan, given).base;
  const { files } = taskFiles(cwd, start, plan.replace(/^(\.\/)+/, ''));
  const once = oneRun(cwd, settingsOf(cwd, plan));
  const base = once ? proofBase(cwd, start) : start;
  const stub = stubs(cwd);
  const rec = loadRun(cwd);
  const known = rec?.key === runKey(cwd, plan, { names: stub.needed, stubs: stub.env }) ? rec : null;
  const at = sub ? relative(cwd, resolve(cwd, sub)).replace(/\\/g, '/') : '.';
  const found = once ? redRun(cwd, plan, known, new Set([start, base, mainPoint(cwd)]), at)
    : { run: known?.runs[`test:${JSON.stringify(detect(cwd, files).test)}`], sub: '.' };
  if (found) found.save ??= (proof) => saveProof(cwd, known.key, found.run, proof);
  const run = found?.run;
  if (run?.result !== 'fail') return ['not proven: no red test run is recorded for this code — run collect.mjs first; a file that changes all the time (a log) belongs in .gitignore'];
  const red = run.red || [];
  if (!red.length) return ['not proven: the red tests cannot be read from the output of the run'];
  if (run.more) return [`not proven: the run is red for more than these tests — ${run.more}`];
  if (command.some((a) => names(a, cwd))) return ['not proven: the command names the folder of the project and would run the code of this task — give paths relative to it'];
  // a Go test names its file only in the error
  const touched = files.find((f) => red.some((r) => mentions(`${r.name.replace(/(:\d+)* [>›] .*$|::.*$/, '')} ${(r.error.match(/^[\w.-]+_test\.go(?=:)/) || [''])[0]}`, [f])));
  if (touched) return [`not proven: changed by this task — \`${touched}\``];
  const pack = installs(cwd, base, files);
  if (pack) return [`not proven: this task changes the installed packages — \`${pack}\``];
  const link = editable(cwd);
  if (link) return [`not proven: \`${link.replace(/\\/g, '/')}\` leads to the code of this task`];

  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'sattva-base-')));
  const wt = join(tmp, 'base'), links = [];
  let r, left = [];
  try {
    mkdirSync(join(tmp, 'no-hooks'));
    git(cwd, '-c', `core.hooksPath=${join(tmp, 'no-hooks')}`, 'worktree', 'add', '--detach', wt, base);
    linkDeps(cwd, wt, links);
    // one test run per machine; inside `node --test` there is no queue, as in collect
    const lock = process.env.NODE_TEST_CONTEXT ? { ok: true, nested: true, release() {} } : acquire({});
    if (!lock.ok) return [`not proven: busy — pid ${lock.pid}, since ${lock.since}`];
    try {
      r = launch(join(wt, sub || found.sub), 'base', command, { logIn: cwd,
        env: { ...process.env, ...wide(command), ...stub.env, ...(lock.nested ? {} : { SATTVA_TEST_LOCK_HELD: String(process.pid) }) } });
    } finally { lock.release(); }
  } finally { left = cleanUp(cwd, tmp, wt, links); }

  const why = notRunReason(r, command[0]);
  if (why) return [`not proven: the run on base gave no result (${why})`, ...left];
  const before = failures(flat(`${r.stdout}\n${r.stderr}`, wt, found.sub));
  // an error that could not be read is not "the same error"
  const rest = [...before]; // each red test of base stands for one
  const open = red.filter((t) => {
    const i = t.error ? rest.findIndex((b) => b.name === t.name && b.error === t.error) : -1;
    if (i >= 0) rest.splice(i, 1);
    return i < 0;
  });
  if (open.length) {
    const other = before.find((b) => b.name === open[0].name);
    return [`not proven: ${open.length} of ${red.length} — ${other ? 'another error in base' : 'not red in base'}: ${open[0].name}`, ...left];
  }
  const unset = unsetIn(red.map((t) => `${t.name} ${t.error}`).join('\n'), cwd, { ...process.env, ...stub.env });
  const proof = { sha: base, at: new Date().toISOString(), tests: red.length, cause: unset.length ? `environment — ${unset.join(', ')}` : 'red before this task' };
  if (!found.save(proof)) return ['not proven: the record of the red run changed while the tests ran on base — run collect.mjs again', ...left];
  return [`red in base ${base.slice(0, 7)}: ${red.length} of ${red.length} red tests — same test, same error`, ...left];
}

function main(argv) {
  const at = argv.indexOf('--');
  const opts = {}, pos = [];
  const head = at < 0 ? argv : argv.slice(0, at);
  for (let i = 0; i < head.length; i++) {
    if (head[i] === '--base') opts.given = head[++i];
    else if (head[i] === '--in') opts.sub = head[++i];
    else pos.push(head[i]);
  }
  opts.command = at < 0 ? [] : argv.slice(at + 1);
  const cwd = process.cwd();
  if (pos.length !== 1 || pos[0].startsWith('--') || !opts.command.length || (opts.sub && !inside(cwd, resolve(cwd, opts.sub)))) {
    process.stderr.write('usage: red-in-base.mjs <plan> [--base <ref>] [--in <subdir>] -- <test command for the red files only>\n');
    return 2;
  }
  try { console.log(prove(cwd, pos[0].replace(/\\/g, '/'), opts).join('\n')); return 0; } catch (e) { console.log(`error: ${e.message}`); return 1; }
}

if (process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) process.exitCode = main(process.argv.slice(2));
