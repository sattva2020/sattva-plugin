// fix verify, Task 7 (docs/sattva/2026-11-27-coupling-lens): the saved report has every part of review's Step 5 in
// order, and every way the run differed from the procedure is written down, in the record and in the plan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'docs/sattva/2026-11-27-coupling-lens');
// the public tree ships without docs/sattva
const skip = existsSync(join(dir, 'live-review.md')) ? false : 'no docs/sattva in this tree';
const read = (f) => readFileSync(join(dir, f), 'utf8').replace(/\r/g, '');

test('the report has every part of Step 5 in order, down to Next: with its command', { skip }, () => {
  const text = read('live-review.md');
  const report = text.slice(text.indexOf('\n## Code Review\n'), text.indexOf('\n## Outcome for this plan\n'));
  // ref mode with dispatch off: no Sources line and no Second opinion section
  const parts = ['Scope:', 'Gate:', 'Validated:', 'Coupling:', '### Context gates', '### Critical', '### Suggestions', '### Unconfirmed',
    '### Open questions', '### Positive notes', 'Dispatch:', 'Blocked on me:', 'Changed:', 'Found:', 'Next:'];
  let at = -1;
  for (const part of parts) {
    const i = report.indexOf(`\n${part}`, at + 1);
    assert.ok(i > at, `${part} is missing or out of order`);
    at = i;
  }
  assert.match(report.slice(at), /^\nNext: .+\n```\n\/sattva:.+\n```\n/);
});

test('the differences from the procedure are listed in the record and named in Task 7', { skip }, () => {
  const list = read('live-review.md').split(/^## /m).find((s) => s.startsWith('Differences from the review procedure')) ?? '';
  assert.equal((list.match(/^\d+\. /gm) ?? []).length, 8);
  const task = read('plan.md').split('\n').find((l) => /^- \[.\] 7\. /.test(l));
  assert.ok(task.includes('diff и находки переданы файлами'), 'Task 7: how the diff was passed');
  assert.ok(task.includes('§ Differences from the review procedure'), 'Task 7: the list of differences');
});
