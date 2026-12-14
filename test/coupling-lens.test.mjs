// --coupling lens (docs/sattva/2026-11-27-coupling-lens): opt-in coupling look in review and plan.
// "Unchanged" constants are taken from base 0d05bb0 (intent accepted, before any task):
//   git show 0d05bb0:skills/review/SKILL.md | git show 0d05bb0:skills/plan/SKILL.md | git show 0d05bb0:agents/review-validator.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8').replace(/\r/g, '');
const front = (p) => read(p).split('---')[1];
const flat = (s) => s.replace(/\s+/g, ' ');
const section = (s, h) => s.split(/^## /m).find((x) => x.startsWith(h)) ?? '';
const paragraphs = (s) => s.split(/\n\s*\n/);

const C = 'skills/review/references/COUPLING.md';
const R = 'skills/review/SKILL.md';
const P = 'skills/plan/SKILL.md';
const V = 'agents/review-validator.md';

test('I-1/I-14: COUPLING.md is an original file with the finding shape', () => {
  const c = read(C);
  assert.match(c, /^<!-- original Sattva file \(MIT\) -->/);
  const shape = flat(section(c, 'Finding shape'));
  for (const w of ['Producer', 'Consumer', 'Propagation', 'strength', 'distance', 'volatility', 'no numeric score', 'cost', 'not reported'])
    assert.ok(shape.includes(w), w);
});

test('I-4: severity — preference is a suggestion, no new gate', () => {
  const s = flat(section(read(C), 'Severity'));
  for (const w of ['suggestion', 'No new gate', 'critical']) assert.ok(s.includes(w), w);
  const gate0 = 'Gate: pass | warn | fail        ← fail if any Critical remains, a context gate is ERROR or a marked item is left unvalidated; warn if only Suggestions/WARN';
  assert.ok(read(R).includes(gate0), 'Gate line unchanged since 0d05bb0');
});

test('I-9/I-10/I-12: evidence — observation vs inference, unknown consumer, pinned PR, no architecture.md', () => {
  const e = flat(section(read(C), 'Evidence'));
  for (const w of ['Observation', 'Inference', 'Unknown', 'unknown consumer', 'headRefOid', 'never evidence', 'Without `docs/architecture.md`'])
    assert.ok(e.includes(w), w);
  // live review item 1: an unknown consumer has a home in every mode (Sources exists only in PR mode)
  assert.ok(e.includes('in every other review mode under Open questions as `unknown consumer:'));
  assert.ok(flat(read(C)).includes('Context gates'));
});

test('I-11: scope — touched boundaries only, no map, no refactor, keep is valid', () => {
  const s = flat(section(read(C), 'Scope'));
  for (const w of ['touches', 'No project-wide map', 'no refactor', 'Keep the dependency']) assert.ok(s.includes(w), w);
});

test('I-2: plan — conclusions into Risks and task text, no new section, no Settings key; existing plan too', () => {
  const ip = flat(section(read(C), 'In a plan'));
  for (const w of ['no new section', 'no Settings key', '## Risks']) assert.ok(ip.includes(w), w);
  const p = flat(read(P));
  assert.ok(p.includes('../review/references/COUPLING.md'));
  assert.match(p, /With `--coupling`, apply the Coupling paragraph of Step 3 to the existing plan before § Before approval/);
  assert.equal(read('skills/plan/references/PLAN-FORMAT.md').includes('coupling'), false, 'PLAN-FORMAT.md untouched');
});

test('I-3: every COUPLING.md paragraph in review and plan sits under --coupling; never automatic; start/verify untouched', () => {
  for (const f of [R, P]) {
    for (const para of paragraphs(read(f)).filter((x) => x.includes('COUPLING.md')))
      assert.ok(para.includes('--coupling'), `${f}: ${para.slice(0, 80)}`);
    assert.ok(flat(read(f)).includes('never turned on automatically'), f);
  }
  const lens = /--coupling|COUPLING\.md/; // the flag or its file, not the bare word
  assert.doesNotMatch(read('skills/start/SKILL.md'), lens);
  for (const f of readdirSync(join(root, 'skills/verify'), { recursive: true }).filter((x) => String(x).endsWith('.md')))
    assert.doesNotMatch(read(`skills/verify/${f}`), lens, f);
});

test('I-4/I-5/I-6/I-7/I-8: review wiring', () => {
  const r = flat(read(R));
  assert.match(front(R), /argument-hint:.*\[--coupling\]/);
  assert.ok(r.includes('A standalone `--coupling` token anywhere in the argument'));
  assert.ok(r.includes('remove every such token before routing'));
  assert.ok(r.includes('A substring inside a URL or ref is not the flag'));
  assert.ok(r.includes('starts with `[coupling]`'));
  assert.ok(r.includes('Coupling: <n> findings | no violations at the touched boundaries'));
  assert.ok(r.includes('after Step 4'));
  assert.match(r, /sattva:review-validator[^#]*references\/COUPLING\.md/);
  assert.ok(r.includes('WARN [coupling]: --coupling ignored in rules mode'));
  assert.ok(flat(section(read(R), 'Called from /sattva:verify (sweep)')).includes('No --coupling'));
});

test('I-6: validator judges [coupling] items by the same lens', () => {
  const v = flat(read(V));
  for (const w of ['COUPLING.md', '[coupling]', '`Modified-text` keeps the `[coupling]` prefix']) assert.ok(v.includes(w), w);
  const fv = flat(section(read(C), 'For the validator'));
  for (const w of ['apply unchanged (named here by topic, not number)', 'Modified-text keeps']) assert.ok(fv.includes(w), w);
  // live review item 2: never refer to VALIDATOR.md questions by number (they move on a re-sync)
  assert.doesNotMatch(read(C), /\bquestions? \d/i, 'COUPLING.md names a validator question by number');
});

test('I-7: plan — flag in argument-hint, removed from Original Request', () => {
  assert.match(front(P), /argument-hint:.*\[--coupling\]/);
  assert.ok(flat(read(P)).includes('(and every standalone `--coupling` token)'));
});

test('I-13: no new tools, permissions or agents (constants from 0d05bb0)', () => {
  assert.match(front(R), /^allowed-tools: Read Glob Grep Agent AskUserQuestion Bash\(git \*\) Bash\(gh \*\) Bash\(node \*feedback\.mjs\*\)$/m);
  assert.match(front(P), /^allowed-tools: Read Write Edit Glob Grep Bash\(git \*\) AskUserQuestion Task Skill Agent Bash\(node \*rush\.mjs\*\) Bash\(node \*feedback\.mjs\*\)$/m);
  assert.match(front(V), /^tools: Read, Grep, Glob$/m);
  const agents = readdirSync(join(root, 'agents')); // later agents are fine; the lens adds none and drops none
  for (const a of ['analyzer.md', 'feedback-judge.md', 'review-validator.md', 'validator.md', 'verifier.md']) assert.ok(agents.includes(a), a);
  assert.deepEqual(agents.filter((a) => /coupling/i.test(a)), []);
});

test('I-14: own text, no AI Factory paths; docs and notices', () => {
  for (const f of [C, R, P]) for (const bad of ['.ai-factory/', 'node_modules/ai-factory']) assert.equal(read(f).includes(bad), false, `${f}: ${bad}`);
  for (const f of ['README.md', 'README.ru.md', 'docs/skills.md', 'docs/skills.ru.md', 'CHANGELOG.md']) assert.ok(read(f).includes('--coupling'), f);
  const n = read('THIRD_PARTY_NOTICES.md');
  assert.ok(n.includes('2.22') && n.includes('--coupling'));
  assert.ok(existsSync(join(root, C)));
});
