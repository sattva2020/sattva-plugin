// The fix reader (plan docs/superpowers/plans/2026-12-15-verify-rounds.md): the agent, its call, the bounds of the loop.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENT_MODEL } from '../hooks/economy.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r/g, '');
const flat = (p) => read(p).replace(/\s+/g, ' ');
const has = (p, phrases) => { const t = flat(p); for (const s of phrases) assert.ok(t.includes(s), `${p}: missing "${s}"`); };
const AGENT = 'agents/fix-reader.md';

test('fix-reader: read-only Sonnet agent with a table row', () => {
  const fm = read(AGENT).split('---')[1];
  assert.match(fm, /^tools: Read, Grep, Glob, Bash$/m);
  assert.match(fm, /^model: sonnet$/m);
  assert.equal(AGENT_MODEL['sattva:fix-reader'], 'sonnet');
});

test('fix-reader: input, blindness to the author, proof, answer format', () => {
  has(AGENT, ['`base:`', '`files:`', '`findings:`', '`left on purpose:`', '`rules:`', '`pass: 1 | 2`', '`first pass:`',
    'a file missing from `git diff` is new: read it whole',
    'Do not open `## Implementation notes`',
    'neighbouring inputs', 'neighbouring places', 'broke itself',
    'No repro → `unconfirmed`',
    'finding <id> — closed | not closed —', 'defect — same class | by this fix —', 'outside —',
    'Reader: <c> closed, <n> not closed, <d> defects']);
});

test('fix-reader: evolve knows its skill', () => {
  has('skills/evolve/SKILL.md', ['`fix-reader` → `/sattva:fix`']);
});

const FIX = 'skills/fix/SKILL.md';
const MODE = 'skills/fix/references/VERIFY-MODE.md';
const mode = () => read(FIX).split('### Verify findings mode')[1].split('\n### ')[0];

test('fix verify points to VERIFY-MODE.md before the list, items 1–8 keep their numbers', () => {
  const m = mode();
  const at = m.indexOf('references/VERIFY-MODE.md');
  assert.ok(at > -1 && at < m.indexOf('1. **The list.**'));
  assert.ok(m.indexOf('ceiling: reached') < at, 'the ceiling still comes first');
  const heads = [...m.matchAll(/^(\d)\. \*\*/gm)].map((x) => x[1]).join('');
  assert.equal(heads, '12345678');
});

test('VERIFY-MODE: change of approach on a class seen in the last judged run, without a question', () => {
  has(MODE, ['before the first edit', 'the last judged run', 'One more condition at the same place is not a change of approach',
    'approach changed — Class: <name> — was: <old> → now: <new>', 'Do not ask the user', 'Test files are never edited']);
});

test('VERIFY-MODE: quick rule tests, never the full suite', () => {
  has(MODE, ['rule tests: none found', 'Never the full suite here']);
});

test('VERIFY-MODE: the reader sees the whole fix, new files included, and no author reasoning', () => {
  has(MODE, ['`HEAD` before the first edit of this pass', 'even when part of the fix is already committed', 'untracked files this fix created',
    'subagent_type: "sattva:fix-reader"', 'word for word', 'nothing of your own reasoning']);
});

test('VERIFY-MODE: left on purpose stays out — verify critical, new work, a decision that stands', () => {
  has(MODE, ['`left on purpose:`', '`left open` of `verify critical`', '`not fixed — new work`', '`not fixed — the decision stands`']);
});

test('VERIFY-MODE: paper is not read, Markdown that is the product is code', () => {
  has(MODE, ['only `docs/`, the task folder or recorded evidence', 'Markdown that is the product itself (skills, agents, prompts) is code']);
});

test('VERIFY-MODE: two launches at most; no answer is a failure, not "all closed"', () => {
  has(MODE, ['At most two launches per pass', 'no `Reader:` line', 'fix reader: failed — <why>; verify goes on as usual', 'never launch it again after a failure']);
});

test('VERIFY-MODE: the verifier gets nothing from the reader; a clean result is not written into the plan', () => {
  has(MODE, ['never goes to the verifier', 'A clean result is one line in the report and no line in the plan',
    'fix reader — <file:line> — Class: <name> — fixed at <file:line> | left for verify']);
});

test('fix-reader: a probe has no effect outside a temp folder', () => {
  has(AGENT, ['A probe never writes to a database, a queue or an external service', 'never uses the project\'s keys or connection strings']);
});

test('VERIFY-MODE: a finding closed by a record is not given to the reader to judge', () => {
  has(MODE, ['that you fixed by changing code', 'ids closed only by a document, a plan record or evidence',
    '`not closed` that rests only on a document or a plan record → ignore it']);
});

test('VERIFY-MODE: the reader does not pull the fix outside the task', () => {
  has(MODE, ['fix now by items 2, 3, 4 and 7', 'a file no task touches and this fix did not affect → the report only']);
});

test('VERIFY-MODE: the second launch sees the files changed after the first', () => {
  has(MODE, ['`files:` built anew']);
});

// A tree without docs/sattva is the public one: the working plans of docs/superpowers must not be there.
const plansPrivate = (dir) => existsSync(join(dir, 'docs/sattva')) || !existsSync(join(dir, 'docs/superpowers'));

test('docs/superpowers stays private', () => {
  const [mine, shared, clean] = [0, 1, 2].map(() => mkdtempSync(join(tmpdir(), 'sattva-public-')));
  for (const d of [mine, shared]) mkdirSync(join(d, 'docs/superpowers'), { recursive: true });
  mkdirSync(join(mine, 'docs/sattva'));
  assert.deepEqual([mine, shared, clean].map(plansPrivate), [true, false, true]);
  assert.ok(plansPrivate(fileURLToPath(new URL('..', import.meta.url))), 'docs/superpowers is private: take it out of the public tree');
});
