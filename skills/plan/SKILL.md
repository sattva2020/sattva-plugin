---
name: plan
description: "Sattva: plan an M or L change into docs/sattva/[date]-[slug]/plan.md — reconnaissance, Requirements Reconciliation Gate against intent.md (I-n) and project rules, Rules check, Risks, tasks with files and checks, a pre-approval interrogation round, and on L an independent /sattva:check. Settings are inferred from the repo, never asked. Explicit /sattva:plan only."
argument-hint: "<path to intent.md or its folder | task text> [S | M | L] [--rush] [--coupling]"
allowed-tools: Read Write Edit Glob Grep Bash(git *) AskUserQuestion Task Skill Agent Bash(node *rush.mjs*) Bash(node *feedback.mjs*)
model: opus
effort: high
disable-model-invocation: true
---
<!-- derived from ai-factory@2.19.0 skills/aif-plan/SKILL.md (MIT); see THIRD_PARTY_NOTICES.md -->

# Sattva · plan — a plan an engineer can implement without this conversation

Chain: `intent.md` → **plan** → code → verify (Anthropic AI-native SDLC playbook, adapted: the plan is the spec, there
is no separate spec document). Output: `plan.md` with `Status: draft`, then `approved` on the human's Approve, or, with `Pace: agent` in a plan stage, by § Stage rules of `../implement/references/RUSH.md`.
Format, template, example task, logging checklist and the Required Detail Gate:
read `${CLAUDE_SKILL_DIR}/references/PLAN-FORMAT.md` before writing the plan.

**Output rendering.** Report and summary templates in code blocks below show structure only. Render them as Markdown —
headings, tables, **bold** labels, bullet lists — never wrapped in a code block (it shows as a monospace wall); keep paths
and commands in `inline code`. The closing `Blocked on me:` / `Changed:` / `Found:` lines become three bullets with bold labels.

