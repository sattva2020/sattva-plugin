---
name: check
description: "Sattva: independent check of a plan before Approve — deep codebase analysis, a fresh validator, and a line for every intent line (I-1…) with Coverage % and PASS/FAIL. Finds missing or vague tasks, wrong dependencies, duplicates, unrequested work and project-rule violations; edits the plan only after the human confirms. Never edits code. Use before Approve on an L change, after a retrospective intent, or when intent.md changed after the plan."
argument-hint: "[<intent path>] [<plan path>] [full] [<request — what to change in the plan>]"
allowed-tools: Read Edit Glob Grep Agent AskUserQuestion Bash(git *) Bash(node *feedback.mjs*)
model: opus
effort: high
---
<!-- derived from ai-factory@2.19.0 skills/aif-improve/SKILL.md (MIT); see THIRD_PARTY_NOTICES.md -->
# Sattva · check — refine the plan with fresh eyes

The plan was written by one context; this skill re-checks it with two other contexts (an analyzer and a validator) and
shows the human only what survives. It is read-only for code: it never edits source files, only the plan, and only after
an explicit answer.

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

**Feedback.** If the context has a `Sattva feedback: on` line, write the self-report it describes only when the owner asks, before the closing summary — never by itself (skill: `check`).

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

## Core idea

(Cost: the first run — an Opus analyzer and a Sonnet validator; a repeated run — only what changed in the plan, Step 2. The validator is
mandatory here; in upstream AI Factory it was the optional `+check`.)

1. `sattva:analyzer` re-reads the codebase deeper than the planner did and lists findings.
2. `sattva:validator` (always, fresh context) re-reads the plan and the cited files and keeps, modifies or drops each.
3. You show the report and `Coverage: … · verdict`, ask, and only then edit the plan.

## Step 1 — resolve the inputs

`$ARGUMENTS` = `<intent path> <plan path>`, or `<plan path>` only, or nothing — then, optionally, a free-text
**request**: what the user wants changed in the plan (`/sattva:check <plan> add a migration rollback task`). The
leading words that are existing files or folders are the paths; everything from the first word that is not one is the
request, except that a word `full` right after the paths is a flag (full run, Step 2), not request text. No such text →
`Request: none`.
- Two paths: use them. A path may be a task folder — then `intent.md` / `plan.md` inside it.
- One path (plan): take the intent from the plan's `Authority:` line, if there is one. No Authority line → no intent;
  say so, skip `intent-gap` and the I-n lines (Coverage then reads `n/a`). **Decisions instead of an intent file:** when
  Authority or `## Original Request` points to a numbered grill decision list (`D1…`) rather than a file, check that
  list as the intent (`D1 covered — …`), and head the report `Intent: reconstructed from the plan's D-list, not a signed
  intent.md` — the verdict is then advisory, and recommend `/sattva:intent` to record it.
- Nothing: the active plan. It is: the plan.md of the newest task folder under docs/sattva/ — newest by the date prefix of the folder name, ties broken by the plan.md modification time — whose Status is draft, approved or implementing. A plan elsewhere (an older task folder outside docs/sattva) is used only when its path is given explicitly as the argument. Its intent from Authority.
- No plan found: print `FAIL: plan not found` and stop.
- On an **approved** plan the report only reports: changes to the plan are applied after the user's answer (Step 4),
  never directly.

Read the plan **completely**. Note what is done (`- [x]`, never touched), the `## Original Request` (the scope anchor,
never touched), the Settings line, the Requirements Reconciliation table, the Risks, the Tasks and the Commit Plan.
Project rules (those that exist): `CLAUDE.md`, `.claude/CLAUDE.md`, `docs/architecture.md`, `.claude/rules/**/*.md`
(`paths:` rules apply only to matching files), `AGENTS.md`. Intent
status not `accepted`, or intent.md changed after the plan's first commit (`git log`) → remember it for the Notes line.

## Step 2 — analyze

### Full run or changes only

