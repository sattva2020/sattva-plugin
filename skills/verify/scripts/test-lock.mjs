// original Sattva file (MIT)
// Sattva · test-lock — one test run per machine.
// CLI:  test-lock.mjs <cmd> [args…]   runs <cmd> while holding the machine lock; `node` means this node binary.
// Exit: the command's own code · 2 usage · 75 busy (another test run holds the lock past the wait) · 1 cannot start.
// The lock is the file ~/.sattva-test.lock (home, not the temp dir: temp dirs differ between sessions) holding only
// {"pid","since"} — no path, no project name. Env: SATTVA_TEST_WAIT_MS (wait, default 30 min), SATTVA_TEST_LOCK_FILE
// (another file, for tests), SATTVA_TEST_LOCK_HELD=<pid> (nested run: the owner's pid, the lock is not taken twice).
// Beside it, the folder <lock file>.d holds one <pid>.json per process that runs or waits: {"since","session"} where
// session is the app's id of the session (CLAUDE_CODE_HOST_SESSION_ID) or null — no path, no name, no project. The side
// panel reads it (readQueue). It is only a note: a failure to write it never touches the run.
import { mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { constants, homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const DEFAULT_WAIT_MS = 1_800_000;
const MAX_AGE_MS = 2 * 3_600_000; // a pid can be reused: an owner older than this is stale even when its pid lives
const UNREADABLE_MS = 10_000;

export const lockPath = (env = process.env) => env.SATTVA_TEST_LOCK_FILE || join(homedir(), '.sattva-test.lock');

// → { pid, since } | { pid: null, since: null, unreadable: true, ageMs } | null (no file)
export function readLock(env = process.env) {
  const file = lockPath(env);
  let text;
  try { text = readFileSync(file, 'utf8'); } catch { return null; }
  try {
    const o = JSON.parse(text);
    if (Number.isInteger(o.pid) && o.pid > 0 && typeof o.since === 'string') return { pid: o.pid, since: o.since };
  } catch { /* falls through */ }
  let ageMs = 0;
  try { ageMs = Date.now() - statSync(file).mtimeMs; } catch { return null; }
  return { pid: null, since: null, unreadable: true, ageMs };
}

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

export function stale(l) {
  if (l.unreadable) return l.ageMs > UNREADABLE_MS;
  if (!alive(l.pid)) return true;
  const t = Date.parse(l.since);
  return !Number.isFinite(t) || Date.now() - t > MAX_AGE_MS;
}

export const queueDir = (env = process.env) => `${lockPath(env)}.d`;
const SESSION = /^local_[\w-]+$/;
const sessionOf = (v) => (typeof v === 'string' && SESSION.test(v) ? v : null);
const old = (since) => { const t = Date.parse(since); return !Number.isFinite(t) || Date.now() - t > MAX_AGE_MS; };

// since null: the file is half written (or not ours), it is left alone and not counted
function records(env) {
  const dir = queueDir(env);
  let names = [];
  try { names = readdirSync(dir); } catch { return []; }
  return names.flatMap((n) => {
    const pid = Number(n.match(/^(\d+)\.json$/)?.[1]);
    if (!pid) return [];
    const file = join(dir, n);
    try {
      const o = JSON.parse(readFileSync(file, 'utf8'));
      return [{ pid, file, since: typeof o.since === 'string' ? o.since : null, session: sessionOf(o.session) }];
    } catch { return [{ pid, file, since: null, session: null }]; }
  });
}
const drop = (file) => { try { unlinkSync(file); } catch { /* gone already, or a folder that cannot be made */ } };
function note(env, since) {
  try {
    mkdirSync(queueDir(env), { recursive: true });
    for (const r of records(env)) if (!alive(r.pid) || (r.since !== null && old(r.since))) drop(r.file);
    writeFileSync(join(queueDir(env), `${process.pid}.json`), JSON.stringify({ since, session: sessionOf(env.CLAUDE_CODE_HOST_SESSION_ID) }));
  } catch { /* a note for the panel only */ }
}
const unnote = (env) => drop(join(queueDir(env), `${process.pid}.json`));

// → { run: { since, session } | null, queue: [{ since, session }] }: who holds the lock and who waits, oldest first
export function readQueue(env = process.env) {
  const l = readLock(env);
  if (!l) return { run: null, queue: [] };
  const owner = !l.unreadable && !stale(l) ? l : null;
  const all = records(env).filter((r) => r.since !== null && !old(r.since) && alive(r.pid));
  return {
    run: owner ? { since: owner.since, session: all.find((r) => r.pid === owner.pid)?.session ?? null } : null,
    queue: all.filter((r) => r.pid !== owner?.pid).sort((a, b) => Date.parse(a.since) - Date.parse(b.since)).map(({ since, session }) => ({ since, session })),
  };
}

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// → { ok: true, release, nested } | { ok: false, pid, since }
export function acquire({ env = process.env, waitMs, log = (m) => process.stderr.write(m + '\n') } = {}) {
  const file = lockPath(env);
  const limit = waitMs ?? (Number(env.SATTVA_TEST_WAIT_MS) || DEFAULT_WAIT_MS);
  const end = Date.now() + limit;
  let told = false;
  for (;;) {
    const now = new Date().toISOString();
    const body = JSON.stringify({ pid: process.pid, since: now });
    try {
      writeFileSync(file, body, { flag: 'wx' });
      note(env, now);
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        unnote(env);
        const l = readLock(env);
        if (l && l.pid === process.pid) { try { unlinkSync(file); } catch { /* gone */ } }
      };
      process.on('exit', release);
      return { ok: true, release, nested: false };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    const l = readLock(env);
    if (!l) continue; // released between the two calls
    if (stale(l)) {
      // ponytail: two runs taking over the same stale lock at once can both win — worst case two runs together
      try { unlinkSync(file); } catch { /* the other run took it */ }
      continue;
    }
    if (env.SATTVA_TEST_LOCK_HELD && Number(env.SATTVA_TEST_LOCK_HELD) === l.pid) {
      return { ok: true, release() {}, nested: true };
    }
    if (Date.now() >= end) { unnote(env); return { ok: false, pid: l.pid ?? 'unknown', since: l.since ?? 'unknown' }; }
    if (!told) {
      told = true;
      note(env, now);
      process.on('exit', () => unnote(env));
      log(`sattva: waiting for the test run of pid ${l.pid ?? 'unknown'} (since ${l.since ?? 'unknown'}), at most ${Math.round(limit / 60000)} min`);
    }
    sleep(Math.min(1000, Math.max(50, end - Date.now())));
  }
}

function main(argv) {
  if (!argv.length) {
    process.stderr.write('usage: test-lock.mjs <command> [args…]\n');
    return 2;
  }
  const lock = acquire({});
  if (!lock.ok) {
    process.stderr.write(`sattva: busy — pid ${lock.pid}, since ${lock.since}\n`);
    return 75;
  }
  try {
    const cmd = argv[0] === 'node' ? process.execPath : argv[0];
    const held = lock.nested ? process.env.SATTVA_TEST_LOCK_HELD : String(process.pid);
    const r = spawnSync(cmd, argv.slice(1), { stdio: 'inherit', shell: false, windowsHide: true, env: { ...process.env, SATTVA_TEST_LOCK_HELD: held } });
    if (r.error) {
      process.stderr.write(`sattva: cannot start the command (${r.error.code || 'error'})\n`);
      return 1;
    }
    if (r.status !== null) return r.status;
    if (process.platform === 'win32') return 1;
    return 128 + (constants.signals[r.signal] || 1);
  } finally {
    lock.release();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