**Next step (mandatory).** End the answer with a `Next:` line that names the step in a few words, then put the exact
command on its own, on the following line(s), inside a fenced code block **with no language tag** — the app shows a
copy button on a code block. Never tag it ```bash: a `/sattva:*` command is not a shell command, and the bash tag
adds a Run button that would fail. When nothing runs now, write `Next: nothing now — waiting for <event>` and put the
later command in that fenced block; the sentence before it says whether the user has to do anything until then.
Never end on a caveat or an open-ended question. A path in that command must open
from the session's working directory, because the next session (after `/clear`) starts there: a file inside it →
its path relative to it; a file you wrote in another repository or folder (after `cd`) → its absolute path.
With a `Sattva: the orchestrator of this session is` line in the context, the `Next:` line is for that orchestrator,
not for the user: the step it will send; an action only the owner may take goes on a line `владельцу: …` above it
(`${CLAUDE_SKILL_DIR}/../sessions/references/ORCHESTRATOR.md` § 7).

**Feedback.** If the context has a `Sattva feedback: on` line, write the self-report it describes only when the owner asks, before the closing summary — never by itself (skill: `plan`).

**Choice at the end (menu).** When the stage leaves more than one sensible next step, end with one AskUserQuestion
menu instead of a single command, as AI Factory does: 2–4 options, the recommended one first with `(Recommended)`,
and `Stop here` last. Print the report and the summary first, then ask. On a pick, **carry it out**: an option that
continues in this session runs now — for another Sattva skill, read `${CLAUDE_SKILL_DIR}/../<skill>/SKILL.md` and
follow it with the chosen arguments; an option that needs a clean session (`/clear` first), an irreversible external
step (push, deploy, production) or a human action outside the chat is not run — it becomes the `Next:` command. With
one sensible next step, or when AskUserQuestion is unavailable (`claude -p`, CI), skip the menu. The `Next:` line
always closes the answer.

**Status colors.** In the chat (not in files other tools parse) mark statuses so they scan at a glance: ✅ ok / done ·
⚠️ not proven / warn / partial · ❌ missing / wrong / fail · ⏸️ BLOCKED · 🔄 in progress · ⏳ pending; verdicts and gates
🟢 PASS / pass · 🟡 PASS-UNPROVEN / warn / not proven · 🔴 FAIL / fail · ⚪ n/a; severity and risk 🔴 critical / High ·
🟠 high · 🟡 medium / Medium · 🟢 low / Low. The marker goes before the word; the word stays.

**File links.** Every file you write or point the user to lives inside the session's working directory
(the folder Claude Code runs in — in a worktree, the worktree, never the main checkout), and its link is relative to
that directory: `[intent.md](wordpress-plugin/x/docs/sattva/<task>/intent.md)`, not relative to a nested repo or a
subproject. Check the link before showing it: the app opens links only from the working directory. A file outside
it (Claude's memory under `~/.claude`, another repository, a temp folder) is **never a link** — the app cannot open
it and shows "file not found", and a path in `code` becomes such a link too: give its absolute path as plain
text, without backticks. Link only a file you checked exists.

Do not skip a step: re-read the step list before you finish and confirm each applicable one is done.

## Step 0: Level, input, project context

**Level.** Take it from the argument (`S` / `M` / `L`) or from what `/sattva:start` decided in this conversation.
If it is not set, propose one by the `/sattva:start` signs and confirm once (AskUserQuestion, recommended first):
`Level: <S|M|L> — <one-line reason>. OK / S / M / L?` Any single L sign (several user decisions, data/schema/migration,
security/auth/payments, a module owned by others, unclear "done") makes it L.

- **S — no plan.** Say: "this is S — make the change directly and run the check, or use `/sattva:fix` for a bug",
  and STOP. Do not write a plan file.
- **M.** Task text in, plan out, in a new folder `docs/sattva/<YYYY-MM-DD>-<slug>/` (a new folder only on M). No
  intent required, no `/sattva:check`.
- **L.** Intent mode (below). No intent given → recommend `/sattva:intent` first and stop unless the user says
  "Plan anyway".

**Task folder.** `docs/sattva/<YYYY-MM-DD>-<slug>/` (slug: lowercase, hyphenated, ≤ 50 characters).
Active plan = the plan.md of the newest task folder under docs/sattva/ — newest by the date prefix of the folder name,
ties broken by the plan.md modification time — whose Status is draft, approved or implementing. A plan elsewhere (an older
task folder outside docs/sattva) is used only when its path is given explicitly as the argument. A new plan always goes
under docs/sattva/ — also when its intent or an older plan lies elsewhere: the gates and the band see only that folder.

**Existing plan (one plan per task).** If the argument is a path to an existing `plan.md` (or its folder) with
`Status: draft`, do not create a folder or rewrite the plan: go straight to § Before approval → § On Approve (used by
`/sattva:fix` M, `/sattva:implement` draft-stop, `/sattva:check`, and a plan with open questions). With
`--coupling`, apply the Coupling paragraph of Step 3 to the existing plan before § Before approval, editing only its
`## Risks` and task text. If a plan for
this intent/task already exists (in the task folder), refine it
instead of creating a second one.

**Back from verify.** The argument is an existing `plan.md` with `Status: approved | implementing` and a `verify.md` next to
it with `Verdict: FAIL` (the cause menu, the ceiling menu or the stall menu of `/sattva:verify` sends you here). No new plan, no `/sattva:check`,
`Status` unchanged. (1) Run `node "${CLAUDE_SKILL_DIR}/../verify/scripts/collect.mjs" <plan> --history`: the lines of `cause: plan …`
are what gets edited (no `cause:` — the ceiling or stall menu — only what the owner names). The words to compare are the quoted words in the
`Cause:` of that finding in `## Report` of the last `verify.md`; a line changed when they are gone from the live text (the plan without
`## Implementation notes`, the intent without struck `~~I-n …~~` lines and without `## Decisions log`); the line number does not
count. `cause: intent …` whose words are still in the intent (not changed) → STOP: `Next: /sattva:intent <intent>` first. The words
are gone (the intent was corrected) → do not stop: edit the Reconciliation rows and tasks that cite that `I-n`, and put in them the
new `I-n` in place of the old one. (2) Edit only the named lines and what follows directly from them; task numbers and row numbers
do not change. (3) Show every edit as "was → now" and ask once (AskUserQuestion: `Apply` / `Adjust`; `Adjust` → correct and ask
again). The "now" of a line named by `cause: plan` must not contain the words quoted in that finding's `Cause:` (the fix would take
the line as unchanged); the owner keeps them on purpose → a line in `## Implementation notes` "words kept by the owner" and `Next:`
`/sattva:verify <plan>` — a new judge decides again. (4) After `Apply`: write one line per edit in `## Implementation notes`
(`- <YYYY-MM-DD> back from verify <sha7> — <id> — was: … → now: …`) and commit only the task folder
(`docs(plan): <slug> — back from verify`). (5) `Next:` is `/sattva:fix verify` when the last `verify.md` still has findings with
`Cause: code` or no `Cause:` and no edited line kept the quoted words; otherwise `/sattva:verify <plan>`.

