---
name: implement
description: "Sattva: execute an approved plan task by task — requirement consistency gate, checkbox after every task, resume after /clear, plan drift edited in the same commit, literal BLOCKED:, line-by-line evidence report. Use only via explicit /sattva:implement [plan path]."
argument-hint: "[path to plan.md]"
allowed-tools: Read Write Edit Glob Grep Bash AskUserQuestion Skill TaskCreate TaskUpdate Agent Bash(node *feedback.mjs*)
disable-model-invocation: true
---
<!-- derived from ai-factory@2.19.0 skills/aif-implement/SKILL.md (MIT); see THIRD_PARTY_NOTICES.md -->

# Sattva · implement — execute the plan, keep it true

Execute the tasks of an approved plan one at a time, tick each box immediately, and keep the plan equal to what was
built. Progress lives in the plan's checkboxes and in git, so a new session can continue after `/clear`.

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

**Feedback.** If the context has a `Sattva feedback: on` line, write the self-report it describes only when the owner asks, before the closing summary — never by itself (skill: `implement`).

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

Keep going without asking while the next step needs no human decision; stop only before a destructive action, an irreversible external action, or an action outside the repository — and say which.

## Step 0: Find the plan and load context

1. **Plan:** the argument is a path to `plan.md`. Without it, take the active plan. Active plan = the plan.md of the newest task folder under docs/sattva/ — newest by the date prefix of the folder name, ties broken by the plan.md modification time — whose Status is draft, approved or implementing — or `verified` with open `- [ ] R<n>.` lines in `## Release`. A plan elsewhere (an older task folder outside docs/sattva) is used only when its path is given explicitly as the argument.
   Plan outside docs/sattva/ → the gates and the band do not see it, so push is not closed: say so once and offer to move its folder under docs/sattva/ before going on.
   No plan found → say "No plan." and ask with AskUserQuestion: `Size the task and plan it — /sattva:start <task>`
   (Recommended) · `Quick change without a plan (level S)` — only when the change fits in one sentence; then follow
   `${CLAUDE_SKILL_DIR}/../start/SKILL.md` for level S · `Show status — /sattva-status` · `Stop here`.
2. **Status** (header line `Level: … · Mode: … · Status: …`):
   - **Take the plan first.** For `approved`, `implementing` and release mode, right after reading Status and before
     any write to `plan.md` (the `approved → implementing` edit included):
     `node "${CLAUDE_SKILL_DIR}/scripts/owner.mjs" take <plan> --stage implement` — see "One session per plan".
     Exit 3 → stop here, before any edit.
   - `draft` → STOP: "Approve the plan first (`/sattva:plan <plan path>`), then run implement."
   - `approved` → set `Status: implementing` now (this edit goes into the baseline commit below).
   - `implementing` → continue (resume, Step 0.1).
   - `verified` with open `- [ ] R<n>.` lines in `## Release` → **release mode**: run only those steps, in order. Each
     external or hard-to-undo step (merge into main, push, deploy, a production job or migration) needs an explicit yes
     right before it (AskUserQuestion, one step per question); a smoke check only the human can do becomes
     `BLOCKED: needs the human`. Tick each `R<n>` after its check passes and commit the ticks as `docs(release): <slug>`.
     With `full run — once` in `Settings:` the step that merges into `main` is checked in the folder of `main`:
     `node "${CLAUDE_SKILL_DIR}/../verify/scripts/in-turn.mjs" collect.mjs <plan> --tests` — the same code →
     `full run: … → pass (counted: …)`, nothing is run; `main` changed → one more full run. Quote the line in the report.
     Rows with `proved by R<n>` in their Reconciliation evidence cell: the check passed → append
     `` — proved <YYYY-MM-DD>: `<check output line>` `` to that cell (the output in backticks, so a `|` in it does not
     split the table row) and close an open `## Debt` line with the same row id
     (`closed <YYYY-MM-DD> by R<n> check — <output line>`); the check failed or the step is `BLOCKED: needs the human`
     → add a `## Debt` line per such row unless an open one exists (`- D<k> · <row id> · open · release R<n> check failed
     <YYYY-MM-DD>: <output line> · prove by: R<n> check — <its check>`; a blocked step writes `release R<n> blocked
     <YYYY-MM-DD>: <reason>` instead of `check failed …`; format in `../verify/references/ACCEPT.md`),
     leave `R<n>` unticked and stop release mode. These plan edits go into the same `docs(release)` commit.
     Commit the ticks so far right before a push step, so that push carries them; the push's own tick stays a local
     commit that ships with the next push — say so in one line, never ask a separate push just for ticks.
     The Status stays `verified`. Never touch `## Tasks` or code in release mode. Before each `R<n>` run `beat`
     (see "One session per plan").
   - `verified` with no open `## Release` steps / `abandoned` → run
     `node "${CLAUDE_SKILL_DIR}/scripts/owner.mjs" release --any <plan>` (drops a record a crashed run left), then STOP
     and say so.
   - `Pace: rush` or `Pace: agent` in the header, `Status: approved` or `implementing` (never `verified` — release mode stays as it is),
     and the first line of your prompt is not `Sattva rush stage:` → read `${CLAUDE_SKILL_DIR}/references/RUSH.md`
     and follow it instead of Steps 1–2. A prompt that starts with `Sattva rush stage:` makes you a stage: skip this
     item and follow this file under RUSH.md § Stage rules.
