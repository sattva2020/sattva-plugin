// verify-infra, Task 9: the texts of /sattva:verify name the lock, second:, security:, answer.mjs and the Carried count.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const V = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'verify');
const rd = (f) => readFileSync(join(V, f), 'utf8').replace(/\r\n/g, '\n');
const SKILL = rd('SKILL.md'), GATES = rd('references/GATES.md'), JUDGE = rd('references/JUDGE.md');
const SWEEP = rd('references/SWEEP.md'), LOOP = rd('references/LOOP.md');
const has = (text, ...parts) => { for (const p of parts) assert.ok(text.includes(p), `missing: ${p}`); };

test('SKILL Step 1: Bash, background, second:, security: line', () => {
  has(SKILL, 'from Bash (in PowerShell `grep` is missing', '`run_in_background`', '`second: <cmd> → pass | fail`',
    'the verifier is not called', 'together with the `security:` line');
});
test('SKILL Step 3: the report comes from the journal, with the retyped fallback', () => {
  has(SKILL, '<!--answer:report-->', 'answer.mjs fill', 'report=', '`report source: retyped`', 'answer.mjs refs');
});
test('SKILL Step 3: Carried rows count as ok, a carried BLOCKED as BLOCKED', () => {
  has(SKILL, '`## Carried` rows count as `ok`', '`advisory`, `accepted` alike', 'a carried `BLOCKED` row counts as `BLOCKED`');
});
test('SKILL stays within the size budget and points at JUDGE before the verifier call', () => {
  assert.ok(Buffer.byteLength(SKILL) <= 20500, `SKILL.md is ${Buffer.byteLength(SKILL)} bytes`);
  assert.ok(SKILL.indexOf('references/JUDGE.md') < SKILL.indexOf('**Dispatch.**'));
});
test('GATES § Security gate: mandatory, not proven, security: line, fail → FAIL', () => {
  const g = GATES.slice(GATES.indexOf('## Security gate'));
  has(g, 'Mandatory at any level', '`Threats:`', 'rights, roles, login, sessions or access checks', '`Security gate: not proven — <files>`',
    '`security:` line', 'changed since: none', '--base', 'verdict FAIL', 'security-ignores.md');
});
test('JUDGE: the Security gate rule and the refs-based cross-check', () => {
  has(JUDGE, 'Security gate and the verifier', '(corrected by verify)', '(I-13)', 'answer.mjs refs', '`open:`', '`sweep source: journal');
});
test('SWEEP and LOOP name answer.mjs print and second:', () => {
  has(SWEEP, 'answer.mjs print <agent id>');
  has(LOOP, '`second: ');
});
