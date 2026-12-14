// Class: an outcome rule of the case check without its result in the second round (after a narrowing). Every rule of
// CASE-CHECK.md names the result of both rounds; each final result is one the script takes and step Check names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(root, f), 'utf8').replace(/\r\n/g, '\n');

test('every outcome rule gives its result in the first and in the second round', () => {
  const outcome = read('skills/evolve/references/CASE-CHECK.md').split('\n## Outcome\n')[1].split('\n## ')[0];
  // the numbered rules only: the paragraph after the list is cut off
  const rules = outcome.split(/\n(?=\d+\. )/).slice(1).map((s) => s.split('\n\n')[0].replace(/\s+/g, ' '));
  const rounds = rules.map((r) => [r.match(/→ (?:in the first round )?`([\w-]+)`/)?.[1], r.match(/in the second round(?::| →) `([\w-]+)`/)?.[1]]);
  assert.deepEqual(rounds, [
    ['postpone', 'narrow-postpone'],
    ['keep_old', 'narrow-keep_old'],
    ['keep_old', 'narrow-keep_old'],
    ['narrow', 'narrow-keep_old'],
    ['accept', 'narrow-accept'],
  ]);
  const finals = [...new Set(rounds.flat())].filter((o) => o !== 'narrow').sort();
  const script = read('skills/feedback/scripts/feedback.mjs').match(/^const CHECKED = \[(.*)\];$/m)[1];
  assert.deepEqual([...script.matchAll(/'([\w-]+)'/g)].map((m) => m[1]).sort(), finals, 'the script takes exactly these outcomes');
  const check = read('skills/evolve/SKILL.md').split('\n6. **Check**')[1].split('\n7. **')[0];
  for (const o of finals) assert.ok(check.includes(`\`${o}\``), `step Check names ${o}`);
});