3. **Runtime resources (worktree).** Only for `approved` / `implementing` (not release mode), once per session, as a
   command of its own: `node "${CLAUDE_SKILL_DIR}/scripts/worktree-check.mjs" --linked-only` — a static, read-only
   look for host ports, `container_name`, Compose project, volumes and networks that another worktree of this repo
   also uses. One line (nothing to check) → show it or stay silent. A conflicts report → one line (conflicts found:
   <kinds of resource>), plus the rows and the hint only for an environment this plan starts, never the whole table; then
   go on: no question, no stop — editing code in parallel is safe, only environments started at the same time collide.
   Exit 1 → one line and go on. The final report gets
   `Worktree: <ok | конфликты: <ресурсы этого плана | не этого плана> | нечего проверять>`.
4. **Settings** are mandatory. Read the header line `Settings: tests — … · logging — … · docs — …` (a note in brackets is the
   why; a condition in it, such as "fewer than 5 tasks → one commit at the end", is part of the value):
   - `tests — yes`: every task that changes behaviour gets a test in the same task (a plan with a `Tests:` line: as many as it names).
   - `tests — tdd`: as `yes`, but test first — write the test, run it and see it fail for the expected reason, then
     write the code until it passes. A test that passes before the code is not a test of this task: fix it first.
     Run only this test. It has to fail on its own check, not on a typo or an import. Write the line it printed into
     `## Implementation notes`: `- <YYYY-MM-DD> Task <n> — red before the code — <test file> — <output line>`. A test before the
     code is impossible or pointless (`tests — no`, texts, settings) → `- <YYYY-MM-DD> Task <n> — no test before the code — <reason>`,
     and no break of the code in its place. A task with `Tests: 0` gets this line too.
   - The number of tests is the task's `Tests:` line (a test of `Focus:` is one of them, not one more): add none of your own.
     One more is needed → Drift: the plan first.
   - `tests — no`: write none, unless a task lists one.
   - A sub-item `Focus: F<k> — test: …` is part of its task: no test → no `[x]`. `Focus: F<k> — manual check: …` → run
     it and write what was seen into `## Implementation notes`: the verifier has no other proof of it.
   - `full run — once` (no `test:fast` script in `package.json`, not with `tests — no`): the full set of tests does not run in
     implement, verify makes the one full run. Here only each task's own test, and the tests of the touched files before the report.
   - `commits — task` (or no `commits` key): commit per task / `## Commit Plan` (2.6). `commits — end`: no commit
     per task; one commit after the last task, tests and docs (2.6 rules apply to it).
   - `logging — minimal|standard|verbose`: read `${CLAUDE_SKILL_DIR}/references/LOGGING.md` only if it is not `minimal`.
   - `docs — yes`: the documentation step before the final report is `/sattva:docs update <affected topics>`.