Before the analyzer, as separate commands, each `git -C <plan folder> …` (the plan may be in another repository):
`git hash-object -w <plan>` and, with an intent, `git hash-object -w <intent>`. They only write an object to the git
database — no commit, index or file; the ids are the first 12 characters. Every `git` command of this step runs under
`-C <plan folder>` with `<plan>` and `<intent>` as absolute paths: under `-C` a relative path is read inside the plan
folder and fails. This is the
snapshot of what the agents read, taken before the Step 5 edits. No git, or a command failed → `base none`.

Full run, named in `Run:` by the first reason that holds: `full` in the arguments · the plan's `Coverage:` line has no
`base`, or `base none` · `git cat-file -e <plan id>` fails · `git diff` exits non-zero (its empty output then reads as
"no changes") · the intent id in the line differs from `git hash-object <intent>` (also none ↔ some) · the last verdict
is FAIL and its report is not in this conversation. Otherwise **changes**.

**`Pace: agent`** in the plan header (before the first `## `) — only then two of these reasons give way. (1) The intent id differs, `git cat-file -e <intent id>` succeeds and `## Implementation notes` has the `check run <M>` line whose `base <plan id>/<intent id>` equals the `base` of the old `Coverage:` line (`M` = its `run`) → **changes**, not full: `Run: <N> · changes since run <M> — intent re-signed`, and the analyzer also gets `Intent diff:` — `git -C <plan folder> diff -U0 --no-color <intent id> -- <intent>`, its `@@` headers and removed lines verbatim, added lines only as numbers. An `Intent diff:` with any changed line counts as something left: `Nothing changed since run <N>` does not apply. (2) The last verdict is FAIL and its report is not in this conversation, but that `check run <M>` line (matched by `base`) exists → its `carried:` list stands for the report. A failed command or no such line → the full run, as above. `N` is counted as below, 1 after an intent change.

`M` = `run` in the old line. `N` = `M` + 1; 1 when the line has no `run`, the intent changed, or the plan was approved
since (`Status:` in `git cat-file -p <plan id>` is `draft`, in the plan now it is not; with no snapshot approval cannot
be proved, so `M` + 1).

Changes: run `git -C <plan folder> diff -U0 --no-color <plan id> -- <plan>`. The analyzer gets `Mode: changes`; the `@@`
headers and the removed lines (`-`) verbatim; for added lines only their numbers from the header; `Carried findings:` —
`C1…` (group, anchor, text) or `none`; for an `intent-gap` the text also names its I-n and that status. Carried = every
finding of the last run that held its verdict at FAIL and that no edit of its Step 5 closed: a kept `goal-drift` or rule violation, an
`intent-gap` whose I-n was `missing`, a `Narrows` item left by "Keep I-n as it is" without the task that delivers I-n,
and each `Carried C<n>: open` of that run; also every kept `intent-gap` whose I-n was `partial` and that no edit closed
(it does not hold FAIL by itself: it counts 0.5, Step 4). Which carried one holds FAIL is Step 4's rule; it never
narrows this list. They come from its report (not in this conversation → a full run, above). Not an edit, so left out: ticks `[ ]`/`[x]`, `BLOCKED:` tails, `Status:`,
`Coverage:`, `## Implementation notes`, `## Debt`; in `## Release` only ticks. Nothing left, no carried and
`Request: none` → no agents: print `Nothing changed since run <N>` (N = `run` in the line); the Coverage line stays
without ` · not re-checked`.

### Launch the analyzer

Called from `/sattva:plan` → `### When a new run is needed` (Step 5) says first whether the agents may start.

Launch one agent: `subagent_type: "sattva:analyzer"`. Its prompt names, as absolute paths: the plan, the intent (or
"none"), the rule files, the request (or "none"), whether memlab MCP tools are available in this session, and the instructions `${CLAUDE_SKILL_DIR}/references/ANALYZE.md` ("read it completely and
follow it"). It returns findings `F1…` (groups `missing`, `improvements`, `removals`, `out_of_scope`, `intent-gap`,
`goal-drift`, `rule-violation`), dependency lines `D1…`, and the `I-n status:` lines. With `Pace: agent` in the plan header the prompt also has the line `Pace: agent`, and `Intent diff:` when (1) above holds.
Its `Notes:` line, if any (`Review Focus absent` on an older plan, or `Assumptions absent`), goes into `Notes:` of the report; it is not a finding.

