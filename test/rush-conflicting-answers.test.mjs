// Plan conflicting-owner-answers, Task 1: the R2 run of 19.12 — the menu said «Сузить I-2», a chat message said «Оставить I-2 целиком»,
// the driver started the stage with the second. The PreToolUse hook (hooks/gate.mjs → hooks/answers.mjs) must refuse that call.
// Rows have the shape of the real record (lines 948/951/962/969 for R2, 1057/1115 for the agent path), the last row is the call being checked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const GATE = join(dirname(fileURLToPath(import.meta.url)), '..', 'hooks', 'gate.mjs');
const dir = mkdtempSync(join(tmpdir(), 'ks-answers-'));
let n = 0;

const STAGE = 'Sattva rush stage: plan · docs/sattva/x/intent.md\nRead skills/plan/SKILL.md and follow it.';
const Q = 'I-2 обещает: на паузе DataForSEO при найденных обзорах статья пишется по обзорам. Что делаем?';
const NARROW = 'Сузить I-2 (Recommended)';
const KEEP = 'Оставить I-2 целиком';

const use = (id, name, input) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
const result = (id, text, extra = {}) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: text }] }, ...extra });
const chat = (text) => ({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: text } });
const queued = (prompt, kind = 'human') => ({ type: 'attachment', attachment: { type: 'queued_command', prompt, origin: { kind } } });
const report = (last) => ({ type: 'user', message: { role: 'user', content: `Another Claude session sent a message:\n<agent-message from="a1">\n  ## Stage plan\n  \n  ${last}\n</agent-message>` } });
const ask = (id, q = Q) => use(id, 'AskUserQuestion', { questions: [{ question: q, options: [{ label: NARROW }, { label: KEEP }] }] });
const answer = (id, a, q = Q) => result(id, `Your questions have been answered: "${q}"="${a}".`, { toolUseResult: { answers: { [q]: a } } });
const stage = (id = 'tu_stage') => [use(id, 'Agent', { prompt: STAGE }), result(id, 'Async agent launched successfully.'), report('RUSH: question — Q — a / b')];