5. **Project context:** read, in this order, what exists: `CLAUDE.md` and `.claude/CLAUDE.md`; `docs/architecture.md`;
   `.claude/rules/**/*.md` (a rule with `paths:` applies only to matching files); `AGENTS.md`.
   MUST / MUST NOT lines there override general habits. Follow the stack, import patterns, file
   placement and module boundaries they describe.
6. **Context:** if the plan's `## Requirements Reconciliation` cites an `intent.md`, read it once — it explains *why*;
   the plan stays the source of *what* and *how*. The intent is read-only here (one exception: 2.3).
7. **Baseline first.** Run `git status`. If the plan file or the cited `intent.md` is untracked or modified and no code
   has changed yet, commit them on their own first (e.g. `docs(plan): <slug>` by the project's convention,
   the scope by Commit scope in 2.6; ask the user
   once if commits need approval) — otherwise the baseline plan is lost and `/sattva:verify` cannot measure drift. If
   code already changed, say so in one line and continue; the `Status: implementing` edit then goes into the first
   task's commit. Other uncommitted changes (not this plan's): warn in one line and continue; never stash or discard
   them. Sessions in other worktrees are not in `git status`: when the user says sessions run in parallel, run
   `git log --oneline HEAD..main -- <this plan's files>` once and name what overlaps before the first task.

### Step 0.1: Resume / Recovery (after a break or after /clear)

If the user is resuming **the next day**, says the session was **abandoned**, or you suspect context was lost (e.g.
after `/clear`), rebuild local context from the repo **before** continuing tasks:

```
1. git status
2. git log --oneline --decorate -20
3. (optional) git diff --stat
```

Then reconcile the plan with the code, task by task (checkboxes against `git log` and the files named in the task):

- If the code for a task appears already implemented but the box is `[ ]`, verify quickly, then change it to `[x]`.
- If a box is `[x]` but the corresponding code is missing (rebase/reset happened), change it back to `[ ]` and discuss
  with the user.

Continue from the first `[ ]` task **without `BLOCKED:`** whose dependencies are done; list the tasks that carry
`BLOCKED:` at the start of the session. If the plan has `## Open questions (implement)`, show those questions first,
before any work.

## Step 1: Show the plan state

Print one line per task (`[x]` / `[ ]`, number, title) and `Current task: #N`. Then execute. If the argument is a task
number, run only that task. If the user says "status", print this and stop.

**Live task list — a mirror of the checkboxes.** When `TaskCreate` is available, create the list once per session,
right after this step: one task per open `- [ ] N.` line of `## Tasks` (subject `#N — <title>`; `[x]` tasks are not
created; a task with `BLOCKED:` is created and stays pending, the reason in its description). In release mode the
`- [ ] R<n>.` lines are the tasks. Then `TaskUpdate` it to `in_progress` at 2.1 and to `completed` right after the box
is ticked at 2.5. The plan's checkboxes stay the only state: the list is never read back to decide what is done; on
resume (Step 0.1) it is rebuilt from the plan, never reused; when the two disagree, the plan wins and the list is
corrected. The app has its own plan tool (for example `update_plan`) → keep the list there instead, by the same rules;
one update may close a task and start the next. Neither tool (`claude -p`, CI) → skip the list; the progress display below is enough.

## Step 2: Execute the current task

**2.0 Beat.** Before each task: `node "${CLAUDE_SKILL_DIR}/scripts/owner.mjs" beat <plan> --stage implement`. Exit 3
(`taken`) → STOP as "One session per plan" says, with no edit.
A task handed to a subagent: this session runs `beat` before it hands the task out, and itself ticks and commits the task
after the check; the subagent does none of the three (a rush stage is not such a subagent: it does all three itself).

**2.1 Read the task** in full: its files, check and any cited Risks. Mark its live task `in_progress`.

**2.2 Run the requirement consistency gate.** Before marking a behavior-changing task in progress:

