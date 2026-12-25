// dispatch protection — shared helpers of the parts. Imports only dispatch.mjs and reads no
// other repository file, so it can run in a Linux container. Every run sets CLAUDE_CONFIG_DIR: the real ~/.claude is never read.
// Split from dispatch-protection.test.mjs (plan fast-tests, Task 8); the assertions are the ones of that file.

import assert from 'node:assert/strict';
import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, existsSync, symlinkSync, realpathSync, copyFileSync, chmodSync,
  unlinkSync, lstatSync, statSync, utimesSync, cpSync,
} from 'node:fs';
import { join, dirname, basename, parse, relative, delimiter, isAbsolute } from 'node:path';
import { tmpdir, homedir } from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as D from '../skills/verify/scripts/dispatch.mjs';
import { commitAll, initRepo } from './git-copies.mjs';
import { alive } from './process-alive.mjs';

export const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'verify', 'scripts', 'dispatch.mjs');

export const WIN = process.platform === 'win32';

export const made = [];

export const tmp = () => { const d = realpathSync.native(mkdtempSync(join(tmpdir(), 'sattva-dprot-'))); made.push(d); return d; };

export const write = (file, body) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body)); return file; };

export const git = (cwd, ...a) => spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'protocol.file.allow=always', ...a], { encoding: 'utf8' });

export function repo(dir = tmp()) {
  initRepo(dir, '-b', 'main');
  commitAll(dir, { 'a.txt': 'a\n' }, 'seed');
  return dir;
}

export const worktree = (from) => { const w = join(tmp(), 'wt'); const r = git(from, 'worktree', 'add', '-q', '--detach', w); assert.equal(r.status, 0, r.stderr); return w; };

export function superWithSub() {
  const s = repo();
  const r = git(s, 'submodule', 'add', '-q', repo(), 'sub');
  assert.equal(r.status, 0, r.stderr);
  git(s, 'commit', '-qm', 'sub');
  return { s, sub: join(s, 'sub') };
}

// a directory link: a junction on Windows (no privilege needed); false when the system refuses
export const link = (target, path) => { try { symlinkSync(target, path, WIN ? 'junction' : 'dir'); return true; } catch { return false; } };

// an agent outside every repository that leaves a marker file when it runs
export const AGENT = write(join(tmp(), 'mark.mjs'), 'import { writeFileSync } from "node:fs"; writeFileSync(process.argv[2], "ran"); process.stdout.write("ok\\n");');

export const marker = () => join(tmp(), 'marker');

export const autoCfg = (mark, projects) => ({ mode: 'auto', projects, phases: { review: { agent: 'm' } }, agents: { m: { command: `"${process.execPath}" "${AGENT}" "${mark}"` } } });

export const manualCfg = (projects) => ({ projects, phases: { review: { agent: 'codex' } } });

export const cfgIn = (dir, body) => write(join(dir, 'sattva-dispatch.json'), body);

export const env = (claude, extra = {}) => ({ ...process.env, CLAUDE_CONFIG_DIR: claude, ...extra });

export const noPath = (e) => Object.fromEntries(Object.entries(e).filter(([k]) => k.toLowerCase() !== 'path'));

export const EMPTY = tmp();

export const noGit = (claude) => ({ ...noPath(process.env), PATH: EMPTY, CLAUDE_CONFIG_DIR: claude }); // git is not on PATH

export const cli = (cwd, e, ...args) => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, env: e, encoding: 'utf8' });
  let j = null;
  try { j = JSON.parse(r.stdout); } catch { /* text mode */ }
  return { ...r, j };
};

// 'ok' when the project is allowed (manual result), otherwise the reason
export async function listed(cwd, projects, mk = env) {
  const c = tmp();
  cfgIn(c, manualCfg(projects));
  const r = await D.dispatch('review', { diff: 'unstaged', cwd, env: mk(c) });
  return r.status === 'manual' ? 'ok' : r.reason;
}

