// original Sattva file (MIT)
// Sattva · dispatch — hand a judge phase (check · review · verify) to an external agent CLI for a second opinion.
// CLI:  dispatch.mjs <check|review|verify> [--plan <plan.md>] [--base <ref>] [--prompt <text>] [--out <file>]
//                    [--print] [--json] [--config <file>]
//       review takes exactly one target: --diff staged | --diff unstaged | --base <ref> | --base <oid> --head <oid> (a PR:
//       both full commit ids, both commits and the diff already in the local git, else error pr-not-local; nothing is fetched)
// Config: <Claude config dir>/sattva-dispatch.json — `$CLAUDE_CONFIG_DIR` or `~/.claude` — or the file given by `--config`
// (absent → silent no-op, exit 0, empty output). A file inside the repository (worktree, main checkout, superproject) is
// an error and is never read; `.claude/sattva-dispatch.json` in the project is no longer read, a `notice` line says so.
//   { "mode": "manual" | "auto", "projects": ["/abs/path/to/repo"],
//     "phases": { "verify": { "agent": "codex", "model": "…", "timeoutMs": 600000 } },
//     "agents": { "my-cli": { "command": "mycli --model {model}", "defaultModel": "…" } } }
// Only repositories listed in "projects" (a main checkout allows its worktrees) dispatch; any other → silent no-op.
// The prompt (built, or the text of `--prompt`) reaches every agent on stdin only, never in its arguments: `{prompt}` in
// the chosen template is an error.
// Manual mode writes the prompt to <Claude config dir>/sattva-dispatch/<worktree>-<hash>/dispatch-<phase>.prompt.md and
// prints a `run` line (PowerShell on win32, sh elsewhere) that feeds it to the CLI.
// The answer lives next to the prompt as dispatch-<phase>.<id>.answer.md (or at `--out`); <id> ties it to the exact code,
// plan, intent and settings, so manual mode reports it as `answer: current | stale | none` and auto mode saves it only
// when nothing changed while the agent ran (else target-changed). One answer per phase per worktree is kept.
// Auto mode starts the CLI without a shell, with a PATH cleaned of project folders; on win32 a .cmd / .bat goes through
// <SystemRoot>\System32\cmd.exe /d /s /c with every value checked first. A custom command (an own agent or a replaced
// built-in one) whose program or argument names a file of the project does not run in auto (project-file). On timeout
// the whole process tree is killed.
// Exit: 0 noop / manual / completed · 1 error (config, executable, child) · 2 usage (unknown phase, agent, flag).
// Read-only by design: the script never edits project files (only `--out`), never runs a shell (cmd.exe only for a
// .cmd / .bat), never prints or logs the prompt.
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, delimiter, dirname, isAbsolute, join, posix, relative, resolve, sep, win32 } from 'node:path';
import { homedir } from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Windows: without this, Node runs `git.exe` (or any bare name) from the working folder before PATH — a repository could
// plant one. Set before the first spawn; it reaches every child through the environment.
process.env.NoDefaultCurrentDirectoryInExePath = '1';

export const PHASES = ['check', 'review', 'verify'];
export const LEGACY_CONFIG = join('.claude', 'sattva-dispatch.json');
export const DEFAULT_TIMEOUT_MS = 600000;
export const MAX_TIMEOUT_MS = 2147483647;
const MAX_OUTPUT = 1024 * 1024;

// Built-in agents. Every template asks its CLI for a read-only run; that is a request to the CLI, not a guarantee.
// Each one reads the whole prompt from stdin (`codex exec … -`, `claude -p`, `gemini` without a TTY).
export const BUILTIN_AGENTS = {
  codex: { command: 'codex exec --sandbox read-only --model {model} -', defaultModel: '' },
  gemini: { command: 'gemini --approval-mode default --model {model}', defaultModel: '' },
  // user settings only and no MCP server from the project: `claude -p` trusts the folder, so the project's
  // .claude/settings.json hooks and .mcp.json servers would start without a question
  claude: { command: 'claude -p --setting-sources user --strict-mcp-config --permission-mode plan --model {model}', defaultModel: 'opus' },
};

class UsageError extends Error {}

// ---------- config ----------

