// Ban (intent 2026-12-19-orchestrator-worklist I-4, I-5): the words of a session — «done», «ready» — never close an item of the
// worklist. An item closes by its proof in git; only an item that waits for an action of a person (close = owner) closes by the
// words of the owner, verbatim in « », and only through `close --owner`.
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
const commit = (cwd, f, text) => { mkdirSync(dirname(join(cwd, f)), { recursive: true }); writeFileSync(join(cwd, f), text); git(cwd, 'add', '-A'); git(cwd, 'commit', '-q', '--no-verify', '-m', f); };
const plan = (status) => `# Plan: x\n\nLevel: M · Mode: feature · Status: ${status}\n\n## Tasks\n- [x] 1. a\n`;
function repo(status) {
  const root = mkdtempSync(join(tmpdir(), 'ks-words-')); roots.push(root);
  const dir = join(root, 'repo'); mkdirSync(dir);
  git(dir, 'init', '-q', '-b', 'main');
  commit(dir, PLAN, plan(status));
  return dir;
}
const q = (cwd, ...args) => spawnSync(process.execPath, [QUEUE, ...args], { cwd, encoding: 'utf8' });
const ok = (cwd, ...args) => { const r = q(cwd, ...args); assert.equal(r.status, 0, `${args.join(' ')}: ${r.stderr}`); return r.stdout; };
const refused = (cwd, ...args) => { const r = q(cwd, ...args); assert.equal(r.status, 1, `${args.join(' ')} went through: ${r.stdout}`); return r.stderr; };
const item = (cwd, group, name) => JSON.parse(ok(cwd, 'list'))[group].find((x) => x.name === name);

test('words never close an item that closes by git: the plan is not verified, the item stays open', () => {
  const dir = repo('implementing');
  ok(dir, 'add', 'x', '--by', 'owner', '--done', 'план verified в main', '--who', 'orchestrator', '--close', 'verified', '--ref', PLAN);
  assert.match(refused(dir, 'close', 'x', '--owner', '«сделано»'), /закрывает только git \(verified\) — слова не закрывают/);
  assert.ok(item(dir, 'open', 'x'), 'the item left `open` on words');
});

test('words of a session never close its item, repeated or not', () => {
  const dir = repo('implementing');
  ok(dir, 'add', 's', '--by', 'owner', '--done', 'ветка влита', '--who', 'session', '--close', 'merge');
  for (let i = 0; i < 2; i++) assert.match(refused(dir, 'close', 's', '--owner', '«готово»'), /закрывает только git \(merge\)/);
  assert.ok(JSON.parse(ok(dir, 'list')).ready.some((x) => x.name === 's'), 'the item is no longer waiting for its session');
});

test('an item of the owner closes only by his words in « », verbatim, and is not checked again', () => {
  const dir = repo('implementing');
  ok(dir, 'add', 'o', '--by', 'owner', '--done', 'zip установлен', '--who', 'owner', '--close', 'owner');
  for (const words of ['загрузил', '«»', '«   »', `«${'я'.repeat(160)}»`]) refused(dir, 'close', 'o', '--owner', words);
  refused(dir, 'close', 'o'); // no words at all
  assert.ok(item(dir, 'open', 'o'), 'a refused close changed the item');
  assert.match(ok(dir, 'close', 'o', '--owner', '«загрузил»'), /закрыт — owner: «загрузил»/);
  assert.equal(item(dir, 'done', 'o').proof, 'owner: «загрузил»');
  assert.equal(item(dir, 'done', 'o').proof, 'owner: «загрузил»', 'the next list checked an owner item again');
});

test('an item closes by git only when the plan is verified in main', () => {
  const dir = repo('implementing');
  ok(dir, 'add', 'x', '--by', 'owner', '--done', 'план verified в main', '--who', 'orchestrator', '--close', 'verified', '--ref', PLAN);
  assert.ok(item(dir, 'open', 'x'));
  commit(dir, PLAN, plan('verified'));
  const done = item(dir, 'done', 'x');
  assert.ok(done, 'a verified plan in main did not close the item');
  assert.ok(done.proof.startsWith(`verified ${PLAN} @ `), done.proof);
});