// settings at `file` (listed, auto, marker command) must give config-in-repo and never run
export async function inRepo(label, cwd, file, how = 'env') {
  const mark = marker();
  write(file, autoCfg(mark, [cwd]));
  const opts = how === 'env' ? { cwd, env: env(dirname(file)) } : { cwd, env: env(tmp()), config: file };
  const r = await D.dispatch('review', opts);
  assert.equal(r.status, 'error', `${label}: ${JSON.stringify(r)}`);
  assert.equal(r.reason, 'config-in-repo', label);
  assert.ok(!existsSync(mark), `${label}: the command ran`);
}

// an agent outside every repository that writes { argv, stdin } to the file named by its first argument
export const CAPTURE = write(join(tmp(), 'capture.mjs'), [
  'import { writeFileSync } from "node:fs";',
  'const chunks = [];',
  'process.stdin.on("data", (c) => chunks.push(c));',
  'process.stdin.on("end", () => {',
  '  writeFileSync(process.argv[2], JSON.stringify({ argv: process.argv.slice(3), stdin: Buffer.concat(chunks).toString("utf8") }));',
  '  process.stdout.write("captured\\n");',
  '});',
].join('\n'));

export const captureCmd = (out, extra = '') => `"${process.execPath}" "${CAPTURE}" "${out}" ${extra}`.trim();

export const readJson = (f) => JSON.parse(readFileSync(f, 'utf8'));

export const promptDir = (claude) => join(claude, 'sattva-dispatch');

// PowerShell adds one line break when it pipes a string to a program: drop at most one, never trim
export const oneBreak = (s) => (s.endsWith('\r\n') ? s.slice(0, -2) : s.endsWith('\n') ? s.slice(0, -1) : s);

export const runLine = (run, cwd, e = process.env) => (WIN
  ? spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', run], { cwd, env: e, encoding: 'utf8' })
  : spawnSync('sh', ['-c', run], { cwd, env: e, encoding: 'utf8' }));

// a program that leaves `mark` when it runs: a .cmd on win32, an executable sh script elsewhere (`name` without extension)
export function markerProgram(file, mark) {
  if (WIN) return write(`${file}.cmd`, `@echo ran> "${mark}"\r\n`);
  write(file, `#!/bin/sh\necho ran > '${mark}'\n`);
  chmodSync(file, 0o755);
  return file;
}

// a CLI that runs CAPTURE (argv and stdin into `out`): a .cmd on win32, an sh script elsewhere
export function captureProgram(file, out) {
  if (WIN) return write(`${file}.cmd`, `@"${process.execPath}" "${CAPTURE}" "${out}" %*\r\n`);
  write(file, `#!/bin/sh\nexec "${process.execPath}" "${CAPTURE}" "${out}" "$@"\n`);
  chmodSync(file, 0o755);
  return file;
}

export const withPath = (e, ...dirs) => ({ ...noPath(e), PATH: [...dirs, process.env.PATH].join(delimiter) });

export const SIGS = ['SIGINT', 'SIGTERM', 'SIGHUP'];

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export { alive };

export const stop = (...pids) => {
  for (const pid of pids.filter(Boolean)) {
    if (WIN) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    else try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
  }
};

export async function gone(pid, ms = 10000) {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(100)) if (!alive(pid)) return true;
  return !alive(pid);
}

// [agent pid, grandchild pid] from the file TREE writes; [] when it is not there (yet)
export const pidsIn = (f) => { try { return readFileSync(f, 'utf8').trim().split(' ').map(Number); } catch { return []; } };

export async function waitPids(f, ms = 20000) {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(100)) if (pidsIn(f).length === 2) return pidsIn(f);
  return pidsIn(f);
}

// an agent that starts a grandchild holding its stdout, writes "<pid> <grandchild pid>" to argv[2], prints a partial
// answer, then hangs — or, with `exit`, ends at once (exit code 0) while the grandchild keeps stdout open. On win32 the
// grandchild is detached: Node puts its other children in a job that dies with it, a CLI not written in Node does not
// (detached there keeps the parent link, so taskkill /T still finds it; on POSIX it would leave the process group)
export const TREE = write(join(tmp(), 'tree.mjs'), [
  'import { spawn } from "node:child_process";',
  'import { writeFileSync } from "node:fs";',
  'const g = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: ["ignore", "inherit", "inherit"], detached: process.platform === "win32" });',
  'writeFileSync(process.argv[2], `${process.pid} ${g.pid}`);',
  'process.stdout.write("partial answer\\n");',
  'if (process.argv[3] === "exit") g.unref(); else setInterval(() => {}, 1000);',
].join('\n'));

