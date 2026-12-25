// The per-file test record and the read tracing (plan fast-tests, Tasks 2 and 3): keys, validity, and what the tracer sees.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, cpSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, dirname, delimiter } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { dirLink } from './dir-link.mjs';
import * as rec from './test-record.mjs';
import { commitAll, gitStep, initRepo } from './git-copies.mjs';

const TEST = dirname(fileURLToPath(import.meta.url));
const dirs = [];
const tmp = (p = 'ks-rec-') => { const d = mkdtempSync(join(tmpdir(), p)); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const git = (cwd, ...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8' });
const put = (root, f, text) => { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), text); };

// a repository with code, two documents, two tests and a package.json; the record lives in its git dir
function repo() {
  const root = join(tmp(), 'main');
  mkdirSync(root);
  initRepo(root, '-b', 'main');
  gitStep(root, ['config', 'core.autocrlf', 'false']); // a worktree must check out the bytes that were written
  commitAll(root, {
    'skills/x.mjs': 'export const x = 1;\n',
    'docs/a.md': 'a\n',
    'docs/c.md': 'c\n',
    'test/a.test.mjs': 'a\n',
    'test/b.test.mjs': 'b\n',
    'package.json': '{\n  "name": "p",\n  "version": "1.0.0"\n}\n',
    '.claude-plugin/plugin.json': '{ "version": "1.0.0" }\n',
  }, 'init');
  return root;
}
const cur = (root, name, over = {}) => {
  const files = rec.listFiles(root);
  return { root, env: rec.envKey(), base: rec.baseHash(root), test: rec.testHash(root, name), all: () => rec.allHash(root, files), ...over };
};
const entry = (root, name, { reads = [], opaque = [], date = new Date().toISOString() } = {}) => {
  const c = cur(root, name);
  return { env: c.env, base: c.base, test: c.test, reads: rec.readFacts(root, Object.fromEntries(reads.map((r) => [r, '']))), opaque, ...(opaque.length ? { all: c.all() } : {}), commit: 'abc', dirty: false, date, ms: 1, counts: { tests: 1, pass: 1, skip: 0, todo: 0 } };
};
const ok = (root, name, e, now = Date.now(), over = {}) => rec.valid(e, now, cur(root, name, over));

test('no file has a class of its own: a document, a script or a workflow cancels the entry that read it, and only that one', () => {
  const root = repo(), plain = entry(root, 'b.test.mjs');
  for (const p of ['docs/a.md', 'README.md', '.github/workflows/ci.yml', 'skills/x.mjs', 'hooks/h.mjs', 'agents/a.md', 'test/fixtures/f.md']) {
    put(root, p, 'one\n');
    const reader = entry(root, 'a.test.mjs', { reads: [p] });
    put(root, p, 'two\n');
    assert.equal(ok(root, 'a.test.mjs', reader), 'read file changed', p);
    assert.equal(ok(root, 'b.test.mjs', plain), true, p);
  }
});

test('load: no record, garbage and a foreign version are "no record" / "record unreadable"; save is atomic and readable', () => {
  const root = repo();
  assert.equal(rec.load(root).reason, 'no record');
  const p = rec.recordPath(root);
  writeFileSync(p, '{ not json');
  assert.equal(rec.load(root).reason, 'record unreadable');
  writeFileSync(p, JSON.stringify({ version: 1, files: {} }));
  assert.equal(rec.load(root).reason, 'record unreadable');
  const r = { files: {} };
  rec.put(r, 'a.test.mjs', entry(root, 'a.test.mjs'));
  rec.save(root, r);
  assert.deepEqual(Object.keys(rec.load(root).files), ['a.test.mjs']);
  assert.equal(existsSync(`${p}.${process.pid}.tmp`), false);
});

test('recordPath: one absolute path for the main folder and a linked worktree, inside the git dir; git status stays clean', () => {
  const root = repo();
  const wt = join(tmp(), 'wt');
  assert.equal(git(root, 'worktree', 'add', '-q', '--detach', wt).status, 0);
  assert.equal(rec.recordPath(wt), rec.recordPath(root));
  assert.ok(rec.recordPath(root).replace(/\\/g, '/').includes('/.git/'));
  rec.save(root, { files: { 'a.test.mjs': [entry(root, 'a.test.mjs')] } });
  assert.equal(git(root, 'status', '--porcelain').stdout, '');
  assert.equal(git(wt, 'status', '--porcelain').stdout, '');
  // a second worktree without changes: the entry is valid there too
  assert.equal(rec.valid(rec.load(wt).files['a.test.mjs'][0], Date.now(), cur(wt, 'a.test.mjs')), true);
});