1. Read the plan's `## Requirements Reconciliation` section when present. Re-read relevant passages from other cited
   authoritative sources (the cited `intent.md` lines, the cited file sections).
2. Apply a source-priority hierarchy only when it is declared by the user or project. Treat roadmap text as scope rather
   than a detailed contract unless explicitly declared otherwise.
3. Compare the task's proposed behavior with the cited requirements. If they clearly conflict, emit
   `ERROR [requirement-conflict]`, leave the task pending, and STOP. Ask for clarification. Do not implement first and
   rewrite a requirement artifact afterwards.
4. If behavior depends on independent selectors, states, modes, or input shapes, confirm that the task covers each
   applicable supported combination across validation, persistence, output/transition, and side effects. Do not infer a
   restriction on one dimension from a rule about another.
5. A behaviour fixed by an accepted decision of an earlier task (an I-n or Decisions-log line of its `intent.md`, a
   `docs/notes` record) that this plan does not supersede by name is a cited requirement too: look such decisions up
   for the files the task touches (`search_decisions`, or a grep of `docs/sattva/*/intent.md` and `docs/notes/`) and
   treat a clash as in 3.

If an old plan lacks `## Requirements Reconciliation`, perform this gate from the task, the Original Request, project
rules, and any authoritative sources they explicitly reference. Do not expand into unrelated research.

**2.3 Implement.** Read the relevant files, make the changes, follow existing code patterns and the project rules
(they are checked against your diff before the full test run, see Final report).
No reports or summary documents. Treat requirement, intent, rules and architecture files as read-only unless the task
explicitly changes the owning file. The human changes a requirement in this chat → before the code, edit that `I-n` (a
dropped one is struck through, never deleted), add their words to the intent's `## Decisions log` (a narrowed goal also to
`Goal check:`) and edit the plan rows and tasks that cite it; commit them with the code.
If the work calls for a change to `CLAUDE.md` / `AGENTS.md` (new structure, new
convention), propose the edit to the user instead of making it yourself.

**2.4 Verify.** Check the code compiles/runs, verify the functionality, fix immediate issues, and run the check named in
the task. When a representative repository artifact defines the contract, exercise that artifact through the primary
path rather than relying only on synthetic fixtures. That check proves the task, not the tree: the full suite runs once
before the final report (Final report); with `full run — once` it does not run here: verify makes it. With that key a task names the
full suite as its check → do not run it: `not run — the full run comes in verify` in the report; the task's own test decides the tick.
A check the project rules demand for this kind of change (red on revert, for example) is due even when no task names it:
run it before the final report, after the commits it needs; what it finds (a surviving mutation) is open work, not a note
for later. Before you start a check again, make sure its earlier background run has ended.

**2.5 Tick the box — immediately.** Right after the task is done, change `- [ ]` to `- [x]` for that task in `plan.md`
(use Edit), then mark its live task `completed`. Never batch the ticks to the end; the plan is the source of truth for progress and for the next session.
With `tests — tdd` the task's line in `## Implementation notes` is written together with the tick, for every task: `red before the code`, or for a
`Tests: 0` task (a label, a text, a setting) `- <YYYY-MM-DD> Task <n> — no test before the code — text only`.
A task whose check runs in the background is done when that check is green: tick it after the result, not before.
A run that changes the code for a while (mutations, red on revert) and was broken off may leave that change in the files:
look at `git diff`, undo only that change and run it again before the tick.

**2.6 Commit.** Commit after each task, or at the points marked in `## Commit Plan` when the plan has one, or once
at the end with `commits — end` (step 3). Use a
conventional commit message by the project's rules (`type(scope): subject`). Do not ask permission per commit unless the
project requires it. Before every commit run `git diff --cached --stat` (see Drift) and `beat` (2.0); `taken` → STOP
without the commit.
A pre-commit hook that fails or rewrites files (line endings, formatting) leaves no commit: check `git log -1`, stage
the rewritten files and commit again; never skip the hook. Other lines the formatter rewrote in a file of this commit are
neither drift nor unrequested work.
`## Commit Plan` is a grouping, not a limit. A project rule that needs a separate commit (tests, for example), a blocked
task in a group or a fix after the full run → split or add a commit and edit `## Commit Plan` in it (Drift). Where the
project keeps a list of the task's commits, these test and fix commits belong in it.
A check in the plan that compares with `main` (`git diff main`) means the point where this branch left it:
`git diff $(git merge-base HEAD main)`.
**Commit scope.** If the project has commitlint (`.commitlintrc*`, `commitlint.config.*`, or a `commitlint` key in
`package.json`) with a `scope-enum` rule, use only a scope from that list — the closest one (e.g. `docs`), or no scope
if the rule allows it; never a scope the hook rejects. No scope list → keep the Sattva scope (`docs(plan)`, `docs(release)`).

