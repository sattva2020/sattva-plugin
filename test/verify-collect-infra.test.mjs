// collect.mjs: the `security:` line after the record-only marker and the `second:` check key (plan verify-infra, Task 6).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { collect, findings, git } from '../skills/verify/scripts/collect.mjs';

const roots = [];
after(() => roots.forEach((r) => { try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } }));
const OLD = 'docs/keystone/2026-12-01-x';
const NEW = 'docs/sattva/2026-12-01-x';
const ci = (root, ...a) => git(root, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a);
function commit(root, files, msg) {
  for (const [f, body] of Object.entries(files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), body); }
  git(root, 'add', '-A');
  ci(root, 'commit', '-q', '--no-verify', '-m', msg);
  return git(root, 'rev-parse', 'HEAD');
}
const plan = '# Plan: x\n\nLevel: M · Mode: feature · Status: implementing\nSettings: tests — no\n\n## Tasks\n- [x] 1. a — files: `src/a.js`\n';
const vmd = (gate) => `# Verify: x\nDate: 2026-12-02 · Base: abc1234 · Verdict: PASS\n## Checks\ncost: verify+fix n/a\n${gate ? `${gate}\n` : ''}## Report\n- Task 1 — ok — \`src/a.js:1\`\n`;

// plan → src/a.js → verify.md (with `gate`) → [moved folder]
function repo(gate, { moved = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'ks-cinfra-'));
  roots.push(root);
  git(root, 'init', '-q', '-b', 'main');
  commit(root, { 'README.md': 'x' }, 'start');
  commit(root, { [`${OLD}/plan.md`]: plan }, 'docs(plan)');
  commit(root, { 'src/a.js': '1\n' }, 'feat: a');
  const v = commit(root, { [`${OLD}/verify.md`]: vmd(gate) }, 'docs(verify): x');
  if (moved) { mkdirSync(join(root, 'docs/sattva'), { recursive: true }); git(root, 'mv', OLD, NEW); ci(root, 'commit', '-q', '--no-verify', '-m', 'chore: move'); }
  return { root, v, plan: `${moved ? NEW : OLD}/plan.md` };
}
const secLine = (out) => out.split('\n').filter((l) => l.startsWith('security:'));

test('no earlier audit: no security: line at all', () => {
  const { root, plan: p } = repo('');
  assert.deepEqual(secLine(collect(root, p)), []);
  const { root: r2, plan: p2 } = repo('Security gate: n/a');
  assert.deepEqual(secLine(collect(r2, p2)), [], 'n/a is not an audit');
});

test('an earlier pass, only the task folder changed → changed since: none, below the marker', () => {
  const { root, v, plan: p } = repo('Security gate: pass');
  commit(root, { [`${OLD}/plan.md`]: plan + '\n- note\n' }, 'docs(plan): note');
  const out = collect(root, p);
  assert.deepEqual(secLine(out), [`security: previous Security gate: pass in verify ${v.slice(0, 7)}; changed since: none`]);
  assert.ok(out.indexOf('--- record only') < out.indexOf('security:'), 'after the marker: the verifier does not get it');
});

test('an earlier fail and src/a.js changed → 1 files: src/a.js', () => {
  const { root, v, plan: p } = repo('Security gate: fail — S-1');
  commit(root, { 'src/a.js': '2\n' }, 'fix: a');
  assert.deepEqual(secLine(collect(root, p)), [`security: previous Security gate: fail — S-1 in verify ${v.slice(0, 7)}; changed since: 1 files: src/a.js`]);
});

test('a moved task folder is not a change', () => {
  const { root, v, plan: p } = repo('Security gate: warn', { moved: true });
  assert.deepEqual(secLine(collect(root, p)), [`security: previous Security gate: warn in verify ${v.slice(0, 7)}; changed since: none`]);
});

test('the gate line inside a report row is not an audit line', () => {
  const root = mkdtempSync(join(tmpdir(), 'ks-cinfra-'));
  roots.push(root);
  git(root, 'init', '-q', '-b', 'main');
  commit(root, { 'README.md': 'x' }, 'start');
  commit(root, { [`${OLD}/plan.md`]: plan }, 'docs(plan)');
  commit(root, { 'src/a.js': '1\n' }, 'feat: a');
  commit(root, { [`${OLD}/verify.md`]: vmd('').replace('- Task 1 — ok —', '- Task 1 — ok — prints `Security gate: pass` —') }, 'docs(verify): x');
  assert.deepEqual(secLine(collect(root, `${OLD}/plan.md`)), []);
});

test('findings(): a failed second command of a run that judged nothing is `check: test failed`', () => {
  const text = '# Verify: x\n## Checks\nbuild: ok\nsecond: npm run x → fail\n## Report\nnot judged — second command failed\n';
  assert.ok(findings(text).has('check: test failed'));
  const both = '# Verify: x\n## Checks\n- test: npm test → fail\n- second: npm run x → fail\n## Report\nnot judged — failed\n';
  assert.deepEqual([...findings(both)], ['check: test failed']);
  assert.ok(![...findings('# Verify: x\n## Checks\nsecond: npm run x → pass\n## Report\nnot judged — x\n')].some((k) => k.startsWith('check:')));
});