If the analyzer fails or returns nothing: print `FAIL: analyzer failed (<reason>)` and stop — a check with no analysis
is not a PASS.

## Step 3 — validate (always)

Number the findings `Item 1…` in group order (goal-drift, missing, improvements, removals, out_of_scope,
intent-gap, rule-violation), keeping the F-id and the group in each heading. If the list is empty, skip the validator: hidden = 0,
adjusted = 0.

Launch a **fresh** agent: `subagent_type: "sattva:validator"`. Pass the plan path, the intent path, the rule files, the request,
`${CLAUDE_SKILL_DIR}/references/VALIDATOR.md` and the items — not the analyzer's reasoning. Parse by `### Item N`
headings. The group is always the original one; a differing `Group:` makes the block malformed.
- `keep` → unchanged. `modify` → replace the text with `Modified-text`, adjusted += 1. `drop` → remove, hidden += 1.
- `Carried C<n>: open` → back into the report in its own group, not sent to the validator; `fixed` → Notes; no line →
  `open`. An item with `Narrows:` stays in its group; the validator may `modify` or `drop` it (check 8c).
- `Pace: agent`: a `Late: yes` line of the analyzer's item stays on it after `keep` or `modify`.

Failure modes:
- a block is malformed (no heading, no `Verdict`, unknown token, `modify` without `Modified-text`, group changed) → treat
  it as `keep`; end the report with `WARN [validator]: validator response for item N was malformed, kept as-is`;
- the whole call failed (empty, error, timeout, refusal) → all items `keep`, no Hidden/Adjusted rows, end the report
  with `WARN [validator]: validator failed (<reason>), all items kept as-is`.

Then recompute the dependency fixes yourself, against the post-validation plan state: start from the plan's tasks, add
tasks from `missing` keep/modify, remove tasks targeted by `removals` and `out_of_scope` keep/modify (a dropped removal
keeps its task, which stays a valid target); `improvements` never change the graph. Discard every `D` that points at a
task absent from that state. Dependencies are not sent to the validator.

A validator `drop` of a `missing`/`partial` gap on an I-n means the validator found the delivering task: that I-n is
`covered`. Otherwise the analyzer's `I-n status:` lines stand, adjusted by kept/modified `intent-gap` findings.

**Second opinion (dispatch).** As one Bash command of its own, in the background:
`node "${CLAUDE_SKILL_DIR}/../verify/scripts/dispatch.mjs" check --json --plan <plan path>` and follow
`${CLAUDE_SKILL_DIR}/../verify/references/DISPATCH.md` (no result, a refused call → one line, no retry, go on).
`noop` → nothing but its `notice`, if any. Its findings are not validated items: they
never change the counts, the Coverage or the verdict; confirmed ones go under `#### 🔁 Second opinion` and the human
may add them with the others in Step 5.

## Step 4 — present

