// owner: part of the test file split for speed (plan fast-tests, Task 9). Helpers shared by the parts: owner-kit.mjs; the tests and their assertions are unchanged.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir, hostname } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { take, beat, release, show, STALE_MS } from '../skills/implement/scripts/owner.mjs';
import { ENV, SCRIPT, X, Y, git, hook, o, plan, recOn, roots, world } from './owner-kit.mjs';

after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });

test('no ghost: a record released on origin does not come back from the local branch', () => {
  const w = world();
  take(X, o(w.a));
  take(X, o(w.b, { force: true }));
  release(X, o(w.b));
  const a2 = join(w.root, 'a2');
  git(w.a, 'worktree', 'add', '-q', a2, '-b', 'w2');
  assert.equal(take(X, o(a2)).ok, true);

  // an inherited record in a local-only commit is not a local write either
  const v = world();
  take(Y, o(v.b));
  git(v.a, 'fetch', '-q', 'origin');
  const pre = join(v.origin, 'hooks');
  hook(pre, 'pre-receive');
  assert.equal(take(X, o(v.a)).remote, 'local'); // a's local commit carries b's Y record
  rmSync(join(pre, 'pre-receive'));
  assert.equal(release(Y, o(v.b)).released, true); // Y released on origin
  assert.equal(show(Y, o(v.a)).owner, null, 'Y stays released for a');
  assert.equal(show(X, o(v.a)).owner.place, 'local a', 'the local write of a is still seen');
});

test('push skips the user pre-push hook (--no-verify)', () => {
  const w = world();
  hook(join(w.a, '.git', 'hooks'), 'pre-push');
  assert.equal(take(X, o(w.a)).remote, 'pushed');
});

test('I-10: only sattva/owners changes; main, the work branch and the work tree stay as they were', () => {
  const w = world();
  const main = git(w.a, 'rev-parse', 'origin/main');
  const head = git(w.a, 'rev-parse', 'HEAD');
  take(X, o(w.a));
  beat(X, o(w.a));
  release(X, o(w.a));
  git(w.a, 'fetch', '-q', 'origin');
  assert.equal(git(w.a, 'rev-parse', 'origin/main'), main);
  assert.equal(git(w.a, 'rev-parse', 'HEAD'), head);
  assert.equal(git(w.a, 'status', '--porcelain'), '');
  assert.equal(git(w.a, 'log', '-1', '--format=%an <%ae>', 'origin/sattva/owners'), 'sattva <sattva@invalid>');
});

test('I-11: the record holds no machine name or path; keys exactly', () => {
  const w = world();
  take(X, o(w.a));
  const raw = git(w.a, 'show', 'origin/sattva/owners:2026-11-01-x.json');
  assert.deepEqual(Object.keys(JSON.parse(raw)), ['plan', 'place', 'branch', 'stage', 'since', 'beat']);
  assert.ok(!raw.includes(hostname()), 'no hostname');
  assert.ok(!raw.includes(w.root.replace(/\\/g, '/')) && !raw.includes(w.root), 'no path');
});

test('I-12: SATTVA_GATES=off turns the guard off and writes nothing', () => {
  const w = world();
  const env = { ...ENV, SATTVA_GATES: 'off' };
  for (const f of [take, beat, release, show]) assert.deepEqual(f(X, o(w.a, { env })), { ok: true, off: true });
  assert.equal(git(w.a, 'ls-remote', 'origin', 'sattva/owners'), '');
  assert.equal(spawnSync('git', ['-C', w.a, 'rev-parse', '-q', '--verify', 'refs/heads/sattva/owners']).status, 1);
});

test('detached HEAD: branch is `HEAD`, a commit does not lose ownership; beat without a record writes the stage', () => {
  const w = world();
  const d = w.clone('d');
  git(d, 'checkout', '-q', '--detach');
  assert.equal(take(X, o(d)).ok, true);
  assert.equal(recOn(d, 'origin/sattva/owners').branch, 'HEAD');
  writeFileSync(join(d, 'f.txt'), '1');
  git(d, 'add', '-A');
  git(d, 'commit', '-qm', 'task');
  assert.deepEqual(beat(X, o(d)), { ok: true, remote: 'pushed' });
  assert.equal(beat(Y, o(d, { stage: 'fix' })).ok, true);
  assert.equal(recOn(d, 'origin/sattva/owners', '2026-11-02-y').stage, 'fix');
});

test('a relative plan path resolves from cwd; show reports mine and live', () => {
  const w = world();
  take(X, o(w.a));
  assert.deepEqual(show(X, o(w.a)), { owner: recOn(w.a, 'origin/sattva/owners'), mine: true, live: true });
  const s = show(X, o(w.b, { offline: true }));
  assert.equal(s.owner, null, 'offline reads only local refs (b never fetched)');
  assert.equal(spawnSync('git', ['-C', w.b, 'rev-parse', '-q', '--verify', 'refs/remotes/origin/sattva/owners']).status, 1, 'offline writes no ref');
  assert.equal(show(X, o(w.b)).mine, false);
});

test('CLI: exit 0 / 3 / 1 and one JSON line', () => {
  const w = world();
  const cli = (cwd, ...a) => spawnSync(process.execPath, [SCRIPT, ...a], { cwd, encoding: 'utf8', env: ENV });
  const a = cli(w.a, 'take', X, '--stage', 'implement');
  assert.equal(a.status, 0, a.stderr);
  assert.equal(JSON.parse(a.stdout).ok, true);
  const b = cli(w.b, 'take', X, '--stage', 'fix');
  assert.equal(b.status, 3);
  assert.equal(JSON.parse(b.stdout).owner.place, 'local a');
  assert.equal(cli(w.b, 'take', X, '--stage', 'fix', '--force').status, 0);
  assert.equal(cli(w.a, 'beat', X, '--stage', 'implement').status, 3);
  assert.equal(cli(w.a, 'show', X).status, 0);
  const bad = cli(w.a, 'grab', X);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /^owner: /);
  assert.equal(cli(w.a, 'take', X).status, 1, '--stage is required');
  assert.match(cli(w.a, 'take', 'docs/sattva/nope/plan.md', '--stage', 'fix').stderr, /owner: no plan\.md/);
  assert.equal(cli(w.b, 'release', X).status, 0);
});
