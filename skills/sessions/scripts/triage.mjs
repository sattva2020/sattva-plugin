#!/usr/bin/env node
// Sattva · sessions — classify the child sessions of a main session: archive / message / waiting.
// The decision is mechanical (git + plan files); the model only gathers the input and carries out the result.
// CLI:  triage.mjs classify <sessions.json> --self <sessionId>   → JSON { archive, message, waiting, working }
//       triage.mjs git                                          → read-only table for the worktrees of this repo
//       triage.mjs sent <sessionId> <step>                      → remember that <step> was sent to <sessionId>
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve, isAbsolute, basename, dirname, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { show } from '../../implement/scripts/owner.mjs';
import { gitRun, real, safeEnv } from '../../verify/scripts/dispatch.mjs';

const PLAN_PATH = /^docs\/sattva\/[A-Za-z0-9._-]+\/plan\.md$/;
const text = (step) => `Sattva: осталось — ${step}. Сделай этот шаг и закончи ход.`;

// Paths are compared only normalized: resolve, forward slashes, lower case on win32.
export const norm = (p) => {
  if (!p) return '';
  const s = resolve(p).replace(/\\/g, '/').replace(/\/+$/, '');
  return process.platform === 'win32' ? s.toLowerCase() : s;
};
const inside = (child, parent) => !!child && !!parent && child !== parent && child.startsWith(parent + '/');

