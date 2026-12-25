// original Sattva file (MIT)
// Sattva · rush — does this plan run in rush (or agent) mode, may an intent start agent mode, and the closing line of a rush chain.
// CLI:  rush.mjs pace <plan.md>      → `pace: rush` | `pace: agent` | `pace: normal — <why>` | `pace: unavailable — <why>`
//       rush.mjs agent <intent.md>   → `agent: ready` | `agent: refused — <why>` | `agent: unavailable — <why>`
//       rush.mjs summary <plan.md>   → `rush: <verdict> · с одобрения <H>ч <M>мин (<sha7>) · прогонов verify <n>`
// Errors: `rush: <message>` on stderr, exit 1. Git runs from the repository root, the plan path is made root-relative.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const COLLECT = join(HERE, '..', '..', 'verify', 'scripts', 'collect.mjs');

function ctx(plan, cwd = process.cwd()) {
  const abs = resolve(cwd, plan);
  if (!existsSync(abs)) throw new Error(`no plan: ${abs}`);
  const r = spawnSync('git', ['-C', dirname(abs), 'rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`not a git repository: ${dirname(abs)}`);
  const root = r.stdout.trim();
  const rel = relative(root, abs).replace(/\\/g, '/');
  const git = (...args) => {
    const g = spawnSync('git', ['-C', root, '-c', 'core.quotePath=false', ...args], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } });
    if (g.status !== 0) throw new Error(`git ${args[0]}: ${(g.stderr || '').trim()}`);
    return g.stdout;
  };
  return { abs, root, rel, git };
}

// the header = the lines before `## Original Request` (plan) or `## Original goal` (intent)
const header = (text, end = '## Original Request') => text.replace(/\r\n/g, '\n').split(`\n${end}`)[0].split('\n');
const paceOf = (text, end) => (header(text, end).map((l) => l.trim()).find((l) => /^Pace:\s*\S/.test(l)) || '').replace(/^Pace:\s*/, '');
const hasPace = (text) => ['rush', 'agent'].includes(paceOf(text));
const status = (text, end) => (header(text, end).join('\n').match(/Status:\s*([\w-]+)/) || [])[1];
const depthOff = (env) => {
  const depth = env.CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH;
  return depth !== undefined && /^-?\d+$/.test(depth.trim()) && Number(depth) < 2 ? `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=${depth.trim()}` : null;
};

// the file's own commits, oldest first, each with the name the file had there. --follow goes through a move of the task
// folder (R), but also through a copy (C: a new file that looks like a neighbour's) — so the walk ends where this file appears
function versions(c) {
  const out = [];
  let path = c.rel;
  for (const b of c.git('log', '--follow', '--name-status', '--format=%x00%H', '--', c.rel).split('\0').filter((x) => x.trim())) {
    const [sha, entry = ''] = b.split('\n').filter(Boolean);
    const [kind, from] = entry.split('\t');
    if (kind === 'D') break; // deleted in git, left in the working tree
    out.unshift({ sha, path });
    if (/^[AC]/.test(kind)) break;
    if (/^R/.test(kind)) path = from;
  }
  return out;
}
const at = (c, v) => c.git('show', `${v.sha}:${v.path}`);

// the approval (accept) commit: the oldest commit of the file whose header Status is not draft; later = the commits after it
function approval(c, end) {
  const all = versions(c);
  for (const [i, v] of all.entries()) {
    const text = at(c, v);
    const s = status(text, end);
    if (s && s !== 'draft') return { sha: v.sha, text, later: all.slice(i + 1) };
  }
  return null;
}

