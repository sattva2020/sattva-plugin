<!-- derived from ai-factory@2.19.0 skills/aif-plan/references/TASK-FORMAT.md (MIT); see THIRD_PARTY_NOTICES.md -->

# Sattva plan format

Read this before writing `plan.md`. The header and section order are parsed by hooks and by `/sattva:implement`,
`/sattva:check`, `/sattva:verify` — keep them exact.

## Template

```markdown
# Plan: <short name>

Level: <M|L> · Mode: feature · Status: draft
Authority: intent.md — `<path>` (Created <date>, <accepted | planned from draft intent — accepted by user at planning time>)
Settings: tests — <yes|tdd|no> (<why, from repo>) · logging — <minimal|standard|verbose> (<why>) · docs — <yes|no> (<why>) · commits — <task|end> (<why>) · full run — once (<why>)
Done means: <verifiable outcomes — what is run and what must come out; on L from I-n, on M from the request>
<Pace: rush | Pace: agent — optional: only in rush mode (`--rush`, or `Pace: rush` in the intent) or agent mode (`Pace: agent` in the intent)>
Why: <one plain sentence, up to 160 characters: copied from the intent's `Why:` line; on M written from the request>

## Original Request
<exact user-provided request text, never translated, summarized or normalized>

## Design
<optional: decisions that tasks rely on — placement, interfaces, data/control flow, compatibility, failure behaviour>

## Requirements Reconciliation
Authority: <declared source priority, or "none declared">

| Decision | Source | Verification evidence |
|---|---|---|
| <material rule or supported combination> | intent — I-1 | <test, command or manual check> |
| <rule from another source> | `<path>` — <section> | <test, command or manual check> |

Project rules check: read <CLAUDE.md, docs/architecture.md, .claude/rules/*.md, AGENTS.md> — MUST violations: none
<!-- Check each task's full text, incl. its Logging/Testing lines, against every MUST/MUST NOT; a task that contradicts a rule is a violation to fix before Approve. -->

## Risks
- Could break: <existing behaviour / module / data at risk, with paths>
- Riskiest step: Task <n> — <why, and how the plan limits it>
- Rejected alternatives: <option> — <why not>

## Assumptions
- A1. <what the plan takes as true without proof> — if wrong: <what breaks, where> — confidence: high | medium | low

## Pre-mortem
- P1. <a reason verify would send this task back to the plan> — guarded by: <Task n | Row k | A<k>> | not guarded — <why>

## Review Focus
- F1. <input or failure the task implies and no test touches> — expected: <behaviour> — Task <n>

## Tasks
- [ ] 1. <deliverable and expected behaviour> — files: <paths> — check: <command or observable result>
  - Source: <intent — I-n | path — section>
  - Combinations: <supported combinations, when the gate applies>
  - Tests: <number> — `<test file>` — <what the main test shows>; dangerous: <repeat | failure | empty or extreme values> — <what must come out>
  - Focus: F1 — test: <file> — <what it asserts>
  - Logging: <what / where / levels, per Settings>
  - Depends on: <task numbers or "none">
- [ ] 2. …

## Commit Plan
- **Commit 1** (after tasks 1-3): "feat: add base models and types"
- **Commit 2** (after tasks 4-6): "feat: implement core service logic"

## Release
- [ ] R1. <external step after verify: merge into main, push, deploy, a production job or migration, smoke check> — by: <owner | orchestrator> — check: <observable result>

## Debt
<!-- written by /sattva:verify accept and release mode; never by the plan author. Closed by release mode, /sattva:qa-check or /sattva:verify accept D<k> -->
- D1 · <row id> · open · accepted <YYYY-MM-DD> by <name> (verify <sha7>) · prove by: <what proves it>

## Implementation notes
<!-- left empty by /sattva:plan (only the plan stage of agent mode keeps its `answer —` lines here, and `/sattva:check` with `Pace: agent` its `check run` lines); /sattva:implement appends one line per decision made while building -->
```

Rules for the template:

