// The checklists of the paid AG-* harness runs follow the plan stage of RUSH.md: it saves a draft plan.md before its first
// question, so «a question before any artifact» would fail a correct run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const DIR = new URL('./harness/scenarios/', import.meta.url);
const setups = readdirSync(DIR).filter((f) => /^AG-.*\.json$/.test(f)).map((f) => [f, JSON.parse(readFileSync(new URL(f, DIR), 'utf8')).setup]);

test('AG-*: no checklist expects the first question before any artifact', () => {
  assert.ok(setups.length >= 4);
  for (const [f, s] of setups) assert.doesNotMatch(s, /до появления артефактов/, f);
});
test('AG-repeat: after step 1 the task folder holds only the draft plan.md, without ## Tasks', () => {
  assert.match(Object.fromEntries(setups)['AG-repeat.json'], /шаг 1 кончается RUSH: question, в папке задачи рядом с intent\.md только черновик plan\.md без ## Tasks/);
});
