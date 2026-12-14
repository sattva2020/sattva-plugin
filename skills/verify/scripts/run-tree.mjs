// Runs one check with a time limit and ends the whole process tree of its own child (by PID, never by name): at the
// limit, and on POSIX also when the child ends. spawnSync's `timeout` kills only the direct child: on Windows cmd.exe
// dies and npm / node --test live on.
// Usage: node run-tree.mjs <ms> <file> [args...]   (SATTVA_TREE_SHELL=1: <file> is one command line for the shell)
// stdio is inherited, so the caller reads the check's own output. Two lines of stderr are this wrapper's own; collect.mjs
// reads them and cuts them out (readTags):
//   `sattva-run-tree: child <pid>` right after the start — when this wrapper is killed, collect ends that tree itself;
//   `sattva-run-tree: timeout | signal <name> | error <code>` last, when the check did not run to its end.
import { spawn, spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const TAG = 'sattva-run-tree: ';
const posix = process.platform !== 'win32';

export function killTree(pid) {
  if (!pid) return;
  if (posix) { try { process.kill(-pid, 'SIGKILL'); } catch { /* gone */ } } // the child leads its own process group
  else spawnSync('taskkill', ['/T', '/F', '/PID', String(pid)], { stdio: 'ignore' });
}

// The wrapper's lines out of a stderr text: the child's pid, the outcome as spawnSync would have reported it, the rest.
export function readTags(text) {
  let pid = 0, outcome = {};
  const rest = text.split('\n').filter((l) => {
    const m = l.replace(/\r$/, '').match(/^sattva-run-tree: (?:child (\d+)|(timeout)|signal (\S+)|error (\S+))$/);
    if (!m) return true;
    if (m[1]) pid = Number(m[1]);
    else if (m[2]) outcome = { status: null, error: { code: 'ETIMEDOUT' } };
    else if (m[3]) outcome = { status: null, signal: m[3] };
    else outcome = { status: null, error: { code: m[4], message: m[4] } };
    return false;
  });
  return { pid, outcome, stderr: rest.join('\n') };
}

function main() {
  const [ms, file, ...args] = process.argv.slice(2);
  const child = spawn(file, args, { stdio: 'inherit', shell: process.env.SATTVA_TREE_SHELL === '1', detached: posix });
  if (child.pid) process.stderr.write(`${TAG}child ${child.pid}\n`);
  let timedOut = false, done = false;
  const timer = setTimeout(() => { timedOut = true; killTree(child.pid); }, Number(ms));
  const end = (outcome, code) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    if (outcome) process.stderr.write(`${TAG}${outcome}\n`);
    process.exitCode = code; // no process.exit(): stderr is flushed before the wrapper ends
  };
  child.on('error', (e) => end(`error ${e.code || 'EUNKNOWN'}`, 1));
  child.on('exit', (code, signal) => {
    if (posix) killTree(child.pid); // what the check left in its process group ends with it
    end(timedOut ? 'timeout' : signal ? `signal ${signal}` : '', code ?? 1);
  });
}

const self = fileURLToPath(import.meta.url);
if (process.argv[1] && resolve(process.argv[1]).toLowerCase() === self.toLowerCase()) main();
