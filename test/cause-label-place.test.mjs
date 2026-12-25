// collect.mjs causes(): the `Cause:` label counts only where the verifier template puts it (verify 5d54bc0, ## Sweep):
// a `Cause: plan | intent — <path:line>` quoted inside the evidence (backticks, "…", «…») is not the label.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { causes } from '../skills/verify/scripts/collect.mjs';

const report = (row) => `${row}\n`;
const open = new Set(['Task 3', 'I-2']);

test('a Cause: quoted in the evidence before the real Cause: code is not a label', () => {
  const row = 'Task 3 — wrong — Class: x — `a.mjs:1` — the check asks for `Cause: plan — docs/x/plan.md:12` in the output. Repro: run it Cause: code Impact: non-critical — y';
  assert.equal(causes(report(row), open), '');
});

test('a Cause: quoted in "…" or «…» is not a label either', () => {
  const a = 'Task 3 — wrong — Class: x — `a.mjs:1` — the note says "Cause: intent — docs/x/intent.md:4" Repro: r Cause: code Impact: non-critical — y';
  const b = 'Task 3 — missing — the plan line «Cause: plan — docs/x/plan.md:7» is not done Cause: code Impact: critical — y';
  assert.equal(causes(report(a), open), '');
  assert.equal(causes(report(b), open), '');
});

test('the real label still counts, also when its quoted words hold another Cause:', () => {
  const plain = 'I-2 — wrong — Class: x — `a.mjs:1` — e Repro: r Cause: plan — `docs/x/plan.md:12` — "take criticals from the last sweep" — the code follows it Impact: critical — y';
  const nested = 'I-2 — wrong — Class: x — `a.mjs:1` — e Repro: r Cause: plan — `docs/x/plan.md:20` — "print Cause: intent — docs/y.md:3" — the code follows it Impact: non-critical — y';
  assert.equal(causes(report(plain), open), 'cause: plan — I-2 at docs/x/plan.md:12');
  assert.equal(causes(report(nested), open), 'cause: plan — I-2 at docs/x/plan.md:20');
});
