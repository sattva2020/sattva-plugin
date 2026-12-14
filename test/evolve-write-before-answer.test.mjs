// Class: a step of Mode skills that lets something be written before the human's answer while another step forbids it.
// Only the `checked` lines may be written without an answer (D22 of 2026-11-27-evolve-validate-edits); Show, Ask and Write agree.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const mode = readFileSync(join(root, 'skills/evolve/SKILL.md'), 'utf8').replace(/\r\n/g, '\n').split('\n## ').find((s) => s.startsWith('Mode skills'));
const steps = Object.fromEntries(mode.split(/\n(?=\d+\. \*\*)/).slice(1).map((s) => [s.match(/\*\*([^.*]+)/)[1], s.replace(/\s+/g, ' ')]));
const has = (name, s) => assert.ok((steps[name] ?? '').includes(s), `step ${name}: ${s}`);

test('only the checked lines are written without an answer, and Show, Ask and Write say the same', () => {
  has('Show', 'Nothing is written before the human\'s answer, except the `checked` lines when no answer comes (step Write)');
  has('Ask', 'AskUserQuestion is unavailable → the diffs are shown, only the `checked` lines are logged (step Write), nothing else is written');
  has('Write', 'The `checked` lines need no yes: they record the check, not a decision');
  for (const s of ['no question was asked', 'AskUserQuestion is unavailable', 'a question got no answer', 'every answer is `Keep open`']) has('Write', s);
  has('Write', 'An edit, a `CHANGELOG.md` line, `accepted` and `rejected` need the human\'s answer');
  assert.doesNotMatch(steps.Show, /Nothing is written before the human's answer\./, 'no rule without the exception');
});
