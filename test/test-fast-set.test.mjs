// The fast test set and the test lock in package.json (plan verify-infra, Task 7).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SLOW, fastFiles } from './run-fast.mjs';

const TEST = dirname(fileURLToPath(import.meta.url));
const ROOT = join(TEST, '..');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

test('every name of SLOW is a file of test/', () => {
  for (const f of SLOW) assert.ok(existsSync(join(TEST, f)), f);
});

test('fastFiles: this file and every other *.test.mjs but SLOW; run-fast.mjs is not a test', () => {
  const names = fastFiles(TEST).map((f) => f.replace(/\\/g, '/').split('/').pop());
  assert.ok(names.includes('test-fast-set.test.mjs'));
  assert.ok(!names.includes('run-fast.mjs'));
  for (const s of SLOW) assert.ok(!names.includes(s), s);
  assert.deepEqual([...names].sort(), names);
});

test('package.json: the three test commands go through test-lock.mjs and test/run.mjs; no dependencies', () => {
  assert.equal(pkg.scripts.test, 'node skills/verify/scripts/test-lock.mjs node test/run.mjs');
  assert.equal(pkg.scripts['test:fast'], 'node skills/verify/scripts/test-lock.mjs node test/run.mjs --fast');
  assert.equal(pkg.scripts['test:full'], 'node skills/verify/scripts/test-lock.mjs node test/run.mjs --all');
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.devDependencies, undefined);
});

test('run.mjs starts every file with test-env.mjs, which imports feedback-off.mjs', () => {
  assert.ok(readFileSync(join(TEST, 'run.mjs'), 'utf8').includes("execArgv: ['--import', './test/test-env.mjs']"));
  assert.match(readFileSync(join(TEST, 'test-env.mjs'), 'utf8'), /^import '\.\/feedback-off\.mjs';$/m);
});

test('CI runs on ubuntu, windows and macOS', () => {
  const ci = readFileSync(join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  for (const os of ['ubuntu-latest', 'windows-latest', 'macos-latest']) assert.ok(ci.includes(os), os);
});

test('CI still runs the full npm test', () => {
  assert.match(readFileSync(join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8'), /^\s*- run: npm test\s*$/m);
});