test('SATTVA_TEST_RECORD changes the path, not the env key', () => {
  const root = repo();
  const before = rec.envKey();
  process.env.SATTVA_TEST_RECORD = join(tmp(), 'r.json');
  try {
    assert.equal(rec.recordPath(root), process.env.SATTVA_TEST_RECORD);
    assert.deepEqual(rec.envKey(), before);
  } finally { delete process.env.SATTVA_TEST_RECORD; }
});

test('valid: a fresh entry is valid; every reason has its own scenario', () => {
  const root = repo();
  const e = entry(root, 'a.test.mjs');
  assert.equal(ok(root, 'a.test.mjs', e), true);
  assert.equal(ok(root, 'a.test.mjs', { ...e, date: new Date(Date.now() - 8 * 86400e3).toISOString() }), 'older than 7 days');
  const c = rec.envKey();
  assert.match(rec.valid(e, Date.now(), { ...cur(root, 'a.test.mjs'), env: rec.envKey({ node: 'v1.0.0' }) }), /^other node v/);
  assert.match(rec.valid(e, Date.now(), { ...cur(root, 'a.test.mjs'), env: rec.envKey({ git: 'git version 0' }) }), /^other git /);
  assert.match(rec.valid(e, Date.now(), { ...cur(root, 'a.test.mjs'), env: rec.envKey({ platform: 'plan9-x' }) }), /^other platform /);
  assert.equal(rec.valid(e, Date.now(), { ...cur(root, 'a.test.mjs'), env: rec.envKey({ vars: ['SATTVA_X=1'] }) }), 'other env');
  assert.equal(typeof c.git, 'string');
});

test('valid: a change of the runner cancels every entry; a change of code or of another test only the readers of it', () => {
  const root = repo();
  const a = entry(root, 'a.test.mjs'), reader = entry(root, 'b.test.mjs', { reads: ['test/a.test.mjs'] }), user = entry(root, 'a.test.mjs', { reads: ['skills/x.mjs'] });
  put(root, 'test/run.mjs', 'the runner\n');
  assert.equal(ok(root, 'a.test.mjs', a), 'runner changed');
  rmSync(join(root, 'test/run.mjs'));
  put(root, 'skills/x.mjs', 'export const x = 2;\n');
  assert.equal(ok(root, 'a.test.mjs', user), 'read file changed');
  assert.equal(ok(root, 'a.test.mjs', a), true, 'a test that never touched x stays valid');
  put(root, 'test/b.test.mjs', 'b changed\n');
  assert.equal(ok(root, 'a.test.mjs', a), true, 'a test that did not read b stays valid');
  assert.equal(ok(root, 'b.test.mjs', entry(root, 'b.test.mjs')), true);
  assert.equal(rec.valid(reader, Date.now(), cur(root, 'b.test.mjs')), 'test changed');
  put(root, 'test/a.test.mjs', 'a changed\n');
  assert.equal(ok(root, 'b.test.mjs', { ...reader, test: rec.testHash(root, 'b.test.mjs') }), 'read file changed', 'the reader of a changed test is not valid');
  rmSync(join(root, 'test/a.test.mjs'));
  assert.equal(ok(root, 'b.test.mjs', { ...reader, test: rec.testHash(root, 'b.test.mjs') }), 'read file changed', 'a deleted test too');
});

test('valid: a document changes only the entry that read it; a new file in a read folder cancels it', () => {
  const root = repo();
  const reader = entry(root, 'a.test.mjs', { reads: ['docs/a.md', 'docs'] }), other = entry(root, 'b.test.mjs', { reads: ['docs/c.md'] }), none = entry(root, 'b.test.mjs');
  put(root, 'docs/c.md', 'c changed\n');
  assert.equal(ok(root, 'a.test.mjs', reader), true);
  assert.equal(ok(root, 'b.test.mjs', other), 'read file changed');
  assert.equal(ok(root, 'b.test.mjs', none), true);
  put(root, 'docs/new.md', 'n\n');
  assert.equal(ok(root, 'a.test.mjs', reader), 'read file changed', 'the folder listing changed (d:)');
  put(root, 'docs/c.md', 'c\n');
  rmSync(join(root, 'docs/new.md'));
  const absent = entry(root, 'a.test.mjs', { reads: ['docs/missing.md'] });
  assert.equal(absent.reads['docs/missing.md'], 'absent');
  put(root, 'docs/missing.md', 'now here\n');
  assert.equal(ok(root, 'a.test.mjs', absent), 'read file changed');
});