**Intent mode** — the argument is a path to an `intent.md` or to a folder that contains one. Always L.
`plan.md` is written into the SAME folder as `intent.md` (no new folder). Read `intent.md` in full; it is an authoritative
source for the gate, the chat is not. If the argument is plain task
text, it is the request (M); an intent file that sits next to it is then not assumed.

**Original Request.** The text the user gave, after the level token and `--rush` are removed (and every standalone `--coupling` token) and only outer whitespace is trimmed.
Preserve internal whitespace, line breaks, wording, casing and punctuation exactly. It goes into the plan under
`## Original Request`; do not rewrite, summarize, translate or normalize it. In intent mode the request is the user's
words that came with the path; if there were none, the intent's Problem line is cited instead and the section says so.

**Pace.** `--rush` in the argument or a `Pace: rush` line in the intent header → the line `Pace: rush` in the plan header
right after `Done means:` (rush mode: after Approve the chain runs by itself — `../implement/references/RUSH.md`).
A `Pace: agent` line in the intent header → the line `Pace: agent` in the plan header instead of `Pace: rush` (agent
mode: the chain started at plan by `/sattva:start --agent`, RUSH.md § Agent).

**Project context.** Read, in this order, what exists: `CLAUDE.md` and `.claude/CLAUDE.md`; `docs/architecture.md`;
`.claude/rules/**/*.md` (a rule with `paths:` frontmatter applies only to matching files); `AGENTS.md` if present.
MUST / MUST NOT lines there are
project rules. Use this context when exploring, writing task text (correct
technologies) and planning file structure (follow project conventions and layer boundaries). Treat explicit rules as
authoritative requirements: more specific area rules override base rules, which override project-wide axioms.
**Rules beat the template:** if a project rule says "tasks MUST include X" or "plan MUST have section Y", augment the
template accordingly. After generating the plan, verify it against every such rule and fix violations before you
present it — a plan that breaks a project rule is a bug.

**Settings — do not ask.** Infer from the repo and write one line in the header; the human adjusts it at Approve:

- `tests` — `tdd` if a test runner or test files exist, `no` otherwise (say which); `yes` (a test in the same task, in any order) only
  when the user or a project rule asks for it;
- `full run — once` — at the end of the line on every new M and L plan: the full set of tests runs once, in verify, after the judge. Do not write it
  when `package.json` has a `test:fast` script, with `tests — no`, or when a project rule asks for more full runs than one (name that rule in the
  brackets of `tests`). No common test command in the root (tests only in subfolders), or the project's full command is another one → write it in the
  key, each part in backticks as `<folder>: <command>`: `` full run — once (`backend: npm test`; `frontend: npm test`) ``, the root is
  `` `.: make test` ``. A part is one command without `&&`, `|` or `;`, in a folder that exists;
- `logging` — minimal / standard / verbose from the existing logger and its habits (no logger → minimal);
- `docs` — yes if `docs/` or a README with usage sections exists, no otherwise;
- `commits` — `task` (a commit per task, or per `## Commit Plan` checkpoint) by default; `end` (one commit after the
  last task, tests and docs) when the user or a project rule asks for it — then no `## Commit Plan`.

The line binds the rest of the work: no test tasks when `tests — no`; log instructions in tasks follow `logging`.

**Intent status gate (L).** Read the `Status:` line of `intent.md`. If it is not `accepted`, emit
`WARN [sattva] <file> is <status>, not accepted — the human has not signed it off`, ask once (AskUserQuestion:
"Plan anyway" / "Stop — I'll review and run /sattva:intent accept first"; recommend Stop) and continue only on an
explicit "Plan anyway". Record it in the header as `(planned from <status> intent — accepted by user at planning time)`.
Do not edit the intent while planning; if a resolved conflict narrows an outcome, tell the user to update it
(`/sattva:intent`) and record the narrowing in the reconciliation row. Open questions in the intent that block a
decision you need are user-owned decisions → § Clarifications.

