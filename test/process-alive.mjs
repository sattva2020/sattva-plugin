// Is a process alive, for the tests that check that a process tree ends. One function for every such test.
// Linux: a process that has ended but is not yet reaped (state Z in /proc/<pid>/stat) is dead: it runs nothing, and on a machine
// whose PID 1 reaps orphans slowly (the cloud: ~2 s) it stays a zombie long after it ended. Windows and macOS: kill(pid, 0) alone.
import { readFileSync } from 'node:fs';

const zombie = (pid) => {
  if (process.platform !== 'linux') return false;
  try { const s = readFileSync(`/proc/${pid}/stat`, 'utf8'); return s.slice(s.lastIndexOf(')') + 2, s.lastIndexOf(')') + 3) === 'Z'; }
  catch { return false; } // no /proc entry: kill(pid, 0) decides
};
export const alive = (pid) => {
  try { process.kill(pid, 0); } catch (e) { return e.code === 'EPERM'; }
  return !zombie(pid);
};
