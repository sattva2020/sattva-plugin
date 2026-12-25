// Regression (verify review 1): git pathspecs of queue.mjs are relative to the folder it runs in. Run from a subfolder of the
// repository, a closed `file` / `verified` item must stay `done` and the `## Применение` sections must be listed with
// root-relative paths, exactly as from the root.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const QUEUE = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'sessions', 'scripts', 'queue.mjs');
const PLAN = 'docs/sattva/x/plan.md';
const roots = [];
after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
const git = (cwd, ...a) => { const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
const put = (cwd, f, text) => { mkdirSync(dirname(join(cwd, f)), { recursive: true }); writeFileSync(join(cwd, f), text); };
const q = (cwd, ...args) => { const r = spawnSync(process.execPath, [QUEUE, ...args], { cwd, encoding: 'utf8' }); assert.equal(r.status, 0, `${args.join(' ')}: ${r.stderr}`); return r.stdout; };

function repo() {
  const root = mkdtempSync(join(tmpdir(), 'ks-sub-')); roots.push(root);
  const dir = join(root, 'repo'); mkdirSync(dir);
  git(dir, 'init', '-q', '-b', 'main');
  put(dir, PLAN, '# Plan: x\n\nLevel: M · Mode: feature · Status: verified\n\n## Tasks\n- [x] 1. a\n');
  put(dir, 'CHANGELOG.md', '# c\n');
  put(dir, 'docs/guide.md', '# g\n\n## Применение\ntext\n');
  put(dir, 'skills/sub/a.md', '# a\n\n## Применение\ntext\n');
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '--no-verify', '-m', 'init');
  return dir;
}

test('from a subfolder a closed item stays done', () => {
  const dir = repo();
  q(dir, 'add', 'v', '--by', 'owner', '--done', 'plan verified', '--who', 'orchestrator', '--close', 'verified', '--ref', PLAN);
  q(dir, 'add', 'f', '--by', 'owner', '--done', 'file in main', '--who', 'orchestrator', '--close', 'file', '--ref', 'CHANGELOG.md');
  const names = (cwd) => JSON.parse(q(cwd, 'list')).done.map((x) => x.name).sort();
  assert.deepEqual(names(dir), ['f', 'v'], 'the root run did not close the items');
  assert.deepEqual(names(join(dir, 'skills')), ['f', 'v'], 'a run from a subfolder reopened a closed item');
});

test('from a subfolder the sections without an item are listed by root-relative paths', () => {
  const dir = repo();
  const out = q(join(dir, 'skills'), 'digest');
  assert.match(out, /docs\/guide\.md, skills\/sub\/a\.md/, `a section is not listed by its root-relative path: ${out}`);
  assert.doesNotMatch(out, /\.\./, out);
});

test('from a subfolder a skipped section is not reported', () => {
  const dir = repo();
  q(join(dir, 'skills'), 'skip', 'docs/guide.md#Применение', 'no');
  q(dir, 'skip', 'skills/sub/a.md#Применение', 'no');
  const out = q(join(dir, 'skills', 'sub'), 'digest');
  assert.match(out, /без пункта 0/, `a skipped section is still reported: ${out}`);
});
