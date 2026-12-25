// rush.mjs reads the approval / accept from the file's own history: through a move of the task folder, never through a
// copy — `git log --follow` takes a new file that looks like a neighbour's for its copy. `pace`, `agent` and `summary`
// share that walk.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RUSH = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'implement', 'scripts', 'rush.mjs');
const OLD = 'docs/sattva/2026-12-01-t';
const NEW = 'docs/sattva/2026-12-02-u';
const roots = [];
after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });

function repo() {
  const root = mkdtempSync(join(tmpdir(), 'ks-hist-'));
  roots.push(root);
  git(root, 'init', '-q', '-b', 'main');
  return root;
}
function git(root, ...args) {
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}
function commit(root, files) {
  for (const [f, body] of Object.entries(files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), body); }
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '--no-verify', '-m', 'x');
  return git(root, 'rev-parse', 'HEAD');
}
const run = (root, cmd, file) => {
  const env = { ...process.env };
  delete env.CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH;
  const r = spawnSync(process.execPath, [RUSH, cmd, file], { cwd: root, encoding: 'utf8', env });
  return (r.stdout + r.stderr).trim();
};
const BODY = 'Одна и та же длинная строка, чтобы git считал файлы похожими.\n'.repeat(12);
const intent = ({ pace = true, accept = true, status = 'accepted', outcome = 'y' } = {}) => `# Intent: y\n\nAuthor: t · Created: 2026-12-05 · Status: ${status}\nGoal check: matches\n${pace ? 'Pace: agent\n' : ''}\n## Original goal\n${BODY}\n## Desired outcome\n- I-1 ${outcome}\n\n## Decisions log\n${accept ? '- 2026-12-05 accept: «да» — эта сессия\n' : ''}`;
const plan = (status, pace = 'agent') => `# Plan: y\n\nLevel: L · Mode: feature · Status: ${status}\n${pace ? `Pace: ${pace}\n` : ''}\n## Original Request\n${BODY}\n## Tasks\n- [ ] 1. a — files: a.js\n`;
// the case proves something only when git itself calls the new file a copy
const isCopy = (root, file) => assert.match(git(root, 'log', '--follow', '--name-status', '--format=', '-1', '--', file), /^C\d+\t/);

test('agent: a copy of a signed neighbour, without its own accept → no verbatim accept', () => {
  const root = repo();
  commit(root, { [`${OLD}/intent.md`]: intent() });
  commit(root, { [`${NEW}/intent.md`]: intent({ accept: false }) });
  isCopy(root, `${NEW}/intent.md`);
  assert.equal(run(root, 'agent', `${NEW}/intent.md`), 'agent: refused — no verbatim accept');
});
test('agent: a signed intent that looks like an unsigned neighbour → ready', () => {
  const root = repo();
  commit(root, { [`${OLD}/intent.md`]: intent({ pace: false }) });
  commit(root, { [`${NEW}/intent.md`]: intent() });
  isCopy(root, `${NEW}/intent.md`);
  assert.equal(run(root, 'agent', `${NEW}/intent.md`), 'agent: ready');
});
test('pace: a draft plan that looks like an approved neighbour → not approved in git', () => {
  const root = repo();
  commit(root, { [`${OLD}/plan.md`]: plan('approved') });
  commit(root, { [`${NEW}/plan.md`]: plan('draft') });
  isCopy(root, `${NEW}/plan.md`);
  assert.equal(run(root, 'pace', `${NEW}/plan.md`), 'pace: normal — not approved in git');
});
test('pace, summary: an approved plan that looks like a neighbour without Pace → its own approval', () => {
  const root = repo();
  commit(root, { [`${OLD}/plan.md`]: plan('approved', null) });
  const own = commit(root, { [`${NEW}/plan.md`]: plan('approved') });
  isCopy(root, `${NEW}/plan.md`);
  assert.equal(run(root, 'pace', `${NEW}/plan.md`), 'pace: agent');
  assert.match(run(root, 'summary', `${NEW}/plan.md`), new RegExp(`\\(${own.slice(0, 7)}\\)`));
});
test('a real move of the task folder keeps the accept and the approval made under the old name', () => {
  const root = repo();
  commit(root, { [`${OLD}/intent.md`]: intent({ status: 'draft', accept: false }) });
  commit(root, { [`${OLD}/intent.md`]: intent(), [`${OLD}/plan.md`]: plan('draft') });
  const own = commit(root, { [`${OLD}/plan.md`]: plan('approved') });
  git(root, 'mv', OLD, NEW);
  commit(root, {});
  commit(root, { [`${NEW}/plan.md`]: plan('implementing') });
  assert.equal(run(root, 'agent', `${NEW}/intent.md`), 'agent: ready');
  assert.equal(run(root, 'pace', `${NEW}/plan.md`), 'pace: agent');
  assert.match(run(root, 'summary', `${NEW}/plan.md`), new RegExp(`\\(${own.slice(0, 7)}\\)`));
});
test('a Pace line added after the accept stays refused after a move', () => {
  const root = repo();
  commit(root, { [`${OLD}/intent.md`]: intent({ pace: false }) });
  git(root, 'mv', OLD, NEW);
  commit(root, {});
  commit(root, { [`${NEW}/intent.md`]: intent() });
  assert.equal(run(root, 'agent', `${NEW}/intent.md`), 'agent: refused — added after accept');
});
test('an intent deleted in git and only left in the working tree → not accepted in git', () => {
  const root = repo();
  commit(root, { [`${OLD}/intent.md`]: intent(), 'a.txt': 'a' });
  git(root, 'rm', '-q', '--cached', `${OLD}/intent.md`);
  git(root, 'commit', '-q', '--no-verify', '-m', 'x');
  assert.equal(run(root, 'agent', `${OLD}/intent.md`), 'agent: refused — not accepted in git');
});
