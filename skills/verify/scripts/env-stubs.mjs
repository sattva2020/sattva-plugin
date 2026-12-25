#!/usr/bin/env node
// original Sattva file (MIT)
// Sattva · env-stubs — environment variables the project needs and this machine does not have, found before the test run,
// with a placeholder for each. A real key is never read and never written: `.env` files are found by name only.
// CLI (from the repo root):  env-stubs.mjs list | set NAME=value | off NAME
//   set — another placeholder, when the project checks the form of the value (only an obvious placeholder is taken);
//   off — no placeholder for this variable. Values are never printed.
// Memory: <git common dir>/sattva-env.json — on this machine, shared by the worktrees of the repository, outside git:
//   { stubs: { NAME: { value, by: 'rule' | 'hand', fit: 'YYYY-MM-DD' | null } }, off: [NAME] }   fit: the last green run with it
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { git } from './collect.mjs';
import { envFiles } from './run-record.mjs';

const CODE = ['*.ts', '*.tsx', '*.js', '*.mjs', '*.cjs', '*.jsx', '*.py'];
const NOT_CODE = /(^|\/)(__tests__|tests?|spec|scripts|docs|e2e|infra)\/|\.(test|spec)\.|(^|\/)test_[^/]*\.py$|_test\.py$|(^|\/)\./;
const NEVER = ['NODE_ENV', 'CI'];
// `\r` is not matched by `.` in a JS regex: every source is read with plain line ends
const source = (cwd, f) => { try { return readFileSync(join(cwd, f), 'utf8').replace(/\r\n/g, '\n'); } catch { return ''; } };
// tracked files with a match of `re` (POSIX ERE); exit 1 = none
const grep = (cwd, re, ...specs) => {
  const r = spawnSync('git', ['-c', 'core.quotePath=false', 'grep', '-lIiE', '-z', re, '--', ...specs], { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  return r.status === 0 ? r.stdout.split('\0').filter(Boolean) : [];
};
const word = (n) => new RegExp(`(?<![A-Za-z0-9_])${n}(?![A-Za-z0-9_])`);

// The variables the code says it cannot do without → [{ name, place: 'file:line' }]
export function required(cwd) {
  const out = [];
  for (const f of grep(cwd, 'process\\.env|z\\.|os\\.environ|Joi\\.', ...CODE).filter((x) => !NOT_CODE.test(x))) {
    const t = source(cwd, f);
    const add = (name, i) => { if (!NEVER.includes(name)) out.push({ name, place: `${f}:${t.slice(0, i).split('\n').length}` }); };
    // a key of a zod / Joi schema, up to the next key of the same indent, that is not optional
    for (const m of t.matchAll(/^([ \t]+)([A-Z][A-Z0-9]*_[A-Z0-9_]+):\s*((?:z|Joi)\b[\s\S]*?)(?=^\1[\w"'/]|^(?!\1)[ \t]*\S|(?![\s\S]))/gm))
      if (!/\.(optional|default|nullish|nullable|catch)\(/.test(m[3])) add(m[2], m.index);
    // a message that says the variable is missing
    for (const m of t.matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`\n]*)`/g)) {
      const s = m[1] ?? m[2] ?? m[3];
      if (/\bmissing\b[^.]*\benv|\benv\b[^.]*\bmissing\b|\benv(ironment)? var\w*[^.]*\brequired/i.test(s))
        for (const n of s.match(/\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/g) || []) add(n, m.index);
    }
    // a read that does not allow for a missing value
    for (const m of t.matchAll(/process\.env\.([A-Z][A-Z0-9_]+)!|os\.environ\[['"]([A-Z][A-Z0-9_]+)['"]\](?!\s*=[^=])/g)) add(m[1] || m[2], m.index);
  }
  return out;
}

export function stubFor(name) {
  if (name === 'DATABASE_URL' || /POSTGRES.*URL$/.test(name)) return 'postgresql://localhost:54321/placeholder';
  if (/_(URL|URI|ENDPOINT|ORIGIN)$/.test(name)) return 'http://localhost:54321';
  if (/_HOST$/.test(name)) return 'localhost';
  if (/_PORT$/.test(name)) return '54321';
  if (/_(EMAIL|FROM)$/.test(name)) return 'placeholder@example.invalid';
  return 'placeholder-not-a-real-value-'.padEnd(64, '0'); // long enough for a length check of a key
}

const memoryFile = (cwd) => join(resolve(cwd, git(cwd, 'rev-parse', '--git-common-dir')), 'sattva-env.json');
function memory(cwd) {
  try { const m = JSON.parse(readFileSync(memoryFile(cwd), 'utf8')); return { stubs: m.stubs || {}, off: m.off || [] }; } catch { return { stubs: {}, off: [] }; }
}
const remember = (cwd, m) => writeFileSync(memoryFile(cwd), JSON.stringify(m, null, 2) + '\n');

// Variables that switch a live test on (`describe.skipIf(!process.env.X)`, also through a constant of the same file):
// a placeholder would start that test against nothing.
function liveNames(cwd) {
  const out = [];
  for (const f of grep(cwd, 'skipif|runif|\\.skip', ...CODE).filter((x) => /(^|\/)(__tests__|tests?|spec|e2e)\/|\.(test|spec)\.|(^|\/)test_|_test\.py$/.test(x))) {
    const t = source(cwd, f);
    const guards = t.split('\n').filter((l) => /skipif|runif|\.skip\b/i.test(l)).join('\n');
    const consts = [...t.matchAll(/^[ \t]*(?:export )?(?:const |let |var )?(\w+)(?:\s*:[^=\n]+)?\s*=(?!=)\s*([^;]*?)(?=;|\n\S|(?![\s\S]))/gm)].filter((m) => word(m[1]).test(guards)).map((m) => m[2]);
    out.push([guards, ...consts].join('\n'));
  }
  return out.join('\n');
}

// the folder of the nearest package.json / pyproject.toml above a place
function packageOf(cwd, place) {
  for (let d = dirname(place.replace(/:\d+$/, '')); ; d = dirname(d)) {
    if (d === '.' || existsSync(join(cwd, d, 'package.json')) || existsSync(join(cwd, d, 'pyproject.toml'))) return d;
  }
}

// The placeholders for a test run on this machine → { env: { NAME: value }, names: [sorted], needed: [every required name] }
export function stubs(cwd, env = process.env) {
  const { stubs: known, off } = memory(cwd);
  const places = new Map(Object.keys(known).map((n) => [n, []]));
  const found = required(cwd);
  for (const { name, place } of found) places.set(name, [...(places.get(name) || []), place]);
  const withFile = new Set(envFiles(cwd).map((f) => dirname(f))); // the project has its own values there
  const open = [...places].filter(([n, ps]) => env[n] === undefined && !off.includes(n) && !NEVER.includes(n)
    && !withFile.has('.') && !ps.some((p) => withFile.has(packageOf(cwd, p))));
  const live = open.length ? liveNames(cwd) : '';
  const names = open.map(([n]) => n).filter((n) => !word(n).test(live)).sort();
  return { env: Object.fromEntries(names.map((n) => [n, known[n]?.value ?? stubFor(n)])), names, needed: [...places.keys()].sort() };
}

// the tests passed with these placeholders: the next verify, in any worktree of the repository, takes the same ones
export function fit(cwd, names) {
  if (!names.length) return;
  const m = memory(cwd);
  const today = new Date().toISOString().slice(0, 10);
  if (names.every((n) => m.stubs[n]?.fit === today)) return;
  for (const n of names) m.stubs[n] = { value: stubFor(n), by: 'rule', ...m.stubs[n], fit: today };
  try { remember(cwd, m); } catch { /* the memory is optional: the rule finds them again */ }
}

// Variables of the project that `text` (the output of a red run) names and `env` does not have.
export function unsetIn(text, cwd, env = process.env) {
  const templates = git(cwd, 'ls-files', '-z').split('\0').filter((f) => /(^|\/)\.?env\.(.+\.)?(example|sample|template)$/.test(f));
  const named = templates.flatMap((f) => [...source(cwd, f).matchAll(/^[ \t]*#?[ \t]*(?:export )?([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]));
  const all = new Set([...required(cwd).map((x) => x.name), ...Object.keys(memory(cwd).stubs), ...named]);
  return [...all].filter((n) => env[n] === undefined && !NEVER.includes(n) && word(n).test(text)).sort();
}

const looksFake = (v) => /placeholder|localhost|example\.invalid/.test(v) || /^(true|false|\d{1,5})$/.test(v);

function main([mode, arg, ...rest]) {
  const cwd = process.cwd();
  const usage = () => { process.stderr.write('usage: env-stubs.mjs list | set NAME=value | off NAME\n'); return 2; };
  if (rest.length) return usage();
  if (mode === 'list' && !arg) {
    const [m, s] = [memory(cwd), stubs(cwd)];
    const place = new Map(required(cwd).map((x) => [x.name, x.place]));
    for (const n of [...new Set([...s.needed, ...m.off])].sort()) {
      const state = m.off.includes(n) ? 'off' : s.names.includes(n) ? `placeholder (${m.stubs[n]?.by === 'hand' ? 'set by hand' : 'by rule'}${m.stubs[n]?.fit ? `, fit ${m.stubs[n].fit}` : ''})`
        : process.env[n] !== undefined ? 'set here' : 'no placeholder (a .env file or a live test)';
      console.log(`${n} — ${state}${place.has(n) ? ` — ${place.get(n)}` : ''}`);
    }
    if (!s.needed.length && !m.off.length) console.log('nothing missing');
    return 0;
  }
  const name = (arg || '').split('=')[0];
  if (!/^[A-Z][A-Z0-9_]*$/.test(name)) return usage();
  const m = memory(cwd);
  if (mode === 'set' && arg.includes('=')) {
    const value = arg.slice(name.length + 1);
    if (!looksFake(value)) { console.log(`refused: ${name} — only a placeholder is kept here: a value with "placeholder", "localhost" or "example.invalid" in it, true, false, or a number of up to 5 digits`); return 0; }
    m.stubs[name] = { value, by: 'hand', fit: null };
    m.off = m.off.filter((n) => n !== name);
    remember(cwd, m);
    console.log(`set: ${name}`);
    return 0;
  }
  if (mode === 'off' && !arg.includes('=')) {
    delete m.stubs[name];
    m.off = [...new Set([...m.off, name])];
    remember(cwd, m);
    console.log(`off: ${name}`);
    return 0;
  }
  return usage();
}

if (process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) process.exitCode = main(process.argv.slice(2));