## Drift → plan in the same commit (hard rule)

Any departure from the plan — a task changes, a file is added or dropped, an API/approach differs, a Risk turns out
different, a verification step has to change — is written into the plan file **and staged together with the code that
caused it**. Edit the affected passage itself (the task text, the code snippet, the value, the list of scenarios), not
only an appended "Deviation" note — after the edit the plan must describe what was actually built. Before each task
commit run `git diff --cached --stat`: if code changed, the work deviated from the plan, and the plan file is not staged
→ stop, edit the plan, stage it, then commit. Work the plan did not ask for is "unrequested": do not add it; if it is
needed, record it in the plan as a change first.
A task's code in another repository the plan names cannot be staged together with the plan: commit it there (no stop needed),
then at once commit the plan edit here, with `<repository>@<sha>` in the task's line of `## Implementation notes`.
One part of the task done, the other waiting → the box stays `[ ]` with `BLOCKED:` for the waiting part.

## Implementation notes (decision journal)

The plan says *what*; the journal says *why it was built this way*. Append one line to `## Implementation notes` at the
end of the plan (create the section if missing) for every decision you make that the plan did not spell out: a choice
between two ways, a workaround, a fact discovered in the code that changed the approach, the reason behind a drift edit:

`- <YYYY-MM-DD> Task <n> — <decision> — why: <reason> — evidence: <file:line | command → result>`

When the evidence is a command, `<result>` is its output line as printed, not a retelling: verify does not count a retold
result as proof. A check the plan names is run as the plan names it; a narrower run is recorded as narrower.

Stage the line in the same commit as the code it explains (with the drift edit, when there is one). Routine work that
follows the plan needs no line, except the `before the code` line of `tests — tdd`: every ticked task has one. Never rewrite earlier lines — the journal is append-only; a reversed decision gets a new
line that says so. The final report adds `Implementation notes: <n> new lines`.

## Ordinary obstacles — find the cause, try twice, then BLOCKED

An ordinary obstacle — an error, a timeout, a busy or locked file, an empty result, a tool failure — is not a reason to stop. First find its cause: read the error text, the log, the file or the command output. Then try up to two different safe ways around it (another command or flag, a narrower scope, waiting for the lock, a retry after removing the cause). Only when both fail, write the `BLOCKED:` line below with what you tried, and go on with the independent tasks, if any.

No attempt at all — straight to `BLOCKED: <reason> — tried: none — <why>` — when the way around would cross a boundary: a gate or hook, a prohibition of the project or the human, a denied permission or tool, a requirement, the plan owner (One session per plan), or the confirmation a risky or irreversible action needs. These rules never loosen those boundaries.

## BLOCKED goes into the table

When a planned check or a mandatory step cannot run (no DB, no network, no dependencies, needs prod), keep it and write
`BLOCKED: <reason> — tried: <what was tried>` into the **Verification evidence cell of that row** in `## Requirements Reconciliation`, and append it
to the END of that task's `- [ ] N.` line (not a nested bullet). Write it literally: the word `BLOCKED`, a colon right after it, the reason, then ` — tried: ` and what you tried —
`BLOCKED: smoke needs the DB — tried: docker compose up db (no Docker), the SQLite fallback (the schema needs Postgres)`, never `BLOCKED (smoke):`; parsers count rows by the exact `BLOCKED:` prefix. When no attempt is allowed or a human must decide, write `— tried: none — <why>`. Older lines without `— tried:` stay valid. A task whose
mandatory step is blocked stays `[ ]` with `BLOCKED: <reason>` — never `[x]`. Tell the user.
A plan task with a step only a human can do (an interactive session, a design round) gets
`BLOCKED: needs the human — <what> — tried: none — a human decision` the same way; the human's result lifts it in a later run.
A task's own step that waits for another session (its result, its turn; not the full run before the report) is not a human
decision:
`BLOCKED: waits for <session> — <what> — tried: <asked, when | none — <why>>`. Go on with other tasks; when it comes (check
it at every resume), remove the `BLOCKED:` text in both places yourself and do the step.

