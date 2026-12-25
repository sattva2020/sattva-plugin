// plan verify-cost, Task 7: the texts tell the agent to use the scripts of Tasks 1-6.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const rd = (f) => readFileSync(join(ROOT, f), 'utf8').replace(/\s+/g, ' ');
const V = 'skills/verify/';
const SKILL = rd(`${V}SKILL.md`), CHECKS = rd(`${V}references/CHECKS.md`), LOOP = rd(`${V}references/LOOP.md`);
const SWEEP = rd(`${V}references/SWEEP.md`), JUDGE = rd(`${V}references/JUDGE.md`), DISPATCH = rd(`${V}references/DISPATCH.md`);
const VERIFIER = rd('agents/verifier.md'), RUSH = rd('skills/implement/references/RUSH.md');
const IMPLEMENT = rd('skills/implement/SKILL.md'), FIX = rd('skills/fix/SKILL.md'), LOG = rd('CHANGELOG.md');
const has = (text, ...parts) => { for (const p of parts) assert.ok(text.includes(p), `missing: ${p}`); };

test('SKILL: waits inside the turn, judges in the foreground', () => {
  has(SKILL, 'scripts/in-turn.mjs collect.mjs <plan path>', '`timeout: 600000`', '`still running:`', 'never `run_in_background`', '`run_in_background: false`');
});
test('SKILL Step 4: unproven tests cap the verdict in every mode', () => { has(SKILL, '`cap: PASS-UNPROVEN`', 'in strict mode too', 'files changed while the checks ran'); });
test('CHECKS: new limits, log, reuse rule', () => {
  has(CHECKS, '60 min', '`SATTVA_CHECK_IDLE_MS`', '`test log:`', '`counted: run of', '7 days', 'files changed while the checks ran', '`--tests`', 'env-stubs.mjs set');
  assert.ok(!CHECKS.includes('default 10 min') && !CHECKS.includes("the reuse is only the script's own"));
});
test('LOOP: red outside the task → red-in-base, then the judge', () => {
  has(LOOP, 'in-turn.mjs red-in-base.mjs <plan>', '`→ unproven`', 'not proven', '/sattva:fix');
  assert.ok(!LOOP.includes('Never edit its lines and never call the verifier'));
});
test('SWEEP: security first, then both agents in the foreground', () => {
  has(SWEEP, '`run_in_background: false`');
  assert.ok(!SWEEP.includes('both run in the background'));
  assert.ok(SWEEP.indexOf('/sattva:security <plan path> sweep') < SWEEP.indexOf('`subagent_type: "sattva:verifier"`'), 'security comes first');
  has(SWEEP, 'Nothing crosses (I-13)');
  assert.ok(!RUSH.includes('Only in rush this replaces'), 'the order is the same in rush');
});
test('verifier: reads the log, never reruns; unproven is not wrong', () => { has(VERIFIER, '`test log:`', '`unproven`'); });
test('implement and fix: the full run goes through the script', () => {
  has(IMPLEMENT, 'in-turn.mjs" collect.mjs <plan> --tests', '`test:fast`');
  has(FIX, 'in-turn.mjs" collect.mjs <plan> --tests');
});
test('RUSH, DISPATCH, JUDGE, CHANGELOG follow', () => {
  has(RUSH, 'in-turn.mjs" collect.mjs <plan>`');
  has(DISPATCH, 'in-turn.mjs" --start dispatch.mjs');
  has(JUDGE, '`cap:`', '`unproven`');
  has(LOG, 'SubagentHandback', 'SATTVA_CHECK_IDLE_MS', 'counted: run of', 'placeholder', 'unproven');
});
