// owner: part of the test file split for speed (plan fast-tests, Task 9). Helpers shared by the parts: owner-kit.mjs; the tests and their assertions are unchanged.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir, hostname } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { take, beat, release, show, STALE_MS } from '../skills/implement/scripts/owner.mjs';
import { ENV, T0, X, Y, git, hook, o, plan, recOn, roots, world } from './owner-kit.mjs';

after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });

test('I-1: a second session on a live plan is refused with place, branch, stage and since; cloud place', () => {
  const w = world();
  const r1 = take(X, o(w.a));
  assert.equal(r1.ok, true);
  assert.equal(r1.remote, 'pushed');
  const r2 = take(X, o(w.b, { now: T0 + 60000 }));
  assert.equal(r2.ok, false);
  assert.equal(r2.stale, false);
  assert.equal(r2.owner.place, 'local a');
  assert.equal(r2.owner.branch, 'main');
  assert.equal(r2.owner.stage, 'implement');
  assert.equal(r2.owner.since, new Date(T0).toISOString());
  assert.equal(take(Y, o(w.b)).ok, true, 'another plan is free');

  const c = take(Y, o(w.a, { env: { ...ENV, CLAUDE_CODE_REMOTE: 'true', CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_x' } }));
  assert.equal(c.ok, false, 'Y is held by local b');
  const w2 = world();
  assert.equal(take(X, o(w2.a, { env: { ...ENV, CLAUDE_CODE_REMOTE: 'true', CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_x' } })).ok, true);
  assert.equal(take(X, o(w2.b)).owner.place, 'cloud cse_x');
});

test('I-2: --force takes over; the old owner gets `taken` on beat', () => {
  const w = world();
  take(X, o(w.a));
  const f = take(X, o(w.b, { force: true, stage: 'fix', now: T0 + 1000 }));
  assert.equal(f.ok, true);
  assert.equal(f.took_over.place, 'local a');
  const b = beat(X, o(w.a, { now: T0 + 2000 }));
  assert.equal(b.ok, false);
  assert.equal(b.taken, true);
  assert.equal(b.owner.place, 'local b');
  assert.equal(b.owner.stage, 'fix');
  assert.equal(b.owner.since, new Date(T0 + 1000).toISOString(), 'since = the moment of the takeover');
});

test('I-3: no beat for more than 2 h → stale; beat moves beat, keeps since', () => {
  const w = world();
  take(X, o(w.a));
  assert.equal(take(X, o(w.b, { now: T0 + STALE_MS + 60000 })).stale, true);
  assert.equal(take(X, o(w.b, { now: T0 + STALE_MS - 60000 })).stale, false);
  assert.equal(beat(X, o(w.a, { now: T0 + 3600000 })).ok, true);
  const rec = recOn(w.a, 'origin/sattva/owners');
  assert.equal(rec.beat, new Date(T0 + 3600000).toISOString());
  assert.equal(rec.since, new Date(T0).toISOString());
  assert.equal(take(X, o(w.b, { now: T0 + STALE_MS + 60000 })).stale, false, 'the beat keeps it alive');
  assert.equal(show(X, o(w.b, { now: T0 + 3600000 + STALE_MS + 1 })).live, false);
});

test('I-4: release removes the file; a foreign record stays without --any', () => {
  const w = world();
  take(X, o(w.a));
  assert.deepEqual(release(X, o(w.b)), { ok: true, released: false, owner: recOn(w.a, 'origin/sattva/owners') });
  assert.ok(recOn(w.b, 'origin/sattva/owners'), 'foreign record kept');
  assert.equal(release(X, o(w.a)).released, true);
  assert.doesNotMatch(git(w.a, 'ls-tree', '--name-only', 'origin/sattva/owners'), /2026-11-01-x/);
  assert.equal(take(X, o(w.b)).ok, true);
  assert.equal(release(X, o(w.a, { any: true })).released, true, '--any removes a foreign record');
  assert.deepEqual(release(X, o(w.a)), { ok: true, released: false });
});

test('I-5: same place and branch = the same owner; another branch in the same folder is not', () => {
  const w = world();
  take(X, o(w.a));
  const again = take(X, o(w.a, { now: T0 + 5000, stage: 'fix' }));
  assert.equal(again.ok, true);
  const rec = recOn(w.a, 'origin/sattva/owners');
  assert.equal(rec.since, new Date(T0).toISOString(), 'since kept');
  assert.equal(rec.stage, 'fix');
  git(w.a, 'checkout', '-q', '-b', 'other');
  assert.equal(take(X, o(w.a)).ok, false);
});

test('I-6: of two takes on the same tip exactly one wins', () => {
  const w = world();
  assert.equal(take(X, o(w.a)).ok, true);
  const r = take(X, o(w.b, { fetch: false })); // b decides on its old (empty) tip, the push is refused, the retry sees a
  assert.equal(r.ok, false);
  assert.equal(r.owner.place, 'local a');
});

test('I-9: no origin → local mark + warning, seen by another worktree; refused push → local branch', () => {
  const w = world({ remote: false });
  const r = take(X, o(w.seed));
  assert.equal(r.ok, true);
  assert.equal(r.remote, 'local');
  assert.match(r.warning, /нет origin/);
  const wt = join(w.root, 'wt2');
  git(w.seed, 'worktree', 'add', '-q', wt, '-b', 'w2');
  const s = take(X, o(wt));
  assert.equal(s.ok, false);
  assert.equal(s.owner.place, 'local seed');

  const v = world();
  hook(join(v.origin, 'hooks'), 'pre-receive');
  const p = take(X, o(v.a));
  assert.equal(p.ok, true);
  assert.equal(p.remote, 'local');
  assert.match(p.warning, /push в origin не прошёл/);
  assert.equal(recOn(v.a, 'sattva/owners').place, 'local a');
});

test('I-9: a refused push on an existing origin branch keeps the earlier local records', () => {
  const w = world();
  take(Y, o(w.b)); // the branch exists on origin
  git(w.a, 'fetch', '-q', 'origin');
  hook(join(w.origin, 'hooks'), 'pre-receive');
  assert.equal(take(X, o(w.a)).remote, 'local');
  const a2 = join(w.root, 'a2');
  const a3 = join(w.root, 'a3');
  git(w.a, 'worktree', 'add', '-q', a2, '-b', 'w2');
  git(w.a, 'worktree', 'add', '-q', a3, '-b', 'w3');
  assert.equal(release(Y, o(a2, { any: true })).remote, 'local'); // another local write on top
  const r = take(X, o(a3));
  assert.equal(r.ok, false, 'X written offline by a is still seen');
  assert.equal(r.owner.place, 'local a');
});