// git as dispatch runs it (gitRun): no fsmonitor, no filter driver, no optional locks (no index write, so no
// post-index-change hook), no fetch, a PATH without the project's folders — a repository's config or a git planted in it
// must not start a program. Cleaning the PATH resolves every entry against every folder, so it is done once per set of
// folders; gitRun gets the clean environment and no roots to compare again.
const cleaned = new Map();
const known = new Map();
function envOf(cwd) {
  if (!known.has(cwd)) {
    // from the path as given too: a link inside a project leads out of it
    const own = new Map([...fsFolders(real(cwd)), ...fsFolders(resolve(cwd))].map((p) => [norm(p), p]));
    if (!own.size) own.set(norm(cwd), cwd);
    const key = JSON.stringify([...own.keys()].sort());
    if (!cleaned.has(key)) {
      // a folder inside another one, by the given and by the real path, is covered by it
      const all = [...own.values()].map((p) => ({ p, given: norm(p), real: norm(real(p)) }));
      const roots = all.filter((a) => !all.some((b) => inside(a.given, b.given) && inside(a.real, b.real))).map((a) => a.p);
      cleaned.set(key, safeEnv(process.env, { roots }));
    }
    known.set(cwd, cleaned.get(key));
  }
  return known.get(cwd);
}
// The project's folders — every worktree, the main checkout, superprojects with their worktrees — read without git: a git
// planted in one of them would start on the very call that asks for them. projectRoots of dispatch runs git per session.
function fsFolders(cwd, out = []) {
  const read = (f) => { try { return readFileSync(f, 'utf8').trim(); } catch { return ''; } };
  const tops = [];
  // a repository above counts only when its .gitmodules names the one below: dotfiles in the home folder do not
  const holds = (d) => !tops.length || read(join(d, '.gitmodules')).includes(relative(d, tops.at(-1)).replace(/\\/g, '/'));
  for (let d = cwd; ; d = dirname(d)) {
    if (existsSync(join(d, '.git')) && holds(d)) tops.push(d);
    if (dirname(d) === d) break;
  }
  for (const top of tops) {
    if (out.includes(top)) continue;
    out.push(top);
    const link = /^gitdir:\s*(.+)$/m.exec(read(join(top, '.git')))?.[1];
    const gitDir = link ? resolve(top, link) : join(top, '.git');
    const common = resolve(gitDir, read(join(gitDir, 'commondir')));
    const list = join(common, 'worktrees');
    let names = [];
    try { names = readdirSync(list); } catch { /* no other worktree */ }
    for (const n of names) { const f = read(join(list, n, 'gitdir')); if (f) out.push(dirname(resolve(list, n, f))); }
    // up to the .git that holds it: the main checkout (it may lie in a superproject too), or for a submodule
    // (<super>/.git/modules/<name>) the superproject
    let up = common;
    while (basename(up) !== '.git' && dirname(up) !== up) up = dirname(up);
    if (basename(up) === '.git') { fsFolders(real(dirname(up)), out); out.push(dirname(up)); } // also when its .git is gone
  }
  return out;
}
// owner.mjs starts git itself: it gets the same PATH, and no fsmonitor (its fetch reads the index), through its
// environment. `show` never compares the work tree, so no filter driver can start there
function ownerShow(dir, plan, opts = {}) {
  const env = { ...envOf(dir) };
  const n = Number(env.GIT_CONFIG_COUNT) || 0;
  Object.assign(env, { [`GIT_CONFIG_KEY_${n}`]: 'core.fsmonitor', [`GIT_CONFIG_VALUE_${n}`]: 'false', GIT_CONFIG_COUNT: String(n + 1) });
  return show(plan, { cwd: dir, env, ...opts });
}
// The other commands here (rev-list, log --name-only, ls-files -s, rev-parse, worktree list) never read a work-tree file, so
// no filter driver can start: gitRun without its extra git start that lists the drivers. The panel pays for each start.
const quickGit = (cwd, args) => spawnSync('git', ['-c', 'core.fsmonitor=false', '-c', 'log.showSignature=false', ...args], {
  cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 256 * 1024 * 1024,
  env: { ...envOf(cwd), GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none' },
});
export function git(cwd, ...args) {
  if (!existsSync(cwd)) return { code: 128, out: '', err: `cannot change to '${cwd}': No such file or directory` };
  const r = args[0] === 'status' ? gitRun(args, { cwd, env: envOf(cwd) }) : quickGit(cwd, args);
  if (r.error) throw new Error(r.error.message);
  return { code: r.status, out: args.includes('-z') ? r.stdout ?? '' : (r.stdout ?? '').replace(/\r\n/g, '\n'), err: (r.stderr ?? '').trim() };
}
function gitOk(cwd, ...args) {
  const r = git(cwd, ...args);
  if (r.code !== 0) throw new Error(r.err.split('\n')[0] || `git ${args[0]} exited ${r.code}`);
  return r.out;
}

// ponytail: copy of gate.mjs plans()/openRelease/openTasks — not exported there; share if a third copy appears
const section = (body, name) => {
  const out = [];
  let on = false;
  for (const l of body.split('\n')) {
    if (/^## /.test(l)) on = new RegExp(`^## ${name}\\b`).test(l);
    else if (on) out.push(l);
  }
  return out;
};
export function readPlan(body) {
  const lines = body.split('\n');
  const header = lines.find((l) => /^Level:/.test(l)) ?? lines.find((l) => /^Status:/.test(l)) ?? '';
  const status = header.match(/\bStatus:\s*([a-z]+)/i)?.[1]?.toLowerCase() ?? 'unknown';
  const unchecked = section(body, 'Tasks').filter((l) => /^\s*- \[ \]/.test(l));
  const open = unchecked.filter((l) => !l.includes('BLOCKED:'));
  const done = section(body, 'Tasks').filter((l) => /^\s*- \[x\]/i.test(l)).length;
  const blocked = unchecked.length > 0 && open.length === 0 ? unchecked[0].split('BLOCKED:')[1].trim() : null;
  const release = section(body, 'Release').filter((l) => /^\s*- \[ \]/.test(l)).map((l) => l.match(/R\d+/)?.[0] ?? 'R?');
  return { status, open: open.length, blocked, release, done, total: done + unchecked.length };
}

// the verdict is the first one in the header of verify.md (text before the first `## `); a quote below never counts (I-35)
export const headVerdict = (text) => {
  const v = text.replace(/\r/g, '');
  const cut = v.search(/^## /m);
  return (cut < 0 ? v : v.slice(0, cut)).match(/Verdict:\s*(PASS-UNPROVEN|PASS|FAIL)/)?.[1] ?? null;
};

// `git status --porcelain -z`: plain paths (no quoting), a rename/copy entry is followed by its old path. In this call
// a submodule counts by its commit only: walking its files would run the filter drivers of its own config, which gitRun
// never saw. Its files come from a status of its own (nested submodules too): unsaved work there dies with the worktree.
function status(dir, ignored, seen = new Set([real(dir)])) {
  const parts = gitOk(dir, 'status', '--porcelain', '-z', '--branch', '--no-ahead-behind', '-uall', '--ignore-submodules=dirty', ...(ignored ? ['--ignored=matching'] : [])).split('\0');
  const files = [];
  const kept = [];
  let head = '';
  for (let i = 0; i < parts.length; i++) {
    const e = parts[i];
    if (!e) continue;
    if (e.startsWith('## ')) { head = e.slice(3).split('...')[0]; continue; } // the branch, or `HEAD (no branch)`
    if (/[RC]/.test(e.slice(0, 2))) i++; // skip the old path of a rename/copy
    // ponytail: an ignored folder (node_modules/, dist/) counts as regenerable, an ignored file (.env) as data
    if (e.startsWith('!! ')) { if (!e.endsWith('/')) kept.push(e.slice(3)); } else files.push(e.slice(3));
  }
  // mode 160000 = a submodule; `:/` = the whole index even when dir is a subfolder, paths relative to dir
  for (const e of gitOk(dir, 'ls-files', '-s', '-z', ':/').split('\0')) {
    if (!e.startsWith('160000 ')) continue;
    const path = e.slice(e.indexOf('\t') + 1);
    const sub = join(dir, path);
    if (path.includes('\ufffd')) { files.push(path); continue; } // not UTF-8: cannot be read, so it holds
    if (seen.has(real(sub)) || !existsSync(join(sub, '.git'))) continue; // in a conflict, a link back; or not checked out
    seen.add(real(sub));
    known.set(sub, envOf(dir)); // dir's folders cover everything inside it
    // git must answer for this folder: a .git it does not accept is skipped on the way up (the superproject would
    // answer), and core.worktree can point anywhere
    if (real(gitOk(sub, 'rev-parse', '--show-toplevel').replace(/\n$/, '')) !== real(sub)) throw new Error(`submodule ${path}: its work tree is elsewhere`);
    files.push(...status(sub, false, seen).files.map((f) => `${path}/${f}`));
  }
  return { files, ignored: kept, head };
}

const ownTree = (s) => !!s.worktreePath && existsSync(s.worktreePath) && norm(s.worktreePath) !== norm(s.originCwd || s.worktreePath);
export const sessionDir = (s) => (ownTree(s) ? s.worktreePath : s.originCwd || s.worktreePath);

// Facts about one session from git and its plan files.
export function facts(s) {
  const own = ownTree(s);
  const dir = sessionDir(s);
  const count = (from, to) => Number(gitOk(dir, 'rev-list', '--count', `${from}..${to}`).trim());
  const branch = s.branch === 'HEAD' ? null : s.branch;
  const ref = branch ? `refs/heads/${branch}` : 'HEAD'; // a detached worktree is judged by its HEAD
  // branches by their full name: for a short one git takes a tag of the same name first
  let base = `refs/heads/${s.sourceBranch || 'main'}`;
  let ownCommits;
  try { ownCommits = count(base, ref) > 0; } catch {
    base = s.sourceBranch || 'main'; // not a local branch: origin/main, a commit
    ownCommits = count(base, ref) > 0;
  }
  const merged = !ownCommits; // nothing in base..ref = ref is an ancestor of base; each git call here costs the panel time
  const { files, ignored, head } = status(dir, own); // the archive removes only an own worktree
  // ...and with it the commits only its HEAD holds: one more git start, only when HEAD has left the merged branch
  const headAhead = own && !!branch && merged && head !== branch && count(base, 'HEAD') > 0;
  const folders = new Map(); // task folder → did the session change its plan.md or verify.md
  // план сессии — её невлитые коммиты (D19); влитое уже в базовой ветке
  const logArgs = ['log', '--no-merges', '--name-only', '--format=', `${base}..${ref}`, '--', 'docs/sattva'];
  for (const f of [...(ownCommits ? gitOk(dir, ...logArgs).split('\n') : []), ...files]) {
    const m = f.replace(/\\/g, '/').match(/^docs\/sattva\/([^/]+)\/((?:plan|verify)\.md$)?/);
    if (m) folders.set(m[1], !!m[2] || !!folders.get(m[1]));
  }
  const plans = [...folders.keys()].sort().reverse().flatMap((name) => {
    const edited = folders.get(name);
    const rel = `docs/sattva/${name}`;
    const abs = join(dir, rel);
    const planFile = join(abs, 'plan.md');
    if (!existsSync(planFile)) return existsSync(join(abs, 'intent.md')) ? [{ name, path: `${rel}/plan.md`, intentOnly: true, edited }] : [];
    const p = readPlan(readFileSync(planFile, 'utf8').replace(/\r/g, ''));
    const vFile = join(abs, 'verify.md');
    let verdict = null;
    let fixedAfterFail = false;
    if (existsSync(vFile)) {
      verdict = headVerdict(readFileSync(vFile, 'utf8'));
      if (verdict === 'FAIL') {
        const last = gitOk(dir, 'log', '-1', '--format=%H', '--', `${rel}/verify.md`).trim();
        fixedAfterFail = !!last && count(last, ref) > 0;
      }
    }
    return [{ name, path: `${rel}/plan.md`, ...p, verify: existsSync(vFile), verdict, fixedAfterFail, edited }];
  });
  return { own, merged, ownCommits, headAhead, dirty: files.length > 0, files, ignored, plans };
}

const done = (p) => !p.intentOnly && p.status === 'verified' && p.release.length === 0;

// Rows 7–14 of the plan's rule table for one plan; null = this plan gives no result.
export function planRow(p) {
  if (p.intentOnly) return null;
  if (p.fixedAfterFail) return { group: 'message', step: `/sattva:verify ${p.path}`, plan: p.path };
  if (p.verdict === 'FAIL') return { group: 'message', step: '/sattva:fix verify', plan: p.path };
  if (p.verdict === 'PASS-UNPROVEN' && p.status !== 'verified') return { group: 'waiting', reason: 'ждёт accept', code: 'accept' };
  if (p.status === 'implementing' && p.blocked) return { group: 'waiting', reason: `BLOCKED: ${p.blocked}`, code: 'blocked', arg: p.blocked };
  if ((p.status === 'approved' || p.status === 'implementing') && p.open > 0) return { group: 'message', step: `/sattva:implement ${p.path}`, plan: p.path };
  if (p.status === 'implementing' && p.open === 0 && !p.verify) return { group: 'message', step: `/sattva:verify ${p.path}`, plan: p.path };
  if (p.status === 'draft') return { group: 'waiting', reason: 'план ждёт Approve', code: 'approve' };
  if (p.status === 'verified' && p.release.length) return { group: 'waiting', reason: `релиз: ${p.release.join(', ')} — ваш шаг`, code: 'release', arg: p.release.join(', ') };
  return null;
}

// The rule table of the plan (Design → «Правило»), rows 6–21, for an idle session.
export function decide(s, f) {
  for (const p of f.plans.filter((x) => !done(x))) {
    const r = planRow(p);
    if (r) return r;
  }
  if (f.dirty && !f.merged && f.plans.every(done)) return { group: 'message', step: 'закоммить изменения' };
  if (f.dirty) return { group: 'waiting', reason: `незакоммиченные файлы: ${f.files.slice(0, 10).join(', ')}`, files: f.files.slice(0, 50), code: 'dirty', arg: f.files.slice(0, 3).join(', ') };
  if (f.ignored?.length) return { group: 'waiting', reason: `игнорируемые файлы удалятся с worktree: ${f.ignored.slice(0, 10).join(', ')}`, files: f.ignored.slice(0, 50), code: 'ignored', arg: f.ignored.slice(0, 3).join(', ') };
  const intent = f.plans.find((p) => p.intentOnly);
  if (intent) return { group: 'waiting', reason: 'intent без плана — `/sattva:plan`', code: 'intent' };
  // a plan that is not verified-without-R<n> and gave no step above is never archived (I-2, I-3)
  if (f.plans.every(done)) {
    if (f.headAhead) return { group: 'waiting', reason: `влить HEAD своего worktree в ${s.sourceBranch || 'main'} — ваш шаг`, code: 'merge', arg: `HEAD → ${s.sourceBranch || 'main'}` };
    if (!f.own || !f.ownCommits || f.merged) return { group: 'archive' };
    return { group: 'waiting', reason: `влить ${s.branch || 'HEAD'} в ${s.sourceBranch || 'main'} — ваш шаг`, code: 'merge', arg: `${s.branch || 'HEAD'} → ${s.sourceBranch || 'main'}` };
  }
  const statuses = f.plans.map((p) => p.status ?? 'intent').join(', ');
  return { group: 'waiting', reason: `не распознано: ${statuses}`, code: 'unrecognised', arg: statuses };
}

export function classify(sessions, { self, sent = {}, factsOf = facts, ownerOf = null } = {}) {
  if (!self) throw new Error('--self is required');
  const byId = new Map(sessions.map((s) => [s.sessionId, s]));
  const depth = (s) => {
    let d = 0;
    for (let p = s.parentSessionId; p !== self; p = byId.get(p)?.parentSessionId) {
      if (!p || !byId.has(p) || ++d > sessions.length) return -1; // chain ended without reaching --self
    }
    return d;
  };
  const family = sessions.filter((s) => s.sessionId !== self && !s.isArchived && depth(s) >= 0);
  if (!sessions.some((s) => s.parentSessionId === self)) throw new Error(`--self ${self}: no child sessions in input`);
  const isDesc = (d, a) => {
    for (let p = d.parentSessionId; p && p !== self; p = byId.get(p)?.parentSessionId) if (p === a.sessionId) return true;
    return false;
  };
  const out = { archive: [], message: [], waiting: [], working: 0 };
  const result = new Map();
  const put = (s, r) => {
    result.set(s.sessionId, r.group);
    const base = { sessionId: s.sessionId, title: s.title ?? s.sessionId };
    if (r.group === 'archive') out.archive.push({ ...base, depth: depth(s) });
    else if (r.group === 'message') out.message.push({ ...base, step: r.step, text: text(r.step) });
    else if (r.group === 'waiting') out.waiting.push({ ...base, reason: r.reason, ...(r.files ? { files: r.files } : {}), ...(r.code ? { code: r.code } : {}), ...(r.arg ? { arg: r.arg } : {}) });
    else out.working += 1;
  };
  // deepest first, so a parent sees what happened to its children
  for (const s of [...family].sort((a, b) => depth(b) - depth(a))) {
    const state = s.state ?? 'unknown';
    if (state === 'working') { put(s, { group: 'working' }); continue; }
    if (state === 'failed' || state === 'stopped') { put(s, { group: 'waiting', reason: 'ход упал или остановлен', code: 'failed' }); continue; }
    if (state === 'unknown') { put(s, { group: 'waiting', reason: 'состояние неизвестно — повторите разбор', code: 'unknown' }); continue; }
    if (state === 'waiting') { put(s, { group: 'waiting', reason: 'ждёт вашего ответа', code: 'answer' }); continue; }
    const mine = norm(s.worktreePath);
    // a descendant already in this run's archive no longer counts; a worktree inside my own worktree always does —
    // not in the shared folder (worktreePath = originCwd), which holds every session's worktree (Design `nested`)
    const nested = family.some((o) => o !== s &&
      ((isDesc(o, s) && result.get(o.sessionId) !== 'archive') ||
        (mine && mine !== norm(s.originCwd) && (inside(norm(o.worktreePath), mine) || inside(norm(o.originCwd), mine)))));
    if (nested) { put(s, { group: 'waiting', reason: 'есть живые дочерние сессии', code: 'nested' }); continue; }
    if (state !== 'idle') { put(s, { group: 'waiting', reason: `состояние ${state} не распознано`, code: 'state' }); continue; }
    let r;
    try {
      r = decide(s, factsOf(s));
    } catch (e) {
      r = { group: 'waiting', reason: `git: ${String(e.message).split('\n')[0]}`, code: 'git' };
    }
    if (r.group === 'message') {
      if (r.plan && !PLAN_PATH.test(r.plan)) r = { group: 'waiting', reason: 'путь плана не прошёл проверку', code: 'path' };
      else if (sent[s.sessionId]?.step === r.step) r = { group: 'waiting', reason: `не продвинулась после «${r.step}»`, code: 'stuck', arg: r.step };
      else if (ownerOf && r.plan && /^\/sattva:(implement|fix) /.test(r.step)) {
        let o = null;
        try { o = ownerOf(sessionDir(s), r.plan); } catch { /* no answer → the step stays: better an extra step than a stuck session */ }
        if (o?.live && !o.mine) r = { group: 'waiting', reason: `план ведёт ${o.owner.place} · ветка ${o.owner.branch} с ${o.owner.since}`, code: 'owner', arg: `${o.owner.place} · ${o.owner.branch}` };
      }
    }
    put(s, r);
  }
  out.archive.sort((a, b) => b.depth - a.depth);
  for (const a of out.archive) delete a.depth;
  return out;
}

// Worktrees of the repository at `root` as sessions for read-only mode (no session tools).
export function gitSessions(root) {
  const blocks = gitOk(root, 'worktree', 'list', '--porcelain').split('\n\n').filter((b) => b.trim());
  const entries = blocks.map((b) => ({
    path: b.match(/^worktree (.+)$/m)?.[1],
    branch: b.match(/^branch refs\/heads\/(.+)$/m)?.[1],
  }));
  const [main, ...rest] = entries;
  return rest.filter((w) => w.path).map((w) => {
    const name = basename(w.path);
    return { sessionId: name, title: name, state: 'idle', parentSessionId: '__main__', worktreePath: w.path, originCwd: main.path, branch: w.branch, sourceBranch: main.branch };
  });
}

function storeFile(cwd = process.cwd()) {
  const dir = gitOk(cwd, 'rev-parse', '--git-common-dir').trim();
  return join(isAbsolute(dir) ? dir : resolve(cwd, dir), 'sattva-sessions.json');
}
export const readSent = (cwd) => {
  const f = storeFile(cwd);
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {};
};
export function recordSent(id, step, cwd) {
  const all = readSent(cwd);
  all[id] = { step, at: new Date().toISOString() };
  writeFileSync(storeFile(cwd), JSON.stringify(all, null, 2) + '\n');
}

function main(argv) {
  const [cmd, ...rest] = argv;
  if (cmd === 'classify') {
    const i = rest.indexOf('--self');
    const self = i >= 0 ? rest[i + 1] : null;
    const file = rest.find((a, k) => !a.startsWith('--') && rest[k - 1] !== '--self');
    const sessions = JSON.parse(readFileSync(file, 'utf8'));
    process.stdout.write(JSON.stringify(classify(sessions, { self, sent: readSent(), ownerOf: (dir, plan) => ownerShow(dir, plan) }), null, 2) + '\n');
  } else if (cmd === 'git') {
    const list = gitSessions(process.cwd());
    const out = list.length ? classify(list, { self: '__main__', sent: readSent(), ownerOf: (dir, plan) => ownerShow(dir, plan, { offline: true }) }) : { archive: [], message: [], waiting: [] };
    const rows = [
      ...out.archive.map((a) => `${a.title} · готово к архиву · —`),
      ...out.message.map((m) => `${m.title} · осталось · ${m.step}`),
      ...out.waiting.map((w) => `${w.title} · ждёт тебя · ${w.reason}`),
    ];
    process.stdout.write(['worktree · группа · шаг или причина', ...rows, 'инструментов сессий нет — разбор только для чтения'].join('\n') + '\n');
  } else if (cmd === 'sent' && rest.length >= 2) {
    recordSent(rest[0], rest.slice(1).join(' '));
  } else {
    throw new Error('usage: triage.mjs classify <sessions.json> --self <id> | git | sent <sessionId> <step>');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`triage: ${e.message}\n`);
    process.exit(1);
  }
}