export const claudeDir = (env = process.env, cwd = process.cwd()) => resolve(cwd, env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'));

export const configPath = ({ file, env = process.env, cwd = process.cwd(), root = cwd } = {}) =>
  (file ? resolve(root, file) : join(claudeDir(env, cwd), 'sattva-dispatch.json'));

// The error names the file, never its content (V8 quotes the text in JSON.parse messages).
export function loadConfig(file) {
  let config;
  try { config = JSON.parse(readFileSync(file, 'utf8')); } catch { throw new Error(`bad config ${file}: not readable JSON`); }
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error(`bad config ${file}: not an object`);
  return config;
}

// Real path; for a path that does not exist yet — the real path of its nearest existing parent plus the missing part.
export function real(p) {
  const abs = resolve(p);
  try { return realpathSync.native(abs); } catch { /* missing: resolve the parent */ }
  const up = dirname(abs);
  return up === abs ? abs : join(real(up), basename(abs));
}

// `file` is `dir` or below it; a folder named `..name` is not a way out. On win32 the comparison ignores case.
export function inside(dir, file, p = { relative, isAbsolute, sep }) {
  const r = p.relative(dir, file);
  return r === '' || (!p.isAbsolute(r) && r !== '..' && !r.startsWith('..' + p.sep));
}

// Given path or its real path below any root (given or real).
const inRoots = (file, roots) => roots.some((r) => [r, real(r)].some((rv) => [file, real(file)].some((fv) => inside(rv, fv))));

const systemRoot = (env) => {
  const v = Object.entries(env).find(([k]) => k.toLowerCase() === 'systemroot')?.[1];
  return v && win32.isAbsolute(v) ? v : 'C:\\Windows';
};

// cmd.exe / taskkill.exe by full path from SystemRoot (any case of the name), never from PATH or ComSpec.
export const systemExe = (name, env = process.env) => win32.join(systemRoot(env), 'System32', name);

// A copy of env whose single PATH keeps only absolute folders outside the repository roots; on win32 the current folder is
// never searched. A child started with it cannot pick up a git / node / CLI the repository planted on PATH.
export function safeEnv(env = process.env, { roots = [], platform = process.platform } = {}) {
  const win = platform === 'win32';
  const p = win ? win32 : posix;
  const out = {};
  const paths = {};
  for (const [k, v] of Object.entries(env)) {
    if (k.toLowerCase() === 'path') paths[k] = v;
    else if (!(win && k.toLowerCase() === 'nodefaultcurrentdirectoryinexepath')) out[k] = v;
  }
  const value = paths.PATH ?? paths.Path ?? paths.path ?? Object.values(paths)[0] ?? '';
  const forms = (x) => (platform === process.platform ? [x, real(x)] : [x]); // real paths only mean something on this system
  const keep = String(value).split(win ? ';' : ':')
    .map((e) => (win ? e.replace(/^"(.*)"$/, '$1') : e))
    .filter((e) => e && p.isAbsolute(e) && !roots.some((r) => forms(r).some((rv) => forms(e).some((ev) => inside(rv, ev, p)))));
  out.PATH = keep.length ? keep.join(win ? ';' : ':') : win ? win32.join(systemRoot(env), 'System32') : '/usr/bin:/bin';
  if (win) out.NoDefaultCurrentDirectoryInExePath = '1';
  return out;
}

// Every git call: safe PATH, no fsmonitor hook, no filter driver, no signature check (log.showSignature would start
// gpg.program on a signed commit), no optional locks, no lazy fetch from a promisor remote, no protocols. A filter driver (filter.<name>.clean / process) from the repository's config runs on every
// stat-dirty file that ls-files -m or diff re-hashes, so each configured one is emptied through GIT_CONFIG_* (a name may
// hold `=`, which `-c` cannot carry). Reading the config runs nothing.
export function gitRun(args, { cwd, env = process.env, roots = [] } = {}) {
  const run = (a, e) => spawnSync('git', ['-c', 'core.fsmonitor=false', '-c', 'log.showSignature=false', ...a], {
    cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 256 * 1024 * 1024, env: e,
  });
  const base = { ...safeEnv(env, { roots }), GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none' };
  const keys = run(['config', '--name-only', '-z', '--get-regexp', '^filter\\.'], base).stdout || '';
  const names = new Set(keys.split('\0').filter(Boolean).map((k) => k.slice('filter.'.length, k.lastIndexOf('.'))));
  let n = Number(base.GIT_CONFIG_COUNT) || 0;
  for (const name of names) {
    for (const [k, v] of [['clean', ''], ['smudge', ''], ['process', ''], ['required', 'false']]) {
      base[`GIT_CONFIG_KEY_${n}`] = `filter.${name}.${k}`;
      base[`GIT_CONFIG_VALUE_${n++}`] = v;
    }
  }
  if (names.size) base.GIT_CONFIG_COUNT = String(n);
  return run(args, base);
}

// The checkouts a `.git` file leads to, read without git (a git planted in one of them must not start on the call
// that looks for them): a worktree's main checkout (`gitdir:` → `commondir`), a submodule's superproject
// (`<super>/.git/modules/<name>`), and on up the chain while the next one is a `.git` file too.
function fsRoots(dir) {
  const out = [];
  for (let d = dir, n = 0; n < 16; n++) {
    let m;
    try { m = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(join(d, '.git'), 'utf8')); } catch { break; } // a folder .git: the end
    if (!m) break;
    const gd = resolve(d, m[1]);
    let u = gd;
    try { u = resolve(gd, readFileSync(join(gd, 'commondir'), 'utf8').trim()); } catch { /* no commondir: a submodule or the main git dir */ }
    while (basename(u) !== '.git' && dirname(u) !== u) u = dirname(u);
    if (basename(u) !== '.git' || out.includes(dirname(u))) break;
    out.push(d = dirname(u));
  }
  return out;
}

// One walk for projectRoots / projectIds: roots = current worktree, main checkout and superprojects (settings may not live
// in any of them); ids = current worktree, main checkout, common git dir (what a "projects" entry may name); root = the
// worktree the agent runs in. The nearest folder with `.git` counts even when git is missing or refuses; outside git
// there are no roots and the only id is cwd.
function scan(cwd, env = process.env) {
  let near = null;
  for (let d = resolve(cwd); ; d = dirname(d)) {
    if (existsSync(join(d, '.git'))) { near = d; break; }
    if (dirname(d) === d) break;
  }
  const roots = near ? [near] : [];
  const add = (p) => { if (p && !roots.some((r) => relative(r, p) === '')) roots.push(p); };
  if (near) fsRoots(near).forEach(add); // before the first git call: its PATH must already leave the main checkout out
  const seen = [];
  const info = (dir) => {
    const g = (args) => gitRun(args, { cwd: dir, env, roots: roots.length ? roots : [dir] });
    const r = g(['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir', '--show-superproject-working-tree']);
    if (r.status !== 0) return null;
    const [top, common, sup] = r.stdout.split(/\r?\n/).map((l) => l.trim());
    if (!top || !common) return null;
    let main = null;
    if (basename(common) === '.git') main = dirname(common);
    else { // submodule: its git dir points at the checkout (`core.worktree`, relative to the git dir), as in feedback.mjs
      const get = (file, ...key) => { const c = g(['config', '--file', join(common, file), ...key]); return c.status === 0 ? c.stdout.trim() : ''; };
      const cw = (get('config', '--bool', '--get', 'extensions.worktreeConfig') === 'true' && get('config.worktree', '--get', 'core.worktree'))
        || get('config', '--get', 'core.worktree');
      if (cw) main = resolve(common, cw);
    }
    return { top: resolve(top), common: resolve(common), main, sup: sup ? resolve(sup) : null };
  };
  const visit = (dir) => { // superprojects are looked up from the worktree and from the main checkout, nested ones too
    if (seen.some((s) => relative(s, dir) === '')) return null;
    seen.push(dir);
    const i = info(dir);
    if (!i) return null;
    add(i.top);
    add(i.main);
    if (i.sup) visit(i.sup);
    if (i.main) visit(i.main);
    return i;
  };
  const first = visit(resolve(cwd));
  const root = first ? first.top : near || resolve(cwd);
  return { roots, root, ids: first ? [first.top, first.main, first.common].filter(Boolean) : [root] };
}

export const projectRoots = (cwd = process.cwd(), { env = process.env } = {}) => scan(cwd, env).roots;
export const projectIds = (cwd = process.cwd(), { env = process.env } = {}) => scan(cwd, env).ids;

// An entry allows a project when its real path is the real path of one of `ids` (projectIds): no nesting, so a parent
// folder allows nothing. Non-strings, relative and missing paths are skipped; no list → nothing is allowed.
export function isListed(config, ids) {
  const list = config && Array.isArray(config.projects) ? config.projects : [];
  const want = ids.map(real);
  return list.some((e) => typeof e === 'string' && isAbsolute(e) && existsSync(e) && want.some((w) => relative(real(e), w) === ''));
}

// One line when the 0.10.1 project file still exists (never read, only lstat-ed); null otherwise.
export function legacyNotice({ env = process.env, cwd = process.cwd() } = {}) {
  const { root, roots } = scan(cwd, env);
  const legacy = join(root, LEGACY_CONFIG);
  try { lstatSync(legacy); } catch { return null; }
  const def = join(claudeDir(env, cwd), 'sattva-dispatch.json');
  if (relative(legacy, def) === '' || relative(real(legacy), real(def)) === '') return null; // config-in-repo explains it
  const where = inRoots(def, roots) ? 'a sattva-dispatch.json outside the repository' : def;
  return `.claude/sattva-dispatch.json in this project is no longer read: move its settings to ${where} and add this project to "projects"`;
}

const rel = (root, p) => relative(root, p).replace(/\\/g, '/') || '.';

export function resolvePhase(config, phase) {
  if (!PHASES.includes(phase)) throw new UsageError(`unknown phase "${phase}" — one of ${PHASES.join(', ')}`);
  if (!config) return { status: 'noop', reason: 'no-config' };
  const entry = config.phases && typeof config.phases === 'object' ? config.phases[phase] : undefined;
  if (!entry) return { status: 'noop', reason: 'no-phase-entry' };
  if (typeof entry !== 'object' || typeof entry.agent !== 'string' || !entry.agent) throw new Error(`bad config: phases.${phase}.agent is missing`);
  const custom = config.agents && typeof config.agents === 'object' ? config.agents[entry.agent] : undefined;
  const base = BUILTIN_AGENTS[entry.agent];
  const own = Boolean(custom && typeof custom.command === 'string' && custom.command.trim());
  if (!base && !own) {
    throw new UsageError(`unknown agent "${entry.agent}" — built-in: ${Object.keys(BUILTIN_AGENTS).join(', ')}, or define agents.${entry.agent}.command`);
  }
  const command = own ? custom.command : base.command;
  const defaultModel = custom && typeof custom.defaultModel === 'string' ? custom.defaultModel : base ? base.defaultModel : '';
  const model = typeof entry.model === 'string' && entry.model.trim() ? entry.model.trim() : defaultModel;
  const t = entry.timeoutMs;
  // setTimeout takes a signed 32-bit delay: a larger value fires at once (TimeoutOverflowWarning), so cap it
  const timeoutMs = Number.isInteger(t) && t > 0 ? Math.min(t, MAX_TIMEOUT_MS) : DEFAULT_TIMEOUT_MS;
  // custom: agents.<id>.command is set (a built-in agent too); only such a command is checked by projectFile in auto
  return { status: 'dispatch', mode: config.mode === 'auto' ? 'auto' : 'manual', agent: entry.agent, model, command, timeoutMs, custom: own };
}

// ---------- argv ----------

// The template is an argv template, not a shell string: split on whitespace outside "…" / '…' (the quotes are removed,
// a backslash is always literal, there are no escapes), then {model} {phase} are substituted per token in one pass
// (values stay literal). `{model}` alone with an empty model drops itself and the flag before it. The prompt is never
// an argument: it goes on stdin (dispatch refuses a template with {prompt} before this runs).
export function buildArgv(template, { model = '', phase = '' } = {}) {
  const text = String(template);
  if (/["']/.test(text.replace(/"[^"]*"|'[^']*'/g, ''))) throw new Error('bad config: unclosed quote in the command template');
  const tokens = (text.match(/(?:"[^"]*"|'[^']*'|[^\s"'])+/g) || []).map((t) => t.replace(/"([^"]*)"|'([^']*)'/g, (_, d, s) => d ?? s));
  if (!tokens[0]) throw new Error('empty command template');
  const out = [];
  for (const tok of tokens) {
    if (tok === '{model}' && !model) {
      if (out.length > 1 && out[out.length - 1].startsWith('-')) out.pop();
      continue;
    }
    out.push(tok.replace(/\{(model|phase)\}/g, (_, k) => ({ model, phase })[k]));
  }
  return { file: out[0], args: out.slice(1) };
}

const pathExt = (env) => (env.PATHEXT || env.Pathext || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
const isFile = (p) => { try { return statSync(p).isFile(); } catch { return false; } };

// PATH lookup without a shell; on Windows it honours PATHEXT, so `codex` finds `codex.cmd` / `codex.exe`.
export function resolveExecutable(file, { env = process.env, platform = process.platform, cwd = process.cwd() } = {}) {
  const win = platform === 'win32';
  const exts = win ? pathExt(env) : [''];
  // Windows: a bare name tries every PATHEXT extension first (the bare file is usually a POSIX shim), then itself
  const candidates = (p) => (win && !/\.[^\\/.]+$/.test(p) ? [...exts.flatMap((e) => [p + e.toLowerCase(), p + e]), p] : [p]);
  if (file.includes('/') || (win && file.includes('\\'))) {
    const abs = isAbsolute(file) ? file : resolve(cwd, file);
    return candidates(abs).find(isFile) || null;
  }
  const pathVar = env.PATH ?? env.Path ?? env.path ?? '';
  const sep = win ? ';' : delimiter;
  for (const dir of pathVar.split(sep).filter(Boolean)) {
    const hit = candidates(join(dir.replace(/^"(.*)"$/, '$1'), file)).find(isFile);
    if (hit) return hit;
  }
  return null;
}

// A .cmd / .bat wrapper can only run through cmd.exe (launchSpec); in manual mode PowerShell hands it to cmd.exe.
export const isShellWrapper = (p) => /\.(cmd|bat)$/i.test(p || '');

// A program given as a relative path with a separator (`./agent`, `tools/agent`; on win32 also `tools\agent.cmd` and
// `C:agent.cmd`, a drive without a slash) would come from the project: refused. A bare name is looked up on PATH.
export function isRelativeCommand(file, platform = process.platform) {
  if (platform === 'win32') return /^[a-z]:(?![\\/])/i.test(file) || (/[\\/]/.test(file) && !win32.isAbsolute(file));
  return file.includes('/') && !posix.isAbsolute(file);
}

// A custom auto command may not name a file of the project (I-28): index of the first value (0 = the program found by
// resolveExecutable, then the arguments after substitution) that points at a regular file — statSync, so through links —
// whose given or real path is inside one of `roots`, or -1. Paths tried per value: the whole value, the rest of a short
// flag (`-rfile`), the rest after each = , ; : @, and each of these up to the next , or ;. `file://` becomes a path (a
// bad URL is skipped); a relative path counts from `root`, where the agent runs. A name without extension also tries
// .js .json .node (how node finds `node tools/judge`) and, on win32, the PATHEXT extensions (how cmd.exe finds
// `tools\judge.cmd`). A folder is never a hit.
// ponytail: a program can still read a project file it is not given (its config in the working folder, `node .`), and a
// hard link, a UNC path to this machine or a path inside a larger string (`node -e` code) is not seen — accepted in D28.
export function projectFile({ values, root, roots, env = process.env, platform = process.platform }) {
  const exts = ['.js', '.json', '.node', ...(platform === 'win32' ? pathExt(env).flatMap((e) => [e.toLowerCase(), e]) : [])];
  const hit = (v) => {
    const parts = [v];
    if (/^-[^-]/.test(v)) parts.push(v.slice(2));
    for (let i = 0; i < v.length; i++) if ('=,;:@'.includes(v[i])) parts.push(v.slice(i + 1));
    for (const part of new Set(parts.flatMap((s) => [s, s.split(/[,;]/)[0]]))) {
      let p = part;
      if (/^file:\/\//i.test(p)) { try { p = fileURLToPath(p); } catch { continue; } }
      if (!p) continue;
      const abs = resolve(root, p);
      const files = /\.[^\\/.]+$/.test(p) ? [abs] : [abs, ...exts.map((e) => abs + e)];
      if (files.some((f) => isFile(f) && inRoots(f, roots))) return true;
    }
    return false;
  };
  return values.findIndex(hit);
}

// How auto mode starts `exe`: { file, args, options } or { reason, error }; starts nothing. On win32 a .cmd / .bat runs as
// cmd.exe /d /s /c ""exe" "arg" …" with verbatim arguments; cmd.exe would expand or split on " % ! ^ and line breaks, and
// a trailing \ escapes the closing quote (`a\` `b c` arrived as `a" b` and `c`), so such a value is refused — by its
// number only. cmd.exe cannot start in a UNC folder (it falls back to C:\Windows). Anything else runs directly.
export function launchSpec(exe, args, { cwd = '', env = process.env, platform = process.platform } = {}) {
  if (platform !== 'win32' || !isShellWrapper(exe)) return { file: exe, args, options: {} };
  const bad = [exe, ...args].findIndex((v) => /["%!^\r\n\0]/.test(v) || v.endsWith('\\'));
  if (bad >= 0) {
    return { reason: 'unsafe-arg', error: `value ${bad} of the command (0 is the program) cannot be passed safely through cmd.exe to a .cmd/.bat: it holds one of " % ! ^, a line break or NUL, or ends with \\ — change the command or the model` };
  }
  if (/^[\\/]{2}/.test(cwd)) {
    return { reason: 'unc-cwd', error: `cmd.exe cannot run ${exe} in the UNC folder ${cwd}; point the command at the full path of an .exe, or of node.exe and the CLI's JS file, outside the project` };
  }
  const line = '"' + [exe, ...args].map((a) => '"' + a + '"').join(' ') + '"';
  return { file: systemExe('cmd.exe', env), args: ['/d', '/s', '/c', line], options: { windowsVerbatimArguments: true } };
}

// POSIX single-quote form of an argv for copy-paste (manual mode).
export const shellQuote = (s) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${String(s).replace(/'/g, `'\\''`)}'`);

// PowerShell single-quoted string: it ends on ' and on the typographic quotes U+2018 U+2019 U+201A U+201B, so every
// one of them is doubled.
export const psQuote = (s) => `'${String(s).replace(/['\u2018\u2019\u201A\u201B]/g, '$&$&')}'`;

// The manual-mode command line: the prompt file goes to the CLI's stdin, never into its arguments. A PR review (`pr`)
// also gives the agent GIT_NO_LAZY_FETCH=1 GIT_ALLOW_PROTOCOL=none, so its git cannot fetch missing objects: sh sets them
// for the agent's command only; PowerShell sets them for the pipeline and restores (or removes) them in `finally`.
export function manualLine({ file, args, promptFile, platform = process.platform, pr = false }) {
  if (platform === 'win32') {
    const run = `Get-Content -Raw -Encoding UTF8 -LiteralPath ${psQuote(promptFile)} | & ${[file, ...args].map(psQuote).join(' ')}`;
    return `$env:NoDefaultCurrentDirectoryInExePath='1'; $OutputEncoding=[Text.UTF8Encoding]::new($false); ` + (!pr ? run
      : `$sattvaLazy=$env:GIT_NO_LAZY_FETCH; $sattvaProto=$env:GIT_ALLOW_PROTOCOL; `
        + `try { $env:GIT_NO_LAZY_FETCH='1'; $env:GIT_ALLOW_PROTOCOL='none'; ${run} } `
        + `finally { $env:GIT_NO_LAZY_FETCH=$sattvaLazy; $env:GIT_ALLOW_PROTOCOL=$sattvaProto }`);
  }
  return `${pr ? 'GIT_NO_LAZY_FETCH=1 GIT_ALLOW_PROTOCOL=none ' : ''}${[file, ...args].map(shellQuote).join(' ')} < ${shellQuote(promptFile)}`;
}

// win32 manual mode: index of a value PowerShell cannot pass as is (0 = the program), or -1. Windows PowerShell 5.1 drops
// an empty argument and glues `a"b` / `a b\` to the next one. A .cmd / .bat — or a program that was not found and may
// turn out to be one — is parsed again by cmd.exe, so its metacharacters are refused too; PowerShell quotes the path, so
// `(` `)` `&` in it are fine.
export function unsafeManualValue(values, exe) {
  const wrapper = !exe || isShellWrapper(values[0]) || isShellWrapper(exe);
  for (const [i, v] of values.entries()) {
    if (v === '' || v.includes('"') || v.endsWith('\\')) return i;
    if (wrapper && (i === 0 ? /[%!^\r\n\0]/ : /[%!^&|<>()\r\n\0]/).test(v)) return i;
  }
  return wrapper && exe && /[%!^\r\n\0]/.test(exe) ? 0 : -1;
}

// One prompt file per phase per worktree, under the Claude config dir, plan or not:
// <dir>/sattva-dispatch/<name>-<sha1 6>/dispatch-<phase>.prompt.md. The key is the real worktree root with `/` and, on
// win32, in lower case, so a link or another drive-letter case gives the same file; the name is cleaned as in
// feedback.mjs (a drive root gives `e_`, an empty name `root`).
export function promptPath({ dir, root, phase, platform = process.platform }) {
  const p = (platform === process.platform ? real(root) : root).replace(/\\/g, '/');
  const key = platform === 'win32' ? p.toLowerCase() : p;
  const base = posix.basename(key).replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_').replace(/[. ]+$/, '') || 'root';
  return join(dir, 'sattva-dispatch', `${base}-${createHash('sha1').update(key).digest('hex').slice(0, 6)}`, `dispatch-${phase}.prompt.md`);
}

// Write a new file: whatever sits at `file` (a link a repository planted, an old copy) is unlinked first — never
// followed — and the new one is created exclusively, owner-only.
export function writeFresh(file, text) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  try { unlinkSync(file); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  writeFileSync(file, text, { flag: 'wx', mode: 0o600 });
}

// ---------- answer: place, freshness, binding ----------

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

// The plan text without the two records Sattva itself writes (I-25, D34): `Coverage:` lines right after the
// `Project rules check:` line, and the value of `Status:` in the `Level:` line of the header (before the first `## `).
// The same text anywhere else counts.
export function planCore(text) {
  const out = [];
  let header = true;
  let rules = false;
  for (const line of String(text).split('\n')) {
    if (line.startsWith('## ')) header = false;
    if (rules && line.startsWith('Coverage:')) continue;
    rules = line.startsWith('Project rules check:');
    out.push(header && line.startsWith('Level:') ? line.replace(/\bStatus:[^·\r]*/, 'Status:') : line);
  }
  return out.join('\n');
}

// sha256 of what git sees in `dir`: the HEAD tree, the index, and every modified or untracked (not ignored) file with
// its path, exec bit and sha256 — a link by its target, never followed; a deleted file by a mark. Submodules and nested
// repositories are walked the same way. Paths in `skip` (absolute: the plan and its verify.md) are left out. null when
// git refuses (outside git, no commit) or a file cannot be read. Reads only: no index write, no object is stored.
// ponytail: auto computes this twice (before and after the agent) and each time reads every modified and untracked
// file, not the whole project; a huge untracked tree makes it slow — a stat cache would be the upgrade.
export function treeState(dir, skip = [], { env = process.env, roots = [] } = {}) {
  const list = (args) => {
    const r = gitRun(args, { cwd: dir, env, roots });
    return r.status === 0 ? r.stdout.split('\0').filter(Boolean) : null;
  };
  const tree = list(['ls-tree', '-r', '-z', 'HEAD']);
  const index = tree && list(['ls-files', '-s', '-z']);
  const changed = index && list(['ls-files', '-m', '-o', '--exclude-standard', '-z']);
  if (!changed) return null;
  const top = real(dir);
  const skipped = skip.map((s) => relative(top, real(s)).replace(/\\/g, '/'));
  const pathOf = (entry) => entry.slice(entry.indexOf('\t') + 1);
  const keep = (p) => !skipped.includes(p);
  const subs = new Set(index.filter((e) => e.startsWith('160000 ')).map(pathOf));
  const files = [];
  try {
    for (const p of [...new Set(changed)].sort()) {
      const path = p.replace(/\/$/, ''); // a nested repository is listed as `name/`
      if (!keep(path)) continue;
      const abs = join(dir, path);
      let st;
      try { st = lstatSync(abs); } catch (e) { if (e.code !== 'ENOENT') throw e; files.push([path, 'deleted']); continue; }
      if (st.isSymbolicLink()) files.push([path, 'link', readlinkSync(abs)]);
      else if (st.isDirectory()) subs.add(path);
      else files.push([path, st.mode & 0o111 ? 'x' : '-', sha256(readFileSync(abs))]);
    }
  } catch { return null; } // unreadable, or too large to read
  const nested = [];
  for (const p of [...subs].sort()) {
    if (!keep(p)) continue;
    if (!existsSync(join(dir, p, '.git'))) { nested.push([p, 'no-git']); continue; } // a submodule not checked out
    const s = treeState(join(dir, p), skip, { env, roots });
    if (!s) return null;
    nested.push([p, s]);
  }
  return sha256(JSON.stringify([tree.filter((e) => keep(pathOf(e))), index.filter((e) => keep(pathOf(e))), files, nested]));
}

// The answer ID: 16 hex of sha256 over phase, agent, model, the command template, the prompt, the review key, the plan
// (planCore), the intent and treeState(root) — a PR leaves treeState out (the agent reads commits, not the disk). null
// when it cannot be known: no key (a --base git cannot resolve), an unreadable plan or intent, treeState null.
export function targetId({ phase, agent, model, command, prompt, key, plan = null, intent = null, root, pr = false, env = process.env, roots = [] }) {
  if (key === null || key === undefined) return null;
  const read = (f) => { try { return f ? readFileSync(f, 'utf8') : null; } catch { return undefined; } };
  const planText = read(plan);
  const intentText = read(intent);
  if (planText === undefined || intentText === undefined) return null;
  const tree = pr ? null : treeState(root, plan ? [plan, join(dirname(plan), 'verify.md')] : [], { env, roots });
  if (!pr && !tree) return null;
  return sha256(JSON.stringify([phase, agent, model, command, prompt, key, planText === null ? null : planCore(planText), intentText, tree])).slice(0, 16);
}

// Where the answer with this ID lives: next to the prompt file of the phase.
export const answerPath = ({ dir, root, phase, id, platform = process.platform }) =>
  join(dirname(promptPath({ dir, root, phase, platform })), `dispatch-${phase}.${id}.answer.md`);

// The answers of a phase in `folder`, newest first: files and links named dispatch-<phase>.<16 hex>.answer.md (lstat,
// never followed). `ok` — a non-empty regular file, the only kind that is ever read.
export function savedAnswers(folder, phase) {
  const name = new RegExp(`^dispatch-${phase}\\.([0-9a-f]{16})\\.answer\\.md$`);
  let names;
  try { names = readdirSync(folder); } catch { return []; }
  const out = [];
  for (const n of names) {
    const m = name.exec(n);
    if (!m) continue;
    try {
      const st = lstatSync(join(folder, n));
      if (st.isFile() || st.isSymbolicLink()) out.push({ file: join(folder, n), id: m[1], ok: st.isFile() && st.size > 0, mtimeMs: st.mtimeMs });
    } catch { /* gone meanwhile */ }
  }
  return out.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

// ---------- prompts ----------

const READ_ONLY = 'Do not modify, create or delete any file and do not run commands that change state; read files and git only.';

// What the prompt names as the change. review: exactly what review itself looked at (`--diff staged|unstaged`, `--base`
// alone = the branch only, `--base` + `--head` = the PR range); check and verify keep the old text (verify with `--base`
// still adds uncommitted changes).
export function diffText(phase, { base, diff, head } = {}) {
  if (phase === 'review') {
    if (head) return `the commit range \`git diff ${base}...${head}\``;
    if (diff === 'staged') return 'the staged changes (`git diff --cached`)';
    if (diff === 'unstaged') return 'the unstaged changes (`git diff`)';
    if (base) return `the branch diff \`git diff ${base}...HEAD\``;
  }
  return base ? `the diff \`git diff ${base}...HEAD\` plus uncommitted changes` : 'the current changes (`git diff HEAD`)';
}

export function buildPrompt(phase, { plan, intent, base, diff: target, head } = {}) {
  const diff = diffText(phase, { base, diff: target, head });
  const docs = [plan && `the plan ${plan}`, intent && `the intent ${intent}`].filter(Boolean).join(' and ');
  if (phase === 'verify') {
    return `You are an independent read-only judge giving a second opinion for a Sattva verify run. ${READ_ONLY} `
      + `Read ${docs || 'the plan'} and compare every task and every intent line (I-1, I-2 …) against ${diff}. `
      + 'Output one line per task and intent line: `<id> — ok | missing | wrong | not proven — <file:line evidence>`; '
      + 'then a line `Unrequested: <changes no task asked for, or none>`; then a last line `Verdict: PASS | PASS-UNPROVEN | FAIL`. '
      + 'Presence in code is not proof of behaviour: say `not proven` when no test or run shows it.';
  }
  if (phase === 'check') {
    return `You are an independent read-only reviewer giving a second opinion on a Sattva plan before approval. ${READ_ONLY} `
      + `Read ${docs || 'the plan'} and the code it names. Find missing tasks, vague tasks, wrong dependencies, duplicates, `
      + 'work nobody asked for, and intent lines (I-n) no task covers. '
      + 'Output one line per finding: `<missing | vague | dependency | duplicate | unrequested | intent-gap> — <task or I-n> — <what and why, with file:line>`; '
      + 'then a last line `Findings: <n>`.';
  }
  // a PR: the code comes from the head commit only — the disk may hold other code, and nothing may be fetched
  const pr = phase === 'review' && head;
  return `You are an independent read-only code reviewer giving a second opinion. ${pr ? 'Do not modify, create or delete any file and do not run commands that change state.' : READ_ONLY} `
    + `Review ${diff}${docs ? ` against ${docs}` : ''}. `
    + (pr ? `Take the code around the changes only from the commit ${head}, with \`git show ${head}:<path>\`; do not read files from the disk (the working tree may hold other code) and do not run git checkout or git fetch. ` : '')
    + 'Report only real defects: bugs, security problems, broken edge cases, missing tests for changed behaviour. '
    + 'Output one line per finding: `<critical | suggestion> — <file:line> — <defect, trigger and consequence>`; '
    + 'then a last line `Findings: <critical n>, <suggestion n>`.';
}

// ---------- run ----------

// Kill the agent and every process it started; true only when the whole tree was killed (taskkill /T exit 0, or the
// process group signal went through). The fallback kills only the agent itself and returns false.
// ponytail: a process that left the group on purpose (setsid) or, on win32, lost its parent before the kill survives;
// closing that needs a Job Object, which Node does not offer.
export function killTree(child, platform = process.platform) {
  if (platform === 'win32') {
    const r = spawnSync(systemExe('taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 5000 });
    if (r.status === 0) return true;
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); return true; } catch { /* not a group leader or already gone */ }
  }
  try { child.kill('SIGKILL'); } catch { /* already gone */ }
  return false;
}

const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
const GRACE_MS = 5000;

// `input` (the prompt) is written to the child's stdin, which is then closed. POSIX: the agent gets its own process group
// (so the whole tree can be killed); Ctrl-C or a closed terminal no longer reach it, so SIGINT / SIGTERM / SIGHUP kill the
// tree and exit while it runs. On timeout `kill` runs, then up to 5 s for `exit`: `timeout` is `killed after N ms` only
// when the tree was killed and the agent exited. After `exit` (the timer is off then) up to 5 s for `close`: a process the
// agent left holding stdout does not keep dispatch waiting. One result; our streams are closed and the child unref-ed.
export function runChild(file, args, { cwd, timeoutMs, env = process.env, input = '', options = {}, platform = process.platform, kill = killTree } = {}) {
  return new Promise((resolveRun) => {
    let out = '';
    let err = '';
    let truncated = false;
    let timedOut = false;
    let killed = false;
    let exited = false;
    let settled = false;
    let child;
    let timer;
    let grace;
    const onSignal = () => { try { kill(child, platform); } finally { process.exit(1); } };
    const done = (r) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(grace);
      for (const s of SIGNALS) process.off(s, onSignal);
      if (child) {
        for (const s of [child.stdin, child.stdout, child.stderr]) s?.destroy();
        child.unref();
      }
      const timeout = !timedOut ? undefined : killed && exited ? `killed after ${timeoutMs} ms`
        : `timed out after ${timeoutMs} ms; could not confirm that the agent stopped`;
      resolveRun({ ...r, timedOut, timeout, truncated, stdout: out, stderr: err });
    };
    try {
      child = spawn(file, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, detached: platform !== 'win32', ...options, shell: false });
    } catch (e) { done({ error: e.message }); return; }
    for (const s of SIGNALS) process.on(s, onSignal);
    // an agent that exits or closes stdin before reading it all gives EPIPE (or another stdin error): ignored, the
    // result comes from spawn, the timeout or the exit code. The handler is in place before the write.
    child.stdin.on('error', () => {});
    child.stdin.end(input);
    timer = setTimeout(() => {
      timedOut = true;
      killed = kill(child, platform);
      if (!exited) grace = setTimeout(() => done({ code: null, signal: null }), GRACE_MS);
    }, timeoutMs);
    // decoded as UTF-8 across chunk borders; the cut never leaves half a surrogate pair and nothing is added after it
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      if (truncated) return;
      out += d;
      if (out.length > MAX_OUTPUT) {
        const cut = /[\uD800-\uDBFF]/.test(out[MAX_OUTPUT - 1]) ? MAX_OUTPUT - 1 : MAX_OUTPUT;
        out = out.slice(0, cut);
        truncated = true;
      }
    });
    child.stderr.on('data', (d) => { if (err.length < 64 * 1024) err += d; });
    child.on('error', (e) => done({ error: e.message }));
    child.on('exit', (code, signal) => {
      exited = true;
      clearTimeout(timer);
      clearTimeout(grace);
      grace = setTimeout(() => done({ code, signal }), GRACE_MS);
    });
    child.on('close', (code, signal) => done({ code, signal }));
  });
}

const FULL_OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;

// What the agent checks: { text, key, pr } (text — the change for the prompt; key — goes into the answer ID: the --diff
// value, both PR commits, the merge-base of --base, '' without a base, null when git cannot tell), or { reason, error }
// for a PR whose commits or contents are not all in the local git (nothing is fetched: gitRun forbids it). review needs
// exactly one target; a bad combination is a UsageError. check and verify take no --diff / --head.
export function reviewTarget({ phase, opts = {}, root, env = process.env, roots = [] }) {
  const { diff, base, head } = opts;
  if (phase !== 'review') {
    if (diff || head) throw new UsageError(`${diff ? '--diff' : '--head'} is for review only`);
  } else {
    if (head && !base) throw new UsageError('--head needs --base (the PR base commit)');
    if (head && opts.plan) throw new UsageError('--head (a PR) takes no --plan');
    const n = [diff, base].filter(Boolean).length;
    if (n !== 1) throw new UsageError(`review needs exactly one target: --diff staged, --diff unstaged, --base <ref> or --base <oid> --head <oid>${n ? ` (got ${n})` : ''}`);
    if (diff && diff !== 'staged' && diff !== 'unstaged') throw new UsageError('--diff takes staged or unstaged');
    if (head && !(FULL_OID.test(base) && FULL_OID.test(head))) throw new UsageError('a PR review needs full commit ids (40 or 64 hex) in --base and --head');
  }
  const git = (args) => gitRun(args, { cwd: root, env, roots });
  const text = diffText(phase, { base, diff, head });
  if (phase === 'review' && diff) return { text, key: diff, pr: false };
  if (phase === 'review' && head) {
    const missing = [base, head].find((oid) => git(['cat-file', '-e', `${oid}^{commit}`]).status !== 0);
    if (missing) return { reason: 'pr-not-local', error: `commit ${missing} is not in the local git; nothing was fetched` };
    if (git(['diff', '--shortstat', '--no-ext-diff', '--no-textconv', `${base}...${head}`]).status !== 0) {
      return { reason: 'pr-not-local', error: `git cannot build the diff ${base}...${head} from local objects (file contents or common history missing); nothing was fetched` };
    }
    return { text, key: `${base}...${head}`, pr: true };
  }
  if (!base) return { text, key: '', pr: false };
  const sha = git(['rev-parse', '--verify', '--end-of-options', `${base}^{commit}`]);
  const mb = sha.status === 0 ? git(['merge-base', sha.stdout.trim(), 'HEAD']) : null;
  return { text, key: mb && mb.status === 0 ? mb.stdout.trim() : null, pr: false };
}

export async function dispatch(phase, opts = {}) {
  const cwd = opts.cwd || process.cwd();
  const env = opts.env || process.env;
  const platform = opts.platform || process.platform;
  // order: phase → settings path (outside the repository) → JSON → projects → phase entry → {prompt}, quotes, relative
  // program (all before any file is written) → review target / PR commits → answer ID → manual, or auto: no-target,
  // state-in-repo, not-found, project-file (custom command only), launchSpec, earlier answers removed, run, target-changed,
  // answer saved
  if (!PHASES.includes(phase)) throw new UsageError(`unknown phase "${phase}" — one of ${PHASES.join(', ')}`);
  const { roots, root, ids } = scan(cwd, env);
  const base = { schema_version: 1, phase };
  const cfgPath = configPath({ file: opts.config, env, cwd, root });
  if (!existsSync(cfgPath)) return { ...base, status: 'noop', reason: 'no-config' };
  if (inRoots(cfgPath, roots)) {
    return { ...base, status: 'error', reason: 'config-in-repo', error: `${cfgPath} is inside the repository and was not read; keep sattva-dispatch.json outside it (CLAUDE_CONFIG_DIR or --config)` };
  }
  const cfgFile = real(cfgPath); // read exactly the path that was checked
  const config = loadConfig(cfgFile);
  if (!isListed(config, ids)) return { ...base, status: 'noop', reason: 'project-not-listed' };
  const r = resolvePhase(config, phase);
  if (r.status === 'noop') return { ...base, status: 'noop', reason: r.reason };
  // the prompt never goes into argv (manual and auto alike): refuse before the template is parsed or anything is written
  if (r.command.includes('{prompt}')) {
    return { ...base, status: 'error', reason: 'prompt-in-argv', error: `the command of agent "${r.agent}" contains {prompt}: remove {prompt} and the flag before it — the prompt now reaches the CLI on stdin` };
  }
  const { file, args } = buildArgv(r.command, { model: r.model, phase });
  const head = { ...base, agent: r.agent, model: r.model || null, mode: r.mode };
  if (isRelativeCommand(file, platform)) {
    return { ...head, status: 'error', reason: 'relative-command', error: `the program of agent "${r.agent}" is a relative path, which would run a file from the project: give its name (looked up on PATH) or its full path in agents.${r.agent}.command` };
  }
  // what to check (flags; for a PR both commits and the whole diff in the local git) — only now, so dispatch switched
  // off stays a noop even when review flags are missing
  const target = reviewTarget({ phase, opts, root, env, roots });
  if (target.reason) return { ...head, status: 'error', reason: target.reason, error: target.error };

  const planAbs = opts.plan ? resolve(cwd, opts.plan) : null;
  const intentAbs = planAbs && existsSync(join(dirname(planAbs), 'intent.md')) ? join(dirname(planAbs), 'intent.md') : null;
  const prompt = opts.prompt || buildPrompt(phase, {
    plan: planAbs && rel(root, planAbs),
    intent: intentAbs && rel(root, intentAbs),
    base: opts.base,
    diff: opts.diff,
    head: opts.head,
  });
  const outAbs = opts.out ? resolve(cwd, opts.out) : null;
  const manual = r.mode !== 'auto' || opts.print;
  // (8) the answer ID — only after every refusal above; manual mode with --out never reads an answer, so it needs none
  const idNow = () => targetId({ phase, agent: r.agent, model: r.model, command: r.command, prompt, key: target.key, plan: planAbs, intent: intentAbs, root, pr: target.pr, env, roots });
  const id = manual && outAbs ? null : idNow();

  if (manual) {
    // `run` names the program dispatch found (npm puts codex.cmd next to codex.ps1; PowerShell could pick another one)
    const exe = resolveExecutable(file, { env: safeEnv(env, { roots, platform }), platform, cwd: root });
    const bad = platform === 'win32' ? unsafeManualValue([file, ...args], exe) : -1;
    if (bad >= 0) {
      return { ...head, status: 'error', reason: 'unsafe-arg', error: `value ${bad} of the command (0 is the program) cannot be passed safely through PowerShell: it is empty, holds ", ends with \\, or (for a .cmd/.bat or a program that was not found) holds one of % ! ^ & | < > ( ) or a line break — change agents.${r.agent}.command or the model` };
    }
    const promptFile = promptPath({ dir: claudeDir(env, cwd), root, phase, platform });
    if (inRoots(promptFile, roots)) {
      return { ...head, status: 'error', reason: 'state-in-repo', error: `the prompt file ${promptFile} would be inside the repository; set CLAUDE_CONFIG_DIR to a folder outside it` };
    }
    try { writeFresh(promptFile, prompt); } catch (e) {
      return { ...head, status: 'error', reason: 'prompt-file', error: `could not write the prompt file ${promptFile}: ${e.code || 'write failed'}` };
    }
    // the answer: current (this ID, a non-empty file) or stale (only other IDs, never read); one answer of the phase is
    // kept — the current one, else the newest; a failed delete does not stop reading the current one. --out is never
    // read: nothing tells which code it was about.
    const answerFile = !outAbs && id ? join(dirname(promptFile), `dispatch-${phase}.${id}.answer.md`) : null;
    let answer = 'none';
    if (answerFile) {
      const saved = savedAnswers(dirname(promptFile), phase);
      const keepOne = saved.find((s) => s.id === id && s.ok) || saved.find((s) => s.ok);
      if (keepOne) answer = keepOne.id === id ? 'current' : 'stale';
      for (const s of saved) if (s !== keepOne) try { unlinkSync(s.file); } catch { /* left in place */ }
    }
    const outputFile = outAbs || answerFile;
    const run = manualLine({ file: exe || file, args, promptFile, platform, pr: target.pr });
    return {
      ...head,
      status: 'manual',
      answer,
      command: { file, args },
      cwd: root,
      prompt_file: promptFile,
      run,
      output_file: outputFile,
      instructions: answer === 'current'
        ? `The answer in ${outputFile} was made for this code, plan and settings: read it; the command need not run again.`
        : `${answer === 'stale' ? 'An earlier answer was made for other code, plan or settings and is not used. ' : ''}`
          + `Run the command from ${root} in a terminal${outputFile ? ` and save its answer to ${outputFile}` : ''}; it feeds ${promptFile} to the CLI on stdin. Sattva did not start it.`,
    };
  }

  // auto: the answer must be tied to the code before anything runs
  if (!id) {
    return { ...head, status: 'error', reason: 'no-target', error: 'the answer cannot be tied to the code: git cannot list the files (outside git, no commit yet, git refused, a file unreadable or too large) or the --base merge-base is unknown; nothing was run' };
  }
  // without --out the answer goes next to the prompt (claudeDir); its folder must be outside the repository (a link at
  // the file itself is unlinked below, never followed). With --out claudeDir is not touched.
  const answerFile = outAbs ? null : answerPath({ dir: claudeDir(env, cwd), root, phase, id, platform });
  if (answerFile && inRoots(dirname(answerFile), roots)) {
    return { ...head, status: 'error', reason: 'state-in-repo', error: `the answer file ${answerFile} would be inside the repository; set CLAUDE_CONFIG_DIR to a folder outside it or give --out` };
  }

  // the CLI is looked up and run with project folders dropped from PATH (and, on win32, no current-folder search), so
  // neither it nor a program it calls by name (node, git) can come from the repository
  // a PR review: the agent's git cannot fetch missing objects either
  const runEnv = { ...safeEnv(env, { roots, platform }), ...(target.pr ? { GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none' } : {}) };
  const exe = resolveExecutable(file, { env: runEnv, platform, cwd: root });
  if (!exe) return { ...head, status: 'error', reason: 'not-found', error: `"${file}" is not on PATH — project folders on PATH are skipped: install the ${r.agent} CLI outside the project (a CLI inside it can only be run by hand) or set agents.${r.agent}.command in ${cfgFile}` };
  // a custom command (own agent or a replaced built-in one) may not run or read a file of the project, which another
  // branch could swap: the error names the value by its number only
  if (r.custom) {
    const bad = projectFile({ values: [exe, ...args], root, roots, env, platform });
    if (bad >= 0) return { ...head, status: 'error', reason: 'project-file', error: `value ${bad} of the command (0 is the program) points at a file of the project, which auto mode does not run or pass: keep the program and its scripts outside the project (agents.${r.agent}.command) or use manual mode` };
  }
  const spec = launchSpec(exe, args, { cwd: root, env, platform });
  if (spec.error) return { ...head, status: 'error', reason: spec.reason, error: spec.error };
  // the earlier answers of the phase go before the run, so after a failure no old answer passes for a new one; an --out
  // file is replaced only on success
  if (answerFile) {
    for (const s of savedAnswers(dirname(answerFile), phase)) {
      try { unlinkSync(s.file); } catch (e) {
        return { ...head, status: 'error', reason: 'answer-file', error: `could not remove the earlier answer ${s.file} (${e.code || 'unlink failed'}); nothing was run` };
      }
    }
  }

  const res = await runChild(spec.file, spec.args, { cwd: root, timeoutMs: r.timeoutMs, env: runEnv, input: prompt, options: spec.options, platform });
  // the answer file is written only on success; on any error output_file is null and the agent's output stays in stdout
  const extra = { command: { file: spec.file, args: spec.args }, output_file: null, stdout: res.stdout };
  if (res.error) return { ...head, ...extra, status: 'error', reason: 'spawn', error: res.error };
  if (res.timedOut) return { ...head, ...extra, status: 'error', reason: 'timeout', error: res.timeout };
  if (res.code !== 0) return { ...head, ...extra, status: 'error', reason: 'exit', exit_code: res.code, error: (res.stderr || '').trim().split('\n').slice(-3).join(' | ') };
  if (!res.stdout.trim()) return { ...head, ...extra, status: 'error', reason: 'empty-output', exit_code: 0, error: 'the agent exited with code 0 but printed no answer' };
  if (idNow() !== id) {
    return { ...head, ...extra, status: 'error', reason: 'target-changed', exit_code: 0, error: 'the code, plan or intent changed while the agent ran (perhaps the agent itself changed a file): its answer is about other code and was not saved' };
  }
  const saveTo = outAbs || answerFile;
  try { writeFresh(saveTo, res.stdout + (res.truncated ? '\n[output truncated at 1 MiB]\n' : '')); } catch (e) {
    return { ...head, ...extra, status: 'error', reason: 'answer-file', exit_code: 0, error: `the agent finished but its answer could not be saved to ${saveTo} (${e.code || 'write failed'}); its output is passed on as is (stderr with --json, stdout otherwise)` };
  }
  return { ...head, ...extra, status: 'completed', exit_code: 0, truncated: res.truncated || undefined, output_file: saveTo, stdout: undefined };
}

// ---------- CLI ----------

// flags whose value can never be empty or start with `-` (a path like that is written `./-name`)
const VALUE_FLAGS = { '--plan': 'plan', '--base': 'base', '--head': 'head', '--diff': 'diff', '--out': 'out', '--config': 'config' };

// JSON mode is known before parsing, so a broken command line still answers in JSON; the word after --prompt is text
export function jsonMode(argv) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--prompt') i++;
    else if (argv[i] === '--json') return true;
  }
  return false;
}

export function parseArgs(argv) {
  const o = { json: false, print: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') o.json = true;
    else if (a === '--print') o.print = true;
    else if (a === '--prompt') { // taken as is, even `--json`
      if (i + 1 >= argv.length) throw new UsageError('--prompt needs a value');
      o.prompt = argv[++i];
    } else if (VALUE_FLAGS[a]) {
      const v = argv[i + 1];
      if (v === undefined || v === '' || v.startsWith('-')) throw new UsageError(`${a} needs a value (a path that starts with - is written ./-name)`);
      o[VALUE_FLAGS[a]] = v;
      i++;
    } else if (a.startsWith('-')) throw new UsageError(`unknown flag ${a}`);
    else if (!o.phase) o.phase = a;
    else throw new UsageError(`unexpected argument ${a}`);
  }
  if (!o.phase) throw new UsageError(`usage: dispatch.mjs <${PHASES.join('|')}> [--plan <plan.md>] [--diff <staged|unstaged>] [--base <ref> [--head <oid>]] [--prompt <text>] [--out <file>] [--print] [--json]`);
  return o;
}

export function formatText(r) {
  if (r.status === 'noop') return '';
  if (r.status === 'manual') {
    return [
      `dispatch ${r.phase}: manual — ${r.agent}${r.model ? ` (${r.model})` : ''}, Sattva did not start it`,
      r.answer === 'current' ? `Answer: current — ${r.output_file} was made for this code, plan and settings; read it instead of running the command.` : '',
      r.answer === 'stale' ? 'Answer: stale — an earlier answer was made for other code, plan or settings and is not used; run the command again.' : '',
      `Run from ${r.cwd}:`,
      `  ${r.run}`,
      r.output_file && r.answer !== 'current' ? `Save the answer to ${r.output_file}.` : '',
    ].filter(Boolean).join('\n');
  }
  if (r.status === 'completed') return `dispatch ${r.phase}: completed — ${r.agent}${r.output_file ? `, answer in ${r.output_file}` : ''}${r.truncated ? ' (truncated at 1 MiB)' : ''}`;
  return `dispatch ${r.phase}: error — ${r.reason}: ${r.error || ''}`.trim();
}

// JSON mode: every line of the agent's output goes to stderr as `| <line>`, ending with a line break, so even with
// stdout and stderr mixed into one stream the only line that starts with `{` is the result
export const quoteLines = (text) => text.replace(/(\r\n|[\n\r\u2028\u2029])$/, '').split(/\r\n|[\n\r\u2028\u2029]/).map((l) => `| ${l}\n`).join('');
// the result line: U+2028 / U+2029 (valid raw in JSON) are escaped, so no reader splits it
const jsonLine = (obj) => JSON.stringify(obj).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029') + '\n';
// resolves after the write callback, also when it reports an error (a closed reader): nothing throws
const put = (stream, text) => new Promise((res) => {
  if (!text) { res(); return; }
  try { stream.write(text, () => res()); } catch { res(); }
});

// exit through process.exitCode, never process.exit(): Node then flushes our stdout / stderr before it ends
async function main() {
  for (const s of [process.stdout, process.stderr]) s.on('error', () => { /* EPIPE: the reader is gone */ });
  const argv = process.argv.slice(2);
  const json = jsonMode(argv);
  let o;
  try { o = parseArgs(argv); } catch (e) {
    process.exitCode = 2; // set first: a write that never calls back cannot change the exit code
    if (json) await put(process.stdout, jsonLine({ schema_version: 1, phase: PHASES.includes(argv[0]) ? argv[0] : null, status: 'error', reason: 'usage', error: e.message }));
    else await put(process.stderr, `dispatch: ${e.message}\n`);
    return;
  }
  // the old project file hint goes with every status: `notice` in the JSON line, or one stderr line in text mode
  let notice = null;
  try { notice = legacyNotice({ env: process.env, cwd: process.cwd() }); } catch { /* a hint never fails the run */ }
  const extra = notice ? { notice } : {};
  if (notice && !o.json) await put(process.stderr, `dispatch: ${notice}\n`);
  let r;
  try { r = await dispatch(o.phase, o); } catch (e) {
    const code = e instanceof UsageError ? 2 : 1;
    process.exitCode = code;
    if (o.json) await put(process.stdout, jsonLine({ schema_version: 1, phase: o.phase, status: 'error', reason: code === 2 ? 'usage' : 'config', error: e.message, ...extra }));
    else await put(process.stderr, `dispatch: ${e.message}\n`);
    return;
  }
  process.exitCode = r.status === 'error' ? 1 : 0;
  if (o.json) {
    // the child's own stdout never goes to our stdout in JSON mode, and the result line follows it: it cannot
    // impersonate the result object
    if (r.stdout) await put(process.stderr, quoteLines(r.stdout));
    const { stdout, ...obj } = r;
    await put(process.stdout, jsonLine({ ...obj, ...extra }));
  } else {
    const t = formatText(r);
    if (t) await put(process.stdout, t + '\n');
    if (r.stdout) await put(process.stdout, r.stdout);
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) main();