## One session per plan

implement takes the plan so that a second session (another worktree, another machine, the cloud) cannot run it at the
same time. The record lives on the service branch `sattva/owners` (`<plan folder>.json`, pushed to origin by the
script); the work tree, HEAD and the plan folder are not touched. Script:
`node "${CLAUDE_SKILL_DIR}/scripts/owner.mjs" take|beat|release <plan> [--stage implement] [--force] [--any]` — one JSON
line; exit 0 = go on, 3 = stop, 1 = error (say it in one line and go on: the guard never blocks the work by itself).
Run every call as a command of its own and read its exit code before the next step — never chained with the task's
work (`;`, `&&`).

- `take` exit 3 → print `План <folder> ведёт <place> · ветка <branch> · <stage> с <since>, последний признак жизни
  <beat>` and ask (AskUserQuestion): a live owner (`stale: false`) → `Стоп (Recommended)` · `Забрать план`; a stale one
  (no beat for 2 h, `stale: true`) → `Забрать план (Recommended)` · `Стоп`. `Забрать план` → `take --force`; `Стоп` →
  STOP, `Next:` = the same `/sattva:implement <plan>` for later. No AskUserQuestion (`claude -p`, CI) → STOP with the
  owner message for a live and a stale owner alike: `--force` only on a human's explicit pick.
- `beat` exit 3 (`taken: true`) → STOP: `План забрала <place> в <since> — эта сессия останавливается`; no edit, no
  tick, no commit. Same place (folder or cloud session) and branch = the same owner, so `/clear` and resume pass.
- `release <plan>` after the last task of the run (every box `[x]` or `BLOCKED:`, or the end of release mode) and its
  commit.
- Work on the plan after `release` (a late fix) → `take` first, `release` again after its commit.
- The project's rules forbid publishing `sattva/owners` → do not call the script: say once that the plan is not guarded and
  go on; the report line is `Владелец: off`.
- A run that stops with boxes still open does not `release`: the record stays, and the next session in the same place
  and branch takes it back.
- Exit 1 → say it once and go on; do not retry the call: the next `beat` writes the record again when no other session
  holds the plan.
- `remote: "local"` with a `warning` (no origin, offline, push refused) → the mark is seen only on this machine; say
  the warning once and go on. `SATTVA_GATES=off` → `{ "off": true }`, nothing is guarded.
- The final report gets the line `Владелец: <remote>; <warning>` (`Владелец: off` when off).

## Final report — one line per table row

**Open with the outcome.** The report starts with 2–3 plain sentences for a reader who did not follow the session: what is done; what is not done or not checked; what you need from the user (or that you need nothing). No internal codes in them — no `I-n`, `D<k>`, `R<n>`, row or task numbers, commit hashes or status tokens such as `BLOCKED`; name things in plain words. The line-by-line report, the count line, the `Blocked on me` / `Changed` / `Found` summary and `Next:` follow in their usual places.

After the last task, walk `## Requirements Reconciliation` row by row, without merging rows, and report each as
`<row> — pass | fail | not run | BLOCKED — <evidence: command + key output line, or file:line, or where to look>`.
Use only these four statuses (no "partially pass"). `pass` only for checks that actually ran **in this session**; a grep
or a code read proves presence, not behaviour — label it as such or use `not run`. A row that rests on a project rule
gets `pass` only after a mechanical check of the code you added (e.g. grep the task's diff for added `console.*` / log
calls); reading the rule or the code without that check is presence → `not run`. End with a count line:
`Reconciliation: <n> rows — pass <a>, fail <b>, not run <c>, BLOCKED <d>`. Compute it by counting the status of each line
you just printed (not from memory); `a + b + c + d` must equal `n`, and `n` must equal the number of table rows —
recount if it does not. If the plan has no reconciliation section, say so in one line.

