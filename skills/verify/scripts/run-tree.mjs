// Runs one check with a time limit and ends the whole process tree of its own child (by PID, never by name): at the
// limit, and on POSIX also when the child ends. spawnSync's `timeout` kills only the direct child: on Windows cmd.exe
// dies and npm / node --test live on.
// Usage: node run-tree.mjs <ms> <file> [args...]   (SATTVA_TREE_SHELL=1: <file> is one command line for the shell)
// SATTVA_TREE_LOG=<prefix>: the check writes its stdout to <prefix>.out and its stderr to <prefix>.err, whole; without it
// stdio is inherited. With the log the wrapper also ends a check that is stuck or that nobody needs any more:
//   SATTVA_TREE_IDLE_MS — neither file grew for so long; SATTVA_TREE_MAX_MB — both files together are over this size;
//   SATTVA_TREE_BEAT=<file> — whoever waits for the run touches this file, and once it is older than SATTVA_TREE_ORPHAN_MS
//   (20 min) nobody waits. None of the SATTVA_TREE_* variables reach the check itself. Two lines of stderr are this wrapper's own; collect.mjs
// reads them and cuts them out (readTags):
//   `sattva-run-tree: child <pid>` right after the start — when this wrapper is killed, collect ends that tree itself;
//   `sattva-run-tree: timeout | idle | signal <name> | error <code>` last (ENOBUFS: over the size, EORPHAN: nobody waits), when the check did not run to its end.
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, openSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const TAG = 'sattva-run-tree: ';
const posix = process.platform !== 'win32';

export function killTree(pid) {
  if (!pid) return;
  if (posix) { try { process.kill(-pid, 'SIGKILL'); } catch { /* gone */ } } // the child leads its own process group
  else spawnSync('taskkill', ['/T', '/F', '/PID', String(pid)], { stdio: 'ignore', windowsHide: true });
}

// The wrapper's lines out of a stderr text: the child's pid, the outcome as spawnSync would have reported it, the rest.
export function readTags(text) {
  let pid = 0, outcome = {};
  const rest = text.split('\n').filter((l) => {
    const m = l.replace(/\r$/, '').match(/^sattva-run-tree: (?:child (\d+)|(timeout)|(idle)|signal (\S+)|error (\S+))$/);
    if (!m) return true;
    if (m[1]) pid = Number(m[1]);
    else if (m[2]) outcome = { status: null, error: { code: 'ETIMEDOUT' } };
    else if (m[3]) outcome = { status: null, error: { code: 'EIDLE' } };
    else if (m[4]) outcome = { status: null, signal: m[4] };
    else outcome = { status: null, error: { code: m[5], message: m[5] } };
    return false;
  });
  return { pid, outcome, stderr: rest.join('\n') };
}

function main() {
  const [ms, file, ...args] = process.argv.slice(2);
  const { SATTVA_TREE_LOG: log, SATTVA_TREE_BEAT: beat, SATTVA_TREE_SHELL: shell } = process.env;
  const idle = Number(process.env.SATTVA_TREE_IDLE_MS) || Infinity;
  const maxBytes = (Number(process.env.SATTVA_TREE_MAX_MB) || Infinity) * 1024 * 1024;
  const orphan = Number(process.env.SATTVA_TREE_ORPHAN_MS) || 1_200_000;
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('SATTVA_TREE_')));
  const logs = log ? [`${log}.out`, `${log}.err`] : [];
  const fds = logs.map((f) => openSync(f, 'w'));
  const child = spawn(file, args, { stdio: log ? ['ignore', ...fds] : 'inherit', shell: shell === '1', detached: posix, windowsHide: true, env });
  fds.forEach((fd) => closeSync(fd)); // the child has its own copies
  if (child.pid) process.stderr.write(`${TAG}child ${child.pid}\n`);
  let cut = '', done = false; // why this wrapper ended the check
  const stop = (why) => { if (cut || done) return; cut = why; killTree(child.pid); };
  const timer = setTimeout(() => stop('timeout'), Number(ms));
  const bytes = () => logs.reduce((n, f) => { try { return n + statSync(f).size; } catch { return n; } }, 0);
  let size = 0, grown = Date.now();
  const look = () => {
    const now = bytes();
    if (now !== size) { size = now; grown = Date.now(); }
    if (size > maxBytes) return stop('error ENOBUFS');
    if (Date.now() - grown > idle) return stop('idle');
    if (beat) { try { if (Date.now() - statSync(beat).mtimeMs > orphan) stop('error EORPHAN'); } catch { /* no such file: no one to ask */ } }
  };
  const watch = log ? setInterval(look, Math.max(50, Math.min(1000, idle / 4))) : null;
  const end = (outcome, code) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    clearInterval(watch);
    if (outcome) process.stderr.write(`${TAG}${outcome}\n`);
    process.exitCode = code; // no process.exit(): stderr is flushed before the wrapper ends
  };
  child.on('error', (e) => end(`error ${e.code || 'EUNKNOWN'}`, 1));
  child.on('exit', (code, signal) => {
    if (posix) killTree(child.pid); // what the check left in its process group ends with it
    if (!cut && bytes() > maxBytes) cut = 'error ENOBUFS'; // it ended between two looks
    end(cut || (signal ? `signal ${signal}` : ''), code ?? 1);
  });
}

const self = fileURLToPath(import.meta.url);
if (process.argv[1] && resolve(process.argv[1]).toLowerCase() === self.toLowerCase()) main();
