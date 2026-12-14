// fix verify (Task 9, Task 10, Row 2, Row 14, I-2, I-13): the rules Task 9 spells out stand in the verify texts, with
// their meaning, and the CHANGELOG names what Task 10 lists.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const rd = (f) => readFileSync(join(ROOT, f), 'utf8').replace(/\r\n/g, '\n').replace(/\s+/g, ' ');
const V = 'skills/verify/';
const SKILL = rd(`${V}SKILL.md`), GATES = rd(`${V}references/GATES.md`), JUDGE = rd(`${V}references/JUDGE.md`);
const SWEEP = rd(`${V}references/SWEEP.md`), LOG = rd('CHANGELOG.md');
const has = (text, ...parts) => { for (const p of parts) assert.ok(text.includes(p), `missing: ${p}`); };

test('I-13: a vulnerability the verifier names turns a pass gate into fail, the finding wins', () => {
  const j = JUDGE.slice(JUDGE.indexOf('Security gate and the verifier (I-13)'));
  has(j, "If the verifier's report names a vulnerability while the gate line is `pass`",
    'the gate becomes `fail` with the note `(corrected by verify)`', 'the finding wins over the audit line');
  has(GATES, 'a vulnerability its report names still counts');
});

test('GATES: every case of the security: line, a previous fail never narrows the audit', () => {
  const g = GATES.slice(GATES.indexOf('## Security gate'));
  has(g, 'previous `pass` or `warn` and `changed since: none` → that line still stands',
    'previous `pass` or `warn` and changed files → `/sattva:security <plan path> sweep files: <changed>`',
    'previous `fail` and changed files → an audit of the whole diff of the task',
    'previous `fail` and `changed since: none` → that line still stands (gate `fail`), unless `docs/sattva/security-ignores.md`',
    'no `security:` line → no earlier audit: an audit of the whole diff');
  assert.ok(!g.includes('changed files → audit them'), 'the old narrowing rule is back');
});

test('I-2: the validator, not the verifier, answers through answer.mjs print; ## Sweep keeps its format', () => {
  has(SWEEP, "The finder's and the validator's answers: `node ${CLAUDE_SKILL_DIR}/scripts/answer.mjs print <agent id>`",
    'from the journal, not from the notification', 'the format of `## Sweep` does not change',
    'read its answer the same way (`answer.mjs print`)');
  assert.ok(!SWEEP.includes("the verifier's last answers come from"), 'SWEEP still names the verifier');
  assert.ok(!SWEEP.includes('sweep=<agent id>'), 'SWEEP still points at fill sweep= with no marker place');
  has(JUDGE, '`sweep source: journal <finder id>, <validator id>`', '`sweep source: retyped`', 'the format of `## Sweep` does not change');
});

test('SKILL Step 3: the type: fallback when the agent id is missing', () => {
  has(SKILL, 'report=<the verifier\'s agent id>` (no id → `report=type:sattva:verifier`)');
});

test('Task 10: CHANGELOG names the moved folder and SATTVA_TEST_WAIT_MS', () => {
  const u = LOG.slice(LOG.indexOf('## [Unreleased]'), LOG.indexOf('## [0.10.5]'));
  has(u, 'A moved task folder', 'is counted once', 'from fe2db1e', '`SATTVA_TEST_WAIT_MS`');
});
