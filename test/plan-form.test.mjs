// plan-check-by-code (Task 1): the form check of a plan, no model. Two tests, each on a defect that happened:
// a task number that is not a whole number (`7a`) and `proved by R<n>` without a step or without `check:`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planForm } from '../skills/verify/scripts/collect.mjs';

const HEAD = 'Level: M · Mode: feature · Status: draft\nSettings: tests — yes · logging — minimal · docs — no\nDone means: it works\n';
const task = (n, extra = '') => `- [ ] ${n}. t — files: \`a\` — check: \`b\`${extra}\n`;

test('plan form: a task number that is not a whole number is one remark, its sub-items go to no task', () => {
  const plan = `${HEAD}\n## Tasks\n\n${task(1)}${task('7a')}  - Depends on: 7\n`;
  const out = planForm(plan, null, 'intent.md').join('\n');
  assert.equal(out.split('not a whole number').length - 1, 1);
  assert.match(out, /- Task line "- \[ \] 7a\. [^"]*": not a whole number/);
  assert.doesNotMatch(out, /Depends on/);
  assert.match(out, /^plan form: 1 to fix/);
});

test('plan form: `proved by R<n>` without a step or without a check is a remark, with a check it is not', () => {
  const rows = '| Decision | Source | Verification evidence |\n|---|---|---|\n'
    + '| a | intent — I-1 | proved by R1 |\n| b | intent — I-2 | proved by R2 |\n| c | intent — I-3 | proved by R3 |\n';
  const plan = `${HEAD}\n## Requirements Reconciliation\n${rows}\n## Tasks\n\n${task(1)}\n## Release\n\n- [ ] R1. x — check: y\n- [ ] R2. x\n`;
  const out = planForm(plan, null, 'intent.md').join('\n');
  assert.match(out, /Row 2 \(I-2\) → R2: no check/);
  assert.match(out, /Row 3 \(I-3\) → R3: no step/);
  assert.doesNotMatch(out, /→ R1/);
  // no `## Release` at all: every `proved by` has no step
  const bare = planForm(plan.replace(/## Release[\s\S]*$/, ''), null, 'intent.md').join('\n');
  assert.equal(bare.split('no step').length - 1, 3);
});