// what the human signs: the whole intent but its two journals, which later stages append to; of the header — Goal check
const sections = (text) => text.replace(/\r\n/g, '\n').split(/\n(?=## )/);
const signedPart = (text) => {
  const [head, ...rest] = sections(text);
  return [...head.split('\n').filter((l) => /^Goal check:/.test(l)), ...rest.filter((s) => !/^## (Open questions|Decisions log)\b/.test(s))]
    .map((s) => s.trimEnd()).join('\n');
};
const accepts = (text) => sections(text).filter((s) => /^## Decisions log\b/.test(s)).join('\n').match(/^- \d{4}-\d{2}-\d{2} accept: «.+»/gm)?.length ?? 0;

export function pace(plan, { cwd, env = process.env } = {}) {
  const c = ctx(plan, cwd);
  const now = readFileSync(c.abs, 'utf8');
  if (status(now) === 'abandoned') return 'pace: normal — abandoned';
  if (!hasPace(now)) return 'pace: normal — no Pace line';
  const a = approval(c);
  if (!a) return 'pace: normal — not approved in git';
  if (!hasPace(a.text)) return 'pace: normal — added after approval';
  const off = depthOff(env);
  if (off) return `pace: unavailable — ${off}`;
  return `pace: ${paceOf(now)}`;
}

// may this intent start agent mode: `Pace: agent` and the human's verbatim accept in the first accepted commit, and the text
// is still the signed one. Signing again = a later accepted commit with one more accept line; the newest signature counts
export function agent(intent, { cwd, env = process.env } = {}) {
  const END = '## Original goal';
  const c = ctx(intent, cwd);
  const now = readFileSync(c.abs, 'utf8');
  if (paceOf(now, END) !== 'agent') return 'agent: refused — no Pace: agent line';
  if (status(now, END) !== 'accepted') return 'agent: refused — not accepted';
  const a = approval(c, END);
  if (!a) return 'agent: refused — not accepted in git';
  if (paceOf(a.text, END) !== 'agent') return 'agent: refused — added after accept';
  let n = accepts(a.text);
  if (!n) return 'agent: refused — no verbatim accept';
  let signed = a.text;
  for (const v of a.later) {
    const text = at(c, v);
    if (accepts(text) > n && status(text, END) === 'accepted') { n = accepts(text); signed = text; }
  }
  if (paceOf(signed, END) !== 'agent') return 'agent: refused — added after accept';
  if (signedPart(signed) !== signedPart(now)) return 'agent: refused — changed after accept';
  const off = depthOff(env);
  if (off) return `agent: unavailable — ${off}`;
  const planAbs = join(dirname(c.abs), 'plan.md');
  if (existsSync(planAbs)) {
    const p = readFileSync(planAbs, 'utf8');
    if (status(p) === 'abandoned') return 'agent: refused — plan abandoned';
    const pp = paceOf(p);
    if (pp && pp !== 'agent') return `agent: refused — plan Pace: ${pp}`;
  }
  return 'agent: ready';
}

export function summary(plan, { cwd } = {}) {
  const c = ctx(plan, cwd);
  const a = approval(c);
  if (!a) throw new Error('not approved in git');
  const vrel = `${dirname(c.rel)}/verify.md`.replace(/^\.\//, '');
  const vabs = join(c.root, vrel);
  const vlast = c.git('log', '-1', '--format=%ct', '--', vrel).trim();
  const verdict = existsSync(vabs) ? (readFileSync(vabs, 'utf8').match(/Verdict:\s*(PASS-UNPROVEN|PASS|FAIL)/) || [])[1] || 'no verdict' : 'no verdict';
  const end = Number(vlast || c.git('log', '-1', '--format=%ct', 'HEAD').trim());
  const mins = Math.max(0, Math.floor((end - Number(c.git('log', '-1', '--format=%ct', a.sha).trim())) / 60));
  let n = 0;
  if (vlast) {
    const h = spawnSync(process.execPath, [COLLECT, c.rel, '--history'], { cwd: c.root, encoding: 'utf8' });
    n = Number(((h.stdout || '').match(/^history: (\d+) runs/m) || [])[1] || 0);
  }
  return `rush: ${verdict} · с одобрения ${Math.floor(mins / 60)}ч ${mins % 60}мин (${a.sha.slice(0, 7)}) · прогонов verify ${n}`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, plan] = process.argv.slice(2);
  try {
    if (!plan || !['pace', 'agent', 'summary'].includes(cmd)) throw new Error('usage: node rush.mjs pace <plan.md> | agent <intent.md> | summary <plan.md>');
    console.log(cmd === 'pace' ? pace(plan) : cmd === 'agent' ? agent(plan) : summary(plan));
  } catch (e) { console.error(`rush: ${e.message}`); process.exit(1); }
}
