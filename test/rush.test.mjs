// rush.mjs — `pace` (is the plan in rush mode) and `summary` (the closing line of the chain), on a temporary git repo.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { commitAll, initRepo } from './git-copies.mjs';

const RUSH = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'implement', 'scripts', 'rush.mjs');
const PLAN = 'docs/sattva/2026-11-19-x/plan.md';
const VERIFY = 'docs/sattva/2026-11-19-x/verify.md';
const roots = [];
after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });

const plan = (status, rush) => `# Plan: x\n\nLevel: M · Mode: feature · Status: ${status}\nSettings: tests — yes\nDone means: x\n${rush ? 'Pace: rush\n' : ''}\n## Original Request\nPace: rush in the body does not count\n\n## Tasks\n- [ ] 1. a — files: a.js\n`;
const vmd = (verdict, n) => `# Verify: x\nDate: 2026-11-19 · Base: 0000000 · Verdict: ${verdict}\n\n## Checks\n- run ${n}\n\n## Report\nSattva verify: ${PLAN}\n- Task 1 — wrong — a${n}. Repro: x\n\n## Verdict\n${verdict}\n`;

function git(root, args, date) {
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  if (date) Object.assign(env, { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
  const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}
const commit = (root, files, msg, date) => commitAll(root, files, msg, date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {});
// approved: true | false | 'none' (never approved); now: the Pace line in the current plan
function repo({ approvedRush = true, now = true, approved = true, verify = [] } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'ks-rush-'));
  roots.push(root);
  initRepo(root, '-b', 'main');
  commit(root, { [PLAN]: plan('draft', approvedRush) }, 'docs(plan): draft', '2026-11-19T09:00:00Z');
  if (approved) {
    commit(root, { [PLAN]: plan('approved', approvedRush) }, 'docs(plan): approved', '2026-11-19T10:00:00Z');
    commit(root, { [PLAN]: plan('implementing', now) }, 'docs(plan): implementing', '2026-11-19T10:05:00Z');
  } else if (approvedRush !== now) commit(root, { [PLAN]: plan('draft', now) }, 'docs(plan): draft 2', '2026-11-19T09:30:00Z');
  verify.forEach(([v, date], i) => commit(root, { [VERIFY]: vmd(v, i + 1), 'a.js': String(i) }, `docs(verify): x ${i + 1}`, date));
  return root;
}
const run = (root, cmd, { env = {}, cwd = root, plan: p = PLAN } = {}) => {
  const e = { ...process.env, ...env };
  if (!('CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH' in env)) delete e.CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH;
  return spawnSync(process.execPath, [RUSH, cmd, p], { cwd, encoding: 'utf8', env: e });
};
const out = (r) => r.stdout.trim();

test('pace: Pace in the header and in the approval commit → rush', () => {
  assert.equal(out(run(repo(), 'pace')), 'pace: rush');
});
test('pace: Pace added after approval → normal', () => {
  assert.equal(out(run(repo({ approvedRush: false, now: true }), 'pace')), 'pace: normal — added after approval');
});
test('pace: no Pace line now (removed) → normal, even if it was approved with it', () => {
  assert.equal(out(run(repo({ approvedRush: true, now: false }), 'pace')), 'pace: normal — no Pace line');
  assert.equal(out(run(repo({ approvedRush: false, now: false }), 'pace')), 'pace: normal — no Pace line');
});
test('pace: no approval commit → not approved in git', () => {
  assert.equal(out(run(repo({ approved: false }), 'pace')), 'pace: normal — not approved in git');
});
test('pace: spawn depth — unset / 3 / 1', () => {
  const root = repo();
  assert.equal(out(run(root, 'pace')), 'pace: rush');
  assert.equal(out(run(root, 'pace', { env: { CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '3' } })), 'pace: rush');
  assert.equal(out(run(root, 'pace', { env: { CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '1' } })), 'pace: unavailable — CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=1');
});
test('summary: no verify.md → no verdict, 0 runs, time to HEAD', () => {
  const r = out(run(repo(), 'summary'));
  assert.match(r, /^rush: no verdict · с одобрения 0ч 5мин \([0-9a-f]{7}\) · прогонов verify 0$/);
});
test('summary: two FAIL runs → FAIL · 2, time by commits (10:00 → 11:25)', () => {
  const r = out(run(repo({ verify: [['FAIL', '2026-11-19T10:40:00Z'], ['FAIL', '2026-11-19T11:25:00Z']] }), 'summary'));
  assert.match(r, /^rush: FAIL · с одобрения 1ч 25мин \([0-9a-f]{7}\) · прогонов verify 2$/);
});
test('summary: PASS after a FAIL → PASS · 2', () => {
  const r = out(run(repo({ verify: [['FAIL', '2026-11-19T10:40:00Z'], ['PASS', '2026-11-19T12:00:00Z']] }), 'summary'));
  assert.match(r, /^rush: PASS · с одобрения 2ч 0мин \([0-9a-f]{7}\) · прогонов verify 2$/);
});
test('summary: root-relative, absolute and from-a-subfolder plan paths give one result', () => {
  const root = repo({ verify: [['FAIL', '2026-11-19T10:40:00Z'], ['FAIL', '2026-11-19T11:25:00Z']] });
  const a = out(run(root, 'summary'));
  assert.match(a, /прогонов verify 2$/);
  assert.equal(out(run(root, 'summary', { plan: join(root, PLAN) })), a);
  assert.equal(out(run(root, 'summary', { cwd: join(root, 'docs'), plan: 'sattva/2026-11-19-x/plan.md' })), a);
});
test('pace: Pace: agent approved with the plan → agent', () => {
  const root = mkdtempSync(join(tmpdir(), 'ks-rush-'));
  roots.push(root);
  git(root, ['init', '-q', '-b', 'main']);
  const p = (s) => plan(s, false).replace('Done means: x\n', 'Done means: x\nPace: agent\n');
  commit(root, { [PLAN]: p('draft') }, 'docs(plan): draft', '2026-11-19T09:00:00Z');
  commit(root, { [PLAN]: p('approved') }, 'docs(plan): approved', '2026-11-19T10:00:00Z');
  assert.equal(out(run(root, 'pace')), 'pace: agent');
});
test('pace: Status abandoned → normal — abandoned (before approval and Pace checks)', () => {
  const root = repo();
  commit(root, { [PLAN]: plan('abandoned', true) }, 'docs(plan): abandoned', '2026-11-19T11:00:00Z');
  assert.equal(out(run(root, 'pace')), 'pace: normal — abandoned');
});

