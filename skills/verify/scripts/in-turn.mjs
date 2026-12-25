#!/usr/bin/env node
// original Sattva file (MIT)
// Sattva · in-turn — run a long verify script and wait for it in parts, all inside one turn of the agent. A skill keeps its
// model only to the end of the turn; a turn woken by a background notification goes on with the model of the session. So a
// long run is never a background command of the agent: the same call is repeated, each one shorter than the 10-minute limit.
// CLI (from the repo root):  in-turn.mjs [--start] <collect.mjs | red-in-base.mjs | dispatch.mjs> [args…]
//   prints the output of the script and returns its exit code, or `still running: … run the same command again` (exit 0);
//   --start: start it and return at once; the same command without --start gives the result.
// The run is a process of its own: it outlives a call that was stopped, and the next call attaches to it. When nobody asks
// for it any more, run-tree.mjs ends the tests (SATTVA_TREE_BEAT). SATTVA_TURN_MS: how long one call waits (9 min).
// A result is given only for the code it was made on. The job remembers the content of the files at its start: a file changed
// since → it is stopped and started again, once. Changed during that second run too (tests that rewrite a file of the
// project, or one more edit) → the result comes with a `cap: PASS-UNPROVEN` line. New files do not stop a run, and neither do
// untracked data files (reports, logs): tests and other programs write them; collect.mjs names the ones it left out.
// A job is a folder <git folder>/sattva-tests/jobs/<sha1 of the command>: job.json (pid, head, at, again), code.json (path →
// content at the start), out, err, alive, beat, done (exit code, the files changed during the job, the content of everything at its end).
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync, writeSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { git, logPrefix } from './collect.mjs';
import { SOURCE, codeNow, content, digest, noEnvFiles } from './run-record.mjs';
import { killTree } from './run-tree.mjs';

const SELF = fileURLToPath(import.meta.url);
const SCRIPTS = ['collect.mjs', 'red-in-base.mjs', 'dispatch.mjs'];
const TURN_MS = Number(process.env.SATTVA_TURN_MS) || 540_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text = (f) => { try { return readFileSync(f, 'utf8'); } catch { return ''; } };
const json = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
const age = (f) => { try { return Date.now() - statSync(f).mtimeMs; } catch { return Infinity; } };
const touch = (f, t = new Date()) => { try { utimesSync(f, t, t); } catch { /* the job is gone */ } };
const lastLine = (s) => stripVTControlCharacters(s).split(/\r?\n/).filter((l) => l.trim()).at(-1)?.trim().slice(0, 200);
const remove = (dir) => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* a file is still open */ } };

const head = (cwd) => { try { return git(cwd, 'rev-parse', 'HEAD'); } catch { return ''; } };
const planOf = (args) => (args.find((a) => /\.md$/.test(a)) || 'docs/none/plan.md').replace(/\\/g, '/');
// everything a finished report speaks of, the plan and the intent too; the second opinion does not read verify.md
// left: data files written during the run; a log goes on growing after it
const state = (cwd, [script, ...args], left = []) => {
  try { return digest([...content(cwd, [...noEnvFiles(cwd), ...(script === 'dispatch.mjs' ? [`:(exclude)${dirname(planOf(args))}/verify.md`] : [])]).seen].filter(([f]) => !left.includes(f))); } catch { return ''; }
};
// the code alone: the folder of the plan is not code, untracked data is not either
const code = (cwd, args) => {
  try { const { seen, loose } = codeNow(cwd, planOf(args)); return Object.fromEntries([...seen].filter(([f]) => !loose.has(f) || SOURCE.test(f))); } catch { return {}; }
};
// the untracked data files
const loose = (cwd) => {
  try { const all = content(cwd, noEnvFiles(cwd)); return Object.fromEntries([...all.seen].filter(([f]) => all.loose.has(f) && !SOURCE.test(f))); } catch { return {}; }
};
const changed = (was, now) => Object.keys(was || {}).filter((f) => was[f] !== now[f]);
// a pid can be reused after a restart of the machine: the job also touches its `alive` file every second
const running = (dir, job) => { try { process.kill(job.pid, 0); } catch (e) { if (e.code !== 'EPERM') return false; } return age(join(dir, 'alive')) < 60_000; };

// the job itself, detached from every call
function work(dir, script, args) {
  const cwd = process.cwd();
  const alive = join(dir, 'alive');
  const was = code(cwd, args), data = loose(cwd);
  writeFileSync(join(dir, 'code.tmp'), JSON.stringify(was));
  renameSync(join(dir, 'code.tmp'), join(dir, 'code.json'));
  const timer = setInterval(() => touch(alive), 1000);
  // Windows: this process has no console, so a program started from it without windowsHide opens a window on the user's screen;
  // and windowsHide works only with pipes, not with files given as stdout, so the output goes through this process.
  const fds = ['out', 'err'].map((f) => openSync(join(dir, f), 'w'));
  const child = spawn(process.execPath, [join(dirname(SELF), script), ...args], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, SATTVA_TREE_BEAT: join(dir, 'beat') } });
  [child.stdout, child.stderr].forEach((s, i) => s.on('data', (b) => writeSync(fds[i], b)));
  // new source may be an edit too; other new files are what the tests leave
  const moved = () => { const now = code(cwd, args); return [...changed(was, now), ...Object.keys(now).filter((f) => !(f in was) && SOURCE.test(f))]; };
  const left = () => { const now = loose(cwd); return Object.keys(now).filter((f) => now[f] !== data[f]); };
  let over = false;
  const end = (code) => {
    if (over) return;
    over = true;
    clearInterval(timer);
    fds.forEach((fd) => closeSync(fd));
    writeFileSync(join(dir, 'done.tmp'), JSON.stringify({ code, moved: moved(), left: left(), state: state(cwd, [script, ...args], left()) }));
    renameSync(join(dir, 'done.tmp'), join(dir, 'done')); // whole or not at all
  };
  child.on('error', () => end(1));
  child.on('close', (code) => end(code ?? 1));
}

