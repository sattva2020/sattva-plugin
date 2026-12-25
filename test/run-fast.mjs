// The fast set of `npm run test:fast` (run by test/run.mjs --fast): every test file of test/ except the slowest ones (SLOW). A new test file joins the fast set by itself.
// The full `npm test` stays the gate before a merge and a release. Not a *.test.mjs: `npm test` does not pick it up.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

// the files that took 30 s or more in the measurements of plan fast-tests (Tasks 8 and 9, Implementation notes); update there when the list changes
export const SLOW = [
  'dispatch-protection-answer.test.mjs',
  'dispatch-protection-bind-1.test.mjs',
  'dispatch-protection-bind-2.test.mjs',
  'dispatch-protection-bind-3.test.mjs',
  'dispatch-protection-cfg.test.mjs',
  'dispatch-protection-manual.test.mjs',
  'dispatch-protection-output.test.mjs',
  'dispatch-protection-program.test.mjs',
  'dispatch-protection-project.test.mjs',
  'dispatch-protection-run.test.mjs',
  'verify-collect-1.test.mjs',
  'verify-collect-2.test.mjs',
  'verify-collect-3.test.mjs',
  'verify-in-turn.test.mjs',
  'verify-red-in-base.test.mjs',
  'verify-run-log-idle.test.mjs',
  'verify-run-record.test.mjs',
  'verify-stage-order-1.test.mjs',
  'verify-stage-order-2.test.mjs',
  'sessions-triage-git-2.test.mjs',
  'owner-1.test.mjs',
  'owner-2.test.mjs',
  'feedback-sweep.test.mjs',
  'gate.test.mjs',
  'collect-output-and-length.test.mjs',
  'dispatch.test.mjs',
  'feedback.test.mjs',
  'verify-stage-order-fixes.test.mjs',
  'panel-progress.test.mjs',
];

export const fastFiles = (dir) => readdirSync(dir).filter((f) => f.endsWith('.test.mjs') && !SLOW.includes(f)).sort().map((f) => join(dir, f));