## Step 1: Reconnaissance

From the request extract the core functionality, key domain terms and type (feature, enhancement, fix, refactor).

**Use the `Task` tool with `subagent_type: Explore`, `model: haiku` to understand the relevant parts of the codebase.**
It runs as a subagent and keeps the main context clean. Launch 1-2 Explore agents in parallel:

```
Task(subagent_type: Explore, model: haiku, prompt:
  "In [project root], find files and modules related to [feature domain keywords].
   Report: key directories, relevant files, existing patterns, integration points.
   Thoroughness: quick. Be concise — return a structured summary, not file contents.")
```

This is reconnaissance, not deep analysis; deep exploration happens in Step 3. If the project docs already give
sufficient context, skip it.

## Step 2: Analyze requirements and reconcile them

Identify: core functionality to implement, components/files that need changes, dependencies between tasks, edge cases
to handle. If requirements are ambiguous, ask clarifying questions before planning.

### Clarifications

If the open user-owned decisions contain a dependency edge (answer B depends on answer A), clarify by the
`/sattva:grill` contract instead of scattered questions; a single fork or a batch of independent questions stays an
ordinary question. Facts from the codebase are looked up, never asked. Confirmed decisions go to the intent's
`## Decisions log` only by telling the user to update the intent — the plan does not edit it.
With `Pace: rush` all questions of this stage go in one round (one message or one AskUserQuestion); after Approve the
chain asks only on a requirement conflict, a blocker for the human, or an irreversible step.
With `Pace: agent` in a plan stage the questions go out as `RUSH: question` (RUSH.md § Stage rules), never AskUserQuestion:
all independent questions in one line, after the draft `plan.md` is saved; a question that has an `answer —` line in the
draft is not asked again.

### Requirements Reconciliation Gate

For work governed by existing requirements, reconcile them before exploring an implementation:

1. Treat roadmap items and task summaries as scope indicators, not detailed behavioral contracts, unless the project
   explicitly declares otherwise.
2. Follow any source-priority hierarchy declared by the user or project context. If no hierarchy exists, do not
   silently choose between conflicting sources. With an intent the default is: `intent.md` owns **what** (Problem,
   Desired outcome, Constraints); project rules constrain **how**. A rule that makes an intent line impossible is a
   conflict.
3. Record each material behavioral rule with its source path/section. When two sources overlap, state whether they
   agree, one refines the other, or they conflict. When an unresolved conflict would change the implementation: ask the
   user and STOP.
4. Do not edit source requirements while creating the plan. Report stale or contradictory artifacts and route them to
   their owner command or the user.

When behavior depends on two or more independent selectors, states, modes, or input shapes, enumerate the supported
combinations before writing tasks. Cover only combinations allowed by the requirements, not a speculative Cartesian
product. For each material combination specify:

- accepted input and validation;
- persisted state;
- returned output or next transition;
- side effects and invariants;
- one verification scenario. If testing is enabled and **How many tests** (Step 4) gives it one, make it a test — one test may walk
  several combinations; otherwise provide a runnable/manual verification
  step without adding a test task.

When repository data, configuration, fixtures, schemas, or content define the real contract, include at least one
representative existing artifact in an end-to-end verification path instead of validating only synthetic fixtures.

**Sattva rows.** Every intent `Desired outcome` line and every `Constraint` line is its own row of the table in the
plan's `## Requirements Reconciliation`, cited `intent — I-n` — including "must not break" constraints (prove them with
a check that the protected code/path is untouched). An intent without IDs: cite `Desired outcome #n` / `Constraint #n`.
Other material rules cite `<path> — <section>`. An outcome only a release step can prove (a publish, a deploy, a
production check) gets `proved by R<n>` as its evidence and a step `R<n>` with a `check:` in `## Release`. Self-check before saving: every non-struck `I-n` has a row; an outcome
without evidence is a gap — add a task or a check, do not drop the row. Without an intent, include the section only
when several authoritative sources constrain the work, a conflict was resolved, independent dimensions exist, or a
real artifact is required.
Every live `E-n` of the intent's `## Acceptance examples` is named in the `check:` of a task or in the evidence of a
Reconciliation row, so verify can judge each one; an `E-n` is not a row of its own.

## Step 3: Explore the codebase

