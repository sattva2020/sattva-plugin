#!/usr/bin/env node
// Sattva · sessions — the script of the orchestrator's handoff (ORCHESTRATOR.md § 8): may the role be passed now, and the
// summary the new orchestrator reads first. Nothing leaves the machine; no text of the children's messages is kept.
// CLI (one line on stdout; an error is `handoff: <why>` on stderr and code 1):
//   handoff.mjs check [--cwd <dir>]                     → `handoff: ready` | `handoff: not now — <why>`
//   handoff.mjs summary --self <id> --sessions <file>   → writes <common git folder>/sattva-handoff/<UTC time>.md, prints it
//   handoff.mjs fill <path>   (the four sections of the agent on stdin) → prints the path
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { readLock, stale } from '../../verify/scripts/test-lock.mjs';
import { clip, commonDir, list, queueFile } from './queue.mjs';
import { git, norm, readSent, rootsOf } from './triage.mjs';

const QUEUE = 'Очередь';
const LIVE = 'Живые дочерние';
const AGENT = ['Незавершённые стадии', 'Вопросы владельцу', 'Отложенные merge и push', 'Журнал'];
const HEADERS = [QUEUE, LIVE, ...AGENT];
const EMPTY = '- (заполнить)';

// Busy while the main folder is in a merge or a test run holds the lock of this machine (intent I-14).
export function check(cwd) {
  const trees = git(cwd, 'worktree', 'list', '--porcelain');
  const main = /^worktree (.+)$/m.exec(trees.out)?.[1];
  if (trees.code !== 0 || !main) throw new Error(trees.err.split('\n')[0] || 'not a git repository');
  if (git(main, 'rev-parse', '-q', '--verify', 'MERGE_HEAD').code === 0) return 'handoff: not now — merge in progress';
  const lock = readLock();
  if (lock && !stale(lock)) return `handoff: not now — tests running (pid ${lock.pid ?? '?'})`;
  return 'handoff: ready';
}

// The sessions under one of the roots, the roots themselves left out (triage.mjs adopt).
function familyOf(sessions, roots) {
  const byId = new Map(sessions.map((s) => [s.sessionId, s]));
  const tops = new Set(roots);
  const under = (s) => {
    let d = 0;
    for (let p = s.parentSessionId; !tops.has(p); p = byId.get(p)?.parentSessionId) if (!p || !byId.has(p) || ++d > sessions.length) return false;
    return true;
  };
  return sessions.filter((s) => !tops.has(s.sessionId) && !s.isArchived && under(s));
}

const folderOf = (common) => join(common, 'sattva-handoff');

export function summary(cwd, self, sessionsFile, now = new Date()) {
  if (!self || !sessionsFile) throw new Error('summary needs --self <id> --sessions <file>');
  const sessions = JSON.parse(readFileSync(sessionsFile, 'utf8'));
  if (!Array.isArray(sessions)) throw new Error('the sessions file is not a list');
  const common = commonDir(cwd);
  const views = Object.values(list(cwd)).filter(Array.isArray).flat(); // an unreadable queue stops here: nothing is lost silently
  const tasks = views.length ? JSON.parse(readFileSync(queueFile(common), 'utf8')).tasks : {};
  const queued = views.map((v) => {
    const e = tasks[v.name] ?? {};
    return `- ${v.name} · ${e.state ?? '—'} · session ${e.session ?? '—'} · branch ${e.branch ?? '—'} · ${clip(v.why) || '—'}`;
  });
  const live = familyOf(sessions, rootsOf(readSent(cwd), self))
    .map((s) => `- ${s.sessionId} · ${clip(s.title) || '—'} · ${clip(s.state) || 'unknown'} · branch ${clip(s.branch) || '—'}`);
  const body = [
    `# Sattva orchestrator handoff from ${self} · ${now.toISOString()}`,
    ...[[QUEUE, queued], [LIVE, live], ...AGENT.map((h) => [h, [EMPTY]])].flatMap(([h, lines]) => ['', `## ${h}`, ...(lines.length ? lines : ['- нет'])]),
  ].join('\n') + '\n';
  const stamp = now.toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
  mkdirSync(folderOf(common), { recursive: true });
  const file = join(folderOf(common), `${stamp}.md`);
  writeFileSync(file, body);
  return file;
}

// [head, { title, lines }, …]: only the six known headers split, so a `## ` inside a section stays part of it
function parts(text) {
  const out = [{ title: null, lines: [] }];
  for (const line of text.replace(/\r/g, '').split('\n')) {
    const title = HEADERS.find((h) => line.trimEnd() === `## ${h}`);
    if (title) out.push({ title, lines: [] });
    else out.at(-1).lines.push(line);
  }
  return out;
}

export function fill(cwd, path, input) {
  const file = resolve(cwd, path ?? '');
  const isFile = () => { try { return lstatSync(file).isFile(); } catch { return false; } };
  if (!path || norm(dirname(file)) !== norm(folderOf(commonDir(cwd))) || !isFile()) throw new Error('fill takes a summary file of the sattva-handoff folder');
  const given = new Map(parts(input).map((p) => [p.title, p.lines.join('\n').trim()]));
  for (const h of AGENT) if (!given.get(h) || given.get(h).includes(EMPTY)) throw new Error(`section «${h}» is missing, empty or still «${EMPTY}»`);
  const old = parts(readFileSync(file, 'utf8'));
  for (const h of AGENT) if (!old.some((p) => p.title === h)) throw new Error(`the file has no section «${h}»`);
  const next = old.map((p) => (p.title === null ? p.lines : [`## ${p.title}`, ...(AGENT.includes(p.title) ? [given.get(p.title), ''] : p.lines)]).join('\n'));
  writeFileSync(file, next.join('\n').trimEnd() + '\n');
  return file;
}

function main(argv) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { cwd: { type: 'string' }, self: { type: 'string' }, sessions: { type: 'string' } } });
  const [cmd, path] = positionals;
  const cwd = values.cwd ?? process.cwd();
  if (cmd === 'check') return check(cwd);
  if (cmd === 'summary') return summary(cwd, values.self, values.sessions);
  if (cmd === 'fill' && path) return fill(cwd, path, readFileSync(0, 'utf8'));
  throw new Error('usage: handoff.mjs check [--cwd <dir>] | summary --self <id> --sessions <file> | fill <path>');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    process.stdout.write(main(process.argv.slice(2)) + '\n');
  } catch (e) {
    process.stderr.write(`handoff: ${String(e.message).split('\n')[0]}\n`);
    process.exit(1);
  }
}
