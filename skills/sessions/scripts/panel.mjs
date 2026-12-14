#!/usr/bin/env node
// Sattva · side panel — one row per child session of a main session (state, stage trail, what it waits for), the tasks of
// the whole family counted once each, and the milestones of docs/roadmap.md.
// Read-only: the engine's registry of live sessions, git with its reflog, plan files. The mod (hooks/panel.tsx) draws it.
// CLI: panel.mjs < { "self": id, "originCwd": dir, "own": [task], "sessions": [...] }   → JSON { rows, total, roadmap, looked }
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { classify, decide, facts, git, headVerdict, norm, planRow, readPlan, readSent, sessionDir } from './triage.mjs';
import { show } from '../../implement/scripts/owner.mjs';

// ponytail: facts cost several git runs per session; past this many (and past the budget) a row has its state only
export const FACTS_MAX = 20;
export const BUDGET_MS = 15000;

const WAIT = new Set(['answer', 'failed', 'accept', 'blocked', 'approve', 'release', 'intent', 'dirty', 'ignored', 'merge', 'unrecognised', 'stuck', 'path']);

const pidAlive = (pid) => {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
};

// The engine's registry of live sessions (undocumented): app session id → status. Anything unexpected is skipped,
// so a changed format reads as "unknown" and never as an error. Only these four fields are read.
// ponytail: a reused pid revives an old record until the engine writes its next one
export function registryStates(dir, alive = pidAlive) {
  let names = [];
  try { names = readdirSync(dir).filter((n) => n.endsWith('.json')); } catch { return new Map(); }
  const best = new Map();
  for (const n of names) {
    try {
      const raw = readFileSync(join(dir, n), 'utf8'); // may end in padding: spaces or NULs
      const { pid, hostSessionId, status, updatedAt } = JSON.parse(raw.slice(0, raw.lastIndexOf('}') + 1));
      if (typeof hostSessionId !== 'string' || !Number.isInteger(pid) || pid <= 0 || !alive(pid)) continue;
      const at = Number(updatedAt) || 0;
      if (!best.has(hostSessionId) || best.get(hostSessionId).at < at) best.set(hostSessionId, { status, at });
    } catch { /* gone between listing and reading, or not JSON */ }
  }
  return new Map([...best].map(([id, r]) => [id, r.status]));
}

function stateOf(s, states) {
  if (states.has(s.sessionId)) return { busy: 'working', waiting: 'waiting', idle: 'idle' }[states.get(s.sessionId)] ?? 'unknown';
  return s.isRunning === false ? 'idle' : 'unknown';
}