test('valid: an opaque entry is cancelled by any file; a transparent one is not', () => {
  const root = repo();
  const opaque = entry(root, 'a.test.mjs', { opaque: ['git in the repository'] });
  assert.equal(ok(root, 'a.test.mjs', opaque), true);
  put(root, 'docs/c.md', 'c changed\n');
  assert.match(ok(root, 'a.test.mjs', opaque), /^files changed/);
  assert.equal(ok(root, 'b.test.mjs', entry(root, 'b.test.mjs')), true);
});

test('valid: a change of the version number alone cancels nobody; a reader of package.json sees it', () => {
  const root = repo();
  const plain = entry(root, 'a.test.mjs'), reader = entry(root, 'b.test.mjs', { reads: ['package.json', '.claude-plugin/plugin.json'] });
  put(root, 'package.json', '{\n  "name": "p",\n  "version": "1.0.1"\n}\n');
  put(root, '.claude-plugin/plugin.json', '{ "version": "1.0.1" }\n');
  assert.equal(ok(root, 'a.test.mjs', plain), true);
  assert.equal(ok(root, 'b.test.mjs', reader), 'read file changed');
  put(root, 'package.json', '{\n  "name": "q",\n  "version": "1.0.1"\n}\n');
  assert.equal(ok(root, 'a.test.mjs', plain), 'runner changed', 'node reads package.json for every module');
});

test('valid: a file under the installed skills (absolute path) cancels the reader', () => {
  const root = repo(), home = tmp('ks-home-');
  put(home, '.claude/skills/s/SKILL.md', 'v1\n');
  const abs = join(home, '.claude', 'skills', 's', 'SKILL.md').replace(/\\/g, '/');
  const e = entry(root, 'a.test.mjs', { reads: [abs] });
  assert.equal(e.reads[abs].startsWith('f:'), true);
  assert.equal(ok(root, 'a.test.mjs', e), true);
  put(home, '.claude/skills/s/SKILL.md', 'v2\n');
  assert.equal(ok(root, 'a.test.mjs', e), 'read file changed');
});

test('put keeps 4 entries newest first and drops the old; drop removes the file', () => {
  const root = repo(), r = { files: {} };
  for (let i = 0; i < 6; i++) rec.put(r, 'a.test.mjs', { ...entry(root, 'a.test.mjs'), reads: { [`docs/${i}.md`]: 'absent' }, commit: String(i) });
  assert.deepEqual(r.files['a.test.mjs'].map((e) => e.commit), ['5', '4', '3', '2']);
  rec.put(r, 'a.test.mjs', { ...entry(root, 'a.test.mjs'), reads: { 'docs/5.md': 'absent' }, commit: 'again' });
  assert.equal(r.files['a.test.mjs'].length, 4, 'the same key replaces, it does not add');
  assert.equal(r.files['a.test.mjs'][0].commit, 'again');
  const old = { ...entry(root, 'a.test.mjs'), reads: { x: 'absent' }, date: new Date(Date.now() - 9 * 86400e3).toISOString() };
  rec.put(r, 'b.test.mjs', old);
  rec.put(r, 'b.test.mjs', { ...entry(root, 'b.test.mjs'), reads: { y: 'absent' } });
  assert.equal(r.files['b.test.mjs'].length, 1, 'an entry older than 7 days is not kept');
  rec.drop(r, 'a.test.mjs');
  assert.equal(r.files['a.test.mjs'], undefined);
});

// ---- the tracer -----------------------------------------------------------------------------------------------------------