// run the hook as Claude Code does: JSON on stdin, the record as a file; '' = the call passes
function hook(rows, prompt, { id = 'tu_cur', record = true } = {}) {
  const all = [...rows, use(id, 'Agent', { prompt })];
  const file = join(dir, `t${n++}.jsonl`);
  writeFileSync(file, all.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const input = { hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_use_id: id, tool_input: { prompt }, cwd: dir, ...(record === true ? { transcript_path: file } : record) };
  const r = spawnSync('node', [GATE], { input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, SATTVA_GATES: '' } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null;
}
const withAnswer = (line) => `${STAGE}\n${line}\nSattva feedback: on`;
const line = (a, q = Q) => `Answer: ${q} → ${a}`;

test('R2: two different answers to one question — the stage does not start; verbatim lines pass', () => {
  const menu = [...stage(), ask('tu_ask'), answer('tu_ask', NARROW)];
  const both = [...menu, queued(KEEP)];

  // (а) the menu says NARROW, a reply button sent KEEP, the driver took the second → refused, both answers as they are
  const a = hook(both, withAnswer(`Answer: I-2 обещает предупреждение в лог… Что делаем? → ${KEEP}`));
  assert.equal(a.permissionDecision, 'deny');
  assert.match(a.permissionDecisionReason, /^rush answers: conflict/);
  assert.ok(a.permissionDecisionReason.includes(`«${NARROW}»`) && a.permissionDecisionReason.includes(`«${KEEP}»`));

  // (б) no chat message: a retold line gets the verbatim one; the verbatim one passes (I-5)
  const b = hook(menu, withAnswer(`Answer: I-2 обещает предупреждение в лог… Что делаем? → ${NARROW}`));
  assert.equal(b.permissionDecision, 'deny');
  assert.ok(b.permissionDecisionReason.includes(line(NARROW)));
  assert.equal(hook(menu, withAnswer(line(NARROW))), null);

  // (в) F3: after the refusal the question is asked again; the old chat message does not count any more
  const again = [...both, use('tu_prev', 'Agent', { prompt: withAnswer(line(KEEP)) }), result('tu_prev', 'rush answers: conflict — the human gave different answers'), ask('tu_ask2'), answer('tu_ask2', NARROW)];
  assert.equal(hook(again, withAnswer(line(NARROW))), null);

  // (г) F1: the first stage of a run, after another skill's question and a read of RUSH.md → nothing to check
  const other = [ask('tu_o', 'Другой вопрос?'), answer('tu_o', 'Да', 'Другой вопрос?'), use('tu_r', 'Read', { file_path: 'RUSH.md' }), result('tu_r', 'RUSH: question — <question> — <option 1> / <option 2>')];
  assert.equal(hook(other, STAGE), null);

  // (д) F2: «подожди» in the chat is a second answer; a /sattva: command is not an answer
  const d = hook([...menu, chat('подожди')], withAnswer(line(NARROW)));
  assert.match(d.permissionDecisionReason, /^rush answers: conflict/);
  assert.ok(d.permissionDecisionReason.includes('- chat: «подожди»'));
  assert.equal(hook([...menu, chat('Продолжаем./sattva:start --agent x')], withAnswer(line(NARROW))), null);

  // (е) F4: no record, or a record that cannot be read → the call passes
  assert.equal(hook(menu, withAnswer(line(KEEP)), { record: {} }), null);
  assert.equal(hook(menu, withAnswer(line(KEEP)), { record: { transcript_path: join(dir, 'no-such.jsonl') } }), null);

  // (ж) F5: the agent path — the question goes to the parent, the answer comes back in «…»
  const parent = { type: 'user', message: { role: 'user', content: '<cross-session-message from="local_p" from-name="P">\nsattva:start --agent docs/x/intent.md\n</cross-session-message>' } };
  const said = (text) => ({ type: 'user', message: { role: 'user', content: `<cross-session-message from="local_p">\n${text}\n</cross-session-message>` } });
  const send = { ...use('tu_send', 'SendMessage', { to: 'local_p', message: 'вопрос: Q — a / b' }) };
  const blob = { type: 'api-request-blob', body: JSON.stringify({ to: 'local_p', message: 'вопрос: Q — a / b' }) };
  const base = [parent, ...stage(), send, blob];
  const ask1 = 'Answer: Q — a / b → a';
  const noQuote = hook([...base, said('посмотрю и отвечу позже')], withAnswer(ask1));
  assert.match(noQuote.permissionDecisionReason, /^rush answers: no answer in the human's words/);
  assert.equal(hook([...base, said('Владелец ответил: «a»')], withAnswer(ask1)), null);
  const second = hook([...base, said('Владелец ответил: «a»'), queued('<cross-session-message from="local_p">\nНе так: «b»\n</cross-session-message>', 'peer')], withAnswer(ask1));
  assert.match(second.permissionDecisionReason, /^rush answers: conflict/);
  assert.ok(second.permissionDecisionReason.includes('- parent: «a»') && second.permissionDecisionReason.includes('- parent: «b»'));
});

// запрет про права: ответ цепочке agent — только словами человека, и от родителя из данных приложения (intent 2026-12-21-child-knows-orchestrator, I-8)
test('agent run started by an app event: the parent known from the app counts when it was asked; another session does not', () => {
  const event = { type: 'user', message: { role: 'user', content: '<side-sessions-event>\nsattva:start --agent docs/x/intent.md\n</side-sessions-event>' } };
  const said = (from, text) => ({ type: 'user', message: { role: 'user', content: `<cross-session-message from="${from}">\n${text}\n</cross-session-message>` } });
  const send = use('tu_send', 'mcp__ccd_session_mgmt__send_message', { sessionId: 'local_p', message: 'вопрос: Q — a / b' });
  const base = [event, ...stage(), send];
  const ask1 = 'Answer: Q — a / b → a';
  assert.equal(hook([...base, said('local_p', 'Владелец ответил: «a»')], withAnswer(ask1)), null);
  // dangerous: a session the question was not sent to cannot answer for the human
  const other = hook([...base, said('local_x', 'Владелец ответил: «a»')], withAnswer(ask1));
  assert.match(other.permissionDecisionReason, /^rush answers: no answer in the human's words/);
});

// дефект verify 2026-12-21 (sweep, review 1): вопрос не стартовой сессии не считался вопросом, а её цитата считалась ответом (intent 2026-12-21-child-knows-orchestrator, I-10)
test('agent run: the question and the answer belong to the session the question was sent to, not to the start parent', () => {
  const start = { type: 'user', message: { role: 'user', content: '<cross-session-message from="local_p" from-name="P">\nsattva:start --agent docs/x/intent.md\n</cross-session-message>' } };
  const said = (from, text) => ({ type: 'user', message: { role: 'user', content: `<cross-session-message from="${from}">\n${text}\n</cross-session-message>` } });
  const send = use('tu_send', 'SendMessage', { to: 'local_x', message: 'вопрос: Q — a / b' });
  const base = [start, ...stage(), send];
  const ask1 = 'Answer: Q — a / b → a';
  const wrongQ = hook([...base, said('local_x', 'Владелец ответил: «a»')], withAnswer('Answer: другой вопрос → a'));
  assert.equal(wrongQ.permissionDecision, 'deny');
  assert.match(wrongQ.permissionDecisionReason, /^rush answers: put exactly these lines/);
  assert.ok(wrongQ.permissionDecisionReason.includes(ask1));
  assert.equal(hook([...base, said('local_x', 'Владелец ответил: «a»')], withAnswer(ask1)), null);
  // dangerous: the start parent was not asked — its quote is not the human's answer
  const notAsked = hook([...base, said('local_p', 'Владелец ответил: «a»')], withAnswer(ask1));
  assert.match(notAsked.permissionDecisionReason, /^rush answers: no answer in the human's words/);
});
