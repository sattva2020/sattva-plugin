// fix verify, Task 5 (docs/sattva/2026-11-27-coupling-lens): the checks of the plan's evidence column, each in the
// section its row names. Class: a phrase found anywhere in a file says nothing about the step that must carry it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8').replace(/\r/g, '');
const flat = (s) => s.replace(/\s+/g, ' ');
// from one heading to another: a report template inside a step has `## ` lines of its own
const between = (text, from, to) => {
  const a = text.indexOf(from), b = text.indexOf(to, a + 1);
  assert.ok(a >= 0 && b > a, `section not found: ${from} … ${to}`);
  return text.slice(a, b);
};
const paragraph = (text, start) => {
  const p = text.split(/\n\s*\n/).find((x) => x.startsWith(start));
  assert.ok(p, `paragraph not found: ${start}`);
  return flat(p);
};
const has = (text, words, where) => { for (const w of words) assert.ok(text.includes(w), `${where}: ${w}`); };

const review = read('skills/review/SKILL.md');
const plan = read('skills/plan/SKILL.md');
const coupling = read('skills/review/references/COUPLING.md');
const step = {
  1: between(review, '## Step 1 — ', '## Called from /sattva:verify (sweep)'),
  R: between(review, '## Step R — ', '## Step 2 — '),
  2: between(review, '## Step 2 — ', '## Step 3 — '),
  3: between(review, '## Step 3 — ', '## Step 4 — '),
  4: between(review, '## Step 4 — ', '## Step 5 — '),
  5: between(review, '## Step 5 — ', '## Style'),
};

test('Row 1: review Step 2 tells to read and apply COUPLING.md, only with --coupling', () => {
  const bullet = step[2].split(/^- /m).find((b) => b.startsWith('**Coupling (only with `--coupling`)**'));
  assert.ok(bullet, 'Step 2 has no Coupling bullet');
  has(flat(bullet), ['read `${CLAUDE_SKILL_DIR}/references/COUPLING.md`', 'apply it to the boundaries the diff touches'], 'Step 2');
});

test('Row 2: the plan skill puts the conclusions into Risks and the task text; the plan format knows no lens', () => {
  const step3 = between(plan, '## Step 3: ', '## Step 4: ');
  has(paragraph(step3, '**Coupling (only with `--coupling`'),
    ['`${CLAUDE_SKILL_DIR}/../review/references/COUPLING.md`', 'conclusions go into `## Risks` and the task text', 'no new section, no Settings key'], 'plan Step 3');
  has(paragraph(plan, '**Existing plan (one plan per task).**'),
    ['With `--coupling`', 'to the existing plan before § Before approval', '`## Risks` and task text'], 'existing plan');
  assert.doesNotMatch(read('skills/plan/references/PLAN-FORMAT.md'), /coupling/i);
});

test('Row 3: opt-in is said where the flag is read; no file of start and verify, scripts included, knows the lens', () => {
  has(flat(step[1]), ['never turned on automatically'], 'review Step 1');
  has(flat(between(plan, '## Step 3: ', '## Step 4: ')), ['never turned on automatically'], 'plan Step 3');
  for (const dir of ['skills/start', 'skills/verify']) {
    const files = readdirSync(join(root, dir), { recursive: true }).map(String).filter((f) => statSync(join(root, dir, f)).isFile());
    assert.ok(files.length > 0, dir);
    for (const f of files) assert.doesNotMatch(read(join(dir, f)), /--coupling|COUPLING\.md/, `${dir}/${f}`);
  }
});

test('Rows 4 and 5: the tag is in Step 3; Gate, Coupling: and its count rule are in Step 5', () => {
  has(flat(step[3]), ['With `--coupling`, a coupling finding starts with `[coupling]`', 'no section of its own'], 'Step 3');
  const lines = step[5].split('\n');
  const at = (start) => lines.findIndex((l) => l.startsWith(start));
  assert.ok(at('Gate: pass | warn | fail ') > 0, 'Gate');
  assert.equal(at('Coupling: <n> findings | no violations at the touched boundaries'), at('Validated: ') + 1);
  has(flat(step[5]), ['items left in Critical + Suggestions after Step 4', 'items moved to Unconfirmed are not counted'], 'Step 5');
});

test('Row 6: review Step 4 passes COUPLING.md to the validator', () => {
  has(flat(step[4]), ['sattva:review-validator', 'With `--coupling`, add the path `${CLAUDE_SKILL_DIR}/references/COUPLING.md` to the validator prompt'], 'Step 4');
});

test('Row 7: the flag is taken out before any routing, and out of the Original Request', () => {
  const s = flat(step[1]);
  has(s, ['A standalone `--coupling` token anywhere in the argument', 'remove every such token before routing', 'repeats change nothing',
    'A substring inside a URL or ref is not the flag'], 'review Step 1');
  const flag = s.indexOf('A standalone `--coupling` token');
  for (const route of ['The first word `rules`', '**Empty → staged.**', '**Anything else → ref.**'])
    assert.ok(s.indexOf(route) > flag, `the flag comes before: ${route}`);
  has(paragraph(plan, '**Original Request.** The text the user gave'), ['are removed (and every standalone `--coupling` token)'], 'plan');
});

test('Row 8: Step R warns that the flag is ignored', () => {
  has(flat(step.R), ['`WARN [coupling]: --coupling ignored in rules mode`', 'go on without the lens'], 'Step R');
});

test('Rows 9 to 12: evidence, the local copy, scope and the work without architecture.md', () => {
  const part = (name) => flat(coupling.split(/^## /m).find((s) => s.startsWith(name)) ?? '');
  has(part('Evidence'), ['Observation, Inference and Unknown stay separate', '`unknown consumer`, never a finding',
    'only from the pinned `headRefOid`', 'Without `docs/architecture.md` the lens still works'], 'Evidence');
  assert.match(part('Evidence'), /A local copy that differs [^.]*never evidence/);
  has(part('Scope'), ['Only the boundaries the change touches', 'No project-wide map', 'no refactor', 'Keep the dependency is a valid outcome'], 'Scope');
  assert.match(part('Severity'), /`docs\/architecture\.md`[^.]*only through Context gates/);
});

test('Row 14: no AI Factory paths in any file that carries the lens; one notice names the version and the flag', () => {
  for (const f of ['skills/review/SKILL.md', 'skills/review/references/COUPLING.md', 'skills/review/references/CHECK-MODE.md',
    'skills/plan/SKILL.md', 'agents/review-validator.md']) assert.doesNotMatch(read(f), /\.ai-factory\/|node_modules\/ai-factory/, f);
  const notice = read('THIRD_PARTY_NOTICES.md').split(/\n\s*\n/).find((p) => p.includes('`+coupling`'));
  has(flat(notice ?? ''), ['2.22', '`--coupling`', 'skills/review/references/COUPLING.md'], 'notice');
});
