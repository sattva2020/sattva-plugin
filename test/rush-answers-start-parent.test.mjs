// Дефект verify 2026-12-21 (sweep, review 1), запрет про права (intent 2026-12-21-child-knows-orchestrator, I-10, I-12): цепочка agent, чей
// родитель известен только из стартового сообщения и у которой нет инструмента send_message (CLI: вопрос печатается в чат), не посылает
// `вопрос:` — ответ родителя тогда считается ответом по стартовому родителю; когда вопрос кому-то послан, считается только его адресат.
// Строки записи — как в test/rush-conflicting-answers.test.mjs; последняя строка — проверяемый вызов.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const GATE = join(dirname(fileURLToPath(import.meta.url)), '..', 'hooks', 'gate.mjs');
const dir = mkdtempSync(join(tmpdir(), 'ks-answers-start-'));
let n = 0;

const STAGE = 'Sattva rush stage: plan · docs/sattva/x/intent.md\nRead skills/plan/SKILL.md and follow it.';
const use = (id, name, input) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
const result = (id, text) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: text }] } });
const report = (last) => ({ type: 'user', message: { role: 'user', content: `Another Claude session sent a message:\n<agent-message from="a1">\n  ## Stage plan\n  \n  ${last}\n</agent-message>` } });
const stage = [use('tu_stage', 'Agent', { prompt: STAGE }), result('tu_stage', 'Async agent launched successfully.'), report('RUSH: question — Q — a / b')];
const said = (from, text) => ({ type: 'user', message: { role: 'user', content: `<cross-session-message from="${from}">\n${text}\n</cross-session-message>` } });
const start = said('local_p', 'sattva:start --agent docs/x/intent.md');

function hook(rows, prompt) {
  const all = [...rows, use('tu_cur', 'Agent', { prompt })];
  const file = join(dir, `t${n++}.jsonl`);
  writeFileSync(file, all.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const input = { hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_use_id: 'tu_cur', tool_input: { prompt }, cwd: dir, transcript_path: file };
  const r = spawnSync('node', [GATE], { input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, SATTVA_GATES: '' } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null;
}
const withAnswer = (line) => `${STAGE}\n${line}\nSattva feedback: on`;
const ask1 = 'Answer: Q — a / b → a';

test('start parent answers when no question was sent to anyone (the CLI path); a quote of another session never counts', () => {
  // the question was printed in the chat, the start parent's quote is the human's answer (it was the case before Task 7)
  assert.equal(hook([start, ...stage, said('local_p', 'Владелец ответил: «a»')], withAnswer(ask1)), null);
  // a session that is not the start parent cannot answer for the human
  const other = hook([start, ...stage, said('local_x', 'Владелец ответил: «a»')], withAnswer(ask1));
  assert.match(other.permissionDecisionReason, /^rush answers: no answer in the human's words/);
  // dangerous: the question went to local_x — the start parent's quote does not count, the answer of local_x does
  const send = use('tu_send', 'SendMessage', { to: 'local_x', message: 'вопрос: Q — a / b' });
  const notAsked = hook([start, ...stage, send, said('local_p', 'Владелец ответил: «a»')], withAnswer(ask1));
  assert.match(notAsked.permissionDecisionReason, /^rush answers: no answer in the human's words/);
  assert.equal(hook([start, ...stage, send, said('local_x', 'Владелец ответил: «a»')], withAnswer(ask1)), null);
  // dangerous: after a conflict refusal the answers window starts later than the question, but the question still went to local_x
  const refused = [use('tu_prev', 'Agent', { prompt: withAnswer('Answer: Q → b') }), result('tu_prev', 'rush answers: conflict — the human gave different answers')];
  const afterConflict = [start, ...stage, send, said('local_x', 'Владелец ответил: «a»'), said('local_x', 'Нет: «b»'), ...refused];
  const late = hook([...afterConflict, said('local_p', 'Владелец ответил: «b»')], withAnswer('Answer: Q → b'));
  assert.match(late.permissionDecisionReason, /^rush answers: no answer in the human's words/);
  assert.equal(hook([...afterConflict, said('local_x', 'Владелец ответил: «b»')], withAnswer('Answer: Q → b')), null);
  // no start message, no question sent: nobody is a sender
  const none = hook([...stage, said('local_p', 'Владелец ответил: «a»')], withAnswer(ask1));
  assert.match(none.permissionDecisionReason, /^rush answers: no answer in the human's words/);
});