const repoOfGit = (dir) => {
  const r = git(dir, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  if (r.code !== 0) throw new Error('not a repository');
  return r.out.trim();
};

const finished = (p) => !p.intentOnly && p.status === 'verified' && p.release.length === 0;

function statusCommand(p) {
  if (!p || p.intentOnly) return null;
  if (p.status === 'draft') return `/sattva:plan ${p.path}`;
  if (p.status === 'approved' || (p.status === 'implementing' && p.open > 0)) return `/sattva:implement ${p.path}`;
  if (p.status === 'implementing') return `/sattva:verify ${p.path}`;
  if (p.status === 'verified' && p.release.length) return `/sattva:implement ${p.path}`;
  return null;
}

// The session's own next command for a waiting code. The plan is the one the code came from, which need not be the
// first unfinished one (an intent-only folder may stand before it).
function nextFor(code, arg, plans, current) {
  const on = (cmd, p) => (p ? `${cmd} ${p.path}` : null);
  if (code === 'answer') return statusCommand(current);
  if (code === 'accept') return on('/sattva:verify accept', plans.find((p) => p.verdict === 'PASS-UNPROVEN' && p.status !== 'verified'));
  if (code === 'approve') return on('/sattva:plan', plans.find((p) => p.status === 'draft'));
  if (code === 'release') return on('/sattva:implement', plans.find((p) => p.status === 'verified' && p.release.length));
  if (code === 'intent') return on('/sattva:plan', plans.find((p) => p.intentOnly))?.replace(/plan\.md$/, 'intent.md') ?? null;
  return code === 'stuck' ? arg : null;
}

// ---- the tasks of a session: folders in docs/sattva its commits touched, also merged ones and those of an archived session
const TASK = /^[A-Za-z0-9][\w.-]*$/;
const TASK_FILE = /^docs\/sattva\/([A-Za-z0-9][\w.-]*)\/(?:intent|plan|verify)\.md$/;
// the same file where no task can be read from its path: a project in a subfolder, a nested folder, a name outside TASK
// (git quotes a path with non-ASCII characters)
const ODD_TASK_FILE = /(?:^"?|\/)docs\/sattva\/.+\/(?:intent|plan|verify)\.md"?$/;
const WORKTREE = /^.*\/\.claude\/worktrees\/[^/]+/; // the innermost one
const MANY = 3; // a commit over more task folders is a mass edit, not work on a task
const OWN_COMMIT = /^(?:commit(?: \((?:initial|amend|cherry-pick)\))?|cherry-pick):/; // a merge brings other sessions' folders

// `dir` without `/.claude/worktrees/…`: the main checkout
const mainOf = (dir) => resolve(dir).replace(/\\/g, '/').replace(/\/\.claude\/worktrees\/.*$/, '');
// A removed worktree may leave its empty folder: git there would go up and answer for the main checkout.
function stands(dir) {
  const wt = dir.replace(/\\/g, '/').match(WORKTREE)?.[0];
  return existsSync(dir) && (!wt || existsSync(join(wt, '.git')));
}
// Where git answers for a session: its folder while it stands, else its branch in the main checkout. `guess`: the branch
// is not known, its name is taken from the folder's.
function placeOf(s, root) {
  const dir = s.isArchived ? s.worktreePath ?? s.cwd ?? s.originCwd : sessionDir(s);
  if (!dir) return null;
  if (stands(dir)) return { dir, cwd: dir, ref: 'HEAD', gone: false, guess: false };
  const name = s.branch || `claude/${basename(dir.replace(/\\/g, '/').match(WORKTREE)?.[0] ?? dir)}`;
  return { dir, cwd: root, ref: `refs/heads/${name}`, gone: true, guess: !s.branch };
}

// Task names, newest first; [] = it worked on none; null = cannot be told. The reflog says what was committed where and
// when; the session's lifetime says whose commit it was. Never a guess: a doubt is null, and null is never "done".
export function tasksOf(s, root) {
  const from = Date.parse(s.createdAt);
  const to = !s.isArchived && (s.state === 'working' || s.state === 'waiting') ? Infinity : Date.parse(s.lastActivityAt);
  const at = placeOf(s, root);
  if (Number.isNaN(from) || Number.isNaN(to) || !at) return null;
  let r;
  try { r = git(at.cwd, 'log', '-g', '--date=unix', '--format=%x00%gd|%gs', '--name-only', at.ref, '--'); } catch { return null; }
  if (r.code !== 0) return null;
  const entries = r.out.split('\0').slice(1).map((e) => {
    const [head, ...files] = e.split('\n');
    const [, sec, subject] = head.match(/@\{(\d+)\}\|(.*)$/) ?? [];
    return { time: Number(sec) * 1000, subject, files };
  });
  // the reflog keeps 90 days: one that starts after the session ended (or is empty) says nothing about it
  if (!entries.length || !(entries.at(-1).time <= to)) return null;
  const names = new Set();
  let doubt = false; // a commit that worked on a task, and which one cannot be told
  for (const e of entries) {
    if (!OWN_COMMIT.test(e.subject) || e.time < from || e.time > to) continue;
    const found = new Set(e.files.map((f) => f.match(TASK_FILE)?.[1]).filter(Boolean));
    if (e.files.some((f) => !TASK_FILE.test(f) && ODD_TASK_FILE.test(f))) doubt = true;
    if (found.size > MANY) doubt = true;
    else for (const n of found) names.add(n);
  }
  const [here, main] = [norm(at.dir), norm(root)];
  // the main checkout holds the commits of every session in it: whose task it is cannot be seen
  if (here === main || (here.startsWith(main + '/') && !here.startsWith(`${main}/.claude/worktrees/`))) return names.size || doubt ? null : [];
  if (names.size) return [...names];
  return doubt || at.guess ? null : [];
}

// ---- the state of a task, from one copy of its folder
const section = (body, name) => body.split(/^## /m).find((x) => new RegExp(`^${name}\\b`).test(x)) ?? '';
const header = (body) => body.split(/^## /m)[0];

// the texts of plan.md, verify.md and intent.md (null = no such file) → { plan: as in facts().plans, trail } or null
function taskFrom(name, plan, verify, intent) {
  if (plan === null && intent === null) return null;
  const path = `docs/sattva/${name}/plan.md`;
  const signed = intent === null ? null : /\bStatus:\s*accepted\b/i.test(header(intent)) ? 'accepted' : 'draft';
  if (plan === null) return { plan: { name, path, intentOnly: true }, trail: { intent: signed, status: null, done: 0, total: 0, verdict: null, stale: false, release: 0, steps: 0 } };
  const p = readPlan(plan);
  const verdict = verify === null ? null : headVerdict(verify);
  return {
    plan: { ...p, name, path, verify: verify !== null, verdict, fixedAfterFail: false },
    trail: { intent: signed, status: p.status, done: p.done, total: p.total, verdict, stale: false, release: p.release.length, steps: (section(plan, 'Release').match(/^\s*- \[[ x]\]/gim) ?? []).length },
  };
}
const readText = (file) => { try { return readFileSync(file, 'utf8').replace(/\r/g, ''); } catch { return null; } };
export function readTask(dir, name) {
  if (!dir || !TASK.test(name)) return null;
  return taskFrom(name, ...['plan', 'verify', 'intent'].map((f) => readText(join(dir, 'docs/sattva', name, `${f}.md`))));
}

// The milestones of docs/roadmap.md in `dir`; started = named by `Roadmap: M-<n>` in the intent of a task in `dir` or in
// `folders` (task folders of live child sessions). null: no file or no milestone in it.
export function roadmapOf(dir, folders = []) {
  const text = readText(join(dir, 'docs/roadmap.md'));
  const list = [...section(text ?? '', 'Milestones').matchAll(/^- \[( |x|X)\] (M-\d+)\b/gm)];
  if (!list.length) return null;
  let names = [];
  try { names = readdirSync(join(dir, 'docs/sattva')); } catch { /* no tasks yet */ }
  const started = new Set();
  for (const f of [...names.map((n) => join(dir, 'docs/sattva', n)), ...folders]) {
    const m = header(readText(join(f, 'intent.md')) ?? '').match(/^Roadmap:\s*(M-\d+)\b/m);
    const plan = m && readText(join(f, 'plan.md'));
    if (m && !(plan && readPlan(plan).status === 'abandoned')) started.add(m[1]);
  }
  return { done: list.filter((m) => m[1] !== ' ').length, doing: list.filter((m) => m[1] === ' ' && started.has(m[2])).length, total: list.length };
}

export const panelRows = (input, deps) => panelData(input, deps).rows;

export function panelData({ self, originCwd, own = [], sessions }, deps = {}) {
  process.env.GIT_OPTIONAL_LOCKS = '0'; // `git status` must not take index.lock from a working child
  const now = deps.now ?? Date.now;
  const start = now();
  const spent = () => now() - start >= BUDGET_MS;
  const states = deps.states ?? registryStates(join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'sessions'));
  const factsOf = deps.factsOf ?? facts;
  const tasks = deps.tasksOf ?? tasksOf;
  const read = deps.readTask ?? readTask;
  const ownerOf = deps.ownerOf ?? ((dir, plan) => show(plan, { cwd: dir, offline: true }));
  const here = deps.cwd ?? process.cwd(); // this session's folder
  const root = mainOf(originCwd || here);
  let sent = deps.sent;
  if (!sent) try { sent = readSent(originCwd); } catch { sent = {}; }

  const repos = new Map();
  const repo = (dir) => {
    if (!repos.has(dir)) {
      let r = null;
      if (!spent()) try { r = norm((deps.repoOf ?? repoOfGit)(dir)); } catch { /* no answer: the row stays */ }
      repos.set(dir, r);
    }
    return repos.get(dir);
  };
  const foreign = (s) => {
    if (s.tasks === false) return true; // told by an earlier run
    const dir = s.originCwd ?? s.worktreePath ?? s.cwd;
    if (!dir || !originCwd || norm(dir) === norm(originCwd)) return false;
    const mine = repo(originCwd);
    const theirs = mine && repo(existsSync(dir) ? dir : mainOf(dir));
    return !!theirs && theirs !== mine;
  };

  // everyone below this session, also through archived ones; the list holds its parent and siblings too
  const family = sessions.map((s) => ({ ...s, state: stateOf(s, states) }));
  const below = new Set();
  for (let grew = true; grew;) {
    grew = false;
    for (const s of family) if (!below.has(s.sessionId) && s.sessionId !== self && (s.parentSessionId === self || below.has(s.parentSessionId))) { below.add(s.sessionId); grew = true; }
  }
  const kids = family.filter((s) => below.has(s.sessionId));
  const direct = kids.filter((s) => s.parentSessionId === self && !s.isArchived && !foreign(s));
  const ids = new Set(direct.map((s) => s.sessionId));
  const live = [...direct, ...kids.filter((s) => s.parentSessionId !== self && !s.isArchived)];

  const cache = new Map();
  const failed = new Set();
  let count = 0;
  for (const s of live) {
    if (!s.originCwd) { failed.add(s.sessionId); continue; }
    if (count >= FACTS_MAX || spent()) continue;
    count += 1;
    try { cache.set(s.sessionId, factsOf(s)); } catch { failed.add(s.sessionId); }
  }
  const out = !live.length ? null : classify(family, {
    self, sent,
    factsOf: (s) => { if (!cache.has(s.sessionId)) throw new Error('no facts'); return cache.get(s.sessionId); },
    ownerOf: (dir, plan) => (spent() ? null : ownerOf(dir, plan)),
  });

  // the tasks of every session: live ones first, then the archived; what an earlier run found is not looked up again
  const looked = {};
  const names = new Map(); // session → task names; null = cannot be told
  const ours = live.filter((s) => ids.has(s.sessionId) || !foreign(s));
  for (const s of ours) {
    let found = null;
    if (!spent()) looked[s.sessionId] = found = tasks(s, root);
    const mine = (cache.get(s.sessionId)?.plans ?? []).map((p) => p.name).filter((n) => TASK.test(n));
    names.set(s.sessionId, mine.length || found ? [...new Set([...mine, ...(found ?? [])])] : null);
  }
  const counted = ours.filter((s) => !s.sideChat);
  for (const s of kids.filter((x) => x.isArchived && !x.sideChat)) {
    if (s.tasks == null && foreign(s)) looked[s.sessionId] = s.tasks = false;
    if (s.tasks === false) continue;
    counted.push(s);
    let found = s.tasks;
    if (found == null && !spent()) {
      // gone with its worktree: the answer from when it was live holds, if it did nothing since
      found = tasks(s, root) ?? (s.last?.at && s.last.at === s.lastActivityAt ? s.last.tasks : null) ?? 'unknown';
      if (s.createdAt) looked[s.sessionId] = found;
    }
    names.set(s.sessionId, Array.isArray(found) ? found.filter((n) => TASK.test(n)) : null);
  }

  const rowOf = (s) => {
    const f = cache.get(s.sessionId);
    const plans = f?.plans ?? [];
    const current = plans.find((p) => !finished(p)) ?? plans[0] ?? null;
    const by = (list) => list.find((x) => x.sessionId === s.sessionId);
    const row = {
      id: s.sessionId, title: s.title ?? s.sessionId, state: s.state, ready: !!by(out.archive),
      trail: trailFor(s, current), code: null, arg: '', next: null, wait: false,
    };
    const fill = (r) => {
      if (r.step) return Object.assign(row, { code: 'step', next: r.step });
      const code = r.code ?? null;
      const arg = r.arg ?? '';
      return Object.assign(row, { code, arg, next: nextFor(code, arg, plans, current), wait: WAIT.has(code) });
    };
    const message = by(out.message);
    if (message) return fill(message);
    const w = by(out.waiting);
    if (!w) return row; // archive or working
    if (w.code === 'nested' && f) {
      const d = decide(s, f);
      return d.group === 'archive' ? fill(w) : fill(d); // its own step shows; live children only keep it from ready
    }
    if (w.code === 'git' && !f && !failed.has(s.sessionId)) return row; // past FACTS_MAX or the budget: the state only
    return fill(w);
  };
  const trailFor = (s, current) => {
    const dir = sessionDir(s);
    if (!dir || norm(dir) === norm(here)) return null; // two sessions live in one folder: the task may be the other's
    if (current) {
      const t = read(dir, current.name)?.trail;
      const { status = null, done = 0, total = 0, verdict = null, release = [], fixedAfterFail = false } = current.intentOnly ? {} : current;
      return { intent: t?.intent ?? null, status, done, total, verdict, stale: fixedAfterFail, release: release.length, steps: t?.steps ?? release.length };
    }
    const found = (names.get(s.sessionId) ?? []).map((n) => read(dir, n) ?? read(root, n)).filter(Boolean);
    return (found.find((t) => !finished(t.plan)) ?? found[0])?.trail ?? null;
  };
  const rows = new Map(live.map((s) => [s.sessionId, rowOf(s)]));

  const unmerged = ours.flatMap((s) => (cache.get(s.sessionId)?.plans ?? []).map((p) => join(sessionDir(s), 'docs/sattva', p.name)));
  const rank = (r) => (r.wait ? 0 : r.state === 'working' ? 1 : r.ready ? 4 : r.state === 'unknown' ? 3 : 2);
  return {
    rows: direct.map((s) => rows.get(s.sessionId)).sort((a, b) => rank(a) - rank(b)), // stable: the list's order inside a group
    total: countTasks(),
    roadmap: roadmapOf(here, unmerged),
    looked,
  };

  // Units: a task, whoever works on it, once; a session without a task. The first line that matches decides.
  function countTasks() {
    if (!counted.length) return null;
    const total = { done: 0, doing: 0, waits: 0, rest: 0 };
    const units = new Map(own.filter((n) => TASK.test(n)).map((n) => [n, []]));
    const mine = new Set(units.keys());
    const asks = (s) => rows.get(s.sessionId).wait || s.state === 'waiting';
    for (const s of counted) {
      const list = names.get(s.sessionId);
      if (list?.length) for (const n of list) units.set(n, [...(units.get(n) ?? []), s]);
      else if (s.isArchived) total[list ? 'done' : 'rest'] += 1;
      // cannot be told (asked, or not asked in time): not done, as when it is archived — else archiving would take it out of "done"
      else total[s.state === 'working' ? 'doing' : asks(s) ? 'waits' : rows.get(s.sessionId).ready && list ? 'done' : 'rest'] += 1;
    }
    const me = stateOf({ sessionId: self }, states);
    for (const [name, all] of units) {
      const alive = all.filter((s) => !s.isArchived);
      const isOwn = mine.has(name);
      const p = planOf(name, alive, all.filter((s) => s.isArchived));
      const unit = () => {
        if (!p) return 'rest';
        if (p.status === 'abandoned') return null;
        if (finished(p)) return 'done';
        if (alive.some((s) => s.state === 'working') || (isOwn && me === 'working')) return 'doing';
        if (p.status === 'verified') return 'waits'; // its release steps are open
        if (alive.some(asks) || (isOwn && (me === 'waiting' || p.intentOnly || WAIT.has(planRow(p)?.code)))) return 'waits';
        return alive.length || isOwn ? 'rest' : null; // only archived sessions: given up
      };
      const u = unit();
      if (u) total[u] += 1;
    }
    return Object.values(total).some(Boolean) ? total : null;
  }

  // The copy of a task that tells its state; null = none could be read.
  function planOf(name, alive, gone) {
    const at = (s) => Date.parse(s.lastActivityAt) || 0;
    const edits = (s) => cache.get(s.sessionId)?.plans.some((p) => p.name === name && p.edited);
    for (const s of alive.filter(edits).sort((a, b) => at(b) - at(a))) {
      const t = read(sessionDir(s), name);
      if (t) return t.plan;
    }
    const near = [read(here, name), read(root, name)].filter(Boolean).map((t) => t.plan);
    let best = near.find(finished) ?? near[0] ?? null;
    if (best && finished(best)) return best;
    try {
      for (const s of gone) {
        const p = unmergedCopy(s, name);
        if (p && finished(p)) return p;
        best ??= p;
      }
    } catch {
      return null; // git failed or the time is out: the finished copy may be the one not read
    }
    for (const s of alive) best ??= read(sessionDir(s), name)?.plan ?? null;
    return best;
  }

  // An archived session's copy, while its branch is not in the main checkout's HEAD (a merged one is older than the main's).
  function unmergedCopy(s, name) {
    const run = (cwd, ...args) => { if (spent()) throw new Error('no time'); return git(cwd, ...args); };
    const at = placeOf(s, root);
    if (!at) return null;
    const tip = run(at.cwd, 'rev-parse', '--verify', '--quiet', at.ref);
    if (tip.code === 1 && at.gone && !at.guess) return null; // the branch was deleted: no copy there
    if (tip.code !== 0) throw new Error(tip.err);
    const sha = tip.out.trim();
    const merged = run(root, 'merge-base', '--is-ancestor', sha, 'HEAD').code;
    if (merged === 0) return null;
    if (merged !== 1) throw new Error('merge-base');
    if (!at.gone) return read(at.dir, name)?.plan ?? null;
    const file = (f) => { const r = run(root, 'show', `${sha}:docs/sattva/${name}/${f}.md`); return r.code === 0 ? r.out : null; };
    const plan = file('plan');
    return taskFrom(name, plan, null, plan === null ? file('intent') : null)?.plan ?? null;
  }
}

function main() {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  if (!input?.self) throw new Error('self is required');
  if (!Array.isArray(input.sessions)) throw new Error('sessions must be a list');
  process.stdout.write(JSON.stringify(panelData(input)) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main();
  } catch (e) {
    process.stderr.write(`panel: ${String(e.message).split('\n')[0]}\n`);
    process.exit(1);
  }
}
