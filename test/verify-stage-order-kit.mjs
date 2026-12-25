// verify-stage-order: part of the test file split for speed (plan fast-tests, Task 9). Helpers shared by the parts: verify-stage-order-kit.mjs; the tests and their assertions are unchanged.

import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { collect, delta, git, trend, findings, ceiling, gateFails } from '../skills/verify/scripts/collect.mjs';
import { commitAll as commit, initRepo } from './git-copies.mjs';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const DIR = 'docs/sattva/2026-11-09-x';

export const PLAN = `${DIR}/plan.md`;

export const VERIFY = `${DIR}/verify.md`;

export const INTENT = `${DIR}/intent.md`;

export const MARK = '--- record only (not for the verifier) ---';

export const roots = [];

export { commit };

export const TASKS = '- [ ] 1. a — files: src/a.js — check: npm test\n- [ ] 2. b — files: src/b.js — check: npm test\n';

export const planText = ({ level = 'L', settings = 'Settings: tests — yes', tasks = TASKS, recon = '' } = {}) =>
  `# Plan: x\n\nLevel: ${level} · Mode: feature · Status: implementing\nAuthority: intent.md — \`${INTENT}\` (accepted)\n${settings}\n\n${recon}## Tasks\n${tasks}`;

export const vmd = (base, report, { checks = '', carried = '', verdict = 'FAIL', sweep = '', late = '' } = {}) =>
  `# Verify: x\nDate: 2026-11-09 · Base: ${base.slice(0, 7)} · Verdict: ${verdict}\n\n## Checks\n- base: ${base.slice(0, 7)}\n${checks}\n## Carried\n${carried}\n## Report\nSattva verify: ${PLAN} · base ${base.slice(0, 7)}\n${report}\n\n${sweep ? `## Sweep\n${sweep}\n\n` : ''}## Verdict\n${verdict}\n${late}`;

export function setup(opts = {}) {
  const root = mkdtempSync(join(tmpdir(), 'ks-stage-'));
  roots.push(root);
  initRepo(root, '-b', 'main');
  commit(root, { 'README.md': 'x', [INTENT]: 'I-1 a\n' }, 'start');
  const base = commit(root, { [PLAN]: planText(opts) }, 'docs(plan)');
  commit(root, { 'src/a.js': '1', 'src/b.js': '1' }, 'feat: a b');
  return { root, base };
}

export function fails(n, opts = {}) {
  const s = setup(opts);
  s.shas = [];
  for (let i = 1; i <= n; i++) s.shas.push(commit(s.root, { [VERIFY]: vmd(s.base, `- Task 1 — wrong — a${i}. Repro: x\n- Task 2 — ok — src/b.js:1\n`) }, `verify ${i}`));
  return s;
}

export const out = (root, o) => collect(root, PLAN, undefined, o);

// What a rule about carried, judged and parked rows prints: the part of collect() after the checks, for a repository without
// build, test and lint. Some tests of every file still go the whole way through collect().
export const judged = ({ root, base }, opts = {}) =>
  delta(root, PLAN, base, { files: git(root, 'diff', '--name-only', '--no-renames', base).split('\n'), ...opts }).join('\n');

export const CEIL = /^verifier: not called — ceiling: (\d+) judged FAIL runs, last [0-9a-f]{7}; open: (\d+)$/m;

// --- Task 2: carried BLOCKED (I-5), nothing to judge, --full (I-14) ---
export const RECON = (cell = 'psql check on the DB') =>
  `## Requirements Reconciliation\n| Decision | Source | Verification evidence |\n|---|---|---|\n| x | intent — I-1 | ${cell} |\n\n`;

export const BLK = '- Task 1 — ok — src/a.js:1\n- Task 2 — ok — src/b.js:1\n- Row 1 — BLOCKED — BLOCKED: psql is not installed\n- I-1 — ok — fine\n';

export function blocked(report = BLK, opts = {}) {
  const s = setup({ recon: RECON(), ...opts });
  s.v = commit(s.root, { [VERIFY]: vmd(s.base, report, { verdict: 'PASS-UNPROVEN' }) }, 'verify 1');
  return s;
}

export const lineOf = (o, re) => o.split('\n').find((l) => re.test(l)) || '';

// --- Task 3: sweep: and review keys (no sweep open:, Design §11) (I-1, I-2, I-6, I-8, I-10, I-11, I-12, I-14) ---
export const sweepOf = (o) => lineOf(o, /^sweep: /);

export const DONE = 'Sweep: done — review pass, security pass\nScope: abc1234..HEAD\nSecurity gate: pass';

// --- Text tests: the skill files that read the new lines ---
export const text = (f) => readFileSync(join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');

export const hasAll = (f, ...needles) => { const t = text(f); for (const n of needles) assert.ok(t.includes(n), `${f} lacks: ${n}`); };

// --- Task 5: SWEEP.md, SKILL.md, CHECKS.md ---
export const SW = 'skills/verify/references/SWEEP.md';

export const SK = 'skills/verify/SKILL.md';
