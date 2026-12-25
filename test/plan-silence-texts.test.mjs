// What the plan is silent about and `## Review Focus`: the texts of the judge, verify, fix, plan and check agree with each
// other and with collect.mjs (docs/sattva/2026-12-16-judge-plan-silence, D-1…D-7).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { findings } from '../skills/verify/scripts/collect.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const flat = (s) => s.replace(/\s+/g, ' ');
// from a heading (or any marker) to the next one
const cut = (s, from, to) => {
  const i = s.indexOf(from);
  assert.ok(i >= 0, `no "${from}"`);
  const j = to ? s.indexOf(to, i + from.length) : s.length;
  assert.ok(j > i, `no "${to}" after "${from}"`);
  return s.slice(i, j);
};
const has = (s, ...parts) => { for (const p of parts) assert.ok(flat(s).includes(p), `missing: ${p}`); };

const JUDGE = read('agents/verifier.md');
const CASES = ['data', 'money', 'irreversible', 'access'];
const TOPICS = ['others-data', 'lease', 'retry', 'limits'];

test('verifier: §5d between §5c and §6 — four topics, a closed list of cases, doubt goes to Advisory', () => {
  const s = cut(JUDGE, '## 5d. What the plan is silent about', '## 6. Settings and Rules gate');
  assert.ok(JUDGE.indexOf('## 5c.') < JUDGE.indexOf('## 5d.'));
  assert.deepEqual([...s.matchAll(/^- `([\w-]+)` — /gm)].map((m) => m[1]), TOPICS);
  for (const c of CASES) has(s, `\`${c}\` — `);
  has(s, 'closed list', 'and the old code the new code calls', 'does not apply to `silent` lines', 'One defect, one line.',
    'Never a task, a Reconciliation row, an `I-n`, `Done means` or a project rule', 'No secrets and no personal data', '`silence scope: n/a — <why>`');
  has(cut(JUDGE, '## 3. ', '## 4. '), 'in doubt → `critical`', 'Focus: F<k> — manual check: …', 'A plan with no `## Review Focus` has no such lines: that is no defect.');
  has(cut(JUDGE, '## 5c. ', '## 5d.'), 'A finding of §5d that is not critical is also an Advisory line');
  has(cut(JUDGE, '## Early check (rush)', '## Output'), '`Silence` and `silent` lines, `Declined to judge`');
});

test('verifier: the Output template carries the seven lines, and the script reads its critical line', () => {
  const out = cut(JUDGE, '## Output', 'Count only the rows');
  for (const t of TOPICS) assert.match(out, new RegExp(`^Silence ${t}: found <n> \\| not found — .* \\| n/a — <why>$`, 'm'));
  assert.match(out, /^Advisory: silent <file:line> — <topic> — <what>$/m);
  assert.match(out, /^Declined to judge: <behaviour — why it was set aside> \| none$/m);
  const tpl = out.split('\n').find((l) => l.startsWith('silent <file:line>'));
  assert.ok(tpl.includes(`Case: ${CASES.join(' | ')} — Class:`));
  const line = tpl.replace('<file:line>', '`src/a.js:3`').replace(CASES.join(' | '), 'money');
  assert.deepEqual([...findings(`## Report\n${line}\nAdvisory: silent src/a.js:9 — retry — x\n\n## Verdict\n`)], ['silent src/a.js:3 money']);
  // the judge only reads, as before
  const head = JUDGE.split('---')[1];
  for (const l of ['tools: Read, Grep, Glob, Bash', 'model: opus', 'effort: high']) assert.ok(head.split('\n').includes(l), l);
});

