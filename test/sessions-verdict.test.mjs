// I-35: triage reads the verdict from the header of verify.md (the text before the first `## `), never a quote below it
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { decide, facts } from '../skills/sessions/scripts/triage.mjs';

const P = 'docs/sattva/2026-12-01-v/plan.md';
const V = 'docs/sattva/2026-12-01-v/verify.md';
const roots = [];
after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
const git = (cwd, ...a) => {
  const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const put = (root, files) => { for (const [f, body] of Object.entries(files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), body); } };
const plan = '# Plan: v\n\nLevel: L · Mode: feature · Status: implementing\n\n## Tasks\n- [x] 1. a\n';

// a session worktree whose branch carries the plan and the given verify.md
function session(verify) {
  const root = mkdtempSync(join(tmpdir(), 'ks-verdict-'));
  roots.push(root);
  git(root, 'init', '-q', '-b', 'main');
  put(root, { 'README.md': 'x' });
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'start');
  const wt = join(root, 'wt');
  git(root, 'worktree', 'add', '-q', '-b', 'claude/v', wt);
  put(wt, { [P]: plan, [V]: verify });
  git(wt, 'add', '-A');
  git(wt, 'commit', '-qm', 'plan + verify');
  const s = { sessionId: 'v', worktreePath: wt, originCwd: root, branch: 'claude/v', sourceBranch: 'main' };
  const f = facts(s);
  return { verdict: f.plans[0].verdict, row: decide(s, f) };
}
const body = (head, quote) => `# Verify: v\n\n${head}\n\n## Tasks\n- 1 — ok\n\n## Findings\n> the old run said: ${quote}\n`;

test('header PASS-UNPROVEN, quoted Verdict: FAIL below → waiting for accept, not /sattva:fix verify', () => {
  const r = session(body('Verdict: PASS-UNPROVEN · 2026-12-01', 'Verdict: FAIL'));
  assert.equal(r.verdict, 'PASS-UNPROVEN');
  assert.equal(r.row.group, 'waiting');
  assert.equal(r.row.code, 'accept');
});

test('header FAIL, quoted Verdict: PASS below → /sattva:fix verify', () => {
  const r = session(body('Verdict: FAIL · 2026-12-01', 'Verdict: PASS'));
  assert.equal(r.verdict, 'FAIL');
  assert.equal(r.row.step, '/sattva:fix verify');
});

test('header PASS, quoted Verdict: FAIL below → FAIL is not counted', () => {
  const r = session(body('Verdict: PASS · 2026-12-01', 'Verdict: FAIL'));
  assert.equal(r.verdict, 'PASS');
  assert.notEqual(r.row.step, '/sattva:fix verify');
});

test('no verdict in the header, quoted Verdict: FAIL below → verdict null, no step from the quote', () => {
  const r = session(body('Status: draft run', 'Verdict: FAIL'));
  assert.equal(r.verdict, null);
  assert.notEqual(r.row.step, '/sattva:fix verify');
  assert.notEqual(r.row.step, `/sattva:verify ${P}`);
});
