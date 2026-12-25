// check-rerun (docs/sattva/2026-12-12-check-rerun): a repeated check looks only at what changed in the plan.
// Tasks 1-2: the run mode, snapshot and Run: line in check, Re-check mode / Carried / Narrows in the agents.
// Every phrase is looked up inside the section it belongs to, not anywhere in the file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { planCore } from '../skills/verify/scripts/dispatch.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8').replace(/\r/g, '');
const flat = (s) => s.replace(/\s+/g, ' ');
// a `## ` section by the start of its heading, up to the next `## ` heading
const section = (s, h) => s.split(/^## /m).find((x) => x.startsWith(h)) ?? '';
// a `### ` subsection inside a text, up to the next `### ` or `## ` heading
const sub = (s, h) => (s.split(/^### /m).find((x) => x.startsWith(h)) ?? '').split(/^## /m)[0];
const inOrder = (s, parts) => parts.reduce((from, p) => { const i = s.indexOf(p, from); assert.ok(i >= 0, `${p} (after position ${from})`); return i; }, 0);
const has = (s, ...ws) => ws.forEach((w) => assert.ok(s.includes(w), w));

const S = 'skills/check/SKILL.md';
const A = 'skills/check/references/ANALYZE.md';
const V = 'skills/check/references/VALIDATOR.md';

test('Task 1: argument-hint and Step 1 take `full` as a flag, not request text', () => {
  const t = read(S);
  assert.match(t, /^argument-hint: "\[<intent path>\] \[<plan path>\] \[full\] \[<request — what to change in the plan>\]"$/m);
  has(flat(section(t, 'Step 1')), 'a word `full` right after the paths is a flag', 'not request text');
});

test('Task 1: Step 2 opens with the snapshot and the six reasons for a full run, in order, then launches the analyzer', () => {
  const step = section(read(S), 'Step 2');
  const s = flat(sub(step, 'Full run or changes only'));
  assert.ok(step.indexOf('### Full run or changes only') < step.indexOf('Launch one agent'), 'subsection first');
  has(s, 'git -C <plan folder>', '`git hash-object -w <plan>`', '`git hash-object -w <intent>`', 'no commit, index or file',
    'the first 12 characters', 'taken before the Step 5 edits', '`base none`');
  inOrder(s, ['`full` in the arguments', 'has no `base`', '`git cat-file -e <plan id>` fails', '`git diff` exits non-zero',
    'the intent id in the line differs from `git hash-object <intent>`', 'the last verdict is FAIL and its report is not in this conversation',
    'Otherwise **changes**']);
  has(s, '`M` = `run` in the old line', '`N` = `M` + 1', 'approved since', '`Status:` in `git cat-file -p <plan id>`');
  // the snapshot commands live only in Step 2
  assert.equal(read(S).split('hash-object -w <plan>').length, 2);
});

test('Task 1: Step 2 changes mode — what the analyzer gets, what is not an edit, Nothing changed', () => {
  const s = flat(sub(section(read(S), 'Step 2'), 'Full run or changes only'));
  has(s, '`git -C <plan folder> diff -U0 --no-color <plan id> -- <plan>`', '`Mode: changes`', 'removed lines (`-`) verbatim',
    'only their numbers from the header', '`Carried findings:`', '`C1…` (group, anchor, text) or `none`');
  has(s, 'Not an edit', 'ticks `[ ]`/`[x]`', '`BLOCKED:` tails', '`Status:`', '`Coverage:`', '`## Implementation notes`', '`## Debt`',
    'in `## Release` only ticks');
  has(s, 'Nothing left, no carried and `Request: none` → no agents', '`Nothing changed since run <N>`', 'without ` · not re-checked`');
});

test('Task 1: Step 4 shows the Run: line after Plan: and the new Coverage format', () => {
  // the report template holds a `## Plan Check Report` line, so slice by the Step headings
  const all = read(S);
  const t = all.slice(all.indexOf('## Step 4'), all.indexOf('## Step 5'));
  const run = 'Run: <N> · full — <reason> | changes since run <M>';
  assert.ok(t.indexOf('Plan: <path>') < t.indexOf(run) && t.indexOf(run) < t.indexOf('Tasks analyzed'), 'Run: right after Plan:');
  has(t, 'Coverage: <covered>/<total> = <p>% (partial counts 0.5) · verdict: PASS | FAIL · <date> · run <N> · base <plan id>/<intent id|none>');
});

test('Task 1: Core idea states the cost of a first and of a repeated run', () => {
  has(flat(section(read(S), 'Core idea')), 'the first run — an Opus analyzer and a Sonnet validator', 'a repeated run — only what changed in the plan');
});

// --- Design A, C on a temporary repository -----------------------------------------------------------------------------
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-C', cwd, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const gitRaw = (cwd, ...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-C', cwd, ...a], { encoding: 'utf8' });
const PLAN = 'Level: L · Status: draft\n\n## Tasks\n- [ ] 1. First — files: a\n- [ ] 2. Second — files: b\n';

function repo(fn) {
  const d = mkdtempSync(join(tmpdir(), 'check-rerun-'));
  try { git(d, 'init', '-q'); fn(d); } finally { rmSync(d, { recursive: true, force: true }); }
}

for (const tracked of [false, true]) {
  test(`Task 1: snapshot and diff on a ${tracked ? 'tracked' : 'untracked'} plan — sees the edit, changes nothing`, () => {
    repo((d) => {
      writeFileSync(join(d, 'seed'), 'x');
      const folder = join(d, 'docs');
      mkdirSync(folder);
      const plan = join(folder, 'plan.md');
      writeFileSync(plan, PLAN);
      git(d, 'add', tracked ? '-A' : 'seed');
      git(d, 'commit', '-qm', 'seed');
      const head = git(d, 'rev-parse', 'HEAD');
      const status = git(d, 'status', '--porcelain');
      const id = git(folder, 'hash-object', '-w', plan).trim().slice(0, 12);
      assert.equal(git(d, 'status', '--porcelain'), status, 'hash-object -w leaves the tree and the index alone');
      writeFileSync(plan, PLAN.replace('Second', 'Second, reworded').replace('Status: draft', 'Status: approved'));
      const edited = git(d, 'status', '--porcelain');
      const diff = git(folder, 'diff', '-U0', '--no-color', id, '--', plan);
      assert.match(diff, /^-- \[ \] 2\. Second — files: b$/m);
      assert.match(diff, /^@@ /m);
      assert.equal(git(d, 'rev-parse', 'HEAD'), head, 'no commit');
      assert.equal(git(d, 'status', '--porcelain'), edited, 'diff changes nothing');
      assert.match(git(folder, 'cat-file', '-p', id), /Status: draft/, 'the snapshot keeps the old Status:');
      assert.equal(gitRaw(folder, 'cat-file', '-e', '0123456789ab').status !== 0, true, 'an unknown id fails');
      const bad = gitRaw(folder, 'diff', '-U0', '--no-color', '0123456789ab', '--', plan);
      assert.notEqual(bad.status, 0);
    });
  });
}

test('Task 1: a diff of ticks only has no other changed line', () => {
  repo((d) => {
    const plan = join(d, 'plan.md');
    writeFileSync(plan, PLAN);
    const id = git(d, 'hash-object', '-w', plan).trim().slice(0, 12);
    writeFileSync(plan, PLAN.replace('- [ ] 1.', '- [x] 1.'));
    const changed = git(d, 'diff', '-U0', '--no-color', id, '--', plan).split('\n').filter((l) => /^[+-]/.test(l) && !/^(\+\+\+|---)/.test(l));
    assert.equal(changed.length, 2);
    assert.ok(changed.every((l) => /^[+-]- \[[ x]\] 1\./.test(l)), 'only the tick changed');
  });
});

test('Task 1: a plan outside the repository — diff exits non-zero with empty output (full run)', () => {
  repo((d) => {
    const out = mkdtempSync(join(tmpdir(), 'check-rerun-out-'));
    try {
      const plan = join(out, 'plan.md');
      writeFileSync(plan, PLAN);
      const id = git(d, 'hash-object', '-w', plan).trim().slice(0, 12);
      const r = gitRaw(d, 'diff', '-U0', '--no-color', id, '--', plan);
      assert.notEqual(r.status, 0);
      assert.equal(r.stdout, '');
    } finally { rmSync(out, { recursive: true, force: true }); }
  });
});

test('Task 1 (I-13): planCore gives one text for an old, a new and no Coverage line', () => {
  const body = (cov) => `Level: L · Status: draft\nProject rules check: none\n${cov}## Tasks\n- [ ] 1. X\n`;
  const none = planCore(body(''));
  assert.equal(planCore(body('Coverage: 1/1 = 100% (partial counts 0.5) · verdict: PASS · 2026-12-12\n')), none);
  assert.equal(planCore(body('Coverage: 1/1 = 100% (partial counts 0.5) · verdict: PASS · 2026-12-12 · run 2 · base 0123456789ab/none · not re-checked\n')), none);
});

// --- Task 2 --------------------------------------------------------------------------------------------------------------
test('Task 2: ANALYZE.md Re-check mode — changed set, text-only neighbours, narrowed steps, carried lines', () => {
  const s = flat(section(read(A), 'Re-check mode (Mode: changes)'));
  has(s, 'Only when the caller says `Mode: changes`', 'otherwise the whole procedure above runs as written', 'the plan, the intent and the rule files completely, once',
    'Changed set:', 'tasks named in changed lines of other sections', 'tasks and places the request names', 'I-n named in changed or removed lines',
    'Reconciliation row points at a changed or removed task');
  has(s, '`Depends on` a changed one or shares its `files:`', 'is not in the set', 'plan text only', 'open no code for it');
  has(s, '3.1–3.6, Step 4 and K.2 run for the changed set only', 'no repository sweep', '4.7 runs whenever a request is given');
  has(s, '`## Project memory` and `## Accepted decisions` use only the paths and key terms of the set', 'K.3 always runs', 'without reading code',
    'outside the set gets its status from the plan text', 'is reported; do not look for one');
  has(s, '`Carried C<n>: open — <why>`', '`Carried C<n>: fixed — <plan line verbatim>`');
  assert.ok(read(A).indexOf('## Re-check mode') < read(A).indexOf('## Finding format'), 'before the finding format');
});

test('Task 2: Finding format — Narrows field, no declined narrowing, Carried lines after I-n status', () => {
  const s = flat(section(read(A), 'Finding format'));
  has(s, 'Narrows: <I-<n> — <what would be delivered instead>', 'otherwise omit>', '`I-n stays in full — narrowing declined`');
  inOrder(s, ['`I-n status:` per intent ID', 'then, in changes mode, the `Carried` lines', 'Nothing else.']);
});

test('Task 2: VALIDATOR.md check 8c for Narrows, kept on modify', () => {
  const s = flat(read(V));
  has(s, 'For an item with a `Narrows:` line, also check:', '8c. Does the suggested edit really deliver less than that I-n promises?',
    'a text without `Narrows:`', 'a `modify` keeps the `Narrows:` line');
  assert.ok(s.indexOf('8c.') > s.indexOf('8b.') && s.indexOf('8c.') < s.indexOf('For `out_of_scope` items, also check'));
});

test('Task 2: agents name the new inputs; tools, model and effort stay', () => {
  const a = flat(read('agents/analyzer.md'));
  has(a, '`Mode: changes`', '`Carried findings:`', 'in changes mode, also the `Carried` lines');
  has(flat(read('agents/validator.md')), '`Narrows:`');
  const fm = (p) => read(p).split('---')[1];
  assert.match(fm('agents/analyzer.md'), /^tools: Read, Grep, Glob, mcp__memlab__search_decisions, mcp__memlab__search_code$/m);
  assert.match(fm('agents/validator.md'), /^tools: Read, Grep, Glob$/m);
  for (const [p, model] of [['agents/analyzer.md', /^model: opus$/m], ['agents/validator.md', /^model: sonnet$/m]]) { assert.match(fm(p), model); assert.match(fm(p), /^effort: high$/m); }
});

test('Task 2 (I-12): ANALYZE.md from `### Step 3` to `### Sattva categories` is byte-identical to the version before the task', () => {
  const t = read(A);
  const slice = t.slice(t.indexOf('### Step 3'), t.indexOf('### Sattva categories'));
  // sha256 of the same slice at git HEAD before Task 2, CRLF normalised to LF
  assert.equal(createHash('sha256').update(slice).digest('hex'), '0bf1796daec2e187f0f188b4367d95c8b81b7ea4bbdc3b2421e15b4642dd1ca7');
});

// --- Task 4 --------------------------------------------------------------------------------------------------------------
const G = '### When a new run is needed';
const gText = () => flat(sub(section(read(S), 'Step 5'), 'When a new run is needed'));

test('Task 4: Step 2 only points to the new-run rule right before the agents launch', () => {
  const step = section(read(S), 'Step 2');
  const ref = step.indexOf(G), launch = step.indexOf('Launch one agent');
  assert.ok(ref > step.indexOf('### Launch the analyzer') && ref < launch, 'reference between the heading and the launch');
  assert.ok(!flat(step).includes('Needed'), 'no condition repeated in Step 2');
});

test('Task 4: Step 3 reads Carried and Narrows', () => {
  has(flat(section(read(S), 'Step 3')), '`Carried C<n>: open` → back into the report in its own group, not sent to the validator', '`fixed` → Notes',
    'no line → `open`', 'An item with `Narrows:` stays in its group', 'check 8c');
});

test('Task 4: Step 4 — Narrows section, Narrow / Keep question, verdict condition', () => {
  const all = read(S);
  const t = flat(all.slice(all.indexOf('## Step 4'), all.indexOf('## Step 5')));
  has(t, '#### ✂️ Narrows the intent (N decisions)', '`I-5, I-7 → /sattva:intent <intent path> — D<next>: <text>`', 'the highest D in the intent\'s Decisions log + 1',
    'not part of Apply', 'verdict FAIL', '**Narrow — via /sattva:intent**', '**Keep I-n as it is**');
  has(t, 'no `missing` I-n', 'no kept rule violation', 'no kept `goal-drift`', 'no open carried one of them', 'no `Narrows`', 'Coverage ≥ 90 %',
    'a carried `intent-gap` holds FAIL only when its I-n is `missing`', 'with a `partial` I-n it counts 0.5 and the ordinary rule decides');
});

test('Task 4: Step 5 — the five rules of Design I, Coverage line with one tail', () => {
  const t = flat(section(read(S), 'Step 5'));
  has(t, 'never `5a`: verify reads only `- [ ] N.`', 'A `[x]` in the plan → new tasks go to the end, no renumbering, no edit of `[x]`',
    'otherwise insert in place and renumber, with the references in `Depends on`, Reconciliation, Risks, Commit Plan, Release');
  has(t, 'against the repository before inserting them', 'It counts tasks and sections, not edits', 'several edits of one task are one',
    '`R<n>` and `Commit Plan` are the Release / Commit Plan section, not a task', 'Only after the user\'s answer on this run\'s findings, edit the plan with `Edit`',
    'A reference to a removed task in `[x]` tasks and Implementation notes stays');
  has(t, '<date> · run <N> · base <plan id>/<intent id|none>` directly after the `Project rules check:` line',
    'one tail may stand: ` · not re-checked` or ` · open items in Risks — accepted by the user <date>`; one replaces the other');
  has(t, 'Narrow → `/sattva:intent` does it (check never edits the intent)', '`I-n stays in full — narrowing declined <date>`', 'the finding stays carried');
});

test('Task 4: the new-run conditions live only in `### When a new run is needed`; old sentences are gone', () => {
  const all = flat(read(S));
  assert.equal(read(S).split(G).length - 1, 3, 'the heading plus two references (Step 2, After the report)');
  assert.equal(read(S).split(/^### When a new run is needed/m).length, 2, 'one heading');
  for (const w of ['The only place of these conditions', 'Open after run <N>: <finding or unchecked edit>', 'goes to Step 2 with `run N+1`',
    '**Record the rest in ## Risks — I decide on Approve (Recommended)**', 'closed an `intent-gap` or `rule-violation`'])
    assert.equal(all.split(w).length, 2, w);
  for (const w of ['After a PASS, `improvements`', 'If the plan was edited by hand', 'needs `/sattva:check` again before Approve'])
    assert.ok(!all.includes(w), `old: ${w}`);
  // the other two places carry none of the conditions
  const out = flat(section(read(S), 'Step 2')) + flat(section(read(S), 'After the report'));
  for (const w of ['Needed', 'limit menu', 'Record the rest', 'run N+1']) assert.ok(!out.includes(w), `not in Step 2 / After the report: ${w}`);
});

test('Task 4: the rule — what is not an edit, never FAIL into PASS, check starts the run itself, limit of three, Combinations', () => {
  const g = gText();
  has(g, 'never turns FAIL into PASS', 'PASS comes only from a run of the agents');
  has(g, '`narrowing declined` and `Open after run <N>:` lines in `## Risks` are not edits');
  // PASS x improvements / dependencies / other sections
  has(g, 'Not needed after a PASS: `improvements`, dependencies, an edit of another section that leaves the task set and the I-n lines alone');
  // run < 3 starts itself, run >= 3 limit menu with three items and the tail swap
  has(g, 'Needed and `run` < 3 → check itself, in the same turn, without asking', 'Needed and `run` ≥ 3 → no agents', 'gets ` · not re-checked`',
    '**Record the rest in ## Risks — I decide on Approve (Recommended)** · **/sattva:intent <path>** (only with an intent) · **Stop here**',
    'in place of ` · not re-checked`');
  // from plan over the limit, user always runs
  has(g, 'Called from `/sattva:plan` (not by the user)', 'is over 3 → no agents, the limit menu at once', '`Nothing changed since run <N>` is decided before',
    'typed by the user always runs, also after the third run');
  // FAIL x no edits x run < 3 / >= 3; Keep without other edit
  has(g, '`run` < 3, last run FAIL, no edits (answer "Nothing" or "Keep I-n as it is" with no other edit) → no new run, no Approve',
    '`run` ≥ 3 → the limit menu, without ` · not re-checked`');
  // accepted rest, then an edit outside check → tail replaced
  has(g, 'An edit outside check that needs a run → ` · not re-checked`, replacing ` · open items in Risks — accepted by the user …` too',
    'An edit that needs none leaves the line as it is');
  // Narrow x edits x intent state
  has(g, 'Any "Narrow" answer: first make the other accepted edits and write the Coverage line (verdict stays FAIL), then `/sattva:intent`, only then a run',
    'check itself starts a full run with `run 1`, even with no other edits', 'the intent still waits for the user → no run, `Next:` names `/sattva:intent <path>`, no limit menu',
    'refuses to narrow → the answer counts as "Keep I-n as it is"');
  // N is counted once, in Step 2
  assert.ok(!g.includes('`N` = `M` + 1'), 'N is counted in Step 2 only');
});

test('Task 4: After the report — Approve condition, snapshot comparison, refers to Step 5', () => {
  const t = flat(section(read(S), 'After the report'));
  has(t, '`verdict: PASS` without `not re-checked`', 'ends with `accepted by the user <date>`', 'the number of `Open after run <N>` lines',
    'git diff -U0 --no-color <base plan id> -- <plan>', 'judge the rest by `### When a new run is needed` (Step 5', 'or `base none`, no snapshot, a failed command',
    'No Approve → `Next:` is `/sattva:check`');
});

test('Task 5: plan § Before approval follows check — no own repeats, one call after Adjust, Approve by the check condition', () => {
  const b = flat(section(read('skills/plan/SKILL.md'), 'Before approval'));
  has(b, 'do not fix its findings here and do not run it again for them', 'do not call check again',
    'check § After the report', '`Next:` is `/sattva:check`', 'calls check once, after each "Adjust"',
    '`check § Step 5 — When a new run is needed`', 'Never self-check in this context instead');
  assert.ok(!b.includes('run it again;'), 'the old "run it again" repeat is gone');
  // the conditions stay in check: plan only refers to them
  assert.ok(!b.includes('Open after run'), 'no condition of the limit in plan');
});

test('Task 6: the check row in every user document names `full`; CHANGELOG has an [Unreleased] heading', () => {
  for (const f of ['docs/skills.md', 'docs/skills.ru.md', 'README.md', 'README.ru.md', 'docs/guide.ru.html']) {
    const row = read(f).split('\n').find((l) => /sattva:check( |<|`)?\[?(intent|<intent|<путь)?/.test(l) && l.includes('[full]'));
    assert.ok(row, `${f}: a check row with [full]`);
  }
  const log = read('CHANGELOG.md');
  assert.ok(log.indexOf('## [Unreleased]') >= 0 && log.indexOf('## [Unreleased]') < log.indexOf('## [0.10.5]'));
});