Before planning, understand the existing code through **parallel exploration**. Launch 2-3 Explore agents
simultaneously, each on a different aspect (`model: haiku`):

```
Agent 1 — Architecture & affected modules:
Task(subagent_type: Explore, model: haiku, prompt:
  "Find files and modules related to [feature domain]. Map the directory structure,
   key entry points, and how modules interact. Thoroughness: medium.")

Agent 2 — Existing patterns & conventions:
Task(subagent_type: Explore, model: haiku, prompt:
  "Find examples of similar functionality already implemented in the project.
   Show patterns for [relevant patterns: API endpoints, services, models, etc.].
   Thoroughness: medium.")

Agent 3 — Dependencies & integration points (if needed):
Task(subagent_type: Explore, model: haiku, prompt:
  "Find all files that import/use [module/service]. Identify integration points
   and potential side effects of changes. Thoroughness: medium.")
```

M: one wave (1-2 agents) is enough. L: as needed, facts only. Use the Step 1 reconnaissance as a starting point and focus
the agents on areas that need deeper understanding. After they return, synthesize: which files to create/modify, what
patterns to follow, dependencies between components, potential risks or edge cases. If `Task` is unavailable, use
Glob/Grep/Read directly.

**Coupling (only with `--coupling`; never turned on automatically).** Read
`${CLAUDE_SKILL_DIR}/../review/references/COUPLING.md` completely and apply it to the boundaries the plan touches;
conclusions go into `## Risks` and the task text as its `## In a plan` section says — no new section, no Settings key.

## Step 4: Write the plan

Create the task folder and write `plan.md` in the shape of `references/PLAN-FORMAT.md`, in this order: header
(`Level` · `Mode: feature` · `Status: draft`, `Authority:` line when an intent exists, `Settings:` line, then `Done means:` — verifiable outcomes, on L from I-n, on M from the request, then `Why:` — one plain sentence, on L copied from the intent) · Original
Request · Design (optional) · Requirements Reconciliation table + `Project rules check:` line · Risks · Review Focus · Tasks · Commit
Plan (5+ tasks) · Release (only when the change ships: merge, push, deploy, production jobs — never as Tasks).
Each `## Release` line carries ` — by: owner|orchestrator` and, when it waits for an event, ` — after: <event>` (`references/PLAN-FORMAT.md`).
`## Assumptions` (M and L) and `## Pre-mortem` (L only) go between Risks and Review Focus, in the shape of the reference.

**Task requirements.** Every task has a clear deliverable and expected behavior, file paths to change/create, a
verifying check, logging instructions as the `logging` Settings value asks, dependency notes when applicable, and
requirement source anchors plus applicable behavior combinations when the gate applies. Each task is completable in one
focused session; tasks are ordered by dependency (do X before Y). Run the Required Detail Gate from the reference on
every task: no "handle / support / wire up / as needed / etc."; an undecidable point becomes a blocking open question.

**How many tests.** Every task of an M or L plan has a `Tests:` sub-item; the number follows the price of a mistake:
- texts, settings, internal functions and what another test already checks — 0, with the reason: `Tests: 0 — text only`;
- ordinary behaviour — 1;
- money, data of others, rights, publishing — 1 main test and up to 3 for the dangerous cases: a repeat, a failure, empty or extreme values;
- a fixed bug — 1 that catches it.

The plan names the dangerous cases, the implementer adds none of its own. A test of `Focus:` is one of this number, not one more. A project rule
that asks for more tests wins.

**Rules check.** One line after the reconciliation table (after `Settings:` when there is none):
`Project rules check: read <files> — MUST violations: none` (`/sattva:check` later adds its `Coverage:` line directly
after it). Check the **text of every task** — including its Logging and Testing lines — against each MUST/MUST NOT (e.g. rule
"log only rows/leads/code" vs a task "log { code, message }" is a violation: fix the plan before Approve). List every
MUST/MUST NOT the plan would break as
`MUST violations: <rule> — <task>`. A MUST violation is a **blocker**, not a risk: fix the plan or ask the user.

If `docs/architecture.md` exists, the Rules check includes its layer dependency rules: a task whose files import across a
forbidden direction is a MUST violation like any other.

