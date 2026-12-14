// fix verify, I-6 (live review item 12, docs/sattva/2026-11-27-coupling-lens): with --coupling the validator must get
// COUPLING.md. Class: every place that lists the inputs of review's validator.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8').replace(/\r/g, '');
const flat = (s) => s.replace(/\s+/g, ' ');

test('every list of the validator inputs names COUPLING.md under --coupling', () => {
  const places = {
    'review SKILL.md, Step 4': read('skills/review/SKILL.md').split(/^## /m).find((s) => s.startsWith('Step 4')),
    'CHECK-MODE.md, step 3': read('skills/review/references/CHECK-MODE.md').split(/^(?=\d\. )/m).find((s) => s.startsWith('3. Launch one agent')),
    'agents/review-validator.md': read('agents/review-validator.md').split('---').slice(2).join('---'),
  };
  for (const [place, text] of Object.entries(places)) {
    assert.ok(text, `${place}: not found`);
    assert.match(flat(text), /[Ww]ith `--coupling`,[^.]*COUPLING\.md/, place);
  }
});

test('the verify sweep runs without the lens, so its validator gets no COUPLING.md', () => {
  assert.doesNotMatch(read('skills/verify/references/SWEEP.md'), /COUPLING\.md|--coupling/);
});
