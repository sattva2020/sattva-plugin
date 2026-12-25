// The per-file record of green test runs (plan fast-tests, Task 3): which test file passed on what, so `npm test` can count
// a file instead of running it again. Used by test/run.mjs. An entry holds every fact of the repository the test asked for
// (test/trace-reads.mjs): the content of a file or a module, the names in a folder, "it is there", "it is not there". The same
// answers to the same questions give the same run, so the entry counts while every fact is the same — in any worktree. A test
// that did something the tracer cannot see into (`opaque`) counts only while the whole repository is the same.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';

export const MAX_AGE_MS = 7 * 24 * 3600 * 1000;
export const MAX_ENTRIES = 4;
const VERSION = 2; // of the record: version 1 had only the facts of documents and one key for the whole code

const sha = (b) => createHash('sha256').update(b).digest('hex');

export function recordPath(root) {
  if (process.env.SATTVA_TEST_RECORD) return process.env.SATTVA_TEST_RECORD;
  const r = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: root, encoding: 'utf8' });
  if (r.status !== 0 || !r.stdout.trim()) return null;
  return join(r.stdout.trim(), 'sattva-test-record-2.json'); // a worktree with the older runner keeps its own file
}

// tracked and untracked (not ignored) files that exist on disk
export function listFiles(root) {
  const r = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status !== 0) return [];
  return [...new Set(r.stdout.split('\0').filter(Boolean))].filter((f) => { try { return statSync(join(root, f)).isFile(); } catch { return false; } }).sort();
}

