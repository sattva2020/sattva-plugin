// `npm run test:fast`: every test file of test/ except the slowest ones (SLOW). A new test file joins the fast set by itself.
// The full `npm test` stays the gate before a merge and a release. Not a *.test.mjs: `npm test` does not pick it up.
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

// measured one by one on a quiet machine (plan verify-infra, Implementation notes); update there when the list changes
export const SLOW = [
  'dispatch-protection.test.mjs',
  'verify-collect.test.mjs',
  'owner.test.mjs',
  'feedback-sweep.test.mjs',
  'sessions-triage-git.test.mjs',
  'verify-stage-order.test.mjs',
  'gate.test.mjs',
  'collect-output-and-length.test.mjs',
  'dispatch.test.mjs',
  'feedback.test.mjs',
  'verify-stage-order-fixes.test.mjs',
  'panel-progress.test.mjs',
];

export const fastFiles = (dir) => readdirSync(dir).filter((f) => f.endsWith('.test.mjs') && !SLOW.includes(f)).sort().map((f) => join(dir, f));

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const files = fastFiles(dirname(fileURLToPath(import.meta.url)));
  const r = spawnSync(process.execPath, ['--test', '--import', './test/feedback-off.mjs', ...files], { stdio: 'inherit' });
  process.exitCode = r.status ?? 1;
}
