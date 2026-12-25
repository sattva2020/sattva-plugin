// env-stubs: variables the project needs and this machine does not have, seen before the run (plan verify-cost, Task 4).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { repo, put, commit, plan, PLAN, SCRIPT, roots } from './verify-collect-kit.mjs';
import { git } from '../skills/verify/scripts/collect.mjs';
import { fit, required, stubs, unsetIn } from '../skills/verify/scripts/env-stubs.mjs';

const STUBS = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'verify', 'scripts', 'env-stubs.mjs');
after(() => { for (const d of roots) try { rmSync(d, { recursive: true, force: true }); } catch { /* Windows file locks */ } });

const SCHEMA = "export const s = z.object({\n  API_URL: z.string().url(),\n  OPT_KEY: z\n    .string()\n    .refine((v) => v, {\n      message: 'x',\n    })\n    .optional(),\n});\n";
const CLIENT = "const K = process.env.ANON_KEY;\nif (!K) console.error('Missing API_URL or ANON_KEY env vars');\n";
const CLEAN = { ...process.env }; // the tests' own environment without the names used here
for (const k of ['API_URL', 'ANON_KEY', 'OPT_KEY', 'OTHER_TOKEN']) delete CLEAN[k];

function sources(extra = {}, crlf = false) {
  const root = repo();
  const eol = (s) => (crlf ? s.replace(/\n/g, '\r\n') : s);
  commit(root, { 'schema.ts': eol(SCHEMA), 'client.js': eol(CLIENT), [PLAN]: plan(), ...extra }, 'start');
  return root;
}
const names = (root) => [...new Set(required(root).map((x) => x.name))].sort();
const cliIn = (root, ...a) => spawnSync(process.execPath, [STUBS, ...a], { cwd: root, encoding: 'utf8', env: CLEAN });
const collect = (root) => spawnSync(process.execPath, [SCRIPT, PLAN], { cwd: root, encoding: 'utf8', env: CLEAN }).stdout;

test('1 the rule finds required names, not optional ones', () => {
  assert.deepEqual(names(sources()), ['ANON_KEY', 'API_URL']);
});
test('2 the same with CRLF sources', () => {
  assert.deepEqual(names(sources({}, true)), ['ANON_KEY', 'API_URL']);
});
test('3 no stub over a set variable, after off, for a live test, next to a .env file', () => {
  const root = sources();
  assert.deepEqual(stubs(root, { API_URL: 'x' }).names, ['ANON_KEY']);
  cliIn(root, 'off', 'ANON_KEY');
  assert.deepEqual(stubs(root, {}).names, ['API_URL']);
  put(root, { 'a.test.js': "describe.skipIf(!process.env.API_URL)('live', () => {});\n" }); git(root, 'add', '-A');
  assert.deepEqual(stubs(root, {}).names, []);
  const other = sources();
  put(other, { '.env.local': '' });
  assert.deepEqual(stubs(other, {}).names, []);
  const guarded = sources({ 'b.test.js': "const canRun =\n  !!process.env.API_URL;\ndescribe.skipIf(!canRun)('live', () => {});\nprocess.env.ANON_KEY = 'x';\n" });
  assert.deepEqual(stubs(guarded, {}).names, ['ANON_KEY'], 'a guard through a constant');
});
test('4 a .env file is never opened', () => {
  const root = sources();
  mkdirSync(join(root, '.env')); // a directory: opening it would throw
  assert.deepEqual(stubs(root, {}).names, []);
});
test('5 collect runs the tests once, green, and prints names only', () => {
  const root = sources({ 'package.json': '{"scripts":{"test":"node t.cjs"}}',
    't.cjs': "new URL(process.env.API_URL); if ((process.env.ANON_KEY || '').length < 20) process.exit(1);\n" });
  const out = collect(root);
  assert.match(out, /^env: placeholders for ANON_KEY, API_URL \(not set here; values stay on this machine\)$/m);
  assert.match(out, /^test: npm test → pass$/m);
  assert.doesNotMatch(out, /placeholder-not-a-real|54321/);
  assert.match(collect(root), /^test: npm test → pass \(reused: /m, 'the placeholders that fit are the same ones next time');
});
test('6 a stub that fit is remembered for another worktree of the repository', () => {
  const root = sources();
  fit(root, ['ANON_KEY', 'API_URL']);
  const second = join(mkdtempSync(join(tmpdir(), 'ks-env-')), 'second'); roots.push(dirname(second));
  git(root, 'worktree', 'add', '-q', '--detach', second);
  rmSync(join(second, 'client.js')); rmSync(join(second, 'schema.ts')); // the rule finds nothing there
  assert.deepEqual(names(second), []);
  assert.deepEqual(stubs(second, {}).names.sort(), ['ANON_KEY', 'API_URL']);
});
test('7 set refuses a value that may be real', () => {
  const root = sources();
  const bad = cliIn(root, 'set', 'ANON_KEY=sk-live-4f9a8b7c6d5e');
  assert.match(bad.stdout, /^refused: /);
  assert.doesNotMatch(bad.stdout + bad.stderr, /4f9a8b7c/, 'the refused value is not repeated');
  const own = 'placeholder'.repeat(4);
  const ok = cliIn(root, 'set', `ANON_KEY=${own}`);
  assert.match(ok.stdout, /^set: ANON_KEY$/m);
  assert.equal(stubs(root, {}).env.ANON_KEY, own);
  const list = cliIn(root, 'list').stdout;
  assert.match(list, /^ANON_KEY — placeholder \(set by hand\)/m);
  assert.doesNotMatch(list, /placeholderplaceholder/);
});
test('8 a red run that names an unset variable says so', () => {
  const root = sources({ '.env.example': 'OTHER_TOKEN=\nAPI_URL=\n', 'package.json': '{"scripts":{"test":"node t.cjs"}}',
    't.cjs': "console.error('OTHER_TOKEN is not defined'); process.exit(1);\n" });
  assert.match(collect(root), /^env: the output names unset variables: OTHER_TOKEN$/m);
  assert.deepEqual(unsetIn('needs OTHER_TOKEN and MY_OTHER_TOKEN2', root, { OTHER_TOKEN: 'x' }), []);
});
test('9 nothing to say: one line, and no placeholder for build and lint', () => {
  const root = repo();
  commit(root, { 'a.js': '1', [PLAN]: plan() }, 'start');
  assert.match(collect(root), /^env: nothing missing$/m);
  const b = sources({ 'package.json': '{"scripts":{"build":"node b.cjs"}}', 'b.cjs': 'if (process.env.API_URL) process.exit(1);\n' });
  assert.match(collect(b), /^build: npm run build → pass$/m);
});