**Rules first.** After the last task and before the full test run, check every MUST / MUST NOT line of the project rules
(Step 0, item 5) that applies to the changed files against the code this plan added or changed
(`git diff <commit before the first task> -- <the plan's files>`, new files too): read the lines, do not answer from
memory. Fix a break in every changed file of the plan, not only where you saw it first, and commit the fix. The report gets
the line `Rules: <n> checked — fixed: <rule — file:line; …> | no breaks`; a break only a human can settle goes into `Blocked on me:`.

**`full run — once`** in `Settings:` → in place of the next two paragraphs run the tests of the touched files:
`node "${CLAUDE_SKILL_DIR}/../verify/scripts/in-turn.mjs" collect.mjs <plan> --touched [--in <subfolder>] -- <the project's test command with the files named>`
from the repository root (Bash, `timeout: 600000`; `still running:` → the same command again), until `touched: … → pass`. The script makes the
list of test files: name files of that list, in several commands when there are several runners. `→ not run (… name the files)` ran nothing: name
the files. `touched: none` → nothing to run. No filter by test name. `cannot be run separately, they wait for the
full run: …` → nothing to run for these files, copy the line into the report. Copy `no tests found for: …` into the report. The full run is left to verify: the rows that only it
proves are `not run — the full run comes in verify`.

Before the report, run the full tests once, through the script that records the run, so that verify counts it on the same
code: `node "${CLAUDE_SKILL_DIR}/../verify/scripts/in-turn.mjs" collect.mjs <plan> --tests` from the repository root (Bash,
`timeout: 600000`; `still running:` → the same command again; the whole output is in the files of `test log:`). `Settings:`
names another command, or the project has a `test:fast` script (verify runs only that fast set) → run the project's full
command itself. Report a red run as `fail` on the rows it covers.
Heavy runs go by turn (a project rule or the session that drives this one says so) → ask for the turn and run the tests of
the touched files meanwhile. Another session's full run on this machine → start yours when it ends. No turn when all other
work is done → the rows that only the full run proves are `not run — waits for <whose turn>`, and `Found:` says that the
full run is left to verify.
If `docs — yes`, run the documentation step
`/sattva:docs update <affected topics>` and commit the result — unless a task of the plan already wrote the
documentation `Settings:` names; then say so in one line.

**Project rules learned (optional).** If the work exposed a convention the project does not state yet, you may propose up
to 3 new rules at the end of the task. Ask once (AskUserQuestion, one option per rule plus "none") and, only on an
explicit yes, write each to `.claude/rules/<topic>.md` (`paths:` frontmatter when it applies to part of the tree). Never
edit an existing rule silently: a change to an existing rule is shown as a diff and needs its own yes. No yes → write
nothing.

Then `release` the plan (One session per plan) and add the line `Владелец: <remote>; <warning>`, and the
`Worktree: …` line from Step 0, item 3.

Close with the level and cost line:
`Level: <S|M|L from the plan> · cost: $<X> (from /cost) | cost: not measured`.

Before ending the turn, write every question you asked the user that is still unanswered into the plan as a section
`## Open questions (implement)` (one bullet each); remove the section when none remain.

Do not run verify yourself. If boxes remain `[ ]` without `BLOCKED:`, the Stop hook will remind you once per turn, not while a background agent runs (lift:
`Status: abandoned` in the plan header or `SATTVA_GATES=off`). No summary document, no report file.

