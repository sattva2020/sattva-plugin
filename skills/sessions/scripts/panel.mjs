#!/usr/bin/env node
// Sattva · side panel — one row per child session of a main session (state, stage trail, what it waits for), the tasks of
// the whole family counted once each, and the milestones of docs/roadmap.md.
// Read-only: the engine's registry of live sessions, git with its reflog, plan files. The mod (hooks/panel.tsx) draws it.
// With child sessions it also gives the orchestrator view: every descendant in one list (family), the tasks that wait with no
// row of their own (tasks), the test queue (tests), the skills only a person can start (human) and this session (me).
// With live children it also gives what each of them may be leading, as read (leads): the mod's one-press buttons decide by it.
// CLI: panel.mjs < { "self": id, "originCwd": dir, "own": [task], "sessions": [...] }   → JSON { rows, total, roadmap, looked }
//      panel.mjs early [<session id> "<reason>" [--after <branch>]… | <session id> --clear]   → the «too early» marks: the one
//      thing it writes besides its cache, sattva-early.json in the common git folder (through queue.mjs)
import { existsSync, readFileSync, readdirSync, mkdirSync, writeFileSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { classify, decide, facts, git, headVerdict, humanSkills, isAncestor, norm, paceOf, planRow, readPlan, readSent, sessionDir, signedOf, skillOf } from './triage.mjs';
import { readQueue } from '../../verify/scripts/test-lock.mjs';
import { show } from '../../implement/scripts/owner.mjs';
import { parseRows } from '../../verify/scripts/collect.mjs';
import { mapSync } from './pool.mjs';
import { clip, list, markEarly, readEarly } from './queue.mjs';

// ponytail: facts cost several git runs per session; past this many (and past the budget) a row has its state only, and
// the answer says how many sessions were read (`checked`), so that "nobody waits" is never claimed from a part
export const FACTS_MAX = 20;
export const BUDGET_MS = 20000; // the mod gives the script 30 s: what a thread is still doing at the deadline ends within a few seconds
export const POOL = 12; // threads that read the sessions side by side (pool.mjs)
export const POOL_SLOW = 2; // after a run that finished no new session: fewer threads, so that each gets the processor and one finishes
// a run that read nothing new, with something still unread, makes the next one narrower (git inside a thread cannot be cut at the
// deadline, so on a loaded machine twelve slow reads can all be lost together, run after run)
export const poolSizeFor = (cache) => (cache?.stalled ? POOL_SLOW : POOL);
// What a run read about a live session is kept (deps.cache.memos; the CLI keeps it in a file, so a restart of the mod does
// not lose it): while the session's lastActivityAt is the same, a part younger than MEMO_MS is not read again, so runs add
// up to the whole family. The last count that was whole (cache.whole) is what the panel shows while a run is not.
export const MEMO_MS = 10 * 60 * 1000; // a session that changed in git without any activity shows its old state for at most this long
// a folder that is no git repository can never be read: it does not keep the count incomplete
const NOGIT = /not a git repository|cannot change to/;
const TRIAGE = new URL('./triage.mjs', import.meta.url).href;
const SELF = import.meta.url;

const WAIT = new Set(['answer', 'failed', 'accept', 'blocked', 'approve', 'release', 'intent', 'sign', 'dirty', 'ignored', 'merge', 'unrecognised', 'stuck', 'path', 'human']);
// I-6: the owner's action of a session that gives several; the lower number shows
const RANK = { answer: 0, sign: 1, intent: 1, approve: 1, accept: 1, human: 2, release: 2, blocked: 3 };
// I-8, I-12: the state of the session is not known (it may be working) / git or the folder could not be read: no command, the
// row stays in «Waiting for you» below the known ones
const STATELESS = new Set(['unknown', 'state']);
const UNSURE = new Set(['git', 'path', 'unrecognised']);

const pidAlive = (pid) => {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
};

// The engine's registry of live sessions (undocumented): app session id → { status, since }. Anything unexpected is skipped,
// so a changed format reads as "unknown" and never as an error. Only these five fields are read.
// ponytail: a reused pid revives an old record until the engine writes its next one
export function registry(dir, alive = pidAlive) {
  let names = [];
  try { names = readdirSync(dir).filter((n) => n.endsWith('.json')); } catch { return new Map(); }
  const best = new Map();
  for (const n of names) {
    try {
      const raw = readFileSync(join(dir, n), 'utf8'); // may end in padding: spaces or NULs
      const { pid, hostSessionId, status, updatedAt, statusUpdatedAt } = JSON.parse(raw.slice(0, raw.lastIndexOf('}') + 1));
      if (typeof hostSessionId !== 'string' || !Number.isInteger(pid) || pid <= 0 || !alive(pid)) continue;
      const at = Number(updatedAt) || 0;
      // statusUpdatedAt does not move while the status stays: since then the session is in it
      if (!best.has(hostSessionId) || best.get(hostSessionId).at < at) best.set(hostSessionId, { status, at, since: Number(statusUpdatedAt) || null });
    } catch { /* gone between listing and reading, or not JSON */ }
  }
  return new Map([...best].map(([id, r]) => [id, { status: r.status, since: r.since }]));
}
export const registryStates = (dir, alive) => new Map([...registry(dir, alive)].map(([id, r]) => [id, r.status]));

// The registry says what the process does, the app's own word (appState, the sidebar mark) what it knows about the turn: a
// question asked before the process ended, a failed turn. Its «working» with an idle registry is work of the session's own
// (a background command): the state stays idle, so that the code and the step are still read.
function stateOf(s, states) {
  const reg = states.has(s.sessionId) ? { busy: 'working', waiting: 'waiting', idle: 'idle' }[states.get(s.sessionId)] ?? 'unknown' : null;
  if (s.appState === 'needs_input') return 'waiting';
  if (s.appState === 'failed' && (reg === null || reg === 'idle')) return 'failed';
  if (s.appState === 'working' && reg === null) return 'working';
  return reg ?? (s.isRunning === false ? 'idle' : 'unknown');
}

// The skills only a person can start live in triage.mjs (the triage needs them); given out from here as before.
export { humanSkills };

// Checked and not merged: every plan of the branch is verified (open release steps do not hold it — merging is usually R1).
export const mergeable = (f) => !!f && !!f.ownCommits && !f.merged && !f.dirty && f.plans.length > 0 && f.plans.every((p) => !p.intentOnly && p.status === 'verified');

// The list of a descendant; the first line that matches decides. `dialog`: a question or a permission prompt is open in it;
// `early`: its «too early» mark { at }; `mergeable`: its branch is checked and not merged.
export function listOf(row, { dialog = false, early = null, mergeable: ready = false } = {}) {
  if (row.state === 'working') return 'work';
  if (dialog) return 'wait';
  // a mark says «not yet» about how the last turn ended: a question asked after it is not hidden
  if (early && !((row.code === 'answer' || row.code === 'failed') && row.since > early.at)) return 'early';
  if (ready && (row.code === 'merge' || row.code === 'release' || row.code === 'ignored')) return 'merge';
  return row.wait ? 'wait' : 'idle';
}

// ---- «too early»: the orchestrator says that a waiting session's next step must not be started yet. The marks live in
// queue.mjs, the one writer of sattva-early.json (under the queue's lock); readEarly is given out from here as before.
export { readEarly };

const repoOfGit = (dir) => {
  const r = git(dir, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  if (r.code !== 0) throw new Error(r.err.split('\n')[0] || 'not a repository'); // "not a git repository" is an answer (NOGIT), another failure is not
  return r.out.trim();
};

export const finished = (p) => !p.intentOnly && p.status === 'verified' && p.release.length === 0;

// ---- who does the next step of a plan (I-1, I-3, I-4, I-5): { who, code, arg, next } or null. `owner`: the owner's action;
// `orch`: a step of the orchestrator; `after`: waits for an event. The first line that matches decides.
const intentOf = (p) => p.path.replace(/plan\.md$/, 'intent.md');
const chained = (p) => p.pace === 'agent' || p.pace === 'rush';

// An intent without a plan. `chain: false` is the plain view's form (D13): it splits nothing by Pace, the person sees the command.
export function intentStep(p, { chain = true } = {}) {
  const file = intentOf(p);
  if (p.signed === 'draft') return { who: 'owner', code: 'sign', arg: '', next: `/sattva:intent accept ${file}` };
  if (p.signed === 'accepted') {
    const cmd = p.pace === 'agent' ? `/sattva:start --agent ${file}` : `/sattva:plan ${file}`;
    return chain && chained(p) ? { who: 'orch', code: 'step', arg: cmd, next: cmd } : { who: 'owner', code: 'human', arg: cmd, next: cmd };
  }
  return { who: 'owner', code: 'intent', arg: '', next: null }; // an old record of facts: the command is not known (I-8)
}

// The open steps of ## Release by who does them: a plan without `releaseSteps` (an old record) holds the owner's steps with no event.
export function releaseOf(p) {
  const steps = p.releaseSteps ?? (p.release ?? []).map((id) => ({ id, who: 'owner', after: null }));
  return { after: steps.filter((x) => x.after), owner: steps.filter((x) => !x.after && x.who === 'owner'), orch: steps.filter((x) => !x.after && x.who !== 'owner') };
}

export function stepFor(p, human) {
  if (p.intentOnly) return intentStep(p);
  const r = planRow(p);
  if (!r) return null;
  if (r.step) {
    const person = human.has(skillOf(r.step)) && !chained(p); // /sattva:verify is never a person's: it is not in `human`
    return { who: person ? 'owner' : 'orch', code: person ? 'human' : 'step', arg: r.step, next: r.step };
  }
  if (r.code === 'accept') return { who: 'owner', code: 'accept', arg: '', next: `/sattva:verify accept ${p.path}` };
  if (r.code === 'approve') return { who: 'owner', code: 'approve', arg: '', next: `/sattva:plan ${p.path}` };
  if (r.code === 'blocked') return { who: 'owner', code: 'blocked', arg: r.arg ?? '', next: null };
  if (r.code === 'release') {
    const rel = releaseOf(p);
    const ids = (list) => list.map((x) => x.id).join(', ');
    if (rel.owner.length) return { who: 'owner', code: 'release', arg: ids(rel.owner), next: `/sattva:implement ${p.path}` };
    if (rel.after.length) return { who: 'after', code: 'release', arg: rel.after.map((x) => `${x.id}: ${x.after}`).join('; '), next: null };
    return { who: 'orch', code: 'release', arg: ids(rel.orch), next: null };
  }
  return null;
}

// The best owner's action among the plans of a session (I-6), the first plan when equal; null = none.
export function ownerAction(plans, human) {
  let best = null;
  for (const p of plans) {
    const st = stepFor(p, human);
    if (st?.who === 'owner' && (!best || (RANK[st.code] ?? 9) < (RANK[best.code] ?? 9))) best = { ...st, task: p.name };
  }
  return best;
}

// The session's own next command for a waiting code. The plan is the one the code came from, which need not be the
// first unfinished one (an intent-only folder may stand before it). An open question has no command (I-7): the person answers in it.
function nextFor(code, arg, plans) {
  const on = (cmd, p) => (p ? `${cmd} ${p.path}` : null);
  if (code === 'answer') return null;
  if (code === 'accept') return on('/sattva:verify accept', plans.find((p) => p.verdict === 'PASS-UNPROVEN' && p.status !== 'verified'));
  if (code === 'approve') return on('/sattva:plan', plans.find((p) => p.status === 'draft'));
  if (code === 'release') return on('/sattva:implement', plans.find((p) => p.status === 'verified' && p.release.length));
  return code === 'stuck' || code === 'human' ? arg : null; // a step only a person can start: the row shows and copies it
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

// Task names, newest first; [] = it worked on none; null = cannot be told; undefined = git did not answer (ask again). The reflog says what was committed where and
// when; the session's lifetime says whose commit it was. Never a guess: a doubt is null, and null is never "done".
export function tasksOf(s, root) {
  const from = Date.parse(s.createdAt);
  const to = !s.isArchived && (s.state === 'working' || s.state === 'waiting') ? Infinity : Date.parse(s.lastActivityAt);
  const at = placeOf(s, root);
  if (Number.isNaN(from) || Number.isNaN(to) || !at) return null;
  let r;
  // git did not answer: undefined, "not asked" — the caller counts it as unread and asks again; null stays for what no run can tell
  try { r = git(at.cwd, 'log', '-g', '--date=unix', '--format=%x00%gd|%gs', '--name-only', at.ref, '--'); } catch { return undefined; }
  // a branch or a folder git has nothing to say about (no repository) is an answer (nobody can tell: null); any other failure of git is "not asked"
  if (r.code !== 0) return /unknown revision|bad revision|ambiguous argument|not a valid|bad object|not a git repository|cannot change to/i.test(r.err ?? '') ? null : undefined;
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
  const signed = intent === null ? null : signedOf(header(intent));
  if (plan === null) return { plan: { name, path, intentOnly: true, signed, pace: paceOf(header(intent)) }, trail: { intent: signed, status: null, done: 0, total: 0, verdict: null, stale: false, release: 0, steps: 0 } };
  const p = readPlan(plan);
  const verdict = verify === null ? null : headVerdict(verify);
  // accepting findings sets the status and keeps the FAIL line: such a plan waits for its release steps, not for a fix.
  // A later run that failed has no such line.
  const accepted = p.status === 'verified' && verdict === 'FAIL' && /^Accepted (?:finding|violation) by /m.test(verify);
  return {
    plan: { ...p, name, path, verify: verify !== null, verdict: accepted ? null : verdict, accepted, fixedAfterFail: false },
    trail: { intent: signed, status: p.status, done: p.done, total: p.total, verdict, stale: false, release: p.release.length, steps: (section(plan, 'Release').match(/^\s*- \[[ x]\]/gim) ?? []).length },
  };
}
const readText = (file) => { try { return readFileSync(file, 'utf8').replace(/\r/g, ''); } catch { return null; } };
const mtime = (file) => { try { return statSync(file).mtimeMs; } catch { return 0; } };
export function readTask(dir, name) {
  if (!dir || !TASK.test(name)) return null;
  const at = (f) => join(dir, 'docs/sattva', name, `${f}.md`);
  const t = taskFrom(name, ...['plan', 'verify', 'intent'].map((f) => readText(at(f))));
  // as verdictOf in the mod: a plan changed after the FAIL was fixed, the step is the check again (the trail stays as is)
  if (t?.plan.verdict === 'FAIL') t.plan.fixedAfterFail = mtime(at('plan')) > mtime(at('verify'));
  return t;
}

// What a verify accept closes: the `not proven` and BLOCKED rows of a PASS-UNPROVEN report, carried ones too. The first two
// are told in the words of the plan or the intent (verify.md is written for agents); no such words → the row id.
const ITEM_MAX = 160;
function itemText(id, plan, intent) {
  const [, kind, n] = id.match(/^(Task|Row|Done means|I-|E-)\s*\(?(\d+)/) ?? [];
  let found = null;
  if (kind === 'Task') found = section(plan, 'Tasks').match(new RegExp(`^- \\[[ xX]\\] ${n}\\. (.*)$`, 'm'))?.[1].split(' — files:')[0];
  else if (kind === 'Done means') {
    const line = plan.match(/^Done means:(.*)$/m)?.[1] ?? '';
    const at = line.indexOf(`(${n})`);
    if (at >= 0) found = line.slice(at + n.length + 2).split(/;\s*\(\d+\)/)[0];
  } else if (kind === 'Row') {
    // the header and the dashes of the table stand before its first row
    const row = section(plan, 'Requirements Reconciliation').split('\n').filter((l) => l.startsWith('|'))[Number(n) + 1];
    found = row?.split(/(?<!\\)\|/)[1]?.trim().replace(new RegExp(`^Row ${n}\\.\\s*`), '');
  } else if (kind) found = intent.match(new RegExp(`^- ${kind}${n} (?:\\([^)]*\\)\\s*)?(.*)$`, 'm'))?.[1];
  return found?.replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim().replace(/^R\d+:\s*/, '') || null;
}
export function unprovenOf(dir, name) {
  if (!dir || !TASK.test(name ?? '')) return null;
  try {
    const at = (f) => readText(join(dir, 'docs/sattva', name, `${f}.md`));
    const verify = at('verify');
    if (verify === null || headVerdict(verify) !== 'PASS-UNPROVEN') return null;
    // a carried line starts with `carried: `, which parseRows does not read as a row id
    const carried = section(verify, 'Carried').replace(/^(?:[-*] )?carried: /gm, '');
    const open = parseRows(`${carried}\n${section(verify, 'Report')}`).filter((r) => r.status === 'not proven' || r.status === 'BLOCKED');
    if (!open.length) return null;
    const [plan, intent] = [at('plan') ?? '', at('intent') ?? ''];
    return { n: open.length, items: open.slice(0, 2).map((r) => (itemText(r.id, plan, intent) ?? r.id.replace(/\s*\([^)]*\)\s*$/, '')).slice(0, ITEM_MAX)) };
  } catch {
    return null;
  }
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

// ---- the task map: every task folder of the whole project, one station each (hooks/panel.tsx draws it)
export const MAP_MS = 5000; // its own budget: the sessions may have used theirs up, and reading a few dozen small folders is quick
const DATED = /^\d{4}-\d{2}-\d{2}-/;
const DATE = /^(\d{4}-\d{2}-\d{2})/;
const BARE = (name) => name.replace(DATED, '');
const KNOWN = new Set(['draft', 'approved', 'implementing', 'verified']);
const cap = (s) => (s.length > 160 ? `${s.slice(0, 159).trimEnd()}…` : s);

// The state of a station from the copy of its task (colour by files, decision D7): the bar also asks the sessions. null / an
// unrecognised status is "unknown", never "done" and never "none".
export function stationState(p) {
  if (!p) return 'unknown';
  if (p.intentOnly) return 'waits';
  if (!KNOWN.has(p.status)) return 'unknown';
  if (finished(p)) return 'done';
  return planRow(p)?.group === 'waiting' ? 'waits' : 'doing';
}

// The title and the "why" of a task from the texts of its plan.md and intent.md (null = no such file).
// Title: the first line `# Intent: …` or `# Plan: …`, else null. Why: the `Why:` line of the intent header, then of the plan header,
// else the first sentence of the first line of ## Problem (intent) or ## Original Request (plan); at most 160 characters.
export function metaOf(plan, intent) {
  const firstLine = (t) => (t ?? '').split('\n').find((l) => l.trim()) ?? '';
  const title = firstLine(intent).match(/^# Intent:\s*(.+)$/)?.[1]?.trim() || firstLine(plan).match(/^# Plan:\s*(.+)$/)?.[1]?.trim() || null;
  const whyOf = (t) => header(t ?? '').match(/^Why:\s*(.+)$/m)?.[1]?.trim();
  // the first sentence as plain text: no list mark, quote mark, bold or code ticks; a guillemet left without its pair by the
  // cut goes (verify 2026-12-15: old tasks start with "- " and "**…**"). Only paired marks around words go: what stands in
  // code ticks, `__init__` and `docs/**/*.md` stay as written
  const unmark = (t) => {
    const code = [];
    return t.replace(/`([^`]*)`/g, (_, c) => `\u0001${code.push(c) - 1}\u0001`)
      .replace(/(?<![\w/*])\*\*(?=\S)(.+?)(?<=\S)\*\*(?![\w/*])/g, '$1')
      .replace(/(?<![\w/])__(?![A-Za-z0-9_]+__(?!\w))(?=\S)(.+?)(?<=\S)__(?![\w/])/g, '$1')
      .replace(/\u0001(\d+)\u0001/g, (_, i) => code[i]).replace(/`/g, '');
  };
  const sentence = (text, name) => {
    const line = section(text ?? '', name).split('\n').slice(1).map((l) => l.trim()).find(Boolean);
    if (!line) return null;
    // cut first: unmark searches for pairs in quadratic time, and only 160 characters are shown
    const l = unmark(line.slice(0, 1000).replace(/^(?:>\s*)+/, '').replace(/^(?:[-*+]|\d+[.)])\s+/, '')).replace(/^["'\s]+/, '');
    let s = (l.match(/^(.+?[.!?])(?:\s|$)/)?.[1] ?? l).replace(/["'\s]+$/, '');
    if ((s.match(/«/g) ?? []).length !== (s.match(/»/g) ?? []).length) s = s.replace(/[«»]/g, '').trim();
    return s || null;
  };
  const why = whyOf(intent) || whyOf(plan) || sentence(intent, 'Problem') || sentence(plan, 'Original Request') || null;
  return { title, why: why ? cap(why) : null };
}

// How far a copy of a task has come, for choosing between copies: a finished or abandoned one first (both are an end: an
// older copy elsewhere does not bring an abandoned task back), then verified (release open), implementing (the more done the
// higher), approved, draft, intent only; an unrecognised status is the lowest.
const rankOf = (t) => {
  const p = t.plan;
  if (p.intentOnly) return 0;
  if (finished(p) || p.status === 'abandoned') return 6;
  return { draft: 1, approved: 2, implementing: 3 + (p.total ? (p.done / p.total) * 0.9 : 0), verified: 5 }[p.status] ?? -1;
};

// The copy of a task that tells its state, in the order of the bar (planOf), so "done" and "abandoned" agree with it on the
// copies on disk: a live session that edited the task (newest first, whatever its state) → the copies in `near` (here, root):
// a finished one wins → the standing worktrees of archived sessions whose branch is not merged (`archived`): a finished one
// wins → else the first near copy, the first archived one, the first copy of a live session of the family (`alive`) → only
// when none of these has it, the other worktrees by how far they have come (the time of a file says nothing: a new worktree
// has fresh stamps on every file it took from main). `unread`: the bar could not look at the archived copies, and the finished
// one may be among them. null = none could be read.
export function pickCopy(name, { edited = [], near = [], archived = [], alive = [], others = [], unread = false, read = readTask } = {}) {
  for (const d of edited) { const t = read(d, name); if (t) return t; }
  const close = near.map((d) => read(d, name)).filter(Boolean);
  const done = close.find((t) => finished(t.plan));
  if (done) return done;
  if (unread) return null;
  let best = close[0] ?? null;
  for (const d of archived) {
    const t = read(d, name);
    if (t && finished(t.plan)) return t;
    best ??= t;
  }
  for (const d of alive) best ??= read(d, name);
  if (best) return best;
  return others.map((d) => read(d, name)).filter(Boolean).sort((a, b) => rankOf(b) - rankOf(a))[0] ?? null; // stable: the first folder wins a tie
}

// The milestones of docs/roadmap.md in `dir` that no task has started: `- [ ] M-3 Title — why` → { id: 'M-3', title: 'M-3 Title', why }.
export function aheadOf(dir, started = new Set()) {
  const text = readText(join(dir, 'docs/roadmap.md'));
  const out = [];
  for (const m of section(text ?? '', 'Milestones').matchAll(/^- \[ \] (M-\d+)\b(.*)$/gm)) {
    if (started.has(m[1])) continue;
    const [name, ...tail] = m[2].trim().split(' — ');
    const why = tail.join(' — ').trim();
    out.push({ id: m[1], title: name.trim() ? `${m[1]} ${name.trim()}` : m[1], ...(why ? { why: cap(why) } : {}) });
  }
  return out;
}

// The map of the project: { done: { n, last }, tasks, ahead, partial? } or null (no git, or no task in any folder). A spent
// budget gives `partial` with what was read — the newest tasks first, they are the ones in work — and no milestone "ahead"
// (a milestone whose task was not read would show as not started); nothing read yet is a partial empty map, not "no tasks".
// deps: read (readTask), git, spent (budget), and what the bar knows about a task name (pickCopy): editedDirs, archivedDirs,
// aliveDirs, unread.
export function mapOf(root, here, deps = {}) {
  const read = deps.read ?? readTask;
  const run = deps.git ?? git;
  const t0 = Date.now();
  const spent = deps.spent ?? (() => Date.now() - t0 >= MAP_MS);
  const dirs = [];
  const add = (d) => { if (d && !dirs.some((x) => norm(x) === norm(d))) dirs.push(d); };
  add(here); add(root);
  let r = null;
  try { r = run(here, 'worktree', 'list', '--porcelain'); } catch { /* git did not start: only here and root */ }
  if (r && r.code !== 0 && NOGIT.test(r.err ?? '')) return null; // no repository: no map (a failure of git otherwise is not)
  if (r && r.code === 0) for (const l of r.out.split('\n')) if (l.startsWith('worktree ')) add(l.slice(9).trim());
  const readAt = (d, n) => { const t = read(d, n); return t ? { ...t, dir: d } : null; };
  const names = new Set();
  for (const d of dirs) {
    try { for (const e of readdirSync(join(d, 'docs/sattva'), { withFileTypes: true })) if (e.isDirectory() && (TASK.test(e.name) || DATED.test(e.name))) names.add(e.name); } catch { /* no tasks here */ }
  }
  const [a, b] = [norm(here), norm(root)];
  const others = dirs.filter((d) => ![a, b].includes(norm(d)));
  const stations = [];
  const started = new Set();
  let partial = false;
  for (const name of [...names].sort().reverse()) {
    if (spent()) { partial = true; break; }
    const date = name.match(DATE)?.[1] ?? '';
    const of = (f) => deps[f]?.(name) ?? [];
    const unread = deps.unread?.(name) ?? false;
    const t = TASK.test(name) ? pickCopy(name, { edited: of('editedDirs'), near: [here, root], archived: of('archivedDirs'), alive: of('aliveDirs'), others, unread, read: readAt }) : null;
    if (!t && !date && !unread) continue; // no date and no task file (docs/sattva/qa of /sattva:qa): not a task, the bar does not take it either
    if (!t) { stations.push({ name, date, title: BARE(name), state: 'unknown' }); continue; } // a dated folder with no readable copy, or a name the bar does not take: not "none"
    if (t.plan.status === 'abandoned') continue;
    const base = join(t.dir, 'docs/sattva', name);
    const [plan, intent] = [readText(join(base, 'plan.md')), readText(join(base, 'intent.md'))];
    const meta = metaOf(plan, intent);
    const road = header(intent ?? '').match(/^Roadmap:\s*(M-\d+)\b/m)?.[1];
    if (road) started.add(road);
    stations.push({ name, date, title: meta.title ?? BARE(name), state: stationState(t.plan), ...(meta.why ? { why: meta.why } : {}), steps: t.trail });
  }
  const byDate = (x, y) => (x.date === y.date ? x.name.localeCompare(y.name) : x.date < y.date ? -1 : 1);
  const finishedOnes = stations.filter((s) => s.state === 'done').sort((x, y) => byDate(y, x));
  const tasks = stations.filter((s) => s.state !== 'done').sort(byDate);
  if (!finishedOnes.length && !tasks.length && !partial) return null;
  return { done: { n: finishedOnes.length, last: finishedOnes.slice(0, 8) }, tasks, ahead: partial ? [] : aheadOf(here, started), ...(partial ? { partial: true } : {}) };
}

const keep = (f) => ({ ...f, files: f.files?.slice(0, 50), ignored: f.ignored?.slice(0, 50) }); // what decide() reads of them is the first few
export const panelRows = (input, deps) => panelData(input, deps).rows;

export function panelData({ self, originCwd, own = [], sessions }, deps = {}) {
  process.env.GIT_OPTIONAL_LOCKS = '0'; // `git status` must not take index.lock from a working child
  const now = deps.now ?? Date.now;
  const start = now();
  const spent = () => now() - start >= BUDGET_MS;
  const cache0 = deps.cache ?? { memos: {}, whole: null };
  cache0.copies ??= {}; // copies of plans on an archived branch, by the sha of its tip: the same sha has the same files
  const usedCopies = {};
  const reg = deps.states ? new Map() : registry(join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'sessions'));
  const states = deps.states ?? new Map([...reg].map(([id, r]) => [id, r.status]));
  const since = deps.since ?? new Map([...reg].map(([id, r]) => [id, r.since]));
  const factsOf = deps.factsOf ?? facts;
  const tasks = deps.tasksOf ?? tasksOf;
  const read = deps.readTask ?? readTask;
  // a FAIL accepted by the human is settled by triage.mjs facts() itself (verdict null)
  const human = deps.human ?? humanSkills();
  const ownerOf = deps.ownerOf ?? ((dir, plan) => show(plan, { cwd: dir, offline: true }));
  const here = deps.cwd ?? process.cwd(); // this session's folder
  const root = mainOf(originCwd || here);
  let sent = deps.sent;
  if (!sent) try { sent = readSent(originCwd); } catch { sent = {}; }

  // Everything a run could not read because git failed or the time ran out is counted here, and counts into `pending`: the
  // count then stays the last whole one. "Not there" is an answer (a deleted branch, a file the commit does not have); "could
  // not look" is not, and never turns into "rest" silently.
  let missed = 0;
  // A failure of git that comes back the same on the next run is a standing answer: what it hides is then "cannot be told"
  // (a chat "задача неизвестна", a task "стоит или неизвестно"), not unread for ever. Its first time it is unread (pending).
  // Running out of time is never recorded here. `fails` of the last run → `failsNow` of this one.
  const failsBefore = cache0.fails ?? {};
  const failsNow = {};
  const standing = (key, reason) => { failsNow[key] = String(reason).split('\n')[0]; return failsBefore[key] === failsNow[key]; };
  const repos = new Map();
  const repo = (dir) => {
    if (!repos.has(dir)) {
      let r = null;
      if (spent()) { missed += 1; return null; } // no time: not asked, and not remembered as "no answer"
      try { r = norm((deps.repoOf ?? repoOfGit)(dir)); } catch (e) {
        const why = String(e?.message ?? e);
        // "not a git repository": a standing answer, the row stays; git that failed otherwise (could not start) is unread
        if (!NOGIT.test(why) && !standing(`repo:${dir}`, why)) { missed += 1; return null; }
      }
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
  const open = kids.filter((s) => !s.isArchived); // what a one-press step of this session has to know about (leads)
  // the tasks of an archived session found by an earlier run (the mod keeps them itself; the CLI keeps them in the cache file)
  cache0.archived ??= {};
  for (const s of kids) { const c = cache0.archived[s.sessionId]; if (s.isArchived && s.tasks == null && c && c.at === s.lastActivityAt && Array.isArray(c.tasks)) s.tasks = c.tasks; }
  const archivedMemo = {};
  const direct = kids.filter((s) => s.parentSessionId === self && !s.isArchived && !foreign(s));
  const ids = new Set(direct.map((s) => s.sessionId));
  const live = [...direct, ...kids.filter((s) => s.parentSessionId !== self && !s.isArchived)];

  // What blocks on git (the facts and the tasks of the live sessions, the tasks of the archived ones not asked yet) is read
  // side by side in threads, facts first, inside one budget. A test that gives its own factsOf / tasksOf runs it one by one.
  const ours = live.filter((s) => ids.has(s.sessionId) || !foreign(s));
  const old = kids.filter((x) => x.isArchived && !x.sideChat && x.tasks == null && !foreign(x));
  const memoOf = (s) => { const m = cache0.memos[s.sessionId]; return m && m.at === s.lastActivityAt ? m : null; };
  const memoed = (s, part) => { const m = memoOf(s); return m && m[part] !== undefined && now() - m[`${part}At`] < MEMO_MS ? m[part] : undefined; };
  const todo = live.filter((s) => s.originCwd && memoed(s, 'facts') === undefined).slice(0, FACTS_MAX);
  const factsJobs = deps.factsOf ? [] : todo.map((s) => ({ mod: TRIAGE, fn: 'facts', args: [s] }));
  const taskAt = new Map();
  for (const s of ours) { const m = memoed(s, 'tasks'); if (m !== undefined) taskAt.set(s.sessionId, m); }
  const taskList = deps.tasksOf ? [] : [...ours.filter((s) => !taskAt.has(s.sessionId)), ...old];
  let got = null;
  if (factsJobs.length || taskList.length) {
    try { got = mapSync([...factsJobs, ...taskList.map((s) => ({ mod: SELF, fn: 'tasksOf', args: [s, root] }))], { size: poolSizeFor(cache0), timeoutMs: BUDGET_MS - (now() - start) }); } catch { got = null; } // no threads: one by one (a run that fails here reads less: whatever it did not read is counted as unread below)
  }

  const cache = new Map();
  const failed = new Set();
  const why = new Map(); // session → why its facts could not be read
  for (const s of live) {
    if (!s.originCwd) failed.add(s.sessionId);
    const m = memoed(s, 'facts');
    if (m !== undefined) cache.set(s.sessionId, m);
  }
  // Facts from an earlier run that say «merge me» are checked again: the orchestrator merges without the session's
  // knowing, and its lastActivityAt does not move. Already in the base → read anew; anything that fails keeps them.
  const rechecked = new Set();
  for (const s of live) {
    const m = memoed(s, 'facts');
    if (!mergeable(m) || spent()) continue;
    try {
      const dir = sessionDir(s);
      const base = s.sourceBranch || 'main';
      const local = git(dir, 'rev-parse', '--verify', '--quiet', `refs/heads/${base}`).code === 0;
      if (!isAncestor(dir, s.branch && s.branch !== 'HEAD' ? `refs/heads/${s.branch}` : 'HEAD', local ? `refs/heads/${base}` : base)) continue;
      cache.set(s.sessionId, factsOf(s));
      rechecked.add(s.sessionId);
    } catch { /* the cached facts stand */ }
  }
  if (got && factsJobs.length) {
    todo.forEach((s, i) => { const r = got[i]; if (r?.ok) cache.set(s.sessionId, r.value); else if (r) { failed.add(s.sessionId); why.set(s.sessionId, r.error); } }); // no answer: not read
  } else {
    for (const s of todo) {
      if (spent()) break;
      try { cache.set(s.sessionId, factsOf(s)); } catch (e) { failed.add(s.sessionId); why.set(s.sessionId, String(e?.message ?? e)); }
    }
  }
  // I-8: in the shared folder (a session with no worktree of its own) the unsaved files of every session lie together, so a plan
  // that came only from them is the task of nobody — when two such sessions see it, or when it is the orchestrator's own task and
  // it works in the same folder. The panel judges by this view of the facts; the memo keeps them as they were read (D19: a lone
  // session sees its own unsaved plan).
  const sharedBy = new Map();
  for (const s of live) {
    const f = cache.get(s.sessionId);
    if (f?.own === false) for (const p of f.plans) if (p.fromFiles) { const k = `${norm(s.originCwd)}\0${p.name}`; sharedBy.set(k, (sharedBy.get(k) ?? 0) + 1); }
  }
  const seen = new Map();
  for (const s of live) {
    const f = cache.get(s.sessionId);
    if (!f) continue;
    const doubtful = (p) => f.own === false && p.fromFiles && (sharedBy.get(`${norm(s.originCwd)}\0${p.name}`) >= 2 || (own.includes(p.name) && norm(here) === norm(s.originCwd)));
    const plans = f.plans.filter((p) => !doubtful(p));
    seen.set(s.sessionId, plans.length === f.plans.length ? f : { ...f, plans, doubt: true });
  }
  const seenFacts = (id) => seen.get(id);
  const taskFail = new Map(); // session → why git did not answer about its tasks (not: no time)
  if (got) taskList.forEach((s, i) => { const r = got[factsJobs.length + i]; if (r) { taskAt.set(s.sessionId, r.ok ? r.value : undefined); if (!r.ok || r.value === undefined) taskFail.set(s.sessionId, r.ok ? 'git' : r.error); } });
  // what tasksOf says about s; undefined: not asked (no time, or git did not answer); a failure that came back is null
  const ask = (s) => {
    if (taskAt.has(s.sessionId) || (got && taskList.length) || spent()) return taskAt.get(s.sessionId);
    const r = tasks(s, root);
    if (r === undefined) taskFail.set(s.sessionId, 'git');
    return r;
  };
  const lookup = (s) => { const r = ask(s); return r === undefined && taskFail.has(s.sessionId) && standing(`tasks:${s.sessionId}`, taskFail.get(s.sessionId)) ? null : r; };
  let ownerMissed = 0; // owner records nobody had time to read
  const out = !live.length ? null : classify(family, {
    self, sent,
    factsOf: (s) => { if (!seen.has(s.sessionId)) throw new Error('no facts'); return seen.get(s.sessionId); }, human,
    ownerOf: (dir, plan) => { if (spent()) { ownerMissed += 1; return null; } return ownerOf(dir, plan); }, // no time: not read
  });

  // the tasks of every session: live ones first, then the archived; what an earlier run found is not looked up again
  const looked = {};
  const names = new Map(); // session → task names; null = cannot be told
  for (const s of ours) {
    let found = null;
    const asked = lookup(s);
    if (asked !== undefined) looked[s.sessionId] = found = asked;
    const mine = (seenFacts(s.sessionId)?.plans ?? []).map((p) => p.name).filter((n) => TASK.test(n));
    names.set(s.sessionId, mine.length || found ? [...new Set([...mine, ...(found ?? [])])] : null);
  }
  // what planOf met in the archived sessions' copies, for the task map: it does not read them a second time (its own run
  // could be out of time, and would then show another copy than the bar)
  const seenArchived = new Map(); // task name → the standing worktrees with an unmerged copy
  const blind = new Set(); // task names whose archived copies could not be looked at
  let unasked = 0; // archived sessions whose tasks nobody had time to ask
  const counted = ours.filter((s) => !s.sideChat);
  for (const s of kids.filter((x) => x.isArchived && !x.sideChat)) {
    if (s.tasks == null && foreign(s)) looked[s.sessionId] = s.tasks = false;
    if (s.tasks === false) continue;
    counted.push(s);
    let found = s.tasks;
    const asked = found == null ? lookup(s) : undefined;
    if (asked !== undefined) {
      // gone with its worktree: the answer from when it was live holds, if it did nothing since
      found = asked ?? (s.last?.at && s.last.at === s.lastActivityAt ? s.last.tasks : null) ?? 'unknown';
      if (s.createdAt) looked[s.sessionId] = found;
    } else if (found == null && !foreign(s)) unasked += 1;
    names.set(s.sessionId, Array.isArray(found) ? found.filter((n) => TASK.test(n)) : null);
    if (Array.isArray(found)) archivedMemo[s.sessionId] = { at: s.lastActivityAt, tasks: found };
  }
  cache0.archived = archivedMemo; // sessions that left the family are forgotten

  const rowOf = (s) => {
    const f = seenFacts(s.sessionId);
    const plans = f?.plans ?? [];
    const current = plans.find((p) => !finished(p)) ?? plans[0] ?? null;
    const by = (list) => list.find((x) => x.sessionId === s.sessionId);
    const row = {
      id: s.sessionId, title: s.title ?? s.sessionId, state: s.state === 'failed' ? 'idle' : s.state, ready: !!by(out.archive),
      trail: trailFor(s, current), task: current?.name ?? null, code: null, arg: '', next: null, wait: false,
    };
    const fill = (r) => {
      // a step only a person can start waits for the person; any other step is the agent's
      if (r.step) return Object.assign(row, human.has(skillOf(r.step)) ? { code: 'human', arg: r.step, next: r.step, wait: true } : { code: 'step', next: r.step });
      let code = r.code ?? null;
      let arg = r.arg ?? '';
      let next = nextFor(code, arg, plans);
      // I-8: an intent without a plan — the sign-off, or the exact command; the rows are common to both views, so the form is
      // the plain one (no split by Pace, D13); the orchestrator view splits it in familyRow
      const folder = code === 'intent' ? plans.find((p) => p.intentOnly) : null;
      if (folder) ({ code, arg, next } = intentStep(folder, { chain: false }));
      return Object.assign(row, { code, arg, next, wait: WAIT.has(code) });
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
  // The orchestrator view: every live descendant of this repository with its list; a direct side chat only while it waits.
  const marks = deps.early ?? (originCwd ? readEarly(originCwd) : {});
  const own0 = ours.filter((s) => !s.sideChat);
  const fam = own0.length ? [...own0, ...ours.filter((s) => s.sideChat && ids.has(s.sessionId))].map(familyRow).filter((x) => !x.s.sideChat || x.row.list === 'wait') : [];
  const taskRows = [];
  const archiveTasks = [];
  const covered = [];
  const ownSteps = {}; // the step of each own task of the orchestrator, by name (I-9: «this session» is only a filter over it)
  // what is still unknown: facts and tasks of live sessions, tasks of archived ones; 0 = the count is the whole one
  const total = countTasks();
  const chats = countChats();
  // a folder that is no repository, and a failure of facts that came back the same, are answers: not waited for
  const askable = live.filter((s) => !(failed.has(s.sessionId) && (NOGIT.test(why.get(s.sessionId) ?? '') || standing(`facts:${s.sessionId}`, why.get(s.sessionId) ?? 'no folder'))));
  const pending = askable.filter((s) => !cache.has(s.sessionId)).length + ours.filter((s) => !(s.sessionId in looked)).length + unasked + ownerMissed + missed;
  const memos = {};
  for (const s of live) {
    const m = { at: s.lastActivityAt };
    const old = memoOf(s) ?? {};
    const fresh = (part) => (cache.has(s.sessionId) && part === 'facts' ? [keep(cache.get(s.sessionId)), memoed(s, 'facts') === undefined || rechecked.has(s.sessionId) ? now() : old.factsAt] : s.sessionId in looked && part === 'tasks' && looked[s.sessionId] ? [looked[s.sessionId], taskAt.has(s.sessionId) ? old.tasksAt : now()] : null);
    for (const part of ['facts', 'tasks']) { const x = fresh(part); if (x) { m[part] = x[0]; m[`${part}At`] = x[1]; } }
    if (m.facts !== undefined || m.tasks !== undefined) memos[s.sessionId] = m;
  }
  cache0.memos = memos; // sessions that left the family are forgotten
  cache0.copies = usedCopies; // so are copies nobody asked for
  cache0.stalled = pending > 0 && !todo.some((s) => cache.has(s.sessionId)) && !(taskList.some((s) => taskAt.get(s.sessionId) != null));
  cache0.fails = failsNow; // failures that did not come back are forgotten
  if (pending === 0) { cache0.whole = total; cache0.wholeChats = chats; }

  const unmerged = ours.flatMap((s) => (cache.get(s.sessionId)?.plans ?? []).map((p) => join(sessionDir(s), 'docs/sattva', p.name)));
  const rank = (r) => (r.wait ? 0 : r.state === 'working' ? 1 : r.ready ? 4 : r.state === 'unknown' ? 3 : 2);
  // The map of the project, read from files (every task folder of every worktree). A failure of reading is `mapFailed`: the mod then
  // keeps the map it had and marks it stale; the rest of the answer does not change.
  const at = (s) => Date.parse(s.lastActivityAt) || 0;
  // the sessions the bar counts for a task (planOf), so the map reads the same copies on disk: live ones, and the standing
  // worktrees of archived ones whose branch is not merged, as planOf met them (a branch whose worktree is gone is read by
  // the bar with `git show`, not by the map: the known limit)
  const editedDirs = (name) => counted.filter((s) => !s.isArchived && cache.get(s.sessionId)?.plans.some((p) => p.name === name && p.edited)).sort((x, y) => at(y) - at(x)).map(sessionDir);
  const archivedDirs = (name) => seenArchived.get(name) ?? [];
  const aliveDirs = (name) => counted.filter((s) => !s.isArchived && names.get(s.sessionId)?.includes(name)).map(sessionDir);
  const unread = (name) => blind.has(name);
  let map = null;
  let mapFailed = false;
  const mapStart = now();
  try { map = mapOf(root, here, { read, git: deps.git, spent: deps.mapSpent ?? (() => now() - mapStart >= MAP_MS), editedDirs, archivedDirs, aliveDirs, unread }); } catch { mapFailed = true; }
  if (map?.partial && !map.done.n && !map.tasks.length) { map = null; mapFailed = true; } // nothing read in time: the mod keeps the old map, stale (I-10)
  if (map && unasked) map.partial = true; // archived sessions whose tasks are not known yet: their copies are not on the map
  // a line that asks for an accept says what it closes, from the first of `dirs` that can tell
  const said = (row, name, dirs) => {
    if (row.code !== 'accept') return row;
    for (const dir of dirs()) {
      const unproven = unprovenOf(dir, name);
      if (unproven) return { ...row, unproven };
    }
    return row;
  };
  const sessionSaid = (s, row) => said(row, row.next?.match(/docs\/sattva\/([^/\s]+)\//)?.[1], () => [sessionDir(s)]);
  const ownUnproven = Object.fromEntries(own.map((n) => [n, unprovenOf(here, n)]).filter(([, u]) => u));
  return {
    rows: direct.map((s) => sessionSaid(s, rows.get(s.sessionId))).sort((a, b) => rank(a) - rank(b)), // stable: the list's order inside a group
    ...(Object.keys(ownUnproven).length ? { unproven: ownUnproven } : {}),
    // every child session that is not archived, side chats and another repository's too: the facts as read (cache), not as
    // judged (seen), and the tasks of its commits; null: not read, or cannot be told — in a folder it shares, a plan is
    // nobody's
    ...(open.length ? { leads: open.map((s) => { const f = cache.get(s.sessionId); return { plans: f && f.own !== false ? f.plans.map((p) => p.name) : null, committed: looked[s.sessionId] ?? null }; }) } : {}),
    total,
    roadmap: roadmapOf(here, unmerged),
    looked,
    ...(mapFailed ? { mapFailed: true } : { map }),
    // checked = how much was read, over every live session; askable only says what is still waited for (pending): a standing
    // failure, no folder and no git are answers for pending, never "read" (verify 2026-12-13)
    ...(live.length ? { checked: { read: live.filter((s) => cache.has(s.sessionId)).length, of: live.length }, pending, whole: cache0.whole ?? null, wholeChats: cache0.wholeChats ?? null } : {}),
    ...(chats ? { chats } : live.length ? { chats: null } : {}),
    ...(fam.length ? { family: fam.map((x) => sessionSaid(x.s, x.row)), tasks: taskRows.map((x) => said(x, x.task, () => [...editedDirs(x.task), here, root, ...archivedDirs(x.task), ...aliveDirs(x.task)])), archive: { tasks: archiveTasks, sessions: counted.filter((s) => s.isArchived && !names.get(s.sessionId)?.length).map((s) => ({ id: s.sessionId, title: clip(s.title ?? s.sessionId), unknown: names.get(s.sessionId) === null })) }, tests: testQueue(), human: [...human], me: { state: stateOf({ sessionId: self }, states), since: since.get(self) ?? null, covered, steps: ownSteps } } : {}),
    ...taskQueue(),
  };

  // The orchestrator's queue (queue.mjs list, nothing written): only when it holds something; null when it could not be read.
  // live = the descendants that count against the limit of four: not archived, no side chat.
  function taskQueue() {
    if (!originCwd && !deps.taskQueue) return {};
    try {
      const l = (deps.taskQueue ?? list)(originCwd, { live: kids.filter((s) => !s.isArchived && !s.sideChat).length, write: false });
      const v = { ready: l.ready, waiting: l.waiting, open: l.open ?? [], held: l.held, stopped: l.stopped, done: l.done ?? [] };
      return Object.values(v).some((x) => x.length) ? { queue: v } : {};
    } catch (e) { return NOGIT.test(String(e?.message ?? e)) ? {} : { queue: null }; }
  }

  // The step of a session that works on its own: the person's only when nothing of it can be running — an approved plan
  // nobody started, or a verdict to accept.
  function personsStep(r, f) {
    return r.code === 'accept' || (r.code === 'human' && f?.plans.find((p) => r.next?.endsWith(p.path))?.status === 'approved');
  }
  function familyRow(s) {
    const f = seenFacts(s.sessionId);
    const r = { ...rows.get(s.sessionId) };
    if (s.appState === 'working' && states.get(s.sessionId) === 'idle' && !personsStep(r, f)) Object.assign(r, { state: 'working', ready: false, code: null, arg: '', next: null, wait: false });
    const from = since.get(s.sessionId) || null;
    const last = Date.parse(s.lastActivityAt) || null;
    // after a restart of the app the record is new and the session has been waiting since yesterday: the older of the two
    r.since = r.state === 'working' ? from : from && last ? Math.min(from, last) : from ?? last;
    const mark = marks[s.sessionId] ?? null;
    const ready = mergeable(f);
    const after = r.state === 'working' ? null : ownerRule(s, r, f, ready);
    r.list = listOf(r, { dialog: states.get(s.sessionId) === 'waiting', early: mark ?? (after ? { at: Infinity } : null), mergeable: ready });
    r.parent = s.parentSessionId === self ? null : clip(family.find((x) => x.sessionId === s.parentSessionId)?.title ?? s.parentSessionId);
    r.link = null; // the app's own link: the mod adds it
    r.early = r.list === 'early' ? mark?.reason ?? after : null;
    r.merge = ready && (r.list === 'merge' || (r.list === 'wait' && r.code === 'answer')) ? { branch: s.branch || 'HEAD', base: s.sourceBranch || 'main' } : null;
    return { s, row: r, f };
  }
  // «Waiting for you» holds only the owner's actions (I-1): what the row says is decided here, over the row's own code (I-6) —
  // an open question; a state nobody knows; the best action of the owner in any plan of the session; a read that failed; else
  // the row waits for no one. Returns the event a step of the plan waits for (I-5), or null.
  function ownerRule(s, r, f, ready) {
    if (states.get(s.sessionId) === 'waiting' || r.code === 'answer') { Object.assign(r, { code: 'answer', arg: '', next: null, wait: true }); return null; } // I-7
    if (STATELESS.has(r.code)) { Object.assign(r, { wait: true, unsure: true, next: null }); return null; } // I-8, I-12
    const act = f && r.code !== 'owner' ? ownerAction(f.plans, human) : null; // a plan that another live session leads is not this row's
    if (act) { Object.assign(r, { code: act.code, arg: act.arg, next: act.next, task: act.task, wait: true }); return null; }
    if (UNSURE.has(r.code) || f?.doubt || !f) { Object.assign(r, { wait: true, unsure: true, next: null }); return null; } // I-12
    r.wait = false;
    if (r.code === 'human' || r.code === 'step') Object.assign(r, { code: 'step', arg: r.arg || r.next, next: r.next }); // a step of the chain: the orchestrator's (I-3), shown with its command
    // a step that waits for an event stands in «Too early» (I-5); a branch ready to merge goes to its list first, and the event
    // waits for after the merge — unless the plan has no step of the orchestrator to make that merge
    const events = f.plans.map((p) => stepFor(p, human)).filter((x) => x?.who === 'after');
    if (events.length && (!ready || !f.plans.some((p) => releaseOf(p).orch.length))) return events.map((x) => x.arg).join('; ');
    return null;
  }
  // the test runs of this machine; a session of another family is nobody's name
  function testQueue() {
    try {
      const q = deps.queue ? deps.queue() : readQueue(process.env);
      const who = (session) => (session === self ? 'self' : session && fam.some((x) => x.s.sessionId === session) ? session : null);
      const of = (x) => ({ who: who(x.session), since: Date.parse(x.since) });
      return q.run || q.queue.length ? { run: q.run ? of(q.run) : null, queue: q.queue.map(of) } : null;
    } catch { return null; }
  }

  // Units: tasks only, each once, whoever works on it. The first line that matches decides.
  // Sessions with no task folder (live or archived), and those nobody could tell: not tasks, so not in the scale (decision of
  // 2026-12-12). n = how many, unknown = of them, how many we could not read — never shown as "surely empty".
  function countChats() {
    let n = 0;
    let unknown = 0;
    for (const s of counted) {
      if (fam.length && s.isArchived) continue; // orchestrator view: archived sessions are in the archive, not in the chats line (I-4); the plain view stays (D21)
      const list = names.get(s.sessionId);
      if (list?.length) continue;
      n += 1;
      if (!list) unknown += 1;
    }
    return n ? { n, unknown } : null;
  }
  function countTasks() {
    if (!counted.length) return null;
    const total = { done: 0, doing: 0, waits: 0, rest: 0 };
    const units = new Map(own.filter((n) => TASK.test(n)).map((n) => [n, []]));
    const mine = new Set(units.keys());
    const asks = (s) => rows.get(s.sessionId).wait || s.state === 'waiting';
    for (const s of counted) {
      const list = names.get(s.sessionId);
      if (list?.length) for (const n of list) units.set(n, [...(units.get(n) ?? []), s]);
    }
    const me = stateOf({ sessionId: self }, states);
    const plans = new Map([...units].map(([name, all]) => [name, planOf(name, all.filter((s) => !s.isArchived), all.filter((s) => s.isArchived))]));
    // A working session works on one task: the newest one that is open. A verified task with release steps open is the
    // person's step, so a session is credited to it only when it has no other open task. The folders its commits touched
    // earlier are not its work now (live check R2: 13 of 16 such tasks were counted "в работе", 2 really were).
    const open = (n) => { const p = plans.get(n); return !!p && p.status !== 'abandoned' && !finished(p); };
    const onRelease = (n) => open(n) && plans.get(n).status === 'verified';
    const focusOf = (list) => list.find((n) => open(n) && !onRelease(n)) ?? list.find(onRelease);
    const focus = new Set(counted.filter((s) => !s.isArchived && s.state === 'working').map((s) => `${s.sessionId}\0${focusOf(names.get(s.sessionId) ?? [])}`));
    const ownOpen = [...mine].filter((n) => open(n) && !onRelease(n));
    const ownFocus = me === 'working' ? new Set(ownOpen.length ? ownOpen : [[...mine].find(onRelease)]) : new Set();
    const unitOf = fam.length ? familyUnit({ mine, plans, ownFocus, focusOf }) : null;
    for (const [name, all] of units) {
      const alive = all.filter((s) => !s.isArchived);
      const p = plans.get(name);
      const unit = () => {
        if (!p) return 'rest';
        if (p.status === 'abandoned') return null;
        if (unitOf) return unitOf(name, p, alive);
        if (finished(p)) return 'done';
        const isOwn = mine.has(name);
        if (alive.some((s) => focus.has(`${s.sessionId}\0${name}`)) || ownFocus.has(name)) return 'doing';
        if (p.status === 'verified') return 'waits'; // its release steps are open
        if (alive.some(asks) || (isOwn && (me === 'waiting' || p.intentOnly || WAIT.has(planRow(p)?.code)))) return 'waits';
        return alive.length || isOwn ? 'rest' : null; // only archived sessions: given up
      };
      const u = unit();
      if (u) total[u] += 1;
    }
    return Object.values(total).some(Boolean) ? total : null;
  }

  // With child sessions the bar follows the lists: a task waits only when a row of «Waiting for you» says it, and what has
  // no row of its own goes to taskRows. One current task per session; a side chat does not count. The first line decides.
  function familyUnit({ mine, plans, ownFocus, focusOf }) {
    const sessions = fam.filter((x) => !x.s.sideChat).map((x) => {
      const all = x.f?.plans ?? [];
      let task = null;
      let byFocus = false; // the branch is merged: the task is the one its old commits touched
      if (x.row.list === 'work' || !all.length) { task = focusOf(names.get(x.s.sessionId) ?? []) ?? null; byFocus = x.row.list !== 'work'; }
      else {
        const open = all.filter((p) => !finished(p));
        task = (open.find((p) => planRow(p)) ?? open[0])?.name ?? null;
      }
      return { ...x, task, byFocus };
    });
    return (name, p, alive) => {
      const isOwn = mine.has(name);
      // the step of a task, as its own plan says it: a row of its own only for the owner's action (I-1); the orchestrator's own
      // tasks keep the answer for «this session» in the mod (me.steps)
      const st = stepFor(p, human);
      if (isOwn) ownSteps[name] = st ?? null;
      const step = st?.who === 'owner' ? { code: st.code, arg: st.arg, next: st.next } : null;
      const of = sessions.filter((x) => x.task === name);
      const held = sessions.some((x) => mergeable(x.f) && x.f.plans.some((q) => q.name === name)) // ready to merge
        || of.some((x) => x.row.list === 'early') || (!isOwn && of.some((x) => x.row.code === 'owner'));
      if (isOwn && (finished(p) || held || of.some((x) => (x.row.list === 'idle' && x.row.code !== 'owner') || x.row.list === 'work' || x.row.list === 'wait'))) covered.push(name);
      if (finished(p)) return 'done';
      // I-1: a verified task, every session of it archived, not the orchestrator's own: the archive, «done» in the bar (I-5);
      // a session counts as archived only when the app says `isArchived === true` (I-10), so the task returns by itself (I-6)
      if (p.status === 'verified' && p.release?.length && !alive.length && !isOwn) { archiveTasks.push({ task: name, release: [...p.release] }); return 'done'; }
      if (of.some((x) => x.row.list === 'work') || ownFocus.has(name)) return 'doing';
      const forPerson = step && (p.status === 'verified' || alive.length || isOwn);
      const add = (id) => taskRows.push({ task: name, ...step, id });
      const waiting = of.find((x) => x.row.list === 'wait' && !(x.byFocus && held));
      if (waiting) {
        if (waiting.byFocus && forPerson) add(waiting.s.sessionId);
        return 'waits';
      }
      if (held) return 'rest';
      if (forPerson) {
        add(alive[0]?.sessionId ?? null);
        return 'waits';
      }
      return alive.length || isOwn ? 'rest' : null; // only archived sessions: given up
    };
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
    } catch (e) {
      // no time, or git failed for the first time: the finished copy may be the one not read — unread, the count stays the
      // last whole one; the same failure again: a standing answer, the task is "стоит или неизвестно" (null)
      const why = String(e?.message ?? e);
      if (why === 'no time' || !standing(`copy:${name}`, why)) missed += 1;
      blind.add(name);
      return null;
    }
    for (const s of alive) best ??= read(sessionDir(s), name)?.plan ?? null;
    return best;
  }

  // An archived session's copy, while its branch is not in the main checkout's HEAD (a merged one is older than the main's).
  function unmergedCopy(s, name) {
    const run = (cwd, ...args) => { if (spent()) throw new Error('no time'); return (deps.git ?? git)(cwd, ...args); };
    const at = placeOf(s, root);
    if (!at) return null;
    const tip = run(at.cwd, 'rev-parse', '--verify', '--quiet', at.ref);
    if (tip.code === 1 && at.gone && !at.guess) return null; // the branch was deleted: no copy there
    if (tip.code !== 0) throw new Error(tip.err);
    const sha = tip.out.trim();
    const merged = run(root, 'merge-base', '--is-ancestor', sha, 'HEAD').code;
    if (merged === 0) return null;
    if (merged !== 1) throw new Error('merge-base');
    if (!at.gone) {
      const p = read(at.dir, name)?.plan ?? null;
      if (p) seenArchived.set(name, [...(seenArchived.get(name) ?? []), at.dir]);
      return p;
    }
    const key = `${sha}:${name}`;
    if (cache0.copies[key] !== undefined) return (usedCopies[key] = cache0.copies[key]) || null;
    const file = (f) => {
      const r = run(root, 'show', `${sha}:docs/sattva/${name}/${f}.md`);
      if (r.code === 0) return r.out;
      if (/does not exist|exists on disk, but not in/.test(r.err ?? '')) return null; // the commit has no such file
      throw new Error(`show: ${r.err}`); // any other failure is "could not look"
    };
    const plan = file('plan');
    const got = taskFrom(name, plan, null, plan === null ? file('intent') : null)?.plan ?? null;
    usedCopies[key] = got || false; // false: looked, and there is none
    return got;
  }
}

function main(argv) {
  if (argv[0] === 'early') return markEarly(argv.slice(1));
  const input = JSON.parse(readFileSync(0, 'utf8'));
  if (!input?.self) throw new Error('self is required');
  if (!Array.isArray(input.sessions)) throw new Error('sessions must be a list');
  const file = join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'sattva-panel', `${createHash('sha1').update(String(input.self)).digest('hex').slice(0, 16)}.json`);
  let cache = { memos: {}, whole: null, wholeChats: null, copies: {}, archived: {} };
  // v 2: the whole count holds tasks only; a v 1 file counted chats without a task too and must not show as a right total
  try { const c = JSON.parse(readFileSync(file, 'utf8')); if (c?.v === 2 && c.memos && typeof c.memos === 'object') cache = { memos: c.memos, whole: c.whole ?? null, wholeChats: c.wholeChats ?? null, copies: c.copies && typeof c.copies === 'object' ? c.copies : {}, archived: c.archived && typeof c.archived === 'object' ? c.archived : {}, stalled: !!c.stalled, fails: c.fails && typeof c.fails === 'object' ? c.fails : {} }; } catch { /* none yet, or unreadable: start over */ }
  const data = panelData(input, { cache });
  process.stdout.write(JSON.stringify(data) + '\n');
  try {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`; // two copies of the panel of one session do not share a temp file; the last rename wins
    writeFileSync(tmp, JSON.stringify({ v: 2, ...cache }));
    try { renameSync(tmp, file); } catch (e) { try { unlinkSync(tmp); } catch { /* gone already */ } throw e; } // the other copy holds the file: its count stands
    for (const n of readdirSync(dirname(file))) { // files of sessions gone for a week do not pile up
      const p = join(dirname(file), n);
      if (Date.now() - statSync(p).mtimeMs > 7 * 24 * 3600 * 1000) unlinkSync(p);
    }
  } catch { /* the next run reads again */ }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`panel: ${String(e.message).split('\n')[0]}\n`);
    process.exit(1);
  }
}
