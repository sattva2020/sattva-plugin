// handoff-and-finish: the handoff rule in the six agents, ordinary obstacles and their boundaries in implement and fix,
// `BLOCKED: … — tried: …`, implement stops only for a reason and opens its report with the outcome; and the three
// parsers (gate, triage, collect) read the new BLOCKED line as before.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { decide } from '../hooks/gate.mjs';
import { readPlan } from '../skills/sessions/scripts/triage.mjs';
import { collect, findBase, git } from '../skills/verify/scripts/collect.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(join(root, path), 'utf8').replace(/\r/g, '');
const flat = (s) => s.replace(/\s+/g, ' ');
const has = (path, phrases) => { const t = flat(read(path)); for (const p of phrases) assert.ok(t.includes(p), `${path}: missing "${p}"`); };

const IMPL = 'skills/implement/SKILL.md';
const FIX = 'skills/fix/SKILL.md';
const FORMAT = 'skills/plan/references/PLAN-FORMAT.md';
const GATE = 'hooks/gate.mjs';

test('I-1 handoff: one rule line in each of the six agents, output format anchors intact', () => {
  const anchors = {
    analyzer: 'Return only the findings and the `I-n status:` lines',
    validator: 'Output one `### Item N` block per input item',
    'review-validator': 'Output one `### Item N (section: …)` block per input item',
    'fix-reader': '## Output (exactly this shape)',
    verifier: '## Output (exactly this shape)',
    'feedback-judge': '`<cause> | <source> | <skill> § <section> | <class> | <text> | evidence: <the trace>`',
  };
  for (const [name, anchor] of Object.entries(anchors)) {
    const t = read(`agents/${name}.md`);
    assert.equal(t.split('\n').filter((l) => l.includes('Your last message is the whole handoff')).length, 1, name);
    assert.ok(t.includes(anchor), `${name}: format anchor`);
  }
  const v = read('agents/verifier.md').split('\n');
  const i = v.indexOf('## Output (exactly this shape)');
  const rest = v.slice(i + 1).filter((l) => l.trim());
  assert.match(rest[0], /^Your last message is the whole handoff/);
  assert.equal(rest[1], '```text');
});

test('I-2 obstacles: find the cause, two safe ways, then BLOCKED and the independent tasks', () => {
  for (const f of [IMPL, FIX]) has(f, [
    'an error, a timeout, a busy or locked file, an empty result, a tool failure',
    'First find its cause', 'try up to two different safe ways', 'go on with the independent tasks']);
});

test('I-6 boundaries: no attempt where the way around crosses one', () => {
  const common = ['No attempt at all', 'a gate or hook', 'a prohibition of the project or the human',
    'a denied permission or tool', 'a requirement', 'the plan owner',
    'the confirmation a risky or irreversible action needs', 'These rules never loosen those boundaries'];
  has(IMPL, common);
  has(FIX, [...common, 'an existing test file']);
});

test('I-3 format: BLOCKED records what was tried', () => {
  for (const f of [IMPL, FIX, FORMAT, GATE]) has(f, ['BLOCKED: <reason> — tried: <what']);
  for (const f of [IMPL, FORMAT]) has(f, ['— tried: none — <why>', 'without `— tried:` stay valid']);
});

test('I-4 stop only for a reason: no menu while a ready task remains', () => {
  has(IMPL, ['**Stop only for a reason.**', 'do not end the turn with a menu or a list of what is left',
    'asked to pause or to do only this one task', "you need the user's answer", "needs the user's confirmation",
    'another session took the plan', 'technically impossible to go on']);
  const t = flat(read(IMPL));
  const gate = 'when you stop for one of those reasons';
  let at = t.indexOf('Continue with task <n>');
  assert.ok(at > 0);
  for (; at !== -1; at = t.indexOf('Continue with task <n>', at + 1)) {
    const before = t.slice(0, at);
    assert.ok(before.includes(gate) && before.length - before.lastIndexOf(gate) < 80, `menu at ${at} is not behind "${gate}"`);
  }
});

test('I-5 outcome first: the report opens with plain sentences, the summary stays below', () => {
  const t = read(IMPL);
  const h = t.indexOf('## Final report — one line per table row\n');
  assert.ok(h > 0);
  const first = t.slice(h).split('\n').slice(1).find((l) => l.trim());
  assert.ok(first.startsWith('**Open with the outcome.**'), first);
  assert.ok(first.includes('2–3 plain sentences') && first.includes('No internal codes'));
  assert.ok(t.indexOf('Blocked on me: <what needs') > h, 'summary template after the opening paragraph');
});

// --- the parsers read the new line as before (I-7, I-11) ---
const LINE = '- [ ] 1. a — BLOCKED: no DB — tried: docker compose up db (no Docker), sqlite (the schema needs Postgres)';