End the report with a fixed three-heading summary, short, on top of the line-by-line report (not instead of it). It is
followed only by the `Next:` line: decisions for a human go inside `Blocked on me:`, and the last line is
`Next: /clear, then /sattva:verify <plan path>` (or `Next: /sattva:implement <plan path>` when tasks remain).
Before it, the menu (see Choice at the end): all tasks done → `Verify in a clean session — /clear, then
/sattva:verify <plan>` (Recommended) · `Verify now in this session` (small plan, small context) · `Stop here`;
tasks remain → no menu while a ready task without `BLOCKED:` exists (Stop only for a reason); when you stop for one of those reasons, the menu is `Continue with task <n>` · `Pause here`. Release mode done → `Stop here` only, no menu.

```text
Blocked on me: <what needs a human decision or action; next step: /sattva:verify <plan path> in a new session | none>
Changed: <files / commits / status set | none>
Found: <defects, surprises, open questions | none>
```

## Progress display and blockers

After each task print a short status so the user can follow without reading the diff:

```
✅ #1 — <task title>
✅ #2 — <task title>
✅ #3 — <task title>
🔄 #4 — <task title>
⏳ #5 — <task title> · ⏳ #6 · ⏸️ #7 BLOCKED: <reason> — tried: <what>
Progress: 3/7 tasks
```

**A long run in the background.** When it starts, say in one line what runs, about how long it takes and that nothing is
needed from the user. Then take other work or wait for the notice that it ended; do not poll `git`, the clock or the log in a
loop. When it ends, say the result. Do this also in a session that another session started: the user reads this chat too.

When a task cannot proceed (unclear requirement, missing dependency, failing check you cannot fix within the task):
say what blocks it in one or two lines, leave the box `[ ]`, and either ask the user (with AskUserQuestion) or — if the blocker is an
environment limit and the two attempts of Ordinary obstacles failed — write `BLOCKED: <reason> — tried: <what was tried>` as above and continue with independent tasks. Never "fix" a blocker by
quietly changing the requirement. If every remaining task is blocked, go straight to the final report.

**Stop only for a reason.** While a ready task without `BLOCKED:` remains, take it now: do not end the turn with a menu or a list of what is left. You may stop with open tasks only when the user asked to pause or to do only this one task, you need the user's answer, the next action needs the user's confirmation, another session took the plan (One session per plan), or it is technically impossible to go on — and say which in one line.

If you deliberately interrupt the session (a pause, a question to the user), say so in one line, e.g. "Pausing here:
<why>"; the Stop hook allows an announced interruption.

Session continuity: the plan's checkboxes and the git log are the state. The user may stop at any time; in a new
session `/sattva:implement` resumes at the first `[ ]` (Step 0.1). Suggest `/clear` rather than `/compact` between
sessions on a long plan.

## Execution rules

### DO

- Execute one task at a time; finish it before the next.
- Follow existing code conventions and the project's rules files.
- Create the files named in the task and handle the edge cases the task lists.
- Write the tests the Settings line asks for (`tests — yes`), in the same task as the behaviour change (a plan with a `Tests:` line: as many as it names).
- Stop and ask if a task is unclear.

### DON'T

- Create report files or summary documents.
- Add tasks that are not in the plan, or skip tasks without the user's permission.
- Mark incomplete tasks as done; a checked box is not evidence.
- Violate the project's architecture and file-placement conventions.
- Run `git push` or open a PR — the gate denies it until the plan is `verified`. In a cloud session the work branch
  may be pushed (the cloud keeps work only on the remote); the default branch and a PR still wait for `verified`.
  A yes in the chat does not open it either.

## Critical rules

1. **Settings decide tests and logging** — `tests — yes` means a test per behavior-changing task (a plan with a `Tests:` line: as many as it names); `no` means none unless
   the task lists one. Logging follows the `logging` level (see `references/LOGGING.md`); never hardcode logs that
   cannot be turned off.
2. **NEVER create reports** or summary documents after completion.
3. **ALWAYS update the checkbox** in `plan.md` — `- [ ]` → `- [x]` immediately after each task.
4. **PRESERVE progress** — tasks survive session boundaries through the checkboxes and git.
5. **ONE task at a time** — focus on the current task only.
6. **Drift goes into the plan in the same commit**; `BLOCKED:` is literal; the report is line by line.
