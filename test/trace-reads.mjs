// Read tracing for the per-file test record (plan fast-tests, Task 2). Preloaded by test/run.mjs with NODE_OPTIONS=--import=<this file>,
// so it acts in the process of a test file and in every node child of it. Does nothing without SATTVA_TRACE_ROOT.
// SATTVA_TRACE_HOME: the real home folder (the runner sets it, so a test that replaces HOME gives no false `home` line).
// SATTVA_TRACE_PATH: the PATH of the run (the runner sets it): a lookup of a program in one of its folders, or a check of such a
// folder itself, is no read of ~/.claude
// (the cloud puts wrappers of rm and git in folders under ~/.claude/ first on PATH).
// Writes JSON lines to <SATTVA_TRACE_OUT>/<SATTVA_TRACE_FILE>.jsonl:
//   {read}   a fact the test asked for, as a key of test-record.mjs: `path` (content of a file, names of a folder), `?path` (is it
//            there), `=path` (stat), `git:ref`. Paths of the repository, modules included, and of <home>/.claude/skills
//   {opaque} something the tracer cannot see into: a program that is not node and can reach the repository, a node child without
//            this tracer, a recursive listing or a copy of a folder of the repository, a link into it
//   {on}     the pid of a traced process; {node} the pid of a node child: the runner looks for its {on}
//   {planted} a file outside the repository that got a path of it, {prog} a program that is not node: together they are opaque
//   {git}    one launch of git
//   {home}   a path under the real <home>/.claude other than skills/
import fs from 'node:fs';
import cp from 'node:child_process';
import os from 'node:os';
import threads from 'node:worker_threads';
import { promisify } from 'node:util';
import { basename, delimiter, dirname, extname, isAbsolute, relative, resolve, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { syncBuiltinESMExports, registerHooks } from 'node:module';

if (process.env.SATTVA_TRACE_ROOT) install(resolve(process.env.SATTVA_TRACE_ROOT));

function install(given) {
  // original functions, kept before the patch: the tracer must not trace itself
  const o = { append: fs.appendFileSync, stat: fs.statSync, write: fs.writeFileSync, realpath: fs.realpathSync.native };
  // the root and the home folder in two forms, as given and as real paths: a root or a working folder reached through a link
  // (macOS: tmpdir is a link to /private/var) is the same root. Paths themselves are only resolved: a realpath per fs call
  // made the traced files ~40 % slower.
  const real = (abs) => { try { return o.realpath(abs); } catch { return abs; } };
  const ROOTS = [...new Set([given, real(given)])];
  // a working folder inside the root but reached through a link (Windows: a junction): the root as seen from there
  { const cw = process.cwd(), rc = real(cw);
    for (const r of [...ROOTS]) {
      const up = relative(rc, r);
      // only when that folder really is the root: a link pointing deeper into the repository would give a folder above it
      if (rc !== cw && (up === '' || /^\.\.([\\/]\.\.)*$/.test(up)) && real(resolve(cw, up)) === r) ROOTS.push(resolve(cw, up));
    } }
  const OUT = process.env.SATTVA_TRACE_OUT;
  if (!process.env.SATTVA_TRACE_FILE && process.argv[1]) process.env.SATTVA_TRACE_FILE = basename(process.argv[1]);
  const FILE = process.env.SATTVA_TRACE_FILE || 'unknown';
  const home = resolve(process.env.SATTVA_TRACE_HOME || os.homedir());
  const CLAUDES = [...new Set([home, real(home)])].map((h) => join(h, '.claude'));
  const MARK = 'trace-reads';
  const seen = new Set();
  let failed = false;

  const emit = (obj) => {
    const line = JSON.stringify(obj);
    if (!obj.git) { if (seen.has(line)) return; seen.add(line); } // every launch of git counts; the other lines once
    try { o.append(join(OUT, FILE + '.jsonl'), line + '\n'); }
    catch {
      if (failed) return;
      failed = true;
      try { o.append(join(OUT, FILE + '.err'), 'trace-write-failed\n'); } catch { /* nothing left to do: the runner sees the missing file */ }
    }
  };
  emit({ on: process.pid }); // the runner treats a file without this line as not traced
  const norm = (s) => s.replace(/\\/g, '/');
  // the folders of the run's PATH: a stat, access or exists of a file right in one of them is a search for a program
  const caseFold = process.platform === 'win32' ? (s) => s.toLowerCase() : (s) => s;
  const PATH_DIRS = new Set(String(process.env.SATTVA_TRACE_PATH || '').split(delimiter).filter((d) => d && isAbsolute(d)).map((d) => caseFold(norm(resolve(d)))));
  const rootLows = ROOTS.map((r) => norm(r).toLowerCase());
  const inside = (abs, base) => { const r = relative(base, abs); return r === '' || (!r.startsWith('..') && !isAbsolute(r)); };
  const rootOf = (abs) => ROOTS.find((r) => inside(abs, r));
  const relOf = (abs, r = rootOf(abs)) => norm(relative(r, abs));
  const toAbs = (p) => {
    if (p instanceof URL) { if (p.protocol !== 'file:') return null; p = fileURLToPath(p); }
    if (p instanceof Uint8Array) p = Buffer.from(p).toString();
    if (typeof p !== 'string' || p === '') return null;
    return resolve(p.replace(/^\\\\\?\\(?=[a-z]:)/i, '')); // \\\\?\\C:\\… is C:\\…
  };
  // how: '' the content, '?' is it there, '=' stat
  function note(p, how = '', recursive = false) {
    const abs = toAbs(p);
    if (!abs) return;
    const r = rootOf(abs);
    if (r) {
      const rel = relOf(abs, r);
      if (rel === `test/${FILE}`) return; // the own file of the test
      if (recursive) emit({ opaque: `recursive listing of ${rel || '.'}` });
      else if (rel !== '' || !how) emit({ read: how + rel }); // the root itself is always there
      return;
    }
    const c = CLAUDES.find((d) => inside(abs, d));
    if (c) {
      if (inside(abs, join(c, 'skills'))) emit({ read: how + norm(abs) });
      // a program looked up on PATH, or the PATH folder itself checked (dispatch's safeEnv takes the real path of every folder):
      // only is-it-there and stat, never a content or a listing
      else if (how && (PATH_DIRS.has(caseFold(norm(dirname(abs)))) || PATH_DIRS.has(caseFold(norm(abs))))) return;
      else emit({ home: norm(abs) });
    }
  }

  // ---- fs ----
  const wrap = (obj, name, how = '', readdir = false) => {
    const orig = obj[name];
    if (typeof orig !== 'function') return;
    const w = function (...a) {
      try { note(a[0], how, readdir && a[1] !== null && typeof a[1] === 'object' && !!a[1].recursive); } catch { /* tracing never breaks the test */ }
      return orig.apply(this, a);
    };
    Object.setPrototypeOf(w, orig);
    if (orig[promisify.custom]) Object.defineProperty(w, promisify.custom, { value: function (...a) { try { note(a[0], how); } catch { /* as above */ } return orig[promisify.custom].apply(this, a); } });
    for (const k of Object.getOwnPropertyNames(orig)) if (!(k in w) || k === 'native') { try { w[k] = orig[k]; } catch { /* length, name */ } }
    obj[name] = w;
  };
  const READ = { readFile: '', open: '', readlink: '', createReadStream: '', openAsBlob: '', stat: '=', lstat: '=', statfs: '?', access: '=', realpath: '?', exists: '?' };
  wrap(fs.realpath, 'native', '?');
  wrap(fs.realpathSync, 'native', '?');
  for (const [n, how] of Object.entries(READ)) { for (const k of [n, n + 'Sync']) wrap(fs, k, how); wrap(fs.promises, n, how); }
  for (const k of ['readdir', 'readdirSync', 'opendir', 'opendirSync']) wrap(fs, k, '', true);
  for (const k of ['readdir', 'opendir']) wrap(fs.promises, k, '', true);
  // calls whose answer one fact does not hold: a search by a pattern, a watch, a second name for a file of the repository
  const cloud = (obj, name, hit) => {
    const orig = obj[name];
    if (typeof orig !== 'function') return;
    obj[name] = function (...a) { try { if (hit(a)) emit({ opaque: `${name} in the repository` }); } catch { emit({ opaque: `${name} not understood` }); } return orig.apply(this, a); };
  };
  const within = (p) => { const abs = toAbs(p); return !!abs && !!rootOf(abs); };
  for (const o2 of [fs, fs.promises]) {
    for (const k of ['glob', 'globSync']) cloud(o2, k, (a) => within(a[1]?.cwd ?? process.cwd()));
    for (const k of ['watch', 'watchFile']) cloud(o2, k, (a) => within(a[0]));
    for (const k of ['symlink', 'symlinkSync']) cloud(o2, k, (a) => within(resolve(dirname(toAbs(a[1])), String(a[0]))) && !within(a[1]));
    for (const k of ['link', 'linkSync', 'rename', 'renameSync']) cloud(o2, k, (a) => within(a[0]));
  }
  // a copy reads its source; a copied folder is read as a whole, which the tracer does not follow: opaque
  const wrapCopy = (obj, name) => {
    const orig = obj[name];
    if (typeof orig !== 'function') return;
    obj[name] = function (...a) {
      try {
        const abs = toAbs(a[0]);
        let dir = false;
        try { dir = !!abs && o.stat(abs, { throwIfNoEntry: false })?.isDirectory(); } catch { /* absent */ }
        if (dir && rootOf(abs)) emit({ opaque: `copy of the folder ${relOf(abs) || '.'}` });
        else note(a[0]);
      } catch { /* tracing never breaks the test */ }
      return orig.apply(this, a);
    };
  };
  for (const k of ['copyFile', 'copyFileSync', 'cp', 'cpSync']) wrapCopy(fs, k);
  for (const k of ['copyFile', 'cp']) wrapCopy(fs.promises, k);

  { const open = fs.promises.open; // a file written through a handle: its text is not seen
    fs.promises.open = function (...a) { try { if (a[1] !== undefined && a[1] !== 'r' && !within(a[0])) emit({ planted: 'a file written through a handle' }); } catch { /* not a path */ } return open.apply(this, a); }; }
  { const load = process.loadEnvFile;
    process.loadEnvFile = function (...a) { try { note(a[0] ?? '.env'); } catch { /* not a path */ } return load.apply(this, a); }; }
  // a script or a config with a path of the repository, written outside it, can lead another program into the repository
  for (const [o2, ks] of [[fs, ['writeFile', 'writeFileSync', 'appendFile', 'appendFileSync', 'write', 'writeSync']], [fs.promises, ['writeFile', 'appendFile']]]) {
    for (const k of ks) {
      const orig = o2[k];
      o2[k] = function (...a) { try { if (typeof a[0] === 'number' ? names(Buffer.isBuffer(a[1]) ? a[1].toString() : a[1]) : names(Buffer.isBuffer(a[1]) ? a[1].toString() : a[1]) && !within(a[0])) emit({ planted: typeof a[0] === 'number' ? 'an open file' : basename(String(toAbs(a[0]))) }); } catch { /* not a path */ } return orig.apply(this, a); };
    }
  }

  // ---- modules: node reads them past the patched fs ----
  registerHooks({
    resolve(spec, ctx, next) {
      let r;
      try { r = next(spec, ctx); } catch (e) { try { missing(spec, ctx.parentURL); } catch { emit({ opaque: 'import not understood' }); } throw e; }
      try { if (r && typeof r.url === 'string' && r.url.startsWith('file:')) loaded(fileURLToPath(r.url), spec); } catch { emit({ opaque: 'import not understood' }); }
      return r;
    },
  });
  function loaded(abs, spec) {
    note(abs);
    const r = rootOf(abs);
    if (!r) return;
    // the package.json files node looks at for the type of the module (the one of the root is in the base key)
    if (!['.mjs', '.cjs', '.json'].includes(extname(abs))) for (let d = dirname(abs); d !== r && inside(d, r); d = dirname(d)) note(join(d, 'package.json'));
    // a package: its place and its entry come from folders and a package.json node searches by itself
    if (!/^(\.{0,2}[\\/]|file:|[a-z]:)/i.test(spec)) emit({ opaque: `import of a package: ${spec}` });
    // `./x` found as ./x.js or ./x/index.js: another file in that folder could come first
    if (/^\.{0,2}[\\/]/.test(spec) && basename(abs) !== basename(spec.replace(/[?#].*$/, ''))) emit({ opaque: `import without an extension: ${spec}` });
  }
  function missing(spec, parent) { // an optional import: it stays missing while the file is not there
    if (/^file:/.test(spec)) note(new URL(spec), '?');
    else if (isAbsolute(spec)) note(spec, '?');
    else if (/^\.{1,2}\//.test(spec) && String(parent).startsWith('file:') && extname(spec)) note(new URL(spec, parent), '?');
    else if (String(parent).startsWith('file:') && within(new URL(parent))) emit({ opaque: `import not found: ${spec}` });
  }

  // ---- children ----
  const isNode = (file) => file === process.execPath || /^node(\.exe)?$/i.test(basename(String(file)));
  const traced = (env = process.env) => (typeof env.NODE_OPTIONS === 'string' && env.NODE_OPTIONS.includes(MARK)
    && env.SATTVA_TRACE_ROOT === process.env.SATTVA_TRACE_ROOT && env.SATTVA_TRACE_OUT === OUT && env.SATTVA_TRACE_FILE === FILE);
  // a path of the repository in a text a program gets: an argument, a variable, its input
  const names = (s) => { if (typeof s !== 'string') return false; const low = s.replace(/[\\/]+/g, '/').toLowerCase(); return NAMED.some((r) => low.includes(r)); };
  const NAMED = rootLows.flatMap((r) => [r, r.replace(/^([a-z]):/, '/$1')]); // and /c/… of Git Bash
  const OWN_VARS = /^(SATTVA_TRACE_\w+|NODE_OPTIONS|PWD|OLDPWD|INIT_CWD|_|npm_\w+)$/i; // set by the runner, the shell or npm, not by a test
  const given2 = (env) => Object.entries(env).find(([k, v]) => !OWN_VARS.test(k)
    && (/^path$/i.test(k) ? String(v).split(delimiter).some((d) => names(d) && !/node_modules[\\/]\.bin[\\/]?$/.test(d)) : names(v)))?.[0];
  // git commands whose answer does not depend on a file of the worktree → true, or the key of the fact they ask for
  const pureGit = (args, cwd) => {
    const [cmd, ...rest] = args;
    if (cmd === '--version') return true;
    if (cmd === 'rev-parse') return rest.every((x) => /^--(show-toplevel|git-common-dir|git-dir|absolute-git-dir|path-format=\w+|show-superproject-working-tree|is-inside-work-tree)$/.test(x));
    if (cmd === 'config') return rest[0] === '--file' && isAbsolute(String(rest[1])) && !rootOf(resolve(String(rest[1])));
    if (cmd === 'init') return rest.length > 1 && !rest.some(names) && isAbsolute(String(rest.at(-1))) && !rootOf(resolve(String(rest.at(-1))));
    const tag = cmd === 'show' && rest.length === 1 && /^(v\d[\w.-]*):/.exec(rest[0]);
    return tag && rootOf(cwd) ? `git:${tag[1]}` : false;
  };
  // → what the launched program is: 'node' when the runner has to find its {on}
  const child = (kind, a) => {
    try {
      let file = a[0], args = [], opts = {};
      if (kind === 'exec') { if (a[1] && typeof a[1] === 'object') opts = a[1]; }
      else if (Array.isArray(a[1])) { args = a[1]; if (a[2] && typeof a[2] === 'object') opts = a[2]; }
      else if (a[1] && typeof a[1] === 'object') opts = a[1];
      const name = kind === 'exec' ? String(file).trim().split(/\s+/)[0] : basename(String(file)).replace(/\.exe$/i, '');
      if (name === 'git') emit({ git: 1 });
      if (kind === 'fork' || (kind !== 'exec' && !opts.shell && isNode(file))) {
        if (!traced(opts.env)) { emit({ opaque: 'a node child without the tracer' }); return ''; }
        const own = given2(opts.env || process.env);
        const near = rootOf(resolve(opts.cwd ? String(opts.cwd) : '.')) || args.some(names) || names(opts.input?.toString()) || own;
        // `node --check file` reads the file past the patched fs
        for (const x of args) { const s = String(x).replace(/^--[\w-]+=/, ''); if (s && !s.startsWith('-') && s.length < 1000 && !/[\n*?"<>|]/.test(s)) { const abs = resolve(opts.cwd ? String(opts.cwd) : '.', s); if (rootOf(abs) && o.stat(abs, { throwIfNoEntry: false })?.isFile()) note(abs); } }
        return near ? 'node' : ''; // one that cannot reach the repository may end before its tracer starts (a short timeout)
      }
      let cwd = resolve(opts.cwd ? String(opts.cwd) : process.cwd());
      let rest = args.map(String);
      if (name === 'git') {
        while (rest.length) {
          if (rest[0] === '-C') { cwd = resolve(cwd, rest[1] ?? ''); rest = rest.slice(2); }
          else if (rest[0] === '-c') rest = rest.slice(2);
          else if (rest[0].startsWith('-') && rest[0] !== '--version') rest = rest.slice(1);
          else break;
        }
        const pure = kind !== 'exec' && !opts.shell && pureGit(rest, cwd);
        if (pure) { if (pure !== true) emit({ read: pure }); return ''; }
      }
      // system tools that look a program up or end a process read no file of the repository — only when started directly:
      // a command line for the shell (`exec`, `shell: true`) can go on after its first word (`where node && type docs\a.md`)
      if (kind !== 'exec' && !opts.shell && ['where', 'which', 'taskkill', 'tasklist'].includes(name.toLowerCase())) return '';
      const v = given2(opts.env || process.env);
      const why = rootOf(cwd) || ROOTS.some((r) => inside(r, cwd)) ? 'in the repository' : [file, ...args].some(names) ? 'with a path of the repository'
        : names(opts.input?.toString()) ? 'with a path of the repository in its input' : v ? `with a path of the repository in ${v}` : ''; // else it does not know where the repository is (see {planted})
      emit({ prog: name });
      if (why) emit({ opaque: `${name} ${kind === 'exec' ? '' : rest.slice(0, 2).join(' ').slice(0, 60)} (not node) ${why}` });
      // and the state of git: it may look there itself, or call git
      if (why) emit({ read: name === 'git' || why === 'in the repository' ? 'git:*' : 'git:HEAD' });
      return why ? '' : 'prog';
    } catch { emit({ opaque: 'child not understood' }); }
    return '';
  };
  for (const k of ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'fork', 'exec', 'execSync']) {
    const orig = cp[k];
    if (typeof orig !== 'function') continue;
    const kind = k === 'exec' || k === 'execSync' ? 'exec' : k === 'fork' ? 'fork' : 'spawn';
    const w = function (...a) {
      const what = child(kind, a);
      const r = orig.apply(this, a);
      if (what === 'node' && r && r.pid) emit({ node: r.pid });
      if (what === 'prog' && typeof r?.stdin?.write === 'function') { // a path of the repository can come in later
        for (const m of ['write', 'end']) {
          const send = r.stdin[m];
          r.stdin[m] = function (...b) { if (names(b[0] instanceof Uint8Array ? Buffer.from(b[0]).toString() : b[0])) emit({ opaque: 'a program (not node) with a path of the repository in its input' }); return send.apply(this, b); };
        }
      }
      return r;
    };
    Object.setPrototypeOf(w, orig);
    if (orig[promisify.custom]) Object.defineProperty(w, promisify.custom, { value: function (...a) { child(kind, a); return orig[promisify.custom].apply(this, a); } });
    for (const p of Object.getOwnPropertyNames(orig)) if (!(p in w)) { try { w[p] = orig[p]; } catch { /* length, name */ } }
    cp[k] = w;
  }
  // a worker runs this preload too, unless its code is a string or its variables are its own
  const W = threads.Worker;
  threads.Worker = class Worker extends W {
    constructor(file, opts) {
      const env = opts?.env;
      if (opts?.eval || (env && typeof env === 'object' && !traced(env))) emit({ opaque: 'a worker without the tracer' });
      super(file, opts);
    }
  };
  syncBuiltinESMExports();
}
export const traceUrl = pathToFileURL(fileURLToPath(import.meta.url)).href;
