// original Sattva file (MIT)
// Sattva · answer — the last answer of a subagent, read from its journal, not from the notification (which is often empty).
// CLI:  answer.mjs print <agent> [--session <id>]
//       answer.mjs fill <verify.md> <name>=<agent> [<name>=<agent> …] [--session <id>]
//       answer.mjs refs <verify.md>
// <agent> is an agent id (agentId: of the Agent result) or `type:<agentType>` (the newest journal of that type in this
// project, e.g. type:sattva:verifier). print: the answer as it is. fill: replaces the line `<!--answer:<name>-->` of the file
// with the answer (lines `# `/`## ` become `### `, every other byte is kept) and adds `<name> source: journal <id>` at the end
// of `## Checks`. refs: checks the `file:line` places of the `## Report` rows against the repository (cwd) and names the rows to open.
// The journal: <config>/projects/<project>/<session>/subagents/[workflows/<wf>/]agent-<id>.jsonl, next to it agent-<id>.meta.json.
// <config> = $CLAUDE_CONFIG_DIR or ~/.claude; <project> = the cwd with every character outside [A-Za-z0-9] replaced by `-`.
// Exit: 0 always, also for "not found" (verify goes on); 2 for wrong arguments. Reads files only; git is not called.
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseRows } from './collect.mjs';

const configDir = () => process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
const projectName = (cwd) => cwd.replace(/[^A-Za-z0-9]/g, '-');
const dirs = (d) => { try { return readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return []; } };
const files = (d) => { try { return readdirSync(d); } catch { return []; } };

// every subagents folder of one project (or of all projects), the nested workflows/<wf> ones included
function subagentDirs(project, session) {
  const root = join(configDir(), 'projects');
  const out = [];
  for (const p of project ? [project] : dirs(root)) {
    for (const s of session ? [session] : dirs(join(root, p))) {
      const sub = join(root, p, s, 'subagents');
      out.push(sub, ...dirs(join(sub, 'workflows')).map((w) => join(sub, 'workflows', w)));
    }
  }
  return out;
}

// → { path, id } | null
export function findJournal(address, { cwd = process.cwd(), session } = {}) {
  if (session && !/^[A-Za-z0-9-]{8,64}$/.test(session)) return null;
  if (address.startsWith('type:')) {
    const type = address.slice(5);
    let best = null;
    for (const d of subagentDirs(projectName(cwd), session)) {
      for (const f of files(d).filter((n) => /^agent-.+\.meta\.json$/.test(n))) {
        let meta;
        try { meta = JSON.parse(readFileSync(join(d, f), 'utf8')); } catch { continue; }
        if (meta.agentType !== type) continue;
        const path = join(d, f.replace(/\.meta\.json$/, '.jsonl'));
        if (!existsSync(path)) continue;
        const m = statSync(path).mtimeMs;
        if (!best || m > best.m) best = { path, id: f.slice(6, -10), m };
      }
    }
    return best && { path: best.path, id: best.id };
  }
  for (const d of subagentDirs(null, session)) {
    const path = join(d, `agent-${address}.jsonl`);
    if (existsSync(path)) return { path, id: address };
  }
  return null;
}

const isToolResult = (content) => Array.isArray(content) && content.some((b) => b.type === 'tool_result');
// The answer of an agent that ended its turn: the message of the last SubagentHandback call of its last turn (Claude Code
// takes the answer by that tool), or, without one, the text blocks of the last group of `assistant` lines with one message.id.
// → { text } | { why }
export function finalAnswer(journalPath) {
  let raw;
  try { raw = readFileSync(journalPath, 'utf8'); } catch { return { why: 'no journal' }; }
  const msgs = [];
  let turn = 0; // where the last turn starts in msgs
  for (const l of raw.split('\n')) {
    if (!l.trim()) continue;
    let o;
    try { o = JSON.parse(l); } catch { continue; }
    if (o.type === 'assistant' && o.message) msgs.push(o);
    // a new request (not a tool's result) starts a new turn: a resumed agent answers again
    else if (o.type === 'user' && o.message && !isToolResult(o.message.content)) turn = msgs.length;
  }
  if (!msgs.length) return { why: 'no final answer (no reply)' };
  const id = msgs.at(-1).message.id;
  const group = msgs.filter((m) => m.message.id === id);
  const blocks = group.flatMap((m) => (Array.isArray(m.message.content) ? m.message.content : []));
  const stop = group.map((m) => m.message.stop_reason).filter(Boolean).at(-1) || 'no stop_reason';
  if (group.some((m) => m.isApiErrorMessage)) return { why: 'api error' };
  const handed = msgs.slice(turn).flatMap((m) => (Array.isArray(m.message.content) ? m.message.content : []))
    .filter((b) => b.type === 'tool_use' && b.name === 'SubagentHandback').map((b) => b.input?.message)
    .filter((t) => typeof t === 'string' && t.trim()).at(-1);
  if (handed) return { text: handed };
  const text = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
  if (blocks.some((b) => b.type === 'tool_use')) return { why: 'no final answer (tool_use)' };
  if (!text.trim() || stop !== 'end_turn') return { why: `no final answer (${stop})` };
  return { text };
}

