// verify-collect: part of the test file split for speed (plan fast-tests, Task 9). Helpers shared by the parts: verify-collect-kit.mjs; the tests and their assertions are unchanged.

import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, utimesSync, rmSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { collect, delta, taskFiles, git, parseRows, history, trend, releaseRefs, findings, parseAccepted, lateWatch } from '../skills/verify/scripts/collect.mjs';
import { commitAll as commit, initRepo, putFiles } from './git-copies.mjs';

export const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'verify', 'scripts', 'collect.mjs');

export const PLAN = 'docs/sattva/2026-10-18-x/plan.md';

export const roots = [];

export function repo() {
  const root = mkdtempSync(join(tmpdir(), 'ks-collect-'));
  roots.push(root);
  return initRepo(root, '-b', 'main');
}

export { putFiles as put, commit };

export const plan = (settings = 'Settings: tests — yes') => `# Plan: x\n\nLevel: M · Mode: feature · Status: implementing\n${settings}\n`;

// --- Between runs (verify → fix convergence): carried rows, full runs, history ---
export const VERIFY = 'docs/sattva/2026-10-18-x/verify.md';

export const INTENT = 'docs/sattva/2026-10-18-x/intent.md';

export const taskPlan = (extra = '') => `# Plan: x\n\nLevel: M · Mode: feature · Status: implementing\nAuthority: intent.md — \`${INTENT}\` (accepted)\nSettings: tests — yes\n\n## Tasks\n- [ ] 1. a — files: src/a.js — check: npm test\n- [ ] 2. b — files: src/b.js — check: npm test\n${extra}`;

export const vmd = (base, report, { checks = '', carried = '', verdict = 'FAIL' } = {}) =>
  `# Verify: x\nDate: 2026-11-01 · Base: ${base.slice(0, 7)} · Verdict: ${verdict}\n\n## Checks\n- base: ${base.slice(0, 7)}\n${checks}\n## Carried\n${carried}\n## Report\nSattva verify: ${PLAN} · base ${base.slice(0, 7)}\n${report}\n\n## Verdict\n${verdict}\n`;

export const REPORT = '- Task 1 — ok — src/a.js:1 does it\n- Task 2 — ok — the call works\n- Task 3 — wrong — the thing is missing. Repro: x\n- Task 4 — ok — b.js:3 checks it\n- Task 5 — ok — fine\n  see src/b.js for more\n';

export function looped({ verdict = 'FAIL' } = {}) {
  const root = repo();
  commit(root, { 'README.md': 'x', [INTENT]: 'I-1 a\n' }, 'start');
  const base = commit(root, { [PLAN]: taskPlan() }, 'docs(plan)');
  commit(root, { 'src/a.js': '1', 'src/b.js': '1' }, 'feat: a b');
  const v1 = commit(root, { [VERIFY]: vmd(base, REPORT, { verdict }) }, 'docs: verify 1');
  return { root, base, v1 };
}

export const line = (out, re) => out.split('\n').find((l) => re.test(l)) || '';

// What a rule about carried, judged and parked rows prints: the part of collect() after the checks, for a repository without
// build, test and lint. Some tests of every file still go the whole way through collect().
export const judged = ({ root, base }, opts = {}) =>
  delta(root, PLAN, base, { files: git(root, 'diff', '--name-only', '--no-renames', base).split('\n'), ...opts }).join('\n');

export const MARK = '--- record only (not for the verifier) ---';

// --- Review fixes: unrecognised changed files, report parsing, counting, CLI guard ---
export function planned(files, extra = {}) { // a repo with tasks over `files`, one committed verify; `ev` rows are written per test
  const root = repo();
  commit(root, { 'README.md': 'x', [INTENT]: 'I-1 a\n', 'CLAUDE.md': 'r\n', ...extra }, 'start');
  commit(root, { [PLAN]: taskPlan().replace(/- \[ \] 1\. a — files: src\/a\.js/, `- [ ] 1. a — files: ${files}`) }, 'docs(plan)');
  return root;
}

// --- proved by R<n>: release refs, pending rows, ## Debt outside the plan comparison ---
export const RECON = (rows) => `\n## Requirements Reconciliation\n\n| Decision | Source | Verification evidence |\n|---|---|---|\n${rows.join('\n')}\n`;

// --- 0.9.28: plan / intent edits judge only what they touched, left the plan, I-13 files, stop on failed checks, late watch ---
export function edited(before, intent, report) { // one committed verify over `before`; each test edits from here
  const root = repo();
  commit(root, { 'README.md': 'x', [INTENT]: intent }, 'start');
  const base = commit(root, { [PLAN]: before }, 'docs(plan)');
  commit(root, { 'src/a.js': '1', 'src/b.js': '1' }, 'feat: a b');
  const v = commit(root, { [VERIFY]: vmd(base, report) }, 'docs: verify 1');
  return { root, base, v };
}

export const ids = (out, re) => line(out, re).replace(/^[^:]+: /, '').split(', ');

export const ROWS3 = taskPlan(RECON(['| x | intent — I-1 | t |', '| y | intent — I-1, I-2 | t |', '| z | intent — I-3 | t |']));

export const REP3 = '- Task 1 — ok — src/a.js:1\n- Task 2 — ok — src/b.js:1\n- Row 1 — ok — fine\n- Row 2 — ok — fine\n- Row 3 — ok — fine\n- I-1 — ok — fine\n- I-2 — ok — fine\n- I-3 — ok — fine\n';
