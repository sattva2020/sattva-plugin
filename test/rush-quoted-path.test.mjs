// git prints a non-ASCII path quoted and octal-escaped ("docs/\320\267…") unless core.quotePath is off, and the default is
// on. rush.mjs takes the old name of a moved file from that output, so it must not depend on the user's setting.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RUSH = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'implement', 'scripts', 'rush.mjs');
const roots = [];
after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });

function git(root, ...args) {
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}
const run = (root, cmd, file) => {
  const env = { ...process.env };
  delete env.CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH;
  const r = spawnSync(process.execPath, [RUSH, cmd, file], { cwd: root, encoding: 'utf8', env });
  return (r.stdout + r.stderr).trim();
};
const INTENT = '# Intent: y\n\nAuthor: t · Created: 2026-12-05 · Status: accepted\nGoal check: matches\nPace: agent\n\n## Original goal\nцель\n\n## Desired outcome\n- I-1 y\n\n## Decisions log\n- 2026-12-05 accept: «да» — эта сессия\n';
const PLAN = '# Plan: y\n\nLevel: L · Mode: feature · Status: approved\nPace: agent\n\n## Original Request\nцель\n\n## Tasks\n- [ ] 1. a — files: a.js\n';

for (const [name, from, to] of [
  ['from a non-ASCII folder', 'docs/задача', 'docs/task'],
  ['between non-ASCII folders', 'docs/задача', 'docs/другая задача'],
]) {
  test(`a move ${name} keeps the accept and the approval with git's default core.quotePath`, () => {
    const root = mkdtempSync(join(tmpdir(), 'ks-quote-'));
    roots.push(root);
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'config', 'core.quotePath', 'true'); // the default, against a user's global `false`
    mkdirSync(join(root, from), { recursive: true });
    writeFileSync(join(root, from, 'intent.md'), INTENT);
    writeFileSync(join(root, from, 'plan.md'), PLAN);
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '--no-verify', '-m', 'x');
    const own = git(root, 'rev-parse', 'HEAD');
    git(root, 'mv', from, to);
    git(root, 'commit', '-q', '--no-verify', '-m', 'move');
    // the case proves something only when git itself quotes the old name
    assert.match(git(root, 'log', '--follow', '--name-status', '--format=', '-1', '--', `${to}/intent.md`), /^R\d+\t"docs\/\\320/);
    assert.equal(run(root, 'agent', `${to}/intent.md`), 'agent: ready');
    assert.equal(run(root, 'pace', `${to}/plan.md`), 'pace: agent');
    assert.match(run(root, 'summary', `${to}/plan.md`), new RegExp(`\\(${own.slice(0, 7)}\\)`));
  });
}