// runs `body` as a test file of a temporary repository with the tracer; returns the parsed lines
// link: 'root' — the tracer gets the root through a link (macOS: tmpdir is a link to /private/var); 'cwd' — the test runs in the link
function trace(body, { env = {}, extra = {}, link } = {}) {
  const root = repo();
  for (const f of ['test-record.mjs', 'trace-reads.mjs']) cpSync(join(TEST, f), join(root, 'test', f));
  put(root, 'docs/side.mjs', 'export const side = 1;\n');
  put(root, 'test/t.test.mjs', body);
  const out = tmp('ks-trace-');
  let traceRoot = root, cwd = root;
  if (link) {
    const l = join(tmp('ks-link-'), 'l');
    dirLink(root, l);
    if (link === 'root') traceRoot = l; else cwd = l;
  }
  // under test/run.mjs this process is traced itself: its file name and import must not leak into the temporary repository's run
  const e = { ...process.env, SATTVA_TRACE_FILE: '', SATTVA_TRACE_HOME: '', SATTVA_TRACE_ROOT: traceRoot, SATTVA_TRACE_OUT: out, NODE_OPTIONS: `--import=${pathToFileURL(join(root, 'test/trace-reads.mjs')).href}`, ...env };
  const r = spawnSync(process.execPath, [join(cwd, 'test/t.test.mjs')], { cwd, env: e, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const f = join(out, 't.test.mjs.jsonl');
  return { lines: existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [], root, out, ...extra };
}
const has = (t, k, v) => t.lines.some((l) => l[k] === v);

test('trace: a document, code, a folder, a missing file, another test and the test folder are `read`, each with the question asked; the own file is not', () => {
  const t = trace(`import fs from 'node:fs';
fs.readFileSync('docs/a.md'); fs.readdirSync('docs'); fs.existsSync('docs/none.md'); fs.statSync('CLAUDE.md', { throwIfNoEntry: false });
fs.readFileSync('test/b.test.mjs'); fs.readdirSync('test'); fs.readFileSync('skills/x.mjs'); fs.readFileSync(new URL(import.meta.url));
fs.promises.readFile('docs/c.md').then(() => fs.readFileSync('package.json'));`);
  for (const p of ['docs/a.md', 'docs', '?docs/none.md', '=CLAUDE.md', 'test/b.test.mjs', 'test', 'docs/c.md', 'package.json', 'skills/x.mjs']) assert.ok(has(t, 'read', p), p);
  for (const p of ['test/t.test.mjs']) assert.ok(!has(t, 'read', p), p);
});

test('trace: a module is a read: imported, imported by a node child, missing for now', () => {
  const t = trace(`import { spawnSync } from 'node:child_process';
await import('../docs/side.mjs'); await import('./none.mjs').catch(() => {});
spawnSync(process.execPath, ['skills/x.mjs']); spawnSync(process.execPath, ['--check', 'test/b.test.mjs']);`);
  for (const p of ['docs/side.mjs', '?test/none.mjs', 'skills/x.mjs', 'test/b.test.mjs']) assert.ok(has(t, 'read', p), p);
  assert.ok(!t.lines.some((l) => l.opaque));
  assert.ok(t.lines.filter((l) => l.node).every((l) => has(t, 'on', l.node)), 'every node child reports itself');
});

test('trace: git in the repository is opaque, git in another folder is not; every launch of git is counted; a node child without the tracer is opaque', () => {
  const other = tmp('ks-other-');
  const t = trace(`import { spawnSync } from 'node:child_process';
spawnSync('git', ['status']); spawnSync('git', ['-C', ${JSON.stringify(other)}, 'status']); spawnSync('git', ['--version'], { cwd: ${JSON.stringify(other)} });`);
  assert.equal(t.lines.filter((l) => l.git).length, 3);
  assert.equal(t.lines.filter((l) => l.opaque).length, 1);
  const only = trace(`import { spawnSync } from 'node:child_process';
spawnSync('git', ['-C', ${JSON.stringify(other)}, 'status']); spawnSync('git', ['--version'], { cwd: ${JSON.stringify(other)} });`);
  assert.equal(only.lines.filter((l) => l.opaque).length, 0);
  const bare = trace(`import { spawnSync } from 'node:child_process';
spawnSync(process.execPath, ['-e', '1'], { env: { PATH: process.env.PATH } });`);
  assert.ok(bare.lines.some((l) => /node child without/.test(l.opaque)));
  const inherit = trace(`import { spawnSync } from 'node:child_process';
spawnSync(process.execPath, ['-e', "require('node:fs').readFileSync('docs/a.md')"]); spawnSync(process.execPath, ['-e', "require('node:fs').readFileSync('docs/b.md')"], { env: { ...process.env } });`);
  assert.ok(has(inherit, 'read', 'docs/a.md') && has(inherit, 'read', 'docs/b.md'), 'a node child is traced into the same file');
  assert.ok(!inherit.lines.some((l) => l.opaque));
});

test('trace: where / which / taskkill in the repository read no file of it and are not opaque', () => {
  const t = trace(`import { spawnSync } from 'node:child_process';
spawnSync('where', ['node']); spawnSync('which', ['node']); spawnSync('taskkill', ['/PID', '999999', '/F']);`);
  assert.equal(t.lines.filter((l) => l.opaque).length, 0);
});

test('trace: a shell command line is opaque even when its first word is where / which / taskkill', () => {
  const t = trace(`import { execSync, spawnSync } from 'node:child_process';
try { execSync('where node', { stdio: 'ignore' }); } catch {}`);
  assert.ok(t.lines.some((l) => l.opaque), 'exec of a command line');
  const s = trace(`import { spawnSync } from 'node:child_process';
spawnSync('which', ['node'], { shell: true, stdio: 'ignore' });`);
  assert.ok(s.lines.some((l) => l.opaque), 'shell: true');
});

test('trace: the root given through a link, or a working folder in a link, is the same root (macOS tmpdir is a link)', () => {
  const body = `import fs from 'node:fs'; import { spawnSync } from 'node:child_process';
fs.readFileSync('docs/a.md'); spawnSync('git', ['status']);`;
  for (const link of ['root', 'cwd']) {
    const t = trace(body, { link });
    assert.ok(has(t, 'read', 'docs/a.md'), `${link}: read`);
    assert.equal(t.lines.filter((l) => l.opaque).length, 1, `${link}: git in the repository is opaque`);
  }
});

test('trace: a recursive listing of a folder of the repository is opaque (a shallow fact would miss a subfolder)', () => {
  const t = trace(`import fs from 'node:fs';
fs.readdirSync('docs', { recursive: true });`);
  assert.ok(t.lines.some((l) => /recursive listing of docs/.test(l.opaque)));
  const code = trace(`import fs from 'node:fs';
fs.readdirSync('skills', { recursive: true });`);
  assert.ok(code.lines.some((l) => /recursive listing of skills/.test(l.opaque)), 'a code folder too');
});

test('trace: a copy of .claude-plugin/ is opaque', () => {
  const t = trace(`import fs from 'node:fs';
fs.cpSync('.claude-plugin', 'copy-of-plugin', { recursive: true });`);
  assert.ok(t.lines.some((l) => /copy of the folder \.claude-plugin/.test(l.opaque)));
});

test('envKey: the included global git config is part of the key', () => {
  const home = tmp('ks-gh-');
  const k = (text) => {
    writeFileSync(join(home, '.gitconfig'), text);
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', `import { envKey } from ${JSON.stringify(pathToFileURL(join(TEST, 'test-record.mjs')).href)}; console.log(JSON.stringify(envKey()))`], { env: { ...process.env, HOME: home, USERPROFILE: home }, encoding: 'utf8' });
    return JSON.parse(r.stdout);
  };
  const a = k('[user]\n\tname = a\n');
  const b = k('[commit]\n\tgpgsign = true\n');
  assert.notDeepEqual(a.vars, b.vars);
  assert.equal(rec.valid({ env: a, date: new Date().toISOString() }, Date.now(), { env: b }), 'other env');
});

test('trace: a shell command in the repository is opaque; an exec of git counts as git', () => {
  const t = trace(`import { execSync } from 'node:child_process';
execSync('git status');`);
  assert.ok(t.lines.some((l) => l.opaque) && t.lines.some((l) => l.git));
});

test('trace: the real <home>/.claude is `home`, <home>/.claude/skills is a `read` with the absolute path', () => {
  const home = tmp('ks-home-');
  mkdirSync(join(home, '.claude', 'skills'), { recursive: true });
  const t = trace(`import fs from 'node:fs';
const h = process.env.HOME;
try { fs.readFileSync(h + '/.claude/x'); } catch {}
try { fs.readFileSync(h + '/.claude/skills/y'); } catch {}`, { env: { HOME: home, USERPROFILE: home, SATTVA_TRACE_HOME: '' } });
  const norm = (p) => p.replace(/\\/g, '/');
  assert.ok(t.lines.some((l) => l.home && norm(l.home) === norm(join(home, '.claude', 'x'))));
  assert.ok(t.lines.some((l) => l.read && norm(l.read) === norm(join(home, '.claude', 'skills', 'y'))));
  assert.ok(!t.lines.some((l) => l.home && /skills/.test(l.home)));
  assert.ok(homedir().length > 0);
});

test('trace: a copy of a side folder is opaque; without SATTVA_TRACE_ROOT nothing is written', () => {
  const t = trace(`import fs from 'node:fs';
fs.cpSync('docs', 'copy-of-docs', { recursive: true });`);
  assert.ok(t.lines.some((l) => /copy of the folder docs/.test(l.opaque)));
  const quiet = trace(`import fs from 'node:fs'; fs.readFileSync('docs/a.md');`, { env: { SATTVA_TRACE_ROOT: '' } });
  assert.deepEqual(quiet.lines, []);
});

test('valid: an opaque entry sees a change of the version number (a copy or a child can read it)', () => {
  const root = repo();
  const e = entry(root, 'a.test.mjs', { opaque: ['copy of the folder .claude-plugin'] });
  const t = entry(root, 'a.test.mjs');
  put(root, '.claude-plugin/plugin.json', '{ "version": "2.0.0" }\n');
  assert.equal(ok(root, 'a.test.mjs', e), 'files changed (not traced)');
  assert.equal(ok(root, 'a.test.mjs', t), true, 'a traced entry that read no version stays');
});

test('trace: a recursive opendir of a side folder is opaque', () => {
  const t = trace(`import fs from 'node:fs';
fs.opendirSync('docs', { recursive: true }).closeSync();`);
  assert.ok(t.lines.some((l) => /recursive listing of docs/.test(l.opaque)));
});

test('envKey: the tools a test takes from PATH are part of the key (a shell without grep does not count a run with it)', () => {
  const dir = tmp();
  writeFileSync(join(dir, process.platform === 'win32' ? 'grep.exe' : 'grep'), '', { mode: 0o755 });
  const at = (PATH) => { const old = process.env.PATH; process.env.PATH = PATH; try { return rec.envKey().tools; } finally { process.env.PATH = old; } };
  const has = at(dir + delimiter + process.env.PATH), none = at(tmp());
  assert.match(has.grep, /grep/);
  const root = repo(), e = entry(root, 'a.test.mjs');
  assert.equal(ok(root, 'a.test.mjs', { ...e, env: { ...e.env, tools: { ...e.env.tools, grep: 'other' } } }), 'other env');
  assert.equal(none.grep, 'absent');
  assert.deepEqual(Object.keys(has).sort(), ['bash', 'gitleaks', 'grep', 'npm', 'powershell', 'python', 'python3', 'sh']);
});

test('valid: with core.autocrlf the same commit on disk with LF in one folder and CRLF in another is the same; without it the bytes count', () => {
  const root = repo(), reads = ['skills/x.mjs', 'docs/a.md'];
  gitStep(root, ['config', 'core.autocrlf', 'true']);
  const e = entry(root, 'a.test.mjs', { reads, opaque: ['x'] });
  const wt = join(tmp(), 'wt');
  assert.equal(git(root, 'worktree', 'add', '-q', '--detach', wt).status, 0);
  assert.equal(readFileSync(join(wt, 'skills/x.mjs'), 'utf8'), 'export const x = 1;\r\n', 'git checked the file out with CRLF');
  assert.equal(ok(wt, 'a.test.mjs', e), true);
  const plain = repo(), p = entry(plain, 'a.test.mjs', { reads });
  put(plain, 'docs/a.md', 'a\r\n');
  assert.equal(ok(plain, 'a.test.mjs', p), 'read file changed');
});

test('valid: an untracked file cancels only the entry that asked for it', () => {
  const root = repo();
  const plain = entry(root, 'a.test.mjs', { reads: ['skills/x.mjs'] }), asked = entry(root, 'b.test.mjs', { reads: ['?tsconfig.json'] });
  put(root, 'tsconfig.json', '{}\n');
  put(root, '.ai-factory/skill-migrations/lock.json', '{}\n');
  assert.equal(ok(root, 'a.test.mjs', plain), true);
  assert.equal(ok(root, 'b.test.mjs', asked), 'read file changed');
});