test('verify: an open critical silent line is a FAIL, the owner sees both kinds of lines one by one', () => {
  const s = read('skills/verify/SKILL.md');
  const step4 = cut(s, '## Step 4', '## Step 5').split('\n');
  for (const v of ['PASS', 'PASS-UNPROVEN', 'FAIL']) assert.ok(step4.find((l) => l.startsWith(`- **${v}**`)).includes('open `silent … — critical`'), v);
  assert.match(s, /^Advisory: <a> \(without[^\n]*\) · Minor: <m>\nPlan silent: .* \| none\nDeclined to judge: .* \| none$/m);
  const j = cut(read('skills/verify/references/JUDGE.md'), '## Plan silence', '## Step 3c');
  assert.equal([...j.matchAll(/^- /gm)].length, 6);
  has(j, CASES.join(' | '), '(corrected by verify)', 'once', 'never argue', 'the earlier owner decision I-13 of verify-infra stands', 'starts its own line');
  const KEY = '`silent <file:line> <case>`';
  has(cut(read('skills/verify/references/ACCEPT.md'), '## Decide at the ceiling', '## Close a debt line'), KEY);
  const checks = read('skills/verify/references/CHECKS.md');
  for (const b of ['- `open findings:', '- `accepted findings:', '- `history:']) has(cut(checks, b, '\n- '), KEY);
  const loop = read('skills/verify/references/LOOP.md');
  for (const x of [cut(checks, '- `rules menu: on this FAIL`', '\n\n'), cut(loop, '**Step 1 at the ceiling.**', '\n\n'), cut(loop, '## Rules-only FAIL twice', '\n- ')])
    has(x, '`silent … — critical`');
});

test('fix: a critical silent finding is fixed; one question before the edit when behaviours differ', () => {
  const f = cut(read('skills/fix/SKILL.md'), '### Verify findings mode', '### Step 1:');
  const item = (n) => cut(f, `\n${n}. **`, `\n${n + 1}. **`);
  for (const x of [cut(f, '`verify critical` narrows', '\n\n'), item(1), item(2), item(4)]) has(x, '`silent … — critical`');
  has(cut(f, 'Read `verify.md` next to', '\n\n'), '`Advisory: silent …` and `Declined to judge:` lines');
  has(item(2), 'one AskUserQuestion before the edit', 'One reasonable behaviour → no question', 'stays new work', 'no task owns it → the task whose new code relies on it', 'AskUserQuestion is unavailable', '`Next:` is `/sattva:fix verify` after the answer');
  has(read('skills/fix/references/VERIFY-MODE.md'), 'The question of item 2 about the behaviour for a `silent` finding stays too, and for a `wrong` line that item 2 names.');
  has(read('skills/implement/references/RUSH.md'), 'several behaviours fit a `silent` finding in fix verify');
});

test('plan: Review Focus between Risks and Tasks, shown before Approve, with a test in the owning task', () => {
  const fmt = read('skills/plan/references/PLAN-FORMAT.md');
  const tpl = cut(fmt, '## Template', 'Rules for the template:');
  const at = ['## Risks', '## Review Focus', '## Tasks'].map((h) => tpl.indexOf(`\n${h}\n`));
  assert.ok(at[0] > 0 && at[0] < at[1] && at[1] < at[2], at.join());
  assert.match(tpl, /^- F1\. .* — expected: <behaviour> — Task <n>$/m);
  assert.match(tpl, /^ {2}- Focus: F1 — test: <file> — /m);
  has(fmt, 'up to five lines', '`none — <why>`', 'manual check: <command or steps>', 'A level S plan has no such section', '10. Review Focus:');
  const p = read('skills/plan/SKILL.md');
  has(p, 'Risks · Review Focus · Tasks', 'up to five inputs or failures');
  has(cut(p, '## Before approval', '## On Approve'), 'Before that question print the `## Review Focus` list whole');
  has(cut(read('skills/fix/SKILL.md'), '### Step 1.1', '### Step 2'), 'Rejected alternatives, `## Review Focus`, `## Tasks`');
  has(read('skills/implement/SKILL.md'), 'no test → no `[x]`', '`Focus: F<k> — manual check: …`');
});

test('check: a Review Focus line without its test is an improvement, a plan without the section only a note', () => {
  const a = read('skills/check/references/ANALYZE.md');
  const k4 = cut(a.slice(a.indexOf('### Sattva categories')), '**K.4: Review Focus**', '\n\n');
  has(k4, 'an `improvements` finding', 'starts with `Review Focus:`', 'More than five', 'no finding, only the line `Notes: Review Focus absent`');
  has(cut(a, '## Re-check mode', '## Finding format'), 'K.4 runs, on the plan text alone');
  has(cut(a, '## Finding format', '## Project memory'), 'at most one `Notes: <text>` line');
  has(read('agents/analyzer.md'), 'at most one `Notes:` line');
  const c = read('skills/check/SKILL.md');
  has(c, 'goes into `Notes:` of the report', 'The `Task <n>` of a `## Review Focus` line is renumbered too.', '`## Review Focus` with its `Focus:` lines');
});
