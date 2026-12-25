---
name: fix
description: "Sattva: fix a bug regression-first — reproduce, failing test, smallest fix, same check green; root cause and prevention recorded in the plan. Fix now (S) or plan first (M). Use only via explicit /sattva:fix [bug description or error], or /sattva:fix verify to fix every finding of the last FAIL verify.md in one pass."
argument-hint: "<bug description or error message> | verify (every finding of the last FAIL verify.md) | (empty: continue the active fix plan)"
allowed-tools: Read Write Edit Glob Grep Bash AskUserQuestion Task Bash(node *feedback.mjs*)
model: opus
effort: high
disable-model-invocation: true
---
<!-- derived from ai-factory@2.19.0 skills/aif-fix/SKILL.md (MIT); see THIRD_PARTY_NOTICES.md -->

# Sattva · fix — bug fix workflow, regression-first

Fix a specific bug or problem in the codebase. Two modes: **fix now** (level S, a short plan created directly in
`implementing`) or **plan first** (level M, a `draft` plan in the `/sattva:plan` format, then Approve and
`/sattva:implement`). The default workflow is regression-first whenever a regression check is needed: reproduce the
problem, confirm the reported behavior, implement the fix, then verify the same check passes.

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

**Feedback.** If the context has a `Sattva feedback: on` line, write the self-report it describes only when the owner asks, before the closing summary — never by itself (skill: `fix`).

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

## Workflow

Keep going without asking while the next step needs no human decision; stop only before a destructive action, an irreversible external action, or an action outside the repository — and say which.

### Canonical Regression-First Policy

A **regression check** is the smallest useful test, command, fixture, API call, browser scenario, script, or documented manual/runtime reproduction that proves the reported bug or validates the expected behavior.

When a bug needs regression coverage, every workflow path (fix-now, plan-first, and existing-plan execution) follows this policy:

1. Identify the minimal regression check that should reproduce the issue or encode the expected behavior.
2. Execute the check before implementation and confirm it fails or reproduces the reported problem.
3. Implement the smallest fix addressing the root cause.
4. Re-run the exact same check and confirm it passes.
5. Only after that, run related existing checks when practical and suggest broader coverage if useful.

Fallback behavior:

- If no automated/executable check is available, document the narrowest manual/runtime reproduction and why no executable check exists. Treat that documented reproduction as the regression check for Step 4 when it can be rerun.
- If no useful regression check exists at all, record the reason before implementation. Ask whether to proceed with the likely fix, adjust reproduction, or investigate further.
- If the pre-fix regression check passes unexpectedly, treat it as a reproduction mismatch: record the command/check, inputs, environment assumptions, and observed result. Then use the fallback above.

Do not duplicate or weaken this policy in later workflow sections. Later steps should reference this section and add only local execution details.

### Test files are never edited (the gate enforces it)

The regression test is written as a **NEW file**. Your own new test (not yet committed in HEAD) may be edited freely;
test files that exist in HEAD are not edited — while a fix plan is `implementing` the Sattva hook denies any change to
them, including overwriting with `Write`. If an existing test
is itself wrong, STOP and ask the human; they decide (and set `Status: abandoned` in the plan header or
`SATTVA_GATES=off` themselves). Never route around the gate (Bash, renaming, copying over).

### Step 0: Existing fix plan and project context

1. **Active plan.** It is the plan.md of the newest task folder under docs/sattva/ — newest by the date prefix of the folder name, ties broken by the plan.md modification time — whose Status is draft, approved or implementing. A plan elsewhere (an older task folder outside docs/sattva) is used only when its path is given explicitly as the argument.
   - `$ARGUMENTS` empty and the active plan has `Mode: fix` → "Found existing fix plan. Executing the fix based on the
     plan." Skip Step 1; if `draft`, STOP ("Approve it in `/sattva:plan` first"); otherwise `take` it (see "One
     session per plan") and only then, if `approved`, set `Status: implementing`. **Runtime resources (worktree):**
     once, as a command of its own, `node "${CLAUDE_SKILL_DIR}/../implement/scripts/worktree-check.mjs" --linked-only`
     (static, read-only: ports, `container_name`, Compose project, volumes, networks shared with another worktree).
     One line (nothing to check) → show it or stay silent; a conflicts report → one line (conflicts found:
     <kinds of resource>), plus the rows and the hint only for an environment this plan starts, never the whole table,
     and go on, no question, no stop; exit 1 → one line and go on. Go to Step 2 using the plan as a
     guide, still applying the Regression-First Policy.
   - `$ARGUMENTS` empty and no fix plan → "No fix plan and no problem description. Run `/sattva:fix <description>`."
     STOP.
   - `$ARGUMENTS` is `verify` or `verify critical` → `take` the active plan, then **Verify findings mode** below; it
     works inside the active plan, no question.
   - `$ARGUMENTS` given while another plan is active → say which one and ask: finish it, or mark it `abandoned`; after
     setting `abandoned`, run `release --any <that plan>` (see "One session per plan").
