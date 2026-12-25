// Sattva · rush answers: before a rush stage starts, its `Answer:` lines are checked against the session record — the human's
// answer to the question, character for character — and a question answered twice and differently starts no stage
// (plan docs/sattva/2026-12-19-conflicting-owner-answers/plan.md, § Design). gate.mjs calls it on PreToolUse Agent|Task.
import { readFileSync } from 'node:fs';

const STAGE = /^\s*Sattva rush stage:/;
const MARK = 'rush answers:';
const flat = (s) => String(s).replace(/\r?\n/g, ' ');
const norm = (s) => String(s).replace(/\r\n/g, '\n').trim().replace(/ \(Recommended\)$/, '').trim();
const isAgent = (name) => name === 'Agent' || name === 'Task';

// The session record (JSONL) as parsed rows; no path or a file that cannot be read → null; a torn line is skipped.
export function readRows(path) {
  if (!path) return null;
  let raw;
  try { raw = readFileSync(path, 'utf8'); } catch { return null; }
  const rows = [];
  for (const l of raw.split('\n')) {
    if (!l.trim()) continue;
    try { rows.push(JSON.parse(l)); } catch { /* a torn line */ }
  }
  return rows;
}

const textOfBlock = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => (typeof x === 'string' ? x : x?.text ?? '')).join('\n') : '');
const blocks = (row) => (Array.isArray(row?.message?.content) ? row.message.content : []);
// what a row says: a user row — its text and tool results; a queued_command attachment — its prompt. Other types say nothing:
// api-request-blob and the like copy rows that are already there, and would count one question or answer twice.
function textOf(row) {
  if (row?.type === 'attachment') return row.attachment?.type === 'queued_command' && typeof row.attachment.prompt === 'string' ? row.attachment.prompt : '';
  if (row?.type !== 'user') return '';
  const c = row.message?.content;
  if (typeof c === 'string') return c;
  return blocks(row).map((b) => (b?.type === 'tool_result' ? textOfBlock(b.content) : b?.type === 'text' ? b.text : '')).join('\n');
}
const kindOf = (row) => (row?.type === 'attachment' ? row.attachment?.origin?.kind : row?.origin?.kind);
const results = (row) => (row?.type === 'user' ? blocks(row).filter((b) => b?.type === 'tool_result') : []);
const uses = (row) => (row?.type === 'assistant' ? blocks(row).filter((b) => b?.type === 'tool_use') : []);
const lastRush = (text) => String(text).split('\n').map((l) => l.trim()).filter((l) => l.startsWith('RUSH:')).pop();

// top-level «…» quotes of a text; a nested «…» inside one belongs to it
function quotes(text) {
  const out = [];
  let depth = 0, start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '«') { if (depth++ === 0) start = i + 1; }
    else if (text[i] === '»' && depth > 0 && --depth === 0) out.push(text.slice(start, i));
  }
  return out;
}

// the sender of the last <cross-session-message> that carried `sattva:start --agent` (the parent of the start): the sender of the answer only
// when no `вопрос:` went to any session — the question was then printed in this chat (a run with no send_message tool), see askedTo in checkAnswers
function parentOf(rows) {
  let from = null;
  for (const r of rows) {
    const t = textOf(r);
    if (!t.includes('sattva:start --agent')) continue;
    const m = [...t.matchAll(/<cross-session-message from="([^"]*)"/g)].pop();
    if (m) from = m[1];
  }
  return from;
}

// the body of a message from `parent` in a row's text, or null
function fromParent(text, parent) {
  const open = `<cross-session-message from="${parent}"`;
  const i = text.lastIndexOf(open);
  if (i < 0) return null;
  let body = text.slice(text.indexOf('>', i) + 1);
  for (const end of ['</cross-session-message>', '<artifact-content-authored-by-others']) { const k = body.indexOf(end); if (k >= 0) body = body.slice(0, k); }
  return body;
}

// The open question window: the rows after the report `RUSH: question` of the last stage that started, after the last refusal
// `conflict`; null when there is none. A call without a result is the call being checked (its tool_use is in the record
// already); a call whose result is a refusal of this hook did not start anything.
function windowOf(rows, currentId) {
  const done = new Map(); // tool_use_id → row index of its result
  const resText = new Map();
  rows.forEach((r, i) => { for (const b of results(r)) { done.set(b.tool_use_id, i); resText.set(b.tool_use_id, textOfBlock(b.content)); } });
  let launch = null;
  rows.forEach((r, i) => {
    for (const b of uses(r))
      if (isAgent(b.name) && STAGE.test(String(b.input?.prompt ?? '')) && b.id !== currentId && done.has(b.id) && !String(resText.get(b.id)).includes(MARK)) launch = { i, id: b.id };
  });
  if (!launch) return null;
  let open = null; // row index of the report of the last launch, when it asks
  for (let i = launch.i + 1; i < rows.length; i++) {
    const r = rows[i];
    let line;
    const own = results(r).find((b) => b.tool_use_id === launch.id);
    if (own) line = lastRush(textOfBlock(own.content));
    const t = textOf(r);
    if (!line && (t.includes('<agent-message ') || t.includes('<task-notification>'))) line = lastRush(t);
    if (line) open = line.startsWith('RUSH: question') ? i : null;
  }
  if (open === null) return null;
  let from = open + 1;
  for (let i = open + 1; i < rows.length; i++) if (results(rows[i]).some((b) => textOfBlock(b.content).includes(`${MARK} conflict`))) from = i + 1;
  const win = rows.slice(from);
  win.sinceQuestion = rows.slice(open + 1); // the questions are read from here: a conflict refusal moves `from`, not the question
  return win;
}