const gitq = (dir, ...a) => spawnSync('git', ['-C', dir, ...a], { stdio: 'ignore' });
function project(plans = {}, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ks-'));
  gitq(dir, 'init', '-q');
  for (const [d, header] of Object.entries(plans)) {
    mkdirSync(join(dir, 'docs/sattva', d), { recursive: true });
    if (header !== null) writeFileSync(join(dir, 'docs/sattva', d, 'plan.md'), `# Plan: x\n\n${header}\n\n## Tasks\n${extra.tasks ?? '- [ ] 1. a\n- [x] 2. b'}\n`);
  }
  gitq(dir, 'add', '-A');
  gitq(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init');
  return dir;
}
const stop = (dir, active = false) => decide({ hook_event_name: 'Stop', cwd: dir, stop_hook_active: active }, {});

test('I-11 parse: gate lets Stop pass on a task blocked with tried', () => {
  assert.equal(stop(project({ '2026-10-12-x': 'Status: implementing' }, { tasks: `${LINE}\n- [x] 2. b` })), null);
  assert.equal(stop(project({ '2026-10-12-x': 'Status: implementing' })).decision, 'block', 'control: an open task still blocks');
});

test('I-11 parse: triage takes the tried tail into the reason', () => {
  const p = readPlan(`# Plan: x\n\nLevel: L · Mode: feature · Status: implementing\n\n## Tasks\n${LINE}\n`);
  assert.equal(p.open, 0);
  assert.equal(p.blocked, 'no DB — tried: docker compose up db (no Docker), sqlite (the schema needs Postgres)');
});

// collect: the case "I-5 task BLOCKED tail edit sends it to judge" of verify-stage-order, with a tried tail
const DIR = 'docs/sattva/2026-11-09-x';
const PLAN = `${DIR}/plan.md`;
const VERIFY = `${DIR}/verify.md`;
const INTENT = `${DIR}/intent.md`;
const roots = [];
after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
function commit(dir, files, msg) {
  for (const [f, body] of Object.entries(files)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), body); }
  git(dir, 'add', '-A');
  git(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--no-verify', '-m', msg);
  return git(dir, 'rev-parse', 'HEAD');
}
const TASKS = '- [ ] 1. a — files: src/a.js — check: npm test\n- [ ] 2. b — files: src/b.js — check: npm test\n';
const planText = ({ tasks = TASKS } = {}) =>
  `# Plan: x\n\nLevel: L · Mode: feature · Status: implementing\nAuthority: intent.md — \`${INTENT}\` (accepted)\nSettings: tests — yes\n\n## Tasks\n${tasks}`;
const vmd = (base, report, { verdict = 'FAIL' } = {}) =>
  `# Verify: x\nDate: 2026-11-09 · Base: ${base.slice(0, 7)} · Verdict: ${verdict}\n\n## Checks\n- base: ${base.slice(0, 7)}\n\n## Carried\n\n## Report\nSattva verify: ${PLAN} · base ${base.slice(0, 7)}\n${report}\n\n## Verdict\n${verdict}\n`;
function setup(opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ks-handoff-'));
  roots.push(dir);
  git(dir, 'init', '-q', '-b', 'main');
  commit(dir, { 'README.md': 'x', [INTENT]: 'I-1 a\n' }, 'start');
  commit(dir, { [PLAN]: planText(opts) }, 'docs(plan)');
  commit(dir, { 'src/a.js': '1', 'src/b.js': '1' }, 'feat: a b');
  return { dir, base: findBase(dir, PLAN).base };
}
const out = (dir) => collect(dir, PLAN, undefined, undefined);
const lineOf = (o, re) => o.split('\n').find((l) => re.test(l)) || '';

test('I-11 parse: collect carries a tried tail and sends a changed one to judge', () => {
  const tasks = (tail) => TASKS.replace('check: npm test\n', `check: npm test BLOCKED: ${tail}\n`);
  const s = setup({ tasks: tasks('needs the DB — tried: docker compose up db (no Docker)') });
  commit(s.dir, { [VERIFY]: vmd(s.base, '- Task 1 — BLOCKED — BLOCKED: needs the DB — tried: docker compose up db (no Docker)\n- Task 2 — ok — src/b.js:1\n', { verdict: 'PASS-UNPROVEN' }) }, 'verify 1');
  assert.match(out(s.dir), /^waiting: Task 1$/m, 'tail unchanged: carried');
  commit(s.dir, { [PLAN]: planText({ tasks: tasks('the DB is up — tried: none — fixed') }) }, 'docs(plan): task 1 tail');
  const o = out(s.dir);
  assert.match(lineOf(o, /^judge:/), /Task 1/);
  assert.doesNotMatch(lineOf(o, /^edited:/), /Task 1/, 'the tail is not a task text edit');
});