2. **Project context.** Read, in this order, what exists: `CLAUDE.md` and `.claude/CLAUDE.md`; `docs/architecture.md`;
   `.claude/rules/**/*.md` (a rule with `paths:` applies only to matching files); `AGENTS.md`.
   Use them to avoid fixes that violate project structure or conventions; MUST / MUST NOT lines
   there are project rules. Infer the Settings (tests: a runner or test files exist; logging: an existing logger; docs: `docs/`
   or a README with usage sections) — they are written into the plan, never asked.
3. **Past lessons — before any code change.** Load what earlier fixes taught about this area (it does not count
   against the Step 2 budget):
   - memlab, when its tools are available: `search_decisions` on the error text and on the affected module or files
     (in a git worktree pass `root` = the worktree); read the notes it returns at their `path:line`;
   - the `.claude/rules/**/*.md` files `/sattva:evolve` wrote whose `paths:` match the files you will touch (already
     read in 2 — look again at those);
   - no memlab → the `## Root cause` / `## Prevention` sections of the 10 newest `Mode: fix` plans under docs/sattva/
     (newest by the folder's date prefix).
   Prefer recurring Root cause / Prevention patterns. Name what applies in one line — `Lessons: <note or rule> — <how
   it shapes this fix> | none found` — and write that line into task 1's evidence in the plan.

### Verify findings mode — `/sattva:fix verify`

**At the ceiling — first.** Run `node ${CLAUDE_SKILL_DIR}/../verify/scripts/collect.mjs <plan> --history`. A
`ceiling: reached` or `stall: reached` line → fix nothing: say that the verifier will not run for this plan again until every open finding
is decided (accept / debt / back to the plan), and make the Next `/sattva:verify <plan>` (it shows the ceiling or stall menu).

**Before the first edit** read `${CLAUDE_SKILL_DIR}/references/VERIFY-MODE.md` whole and follow it: note `HEAD`; a class
that was already in the last judged run gets a change of approach, not one more patch; after item 7 run the project's
quick rule tests, then let the independent `sattva:fix-reader` read the fix — at most twice — before the commit of item 8.

`verify critical` narrows the list to the critical findings: every `wrong` line, every `silent … — critical` line, every open `review <n> — critical`
line of `## Sweep`, and an Architecture or Security gate `fail`. The rest (rule-only findings, `Settings: violated`) are listed as `left open` in the report — they keep the
verdict FAIL until fixed or until their rule changes.

**Cause first.** A `wrong` / `missing` line with `Cause: plan | intent`: look for the quoted words of its `Cause:` in the live text
of the file `<path>` — in a plan without `## Implementation notes`, in an intent without struck `~~I-n …~~` lines and without
`## Decisions log` (the line number does not count: an edit above shifts it; old words in a "was: …" record or in a struck line are
the trace of an edit, not the text). The words are there → the line was not changed → fix the finding neither by code nor by an edit of
the plan or the intent: `not fixed — cause: plan <path:line> → /sattva:plan <plan>` (`intent` → `/sattva:intent <intent>`), and that
command is the `Next:` after the pass. The words are gone → the line was changed → fix the finding as an error of the code, by the
present text of that line. A line without `Cause:` is a finding of the code. The other findings of the pass are fixed as usual.

Read `verify.md` next to the active plan. Its verdict is not FAIL → say so and STOP. `not proven`, `BLOCKED` and
`Unconfirmed` items, `Advisory:` and `Minor:` lines (the `Advisory: review … — suggestion` lines of `## Sweep` too),
`Advisory: silent …` and `Declined to judge:` lines,
the ids on `Late: … (advisory)`, the keys under `accepted findings:` in `## Checks` (a row id there only while carried as `accepted`; judged again in `## Report` it is a defect) and the `## Carried` rows are not
defects — leave them out of the list and do not fix them. Otherwise fix all of them in one pass inside the active plan — every finding and every place
of its class: no new plan, no mode question. The task files are the `files:` list in `## Checks` of that `verify.md`
plus the files changed since its commit. In this order:

1. **The list.** Each `rule … — fail` line with all its `file:line`, the places after `sites to cover:` and its
   `Class:` — minus the places whose file is under `accepted violations:` for that rule in `## Checks` (any line); every `wrong` line with its `Class:` and
   `Repro:`; every `silent … — critical` line with all its places, its `Class:` and `Repro:`; every `Decision:` line; every `Unrequested:` item; `Settings: violated`; an `Architecture gate: fail`;
   from `## Sweep` of that `verify.md`, each `review <n> — critical` line with its `Repro:` and `Fix:`, and the security
   findings behind its `Security gate: fail`.
   An `Unrequested:` item is fixed by tracing it: a change inside the scope of an existing task (the same class of
   fix, a neighbour its rule asked to walk) → write it into that task's text in the plan (a drift edit, not only a
   note); a change no task covers → revert it; a change worth keeping that no task covers → new work (item 2). A `## Report` that is
   `not judged — … failed`: each `build:` / `test:` line of `## Checks` with ` → fail` is a finding, and its output is
   the regression check (`touched: … → fail` there is a finding too). A `full run: … → fail` line in `## Checks` of a judged report is a
   finding as well: its red tests are in the files of `test log:`. Print the list numbered. Before each finding of this list run `beat` (see "One session per
   plan").
2. **New work is not a fix.** A finding whose fix needs a function, task, endpoint, screen or behaviour that no task,
   row or `I-n` asks for is not fixed here: `not fixed — new work: <what> → /sattva:plan <plan path>`, and then that
   command is the `Next:` line.
   A `silent … — critical` finding is the exception: a change that takes its bad result away is a fix, although the plan
   is silent about it. A new screen, endpoint or feature for the user stays new work. Several reasonable fixes that behave differently for the user (do not
   repeat the payment / look up its outcome first) → one AskUserQuestion before the edit: the finding, the behaviours, the recommended one first; AskUserQuestion is unavailable → ask in text and leave this finding `not fixed — waiting for the choice`; then `Next:` is `/sattva:fix verify` after the answer. One reasonable
   behaviour → no question.
   The same question comes before the edit of a `wrong` line when both hold: its bad result is one of the four cases (someone else's or
   hand-made data erased or spoiled, money charged twice, an irreversible external action repeated, access to others' data opened), and
   neither the plan nor the intent chooses between the reasonable behaviours. A line chooses only when it names the behaviour, not just the
   outcome: it does → no question, quote that line in the report. Every other `wrong` line is fixed without a question.
   Several findings about one place or one bad result → one question for all of them, and none of them is edited before the answer.
   Write the behaviour, in one phrase, into the text of the task whose `files:` own the place; no task owns it → the task whose new code relies on it, and add the file to its `files:`: the next verifier
   reads it as a requirement.
3. **The whole class.** The verifier's `Class:` is a hint: widen it and grep every task file for the same call, guard,
   pattern, missing step and the neighbouring places. Print each as `Class <name>: <file:line>; …`. Fix at the shared
   point where there is one (one guard in the function every call goes through, one reset for the whole module);
   otherwise fix every place in this same pass.
4. **Repro and a test for the class.** Before the change run the `Repro:` of every `wrong` line and every `silent … — critical` line and quote the failure
   (Regression-First Policy); after it, the same `Repro:` and its passing line. One NEW test file per class that walks
   every place or checks the shared point, with one test per fixed bug in it: the places and inputs of its class are rows of that one test,
   not tests of their own (a project rule that asks for more is stronger); write it before the fix, run only it, see it fail on its own check (not on a typo or an
   import) and quote the red line — `red before the fix`. The fix is already in the code and nobody saw this test red → put the
   defect back once, run this test, restore, and quote the red line — `red on revert`: once per test, restored in `finally` or from
   git, then `git diff` shows that the code is as it was; never with real keys, payments or publishing.
   A test before the fix is impossible or pointless (`tests — no`, texts, settings) → one line in the notes,
   `- <YYYY-MM-DD> Task <n> — no test before the code — <reason>`, and no break of the code in its place.
   A `wrong` line whose defect is missing evidence while the code is right (a probe output or a check script that a task
   asks for is absent): its `Repro:` is the command that shows the absence. Instead of the new test file, create the
   missing evidence at every place of the class, run it and quote its passing line. A finding that also changes code still needs the class test above.
5. **`Decision:`.** Read the named earlier intent whole and find every `I-n` and confirmed decision the diff or this
   plan contradicts, not only the named one. Ask once (AskUserQuestion): `Supersede <path> I-a, I-b, I-c? (<why, one
   line>)` — Yes / No. Yes → one line in this task's intent `## Decisions log` (the only intent edit fix ever makes,
   by the rule of `/sattva:intent`): `- <YYYY-MM-DD> Q: <path> conflicts with this change → A: supersedes <path> I-a, I-b, I-c (<why>)`.
   No → `not fixed — the decision stands; change the code or the intent with /sattva:intent`.
6. **The same class again.** The past run is the newest earlier commit of `git log --follow --name-only --format=%H -- <verify.md>`
   (after a move of the task folder an older commit holds it under the name listed with it) that
   is a run (its text without `Accepted … by …` lines differs from the commit before it) and was judged (its
   `## Report`, past blank lines and a ``` fence, does not start with `not judged`); never judge a commit by its message.
   A class of the same nature as one of its `Class:` (even named differently) is a repeat: the class test of item 4 is
   then required for a rule finding too (a guard script that greps the task files and fails on any new place will do),
   and ask (AskUserQuestion) `Add a rule via /sattva:evolve: "<MUST … line>"?` — Yes → read
   `${CLAUDE_SKILL_DIR}/../evolve/SKILL.md` and follow its `add` path with that line (it shows the diff and asks
   itself); No → a line in the notes. No rule is written without that yes.
7. **Rules before the commit.** Check every MUST / MUST NOT line of the project rules (Step 0, item 2) against fix's
   own diff (`git diff` and new files) — a break the project rules themselves demand, walking the neighbours — and fix a break before
   committing. Re-check each failing rule against **all** changed files of the plan (not only the cited lines) and fix
   other lines this task added or changed that break it too.
   With `full run — once` in `Settings:` run after the last edit, before the commit of item 8,
   `node "${CLAUDE_SKILL_DIR}/../verify/scripts/in-turn.mjs" collect.mjs <plan> --touched [--in <subfolder>] -- <the project's test command with the files named>`
   (Bash, `timeout: 600000`; `still running:` → the same command again) — the tests of the touched files together with those that
   were red — until `touched: … → pass`. No full run here: verify makes it, a new one after a red one.
8. **Notes and the commit.** In `## Implementation notes`, one line per finding: `- <YYYY-MM-DD> fix verify — <finding
   id> — Class: <name> — sites: <file:line; …> — fixed at <shared point | each site> — Repro before: <line> → after:
   <line> — test: <file> (red before the fix | red on revert: <output line>)`; and one line `- <YYYY-MM-DD> fix verify — rules self-check:
   <r> rules — pass <p>, n/a <n>; fixed before commit: <rule — file:line> | none`. Run `beat`, then commit code, plan
   (and intent after item 5) together, then `release`.

Report each finding as `fixed — <file:line>` or `not fixed — <why>`, and the line `Владелец: <remote>; <warning>`.
Next: `/sattva:verify <plan>`.

### Step 1: Understand the problem and choose the mode

From `$ARGUMENTS`, identify the error message or unexpected behavior, where it occurs (file, function, endpoint) and
the steps to reproduce (if provided). If unclear, ask: expected vs actual behavior, the error message/stack trace, and
when it started.

Then ask once (AskUserQuestion, recommended first): **Fix now** — investigate and fix immediately (level S) — or
**Plan first** — write a plan for review, fix later (level M). A bug that touches data/schema, security/auth/payments or
a module owned by others is L: say so and use `/sattva:start` instead.

- **Fix now (S)** → create `docs/sattva/<YYYY-MM-DD>-fix-<slug>/plan.md` (slug from the problem) in the short format below, with `Status: implementing`, `take` it right away (see "One session per plan"), then go to Step 2. Its `Settings:` gets no `full run — once`: S has no verify.
- **Plan first (M)** → Step 1.1. It takes no plan: `/sattva:implement` takes it.

```markdown
# Plan: fix — <short name>

Level: S · Mode: fix · Status: implementing
Settings: tests — <yes|tdd|no> (<why, from repo>) · logging — <minimal|standard|verbose> (<why>) · docs — <yes|no> (<why>) · commits — <task|end> (<why>)

## Original Request
<the user's words, verbatim>

## Problem
<what is broken; expected vs actual; error text>

## Root cause
<filled in Step 6>

## Tasks
- [ ] 1. Regression check: add or identify the minimal check; run it and confirm it fails — files: <new test file> — check: fails before the fix
- [ ] 2. Fix the root cause with the smallest change — files: <…> — check: <the same regression check> passes
- [ ] 3. Run the closest related existing checks — check: <command>

## Prevention
<filled in Step 6>
```

### Step 1.1: Plan first (M)

Investigate with Step 2 (budget below), then write `plan.md` in the same folder with `Level: M · Mode: fix ·
Status: draft` in exactly the `/sattva:plan` format (Original Request, `## Requirements Reconciliation` with header
`| Decision | Source | Verification evidence |`, `Project rules check:` line, `## Risks` with Could break / Riskiest step /
Rejected alternatives, `## Review Focus`, `## Tasks` as `- [ ] N. <task> — files: … — check: …`). `## Assumptions` goes between `## Risks` and `## Review Focus`, in the `/sattva:plan` shape. The tasks follow the Fix Checklist:
regression check first, run it and confirm it reproduces the problem (or record the fallback), smallest fix, rerun the
same check, closest related checks. Add `## Root cause` (suspected) and `## Prevention` (filled after the fix).
`Settings:` gets `full run — once` and every task its `Tests:` line by the same format (its exceptions too); a fixed bug is one test that
catches it.

Show the plan. **STOP here. Do NOT apply the fix.** Immediately offer Approve: "Approve with
`/sattva:plan <path to plan.md>`" (it takes an existing draft straight to Approve), then `/sattva:implement`
executes it.

### Step 2: Investigate the codebase

Budget (same as `/sattva:start`): level S — at most 2 searches or reads before acting; level M — one Explore sweep.
Use the `Task` tool with `subagent_type: Explore`, `model: haiku` to keep the main context clean. The agents collect
facts only — paths, `file:line`, quotes, calls, commits — and draw no conclusions. Run up to 3 in parallel only when the
bug is M:

- Agent 1 — the problem area: the code at the error location and the functions it calls, each as `file:line` with a
  quote; the data flow step by step, as the code shows it.
- Agent 2 — callers: every caller and consumer of the affected function or module, each as `file:line` with the calling
  line.
- Agent 3 — matches: the places that contain the code pattern you name in the prompt; `git log` of the affected files.

You, not the agents, draw the conclusions: the root cause (not just symptoms), what else might break, related code that
might be affected, existing error handling. If `Task`
is unavailable, investigate directly with Glob/Grep, read the code around the issue and trace the data flow. Grep every
caller of the function you are about to change; fix once where all callers route through.

### Step 2.5: Capture a regression check

Apply the **Canonical Regression-First Policy** before changing implementation code. Prefer a regression check for behavior bugs, parsing/validation bugs, API/data bugs, crashes, and regressions. If the change is a non-bug cleanup, purely static correction, or investigation-only request, record why the policy does not apply and continue with the normal fix workflow.

**Anti-gaming rule:** Do not tailor the test to the implementation you plan to write. The test must describe the externally expected behavior or the reported failure condition. If the test passes before any fix, either the reproduction is wrong, the bug is stale, or the environment differs; handle that mismatch through the fallback behavior in the Canonical Regression-First Policy before changing implementation code.

Write the test as a NEW file (see above), run it, and quote the failing output. Record the selected regression check,
pre-fix result and any fallback decision in the plan (task 1 evidence) so Step 4 can rerun the same check.

### Step 3: Implement the fix

Make the smallest change that fixes the root cause; tick each task `[x]` in `plan.md` right after it is done. A task whose mandatory check did not run stays `[ ]` with `BLOCKED: <reason> — tried: <what was tried>` at the end of its line (as in implement), never `[x]` with "NOT RUN".

**Ordinary obstacles — find the cause, try twice, then BLOCKED.**
An ordinary obstacle — an error, a timeout, a busy or locked file, an empty result, a tool failure — is not a reason to stop. First find its cause: read the error text, the log, the file or the command output. Then try up to two different safe ways around it (another command or flag, a narrower scope, waiting for the lock, a retry after removing the cause). Only when both fail, write the `BLOCKED:` line below with what you tried, and go on with the independent tasks, if any.

No attempt at all — straight to `BLOCKED: <reason> — tried: none — <why>` — when the way around would cross a boundary: a gate or hook, a prohibition of the project or the human, a denied permission or tool, a requirement, an existing test file (Test files are never edited), the plan owner (One session per plan), or the confirmation a risky or irreversible action needs. These rules never loosen those boundaries.

Add logging only as the Settings `logging` level says: for `standard` / `verbose` log the fix's inputs, success and error
context with the prefix `[FIX]` (or `[FIX:<issue-id>]`) so it can be filtered, configurable through `LOG_LEVEL` if the
project has it; for `minimal` add none. Do not refactor unrelated code or add features while fixing.

### Step 4: Verify the fix

- Check the code compiles/runs.
- Rerun or revisit the same regression check from Step 2.5 and confirm the fixed behavior; quote the passing output.
- Verify the logic is correct and no regressions were introduced; run the closest existing related test suite.
- A full run is not required here. When you do make one for a fix with a committed plan: `node "${CLAUDE_SKILL_DIR}/../verify/scripts/in-turn.mjs" collect.mjs <plan> --tests`
  (Bash, `timeout: 600000`; `still running:` → the same command again) — verify then counts it on the same code.
- `full run — once` in `Settings:` → never a full run here: `--touched` with the tests of the touched files and those that were red, as in
  item 7 of Verify findings mode.

### Step 5: Suggest more coverage

Output the fix summary, then **one line**: `Suggested extra coverage: <the edge case that caused the bug, as a test
name>`, and ask with AskUserQuestion: `Write this test now (new file)` (Recommended when the regression check was
manual) · `Skip`. On yes, write it as a new test file, run it, and include it in the fix commit.

```
✅ Fix applied (or ⚠️ Fix applied, regression check manual · ❌ Not fixed — <why>)
**Issue:** [what was broken]
**Cause:** [why it was broken]
**Fix:** [what was changed]
**Regression check:** [command/check and result, manual/runtime reproduction result, or "not available: <reason>"]
**Files modified:** path/to/file.ts (line X)
**Logging added:** [prefix `[FIX]` | none (minimal)]
**Владелец:** <remote>; <warning>
```

### Step 6: Root cause and prevention — in plan.md

Fill the plan's `## Root cause` and `## Prevention` sections (no separate patch file). Root cause is the most valuable
part — not "what was wrong" but "why it was wrong": a logic error (why was the logic incorrect?), a missing check (why
was it missing?), a wrong assumption (what was assumed?), a race (what sequence caused it?). Prevention: what pattern or
practice prevents this class of problem, what to check in code review, what test would catch it. Level S: once the
regression check is green **in this session**, set `Status: verified` yourself (an allowed transition for S-fix) BEFORE
the single commit of code and plan (`git diff --cached --stat`; the plan must be staged). Level M: commit code and plan
together and recommend `/sattva:verify <plan>` in a new session. Run `beat` right before the commit (`taken` → STOP
without it) and `release` right after it.
**Commit scope.** If the project has commitlint (`.commitlintrc*`, `commitlint.config.*`, or a `commitlint` key in
`package.json`) with a `scope-enum` rule, use only a scope from that list — the closest one (e.g. `docs`), or no scope
if the rule allows it; never a scope the hook rejects. No scope list → keep the Sattva scope (`fix(<area>)`).
Suggest `/clear` to free context if needed.

End the report with a fixed three-heading summary, short, on top of the line-by-line report (not instead of it). It is
followed only by the `Next:` line (see Next step): decisions for a human go inside `Blocked on me:`, the command to run
is the `Next:` line, nothing else after it.

```text
Blocked on me: <what needs a human decision or action, incl. next step | none>
Changed: <files / commits / status set | none>
Found: <defects, surprises, open questions | none>
```


## One session per plan

fix takes its plan so that a second session cannot run it at the same time; the record lives on the service branch
`sattva/owners`, the work tree and the plan folder are not touched. Script:
`node "${CLAUDE_SKILL_DIR}/../implement/scripts/owner.mjs" take|beat|release <plan> [--stage fix] [--force] [--any]` — one
JSON line; exit 0 = go on, 3 = stop, 1 = error (say it in one line and go on). Run every call as a command of its own
and read its exit code before the next step — never chained with the fix's work (`;`, `&&`).

- `node "${CLAUDE_SKILL_DIR}/../implement/scripts/owner.mjs" take <plan> --stage fix` — as soon as the plan path is known (Step 0: an existing fix plan, Verify findings mode;
  Step 1: Fix now, right after writing `plan.md`) and before any edit, the Status line included. Exit 3 → print
  `План <folder> ведёт <place> · ветка <branch> · <stage> с <since>, последний признак жизни <beat>` and ask
  (AskUserQuestion): a live owner → `Стоп (Recommended)` · `Забрать план`; a stale one (`stale: true`, no beat for
  2 h) → `Забрать план (Recommended)` · `Стоп`. `Забрать план` → `take --force`; `Стоп` → STOP with the same command
  as `Next:`. No AskUserQuestion → STOP for a live and a stale owner alike, no `--force`.
- `node "${CLAUDE_SKILL_DIR}/../implement/scripts/owner.mjs" beat <plan> --stage fix` before each finding of Verify findings mode and before every commit; exit 3 (`taken`) →
  STOP: `План забрала <place> в <since> — эта сессия останавливается`, no commit.
- `release <plan>` right after the fix commit. `remote: "local"` + `warning` → say it once and go on.
  `SATTVA_GATES=off` → nothing is guarded.

## Important rules

1. **Plan first = plan only** — when the user chooses "Plan first", write the plan and STOP. Do NOT fix.
2. **Execute mode = follow the plan** — when an active fix plan exists, follow it step by step.
3. **NO reports** — no summary documents; the plan is the record.
4. **Log as Settings say** — `[FIX]` prefix, never hardcoded noise.
5. **Regression-first when checks are needed** — follow the Canonical Regression-First Policy before changing
   implementation code, confirm the problem when reproducible, then verify the same check after the fix.
6. **Do not fit tests to implementation** — regression tests encode the reported/expected behavior, not the internal shape.
7. **Tests in HEAD are untouchable** — the regression test is a new file (your own uncommitted one is editable); a wrong
   existing test is the human's call.
8. **Root cause** — fix the actual problem, not symptoms. **Minimal changes**; **one fix at a time**, no scope creep —
   except `/sattva:fix verify`, which fixes every finding of the FAIL `verify.md` in one pass — every finding and
   every place of its class.

**DO NOT:** apply a fix when the user chose "Plan first"; skip the active-plan check; refactor unrelated code; add
features; edit test files that exist in HEAD; claim `pass` for a check that did not run in this session.

## Project memory (memlab, optional)

After the fix is committed, if memlab's `add_note` is available, record the lesson: one-line summary, body with
`## Root cause` and `## Prevention` (copied from the plan) and the plan path; list a superseded note in `supersedes`.
Commit the new `docs/notes` file together with the plan header update. No memlab — the plan's sections are the record.