// a process that imports dispatch.mjs and calls runChild on TREE with a stand-in `kill` (`none` kills nothing, `direct`
// kills only the agent), timeout 1 s; prints { timedOut, timeout } and ends on its own — no process.exit
export const RUN_CHILD = write(join(tmp(), 'run-child.mjs'), [
  'const [url, agent, pids, how] = process.argv.slice(2);',
  'const { runChild } = await import(url);',
  'const kill = how === "none" ? () => false : (c) => { c.kill("SIGKILL"); return false; };',
  'const r = await runChild(process.execPath, [agent, pids], { cwd: process.cwd(), timeoutMs: 1000, env: process.env, kill });',
  'process.stdout.write(JSON.stringify({ timedOut: r.timedOut, timeout: r.timeout }));',
].join('\n'));

// a node process of its own; resolves on its exit (killed after limitMs) with its output and run time; `.pid` is set
export function runNode(args, { cwd, env: e = process.env, limitMs = 30000 } = {}) {
  let pid;
  const done = new Promise((res) => {
    const t0 = Date.now();
    const p = spawn(process.execPath, args, { cwd, env: e });
    pid = p.pid;
    let stdout = '';
    let stderr = '';
    p.stdout.on('data', (d) => { stdout += d; });
    p.stderr.on('data', (d) => { stderr += d; });
    const limit = setTimeout(() => stop(p.pid), limitMs);
    p.on('exit', (code) => {
      const ms = Date.now() - t0;
      clearTimeout(limit);
      setTimeout(() => { // output written before exit may still be in the pipe; a grandchild may hold it open
        p.stdout.destroy();
        p.stderr.destroy();
        let j = null;
        try { j = JSON.parse(stdout); } catch { /* not JSON */ }
        res({ status: code, stdout, stderr, j, ms });
      }, 300);
    });
  });
  done.pid = pid;
  return done;
}

export const SECOND = (ms) => `timed out after ${ms} ms; could not confirm that the agent stopped`;

export const LS = String.fromCharCode(0x2028);

export const PS = String.fromCharCode(0x2029);

export const BAD = String.fromCharCode(0xfffd);

export const LINES = new RegExp(`\\r\\n|[\\n\\r${LS}${PS}]`);

export const FAKE = '{"schema_version":1,"status":"completed"}';

export const MIB = 1024 * 1024;

export const LINE = 'x'.repeat(1023); // 1024 such lines with their \n are 1 MiB

export const ANSWER = `${LINE}\n`.repeat(1024);

export const MIB_AGENT = `process.stdout.write(${JSON.stringify(`${LINE}\n`)}.repeat(1024));`;

export const unquote = (s) => s.replace(/^\| /gm, ''); // the agent's output with the "| " prefix taken off (if any)

// an agent outside every repository from its source, run in auto for review
export const agentCfg = (claude, m, src, phase = {}) => {
  const file = write(join(tmp(), 'agent.mjs'), src);
  cfgIn(claude, { mode: 'auto', projects: [m], phases: { review: { agent: 'a', ...phase } }, agents: { a: { command: `"${process.execPath}" "${file}"` } } });
};

// a module for `node --import` that delays every write to the named streams of dispatch by 200 ms (the callback comes
// after the real write): a process.exit() right after a write loses it
export const delayModule = (...streams) => pathToFileURL(write(join(tmp(), 'delay.mjs'), [
  `for (const s of [${streams.map((n) => `process.${n}`).join(', ')}]) {`,
  '  const w = s.write.bind(s);',
  '  s.write = (...a) => { setTimeout(() => w(...a), 200); return true; };',
  '}',
].join('\n'))).href;

