#!/usr/bin/env node
// Sattva · sessions — the orchestrator's queue: what to start after what, attempts, and the «too early» marks.
// The one writer of sattva-queue.json and sattva-early.json in the common git folder; both are written under one lock
// (sattva-queue.lock). Every git call comes before the lock; under it only read, change, write a temp file and rename.
// A condition is met only by git: the branch has commits of its own (forkAt..tip) and its tip is in the past of `into`.
// CLI (one line or JSON on stdout; an error is `queue: <why>` on stderr and code 1):
//   queue.mjs add <name> --by owner|session --done "<criterion>" --who session|orchestrator|owner --close merge|verified|file|owner
//        [--ref <plan|path|commit>] [--source "<file>#<section>"] [--file <path>] [--after <branch|task>]… [--into <branch>] [--why "<words>"]
//        (an item is a record of the queue: criterion ≤ 160 characters, who does it, how it closes; a session's item is `queued`,
//        the others are `open` and never start a session)
//   queue.mjs list [--live <n>] · start <name> <sessionId> --branch <b> --live <n> --seen <t>
//   queue.mjs start <name> --check --live <n> --seen <t> (the same refusals, nothing written: before start_session)
//   queue.mjs hold <name> "<cause>" [--cmd "<command>"] · fail <name> "<cause>" --session <id> [--denied]
//   queue.mjs retry <name> "<what changed>" [--state <state>] · reset <name> "<owner's words>" · owner <name> --clear
//   queue.mjs remove <name>
//   queue.mjs digest (to the owner once a day: closed, stuck, «Применение» without an item; the second call of the day says so)
//   queue.mjs skip "<file>#<section>" "<why not>" (a `## Применение` section nobody takes: «не берём — <why>»)
//   queue.mjs close <name> --owner "«<the owner's words>»" (only an item that closes by `owner`; words never close a git item)
import { closeSync, existsSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { git, readPlan } from './triage.mjs';

const NAME = /^[a-z0-9][a-z0-9.-]{0,63}$/;
const FILE = /^docs\/sattva\/[A-Za-z0-9][\w.-]*\/(?:intent|plan)\.md$/;
const SESSION_ID = /^local_[\w-]+$/;
const LIVE_MAX = 4;
const DONE_KEEP_MS = 7 * 24 * 3600 * 1000;
const STOPPED_OK = new Set(['idle', 'failed', 'stopped']); // a session that is not in its turn any more

export const clip = (s) => String(s ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 80);
// the words of the worklist (criterion, source, the owner's words): control characters → a space, the edges trimmed, never cut
export const text160 = (s) => String(s ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
const WHO = ['session', 'orchestrator', 'owner'];
const CLOSE = ['merge', 'verified', 'file', 'owner'];
const PLAN_REF = /^docs\/sattva\/[A-Za-z0-9][\w.-]*\/plan\.md$/;
const COMMIT = /^[0-9a-f]{7,40}$/;
// a path inside the repository: relative, no `..` step, no `:`, no control characters, not an option of git
const relPath = (p) => typeof p === 'string' && p.length > 0 && p.length <= 160 && !/[\u0000-\u001f\u007f:]/.test(p) && !p.startsWith('/') && !p.startsWith('-') && !p.split('/').includes('..');
// `<path>.md#<section>` → the path, or null
export const sourcePath = (src) => {
  const s = text160(src).replace(/\\/g, '/');
  const i = s.indexOf('#');
  if (!s || s.length > 160 || i < 1 || !s.slice(i + 1).trim()) return null;
  const path = s.slice(0, i);
  return path.endsWith('.md') && relPath(path) ? path : null;
};

// ---- files and the lock
export const commonDir = (dir) => {
  const r = git(dir, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  if (r.code !== 0) throw new Error(r.err.split('\n')[0] || 'not a git repository');
  return r.out.trim();
};
export const queueFile = (common) => join(common, 'sattva-queue.json');
export const earlyFile = (common) => join(common, 'sattva-early.json');

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
// One writer at a time over every process of this repository: a file created with `wx`; busy → again in 50 ms, for at most
// 5 s by the clock; a lock older than 10 s was left by a process that died and is removed.
export function withLock(common, fn) {
  const lock = join(common, 'sattva-queue.lock');
  const end = Date.now() + 5000;
  for (;;) {
    try { closeSync(openSync(lock, 'wx')); break; } catch (e) {
      if (!['EEXIST', 'EPERM', 'EACCES'].includes(e.code)) throw e; // Windows: a lock being deleted answers EPERM
      try { if (Date.now() - statSync(lock).mtimeMs > 10000) { unlinkSync(lock); continue; } } catch { /* gone meanwhile */ }
      if (Date.now() >= end) throw new Error('очередь занята другим процессом — повторите');
      sleep(50);
    }
  }
  try { return fn(); } finally { try { unlinkSync(lock); } catch { /* removed as stale by another process */ } }
}
// no file = empty; a file that cannot be read throws, so that it is never written over
function readObject(file, empty) {
  if (!existsSync(file)) return empty();
  const all = JSON.parse(readFileSync(file, 'utf8'));
  if (!all || typeof all !== 'object' || Array.isArray(all)) throw new Error('not an object');
  return all;
}
export function writeAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  // Windows: a reader that holds the file for a moment makes rename fail; it is free again within milliseconds
  for (let i = 0; ; i++) {
    try { renameSync(tmp, file); return; } catch (e) {
      if (i >= 20 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) { try { unlinkSync(tmp); } catch { /* gone */ } throw e; }
      sleep(25);
    }
  }
}
const emptyQueue = () => ({ v: 1, tasks: {} });
function readQueueFile(file) {
  let q;
  try { q = readObject(file, emptyQueue); if (!q.tasks || typeof q.tasks !== 'object' || Array.isArray(q.tasks)) throw new Error('no tasks'); } catch { throw new Error(`${file} не читается — исправьте или удалите`); }
  return q;
}

// ---- conditions: only git, no network
// The branch the main checkout stands on, read without git: <common>/HEAD.
export function mainBranch(common) {
  try { return readFileSync(join(common, 'HEAD'), 'utf8').match(/^ref: refs\/heads\/(.+)$/m)?.[1]?.trim() ?? null; } catch { return null; }
}
const sha = (dir, ref) => {
  const r = git(dir, 'rev-parse', '--verify', '--quiet', `refs/heads/${ref}`);
  if (r.code === 0) return { tip: r.out.trim() };
  return r.code === 1 ? { none: true } : { fail: true };
};
// What git says of one condition now: { met, why, tip, forkAt } — tip and forkAt are what to remember of it.
// `tasks`: the queue's records, for a condition on a task (its branch).
export function metOf(dir, cond, into, tasks = {}) {
  let ref = cond.ref;
  if (cond.kind === 'task') {
    const t = tasks[cond.ref];
    if (t?.state === 'done') return { met: true, why: '', tip: cond.tip, forkAt: cond.forkAt };
    if (!t?.branch && !cond.tip) return { met: false, why: `не начата: ${cond.ref}`, tip: null, forkAt: null };
    ref = t?.branch ?? null;
  }
  let tip = cond.tip ?? null;
  if (ref) {
    const r = sha(dir, ref);
    if (r.fail) return { met: false, why: `проверить нельзя: git не ответил (${ref})`, tip, forkAt: cond.forkAt ?? null };
    if (r.tip) tip = r.tip;
    else if (!tip) return { met: false, why: `проверить нельзя: ветки нет (${ref})`, tip: null, forkAt: null };
  }
  const name = ref ?? cond.ref;
  let forkAt = cond.forkAt ?? null;
  // last seen with nothing of its own and moved since: in `into` it only took a newer `into` (git merge, a fast-forward),
  // which is not a merge of its work; out of `into` its fork point is found again
  if (forkAt && cond.tip && cond.tip === forkAt && tip !== cond.tip) {
    const a0 = git(dir, 'merge-base', '--is-ancestor', tip, `refs/heads/${into}`);
    if (a0.code === 0) return { met: false, why: `не влита: своих коммитов нет (${name})`, tip, forkAt: tip };
    if (a0.code !== 1) return { met: false, why: `проверить нельзя: git не ответил (${name})`, tip, forkAt };
    forkAt = null;
  }
  if (!forkAt) {
    const m = git(dir, 'merge-base', `refs/heads/${into}`, tip);
    if (m.code !== 0) return { met: false, why: `проверить нельзя: git не ответил (${name})`, tip, forkAt: null };
    forkAt = m.out.trim();
  }
  const c = git(dir, 'rev-list', '--count', `${forkAt}..${tip}`);
  if (c.code !== 0) return { met: false, why: `проверить нельзя: git не ответил (${name})`, tip, forkAt };
  if (Number(c.out.trim()) === 0) return { met: false, why: `не влита: своих коммитов нет (${name})`, tip, forkAt };
  const a = git(dir, 'merge-base', '--is-ancestor', tip, `refs/heads/${into}`);
  if (a.code === 0) return { met: true, why: '', tip, forkAt };
  if (a.code === 1) return { met: false, why: `не влита: ${name} → ${into}`, tip, forkAt };
  return { met: false, why: `проверить нельзя: git не ответил (${name})`, tip, forkAt };
}
// What closes an item: a record from before the worklist has no `close`, but a branch and its tip — it closes by `merge`.
const kindOf = (e) => e.close?.kind ?? (e.branch && e.tip ? 'merge' : null);
const sha7 = (s) => String(s ?? '').trim().slice(0, 7);
// What git says of the proof of one item now (I-6): { met: true, proof } | { met: false, why, lost: true } — git answered «no» —
// | { fail: true } — git did not answer. Only «no» can open an item again; a failure of git changes nothing.
export function proofOf(dir, e, into) {
  const kind = kindOf(e);
  if (!into || !kind || kind === 'owner') return { fail: true }; // owner is never checked (I-6)
  const head = `refs/heads/${into}`;
  const ref = e.close?.ref ?? null;
  // Pathspecs are root-relative whatever folder the script runs in (verify review 1): `:(top)`, `--full-tree`.
  const touched = () => { const r = git(dir, 'log', '-1', '--abbrev=7', '--format=%h', head, '--', `:(top,literal)${ref}`); return r.code === 0 ? r.out.trim() : null; };
  const inTree = () => { const r = git(dir, 'ls-tree', '--full-tree', '--name-only', head, '--', ref); return r.code === 0 ? r.out.trim() !== '' : null; };
  if (kind === 'merge') { // a closed item: its branch is still in `into`
    if (!e.tip) return { fail: true };
    const a = git(dir, 'merge-base', '--is-ancestor', e.tip, head);
    if (a.code === 0) return { met: true, proof: `merge ${e.branch} @ ${sha7(e.tip)}` };
    return a.code === 1 ? { met: false, why: `ветка ${e.branch} больше не в ${into}`, lost: true } : { fail: true };
  }
  if (kind === 'verified') {
    const t = inTree();
    if (t === null) return { fail: true };
    if (!t) return { met: false, why: `плана нет в ${into}: ${ref}`, lost: true };
    const b = git(dir, 'show', `${head}:${ref}`);
    if (b.code !== 0) return { fail: true };
    const status = readPlan(b.out.replace(/\r/g, '')).status;
    if (status !== 'verified') return { met: false, why: `план не verified в ${into}: ${status}`, lost: true };
    const at = touched();
    return at ? { met: true, proof: `verified ${ref} @ ${at}` } : { fail: true };
  }
  if (kind === 'file' && COMMIT.test(ref ?? '')) {
    const c = git(dir, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`);
    if (c.code === 1) return { met: false, why: `коммита нет: ${ref}`, lost: true };
    if (c.code !== 0) return { fail: true };
    const a = git(dir, 'merge-base', '--is-ancestor', c.out.trim(), head);
    if (a.code === 0) return { met: true, proof: `file ${sha7(ref)} @ ${sha7(c.out)}` };
    return a.code === 1 ? { met: false, why: `коммит не в ${into}`, lost: true } : { fail: true };
  }
  if (kind === 'file') {
    const t = inTree();
    if (t === null) return { fail: true };
    if (!t) return { met: false, why: `файла нет в ${into}: ${ref}`, lost: true };
    const at = touched();
    return at ? { met: true, proof: `file ${ref} @ ${at}` } : { fail: true };
  }
  return { fail: true };
}
// A running task is done when its branch is merged by the same rule as a condition: commits of its own since the fork point
// seen at start (tip and forkAt of the record), and in `into`.
const doneOf = (dir, e) => (e.branch ? metOf(dir, { ref: e.branch, kind: 'branch', tip: e.tip ?? null, forkAt: e.forkAt ?? null }, e.into) : null);

// Everything git says about the queue and the marks, read before the lock.
function observe(dir, q, marks = {}, into = null, write = true) {
  const tasks = {};
  for (const [name, e] of Object.entries(q.tasks)) {
    const kind = kindOf(e);
    // an item that is not closed yet is checked always (the panel too: its `why`); a closed one only by the list that writes
    const proof = (kind === 'verified' || kind === 'file') && (e.state !== 'done' || write) ? proofOf(dir, e, e.into)
      : kind === 'merge' && e.state === 'done' && write ? proofOf(dir, e, e.into) : null;
    // the merge of a branch closes only an item that closes by `merge` (a record from before the worklist has no `close`: it does);
    // an item opened again by a lost merge is done again when its branch comes back into `into`
    const byMerge = !e.close || e.close.kind === 'merge';
    const again = e.state === 'open' && e.reopened && e.branch;
    tasks[name] = { conds: (e.after ?? []).map((c) => metOf(dir, c, e.into, q.tasks)), merged: byMerge && (e.state === 'running' || again) ? doneOf(dir, e) : null, proof };
  }
  const early = {};
  for (const [id, m] of Object.entries(marks)) if (Array.isArray(m?.after) && m.after.length) early[id] = m.after.map((c) => metOf(dir, c, m.into ?? into, q.tasks));
  return { tasks, early };
}
// What was seen is written to the records that still hold the same condition; forkAt is kept from the first sight.
function remember(conds, seen) {
  (conds ?? []).forEach((c, i) => {
    const s = seen?.[i];
    if (!s) return;
    if (s.tip) c.tip = s.tip;
    if (s.forkAt) c.forkAt = s.forkAt;
  });
}

// The graph «task → the tasks it waits for»: a task condition, and a branch condition that is another record's branch.
function cycleOf(tasks, first) {
  const deps = (name) => (tasks[name]?.after ?? []).flatMap((c) => (c.kind === 'task' ? [c.ref] : Object.keys(tasks).filter((n) => tasks[n].branch && tasks[n].branch === c.ref)));
  const state = new Map();
  const path = [];
  const walk = (n) => {
    if (state.get(n) === 1) return [...path.slice(path.indexOf(n)), n];
    if (state.get(n) === 2 || !tasks[n]) return null;
    state.set(n, 1); path.push(n);
    for (const d of deps(n)) { const c = walk(d); if (c) return c; }
    state.set(n, 2); path.pop();
    return null;
  };
  for (const n of [first, ...Object.keys(tasks)]) { const c = walk(n); if (c) return c; }
  return null;
}

// ---- the view
const lastAttempt = (e) => e.attempts.at(-1) ?? null;
function viewOf(name, e, seen) {
  const conds = seen?.conds ?? [];
  const why = e.state === 'held' ? e.hold?.cause ?? ''
    : e.state === 'open' ? (e.reopened ? `снова открыт: ${e.reopened}` : seen?.proof?.why ?? '')
    : e.state === 'stopped' ? e.attempts.map((a) => a.cause).join('; ')
      : [e.by !== 'owner' ? 'поставила сессия — запускает владелец' : null, e.owner ? `слова: ${e.owner}` : null, ...conds.filter((c) => !c.met).map((c) => c.why)].filter(Boolean).join('; ');
  return { name, why, file: e.file, attempts: e.attempts.length, cmd: e.hold?.cmd ?? null, crit: e.crit ?? null, who: e.who ?? null, close: e.close?.kind ?? null, proof: e.proof ?? null, source: e.source ?? null };
}
const bySession = (e) => !e.who || e.who === 'session'; // a record from before the worklist has no `who`: a session's task
const readyOf = (e, seen) => e.state === 'queued' && bySession(e) && e.by === 'owner' && !e.owner && (seen?.conds ?? []).every((c) => c.met);

// The queue as the panel and the orchestrator see it. write: false — the panel's reading, nothing is written.
export function list(dir, { live = 0, write = true } = {}) {
  const common = commonDir(dir);
  const file = queueFile(common);
  let q0;
  if (write) q0 = readQueueFile(file);
  else { try { q0 = readQueueFile(file); } catch { q0 = emptyQueue(); } }
  let marks0 = {};
  try { marks0 = readObject(earlyFile(common), () => ({})); } catch { marks0 = {}; }
  const seen = observe(dir, q0, marks0, mainBranch(common), write);
  const shape = (q) => {
    const out = { seen: new Date().toISOString(), ready: [], waiting: [], open: [], running: [], held: [], stopped: [], done: [], full: live >= LIVE_MAX };
    if (live > LIVE_MAX) out.warn = `живых ${live} — больше ${LIVE_MAX}, новые задачи только в очередь`;
    for (const [name, e] of Object.entries(q.tasks)) {
      const s = seen.tasks[name];
      const v = viewOf(name, e, s);
      if (e.state === 'queued') (readyOf(e, s) ? out.ready : out.waiting).push(v);
      else out[e.state]?.push(v);
    }
    return out;
  };
  if (!write) return shape(q0);
  return withLock(common, () => {
    const q = readQueueFile(file);
    const now = Date.now();
    let changed = false;
    for (const [name, e] of Object.entries(q.tasks)) {
      const s = seen.tasks[name];
      if (!s) continue;
      const before = JSON.stringify(e.after);
      remember(e.after, s.conds);
      if (JSON.stringify(e.after) !== before) changed = true;
      if ((e.state === 'running' || (e.state === 'open' && e.reopened)) && s.merged && e.branch) {
        if (s.merged.tip && (e.tip !== s.merged.tip || e.forkAt !== s.merged.forkAt)) { e.tip = s.merged.tip; e.forkAt = s.merged.forkAt; changed = true; }
        if (s.merged.met) { Object.assign(e, { state: 'done', proof: `merge ${e.branch} @ ${sha7(s.merged.tip)}`, reopened: null, at: new Date(now).toISOString() }); changed = true; }
      }
      // the proof of git: only if the record is still in the state it was seen in; a failure of git (no `met`, no `lost`) changes nothing (I-6)
      const sp = s.proof;
      if (sp && q0.tasks[name]?.state === e.state && JSON.stringify(q0.tasks[name].close) === JSON.stringify(e.close)) {
        if (e.state !== 'done' && sp.met) { Object.assign(e, { state: 'done', proof: sp.proof, reopened: null, at: new Date(now).toISOString() }); changed = true; }
        else if (e.state === 'done' && sp.lost) { Object.assign(e, { state: 'open', proof: null, reopened: sp.why, at: new Date(now).toISOString() }); changed = true; }
      }
    }
    for (const [name, e] of Object.entries(q.tasks)) {
      if (e.state !== 'done' || now - (Date.parse(e.at) || 0) <= DONE_KEEP_MS) continue;
      // the section of the item does not become «without an item» when the item leaves the list
      const path = e.source ? sourcePath(e.source) : null;
      if (path) (q.sources ??= {})[path] = { item: name, proof: e.proof ?? null, at: e.at };
      delete q.tasks[name]; changed = true;
    }
    if (changed) writeAtomic(file, q);
    // fulfilled marks with no words of their own go: their reason was the condition
    const mfile = earlyFile(common);
    try {
      const marks = readObject(mfile, () => ({}));
      let gone = false;
      for (const [id, conds] of Object.entries(seen.early)) {
        const m = marks[id];
        if (!m || !Array.isArray(m.after) || JSON.stringify(m.after.map((c) => c.ref)) !== JSON.stringify(marks0[id]?.after?.map((c) => c.ref))) continue; // changed meanwhile
        remember(m.after, conds);
        if (m.auto && conds.every((c) => c.met)) delete marks[id];
        gone = true;
      }
      if (gone) writeAtomic(mfile, marks);
    } catch { /* a broken marks file stays as it is */ }
    return shape(q);
  });
}

// ---- «Применение» without an item (I-8, I-9): by git only, the model is never called
const APPLY = /^## Применение(?!\p{L})/u;
// The `.md` files of the main branch with a `## Применение` heading that no item of the list takes and no `skip` covers:
// { paths, fail } — fail is the reason when git did not answer (the paths are then not known).
export function unlinked(dir, q) {
  const main = (() => { try { return mainBranch(commonDir(dir)); } catch { return null; } })();
  if (!main) return { paths: [], fail: 'основная ветка не найдена' };
  const g = git(dir, '-c', 'core.quotePath=false', 'grep', '--full-name', '-n', '-I', '-F', '-e', '## Применение', `refs/heads/${main}`, '--', ':(top)*.md');
  if (g.code === 1) return { paths: [], fail: null };
  if (g.code !== 0) return { paths: [], fail: 'git не ответил' };
  const prefix = `refs/heads/${main}:`;
  const linked = new Set([...Object.values(q.tasks ?? {}).map((e) => (e.source ? sourcePath(e.source) : null)), ...Object.keys(q.sources ?? {})].filter(Boolean));
  const paths = new Set();
  for (const line of g.out.split('\n')) {
    if (!line.startsWith(prefix)) continue;
    const m = /^(.+?):\d+:(.*)$/.exec(line.slice(prefix.length));
    if (m && APPLY.test(m[2]) && !linked.has(m[1])) paths.add(m[1]);
  }
  return { paths: [...paths].sort(), fail: null };
}

// ---- the summary: one look at the list, for the triage (I-10) and for the owner once a day (I-11)
const cut = (items, sep) => items.slice(0, 5).join(sep) + (items.length > 5 ? ` +${items.length - 5}` : '');
const lineOf = (label, items, sep) => (items.length ? `${label} ${items.length}: ${cut(items, sep)}` : `${label} 0`);
const todayOf = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; // the local date
const unlinkedLine = (u) => (u.fail ? `«Применение» без пункта ?: ${u.fail}` : lineOf('«Применение» без пункта', u.paths, ', '));
// list with the write (the proofs of git are applied), then the scan of the sections; nothing here calls a model.
// last: the key of the previous summary of this session — the same key is one line. An unreadable queue → queue: null.
export function overview(dir, { live = 0, last = null } = {}) {
  let l;
  let q;
  try {
    l = list(dir, { live });
    q = readQueueFile(queueFile(commonDir(dir)));
  } catch (e) { return { queue: null, lines: [`Список: очередь не читается — ${String(e.message).split('\n')[0]}`], key: null }; }
  const u = unlinked(dir, q);
  const reopened = (v) => (v.why.startsWith('снова открыт') ? ' (снова открыт)' : '');
  const open = [...l.ready, ...l.waiting, ...l.open].map((v) => v.name + reopened(v));
  const running = l.running.map((v) => v.name);
  const stuck = [...l.held, ...l.stopped].map((v) => `${v.name} — ${clip(v.why)}`);
  const done = l.done.map((v) => `${v.name} — ${v.proof ?? '—'}`);
  const key = JSON.stringify([open, running, stuck, done, u.fail ?? u.paths].map((g) => (Array.isArray(g) ? [...g].sort() : g)));
  const n = (g) => g.length;
  const nums = `открыто ${n(open)} · в работе ${n(running)} · застряло ${n(stuck)} · закрыто за 7 дней ${n(done)} · «Применение» без пункта ${u.fail ? '?' : n(u.paths)}`;
  let lines;
  if (last === key) lines = [`Список: без изменений — ${nums}`];
  else if (!open.length && !running.length && !stuck.length && !done.length && !u.fail && !u.paths.length) lines = ['Список: пусто'];
  else lines = [lineOf('Открыто', open, ', '), lineOf('В работе', running, ', '), lineOf('Застряло', stuck, '; '), lineOf('Закрыто за 7 дней', done, '; '), unlinkedLine(u)];
  return { queue: l, lines, key };
}
// The owner's summary at the first answer of a day: closed since the last one, stuck, sections without an item. The second
// call of the day says so and writes nothing. No schedule (I-15): the orchestrator calls it.
function digest(dir) {
  list(dir); // the proofs first
  const common = commonDir(dir);
  const file = queueFile(common);
  const u = unlinked(dir, readQueueFile(file)); // git before the lock
  return withLock(common, () => {
    const q = readQueueFile(file);
    const day = todayOf();
    if (q.digest?.day === day) return 'digest: уже был сегодня';
    const since = Date.parse(q.digest?.at) || 0;
    const rows = Object.entries(q.tasks);
    const closed = rows.filter(([, e]) => e.state === 'done' && (Date.parse(e.at) || 0) > since).map(([name, e]) => `${name} — ${e.proof ?? '—'}`);
    const stuck = rows.filter(([, e]) => e.state === 'held' || e.state === 'stopped').map(([name, e]) => `${name} — ${clip(e.state === 'held' ? e.hold?.cause : e.attempts.map((a) => a.cause).join('; '))}`);
    q.digest = { day, at: new Date().toISOString() };
    writeAtomic(file, q);
    return [lineOf('Закрыто', closed, '; '), lineOf('Застряло', stuck, '; '), unlinkedLine(u)].join('\n');
  });
}

// ---- «too early» marks
// For the panel and the triage: outside git or with a broken file there are no marks. A mark whose conditions are all met
// and whose reason was only the condition (auto) is not given out.
export function readEarly(dir) {
  try {
    const common = commonDir(dir);
    const marks = readObject(earlyFile(common), () => ({}));
    let tasks = {};
    try { tasks = readQueueFile(queueFile(common)).tasks; } catch { tasks = {}; }
    const out = {};
    for (const [id, m] of Object.entries(marks)) {
      if (typeof m?.reason !== 'string') continue;
      if (m.auto && Array.isArray(m.after) && m.after.length && m.after.every((c) => metOf(dir, c, m.into ?? mainBranch(common), tasks).met)) continue;
      out[id] = { reason: clip(m.reason), at: Date.parse(m.at) || 0 };
    }
    return out;
  } catch { return {}; }
}
// panel.mjs early [<session id> "<reason>" [--after <branch>]… | <session id> --clear]
export function markEarly(args, dir = process.cwd()) {
  const { pos, flags } = parse(args, ['after']);
  const [id, ...words] = pos;
  let common;
  try { common = commonDir(dir); } catch { throw new Error('not in a git repository'); }
  const file = earlyFile(common);
  const read = () => { try { return readObject(file, () => ({})); } catch { throw new Error(`${file} cannot be read — fix or delete it`); } };
  if (id === undefined) return process.stdout.write(JSON.stringify(read(), null, 2) + '\n');
  if (!SESSION_ID.test(id)) throw new Error('not a session id (local_…)');
  const clear = words[0] === '--clear' || flags.clear;
  let mark = null;
  if (!clear) {
    const after = (flags.after ?? []).map((ref) => ({ ref: clip(ref), kind: 'branch', tip: null, forkAt: null }));
    const into = mainBranch(common);
    for (const c of after) { const s = metOf(dir, c, into); c.tip = s.tip ?? null; c.forkAt = s.forkAt ?? null; } // git before the lock
    const reason = clip(words.join(' '));
    if (!reason && !after.length) throw new Error('a reason is required');
    mark = { reason: reason || `после ${after.map((c) => c.ref).join(', ')}`, at: new Date().toISOString() };
    if (after.length) Object.assign(mark, { after, ...(reason ? {} : { auto: true }) });
  }
  withLock(common, () => {
    const all = read();
    if (clear) delete all[id];
    else all[id] = mark;
    writeAtomic(file, all);
  });
}

// ---- commands
function parse(args, many = []) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith('--')) { pos.push(a); continue; }
    const k = a.slice(2);
    if (k === 'denied' || k === 'clear' || k === 'check') { flags[k] = true; continue; }
    const v = args[++i];
    if (v === undefined) throw new Error(`${a}: нет значения`);
    if (many.includes(k)) (flags[k] ??= []).push(v); else flags[k] = v;
  }
  return { pos, flags };
}
const need = (q, name) => {
  const e = q.tasks[name];
  if (!e) throw new Error(`задачи ${name} нет`);
  return e;
};
const folderOf = (f) => f.replace(/\/[^/]+$/, '');
const stamp = (e) => { e.at = new Date().toISOString(); };
const entryOf = (o) => ({ file: o.file ?? null, after: o.after ?? [], into: o.into, by: o.by, owner: o.owner ?? null, session: null, branch: null, startedAt: null, attempts: [], state: o.who === 'session' ? 'queued' : 'open', hold: null, reset: null,
  crit: o.crit, who: o.who, source: o.source ?? null, close: { kind: o.close, ref: o.ref ?? null }, proof: null, reopened: null, at: new Date().toISOString() });

export function run(argv, dir = process.cwd()) {
  const [cmd, ...rest] = argv;
  const { pos, flags } = parse(rest, ['after']);
  if (cmd === 'list') {
    const live = Number(flags.live ?? 0);
    return JSON.stringify(list(dir, { live: Number.isFinite(live) ? live : 0 }));
  }
  const common = commonDir(dir);
  const file = queueFile(common);
  const q0 = readQueueFile(file); // a broken file stops every command before any git
  if (cmd === 'digest') return digest(dir);
  if (cmd === 'skip') { // no item of its own: a section that is not taken, with the reason
    const path = sourcePath(pos[0]);
    if (!path) throw new Error('skip "<путь>.md#<раздел>" "<почему>": путь без .., : и ведущего /');
    const why = text160(pos.slice(1).join(' '));
    if (!why) throw new Error('нужна причина');
    if (why.length > 160) throw new Error('причина длиннее 160 знаков');
    return withLock(common, () => {
      const q = readQueueFile(file);
      (q.sources ??= {})[path] = { skip: why, at: new Date().toISOString() };
      writeAtomic(file, q);
      return `queue: ${path} — не берём: ${why}`;
    });
  }
  const [name] = pos;
  if (!name || !NAME.test(name)) throw new Error('имя задачи: строчные буквы, цифры, точка и дефис, до 64 знаков');
  const into0 = (e) => e?.into ?? flags.into ?? mainBranch(common);
  const save = (fn) => withLock(common, () => { const q = readQueueFile(file); const out = fn(q); writeAtomic(file, q); return out; });

  if (cmd === 'close') { // the one way to close an item by words: an action of a person (I-4, I-5)
    return save((q) => {
      const e = need(q, name);
      const kind = e.close?.kind ?? 'merge';
      if (kind !== 'owner') throw new Error(`пункт ${name} закрывает только git (${kind}) — слова не закрывают`);
      if (e.state === 'done') throw new Error(`пункт ${name} уже закрыт`);
      const words = text160(flags.owner);
      if (!/^«[^]*»$/.test(words) || !words.slice(1, -1).trim()) throw new Error('слова владельца — дословно, в «…», внутри не пусто: close <name> --owner "«…»"');
      if (words.length > 160) throw new Error('слова длиннее 160 знаков');
      Object.assign(e, { state: 'done', proof: `owner: ${words}`, reopened: null });
      stamp(e);
      return `queue: ${name} закрыт — owner: ${words}`;
    });
  }
  if (cmd === 'add') {
    if (flags.by !== 'owner' && flags.by !== 'session') throw new Error('--by owner|session обязателен');
    const crit = text160(flags.done);
    if (!crit) throw new Error('--done "<критерий готовности>" обязателен');
    if (crit.length > 160) throw new Error('критерий длиннее 160 знаков');
    if (!WHO.includes(flags.who)) throw new Error('--who session|orchestrator|owner обязателен');
    if (!CLOSE.includes(flags.close)) throw new Error('--close merge|verified|file|owner обязателен');
    if (flags.close === 'merge' && flags.who !== 'session') throw new Error('merge закрывает пункт сессии — нужен --who session');
    if (flags.close === 'owner' && flags.who !== 'owner') throw new Error('owner — для действия человека — нужен --who owner');
    const needsRef = flags.close === 'verified' || flags.close === 'file';
    if (needsRef && flags.ref === undefined) throw new Error(`--close ${flags.close} требует --ref`);
    if (!needsRef && flags.ref !== undefined) throw new Error(`--ref не нужен при --close ${flags.close}`);
    let ref = null;
    if (flags.close === 'verified') { ref = String(flags.ref).replace(/\\/g, '/'); if (!PLAN_REF.test(ref)) throw new Error('--ref для verified: docs/sattva/<папка>/plan.md'); }
    if (flags.close === 'file') { ref = String(flags.ref).replace(/\\/g, '/'); if (!COMMIT.test(ref) && !relPath(ref)) throw new Error('--ref для file: путь в репозитории (без .., :, ведущего /) или коммит'); }
    let source = null;
    if (flags.source !== undefined) { source = text160(flags.source); if (source.length > 160 || !sourcePath(source)) throw new Error('--source: <путь>.md#<раздел>, до 160 знаков, путь без .., : и ведущего /'); }
    const into = into0(null);
    if (!into) throw new Error('основная ветка не найдена — укажите --into');
    if (flags.into && sha(dir, flags.into).none) throw new Error(`ветки ${flags.into} нет`);
    const f = flags.file ? String(flags.file).replace(/\\/g, '/') : null;
    if (f && !FILE.test(f)) throw new Error('путь вне docs/sattva/<папка>/intent.md или plan.md');
    const after = (flags.after ?? []).map((ref) => ({ ref: clip(ref), kind: q0.tasks[ref] || ref === name ? 'task' : 'branch', tip: null, forkAt: null }));
    const warn = [];
    for (const c of after) { // git before the lock: what the branch is now
      if (c.kind !== 'branch') continue;
      const s = metOf(dir, c, into);
      c.tip = s.tip ?? null; c.forkAt = s.forkAt ?? null;
      if (/своих коммитов нет/.test(s.why)) warn.push(`queue: ветка ${c.ref} пока без своих коммитов — если она уже влита, снимите условие`);
    }
    save((q) => {
      if (q.tasks[name]) throw new Error(`задача ${name} уже есть`);
      // one task per task folder: the other file of the same folder is the same task (I-13, I-15)
      if (f) { const same = Object.entries(q.tasks).find(([, e]) => e.file && folderOf(e.file) === folderOf(f) && e.state !== 'done'); if (same) throw new Error(`${f} уже в очереди как ${same[0]} — новое название счёт не обнуляет`); }
      else if (flags.who === 'session') { // only a session item starts a session: the others do not get round the ban of I-15
        const lost = Object.entries(q.tasks).find(([, e]) => e.file === null && e.state === 'stopped');
        if (lost) throw new Error(`есть остановленная задача без файла ${lost[0]} — reset словами владельца`);
        const denied = Object.entries(q.tasks).find(([, e]) => e.state === 'stopped' && /^отказ:/.test(lastAttempt(e)?.cause ?? ''));
        if (denied) throw new Error(`задача ${denied[0]} остановлена отказом — задачу без файла не добавить, пока владелец не скажет reset`);
      }
      q.tasks[name] = entryOf({ file: f, after, into, by: flags.by, owner: flags.why ? clip(flags.why) : null, crit, who: flags.who, source, close: flags.close, ref });
      const c = cycleOf(q.tasks, name);
      if (c) throw new Error(`круг — ${c.join(' → ')}`);
    });
    for (const w of warn) process.stderr.write(w + '\n');
    return `queue: ${name} добавлена`;
  }
  if (cmd === 'start') {
    const [, id] = pos;
    const e0 = need(q0, name);
    if (!bySession(e0)) throw new Error(`пункт ${name} делает ${e0.who} — сессию не запускают`);
    const check = flags.check === true;
    if (!check && (!id || !SESSION_ID.test(id))) throw new Error('нужен id сессии (local_…)');
    if (!check && !flags.branch) throw new Error('--branch обязателен');
    const live = Number(flags.live);
    const seenAt = Date.parse(flags.seen);
    if (!Number.isFinite(live) || !Number.isFinite(seenAt)) throw new Error('--live <n> и --seen <время из list> обязательны');
    const conds = (e0.after ?? []).map((c) => metOf(dir, c, e0.into, q0.tasks));
    const b = check ? {} : sha(dir, flags.branch);
    let fork = null;
    if (b.tip) { const m = git(dir, 'merge-base', `refs/heads/${e0.into}`, b.tip); if (m.code === 0) fork = m.out.trim(); }
    const refuse = (q, e) => {
      if (!check) { const c = cycleOf({ ...q.tasks, [name]: { ...e, branch: flags.branch } }, name); if (c) throw new Error(`круг — ${c.join(' → ')}`); }
      if (e.state === 'stopped') throw new Error(`задача ${name} остановлена — reset словами владельца`);
      if (e.by !== 'owner') throw new Error(`задачу ${name} поставила сессия — запускает только владелец`);
      if (!readyOf(e, { conds })) throw new Error(`задача ${name} не готова: ${viewOf(name, e, { conds }).why || e.state}`);
      const since = Object.values(q.tasks).filter((x) => x.startedAt && Date.parse(x.startedAt) > seenAt).length;
      if (live + since >= LIVE_MAX) throw new Error(`живых уже ${live + since} — не больше ${LIVE_MAX}`);
    };
    if (check) return withLock(common, () => { const q = readQueueFile(file); const e = need(q, name); if (!bySession(e)) throw new Error(`пункт ${name} делает ${e.who} — сессию не запускают`); refuse(q, e); return `queue: ${name} можно запускать`; });
    save((q) => {
      const e = need(q, name);
      if (!bySession(e)) throw new Error(`пункт ${name} делает ${e.who} — сессию не запускают`);
      refuse(q, e);
      remember(e.after, conds);
      // tip and forkAt of its own branch: what tells a merge of its work from a fast-forward to a newer `into`
      Object.assign(e, { state: 'running', session: id, branch: flags.branch, startedAt: new Date().toISOString(), hold: null, tip: b.tip ?? null, forkAt: fork });
      stamp(e);
      for (const x of Object.values(q.tasks)) for (const c of x.after ?? []) if (c.kind === 'task' && c.ref === name) { c.tip = b.tip ?? null; c.forkAt = fork; }
    });
    return `queue: ${name} запущена`;
  }
  if (cmd === 'hold') {
    const cause = clip(pos.slice(1).join(' '));
    if (!cause) throw new Error('нужна причина');
    save((q) => {
      const e = need(q, name);
      if (e.state === 'stopped' || e.state === 'done') throw new Error(`задача ${name}: ${e.state}`);
      Object.assign(e, { state: 'held', hold: { cause, cmd: flags.cmd ? clip(flags.cmd) : null } });
      stamp(e);
    });
    return `queue: ${name} ждёт: ${cause}`;
  }
  if (cmd === 'fail') {
    let cause = clip(pos.slice(1).join(' '));
    if (!cause) throw new Error('нужна причина');
    if (!flags.session || !SESSION_ID.test(flags.session)) throw new Error('--session <id> обязателен');
    if (flags.denied && !/^отказ:/.test(cause)) cause = clip(`отказ: ${cause}`);
    return save((q) => {
      const e = need(q, name);
      if (e.state === 'stopped') throw new Error(`задача ${name} уже остановлена`);
      const last = lastAttempt(e);
      // one failure seen by several triages counts once: same cause, same session, no retry and no start after it
      if (last && last.cause === cause && last.session === flags.session && !last.changed && !(e.startedAt && Date.parse(e.startedAt) > Date.parse(last.at))) return 'queue: уже записано';
      e.attempts.push({ at: new Date().toISOString(), cause, changed: null, session: flags.session });
      if (flags.denied || e.attempts.length >= 3) e.state = 'stopped';
      stamp(e);
      return e.state === 'stopped' ? `queue: ${name} остановлена — попыток ${e.attempts.length}${flags.denied ? ', отказ' : ''}` : `queue: ${name} — попытка ${e.attempts.length} из 3`;
    });
  }
  if (cmd === 'retry') {
    const changed = clip(pos.slice(1).join(' '));
    save((q) => {
      const e = need(q, name);
      const last = lastAttempt(e);
      if (last && /^отказ:/.test(last.cause)) throw new Error(`задача ${name}: ${last.cause} — без повтора и обхода`);
      if (e.state === 'stopped') throw new Error(`задача ${name} остановлена — reset словами владельца`);
      if (e.state !== 'running' && e.state !== 'held') throw new Error(`задача ${name}: ${e.state}, повторять нечего`);
      if (!changed) throw new Error('нужно «что изменилось»');
      const before = e.state === 'held' && !last?.changed ? e.hold?.cause : last?.cause;
      if (before && changed === before) throw new Error('«что изменилось» повторяет причину — повтор только с новой причиной');
      if (e.session && !STOPPED_OK.has(flags.state)) throw new Error(`сессия не остановилась (${flags.state ?? 'нет --state'})`);
      if (last && !last.changed) last.changed = changed;
      Object.assign(e, { state: e.session ? 'running' : 'queued', hold: null });
      stamp(e);
    });
    return `queue: ${name} снова в работе`;
  }
  if (cmd === 'reset') {
    const words = clip(pos.slice(1).join(' '));
    if (!words) throw new Error('нужны слова владельца');
    save((q) => {
      const e = need(q, name);
      e.attempts = [];
      e.reset = words;
      e.reopened = null;
      if (e.state === 'stopped' || (e.state === 'open' && bySession(e))) Object.assign(e, { state: 'queued', session: null, branch: null, startedAt: null, hold: null });
      stamp(e);
    });
    return `queue: ${name} — счёт сброшен`;
  }
  if (cmd === 'owner') {
    if (!flags.clear) throw new Error('owner <name> --clear');
    save((q) => { const e = need(q, name); e.owner = null; stamp(e); });
    return `queue: ${name} — условие словами снято`;
  }
  if (cmd === 'remove') {
    save((q) => {
      const e = need(q, name);
      if (e.state === 'stopped' || e.attempts.length) throw new Error('сначала reset словами владельца');
      delete q.tasks[name];
    });
    return `queue: ${name} удалена`;
  }
  throw new Error('команды: add, list, start, hold, fail, retry, reset, owner, remove, close, skip, digest');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    process.stdout.write(run(process.argv.slice(2)) + '\n');
  } catch (e) {
    process.stderr.write(`queue: ${String(e.message).split('\n')[0]}\n`);
    process.exit(1);
  }
}