// agent: intent.md with Pace: agent and the human's verbatim accept in the first accepted commit
const INTENT = 'docs/sattva/2026-12-05-y/intent.md';
const IPLAN = 'docs/sattva/2026-12-05-y/plan.md';
const intent = (status, { agent = true, accept = true } = {}) => `# Intent: y\n\nAuthor: t · Created: 2026-12-05 · Status: ${status}\n${agent ? 'Pace: agent\n' : ''}\n## Original goal\n«y» Pace: agent in the body does not count\n\n## Desired outcome\n- I-1 y\n\n## Decisions log\n${accept ? '- 2026-12-05 accept: «/sattva:intent accept docs/sattva/2026-12-05-y» — эта сессия\n' : ''}`;
// steps: [[status, opts]] committed in order; now: the working-tree text (uncommitted) or undefined
function irepo(steps, { now, plan: planText } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'ks-agent-'));
  roots.push(root);
  git(root, ['init', '-q', '-b', 'main']);
  steps.forEach(([s, o], i) => commit(root, { [INTENT]: intent(s, o) }, `docs(intent): ${i}`, `2026-12-05T0${i + 1}:00:00Z`));
  if (planText) commit(root, { [IPLAN]: planText }, 'docs(plan): y', '2026-12-05T08:00:00Z');
  if (now !== undefined) { mkdirSync(dirname(join(root, INTENT)), { recursive: true }); writeFileSync(join(root, INTENT), now); }
  return root;
}
const agentRun = (root, env) => out(run(root, 'agent', { plan: INTENT, env }));

test('agent: accepted in git with Pace: agent and a verbatim accept → ready', () => {
  assert.equal(agentRun(irepo([['draft'], ['accepted']])), 'agent: ready');
});
test('agent: no Pace: agent line → refused', () => {
  assert.equal(agentRun(irepo([['draft', { agent: false }], ['accepted', { agent: false }]])), 'agent: refused — no Pace: agent line');
});
test('agent: Status not accepted → refused', () => {
  assert.equal(agentRun(irepo([['draft']])), 'agent: refused — not accepted');
});
test('agent: accepted only in the working tree → not accepted in git', () => {
  assert.equal(agentRun(irepo([['draft']], { now: intent('accepted') })), 'agent: refused — not accepted in git');
});
test('agent: Pace: agent added after accept → refused', () => {
  assert.equal(agentRun(irepo([['draft', { agent: false }], ['accepted', { agent: false }], ['accepted']])), 'agent: refused — added after accept');
});
test('agent: first accepted commit has no verbatim accept line → refused', () => {
  assert.equal(agentRun(irepo([['draft', { accept: false }], ['accepted', { accept: false }], ['accepted']])), 'agent: refused — no verbatim accept');
});
test('agent: spawn depth 1 → unavailable', () => {
  assert.equal(agentRun(irepo([['draft'], ['accepted']]), { CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '1' }), 'agent: unavailable — CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=1');
});
test('agent: plan.md next to the intent — abandoned / Pace: normal refuse, draft with Pace: agent is ready', () => {
  const p = (s, pace) => `# Plan: y\n\nLevel: L · Mode: feature · Status: ${s}\n${pace ? `Pace: ${pace}\n` : ''}\n## Original Request\nx\n`;
  assert.equal(agentRun(irepo([['draft'], ['accepted']], { plan: p('abandoned', 'agent') })), 'agent: refused — plan abandoned');
  assert.equal(agentRun(irepo([['draft'], ['accepted']], { plan: p('draft', 'normal') })), 'agent: refused — plan Pace: normal');
  assert.equal(agentRun(irepo([['draft'], ['accepted']], { plan: p('draft', 'agent') })), 'agent: ready');
});

test('errors: no file, not git → rush: <message> on stderr, exit 1', () => {
  const r = run(repo(), 'pace', { plan: 'nope/plan.md' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^rush: no plan/);
  const bare = mkdtempSync(join(tmpdir(), 'ks-rush-bare-'));
  roots.push(bare);
  writeFileSync(join(bare, 'plan.md'), plan('approved', true));
  const g = spawnSync(process.execPath, [RUSH, 'pace', 'plan.md'], { cwd: bare, encoding: 'utf8', env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(bare) } });
  assert.equal(g.status, 1);
  assert.match(g.stderr, /^rush: not a git repository/);
});