// null = the call may go on; a text = the refusal that goes back to the driver
export function checkAnswers(rows, prompt, currentId) {
  const promptLines = String(prompt).split('\n').map((l) => l.replace(/\r$/, '')).filter((l) => l.startsWith('Answer: '));
  const win = windowOf(rows, currentId);
  if (!win) return promptLines.length ? `${MARK} no open question — Answer lines come only from the human's answer to a RUSH: question` : null;

  // whom the driver sent a `вопрос:` to: that session is the only sender whose quote «…» counts as the human's answer (verify 2026-12-21,
  // sweep review 1); only when no question was sent to anyone does the parent of the start count (verify 2026-12-21, run 2, review 1)
  const askedTo = new Set();
  for (const r of win.sinceQuestion) for (const b of uses(r)) {
    if (!String(b.input?.message ?? '').startsWith('вопрос:')) continue;
    const to = b.name === 'SendMessage' ? b.input?.to : String(b.name).endsWith('__send_message') ? b.input?.sessionId : null;
    if (typeof to === 'string' && to) askedTo.add(to);
  }
  const parent = parentOf(rows);
  const senders = askedTo.size ? askedTo : new Set(parent ? [parent] : []);
  const questions = [], addQ = (q) => { if (!questions.includes(q)) questions.push(q); }, asked = new Set(), menu = [], messages = [];
  for (const r of win) {
    for (const b of uses(r)) {
      if (b.name === 'AskUserQuestion') { asked.add(b.id); for (const q of b.input?.questions ?? []) if (q?.question) addQ(q.question); }
      else if (b.name === 'SendMessage' || String(b.name).endsWith('__send_message')) {
        const m = String(b.input?.message ?? '');
        if (!m.startsWith('вопрос:')) continue;
        addQ(m.slice('вопрос:'.length).trim()); // the same question asked twice is one question
      }
    }
    for (const b of results(r)) {
      const answers = r.toolUseResult?.answers;
      if (asked.has(b.tool_use_id) && answers && typeof answers === 'object') for (const [q, a] of Object.entries(answers)) menu.push({ q, a: String(a) });
    }
    if (r.isMeta || r.attachment?.isMeta) continue;
    const text = textOf(r);
    if (kindOf(r) === 'human' && !results(r).length) {
      if (text && !text.startsWith('<command-') && !text.includes('/sattva:')) messages.push({ kind: 'chat', text });
    } else if (senders.size && text.includes('<cross-session-message from="')) {
      let q = [];
      for (const sender of senders) {
        const body = fromParent(text, sender);
        q = body === null ? [] : quotes(body);
        if (q.length) break;
      }
      if (q.length) messages.push({ kind: 'parent', text: q.join(' · ') });
    }
  }

  // two different answers to one question
  const choices = menu.map((m) => norm(m.a));
  const texts = messages.map((m) => norm(m.text));
  const conflict = menu.length ? texts.some((t) => !choices.includes(t)) : new Set(texts).size > 1;
  if (conflict)
    return [`${MARK} conflict — the human gave different answers to one question; start no stage, ask again and show every answer as it is:`,
      ...menu.map((m) => `- menu: «${m.a}»`), ...messages.map((m) => `- ${m.kind}: «${m.text}»`), ...questions.map((q) => `- question: «${q}»`)].join('\n');

  // the lines the prompt has to carry
  const expected = menu.length ? menu.map((m) => `Answer: ${flat(m.q)} → ${flat(m.a)}`)
    : messages.length ? [`Answer: ${questions.map(flat).join(' · ')} → ${flat(messages[0].text)}`] : [];
  const same = promptLines.length === expected.length && promptLines.every((l, i) => l === expected[i]);
  // ponytail: a question the record does not hold (none asked in the window) leaves only the answer to check — the line ends with it
  const answerOnly = !menu.length && messages.length && !questions.length && promptLines.length === 1 && promptLines[0].endsWith(` → ${flat(messages[0].text)}`);
  if (same || answerOnly) return null;
  if (!expected.length) return `${MARK} no answer in the human's words since the question — ask again; start no stage`;
  return [`${MARK} put exactly these lines into the stage prompt, as they are, and change nothing else:`, ...expected].join('\n');
}