Report shape (structure fixed; wording in the user's language):

```text
## Plan Check Report

Plan: <path> · Intent: <path | none> · Request: <text | none>
Run: <N> · full — <reason> | changes since run <M>
Tasks analyzed: N

### Findings
#### 🆕 Missing Tasks (N found)
#### 📝 Task Improvements (N found)
#### 🔗 Dependency Fixes (N found)
#### 🗑️ Removals (N found)
#### 💡 Out of scope — for later (N found)
#### 🎯 Intent gaps (N found)
#### ⛔ Rule violations (N found)
#### ✂️ Narrows the intent (N decisions)
#### 🔁 Second opinion (N differences)  ← only with dispatch on; not counted in the Summary

#### 📋 Summary
- Missing tasks: N · Tasks to improve: N · Dependencies to fix: N · Tasks to remove: N · Out of scope: N
- Intent gaps: N · Rule violations: N · Narrows: N
- Hidden by validator: N · Adjusted by validator: M

I-1 covered — Task 2 · check: <the proving check>
I-2 partial — <what is missing>
I-3 missing
Notes: <intent not accepted / rework signal / numbering> | none
Coverage: <covered>/<total> = <p>% (partial counts 0.5) · verdict: PASS | FAIL · <date> · run <N> · base <plan id>/<intent id|none>
Dispatch: <manual — <agent> | <agent>: agrees | <agent>: <n> differences | skipped — <reason> | error — <reason>>  ← DISPATCH.md; noop → none, or `Dispatch: <notice>`
```

Items in the first five groups are prose with no labelled fields: (1) behavioural impact — what breaks or gets harder if
the plan stays as is; (2) optional note — a short code citation `path:line`; (3) plan anchor — `Task #X` ("after Task #X"
for new tasks); (4) suggested edit — concrete. Dependencies use the short form
`Task #X should depend on Task #Y. Reason: …`. Omit empty groups. `verdict` is `PASS` only with no `missing` I-n, no kept rule violation, no kept `goal-drift`, no open carried one of them,
no `Narrows` and Coverage ≥ 90 % (a carried `intent-gap` holds FAIL only when its I-n is `missing`; with a `partial`
I-n it counts 0.5 and the ordinary rule decides); otherwise `FAIL`. A kept `goal-drift` is shown first:
"The plan delivers <Y>, you asked for <X>" — the fix is `/sattva:intent`, not a plan edit. With no intent: drop the I-n lines and write
`Coverage: n/a · verdict:` by the other two conditions.

**`Pace: agent` — late findings.** A kept `rule-violation` or `improvements` item with `Late: yes` does not hold FAIL and is not part of Apply, unless the rule it breaks speaks of money (payments, prices, spending), publishing (push, release, deploy, a post) or rights (permissions, access, the owner's sign-off): such a finding holds FAIL as any other. A late item that does not hold FAIL stays in its group, marked `(late → ## Risks)`; Step 5 writes it to `## Risks`; a late item that holds FAIL loses `Late: yes` and is applied like any other. `intent-gap`, `goal-drift` and `Narrows` are never late.

No findings at all: `Plan looks solid — no significant gaps.` plus the I-n lines and the Coverage line.

A finding with a `Narrows:` line leaves its group for `#### ✂️ Narrows the intent (N decisions)`: one line per decision,
`I-5, I-7 → /sattva:intent <intent path> — D<next>: <text>`, `D<next>` = the highest D in the intent's Decisions log + 1.
It is not part of Apply and edits no plan; verdict FAIL. Each line gets its own question: **Narrow — via /sattva:intent** ·
**Keep I-n as it is**.

Then `AskUserQuestion`: **Apply all** · **Let me pick which ones** · **Nothing — keep the plan as it is**. "Let me pick"
→ one question per item. "Nothing" → no edit, but the Coverage line is still written (Step 5, last paragraph).

## Step 5 — apply (only after the answer)

Only after the user's answer on this run's findings, edit the plan with `Edit`, surgically — never regenerate it:
- improvements: reword the task line, keep `— files: … — check: …`, add the missing path or check;
- missing: add `- [ ] N. …` in the right place (before the first task that depends on it);
- numbering: whole numbers only (never `5a`: verify reads only `- [ ] N.`). A `[x]` in the plan → new tasks go to the end,
  no renumbering, no edit of `[x]`; otherwise insert in place and renumber, with the references in `Depends on`,
  Reconciliation, Risks, Commit Plan, Release. The `Task <n>` of a `## Review Focus` line is renumbered too. So are the `Task <n>` and `Row <k>` in `## Assumptions` and `## Pre-mortem`. A reference to a removed task in `[x]` tasks and Implementation notes stays;
- check paths, commands and names from a suggested edit or `Modified-text` against the repository before inserting them;
- never write a `## Debt` line (only `/sattva:verify accept` and release mode do): a known limit goes to `## Risks`;
- removals / out_of_scope: delete the task, renumber by the numbering rule above, fix the references;
- dependencies: move the dependency before its dependent, or write `after task N` in the line;
- intent-gap: add the delivering task or the proving check, and a row in `## Requirements Reconciliation`
  (`| Decision | Source | Verification evidence |`, Source = `intent — I-n`);
- rule-violation: change the step so it obeys the rule; update the `Project rules check:` line;
- keep Reconciliation, `## Review Focus` with its `Focus:` lines, `## Assumptions`, `## Pre-mortem`, Risks and Commit Plan in step with the tasks (≥5 tasks → a Commit Plan must exist);
- Narrow → `/sattva:intent` does it (check never edits the intent). Keep → `## Risks` gets `I-n stays in full — narrowing
  declined <date>`, and the finding becomes an `intent-gap` item of this step: show the task or check that delivers I-n in
  full, add it only after the answer; not added → the finding stays carried.
- `Pace: agent` — late items that do not hold FAIL (Step 4): no plan edit; one `## Risks` line each, `Open after run <N>: late — <group> — <rule path:line | —> — <finding> — Task <n>`.
- `Pace: agent` — sweep of the class, after this run's edits and before the Coverage line, in this context, no agents: for each `rule-violation` edited — the same rule over every task of the plan, the text just written included (a rule a path, import or pattern can express: the Grep of `references/ANALYZE.md` 3.6 over the task lines and the files they name; otherwise read each task whose `files:` the rule's `paths:` match); for each `intent-gap` edited, and each Keep item — the written text against the same I-n and against every I-n whose Reconciliation row names the edited task: a path, branch, flag or case the text adds gets its own check in that task and is held against every I-n line that speaks of it. What it finds is fixed in this Step 5, as an edit of this run. One line per finding under the refinement summary: `Swept F<n> — <rule path:line | I-n> — tasks <list> — clean | fixed Task <k>, …`.
- `Pace: agent` — run record: after the Coverage line, one line in `## Implementation notes`: `- <YYYY-MM-DD> check run <N> — verdict <PASS|FAIL> — base <plan id>/<intent id|none> — carried: C1 <group> · <anchor> · <text>; … | none` — what Step 2 of the next run carries, as this run leaves it. It is not an edit (Step 2).

Finally write — or replace — the line `Coverage: <covered>/<total> = <p>% (partial counts 0.5) · verdict: <PASS|FAIL> ·
<date> · run <N> · base <plan id>/<intent id|none>` directly after the `Project rules check:` line (`run` and `base` of this
run, Step 2). After `base` one tail may stand: ` · not re-checked` or ` · open items in Risks — accepted by the user <date>`;
one replaces the other. After edits, recount the I-n against the edited plan yourself, in this context, with no agents.
Close with the refinement summary, counted from the edits you just made (not from the findings list): `Plan refined: <a>
added / <c> changed / <r> removed` — added = new tasks (missing, intent-gap), changed = reworded tasks, moved dependencies,
rule-violation and check-only intent-gap edits, plus edits of other sections (Design, Release, …) that belong to no task
edit, one per section; removed = removals and out_of_scope. It counts tasks and sections, not edits: several edits of one
task are one; `R<n>` and `Commit Plan` are the Release / Commit Plan section, not a task. The answer "Nothing" → `Plan
refined: none — kept as is`. Under it, `git diff --stat` for the plan. Plan not in git yet (untracked, so the diff is
empty) → write `diff: plan not in git yet` and name the edited tasks and sections; no `git add`. Nothing is committed here.
Only check writes the `Coverage:` line; no other skill recomputes it.

### When a new run is needed

The only place of these conditions; `## After the report` and `/sattva:plan` refer here.
- Needed: the last run FAILed and at least one edit was made (`narrowing declined` and `Open after run <N>:` lines in
  `## Risks` are not edits); or edits, whoever made them (by hand, "Adjust"), added or removed a task or closed an
  `intent-gap` or `rule-violation`.
- Not needed after a PASS: `improvements`, dependencies, an edit of another section that leaves the task set and the
  I-n lines alone.
- The recount after edits updates the number and may lower the verdict but never turns FAIL into PASS: PASS comes only from
  a run of the agents.
- Needed and `run` < 3 → check itself, in the same turn, without asking, goes to Step 2 with `run N+1`; its findings go to
  the Step 4 menu again.
- Needed and `run` ≥ 3 → no agents: the Coverage line gets ` · not re-checked`, then the limit menu: **Record the rest in
  ## Risks — I decide on Approve (Recommended)** · **/sattva:intent <path>** (only with an intent) · **Stop here**. The first
  writes a `## Risks` line `Open after run <N>: <finding or unchecked edit>` per item and puts ` · open items in Risks —
  accepted by the user <date>` in place of ` · not re-checked`.
- Called from `/sattva:plan` (not by the user), the agents would have to start and `N` (Step 2) is over 3 → no agents, the
  limit menu at once; `Nothing changed since run <N>` is decided before. `/sattva:check` typed by the user always runs,
  also after the third run.
- `run` < 3, last run FAIL, no edits (answer "Nothing" or "Keep I-n as it is" with no other edit) → no new run, no Approve.
  `run` ≥ 3 → the limit menu, without ` · not re-checked`.
- Any "Narrow" answer: first make the other accepted edits and write the Coverage line (verdict stays FAIL), then
  `/sattva:intent`, only then a run. intent.md updated → check itself starts a full run with `run 1`, even with no other
  edits; the intent still waits for the user → no run, `Next:` names `/sattva:intent <path>`, no limit menu; the user
  refuses to narrow → the answer counts as "Keep I-n as it is", the other edits follow the rules above.
- `Pace: agent`: the run after the intent update is the changes run of Step 2 (`intent re-signed`) when its conditions hold, still `run 1`; otherwise the full one.
- An edit outside check that needs a run → ` · not re-checked`, replacing ` · open items in Risks — accepted by the user …`
  too (his consent was for the earlier plan). An edit that needs none leaves the line as it is.

## Important rules

1. **Don't rewrite from scratch** — improve the existing plan, don't replace it.
2. **Preserve completed work** — never modify or remove `- [x]` completed tasks.
3. **Traceable improvements** — every change must be justified by codebase analysis or user input.
4. **Respect settings** — if Settings say tests "no", don't add test tasks. If logging is "minimal", don't add verbose logging tasks.
5. **No gold-plating** — don't propose adding tasks outside the feature scope unless critical. When you find a task already in the plan that drifts outside scope, route it to the "Out of scope" report section, not to "Removals" — the user should see useful-but-not-here ideas separately from dead-weight duplicates.
6. **Minimal viable improvements** — suggest only what matters, not every possible enhancement.
7. **User approves first** — never apply changes without user confirmation.
8. **Keep plan file in sync** — the plan file MUST match the task list after improvements.
9. **Original Request is immutable** — use `## Original Request` to judge scope and preserve it verbatim on every plan edit.
10. **Requirements remain external evidence** — never rewrite requirement, intent, rules or architecture artifacts to make the plan look consistent; refine the plan or report the conflict.
11. **Code is never edited here.** A checked box is not evidence — judge by the plan text and the code, not by the marks.

## After the report

Approve is offered only when the `Coverage:` line has `verdict: PASS` without `not re-checked`, or ends with `accepted by the
user <date>` (then the question names the verdict and the number of `Open after run <N>` lines). A line from an earlier
turn is no proof, the plan may have been edited: compare it with its snapshot, `git diff -U0 --no-color <base plan id> --
<plan>` (as in Step 2: `-C <plan folder>`, absolute paths), leave out what is not an edit (Step 2) and judge the rest by `### When a new run is needed` (Step 5; with the
`accepted by the user` tail the `Open after run <N>:` lines and the edits they name do not count). An edit that needs a run,
or `base none`, no snapshot, a failed command → ` · not re-checked` and `/sattva:check`. No Approve → `Next:` is
`/sattva:check`. Approve → `Approve plan`, then `/sattva:implement`. The gate on code edits stays until the plan is approved
(lift: `Status: abandoned` in the plan header, or env `SATTVA_GATES=off`).
