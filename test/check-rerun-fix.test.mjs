// check-rerun, fix verify (docs/sattva/2026-12-12-check-rerun/verify.md): one test per defect class.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8').replace(/\r/g, '');
const LIVE = 'docs/sattva/2026-12-12-check-rerun/live-run.md';
const flat = (s) => s.replace(/\s+/g, ' ');
const section = (s, h) => s.split(/^## /m).find((x) => x.startsWith(h)) ?? '';
const has = (s, ...ws) => ws.forEach((w) => assert.ok(s.includes(w), w));

test('class snapshot-paths: every git command of check Step 2 runs under -C with absolute plan and intent paths', () => {
  const step2 = flat(section(read('skills/check/SKILL.md'), 'Step 2'));
  has(step2, 'Every `git` command of this step runs under `-C <plan folder>` with `<plan>` and `<intent>` as absolute paths');
  const after = flat(section(read('skills/check/SKILL.md'), 'After the report'));
  has(after, '(as in Step 2: `-C <plan folder>`, absolute paths)');
  // why: under -C a path relative to the session folder is read inside the plan folder
  const d = mkdtempSync(join(tmpdir(), 'check-rerun-fix-'));
  try {
    const g = (...a) => spawnSync('git', ['-C', ...a], { encoding: 'utf8' });
    g(d, 'init', '-q');
    mkdirSync(join(d, 'docs', 'task'), { recursive: true });
    writeFileSync(join(d, 'docs', 'task', 'plan.md'), 'x\n');
    const folder = join(d, 'docs', 'task');
    assert.notEqual(g(folder, 'hash-object', '-w', 'docs/task/plan.md').status, 0, 'relative path fails under -C');
    assert.equal(g(folder, 'hash-object', '-w', join(folder, 'plan.md')).status, 0, 'absolute path works');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('class carried-findings: Step 2 says which findings of the last run are carried', () => {
  const step2 = flat(section(read('skills/check/SKILL.md'), 'Step 2'));
  has(step2, 'Carried = every finding of the last run that held its verdict at FAIL and that no edit of its Step 5 closed',
    'a kept `goal-drift` or rule violation', 'an `intent-gap` whose I-n was `missing`',
    '"Keep I-n as it is" without the task that delivers I-n', 'each `Carried C<n>: open` of that run',
    'not in this conversation → a full run');
});

test('class approve-menu: plan § Before approval asks Approve on L only when check allows it', () => {
  const b = flat(section(read('skills/plan/SKILL.md'), 'Before approval'));
  has(b, 'On M, and on L when the condition of `check § After the report` holds, AskUserQuestion: "Approve plan" / "Adjust"',
    'on L without it there is no such question and `Next:` is `/sattva:check`');
  assert.ok(!b.includes('Then AskUserQuestion: "Approve plan"'), 'no unconditional Approve question');
});

test('class agent-answer-record: live-run.md keeps the agent input and answer verbatim, with the usage lines', { skip: !existsSync(join(root, LIVE)) && 'the task folders are not part of the public tree' }, () => {
  const r = read(LIVE);
  has(r, '## Вход агента (дословно)', '## Ответ агента (дословно)', 'Carried C1: open',
    '<usage><subagent_tokens>55079</subagent_tokens><tool_uses>9</tool_uses>',
    '<usage><subagent_tokens>134859</subagent_tokens><tool_uses>36</tool_uses>');
  assert.ok(!r.includes('(по существу)'), 'no retold answer');
});
