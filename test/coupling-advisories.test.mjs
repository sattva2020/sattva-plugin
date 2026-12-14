// The sweep's suggestions on --coupling (verify 6c3728b, review 1 and 4), fixed at the user's request.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8').replace(/\r/g, '');

test('review 1: a docs/architecture.md violation is reported once — through Context gates', () => {
  const severity = read('skills/review/references/COUPLING.md').split(/^## /m).find((s) => s.startsWith('Severity'));
  const bullets = severity.split(/^- /m).map((b) => b.replace(/\s+/g, ' '));
  const critical = bullets.find((b) => b.startsWith('**critical**'));
  assert.ok(critical, 'the critical bullet');
  assert.equal(critical.includes('docs/architecture.md'), false, 'architecture.md is not a reason for a critical [coupling] item');
  const gates = bullets.find((b) => b.includes('docs/architecture.md'));
  assert.match(gates, /only through Context gates/);
  assert.match(gates, /never also as a `\[coupling\]` item/);
});

test('review 4: the skills tables say what plan and review do before the opt-in flag', () => {
  for (const file of ['docs/skills.md', 'docs/skills.ru.md']) {
    for (const skill of ['plan', 'review']) {
      const row = read(file).split('\n').find((l) => l.startsWith(`| \`/sattva:${skill}\` |`));
      assert.ok(row, `${file}: ${skill}`);
      const what = row.split(/(?<!\\)\|/)[4].trim(); // | skill | model | arguments | what it does | …
      assert.ok(what.includes('`--coupling`'), `${file}: ${skill} names the flag`);
      assert.equal(what.startsWith('`--coupling`'), false, `${file}: ${skill} opens with the flag`);
    }
  }
});