// Started through a process that ends at once: then the job is not in the process tree of this call, and stopping the call
// (Esc, on Windows with its whole tree) leaves the job alive.
function start(cwd, dir, command, again = false) {
  remove(dir);
  if (existsSync(join(dir, 'done'))) throw new Error(`cannot remove the result of an earlier run: ${dir}`); // never shown as a new one
  mkdirSync(dirname(dir), { recursive: true });
  try { mkdirSync(dir); } catch (e) { if (e.code === 'EEXIST') return; throw e; } // another call has just started it
  for (const f of ['alive', 'beat']) writeFileSync(join(dir, f), '');
  spawnSync(process.execPath, [SELF, '--spawn', dir, ...command], { cwd, stdio: 'ignore', windowsHide: true, env: { ...process.env, SATTVA_TURN_AGAIN: again ? '1' : '' } });
}
function detach(dir, command) {
  const w = spawn(process.execPath, [SELF, '--job', dir, ...command], { detached: true, stdio: 'ignore', windowsHide: true });
  writeFileSync(join(dir, 'job.json'), JSON.stringify({ pid: w.pid, head: head(process.cwd()), at: Date.now(), again: !!process.env.SATTVA_TURN_AGAIN }));
  w.unref();
}

// A run for older code. An old beat makes run-tree.mjs end the tests itself, with everything they started; what is
// left of the job after that is ended by its pid.
async function stop(dir, job) {
  touch(join(dir, 'beat'), new Date(0));
  for (const end = Date.now() + 10_000; Date.now() < end && running(dir, job) && !existsSync(join(dir, 'done'));) await sleep(100);
  if (running(dir, job)) killTree(job.pid);
}

async function main(argv) {
  if (argv[0] === '--spawn') { detach(argv[1], argv.slice(2)); return 0; }
  if (argv[0] === '--job') { work(argv[1], argv[2], argv.slice(3)); return undefined; }
  const only = argv[0] === '--start';
  const command = only ? argv.slice(1) : argv;
  if (!SCRIPTS.includes(command[0])) {
    process.stderr.write(`usage: in-turn.mjs [--start] <${SCRIPTS.join(' | ')}> [args…]\n`);
    return 2;
  }
  const cwd = process.cwd();
  const dir = join(dirname(logPrefix(cwd, 'test')), 'jobs', createHash('sha1').update(JSON.stringify(command)).digest('hex'));
  const file = (f) => join(dir, f);

  // what there is of this command now: a result to give, a run to wait for, or nothing that fits the code → a new run
  // waited: the run ended while this call was waiting for it, so only what changed in the code during the run matters
  const settle = async (waited = false) => {
    if (existsSync(dir) && !existsSync(file('job.json'))) await sleep(3000); // it is being started by another call, or that call died
    const job = json(file('job.json'));
    const done = json(file('done'));
    const own = command[0] !== 'dispatch.mjs'; // dispatch.mjs checks by itself that the code stayed the same
    if (!job) start(cwd, dir, command);
    else if (done) {
      if (job.head !== head(cwd) || (!waited && done.state !== state(cwd, command, done.left))) start(cwd, dir, command);
      else if (own && done.moved.length && !job.again) start(cwd, dir, command, true);
      else return done;
    } else if (!running(dir, job)) start(cwd, dir, command, job.again);
    else if (job.head !== head(cwd)) { await stop(dir, job); start(cwd, dir, command); }
    else if (own && !job.again && changed(json(file('code.json')), code(cwd, command.slice(1))).length) { await stop(dir, job); start(cwd, dir, command, true); }
    return null;
  };
  let result = await settle();
  if (only) { console.log('started: run the same command without --start to get the result'); return 0; }

  for (const end = Date.now() + TURN_MS; ;) {
    touch(file('beat'));
    if (!result && existsSync(file('done'))) result = await settle(true);
    if (result) {
      if (result.moved.length && command[0] === 'collect.mjs') console.log(`cap: PASS-UNPROVEN — files changed while the checks ran: ${result.moved.slice(0, 5).map((f) => `\`${f}\``).join(', ')}${result.moved.length > 5 ? ', …' : ''}`);
      process.stdout.write(text(file('out')));
      process.stderr.write(text(file('err')));
      remove(dir);
      return result.code;
    }
    const j = json(file('job.json'));
    if (j && !running(dir, j) && !existsSync(file('done'))) {
      console.log('error: the run was stopped before its end — run the same command again');
      remove(dir);
      return 1;
    }
    if (Date.now() >= end) break;
    await sleep(Math.min(500, Math.max(50, end - Date.now())));
  }
  const at = json(file('job.json'))?.at ?? Date.now();
  // the check that is running now writes its log; before it there may be a wait for the test lock, which goes to err
  const log = ['test', 'touched', 'base', 'build', 'lint'].map((k) => `${logPrefix(cwd, k)}.out`).filter((f) => Date.now() - age(f) >= at).sort((a, b) => age(a) - age(b))[0];
  const last = (log && lastLine(text(log))) || lastLine(text(file('err'))) || 'none yet';
  console.log(`still running: ${Math.round((Date.now() - at) / 1000)} s; last output: ${last}; run the same command again`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]).toLowerCase() === SELF.toLowerCase()) {
  main(process.argv.slice(2)).then((code) => { if (code !== undefined) process.exitCode = code; },
    (e) => { console.log(`error: ${e.message}`); process.exitCode = 1; });
}
