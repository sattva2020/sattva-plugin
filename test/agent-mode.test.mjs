// Agent mode contract: the rules of `--agent` / `Pace: agent` live in their own sections of the skill texts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const flat = (s) => s.replace(/\s+/g, ' ');
// the text from the heading line `start` up to the next heading at the same level (or `end` when given)
const section = (p, start, end) => {
  const t = read(p);
  const i = t.indexOf(`\n${start}`);
  assert.ok(i >= 0, `${p}: section ${start}`);
  const rest = t.slice(i + 1 + start.length);
  const j = end ? rest.indexOf(`\n${end}`) : rest.search(/\n## /);
  return flat(start + (j >= 0 ? rest.slice(0, j) : rest));
};
const front = (p) => read(p).split('---')[1];
const has = (s, ...needles) => { for (const n of needles) assert.ok(s.includes(n), `missing: ${n}`); };

const R = 'skills/implement/references/RUSH.md';

test('start: model may invoke it (no disable-model-invocation), --agent route reads RUSH.md § Agent', () => {
  assert.doesNotMatch(front('skills/start/SKILL.md'), /disable-model-invocation:\s*true/);
  assert.match(front('skills/start/SKILL.md'), /--agent/);
  assert.match(front('skills/start/SKILL.md'), /allowed-tools:.*collect\.mjs/);
  assert.match(front('skills/start/SKILL.md'), /allowed-tools:.*mcp__ccd_session_mgmt__send_message/);
  has(section('skills/start/SKILL.md', '## 3. Route'), '`--agent`', 'RUSH.md', '<папка>/intent.md', '§ Agent');
});

test('RUSH.md first paragraph lets /sattva:start --agent in; § When names it', () => {
  const top = flat(read(R).split('\n## ')[0]);
  has(top, '/sattva:start --agent', '§ Agent decides', 'Pace: agent');
  has(section(R, '## When'), '/sattva:start --agent');
});

test('RUSH.md § Agent: entry, parent, stage choice, re-check, repeat, questions, three reports, stop tail', () => {
  const a = section(R, '## Agent');
  has(a, 'rush.mjs" agent', 'rush.mjs" pace', 'стоп', 'agent: уже идёт', 'mcp__ccd_session_mgmt__send_message', 'ceiling:',
    'rules menu:', 'печатаются в этом чате', '«…»', 'нужен ответ словами человека', 'agent: остановлен на plan',
    'Продолжить: /sattva:start --agent', 'exactly two kinds', 'Verdict: …', 'rush.mjs summary',
    'agent: уже готово');
  assert.match(a, /`agent: refused — plan …` → `Rush остановлен на plan: режим снят/);
  assert.match(a, /Before every stage.*before Approve `rush\.mjs" agent.*after Approve `rush\.mjs" pace/);
  assert.match(a, /never edits a file/);
  assert.match(a, /no retry/);
});

test('RUSH.md § Driver: pace: agent goes on; plan done without approval stops', () => {
  const d = section(R, '## Driver');
  has(d, '`pace: rush` or `pace: agent` → go on', 'Rush остановлен на plan: nothing changed');
});

test('RUSH.md § Stage rules: plan auto-Approve on PASS, not re-checked never approves, 2 rounds, human options stop', () => {
  const s = section(R, '## Stage rules');
  has(s, 'One exception: Approve in the **plan** stage with `Pace: agent`', 'verdict: PASS', '`not re-checked` never approves',
    'at most `2` rounds', 'любой круг', 'check после 2 кругов', 'Accept, push and release stay `RUSH: stop`', 'Apply all');
  assert.match(s, /Accept, Approve, `abandoned`,\s*push, release/);
});

test('RUSH.md § Stage prompt: the plan stage runs on opus, effort high, with the intent as $ARGUMENTS', () => {
  const p = section(R, '## Stage prompt');
  has(p, 'Sattva rush stage: plan · <intent path>', '$ARGUMENTS in that file means <intent path>', 'model: "opus"', 'effort: "high"');
});

test('RUSH.md § Stops: mode gone and the agent stop tail', () => {
  has(section(R, '## Stops'), 'режим снят', '/sattva:start --agent <intent path>');
});

test('intent: --agent writes Pace: agent; accept is verbatim, refuses a peer message, commits with Pace: agent', () => {
  assert.match(front('skills/intent/SKILL.md'), /--agent/);
  has(section('skills/intent/SKILL.md', '## `/sattva:intent [idea]`', '## `/sattva:intent accept'),
    '`Pace: agent` right after `Goal check:`', '<Pace: agent — only with --agent>', '/sattva:start --agent <path>/intent.md');
  has(section('skills/intent/SKILL.md', '## `/sattva:intent accept'), 'accept: «', 'ровно как набрана', 'cross-session-message',
    'accept только словами человека в его чате', '`docs(intent): <slug> accepted`');
});

test('plan: Pace and On Approve know Pace: agent; PLAN-FORMAT and the header line say who approves', () => {
  const pace = flat(read('skills/plan/SKILL.md').split('**Pace.**')[1].split('\n\n')[0]);
  has(pace, '`Pace: agent`');
  has(section('skills/plan/SKILL.md', '## On Approve'), 'Sattva rush stage: plan', '`Pace: agent`', 'without AskUserQuestion', 'RUSH: done');
  has(flat(read('skills/plan/SKILL.md')), 'with `Pace: agent` in a plan stage');
  has(flat(read('skills/plan/references/PLAN-FORMAT.md')), 'with `Pace: agent` in a plan stage', 'or `Pace: agent` in agent mode');
});

test('implement Step 0 enters the driver on Pace: rush or Pace: agent', () => {
  has(section('skills/implement/SKILL.md', '## Step 0'), '`Pace: rush` or `Pace: agent` in the header');
});

test('docs: README, README.ru, skills references and CHANGELOG describe --agent and Pace: agent', () => {
  for (const f of ['README.md', 'README.ru.md', 'docs/skills.md', 'docs/skills.ru.md', 'CHANGELOG.md']) has(read(f), '--agent', 'Pace: agent');
  has(read('README.md'), '## Режим agent');
  has(read('README.ru.md'), '## Режим agent');
});