// runs node with its stdout and stderr on ONE pipe (fd 1 of this wrapper is given as both), like Bash mixing them
export const SHARED = write(join(tmp(), 'shared.mjs'), [
  'import { spawn } from "node:child_process";',
  'const c = spawn(process.execPath, process.argv.slice(2), { stdio: ["ignore", 1, 1] });',
  'c.on("exit", (code) => { process.exitCode = code ?? 1; });',
].join('\n'));

export const shared = (cwd, e, ...nodeArgs) => spawnSync(process.execPath, [SHARED, ...nodeArgs], { cwd, env: e, encoding: 'utf8', timeout: 60000, maxBuffer: 16 * MIB });

// the lines of the mixed output that start with `{` must be exactly one: the real result, and it comes last
export function oneResult(label, text) {
  const lines = text.split(LINES).filter(Boolean);
  const braces = lines.filter((l) => l.startsWith('{'));
  assert.equal(braces.length, 1, `${label}: ${braces.length} lines start with {`);
  assert.equal(lines.at(-1), braces[0], `${label}: the result is not the last line`);
  return JSON.parse(braces[0]);
}

// a reader of dispatch.mjs: `slow` pauses after every chunk, `close` destroys that stream at once
export function read(args, { cwd, env: e, slow = false, close = null }) {
  return new Promise((res) => {
    const p = spawn(process.execPath, args, { cwd, env: e });
    const got = { stdout: [], stderr: [] };
    for (const name of ['stdout', 'stderr']) {
      const s = p[name];
      if (name === close) { s.destroy(); continue; }
      s.on('data', (d) => {
        got[name].push(d);
        if (slow) { s.pause(); setTimeout(() => s.resume(), 10); }
      });
    }
    p.on('close', (status) => res({ status, stdout: Buffer.concat(got.stdout).toString('utf8'), stderr: Buffer.concat(got.stderr).toString('utf8') }));
  });
}

export const rev = (dir, ref) => git(dir, 'rev-parse', ref).stdout.trim();

// main: B (a.txt, keep.txt); feature: H (a.txt changed, b.txt new); O — a root commit with no history shared with H.
// The checkout stays on main.
export function prRepo() {
  const m = repo();
  write(join(m, 'keep.txt'), 'keep\n');
  git(m, 'add', '-A');
  git(m, 'commit', '-qm', 'B');
  const B = rev(m, 'HEAD');
  git(m, 'checkout', '-qb', 'feature');
  write(join(m, 'a.txt'), 'a2\n');
  write(join(m, 'b.txt'), 'b\n');
  git(m, 'add', '-A');
  git(m, 'commit', '-qm', 'H');
  const H = rev(m, 'HEAD');
  git(m, 'checkout', '-q', 'main');
  const O = git(m, 'commit-tree', `${B}^{tree}`, '-m', 'lone').stdout.trim();
  return { m, B, H, O };
}