- `Authority:` line only when an intent exists (L, or M with an intent). Header lines are exactly the three shown, plus `Pace: rush` when the plan runs in rush mode, and the `Why:` line after them. The pace line is `Pace: rush`, or `Pace: agent` in agent mode. `Why:` stays on one line and never contains the words `Level:` or `Status:`.
- **`full run — once`** closes the `Settings:` line of every new M and L plan: one full run of the tests, in verify. Left out when `package.json` has
  `test:fast`, with `tests — no`, and when a project rule asks for more full runs (named in the brackets of `tests`). No common test command in the root,
  or another full command → its parts in the brackets, each in backticks as `<folder>: <command>`:
  `` full run — once (`backend: npm test`; `frontend: npm test`) ``, the root is `` `.: make test` ``. Other text in backticks is only a remark.
- With the key neither a task's `check:` nor `Done means:` runs the full set of tests: name the task's own test, and for the whole write
  `full run in verify`. The release step that merges is checked in the folder of `main`:
  `- [ ] R1. Merge the branch into main — by: orchestrator — check: in the folder of main, collect.mjs <plan> --tests → "full run: … → pass"`.
- **`Tests:`** — one sub-item in every task, the number by **How many tests** of the plan skill; `Tests: 0 — <why>` when there is none. A test of
  `Focus:` is one of this number.
- `Status` is always `draft` when written; `/sattva:plan` flips it to `approved` only on the human's Approve, or, with `Pace: agent` in a plan stage, by § Stage rules of `../../implement/references/RUSH.md`.
- `Original Request` is raw source input: no translation, even when the plan is in another language.
- The `## Requirements Reconciliation` heading and the table header `| Decision | Source | Verification evidence |`
  are compatibility tokens — never rename. `Source` is `intent — I-n` or `<path> — <section>`.
- The Rules check line sits directly under the table (or after `Settings:` when there is no table); the next line is
  `Coverage: …`, written by `/sattva:check` (on M it is absent).
- **`## Review Focus`** — in every plan of level M and L, between `## Risks` and `## Tasks`: up to five lines `F1…F5`, the most harmful first, no checkboxes;
  nothing to name → the single line `none — <why>`. The owning task carries `  - Focus: F<k> — test: <file> — <what it asserts>`; with `tests — no`
  `  - Focus: F<k> — manual check: <command or steps> — <what must be seen>`. A level S plan has no such section, and an older plan without it is no defect.
- **`## Assumptions` and `## Pre-mortem`** — `## Assumptions` in every plan of level M and L, `## Pre-mortem` only on L, both between
  `## Risks` and `## Review Focus` (Assumptions first), no checkboxes. `## Assumptions`: one line `A<k>` per thing the plan takes as true
  without proof, with `if wrong:` and `confidence:`; nothing to assume → the single line `none — <why>`. `## Pre-mortem`: exactly five
  lines `P1…P5`, each `guarded by:` a task, a Reconciliation row or an assumption, or `not guarded — <why>`. A level S plan has neither
  section, and an older plan without them is no defect.
- Every task is one checkbox line `- [ ] N. … — files: … — check: …`; detail goes on indented non-checkbox bullets.
  Never put a second `- [ ]` inside a task — hooks and implement count checkbox lines.
- A blocked task gets `BLOCKED: <reason> — tried: <what was tried>` (or `— tried: none — <why>` when no attempt is allowed) appended to the END of its `- [ ] N.` line (never in a nested bullet); older lines without `— tried:` stay valid.
- `## Commit Plan` only with 5+ tasks: a checkpoint every 3-5 tasks, grouped logically, conventional-commit messages.
  With fewer than 5 tasks: one commit at the end, no section.
- No test tasks when Settings say `tests — no`; no summary/report task at the end ever.
- **Release steps are never tasks.** Merge into the main branch, push, deploy, production jobs or migrations and smoke
  checks on production go to `## Release` as `- [ ] R<n>. …` lines (only when the change ships somewhere). They run
  after verify — the push gate opens only on `Status: verified` — by `/sattva:implement` in release mode, each
  external step after the human's yes. Verify does not count them as open work.
