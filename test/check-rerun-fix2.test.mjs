// check-rerun, fix verify run 2 (docs/sattva/2026-12-12-check-rerun/verify.md, ef45d35): one test per defect class.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8').replace(/\r/g, '');
const flat = (s) => s.replace(/\s+/g, ' ');
const section = (s, h) => s.split(/^## /m).find((x) => x.startsWith(h)) ?? '';
const has = (s, ...ws) => ws.forEach((w) => assert.ok(s.includes(w), w));

// Design E (plan.md:43): every kept, unfixed goal-drift, rule-violation, intent-gap and Narrows is carried;
// whether it holds FAIL is a separate rule that must not narrow what is carried.
test('class carried-scope: a kept intent-gap with a partial I-n is carried and keeps its 0.5', () => {
  const step2 = flat(section(read('skills/check/SKILL.md'), 'Step 2'));
  has(step2, 'every kept `intent-gap` whose I-n was `partial`',
    'for an `intent-gap` the text also names its I-n and that status');
  const recheck = flat(section(read('skills/check/references/ANALYZE.md'), 'Re-check mode'));
  has(recheck, 'An I-n of an open carried `intent-gap` keeps the status that finding gave it');
});

// base 363a5d4, skills/check/SKILL.md:179: 'removals / out_of_scope: delete the task, renumber, fix the references;'
// Design I limits renumbering only by `[x]`, so a removal still renumbers when the plan has none.
test('class base-narrowing: a removal still renumbers by the numbering rule of Step 5', () => {
  const s5 = flat(section(read('skills/check/SKILL.md'), 'Step 5'));
  has(s5, 'removals / out_of_scope: delete the task, renumber by the numbering rule above, fix the references');
});

// base 363a5d4, skills/plan/SKILL.md:284: 'On "Adjust", revise and repeat.' — the M path stays as in the base.
test('class adjust-loop: after "Adjust" plan revises and repeats Before approval', () => {
  const b = flat(section(read('skills/plan/SKILL.md'), 'Before approval'));
  has(b, 'On "Adjust", revise and repeat');
});
