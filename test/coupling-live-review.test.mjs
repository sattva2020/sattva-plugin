// fix verify, Task 7 (docs/sattva/2026-11-27-coupling-lens): the live review keeps the agents' answers as they came,
// not a paraphrase. Class: every agent answer the record rests on — the finder's and the validator's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const FILE = join(dirname(fileURLToPath(import.meta.url)), '..', 'docs/sattva/2026-11-27-coupling-lens/live-review.md');
// the public tree ships without docs/sattva
const skip = existsSync(FILE) ? false : 'no docs/sattva in this tree';

const load = () => readFileSync(FILE, 'utf8').replace(/\r/g, '');
const answer = (text, who) => {
  const m = text.match(new RegExp(`<!-- ${who} answer: start -->\\n([\\s\\S]*?)\\n<!-- ${who} answer: end -->`));
  assert.ok(m, `the ${who} answer is not saved`);
  return m[1];
};
// a block ends at the next item or at the next `## ` section
const items = (s) => new Map(s.split(/^(?=### Item \d+ |## )/m).filter((b) => b.startsWith('### Item '))
  .map((b) => [Number(b.match(/^### Item (\d+) /)[1]), b]));

test('the validator answered every finder item with its own block and a verdict', { skip }, () => {
  const text = load();
  const found = items(answer(text, 'finder'));
  const judged = items(answer(text, 'validator'));
  assert.ok(found.size > 0, 'the finder returned no items');
  assert.deepEqual([...judged.keys()], [...found.keys()]);
  for (const [n, block] of judged) assert.match(block, /^Verdict: (keep|modify|drop)$/m, `Item ${n}: no verdict`);
});

test('a [coupling] item was judged, and the Coupling: line counts what the validator left', { skip }, () => {
  const text = load();
  const judged = items(answer(text, 'validator'));
  const coupling = [...items(answer(text, 'finder'))].filter(([, b]) => /^### Item .*\n+\[coupling\]/.test(b)).map(([n]) => n);
  assert.ok(coupling.length > 0, 'no [coupling] item reached the validator: I-6 is not exercised');
  const left = coupling.filter((n) => !/^Verdict: drop$/m.test(judged.get(n)) && !/^Severity: unconfirmed$/m.test(judged.get(n)));
  const line = text.match(/^Coupling: (.+)$/m)?.[1];
  assert.equal(line, left.length ? `${left.length} findings` : 'no violations at the touched boundaries');
  assert.match(text, /^Validated: \d+ hidden · \d+ adjusted · \d+ reclassified$/m);
});