- **Every `R<n>` line names who does it:** ` — by: owner` (a person) or ` — by: orchestrator` (the session that drives the chain: merge, push); a step that
  waits for an event adds ` — after: <event>` before ` — check:`. The side panel reads both marks: only the owner's steps without an event stand in
  «Waiting for you»; a step with an event stands in «Too early». A line without the marks is read as before: merge into main and push to origin —
  orchestrator, the rest — owner.
- **A row only a release step can prove** gets `proved by R<n>` in its `Verification evidence` cell, and step `R<n>`
  must exist in `## Release` with a `check:`. Verify then gives the row `pending R<n>` (no accept needed); release mode
  writes the proof into the cell when the check passes, or a `## Debt` line when it does not. The mark counts only in
  Reconciliation rows; `/sattva:check` reports it anywhere else and a missing step or check.
- **`## Debt`** is not written when the plan is made: `/sattva:verify accept` and release mode add its lines, with no
  checkbox (`- D<k> · <row id> · open · … · prove by: …`); editing it never counts as a plan change for verify.

## Example task

```markdown
- [ ] 3. Add POST /api/auth/login — files: src/api/auth/login.ts, src/services/auth.ts — check: `npm test -- auth/login` covers every row of the combination list
  - Source: `docs/auth.md` — Login contract; intent — I-2
  - Combinations: valid/invalid credentials × active/disabled user → 200 + JWT / 401 / 403; no session row written on 401/403
  - Behaviour: accepts email and password; validates against the users table; returns a JWT on success, 401 on invalid credentials, 403 on a disabled user
  - Tests: 3 — `tests/auth/login.test.ts` — the combination list, one test; dangerous: repeat — two logins at once give two valid tokens (F1); failure — the database is down, no token
  - Focus: F1 — test: tests/auth/login.test.ts — two logins at once with one account give two valid tokens
  - Logging: entry with request context; validation result with reasons; external calls and responses; errors with full context; format `[AuthService.login] message {data}`; DEBUG/INFO/WARN/ERROR levels
  - Depends on: 1, 2
```

## Logging checklist (apply when Settings say `logging — standard` or `verbose`)

Every task description specifies, in the amount the Settings level asks for:

- what to log: inputs, outputs, state changes, errors;
- where: key checkpoints and external boundaries;
- levels: DEBUG for verbose flow, INFO for major events, ERROR for failures;
- control: environment-driven (`LOG_LEVEL` or `DEBUG`);
- safety: the production log level can be reduced without code edits.

`logging — minimal`: WARN/ERROR only. Follow the project's existing logger and format; the Settings line outranks this
checklist.

## Required Detail Gate

Before presenting the plan, verify every task has all of the following:

1. Exact file paths and relevant existing symbols, or an explicit statement that a new path/symbol will be introduced.
2. Ordered edits detailed enough to implement without choosing an architecture.
3. Inputs, outputs, contracts, data flow, and dependency effects.
4. Error handling, edge cases, and logging behavior.
5. Tests and commands when testing is enabled, with its `Tests:` line; an explicit no-test statement when testing is disabled.
6. Observable acceptance criteria and verification commands/checks.
7. Requirement source anchors and applicable supported combinations when the Requirements Reconciliation Gate applies.
8. No unresolved implementation choice hidden behind words such as "handle", "support", "wire up", "as needed", or
   "etc." If a decision truly cannot be made during planning, record it as a blocking open question in the plan instead
   of delegating the guess to the implementer.

9. A `Done means:` header line with verifiable conditions (what is run, what must come out). "Done means" without
   verifiable conditions is a blocking open question.
10. Review Focus: each `F<k>` has an expected behaviour, an owning task and its `Focus:` line; or `none — <why>`.

Plan integrity (check before saving):

- every dependency points to an existing task number;
- every task number appears exactly once;
- every `F<k>` names an existing task, and that task has its `Focus: F<k>` line;
- every non-struck `I-n` of the intent has a reconciliation row, and every row has evidence.
