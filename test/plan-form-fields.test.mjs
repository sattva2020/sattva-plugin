// plan-check-by-code, fix verify: a form field is matched by a pattern looser than the field. Two defects that happened
// (verify 73998c4, Task 1 / review 1): an empty field before the next field counted as filled, and an `Authority:` line
// that names no intent switched the intent check off although the intent was there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planForm } from '../skills/verify/scripts/collect.mjs';

const HEAD = 'Level: M · Mode: feature · Status: draft\nSettings: tests — yes · logging — minimal · docs — no\nDone means: it works\n';
const form = (tasks) => planForm(`${HEAD}\n## Tasks\n\n${tasks}\n`, null, 'intent.md');

test('plan form: a field is its own value up to the next field, a dash is no check', () => {
  const rows = [
    ['- [ ] 2. t — files: — check: `b`', '- Task 2: no files:'],
    ['- [ ] 2. t — files: `a` — check: — BLOCKED: x', '- Task 2: no check:'],
    ['- [ ] 2. t — files (repo x): — check: `b`', '- Task 2: no files:'],
    ['- [ ] 2. t — files: — — check: `b`', '- Task 2: no files:'],
    ['- [ ] 2. t — files: `a` — check: — later', '- Task 2: no check:'],
  ];
  for (const [line, want] of rows) assert.ok(form(line).includes(want), `${line} → ${form(line).join(' | ')}`);
  const ok = [
    '- [ ] 2. t — files: — (без правок) — check: `b`', // a task without edits says so
    '- [ ] 2. t — files: `a`\r — check: `b`', // a stray CR is text
    '- [ ] 2. t — files: `a` — check: — BLOCKED: x\n  - `npm test` green', // the check is on the sub-item
  ];
  for (const line of ok) assert.deepEqual(form(line), ['plan form: ok'], line);
  const recon = '## Requirements Reconciliation\n\n| Decision | Source | Verification evidence |\n|---|---|---|\n| a | intent — I-1 | proved by R2 |\n';
  for (const r2 of ['- [ ] R2. x — check: — later', '- [ ] R2. x — check: — BLOCKED: later']) {
    const out = planForm(`${HEAD}\n## Tasks\n\n- [ ] 1. t — files: \`a\` — check: \`b\`\n\n${recon}\n## Release\n\n${r2}\n`, null, 'intent.md');
    assert.ok(out.includes('- Row 1 (I-1) → R2: no check'), `${r2} → ${out.join(' | ')}`);
  }
});

test('plan form: an intent that is there is checked whatever the Authority lines say', () => {
  const body = (header) => `Level: L · Mode: feature · Status: draft\n${header}Settings: tests — yes\nDone means: it works\n\n`
    + '## Tasks\n\n- [ ] 1. t — files: `a` — check: `b`\n\n'
    + '## Requirements Reconciliation\nAuthority: none declared\n\n| Decision | Source | Verification evidence |\n|---|---|---|\n| a | intent — I-1 | Task 1 |\n';
  for (const header of ['Authority: intent.md — `d/intent.md`\n', '']) {
    const out = planForm(body(header), '- I-1 one\n- I-2 two\n', 'd/intent.md');
    assert.ok(out.includes('- I-2: no Reconciliation row'), `${header || 'no header Authority'} → ${out.join(' | ')}`);
  }
  // `none declared` names no source: a missing intent of an L plan is still a remark
  assert.ok(planForm(body(''), null, 'd/intent.md').includes('- intent: d/intent.md not found'));
  // the orchestrator's list and no intent file: nothing to look for
  const list = body('').replace('Authority: none declared', 'Authority: решения оркестратора (О-n)');
  assert.deepEqual(planForm(list, null, 'd/intent.md'), ['plan form: ok']);
});