**`Pace: agent` — rules checklist before check.** Before you write the line, run the rule checklist of `${CLAUDE_SKILL_DIR}/../check/references/ANALYZE.md` 3.6 and its `## Accepted decisions` yourself, in this context: every MUST / MUST NOT line of the rule files read (a `paths:` rule only when a task's `files:` match it). A rule a path, import or pattern can express → a Grep over the task text and the files the tasks name; a rule that asks a task or a file for something (a line, a step, a probe first, a place for tests) → read every task it applies to for that thing. Each rule that applies to a task gets its own Reconciliation row (`<path> — <section>`, the task that obeys it as evidence). The line then reads `Project rules check: read <files> — MUST lines: <n> checked — MUST violations: none | <rule> — <task>`: `none` only after that checklist. A violation the plan cannot fix is a blocker → `RUSH: question` (`../implement/references/RUSH.md` § Stage rules).

**Risks.** `## Risks` after the Rules check line: `Could break:` / `Riskiest step:` / `Rejected alternatives:` — three
lines on M, more allowed on L.

**Assumptions and pre-mortem.** `## Assumptions` lists what the plan takes as true without proof — how a library behaves,
the format of a file it does not own, that nobody else writes to a file, what is not in the code — one `A<k>` line each,
with `if wrong:` (what breaks and where) and `confidence: high | medium | low`. `## Pre-mortem` (L) names five reasons
verify would send this task back to the plan — the intent misread, a wrong assumption, an uncovered case, the order of
the tasks, a check that proves presence and not behaviour — each `guarded by:` a task, a Reconciliation row or an
assumption. On L `/sattva:check` checks both (ANALYZE.md K.5).

**L touching security / auth / payments / PII** (the L sign from `/sattva:start`): add a `Threats:` block to Risks — one
line per threat (what an attacker or a mistake could do, where, and the task that closes it) — and add a task
`Run /sattva:security <scope> — files: … — check: Security gate pass|warn` before the final verify. Not security → no
block, no task.

**Review Focus.** `## Review Focus` between Risks and Tasks: up to five inputs or failures the tasks imply and no test of the plan touches yet,
the most harmful first; nothing to name → `none — <why>`. Look at: empty or very large input, a repeat or two runs at once, a failure half-way or an
unclear outcome, data of others or entered by hand, a limit of a read or of a term. Each `F<k>` names the expected behaviour and the
owning task, and that task gets a sub-item `Focus: F<k> — test: …` (`tests — no` → `manual check: …`): the test is written together with the code it checks. You
write the expected behaviour yourself; ask the user only when reasonable behaviours differ noticeably for the people who use it.

## Important rules

1. **No tests if Settings say no** — don't sneak in test tasks.
2. **No reports** — don't create summary/report tasks at the end.
3. **Actionable tasks** — each task has a clear deliverable.
4. **Right granularity** — not too big (overwhelming), not too small (noise).
5. **Dependencies matter** — order tasks so they can be done one after another.
6. **Include file paths** — help the implementer know where to work.
7. **Commit checkpoints for large plans** — 5+ tasks need a commit plan with checkpoints every 3-5 tasks.
8. **Reconcile before planning** — do not let a roadmap summary, lower-priority source, or internally consistent
   implementation override an unresolved behavioral requirement.
9. **Ownership** — this skill writes only the plan file; intent, rules and roadmap belong to their owners.

## Before approval

1. Answer against the draft and fix it: **What could this change break? Which step is the riskiest? What did you
   reject, and why?** Apply the **readiness bar**: an engineer who never saw this conversation can implement from the
   plan alone — every task names files, nothing says "as discussed", every reconciliation row has evidence.
   Then the form check, no model: `node "${CLAUDE_SKILL_DIR}/../verify/scripts/collect.mjs" <plan path> --form`. Each line
   under `plan form: <n> to fix` names a place and what is missing: fix it in the plan yourself and run the command again,
   once. `plan form: ok` or `plan form: skipped — …` → print that one line, nothing else. The command fails (exit code not 0,
   or no `plan form:` line) → one line `plan form: not run — <first line of its output>`, and go on as before. On L this runs
   before item 2, so the check agents do not spend on empty fields.
2. **L only — independent check.** Invoke the Skill tool with `sattva:check` and the arguments
   `<intent path> <plan path>`. It orchestrates fresh-context agents (an Opus analyzer, a Sonnet validator) from the main context. Its questions, the plan
   edits and any repeat run are its own (`check § Step 5`): do not fix its findings here and do not run it again for
   them. A `Coverage:` line that already allows Approve (`check § After the report`), with the intent unchanged and no
   edit found by the snapshot comparison there that needs a run, → do not call check again. Keep its final
   `Coverage: … verdict` line. Never self-check in this context instead.
3. Show the user the three answers (2-5 lines) and, on L, the coverage line, plus the `Settings:` line (they may change
   it).
   On L, run `node "${CLAUDE_SKILL_DIR}/../verify/scripts/collect.mjs" <plan path> --form` of item 1 again right before the
   Approve question below (check may have edited the plan); its edits follow `check § Step 5 — When a new run is needed` like
   any other. On M and L, lines still listed after the last run go next to the Approve question below as `⚠️ Form: <line>`;
   Approve stays allowed.
   On M, and on L when the condition of `check § After the report` holds, AskUserQuestion: "Approve plan" /
   "Adjust"; on L without it there is no such question and `Next:` is `/sattva:check`. On "Adjust", revise and repeat; on L an edit that needs a run
   (`check § Step 5 — When a new run is needed`) calls check once, after each "Adjust", before the repeat asks again.
   Before that question print the `## Review Focus` list whole, with each expected behaviour (or its `none — <why>` line), on M and L alike: this is where
   the user sees and corrects it.
   Print with it the line `Tests: <total> new — dangerous cases: <list> | none`, summed over the `Tests:` lines of the tasks.
   With `Pace: agent` (Approve without the user) a line still listed stops the chain as a `RUSH: question` instead.
   On M print, before that question, one line per assumption with `confidence: low`:
   `⚠️ A<k> (low): <assumption> — if wrong: <…>`; none → `Assumptions: no low-confidence lines`; an M plan with no
   `## Assumptions` section → `Assumptions: section absent`.

## On Approve

Set `Status: approved` in the plan header. Make the baseline commit of intent and plan by the project's commit
convention (the chain is the audit trail; stage only the task folder). Then tell the user:
**Commit scope.** If the project has commitlint (`.commitlintrc*`, `commitlint.config.*`, or a `commitlint` key in
`package.json`) with a `scope-enum` rule, use only a scope from that list — the closest one (e.g. `docs`), or no scope
if the rule allows it; never a scope the hook rejects. No scope list → keep the Sattva scope (`docs(plan)`).

**`Pace: rush`** → after the approval commit read `${CLAUDE_SKILL_DIR}/../implement/references/RUSH.md` and run the
chain now, in this turn, instead of the advice below (no fresh session, no `/clear`).

**Plan stage of agent mode** (prompt starts with `Sattva rush stage: plan`, `Pace: agent`): Approve by the rule of
§ Stage rules of `../implement/references/RUSH.md` (check `verdict: PASS`, at most 2 rounds), without AskUserQuestion;
after the approval commit end with `RUSH: done` — the driver runs the next stage. The `## Review Focus` list and the
`Tests:` line of § Before approval are printed in the stage answer all the same; no question follows them; the driver
puts them into its end message to the parent, or prints them in its chat when there is none (`RUSH.md` § Agent item 7). So are the `Open after run <N>: late — …` lines of `## Risks`, right under that list. Outside the
stage — as usual.

- implement in a **fresh session** — a new conversation or `/clear` (not `/compact`) — with
  `/sattva:implement <plan path>`; Sonnet is enough for a plan this explicit;
- finish with `/sattva:verify`;
- while the plan is `draft`, a hook refuses code edits outside `docs/sattva/`; lift it with `Status: abandoned` in the
  header or the env var `SATTVA_GATES=off`.

STOP after planning; the user decides when to implement — unless `Pace: rush`: then the chain runs (RUSH.md). If the plan is not ready for implementation (a blocking open
question remains), say so, leave it `draft`, and list the questions.

Suggest freeing context before implementation: `/clear` (full reset), not `/compact`.

## Project memory (memlab, optional)

If memlab is available, use it before broad exploration: `search_code` for the files and symbols the tasks will touch
(then read point-wise at the returned `path:line`), `search_decisions` for prior decisions, ADRs and postmortems on the
same area. A prior decision is a source in the Requirements Reconciliation Gate like any other: cite it, and treat a
conflict with it as a conflict (ask and STOP). No memlab — Explore as above.