// a partial copy (blob:none, no checkout: no file contents at all) of prRepo through file://, no network; then the source
// gets a commit H2 the copy does not have. A git without partial clone fails the test, it is not skipped.
export function partial() {
  const { m: src, B, H } = prRepo();
  git(src, 'config', 'uploadpack.allowFilter', 'true');
  git(src, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
  const dst = join(tmp(), 'copy');
  const c = git(tmp(), 'clone', '-q', '--no-checkout', '--filter=blob:none', '--no-local', pathToFileURL(src).href, dst);
  assert.equal(c.status, 0, `partial clone failed: ${c.stderr}`);
  git(src, 'checkout', '-q', 'feature');
  write(join(src, 'c.txt'), 'c\n');
  git(src, 'add', '-A');
  git(src, 'commit', '-qm', 'H2');
  return { dst, B, H, H2: rev(src, 'HEAD') };
}

// objects the copy lacks (reachable from its refs) and objects it holds; counting fetches nothing
export function objects(dir) {
  const e = { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none' };
  const m = spawnSync('git', ['-C', dir, 'rev-list', '--objects', '--missing=print', '--all'], { encoding: 'utf8', env: e });
  assert.equal(m.status, 0, m.stderr);
  const c = spawnSync('git', ['-C', dir, 'count-objects', '-v'], { encoding: 'utf8', env: e });
  const have = [...c.stdout.matchAll(/^(?:count|in-pack): (\d+)$/gm)].reduce((s, x) => s + Number(x[1]), 0);
  return { missing: m.stdout.split('\n').filter((l) => l.startsWith('?')).length, have };
}

// an agent that reads stdin, optionally runs `git show <spec>` where it was started, and reports both git variables it
// got and the exit code of git show — to the file argv[2] and to stdout — then exits with argv[4]
export const ENV_AGENT = write(join(tmp(), 'env-agent.mjs'), [
  'import { writeFileSync } from "node:fs";',
  'import { spawnSync } from "node:child_process";',
  'process.stdin.resume();',
  'process.stdin.on("end", () => {',
  '  const [out, spec, code] = process.argv.slice(2);',
  '  const show = spec && spec !== "-" ? spawnSync("git", ["show", spec], { encoding: "utf8" }).status : null;',
  '  const r = JSON.stringify({ lazy: process.env.GIT_NO_LAZY_FETCH ?? null, proto: process.env.GIT_ALLOW_PROTOCOL ?? null, show });',
  '  writeFileSync(out, r);',
  '  process.stdout.write(r + "\\n");',
  '  process.exitCode = Number(code || 0);',
  '});',
].join('\n'));

export const envAgent = (out, spec = '-', code = 0) => `"${process.execPath}" "${ENV_AGENT}" "${out}" "${spec}" ${code}`;

export const GIT_VARS = /^git_(no_lazy_fetch|allow_protocol)$/i;

export const noGitVars = (e) => Object.fromEntries(Object.entries(e).filter(([k]) => !GIT_VARS.test(k)));

export const allPhases = (projects, extra = {}) => ({ projects, phases: { check: { agent: 'codex' }, review: { agent: 'codex' }, verify: { agent: 'codex' } }, ...extra });

// runs a shown run line plus a report of both variables afterwards, in the same shell
export const runAndReport = (run, cwd, e) => runLine(WIN
  ? `${run}; "LAZY=[$env:GIT_NO_LAZY_FETCH] PROTO=[$env:GIT_ALLOW_PROTOCOL]"`
  : `${run}; echo "LAZY=[$GIT_NO_LAZY_FETCH] PROTO=[$GIT_ALLOW_PROTOCOL]"`, cwd, e);

export const ANSWER_NAME = /^dispatch-(check|review|verify)\.[0-9a-f]{16}\.answer\.md$/;

export const repoState = (dir) => git(dir, 'status', '--porcelain', '--ignored').stdout;

export const answerDir = (claude, root, phase = 'review') => dirname(D.promptPath({ dir: claude, root, phase }));

export const answersIn = (folder) => (existsSync(folder) ? readdirSync(folder).filter((n) => ANSWER_NAME.test(n)).sort() : []);

export const noFile = (f) => { try { lstatSync(f); return false; } catch { return true; } };

// a plan with both Sattva records (the Coverage line right after Project rules check, Status in the Level line of the
// header) and look-alikes of both elsewhere; committed together with its intent
export const PLANF = 'docs/p/plan.md';

export const PLAN_TEXT = [
  '# Plan: x', '', 'Level: M · Mode: feature · Status: implementing', 'Owner: t · Status: draft', '',
  '## Tasks', '- [ ] 1. thing — files: a.txt', '',
  '## Requirements Reconciliation', '| thing | intent — I-1 | test |', '',
  'Project rules check: read CLAUDE.md — MUST violations: none',
  'Coverage: 1/1 = 100% (partial counts 0.5) · verdict: PASS · 2026-12-01', '',
  '## Notes', 'Level: note · Status: implementing', 'Coverage: a look-alike, not right after the rules line', '',
].join('\n');

export function planRepo(dir) {
  const m = repo(dir);
  write(join(m, PLANF), PLAN_TEXT);
  write(join(m, 'docs', 'p', 'intent.md'), '# Intent\n- I-1 thing\n');
  git(m, 'add', '-A');
  git(m, 'commit', '-qm', 'plan');
  return m;
}

export const replaceIn = (m, rel, from, to) => {
  const f = join(m, rel);
  const text = readFileSync(f, 'utf8');
  assert.ok(text.includes(from), `${rel} has no ${from}`);
  writeFileSync(f, text.replace(from, to));
};

// I-25 binding: a manual answer saved to output_file is current; then one change → stale (or still current for the
// Sattva records and verify.md). The template has the plan, a submodule `sub`, a nested repository `nest` and a branch
// `basepoint` at the plan commit; every case works on its own copy.
export let TEMPLATE = null;

export function boundRepo() {
  if (!TEMPLATE) {
    const m = planRepo();
    git(m, 'branch', 'basepoint');
    const s = git(m, 'submodule', 'add', '-q', repo(), 'sub');
    assert.equal(s.status, 0, s.stderr);
    git(m, 'commit', '-qm', 'sub');
    mkdirSync(join(m, 'nest'));
    repo(join(m, 'nest'));
    TEMPLATE = m;
  }
  const d = join(tmp(), 'r');
  cpSync(TEMPLATE, d, { recursive: true });
  return d;
}

export const bindCfg = (m, over = {}) => {
  const entry = { agent: 'a', model: 'm1', ...over.phase };
  return { projects: [m], phases: { verify: entry, review: entry }, agents: { a: { command: 'codex exec -' }, b: { command: 'codex exec -' }, ...over.agents } };
};

export async function bindCase(label, steps, { expect = 'stale', setup = () => {}, phase = 'verify', opts = { plan: PLANF } } = {}) {
  const m = boundRepo();
  const claude = tmp();
  const ctx = { m, opts: { ...opts }, cfg: (over) => cfgIn(claude, bindCfg(m, over)) };
  ctx.cfg();
  setup(ctx);
  const call = () => D.dispatch(phase, { cwd: m, env: env(claude), ...ctx.opts });
  const first = await call();
  assert.equal(first.status, 'manual', `${label}: ${JSON.stringify(first)}`);
  assert.ok(first.output_file, `${label}: no answer place`);
  writeFileSync(first.output_file, 'ANSWER\n');
  assert.equal((await call()).answer, 'current', `${label}: before the change`);
  for (const [i, step] of [steps].flat().entries()) {
    step(ctx);
    const r = await call();
    assert.equal(r.answer, expect, `${label}, step ${i + 1}: ${JSON.stringify(r)}`);
    if (expect === 'stale') {
      assert.notEqual(r.output_file, first.output_file, label);
      assert.match(D.formatText(r), /^Answer: stale — /m, label);
      assert.match(r.instructions, /not used/, label);
    } else assert.equal(r.output_file, first.output_file, label);
  }
}

// the cases of the I-25 binding test: [label, step, options]; each is its own test in dispatch-protection-bind-N.test.mjs
export const BIND_CASES = (() => {
  const edit = (rel, text) => ({ m }) => write(join(m, rel), text);
  const editA = edit('a.txt', 'a2\n');
  const cases = [
    ['a tracked file edited', editA],
    ['git add', ({ m }) => git(m, 'add', 'a.txt'), { setup: editA }],
    ['a commit of code', ({ m }) => git(m, 'commit', '-qm', 'code'), { setup: (c) => { editA(c); git(c.m, 'add', 'a.txt'); } }],
    ['a new file', edit('new.txt', 'n\n')],
    ['the new file edited', edit('new.txt', 'n2\n'), { setup: edit('new.txt', 'n\n') }],
    ['a file deleted', ({ m }) => unlinkSync(join(m, 'a.txt'))],
    ['the plan: a task', ({ m }) => replaceIn(m, PLANF, '1. thing', '1. thing two')],
    ['the plan: a Reconciliation row', ({ m }) => replaceIn(m, PLANF, '| thing |', '| thing changed |')],
    ['the plan: a Coverage look-alike elsewhere', ({ m }) => replaceIn(m, PLANF, 'Coverage: a look-alike', 'Coverage: another look-alike')],
    ['the plan: a Status look-alike in the header', ({ m }) => replaceIn(m, PLANF, 'Owner: t · Status: draft', 'Owner: t · Status: final')],
    ['the plan: Status in a Level line outside the header', ({ m }) => replaceIn(m, PLANF, 'Level: note · Status: implementing', 'Level: note · Status: verified')],
    ['the intent', edit('docs/p/intent.md', '# Intent\n- I-1 other\n')],
    ['the same --base with another merge-base', ({ m }) => git(m, 'branch', '-f', 'basepoint', 'HEAD'), { opts: { plan: PLANF, base: 'basepoint' } }],
    ['another review target', (c) => { c.opts.diff = 'unstaged'; }, { phase: 'review', opts: { diff: 'staged' } }],
    ['the agent', (c) => c.cfg({ phase: { agent: 'b' } })],
    ['the model', (c) => c.cfg({ phase: { model: 'm2' } })],
    ['the command', (c) => c.cfg({ agents: { a: { command: 'codex exec --x -' } } })],
    ['a file inside the submodule', edit('sub/a.txt', 's2\n')],
    ['a file inside a nested repository', edit('nest/a.txt', 'n2\n')],
    ['a verify.md of another folder', edit('docs/other/verify.md', 'Verdict: FAIL\n')],
  ];
  if (!WIN) cases.push(['the exec bit', ({ m }) => chmodSync(join(m, 'a.txt'), 0o755)]);
  return cases;
})();

// AGENT (outside every repository) writes its first argument and ignores the rest; a project copy of it does the same,
// so whatever runs leaves the marker
export const AGENT_SRC = readFileSync(AGENT, 'utf8');

export const markCmd = (mk, rest = '') => `"${process.execPath}" "${AGENT}" "${mk}" ${rest}`.trim();

// a repository with project files: tools/judge.mjs (an AGENT copy), tools/cjudge.js (CommonJS, `node tools/cjudge` finds
// it), tools/a.json, tools/a.js, tools/a.txt, `my dir/b.txt` and `exec` (also an argument of the built-in codex command)
export function projectRepo() {
  const m = repo();
  write(join(m, 'tools', 'judge.mjs'), AGENT_SRC);
  write(join(m, 'tools', 'cjudge.js'), 'require("node:fs").writeFileSync(process.argv[2], "ran"); process.stdout.write("ok\\n");');
  for (const f of ['tools/a.json', 'tools/a.js', 'tools/a.txt', 'my dir/b.txt', 'exec']) write(join(m, f), '{}');
  return m;
}

// auto with `command(marker)` → project-file naming value `n` by its number only; nothing ran
export async function refused(label, cwd, command, n, { agent = 'x', model, projects = [cwd], opts = {}, claude = tmp() } = {}) {
  const mk = marker();
  const cfg = (mode) => ({ mode, projects, phases: { review: { agent, ...(model ? { model } : {}) } }, agents: { [agent]: { command: command(mk) } } });
  cfgIn(claude, cfg('auto'));
  const r = await D.dispatch('review', { diff: 'unstaged', cwd, env: env(claude), ...opts });
  assert.equal(r.reason, 'project-file', `${label}: ${JSON.stringify(r)}`);
  assert.equal(r.status, 'error', label);
  assert.ok(r.error.startsWith(`value ${n} of the command (0 is the program) points at a file of the project`), `${label}: ${r.error}`);
  assert.match(r.error, /keep the program and its scripts outside the project .* or use manual mode/, label);
  // the value itself is not in the text
  for (const s of [cwd, 'tools', 'a.json', 'a.js', 'a.txt', 'b.txt', 'judge', 'file:', 'homecli', 'main.mjs']) assert.ok(!r.error.includes(s), `${label}: ${s} in ${r.error}`);
  assert.ok(!existsSync(mk), `${label}: the command ran`);
  return { mk, claude, cfg };
}