// With core.autocrlf the same commit lies on disk with LF in one worktree and with CRLF in another (a file written by a tool,
// a file checked out by git), and git calls them equal: so does the record. Without it the bytes are what they are.
const eolOf = new Map();
function eol(root) {
  if (!eolOf.has(root)) eolOf.set(root, /^(true|input)$/i.test((spawnSync('git', ['config', '--get', 'core.autocrlf'], { cwd: root, encoding: 'utf8' }).stdout || '').trim()));
  return eolOf.get(root);
}
function bytes(root, f) {
  const b = readFileSync(join(root, f));
  return !eol(root) || !b.includes('\r\n') || b.includes(0) ? b : Buffer.from(b.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
}
// the content of a file of the repository; memo: one Map for one look at the disk
export function contentHash(root, f, memo = new Map()) {
  if (!memo.has(f)) memo.set(f, sha(bytes(root, f)));
  return memo.get(f);
}
// what every test depends on without asking for it: the runner with its preloads, and package.json, which node reads by itself to
// load a module (without the version: a release changes it, and a test that reads it has the fact of the whole file)
const BASE = ['run.mjs', 'run-fast.mjs', 'test-record.mjs', 'trace-reads.mjs', 'test-env.mjs', 'feedback-off.mjs'].map((f) => `test/${f}`);
export function baseHash(root) {
  const of = (f) => { try { return bytes(root, f).toString('latin1'); } catch { return 'absent'; } };
  return sha([...BASE.map(of), of('package.json').replace(/("version"\s*:\s*")[^"]*(")/, '$1$2')].map(sha).join());
}
// the whole repository, tracked and not ignored: for an opaque entry
export function allHash(root, files, memo = new Map()) {
  const h = createHash('sha256');
  for (const f of [...files].sort()) h.update(f + '\0' + contentHash(root, f, memo) + '\n');
  return h.digest('hex');
}
export const testHash = (root, name) => sha(bytes(root, `test/${name}`));

const SKIP_VARS = new Set(['SATTVA_TEST_LOCK_HELD', 'SATTVA_FEEDBACK', 'SATTVA_TEST_RECORD']);
// the global git config that test/test-env.mjs includes: commit.gpgsign or core.hooksPath there change what the tests' commits do
const gitConfigs = () => [join(homedir(), '.gitconfig'), join(homedir(), '.config', 'git', 'config')];
// the programs a test or a script of the plugin takes from PATH: which of them a shell finds changes what a test does
// (PowerShell has no grep, and its bash is WSL), so a run in one shell does not count in the other
const TOOLS = ['bash', 'gitleaks', 'grep', 'npm', 'powershell', 'python', 'python3', 'sh'];
const EXT = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
function onPath(name) {
  for (const d of String(process.env.PATH || process.env.Path || '').split(delimiter)) {
    if (!d) continue;
    for (const x of EXT) {
      const p = join(d, name + x);
      // POSIX: /bin/sh and /usr/bin/sh can be one file; Windows: git's bin\bash.exe and usr\bin\bash.exe are two programs
      try { if (statSync(p).isFile()) return process.platform === 'win32' ? p.toLowerCase() : realpathSync(p); } catch { /* not there */ }
    }
  }
  return 'absent';
}
export function envKey(over = {}) {
  const git = (spawnSync('git', ['--version'], { encoding: 'utf8' }).stdout || '').trim();
  const vars = Object.keys(process.env).filter((k) => k.startsWith('SATTVA_') && !SKIP_VARS.has(k) && !k.startsWith('SATTVA_TRACE_')).sort().map((k) => `${k}=${process.env[k]}`);
  const cfg = createHash('sha256');
  for (const f of gitConfigs()) { try { cfg.update(readFileSync(f)); } catch { cfg.update('absent'); } cfg.update('\0'); }
  vars.push(`gitconfig=${cfg.digest('hex').slice(0, 16)}`);
  const tools = Object.fromEntries(TOOLS.map((n) => [n, onPath(n)]));
  return { node: process.version, git, platform: `${process.platform}-${process.arch}`, vars, tools, ...over };
}

// The current value of every fact of an entry. The key says what was asked:
//   <path>       the content: f:<sha> of a file, d:<sha of the names> of a folder
//   ?<path>      is it there:  here
//   =<path>      stat:         f:<sha> | dir
//   git:<ref>    the commit a tag of this repository, or HEAD, names;  git:*  HEAD with its branch, the index and all refs
// each of them: absent. A path is relative to the root, or absolute outside it.
export function readFacts(root, reads, memo = new Map()) {
  const out = {};
  for (const k of Object.keys(reads)) {
    if (!memo.has('fact ' + k)) memo.set('fact ' + k, fact(root, k, memo));
    out[k] = memo.get('fact ' + k);
  }
  return out;
}
export const pathOf = (key) => (key.startsWith('git:') ? null : key.replace(/^[?=]/, ''));
function fact(root, key, memo) {
  if (key === 'git:*') {
    return sha([['rev-parse', 'HEAD'], ['symbolic-ref', '-q', 'HEAD'], ['ls-files', '-s'], ['for-each-ref']]
      .map((a) => spawnSync('git', a, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 }).stdout).join('\0'));
  }
  if (key.startsWith('git:')) {
    const r = spawnSync('git', ['rev-parse', '-q', '--verify', `${key.slice(4)}^{commit}`], { cwd: root, encoding: 'utf8' });
    return r.status === 0 ? r.stdout.trim() : 'absent';
  }
  const p = pathOf(key), own = !isAbsolute(p), abs = own ? join(root, p) : p;
  try {
    if (key[0] === '?') return existsSync(abs) ? 'here' : 'absent';
    if (statSync(abs).isDirectory()) return key[0] === '=' ? 'dir' : 'd:' + sha(readdirSync(abs, { withFileTypes: true }).map((e) => e.name + (e.isDirectory() ? '/' : '')).sort().join('\n'));
    return 'f:' + (own ? contentHash(root, p, memo) : sha(readFileSync(abs)));
  } catch (e) { return ['ENOENT', 'ENOTDIR'].includes(e.code) ? 'absent' : `unreadable ${Date.now()}`; } // equal to nothing
}

export function load(root) {
  const p = recordPath(root);
  if (!p || !existsSync(p)) return { files: {}, reason: 'no record' };
  try {
    const j = JSON.parse(readFileSync(p, 'utf8'));
    if (!j || j.version !== VERSION || typeof j.files !== 'object' || j.files === null) return { files: {}, reason: 'record unreadable' };
    return { files: j.files };
  } catch { return { files: {}, reason: 'record unreadable' }; }
}

// true, or the reason the entry cannot be counted. cur = { root, env, base, test, all, memo }; `all` may be a function (only asked for an opaque entry)
export function valid(entry, now, cur) {
  try {
    const age = now - Date.parse(entry.date);
    if (!(age >= -3600e3)) return 'record unreadable';
    if (age > MAX_AGE_MS) return 'older than 7 days';
    const e = entry.env || {}, c = cur.env;
    if (e.node !== c.node) return `other node ${e.node}`;
    if (e.git !== c.git) return `other git ${e.git}`;
    if (e.platform !== c.platform) return `other platform ${e.platform}`;
    if (JSON.stringify(e.vars) !== JSON.stringify(c.vars) || JSON.stringify(e.tools) !== JSON.stringify(c.tools)) return 'other env';
    if (entry.base !== cur.base) return 'runner changed';
    if (entry.test !== cur.test) return 'test changed';
    const facts = readFacts(cur.root, entry.reads || {}, cur.memo);
    for (const k of Object.keys(entry.reads || {})) if (facts[k] !== entry.reads[k]) return 'read file changed';
    if (entry.opaque && entry.opaque.length) {
      const all = typeof cur.all === 'function' ? cur.all() : cur.all;
      if (entry.all !== all) return 'files changed (not traced)';
    }
    return true;
  } catch { return 'record unreadable'; }
}

const same = (a, b) => JSON.stringify([a.env, a.base, a.test, a.reads, a.all]) === JSON.stringify([b.env, b.base, b.test, b.reads, b.all]);
export function put(record, file, entry) {
  const old = (record.files[file] || []).filter((e) => !same(e, entry) && Date.parse(entry.date) - Date.parse(e.date) <= MAX_AGE_MS);
  record.files[file] = [entry, ...old].slice(0, MAX_ENTRIES);
  return record;
}
export function drop(record, file) { delete record.files[file]; return record; }

export function save(root, record) {
  const p = recordPath(root);
  if (!p) throw new Error('no git directory for the record');
  const tmp = `${p}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ version: VERSION, files: record.files }));
  renameSync(tmp, p);
}