function resolveAnswer(address, opts) {
  if (!address.startsWith('type:') && !/^[A-Za-z0-9]{8,40}$/.test(address)) return { why: 'bad agent id' };
  const j = findJournal(address, opts);
  if (!j) return { why: 'no journal' };
  const a = finalAnswer(j.path);
  return a.text === undefined ? a : { ...a, id: j.id };
}

const demote = (t) => t.replace(/^#{1,2} /gm, '### ');
// the line goes to the end of `## Checks` (the section is made when the file has none)
function addCheck(text, line) {
  const ls = text.split('\n');
  const at = ls.findIndex((l) => /^## Checks\s*$/.test(l));
  if (at < 0) return `${text.replace(/\s+$/, '')}\n\n## Checks\n${line}\n`;
  let end = ls.findIndex((l, i) => i > at && /^## /.test(l));
  if (end < 0) end = ls.length;
  while (end - 1 > at && !ls[end - 1].trim()) end--;
  ls.splice(end, 0, line);
  return ls.join('\n');
}

export function fill(file, pairs, opts) {
  let text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const report = [];
  for (const [name, address] of pairs) {
    const marker = `<!--answer:${name}-->`;
    if (!text.includes(marker)) { report.push(`answer: ${name} — no marker`); continue; }
    const a = resolveAnswer(address, opts);
    if (a.text === undefined) {
      report.push(`answer: ${name} — not found (${a.why}) — keep the marker, retype the answer from the agent's reply and write "${name} source: retyped" into ## Checks`);
      continue;
    }
    const body = demote(a.text).replace(/\s+$/, '');
    text = text.replace(marker, () => body);
    text = addCheck(text, `${name} source: journal ${a.id}`);
    report.push(`answer: ${name} ← agent-${a.id} (${Buffer.byteLength(body)} bytes)`);
  }
  writeFileSync(file, text.replace(/\s+$/, '') + '\n');
  return report;
}

// `path:line` places of a report row; 127.0.0.1:8080 and localhost:3000 are not places
const PLACE = /([\w@./-]+\.[A-Za-z0-9]+):(\d+)(?:-\d+)?/g;
export function refs(verifyFile, cwd = process.cwd()) {
  const text = readFileSync(verifyFile, 'utf8').replace(/\r\n/g, '\n');
  const at = text.indexOf('\n## Report');
  const body = at < 0 ? '' : text.slice(at + 1).split(/\n## /)[0];
  const lineCount = new Map();
  const problems = [];
  let places = 0;
  const open = [];
  for (const r of parseRows(body)) {
    const bad = [];
    for (const m of r.evidence.matchAll(PLACE)) {
      const [, file, num] = m;
      const n = Number(num);
      if (/^[\d.]+$/.test(file.replace(/\.[A-Za-z0-9]+$/, ''))) continue; // 127.0.0.1:8080 is an address
      places++;
      const full = resolve(cwd, file);
      const rel = relative(cwd, full);
      let why = null;
      if (rel.startsWith('..') || isAbsolute(rel)) why = 'outside repo';
      else if (!existsSync(full) || !statSync(full).isFile()) why = 'file missing';
      else {
        if (!lineCount.has(full)) lineCount.set(full, readFileSync(full, 'utf8').split('\n').length - (/\n$/.test(readFileSync(full, 'utf8')) ? 1 : 0));
        if (n > lineCount.get(full)) why = `line ${n} > ${lineCount.get(full)}`;
      }
      if (why) bad.push(`unresolved: ${r.id} — ${r.status} — ${m[0]} — ${why}`);
    }
    problems.push(...bad);
    if (r.status === 'wrong' || (r.status === 'ok' && bad.length)) open.push(r.id);
  }
  return [`refs: ${places} places, ${problems.length} unresolved`, ...problems, `open: ${open.length ? open.join(', ') : 'none'}`];
}

function main(argv) {
  const args = [];
  let session;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--session') session = argv[++i]; else args.push(argv[i]);
  }
  const [mode, a, ...rest] = args;
  const usage = () => { process.stderr.write('usage: answer.mjs print <agent> | fill <file> <name>=<agent>… | refs <verify.md>   (add --session <id>)\n'); return 2; };
  if (mode === 'print' && a && !rest.length) {
    const r = resolveAnswer(a, { session });
    console.log(r.text === undefined ? `not found (${r.why})` : r.text);
    return 0;
  }
  if (mode === 'fill' && a && rest.length && rest.every((p) => /^[a-z][\w-]*=./.test(p))) {
    if (!existsSync(a)) { console.log(`error: ${a} not found`); return 0; }
    console.log(fill(a, rest.map((p) => [p.slice(0, p.indexOf('=')), p.slice(p.indexOf('=') + 1)]), { session }).join('\n'));
    return 0;
  }
  if (mode === 'refs' && a && !rest.length) {
    if (!existsSync(a)) { console.log(`error: ${a} not found`); return 0; }
    console.log(refs(a).join('\n'));
    return 0;
  }
  return usage();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
