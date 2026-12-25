# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.10.11] — 2026-12-25

### Changed
- **Cheaper orchestrator.** The orchestrator session and the driver of an agent or rush chain run on Sonnet, and their stages on the models of the economy table — with the plugin option `economy` or without it (a model you pick by hand still wins; an ordinary session without the option is not touched). The `validator`, `fix-reader` and `feedback-judge` agents run on Sonnet. From 200k of context, or once a day, an orchestrator with live children passes its role to a new session (Desktop; `SATTVA_SESSIONS=off` turns it off): it writes a summary, the new session takes over the children and tells them where to report. In a 1M window the "Hand off" button offers itself at 200k / 350k / 600k. More than 4 live child sessions → a warning, and new tasks only go to the queue. The feedback self-report and judge run only when you ask (`/sattva:feedback report`, `judge`). Child sessions in agent mode no longer send the start and "plan approved" messages: the Review Focus list and the `Tests:` line come with the end message.
- **The side panel says what to do.** Buttons, statuses and verdicts read in plain words on five languages; a sign-off line names what is not proven, and a “Sign” button only puts the command into the prompt box, also for an intent that has no plan yet. One press runs `check`, `verify` or `implement` of this session's own task while there is no child session, or each one is known to lead another task; otherwise the command only goes into the prompt box. In the orchestrator view only “waiting for you” and “working” are open; the other blocks are lines with a number.

### Fixed
- `claude plugin validate` passes again: the state key `economyPicker` is declared in the types contract.

## [0.10.10] — 2026-12-22

### Changed
- **«Waiting for you» holds only the owner's actions.** The orchestrator panel lists in one order, with a count, only what the owner must do; whole commands, no duplicates. Release steps in a plan name who does them and the event they wait for.

## [0.10.9] — 2026-12-22

### Added
- **Form check before Approve.** `collect.mjs <plan> --form` checks a draft plan of level M or L without a model: header, every intent line in the reconciliation with evidence, `files:` and `check:` in every task, `Depends on` targets, whole task numbers (`7a` is not one), `proved by R<n>` steps. `/sattva:plan` runs it before Approve, fixes what it finds once, and shows the rest next to the Approve question; Approve stays allowed.
- **Fewer returns to the plan.** Errors of the plan and of the understanding of the task are caught before the code:
  `/sattva:intent` gets a `## Acceptance examples` section (`E-n`: input → expected result, signed by the same accept) and a
  cross-read by three Sonnet readers after saving (questions only on their disagreements, at most 5, under a token
  ceiling); `/sattva:plan` writes `## Assumptions` on M and L and `## Pre-mortem` on L, and on M prints the low-confidence
  assumptions before Approve; `/sattva:check` checks them (K.5: an unconfirmed assumption, an unguarded pre-mortem reason,
  an `E-n` no check names is a finding); `/sattva:verify` gives every live `E-n` its own line of the report.

- **Worklist of the orchestrator (список дел оркестратора).** An item of the queue (`queue.mjs`) now has a criterion of done (up to 160 characters), an executor (`session`, `orchestrator`, `owner`), an optional source (`<file>#<section>`) and a way to close: `merge`, `verified` (a plan is `Status: verified` in the main branch), `file` (a file or a commit is in it) — by git on every triage — or `owner`, only by the owner's words verbatim in « » (`queue.mjs close <name> --owner "«…»"`); a session's «done» never closes an item. A lost proof opens the item again with the reason, a failure of git changes nothing; closed items stay 7 days. A `## Применение` section in the main branch with no item and no `queue.mjs skip "<file>#<section>" "<why not>"` is shown in the summary; `triage.mjs classify` gives one summary of five numbers (open, in work, stuck, closed in 7 days, without an item) — one line when nothing changed — and `queue.mjs digest` gives the owner three lines once a day. The side panel shows the criterion and the executor of an item and a «closed (7 days)» group. Limits: the cloud does not see the list, there is no schedule, scripts never call a model.

- **Child sessions know their orchestrator.** In Desktop the mod adds one line to the context of every turn, from the app's own data (`parentSessionId`, `detached`): a child session knows its orchestrator on every turn, also after `/clear` and when the owner started it, and a session with live children knows that it is an orchestrator. A child's `Next:` is for its orchestrator; an action only the owner may take goes on a line `владельцу: <command> — [this session](#<id>)` above it (`skills/sessions/references/ORCHESTRATOR.md` § 7). In agent mode the parent of a run started by a message or an app event comes from the app's data, else from `from`; the answer gate also counts the quoted answer from the session the driver asked. CLI and cloud sessions are unchanged.

### Changed
- **Economy mode: implement and fix after verify go back to Sonnet.** A stage started at the top level (a typed command or a menu pick) sets the level both ways: `/sattva:implement` and `/sattva:fix verify` bring it back to Sonnet after an Opus stage, an Opus stage raises it again; verify and the other Sonnet stages leave it, a stage started inside another stage never changes it. The band names both models when the step runs on another model than the picker's (`economy · sonnet — step; picker opus`), and `/sattva-economy status` shows the same pair: the status line at the bottom of the app always shows the picker's model. This narrows the 0.10 rule «the model only goes up» for these two stages.
- **Agent mode: fewer check runs before Approve.** With `Pace: agent` only: (1) after the intent is signed again, the next check run looks at the intent diff, the plan diff and the carried findings of the recorded `check run` line instead of running in full; (2) a late `rule-violation` or `improvements` finding (in plan text the last run did not change, not carried) becomes an `Open after run <N>: late — …` line in `## Risks`, printed under the Review Focus list, and does not hold FAIL, except rules on money, publishing and rights; (3) after its edits check sweeps the same rule or intent line over every task of the plan (`Swept F<n>` lines); (4) the plan author runs the rule checklist before check and writes `MUST lines: <n> checked`. `docs/sattva/2026-12-19-agent-entry-fewer-check-runs/measure.mjs` counts check runs and their cost from a session record. This narrows the check-rerun decision (full run after an intent change) for `Pace: agent` only.
- **Two judged FAIL runs that do not converge stop the loop.** `collect.mjs --history` prints `stall: reached — <f> judged FAIL runs, not converging`, and the next verify's Step 1 `verifier: not called — stall: …`: the ceiling's table and menu without a third round. The ceiling of three stays; `cause:` and the rules menu come first; a plan edit, `--full` or every finding decided lifts it. This narrows the 0.9.31 decision that replaced the trend menu with the ceiling.
- **Late non-critical findings go to Advisory before the first PASS too.** `late rule: on — no PASS yet`; a late finding in one of four cases — others' data, money, an irreversible action, access — stays FAIL.
- **Side panel, orchestrator view: an archive instead of old tasks in «Waiting for you».** A verified task with release
  steps open, whose sessions are all archived, leaves «Waiting for you» for a folded «Archive: N» line at the bottom (it
  opens on a press; it also lists archived sessions with no task) and counts as done in the overall bar. It returns by
  itself when a session is unarchived or a live session takes the task; the orchestrator's own tasks stay where they were.
- The «this session» line names the command of its own task: when the last answer's `Next:` names another task's path, the
  command of this session's plan is shown with the reason.
- The «more chats with no task» line in the orchestrator view counts live sessions only.
- **Side panel, orchestrator view: «Waiting for you» holds only the owner's actions.** An answer, the intent sign-off, Approve, `verify accept`, BLOCKED, the queue and a command only a person can start; merge, push to origin and the next step of the chain under `Pace: agent` leave it for «ready to merge» and «idle», a release step that waits for an event for «too early». An intent sign-off no longer hides behind ignored files.
- **Side panel: a command is exact and whole.** An unsigned intent offers `/sattva:intent accept <intent>` (not `/sattva:plan`); an open question has no command — the person answers in the session; a session that shares a folder with others does not take their unsaved plans as its own; the command wraps in a narrow panel instead of being cut.
- **Side panel: one order and one count.** Every line of «Waiting for you · N» stands in one order (the longest wait first, an unknown time after, not recognised last, with no command, outside N: «(+K not recognised)»); the same action of the same task is one row, not two; a FAIL the owner accepted is not red.
- **Plans: `## Release` lines name who does the step.** ` — by: owner|orchestrator` and, when a step waits for an event, ` — after: <event>` before ` — check:` (`/sattva:plan` template); a plan without the marks is read as before — merge and push are the orchestrator's, the rest the owner's.

### Fixed
- **rush / agent — two answers to one question.** The hook refuses to start a stage when the human answered one question twice and differently (the menu and a chat message, e.g. a reply button pressed as the menu opened — the R2 run of 19.12), or when the `Answer:` lines are not the question and the answer as they are; the driver asks again with both answers.

## [0.10.8] — 2026-12-18

### Added
- **Orchestrator mode (`/sattva:sessions`).** A queue of tasks (`queue.mjs`): a task waits for a named branch to be merged
  or for the owner's decision, and a condition is met only when git proves it (a branch with no commits of its own is not
  merged; no branch or no answer from git — «cannot check»; a cycle is refused). The orchestrator starts ready tasks
  itself, only the owner's, at most four live; a task that did not start waits for you with its command. Attempts are
  counted per task — three failures stop it, a refusal of permissions is never repeated or worked around, a repeat needs a
  new cause. The rules for the orchestrator (the brief of a child, the report, questions, attempts, fewer wake-ups) are in
  `skills/sessions/references/ORCHESTRATOR.md`. A «too early» mark can wait for a branch (`--after`) and clears itself
  once it is merged. The side panel shows the queue. The triage no longer sends a child a step only a person can run,
  nor `fix verify` to a plan accepted with its findings; a session whose base branch is not merged is not credited with
  the tasks of `main`; a grandchild says who started it in every list. Limit: the cloud does not see the queue — it lives
  in the common git folder of this computer.
- **Agent mode — `--agent`: the chain runs from a signed intent to verify PASS with no command from the human.**
  `/sattva:intent --agent` writes `Pace: agent` into the intent header; `/sattva:intent accept` records the human's
  words verbatim (`accept: «…»`) and commits the intent; `/sattva:start --agent <intent.md>` — typed or sent by another
  session — drives plan → check → Approve (by itself on check `verdict: PASS`, at most 2 rounds) → implement → verify
  → fix with the rush driver (`RUSH.md` § Agent). `rush.mjs agent` admits only an intent whose first accepted commit
  has `Pace: agent` and the verbatim accept and whose text is still the signed one (`changed after accept` until the human
  accepts again); the plan stage asks its questions in one batch and keeps the answers in the draft plan. `rush.mjs pace`
  prints `pace: agent`, and `Status: abandoned` → `pace: normal — abandoned`. The parent session gets only the start, one message after Approve with the plan's Review Focus list and `Tests:` line, every stop or question, and the end. Plan,
  implement and fix keep `disable-model-invocation: true`; push, merge and release stay the human's.
- **Side panel — orchestrator view.** A session with child sessions sees lists instead of the usual view: waiting for you,
  working, test runs and the queue for them, ready to merge, too early, idle, and the cost of the whole family at API
  prices. A press on a row opens that session and, for a waiting one, copies its command first. `/sattva:sessions` can
  mark a waiting session "too early" with a reason (`sattva-early.json` in the git folder); its step is not sent while
  the mark stands. Opening a session is checked on Windows, not on macOS.
- **Side panel — task map.** A block "Task map · whole project" ("Карта задач · весь проект") between "Waiting for you" and
  the child sessions: one station per task folder of every worktree of the repository, on a vertical line — done, in progress,
  waits for you, or unknown (a task whose state cannot be read is never drawn as done). A click on a station shows the task's
  `Why:` line (new in the `intent.md` and `plan.md` headers) and its stages. "done: N" opens the last 8 finished tasks; older
  finished ones are only counted. The "N more" button under the stations opens the remaining stations. "Ahead" shows the
  milestones of `docs/roadmap.md` that no task has started, and only exists when that file does. The top bar says "tasks of
  this session" because it still counts only this session's family.
- **`/sattva:fix verify` — an independent reader of the fix.** When the fix changed code, the new agent `sattva:fix-reader`
  (Opus, read-only) reads only that fix and the list of findings before the commit: is each finding really closed, what
  about neighbouring inputs and places of the same class, what did the fix break itself. What it proves is fixed in the
  same pass; at most two launches, the rest is left for verify. Its answer never goes to the verifier. No agent or no
  answer → one line in the report, and the fix goes on.
- **verify — the judge asks what the plan is silent about.** Four questions on every M and L: data of others, work that outlives its
  lock or lease, a repeat after an unclear outcome, a read that stops at its limit. A finding is critical (FAIL) only when it erases
  others' data, charges twice, repeats an irreversible action or opens someone else's data, and comes with a reproduction; the rest is
  `Advisory: silent …`. `Declined to judge` lists what the judge noticed and set aside. The Final report shows both one by one.
  The whole code is asked about once, later runs only about what changed. `/sattva:fix verify` fixes the critical ones and asks once when
  reasonable fixes behave differently, also for a `wrong` line of those four cases that the plan leaves open.
- **plan — `## Review Focus`.** Up to five inputs or failures the tasks imply and no test touches, each with the expected behaviour and a
  test (or, without tests, a manual check) in the task that owns the code. The list is shown before Approve; `/sattva:check` reports
  a line without its test, and verify gives `missing` to a task whose promised test is not there. Older plans stay valid.
- **`/sattva:qa` — past failures and the full path.** Failures the module already had, found in its fix commits and the project's
  notes, get cases `Covers: past failure` with the source, and at least one required case walks the user's path from start to end.

### Changed
- **The cause of a finding is visible from the first FAIL.** Each `wrong` / `missing` line of the verifier now carries `Cause: code`, `Cause: plan — <path:line> — "<words>" — <why>` or `Cause: intent — …` (plan or intent only with a quoted line that opens; in doubt it is `code`). `collect.mjs --history` prints one `cause:` line after `trend:` for a judged FAIL that blames the plan or the intent, and the FAIL menu then leads first to `/sattva:intent` or `/sattva:plan` ("back from verify": was → now, one question, no new `/sattva:check`). `/sattva:fix verify` leaves such a finding open and names the command. This partly replaces I-5 and D3 of `docs/sattva/2026-12-14-verify-rounds/intent.md`: for findings whose cause is the plan or the intent there is no change of approach without a question. The verdict, the row count and the ceiling do not see the cause.
- **One full test run per task (plans with `full run — once` in `Settings:`).** implement and fix run only the tests of the touched files (`collect.mjs <plan> --touched -- <command>`); verify merges a fresh `main` into the branch (`main-in.mjs`), the judge looks first, and the one full run (`--tests`) comes after a clean judge. After the merge into `main` the run counts on the same code; after a red run the fix repeats the failed tests and the touched ones, then one new full run follows: PASS comes only from a green full run on the code of now, and a run made anew on code that was red says so. Tests no runner takes by their path (Rust, Java, C#, `conftest.py`) wait for the full run. Old plans and projects with `test:fast` keep the old order.
- **No code breaks beyond a fixed bug.** A test is written and seen red before the code; the code is broken back only for the test of a fixed bug that was never seen red before the fix, once per test, restored in `finally`.
- **Number of tests by the cost of a mistake.** Each task of an M or L plan names its tests (`Tests: <n>`): 0 for text, 1 for ordinary code, up to 3 more for money, publishing and rights; the owner sees the dangerous cases before Approve.
- **verify: red tests that were red before the task no longer cancel the judge.** `red-in-base.mjs` runs the red tests on the
  base commit in a temporary worktree and compares name and error. All the same → the `test:` line is `unproven`, the judge is
  called, and the verdict is never above PASS-UNPROVEN. One test differs, a red test lies in a file the task changed, the task
  changes the installed packages, or the run is red for something else too → FAIL as before. A cause written by the agent proves nothing.
- **verify: a test run is ended only when it hangs** — 10 minutes without output (`SATTVA_CHECK_IDLE_MS`) or 60 minutes in total
  (`SATTVA_CHECK_TIMEOUT_MS`, was 10 minutes) — and the report says how far it got. The whole output stays in the files named
  by `test log:`, so nothing is run again to read its counts.
- **verify counts a run recorded by its script** in implement, fix or verify on the same content, node version and variables,
  up to 7 days old: `counted: run of <sha7>, <date>`. Implement makes its full run with `collect.mjs <plan> --tests`.
- **verify: missing environment variables are seen before the run.** Variables the code requires and this machine does not have
  get a placeholder (`env-stubs.mjs`), remembered on this machine; real values and `.env` files are never read.
- **verify waits for the tests and the judge inside one turn** (`in-turn.mjs`, agents in the foreground), so it keeps its own
  model to the end; the sweep runs security first, then the judge and the review finder together.
- **`npm test` does not repeat a green run.** `test/run.mjs` runs the test files one process per file and keeps a record of every
  file that passed in the git directory of the repository (shared by all its worktrees, never in the tree). A file is
  counted, not run, while everything it asked for is unchanged: the modules it loaded, the files and folders it read, the files
  it found missing, itself or through its node children. So a change runs only the test files it can reach, and a branch that
  was green in one folder counts in another one after the merge (LF or CRLF on disk is the same file, as in git). A test that
  did something the tracer cannot see into runs after any change. A failed file is never counted. The first and
  last output lines start with `sattva tests:` and say how many files were counted and run, from which commit and date.
  `npm run test:full` runs everything without reading the records; CI (`CI=true`) always does.
- **Tests do not read the real `~/.claude`** (an empty settings folder and a git config without background gc are set for every
  test file); a test that does fails the run. The slowest test files are split (`dispatch-protection`, `verify-collect`,
  `verify-stage-order`, `sessions-triage-git`, `owner`); no test or assertion was removed.
- **verify**: the `test:` line carries the `sattva tests:` line of the project's runner; `collect.mjs` starts fewer `git`
  processes (answers about a full commit sha are remembered, one `rev-parse HEAD` per operation; the list of `.env` files is
  taken once before the checks and once after them: 32 starts instead of 52 on a small repository without checks).
- **`/sattva:fix verify` — a class that came back gets a new approach.** A class of finding that was already in the last
  judged run is not patched again: fix writes down every input and place and changes the solution itself, with one line
  in the report and no question.
- **rush — no early check after the last task.** The final verify comes right after it and judges the same tasks: in six runs
  on real plans and live checks that point found nothing wrong. The points in the middle of a plan stay; a plan of up to
  three tasks with no Commit Plan now has no early check.
- **Economy label under the plan's title.** "economy · opus" stands on the left under "Sattva · L · draft", beside the context
  bar, instead of a row of its own below the buttons. A failed switch, and a session with no plan band, keep their own row.
- **`/sattva:fix verify` runs the project's quick rule tests** after the fix — the ones the project rules name, or its guard
  tests — and never the full suite.
- **`/sattva:qa-check` — a failed case no longer ends the picture.** The run goes on, a case that depends on the failed one becomes
  `Blocked` with the reason, and all defects end up in one list, `## Defects` of `qa-check.md`.

### Fixed
- **verify**: a commit that only adds lines to `## Checks` of `verify.md` (`refs:`, `open:`) is no longer one more run in
  `--history`, so the ceiling does not come a run early; a new run changes the header, `## Report`, `## Verdict` or `cost:`.
- **verify**: the judge's answer is found in its journal again. Claude Code now takes a subagent's answer by the tool call
  `SubagentHandback`; `answer.mjs` looked only for a closing text and the answer had to be retyped. The same holds for the other
  Sattva agents.
- **verify**: a missing green full run is always made. When the judge left nothing open but the full run was `not run`,
  `unproven` or `pass (not recorded: …)`, and `main` was then merged or a stray file removed, the next verify answered
  `nothing to judge` and never ran it; now it makes the full run, after the judge only when the merge brought a rule file
  or a file of the task.
- **`rush.mjs` no longer reads a neighbour task's history.** `git log --follow` takes a new plan or intent that looks like
  another one for its copy; the walk now ends at the commit where the file appears, and only a real move is followed.
  `pace`, `agent` and `summary` share it. A moved folder with a non-ASCII name is read with git's default `core.quotePath` too.

## [0.10.7] — 2026-12-14

### Changed
- **Side panel — only tasks are counted.** "Готово N из M" and its bars count tasks only (folders `docs/sattva/<date>-<name>`, each
  once). A session with no task folder — live, archived, or one nobody could read — is not in M: it is one line, "ещё чатов
  без задачи: N, задача неизвестна у K". A chat that waits for you still shows in "Ждут вас". No task at all: no bar, the line stays.
  The cached whole count is version 2 (a count made by the old rule is not shown).

### Fixed
- **Side panel — the count no longer jumps with the load.** A run that could not read everything counted the unread sessions
  as units of their own, so "Done 0 of 58" came after "Done 28 of 65". Now the script answers how much is still unknown
  (`pending`) and the last whole count (`whole`); the panel draws the last whole count with "считаю, осталось прочитать N"
  until a run reads everything. What a run read (git state, tasks) is kept in a file under the Claude config folder and not
  read again while the session did nothing (10 min), so runs add up and survive a restart of the mod. A live session in a
  folder outside git no longer holds the count open; an owner record nobody had time to read counts as unknown.
- **Side panel — sessions not read.** The panel read the git state of the live sessions one after another inside 15 s; on
  a family of 13 only 4 were read, the rest silently became "unknown" and "Waiting for you" said "nobody is waiting".
  The live sessions are now read side by side (threads, 20 s), a plan with a FAIL verdict costs 3–5 git starts for the whole
  session instead of 2 per plan, and when some session could not be read the panel says "checked 4 of 13" instead of "nobody
  is waiting" (also for FACTS_MAX, read errors and a session outside a git folder).
- **Side panel — "in progress".** A task whose verify passed but whose release steps are open waits for you; it no longer
  counts as in progress because a working session once touched its folder. A working session counts for one task: its
  newest open one.
- **`/sattva:verify` — in a git worktree a green run on unchanged code is no longer repeated.** The record of the last pass was
  written to a broken path there and silently lost, so every verify in a worktree ran the whole build, tests and lint again.

## [0.10.6] — 2026-12-14

### Added
- **One test run per machine.** `npm test` goes through `skills/verify/scripts/test-lock.mjs`: a second run on the same machine
  waits for the first (up to 30 minutes, `SATTVA_TEST_WAIT_MS`) and a stale lock (dead pid, older than 2 hours) is taken over. verify's collect
  takes the same lock; when it is busy the test line is `not run (busy — pid …, since …)`.
- **`npm run test:fast`.** All test files but the slowest (`test/run-fast.mjs`, list `SLOW`); the full `npm test` still runs before a merge.
  verify's collect runs `test:fast` when the project has it and marks the line `(fast set)`.
- **`collect.mjs <plan> --base`** prints the diff base; `/sattva:security` takes it from there.
- **`security:` line** under the record-only marker: the gate line of the earlier audit and the files changed since.
- **`second: <cmd> → pass | fail`** in `## Checks` for a second command the plan names; `fail` is a test failure.
- **The run limit ends the whole check.** collect runs build, test and lint through `skills/verify/scripts/run-tree.mjs`:
  at the limit the check's process tree ends by its PID, so the test lock is not released while tests still run; a
  killed or not-started check keeps its `not run (…)` reason. `SATTVA_CHECK_MAX_OUTPUT_MB` sets the output limit (default 256).
- **`skills/verify/scripts/answer.mjs`** copies a subagent's last answer from its journal (`print`, `fill`, `refs`), so
  the verifier's report is never retyped.
- **Economy mode** (plugin option `economy`, off by default). The Sattva mod runs each stage on the model that fits —
  Opus for judgement stages (grill, intent, plan, check, review, security, fix of a bug), Sonnet for execution
  (implement, verify, docs, fix after verify), Haiku for Explore subagents — and the model only goes up, never down.
  A model chosen by hand in the picker during a session is never touched (a pick made before the session's first message, or right after /clear, looks like the starting model, so the stage model applies). `/sattva-economy off|on|status` per session; the band shows
  `economy · <model>`. Child sessions for implement and fix after verify start on Sonnet; merge conflicts and the
  release decision go to an Opus subagent. Re-runs of verify are unchanged by this mode. CI now runs Node 24.

### Changed
- **`/sattva:check` — a repeated run checks only what changed.** The analyzer gets the diff of the plan since the last
  check (a snapshot kept in git, no new file) and opens code only for the changed tasks; a measured run cost 41% of a
  full one. `full` forces a whole check. The Coverage line now carries the run number and the snapshot id.
- **One rule for a new run.** `check § Step 5` says when another run is needed and starts it itself; at most three in a
  row, then a menu. `check § After the report` and `plan § Before approval` offer Approve by the same condition.
- **A finding that narrows an accepted intent** goes to `/sattva:intent` with the next decision number, never into the plan.
- `check § Step 5` apply: one numbering rule, edits only after the user's answer, counters by task and section.
- verify's judge and gate texts moved from `SKILL.md` to `references/` (`JUDGE.md`, `GATES.md`, `AFTER-CHOICE.md`).
- The Security gate is mandatory at any level when the plan has `Threats:` or the diff touches rights, roles, login,
  sessions or access checks; an audit that is needed but missing is `not proven`.
- `## Carried` rows count as `ok`; a carried `BLOCKED` row counts as `BLOCKED`.
- A moved task folder (`docs/keystone/<task>` → `docs/sattva/<task>`) is counted once, under its new path (from fe2db1e);
  a plan moved out of a parent folder no longer hides that folder's files.
- A previous Security gate `fail` with changed code means an audit of the whole diff; a vulnerability the verifier names
  turns a `pass` gate into `fail (corrected by verify)`. The sweep's finder and validator answers come from their journals.

### Fixed
- **Mod — `/clear` no longer turns the panel and the buttons English.** `/clear` wipes the mod's state, and what was written
  only at the start of a session stayed lost. Now it is put back at once: the language, the folder file links resolve from,
  the hint of a plan nobody works with yet, that the panel is open (the band offered a second "panel" button), that the
  person closed it (with a silent app it opened again by itself), and the panel's child sessions (it said "no data"). The
  plan of the old conversation and its `Next:` buttons stay empty, as before.
- **Mod — stage cost after `/clear`.** Claude Code's cost counter starts from zero at `/clear`, and the meter still compared
  with the old figure: the first turn of the new conversation was missing from the plan's cost, in part or in full. What a new
  conversation spent on something else also went to the old plan as `other`. Both are fixed; a stage run before the plan
  existed (`intent`) still reaches the plan over `/clear`.

## [0.10.5] — 2026-12-11

### Added
- **Side panel — overall progress.** A bar on top counts the tasks of this session and of every session below it: done,
  in progress, waiting for you, idle or unknown. A task is done when verify passed and all its release steps are closed;
  ticked plan items alone never make it done. Tasks of archived sessions stay in the count, abandoned ones are left out.
  Without child sessions there is no bar.
- **Side panel — stage trail.** This session's plan and every child session show `intent → plan → code → check → release`
  in place of the bare count of ticked items; a failed check is named in words and in colour.
- **Side panel — roadmap bar**, drawn when the project has `docs/roadmap.md` with milestones `- [ ] M-1 …`; a milestone
  is in progress when the `intent.md` of a task names it in its header (`Roadmap: M-1`).

### Changed
- The minimized panel shows finished tasks (`✅ 3/7`) instead of ticked plan items, and the current stage of the plan
  when there are no child sessions.
- To tell which task a session worked on, the panel also reads the git reflog of this and the child sessions and asks the
  app for archived sessions. Limits: git keeps the reflog for 90 days, the app lists up to 300 sessions; what cannot be
  told is shown as unknown. Nothing is sent, no model is called.
- **`/sattva:implement` — gaps the agents' feedback named** (keys in `docs/sattva/evolve-log.md`):
  - before the full test run it checks every MUST / MUST NOT line of the project rules against the code of the plan,
    fixes the breaks and reports one `Rules:` line;
  - a check the project rules demand is run even when no task names it; a check is not started twice at once; the change a broken-off
    run left in the code is undone before the tick; a full run that has to wait for its turn is reported as `not run` with the
    reason, not replaced silently;
  - commits: the baseline commit follows the project's scope list too; `## Commit Plan` is a grouping that may be split or
    extended, with the plan edited in the same commit; a formatter's rewrite is not drift; a check against `main` compares with
    the merge base; a subagent that does a task neither commits nor ticks;
  - waiting for another session has its own `BLOCKED:` wording and is lifted without the human; work after `release` takes the
    plan again; a project that forbids the service branch works without the guard and says so;
  - the worktree check shows one line and only the rows of an environment the plan starts; a condition in brackets in
    `Settings:` is part of the value;
  - code in another repository: commit there, then the plan edit here with that commit's hash;
  - the human changes a requirement during the work → the intent line, their words in the Decisions log and the plan rows are
    edited in one commit;
  - evidence in Implementation notes is the printed output line, not a retelling; a run narrower than the plan's says so;
  - a long background run is announced (what, about how long, nothing needed from the user) and not polled in a loop; the app's
    own plan tool may hold the live task list;
  - early check (rush): the tasks' own test command is passed on when `collect.mjs` finds no test config; `not proven` gets no
    line in the notes.
- **Every skill: `Next: nothing now` says whether the user has to do anything.** The sentence before that line now says it,
  so a waiting line is no longer read as a request to act.
- **`/sattva:fix` — the worktree check shows one line**, plus the rows only for an environment the plan starts, as
  `/sattva:implement` does.

### Fixed
- **`/sattva:verify` — a plan older than the branch no longer pulls main's commits into the task.** When the plan
  came with main (or a merged task went on in a new branch), the diff base is the branch's fork point from `main`
  (`master`): main's own commits before it, often other tasks', are no longer this task's files. The base line says
  so; a base ref still judges earlier commits too.
- **`/sattva:sessions` — no archive while the worktree holds unmerged commits.** A session whose branch is merged but whose
  own worktree stands on another commit (detached HEAD, another branch) that the base does not have now waits for the merge:
  the archive would remove that worktree. A tag named like the base or the session branch no longer stands for the branch.

## [0.10.4] — 2026-12-10

### Security
- **Dispatch — settings moved out of the repository, nothing from the project runs by itself.** In 0.10.1 the settings
  lived in `.claude/sattva-dispatch.json` of the project, so a cloned repository could switch dispatch on and choose
  the command that `auto` then ran; the prompt could be a command argument (`{prompt}`), a command template could
  point at a program or script inside the project, the answer was written into the project next to the plan, and a
  timeout did not stop what the agent had started. Now:
  - Settings are read only from `~/.claude/sattva-dispatch.json` (`$CLAUDE_CONFIG_DIR` when it is set), never from a
    file inside the repository (`config-in-repo`), and only for the projects listed in `projects`. Without the file,
    or with the project not listed, nothing happens. `.claude/sattva-dispatch.json` in a project is no longer read;
    while it exists, every result carries a `notice` that says where to move it.
  - The prompt reaches every agent on `stdin` only; a CLI that cannot read `stdin` cannot be used, and `{prompt}` in a
    template is refused (`prompt-in-argv`).
  - `manual` mode (the default) writes the prompt to a file in `~/.claude/sattva-dispatch/` and prints a ready command;
    it starts nothing.
  - On Windows `.cmd` and `.bat` files run through `cmd.exe /d /s /c` with every value quoted, after a check that
    refuses values that are unsafe there (`unsafe-arg`); `.exe` files run directly. A command is an argv template,
    never a shell string. A path with spaces goes in quotes, for example
    `"command": "'C:\\Program Files\\nodejs\\node.exe' 'D:\\tools\\my cli\\agent.mjs'"`; the quotes are removed.
  - `timeoutMs` is capped at `2147483647`; at the timeout the whole process tree is killed.
  - The answer is saved in `~/.claude/sattva-dispatch/` next to the prompt (`dispatch-<phase>.<id>.answer.md`), not in
    the project: only the latest answer
    of a phase per worktree, kept until it is replaced or deleted; it may hold fragments of the code. It is tied to
    the code, plan and settings it was made for, and a changed file during an `auto` run drops it (`target-changed`).
  - A custom `auto` command does not run when its program or an argument points at a file of the project
    (`project-file`); relative program paths are refused (`relative-command`); the `PATH` that git, the lookup and the
    CLI get holds no project folders.
  - Dispatch switches off by removing the phase, the project from `projects`, or the whole file.

  **Moving from 0.10.1.** (1) Check the old `.claude/sattva-dispatch.json` and move the settings you need into
  `~/.claude/sattva-dispatch.json`. (2) Add `projects` with the absolute paths of the repositories that may dispatch;
  without it dispatch is off. (3) Remove `{prompt}` and the flag before it from your own templates: the prompt now
  comes on `stdin`. (4) Replace a relative program path with a name from `PATH` or a full path. (5) Check commands
  with quotes and apostrophes: quotes now group an argument and are removed (`--json={"a":1}` becomes `--json={a:1}`),
  a lone apostrophe is an error. (6) Keep the programs and scripts for `auto` outside the project: a CLI installed
  inside it (`node_modules/.bin`) is not found, and a custom command that points into the project does not run
  (`project-file`). (7) Give every direct `dispatch.mjs review` call a target: `--diff staged`, `--diff unstaged`,
  `--base <ref>` or `--base <oid> --head <oid>`; without one it exits with 2. (8) Delete the settings file from the
  project and, if the answers are no longer needed, the old `dispatch-<phase>.md` files next to the plans: they are
  not read any more.

  **Before rolling back to 0.10.1, switch `auto` off there**: set `"mode": "manual"` or remove the file. 0.10.1 reads
  `.claude/sattva-dispatch.json` of the project and runs its commands itself.

### Fixed
- **Dispatch — review target and PR.** `review` now sends the diff it reviewed: `--diff staged`, `--diff unstaged` or
  `<ref>...HEAD`; a PR goes as `--base <baseRefOid> --head <headRefOid>` (full commit ids, no `--plan`), and the CLI
  reads files from `git show <head>:<path>`, never from disk. A commit missing from the local git is
  `pr-not-local`; nothing is fetched.
- **Dispatch — the answer is bound to its code.** The saved answer is tied to the phase, agent, model, command, prompt,
  target, plan, intent and the files git sees; an edit, a commit or another setting makes it stale, and in `auto` the
  earlier answers of the phase are removed before the run.
- **Dispatch — output and arguments.** The agent's own output goes to stderr as `| ` lines, so it cannot forge the
  result line; empty and failed runs are separate reasons (`empty-output`, `exit`), and a value that cannot pass
  safely through PowerShell or `cmd.exe` is refused before anything is written.
- **Dispatch — reports and waiting for the result.** The skills run the call in the background, wait for the result
  line, and report one `Dispatch:` line (`no result`, `permission denied`, `answer not readable` are one line each,
  never retried); `noop` shows only its `notice`.
- **`/sattva:sessions` — the verdict of `verify.md`.** The first `Verdict:` of the header (before the first `##`
  heading) is read; a verdict quoted further down no longer changes the next step.
- **`/sattva:sessions` — the sort starts no program of the project.** The script that sorts child sessions
  starts git without the project's folders on `PATH` and with the project's own programs (fsmonitor, filters, signature
  checks) switched off, and a changed submodule now counts as uncommitted work.
- **`/sattva:verify` — a big output is no longer called a timeout, and many changed files no longer fail the lint.** The
  script that runs build, test and lint reads up to 256 MB of output (it was cut off at 1 MB, git calls too). It says
  `timeout` only when the time really ran out; too much output, a kill signal and a command that could not start are
  `not run` with their own reason. A long list of changed files goes to eslint, ruff and py_compile in portions, still one
  line in the report; the time limit covers all portions together.

## [0.10.3] — 2026-12-06

### Added
- **`--coupling` — opt-in module-coupling lens in `/sattva:review` and `/sattva:plan`.** Off by default, never
  automatic. Review looks at the boundaries the diff touches: producer → shared knowledge → consumer, each with
  `file:line`, a concrete propagation, strength / distance / volatility in words, an alternative only with its cost.
  Findings carry `[coupling]` in the usual sections (preference = suggestion, no new gate), the validator judges them by
  the same `skills/review/references/COUPLING.md`, and the report gets a `Coupling:` line (count or "no violations at
  the touched boundaries"). Plan puts its conclusions into Risks and task text. Ignored by `review rules` and the verify
  sweep. Idea from AI Factory 2.22 `+coupling`; the text is Sattva's own.

### Changed
- **The model docs say when a skill's `model` applies.** Only when a person runs the skill with `/name`, and only for
  that turn; when Claude runs the skill, the session keeps its model (README, `docs/skills*.md`, `/sattva:start`).
- **`/sattva:fix` and `/sattva:qa`: Explore runs on Haiku and collects facts only.** The main model draws the
  conclusions. A test checks the model of every subagent launch in the skills; the only exception is the case check of
  `/sattva:evolve`.
- **Sattva agents hand off in their last message.** Each of the five agents is told that the caller reads only its last message; the output format is unchanged.
- **`/sattva:implement` and `/sattva:fix` finish the work.** An ordinary error is first diagnosed and worked around up to twice; `BLOCKED:` now records what was tried (`— tried: …`), older lines stay valid; implement does not end the turn with a menu while a ready task remains.
- **`/sattva:implement` report opens with the outcome.** 2–3 plain sentences before the line-by-line report. The effect on agent behaviour is not measured.

### Fixed
- **Feedback: no evolve offer with `SATTVA_FEEDBACK=off`.** The summary no longer ends with the line that offers Mode skills of `/sattva:evolve`: with feedback off that mode only answers `feedback is off`.
- **Mode skills of `/sattva:evolve` and the offer line — the rename to Sattva no longer hides findings.** A section whose text or
  heading differs from its tag before 0.10.0 only by the old plugin name is to take again, not "Possibly fixed"; a real
  change still is. A section that a record of a version before 0.10.0 names by the old plugin name now finds its present
  heading (in evolve and in the summary rows). Stored records are not changed.

## [0.10.2] — 2026-11-30

### Changed
- **`/sattva:evolve` (Mode skills) — each diff is checked on examples before you see it.** For every diff of a section,
  fresh subagents read the old and the new text on up to 3 of the judge's findings that the diff answers and one
  counterexample, all written before the run (a model assessment, not a run). A section is what the script counts (a
  `##`–`####` heading or a line that starts with bold text); a subagent sees the whole text under the nearest heading.
  Outcomes `accept` / `keep_old` / `narrow` (narrowed and checked once more) /
  `postpone`; only `accept` diffs are asked `Accept` / `Reject`, a `keep_old` diff's findings are asked `Reject` /
  `Keep open`, a `postponed` one comes back next run. The outcome of every checked finding is logged as a `checked` line in
  `docs/sattva/evolve-log.md`; it does not close the finding. The log takes `accepted` only with
  `accept` or `narrow-accept` of the same key in the same call, and refuses repeated and contradictory keys. The script
  output now lists the self-report notes the findings cite and the other addresses of the same finding.
- **`/sattva:check` — after the edits (keys in `docs/sattva/evolve-log.md`).** The agent recounts the I-n itself, and a
  recount never turns FAIL into PASS: after a FAIL, or any edit other than an improvement or a dependency, check runs again
  before Approve. A new task goes before the first task that depends on it, a known limit goes to `## Risks` (never
  `## Debt`), edits of other sections count as changed, and a plan not yet in git gets a line instead of an empty diff.
- **`/sattva:fix` — a rule taken from a judge finding (key in `docs/sattva/evolve-log.md`).** In verify findings mode, a
  `wrong` line that only misses evidence is closed by creating that evidence, not by a new class test: its `Repro:` shows
  the absence, a check script is proved red on revert, a recorded output is marked `n/a — recorded output`.

### Fixed
- **Dispatch — a command template can hold a path with spaces.** A path such as `C:\Program Files\nodejs\node.exe` was
  split at the space, and `auto` reported `not-found`. A token in double or single quotes now stays whole; backslashes
  are literal, `{model}` / `{phase}` / `{prompt}` are still substituted after the split (a value never adds a token),
  and no shell is started. Quotes in an existing template are no longer passed to the CLI, and an unclosed quote
  (also a lone apostrophe) is a config error.
- **History across a moved task folder.** After the task folders moved from `docs/keystone/` to `docs/sattva/`, the
  verify script read the plan's and `verify.md`'s history only under the new name: without a given base it picked the
  move commit's parent, `--history` and the delta lost every run made before the move, and every row was judged again.
  It now follows the rename (`git log --follow`, the file read by its name at each commit), as do the approval check of
  `Pace: rush` and the verify round count and transcript window of the feedback signals.
- **`/sattva:verify` — an accepted rule violation covers the file, not one line.** The judge names another line of the
  same file from run to run (the first `it(`, the describe, the block), so an accepted place came back as a finding and
  verify never converged. `Accepted violation by …` and an accepted `rule …` finding now cover that rule in that file at
  any line; another rule in the file, or the rule in another file, is still a finding.

## [0.10.1] — 2026-11-28

### Added

- **Dispatch — a second opinion from another agent CLI.** `/sattva:check`, `/sattva:review` and `/sattva:verify` can
  also send their judge phase to Codex, Gemini, a separate Claude process on another model or any CLI given as an argv
  template, configured per project in `.claude/sattva-dispatch.json` (no file → nothing happens). `manual` (default)
  prints a copy-ready command; `auto` runs the CLI without a shell, with a timeout and a read-only request, and saves
  the answer to `<plan folder>/dispatch-<phase>.md`. The answer is advisory: the built-in judge, the verdict and the
  gates stay as they are; differences are checked against `file:line` and listed under "Second opinion". Only judge
  phases are dispatchable. Script: `skills/verify/scripts/dispatch.mjs` (`--json` result with `noop` / `manual` /
  `completed` / `error`); on Windows the PATH lookup honours `PATHEXT`, and `auto` refuses `.cmd`/`.bat` wrappers
  instead of starting a shell.

## [0.10.0] — 2026-11-28

### Changed

- **Renamed: Keystone → Sattva (breaking).** The plugin is now `sattva@sattva` (marketplace `sattva`), commands are
  `/sattva:*`, the mod commands are `/sattva-status` and `/sattva-panel`, environment variables are `SATTVA_*`, task
  folders live in `docs/sattva/`, plan owners in the branch `sattva/owners`, agent feedback in
  `~/.claude/sattva-feedback`. The repositories are `sattva2020/sattva-plugin` (public) and `sattva2020/sattva-private`;
  GitHub redirects the old addresses. The old names are not read any more.

  Moving an existing setup:
  1. Remove the old plugin: `claude plugin uninstall keystone@keystone`, then `claude plugin marketplace remove keystone`.
  2. Add the new one: `claude plugin marketplace add sattva2020/sattva-plugin` (or the path of your local checkout), then
     `claude plugin install sattva@sattva`. Set the plugin options `language`, `feedback` and `panel` again: they belong
     to the plugin id and start from their defaults.
  3. In each project: `git mv docs/keystone docs/sattva`; `git mv .claude/rules/keystone.md .claude/rules/sattva.md` if
     the file exists (evolve and transfer write stage lessons there); copy the owners branch —
     `git fetch origin keystone/owners` and `git branch sattva/owners origin/keystone/owners` (no remote:
     `git branch sattva/owners keystone/owners`) — and publish `sattva/owners` to the remote if the old one was there.
  4. Rename the variables in your Claude Code settings: `KEYSTONE_GATES`, `KEYSTONE_FEEDBACK`, `KEYSTONE_SESSIONS`,
     `KEYSTONE_FEEDBACK_DIR`, `KEYSTONE_CHECK_TIMEOUT_MS` → `SATTVA_GATES`, `SATTVA_FEEDBACK`, `SATTVA_SESSIONS`,
     `SATTVA_FEEDBACK_DIR`, `SATTVA_CHECK_TIMEOUT_MS`.
  5. Move the feedback store: `~/.claude/keystone-feedback` → `~/.claude/sattva-feedback`.
  6. Type the new commands: `/keystone:*` → `/sattva:*`, `/keystone-status` → `/sattva-status`, `/keystone-panel` →
     `/sattva-panel`.
  7. AI Factory adapter users: `ai-factory extension remove keystone-aif`, then add the adapter again from
     `adapters/ai-factory` of the new checkout — otherwise the old `keystone-aif` blocks stay in the AI Factory skills.

## [0.9.48] — 2026-11-27

### Changed
- **Stop hook asks for verify once every task is ticked.** With all tasks `[x]` and the plan still `implementing`, an
  answer that does not name `/keystone:verify` is blocked once per turn: the work is not done before verify. The normal
  end of implement (`Next: /clear, then /keystone:verify …`) and a session that ran `/keystone:verify` pass. Idea from
  the completion hook of AI Factory 2.22.

## [0.9.47] — 2026-11-27

### Added
- **`/keystone:evolve skills [<skill>]` — the skill text, fixed from the judge's findings.** In the Keystone repository,
  proposes diffs to one skill's text from the judge's skill-text findings, writes them to the working branch after a yes
  and runs the tests; decisions go to `docs/keystone/evolve-log.md` by record key. A finding whose section changed after
  the record's version is listed as possibly fixed, not proposed. For each accepted section it also writes a
  `CHANGELOG.md` line under `[Unreleased]` (keys only through `docs/keystone/evolve-log.md`), shown with the section's
  diff. The feedback summary and the judge print one offer line when a skill has 3 or more such findings to take.

### Changed
- **`/keystone:verify` — rules taken from judge findings (keys in `docs/keystone/evolve-log.md`).**
  - A failed build or test whose cause is not the change gets a line under the check — `cause: environment` or
    `cause: red in base` — and `Next:` becomes the step that repairs the environment, or the human's decision, instead of
    `/keystone:fix verify`. The run stays a FAIL stop.
  - Handling of a suite longer than the limit: raise `KEYSTONE_CHECK_TIMEOUT_MS` and collect once more, then the test
    commands the plan names; a run of another session is never `pass (reused: …)`.
  - A restart rule: a verifier that broke off without an answer gave no verdict — resume it or start it again.
  - The commitlint scope rule covers every verify commit, not only the PASS one.
- **`/keystone:implement` — rules taken from judge findings (keys in `docs/keystone/evolve-log.md`).**
  - Step 0: with code already changed, the `Status: implementing` edit goes into the first task's commit; when sessions
    run in parallel, `git log --oneline HEAD..main -- <plan files>` once and name the overlap.
  - A behaviour fixed by an accepted decision of an earlier task (intent I-n / Decisions log, `docs/notes`) that the plan
    does not supersede is a cited requirement.
  - A task check proves the task, not the tree: the full suite runs once before the final report.
  - A task whose check runs in the background is ticked only after that check is green.
  - A pre-commit hook that fails or rewrites files leaves no commit: re-stage and commit again, never skip the hook.
  - A plan task with a step only a human can do gets `BLOCKED: needs the human — <what>`.
  - A run that stops with boxes still open does not `release`; owner exit 1 is said once, without a retry.
  - The documentation step is skipped when a plan task already wrote the docs `Settings:` names.
  - A yes in the chat does not open the push gate either.

## [0.9.46] — 2026-11-26

### Changed
- **Buttons follow the answer's `Next:` line.** The main button above the prompt, the dim suggestion, `/keystone-status`,
  the command put into the box after `/clear` and the panel's button all take the command of the last answer's `Next:`
  line (the code block under it, or a command in the line itself). `Next: nothing now` or a line with no slash command
  leaves no main button. With no `Next:` line, `verify.md` decides (a fresh FAIL → `/keystone:fix verify`, PASS-UNPROVEN
  → `/keystone:verify accept`), else the plan's status, as before.

### Added
- **Panel button in the band.** While the side panel is closed, a «panel» button next to the plan's buttons opens it,
  with no model call.

### Fixed
- **No empty pane with `panel: false`.** A panel left open from before is closed when the session starts.

## [0.9.45] — 2026-11-26

### Added
- **worktree-check** — static, read-only check for runtime resources that clash between git worktrees: host ports,
  `container_name`, Compose project, named volumes and networks from compose files, `.env*` (`*PORT*`,
  `COMPOSE_PROJECT_NAME`), `.claude/launch.json` and `package.json` scripts, compared across every live worktree.
  `${VAR}` resolves from each worktree's own `.env`; what cannot be resolved is "not checked", never a conflict; secret
  values never reach the report. `/keystone:implement` (Step 0) and `/keystone:fix` (running a fix plan) run it once in
  a linked worktree, show the table and a hint on a conflict and go on. Manual:
  `node skills/implement/scripts/worktree-check.mjs [--json] [--linked-only]`. No dependencies; runs nothing but `git`.

## [0.9.44] — 2026-11-26

### Added

- Rush mode for M and L (`/keystone:start --rush`, `/keystone:intent --rush`, `/keystone:plan --rush`): the plan header
  gets `Pace: rush`, and after Approve the chain implement → verify → fix → verify runs by itself in the same turn,
  every stage a subagent on Opus with high effort (`skills/implement/references/RUSH.md`, `scripts/rush.mjs`). The
  verifier judges finished tasks during implement (`## Early check (rush)`); the final verify, the gates and the
  ceiling are unchanged. A stage runs its own agents in the foreground; the driver never relays between agents.
  The feedback judge reads rush stage transcripts. The benchmark measures the whole chain
  (`run.py --chain`, `--replay`).

## [0.9.43] — 2026-11-26

### Added
- **Plan Settings: test-first and one commit at the end.** `tests — tdd` makes `/keystone:implement` write each test
  first and see it fail before the code; `commits — end` replaces per-task commits with one commit after the last task,
  tests and docs. Defaults are unchanged (`tests — yes|no`, a commit per task).

## [0.9.42] — 2026-11-25

### Added
- **Side panel** (Claude Code Desktop). Who waits for you and the next command, this session's child sessions with their
  stage and progress, the plan, the checks and the cost; minimized, one line of numbers. It opens by itself when the
  session has a plan or child sessions, stays closed once you close it, and `/keystone-panel` opens it again. Refreshed
  after a turn and every 30 seconds while seen, with no model call. It reads `~/.claude/sessions`, the app's list of child
  sessions, git and plan files; nothing is sent, and only the fact of closing is stored. Off: plugin option `panel`.

### Changed
- **Cost in the band.** The title above the prompt shows the plan's measured cost: `Keystone · L · implementing · $3.20`.

## [0.9.41] — 2026-11-21

### Fixed
- **Feedback: a judge line without a class keeps its text.** The fourth field counts as the class only when it is a short
  label; otherwise the finding is stored as `unclassified` with that field as its text, and findings stored shifted
  earlier are shown repaired in the summary (the files are not rewritten).
- **Feedback summary: one skill section counts once.** Sections are matched to the skill's own headings (same name, same
  step number, or a prefix — only a single match counts), so `verify § Step 3` and `verify § Step 3 — the verifier` with
  one class are one row; the row still shows the address as first written.

## [0.9.40] — 2026-11-21

### Changed
- **One sweep beside the judge on L.** The first `/keystone:verify` run of an L plan whose checks are green runs review
  (an Opus finder plus the review validator) and `/keystone:security` once, in the same message as the verifier; all
  findings land in one `verify.md` (`## Sweep`) and one `/keystone:fix verify` pass. Only critical review items block;
  suggestions are `Advisory`. The sweep repeats only on `--full` or for tasks added after it; a failed build, test or
  agent leaves it due for the next run. The judge and the sweep never see each other's output.
- **No second review after the sweep.** A plan that had its sweep gets no `Review the diff` / `Security check` options,
  no `/keystone:review` in `Next:` and no built-in `/code-review`; running them by hand still works.
- **Late non-critical findings go to Advisory.** The judge adds `Impact: critical | non-critical` to every `wrong` and
  `missing` line. After the first PASS / PASS-UNPROVEN a late non-critical one is `Late: <id> (advisory)`, outside the
  verdict; the chat shows only `Late advisory: <k>`.
- **BLOCKED waits for you without a judge.** A `BLOCKED` row whose evidence cell, task tail and files are unchanged is
  carried (`carried: … — BLOCKED — waiting for you …`); with nothing else to judge the verifier is not called.
- **A ceiling of three judged FAILs.** From the third judged FAIL run (failed builds and accept commits do not count)
  the verifier is not called until every open finding is decided — accept, debt or back to the plan
  (`Accepted finding by …`, `## Debt … deferred`). A plan edit or `--full` lifts it for one run. It replaces the trend menu.
- **`--full`** brings back the old behaviour for one run: full judge, sweep due, late rule off, no ceiling, no carried
  BLOCKED.
- **Sweep findings stay in their run.** A critical review item and a `Security gate: fail` of the sweep belong to the
  `verify.md` whose `## Sweep` has them; `/keystone:fix verify` takes them from there, and a later run does not carry
  them. A sweep that failed on unchanged code runs again on `--full`. The `nothing to judge` stop prints
  `open findings:` (findings of the last judged run that are not rows, failed gates — its `## Sweep` included); when
  there are any, `Next:` is `/keystone:fix verify`, not `accept`.
- **Parked rows.** A late row routed to `Late: … (advisory)` and a row accepted at the ceiling are carried without the
  judge (`carried: … — advisory | accepted`) until their files, their plan text or a cited row change. An accepted row
  id covers only the runs up to its accept: judged again, it is a finding again.

## [0.9.39] — 2026-11-19

### Added
- **Feedback summary: coverage.** `/keystone:feedback` now has a `Coverage` section: per chain skill, in how many sessions
  that started with feedback on the skill ran, and in how many of those its self-report was written — a skipped report no
  longer looks like "the skill did not run". Read from the transcripts on this machine (`<config>/projects`), nothing is
  stored. The instruction of the `SessionStart` hook carries a `plugin: <version>` line, so `--since X.Y.Z` counts only the
  sessions of that version and later; sessions of 0.9.37 and 0.9.38 have no such line and drop out under any `--since`.

## [0.9.38] — 2026-11-19

### Fixed
- **The band no longer disappears mid-task (mod).** A session's binding to its plan is also kept in the mod's store by
  session id, so an app restart or update no longer leaves the session without status, buttons and cost. The band
  (plan and context bars, the next-command button) now stays after every turn while the session has a plan — also
  after a plain prompt or an answer to the agent's question; the dim suggestion in the prompt box still follows only a
  `/keystone:<stage>` turn. A session that starts in a repo with a plan in view it has not worked with gets one dim
  row naming that plan, with its next command as a button; the row leaves with the first prompt.

## [0.9.37] — 2026-11-16

### Added
- **Agent feedback (off by default).** The plugin option `feedback` (or `KEYSTONE_FEEDBACK=on`; `KEYSTONE_FEEDBACK=off`
  switches it off for good, the benchmarks set it) makes a `SessionStart` hook put a short instruction into the context.
  The chain skills — start, intent, plan, check, implement, verify, fix, review — then end with a self-report of at most
  10 lines about the skill text (unclear / deviated / guessed / extra, each `skill § section`), in the language of the
  conversation; the chat gets one line. Records are appended to `~/.claude/keystone-feedback/<project>/feedback.jsonl`
  (all worktrees of a repo share one folder; `KEYSTONE_FEEDBACK_DIR` moves it) — only on this machine, never sent
  anywhere, by rule no project code, file contents or secrets (known secret patterns are masked — best effort), no automatic cleanup.
- **`/keystone:feedback`.** `summary [--since X.Y.Z]` folds the records of all projects into repeated problems with a
  count; `judge <plan path>` / `judge` runs the new read-only `keystone:feedback-judge` agent on the signals of the work
  (tool errors, repeats, interrupts, verify rounds, user corrections — counted by `feedback.mjs`, no model): it confirms
  or doubts each claim of the reports and adds what was left unsaid, with cause and class; `auto <plan path>` is called by
  verify on M/L — once per task, only when the signals call for it. Feedback never blocks work, is not a gate and does
  not touch the verdict.

## [0.9.36] — 2026-11-15

### Fixed
- **The push gate says what it closes.** Its deny text read "push/PR is closed" for every case, while in a cloud
  session a push of the work branch passes — agents in two live cloud runs reported the message as wrong. It now
  names the case: "this push carries commits of `<task folder>` and is closed while …" or "a PR carrying commits of
  `<task folder>` is closed while …" (`gh pr create` and the GitHub MCP tools alike), and in a cloud session adds that a
  push of the work branch itself stays open.

## [0.9.35] — 2026-11-15

### Fixed
- **Push gate covers the GitHub MCP tools.** The gate watched only Bash and PowerShell, so in a cloud session a PR made
  through the GitHub MCP tools skipped it while the plan was a draft (found live, 0.9.33). A second `PreToolUse` group
  now sends `create_pull_request`, `merge_pull_request`, `push_files`, `create_or_update_file` and `delete_file` from any
  MCP server to the gate: a PR or a merge is judged like `gh pr create` (its head against its base), a write straight to
  the default branch is closed while a plan is active, a write to another branch and every read tool pass. The first
  group's matcher stays a list of exact names, so `TodoWrite` and other tools do not wake the gate.

## [0.9.34] — 2026-11-15

### Added
- **One session per plan.** `/keystone:implement` and `/keystone:fix` take the plan before their first edit, so a
  second session (another worktree, another machine, the cloud) cannot run the same plan at the same time. The owner
  record — place (worktree folder or cloud session), branch, stage, time; no machine name, no path — lives on the
  service branch `keystone/owners` and is pushed to origin by `skills/implement/scripts/owner.mjs` (plumbing only: the
  work tree, HEAD, `main` and the plan folder are untouched, the push gate is unchanged). A second session stops with
  who runs the plan and asks `Стоп` / `Забрать план`; without AskUserQuestion it stops, and `--force` is only a human's
  pick. The owner beats before each task and commit; no beat for 2 h = stale, and taking over becomes the recommended
  answer. A taken-over session stops at its next beat. The end of a run, `verified` and `abandoned` (verify, accept,
  start, fix) drop the record. Of two takes on one tip exactly one wins (push without force + one retry; on the local
  branch a CAS on the decision's snapshot). Offline or without origin the mark stays local with one warning.
  `/keystone:sessions` does not wake a child whose plan another live session runs. `KEYSTONE_GATES=off` turns it off.

## [0.9.33] — 2026-11-15

### Fixed
- **Push gate: a pushed work branch no longer hides the plan's commits.** The gate counted a push as carrying the plan
  only when it shipped commits not yet on *any* remote branch. In a cloud session, where the work branch may be pushed
  before verify (0.9.30), that made a later `git push origin HEAD:main` and `gh pr create` look empty, and both passed
  while the plan was still a draft — found live on a sandbox repository with 0.9.31. What a push ships is now measured
  against the branch it lands on (`origin/<dst>`; for a PR, the default branch); a new branch, `--all` or a repository
  without `origin` keep the old "not on any remote" rule. Commits already on the default branch count as landed, and
  merge commits are still skipped, so main merged into a work branch keeps its push open (0.9.32).

## [0.9.32] — 2026-11-15

### Fixed
- Push gate: a merge that only combines plan-folder commits already on a remote (main merged into a task branch) no
  longer closes `git push`; the gate counts non-merge commits not on any remote (`git log --no-merges`). A plan's own
  unpushed commit still closes it.
- Verify: merging main into the task branch no longer forces `delta: full`. The base is found on the first-parent line
  (an older merged-in commit no longer moves it), `merge since the last verify` is gone, and files only a merge brought
  are not counted — `delta: since <sha> — <k> files changed …; <m> more came in by merge (not counted)`. Rows whose
  evidence names such a file are still judged.
- Verify: paths written to `verify.md` (the `files:` list, `rules scope:`, Architecture gate, `accepted violations:`
  and the `Accepted violation by …` line, changed files in the build / lint command and the check output, the
  verifier's `file:line`) are in backticks, so Prettier via lint-staged no longer turns `__tests__` into `**tests**`;
  findings and accepted violations read the same with or without backticks. `/keystone:setup` proposes `docs/keystone/**` in
  `.prettierignore` when the project runs Prettier.
- Verify: a check over the time limit says how to raise it — `not run (timeout after 600 s — raise
  KEYSTONE_CHECK_TIMEOUT_MS)`.

## [0.9.31] — 2026-11-15

### Fixed
- **The plugin passes claude.ai validation again.** claude.ai now rejects a skill whose `description` holds
  `<placeholder>` text ("SKILL.md description cannot contain XML tags"), and one such skill blocks the whole plugin: the
  account marketplace kept serving 0.9.29 to cloud sessions, so 0.9.30's cloud push-gate fix never reached them. Nine
  descriptions (docs, evolve, fix, plan, qa, qa-check, reference, roadmap, security) now write placeholders as
  `[placeholder]`; a test keeps every skill and agent description free of `<…>`.

## [0.9.30] — 2026-11-12

### Fixed
- **Push gate in a cloud session.** A cloud session's VM is thrown away, so the cloud's own Stop hook asks to push the
  work branch at the end of a turn — and the push gate closed that same push until `/keystone:verify`, leaving the
  agent with two opposite demands. With `CLAUDE_CODE_REMOTE=true` a push whose every destination is a branch other
  than the default one (`origin/HEAD`, `main`, `master`) now passes; a push to the default branch, `--all`/`--mirror`,
  a detached HEAD and `gh pr create` stay closed until verify. Local sessions are unchanged. In the cloud the gate's
  way out points to the environment's variables instead of restarting Claude Code with `KEYSTONE_GATES=off`. Found by
  running the gates in a cloud session on a sandbox repository.

## [0.9.29] — 2026-11-07

### Changed
- **A finding comes with its class.** Every `wrong` line of the verifier names `Class:` — what its defects have in
  common — and lists every defect of the row and every place of that class in the task's files, not the first one
  found. A failing Rules gate line keeps the violations on changed lines before ` — sites to cover:` and lists after it
  the other places of the class one shared fix must cover, then `Class:`; the places after the label are not findings.
- **`/keystone:fix verify` closes the whole class in one pass.** It widens the verifier's class over all task files
  and fixes it at the shared point (or every place), runs each `Repro:` before and after, writes one new test per class
  that is red on revert, checks its own diff against the project's MUST rules before the commit and records each finding
  with its sites in `## Implementation notes`. A `Decision:` line gets one question that supersedes every
  contradicted `I-n` of the earlier intent at once; the same class in two runs in a row offers a rule via
  `/keystone:evolve` (only after a yes); a finding that needs new work is sent to `/keystone:plan`.
- **An edit of the plan or intent judges only what it touched.** A rewritten task, a changed Reconciliation row, a
  changed `Done means:` line or a changed `I-n` (with the rows that cite it) goes to judge; Design, Risks and other
  text judge nothing. A struck `~~I-n~~` and the rows resting only on it are listed as `left the plan:` and never
  judged. A full run comes back on `--full`, a moved base, a merge, rewritten history, or a changed `Level:` /
  `Settings:` / `Authority:` line. An `ok` row on a file of a past `wrong` row is judged again even if the file did
  not change.
- **A failed build or test stops verify before the judge.** `collect.mjs` prints `verifier: not called — test failed`,
  verify writes `not judged` and FAIL and sends you to `/keystone:fix verify`; a timeout or a failing lint does not
  stop it.

### Added
- **Late findings.** A row that was `ok`, whose files did not change, and is `wrong` now is marked on a `Late:` line
  of the verdict and as ` · late <l>` in the run history; the verdict stays FAIL.
- **Rules menu and an accepted violation.** Two FAIL runs in a row that rest only on Rules gate lines bring a menu at
  once: fix the whole class and verify once more, or accept the violation consciously. Accepting writes
  `Accepted violation by <name> <date>: rule <source> — <file:line>; …` into `verify.md`; only those places stop being
  findings, a new place of the same rule fails again, and the Security gate is never accepted this way.

## [0.9.28] — 2026-11-07

### Added
- **`/keystone:sessions` — child sessions get sorted out.** A main session that started side sessions gets one report
  in three groups with links: **Archived** (finished: idle, branch merged into its base, no uncommitted files, and in
  its own worktree no git-ignored files such as `.env`; `unarchive_session` brings one back), **Messaged** (an idle
  unfinished session gets one fixed message with the step an agent can do itself: implement, verify, `fix verify`,
  commit) and **Waiting for you** (merge, push, release, accept, approve, a failed turn, a refused archive — with a
  one-line reason). The decision is mechanical (`skills/sessions/scripts/triage.mjs`: git + plan files); a session's
  plans are only its unmerged commits and uncommitted files. Only this session's family (`linked: true`) is touched;
  the same step is never sent twice. Without session tools (CLI, `claude -p`) it shows the same sort for the worktrees,
  read-only.
- **Runs by itself.** A `UserPromptSubmit` hook (`hooks/sessions-event.mjs`) asks for the sort when the app reports on
  side sessions; `KEYSTONE_SESSIONS=off` turns it off (independent of `KEYSTONE_GATES=off`).

## [0.9.27] — 2026-11-04

### Added
- **Rows proved by a release step.** A Reconciliation row whose evidence says `proved by R<n>` is `pending R<n>` in
  verify when step `R<n>` of `## Release` is still open: no accept is needed, PASS is possible, and the final report
  lists it under `Pending:`. An `I-n` resting on such rows gets the same status. `collect.mjs` checks the marks
  mechanically and prints `release refs:`; a mark whose step is missing or has no `check:` is `wrong` in verify and a
  `Release ref:` finding in `/keystone:check`.
- **Release mode closes them.** `/keystone:implement` on a verified plan writes ` — proved <date>: <output>` into the
  row when the step's check passes; when it fails, the row goes to the plan's `## Debt`.
- **Debt after accept.** `/keystone:verify accept` also writes one `## Debt` line per accepted row (id, date, who, what
  would prove it). `/keystone:qa` makes a `Covers: D<k>` case for each open line, `/keystone:qa-check` closes the line
  when that case passes, and `/keystone:verify accept D<k> <proof>` closes one by hand after a confirmation. Open debt
  shows in the plan and in the final reports of verify and qa-check; the plan stays `verified`. Editing `## Debt` never
  makes verify run in full. Old accepts are not migrated.

## [0.9.26] — 2026-11-04

### Changed
- **verify judges only what changed.** From the second run `collect.mjs` compares with the last committed `verify.md`:
  rows proved `ok` whose files did not change are carried into a new `## Carried` section with the sha of the run that
  proved them; the verifier gets only their ids, never their past verdicts or evidence, and judges the rest. Build and
  tests always run. A full run comes back on `/keystone:verify <plan> --full`, a moved base, a merge, rewritten history,
  a changed plan task or intent, or a failing check; a timed-out check sends test-backed rows back to the judge. Changed
  project rules widen the Rules gate to all task files.
- **Advisory and Minor.** A finding on a line the task did not add or change is `Advisory:`, a wording-only one (comment,
  name, docs) is `Minor:`; both stay in `verify.md`, never fail the verdict, and `/keystone:fix verify` leaves them.
  Strict L is unchanged: TODO / FIXME / HACK, lint warnings and undocumented env variables stay `wrong`.
- **Decisions first.** The verifier prints `Decisions:` before every other row, and `/keystone:check` now greps accepted
  intents and `docs/notes/*.md` for a contradicted decision before Approve, with or without memlab.
- **Trend after the third FAIL.** `collect.mjs --history` counts open, new and closed findings per run and the cost of
  each verify + fix cycle (from the mod's cost line); from the third FAIL verify shows the table, says whether the loop
  converges, and offers `Fix every finding` or `Stop and decide` (narrow the intent or abandon the plan).

## [0.9.25] — 2026-11-01

From an audit of 79 real sessions across 10 projects: gates stop blocking the wrong push, and the cost meter and verify's
checks stop misreporting.

### Fixed
- **Push gate follows the command to its repository.** `cd <dir> && git push`, `X=<dir>; git -C "$X" push` (also
  PowerShell's `$X = …`), Git Bash `/e/…` paths and a quoted `-C` path with a space. Before, a push to another repository
  was closed by this one's plan, and `git -C "path with space" push` was not seen as a push at all.
- **Honest deny reason.** When git cannot say what a push ships, the gate stays closed and says so, instead of telling you
  to verify a plan that may have nothing to do with it.
- **Stop hook keeps your answer.** The reminder asked for one line, which replaced the answer and its `Next:`; it now asks
  to add only `Next: nothing now — waiting for <what>`. No reminder while a background agent or command has not reported.
- **Draft gate allows `docs/notes/`**: decision records go with the change they explain.
- **Cost meter.** An answer to a menu or a question keeps paying into the current stage while the session has a plan;
  it used to land in `other`.
- **verify: a check over the time limit is `not run`, not `fail`**, so it reads `not proven`. The limit is
  `KEYSTONE_CHECK_TIMEOUT_MS` (default 10 min).

### Changed
- **verify reuses a pass on the same code.** Only this task's folder or `docs/**/*.md` changed since → `pass (reused: …)`
  instead of minutes of the same tests. A failure or a timeout is always measured again.
- **Plans outside `docs/keystone/`.** A new plan always goes under it; implement and verify say once that the gates and the
  band do not see a plan elsewhere.

## [0.9.24] — 2026-10-29

Review stops hiding the bugs it is unsure about, and a PR review reads the PR's own code. Both come from AI Factory 2.20.0.

### Changed
- **`/keystone:review` — coverage over filtering** (AI Factory #142). The reviewer reports every issue it finds,
  including uncertain and minor ones; an unsure finding stays in Critical or Suggestions by its impact and ends with
  `(confidence: low|medium)`. Before, a finding without a Repro went straight to `Unconfirmed` and the validator never
  saw it. Now only the validator moves items to `Unconfirmed`; a confirmed item loses its marker, a refuted one is
  dropped, and a marker left unresolved (validator failed) makes `Gate: fail` with a re-run instead of a guessed verdict.
- **`/keystone:review` PR mode is pinned to the head commit** (AI Factory #185, without its `pr-source.mjs`). It keeps
  `headRefOid` / `baseRefOid`, reads surrounding code with `git show <head>:<path>` or the GitHub API at that SHA instead
  of the local checkout (which may be another branch), passes those excerpts to the validator, re-checks the head after
  the review (moved or unknown → at least `warn`) and prints a `Sources:` line.

## [0.9.23] — 2026-10-27

The «Кэш остыл» band no longer piles up on itself.

### Fixed
- **«Кэш остыл» band layout.** The warning text gets its own line; «Начать чисто», «Записать и начать» and × sit
  on the line below. Before, all of them shared one wrapping row, so the text took two lines and × fell onto a line
  of its own.
- **One handoff offer at a time.** While the cold-cache band is shown, «Передать / Позже» next to the context bar
  is hidden — «Записать и начать» starts the same handoff.

## [0.9.22] — 2026-10-27

Evolve stops turning accepted fixes into rules: every lesson is judged on what the record shows it did.

### Changed
- `/keystone:evolve` judges every prevention point before it becomes a rule (idea from Google Research's Harness²
  experience reflector): a `Verdict` column in the registry — `helped`, `hurt`, `no observed effect`, `confounded`
  (preferred when nothing isolates the action; a `## Prevention` line alone is intent, not evidence). A rule rests on
  `helped` rows or a recurring pattern; confounded-only points are narrowed or declined. Each proposal names its `Cue`
  (the shape of situation it fires on) and `Confidence`; when nothing qualifies the report says
  `NO_ENTRY — <why>` and writes no rule.

## [0.9.21] — 2026-10-26

The mod speaks the user's language: English by default instead of hard-coded Russian.

### Added
- Plugin option `language` (`/config` → keystone → Interface language): `auto` (default), `en`, `ru`, `de`, `fr`, `es`.
  `auto` follows Claude Code's own `language` setting (`russian`, `Deutsch`, `français`…, any case); anything else is
  English.
- `hooks/i18n.ts`: one table of the mod's words for people; English is required for every string, a missing
  translation falls back to English. de/fr/es are machine translations, open to fixes.

### Changed
- The band (plan and context bars, «Hand off» / «Later», the cold-cache row), the `status` chip and the mod's toasts
  are English unless another language is chosen.
- The handoff prompt sent to the agent is English in every interface language; the `KEYSTONE HANDOFF READY` marker is
  unchanged.

## [0.9.20] — 2026-10-26

Return after a pause without re-reading the whole history.

### Added
- **«Cache went cold» band.** Claude's prompt cache lives up to an hour; after that the next answer re-reads the whole
  context at full price. When the last main-loop turn is 55+ minutes old, the session works with a plan and the context
  is 30k or more, the band offers **Start clean** — `/clear` with no model turn, the plan's next command in the box
  (only what the plan does not hold is lost) — or **Save and start**, the usual handoff (one re-read, the agent
  updates the plan, then `/clear`). The band goes away with any sent prompt. A reload or a resume finds the pause
  through the time kept in the plugin store per session id.
- Docs: leaving for more than an hour → `/keystone-handoff` beforehand, while the cache is warm.

## [0.9.19] — 2026-10-18

Token diet for `/keystone:verify`. The 2026-10-16/17 benchmark showed the verify run itself — not its verifier —
spending ~78% of a cell's cost, with the verifier's report generated three times and the whole run on Opus.

### Changed
- **verify writes the report once.** The verifier's output goes into `verify.md` as it came; the chat gets only the
  final report (verdict, counts, open rows, `Unconfirmed:`, context drift, status, the three-line summary, `Next:`),
  not the line-by-line report again.
- **Model roles.** The verifier agent stays the judge on Opus; the verify run itself (orchestration) moves to Sonnet;
  the fixed mechanical steps — the diff base, this task's commits and files, build / test / lint by `CHECKS.md`, the
  Architecture gate's grep checks — run as one script, `skills/verify/scripts/collect.mjs`, so no model spends tokens
  on them. `/keystone:start` names models by role (judge, orchestrator, mechanics: a script, or Haiku when an LLM must
  read or look up); the Claude aliases stay in the `model:` frontmatter.
- **Shorter verify skill.** `accept`, the gates, what to do after the Step 6 choice and the context-drift details moved
  to `references/ACCEPT.md` and `references/AFTER-CHOICE.md`, read only when needed; `CHECKS.md` is no longer read during
  a run. What a verify loads went from ~28.3k to ~21.6k bytes.

- **Flow diagram brought up to date and dark only** (`assets/flow-dark.svg`, its own background, so it reads the
  same on GitHub's light and dark themes, in raw links and in other Markdown viewers; `flow-light.svg` is gone): Design
  lives inside plan.md, the push gate closes only this plan's commits, verify shows Sonnet running and Opus judging and
  the UNPROVEN path, implement and verify in a fresh session, model roles, `evolve add`.

### Added
- **Benchmark before/after:** a `keystone-base` arm runs `/keystone:verify` from another Keystone checkout
  (`--base-plugin-dir`), `--ref <arm>` takes the ratios against any arm, and an `out` column shows output tokens
  (subagents included). The before/after run was stopped at 23 of 60 cells, so there is no results file; the partial numbers
  (turns 3 vs 8, cost about the same — the Opus verifier is most of the bill) are in the plan's Implementation notes.

## [0.9.18] — 2026-10-18

Gaps found by comparing `/keystone:security` with the 163 code-audit skills of Anthropic-Cybersecurity-Skills
(`docs/research/2026-10-18-security-vs-cybersecurity-skills.md`).

### Fixed
- **SSRF** — the private-range block list names `172.16.0.0/12`, `192.168.0.0/16`, `100.64.0.0/10`, `fc00::/7`, `fe80::/10`,
  IPv4-mapped addresses; only `http`/`https`; redirects re-checked.
- **One severity for `pull_request_target` + PR-head checkout** (critical, as in `SUPPLY-CHAIN.md`); expression injection stays high.
- **Images pinned by digest** — a tag only is medium `[no-image-digest]`, like an unpinned action.
- **Grep starters** — action pinning catches numeric tags, branches and short SHAs; `npm install` at the end of a line; the MCP
  starter no longer flags pinned `npx -y pkg@1.4.2`; `uvx pkg@x.y.z` / `uvx --from 'pkg==x.y.z'` as the safe form.
- **Prompt injection examples** — separate roles are hardening, no longer marked SAFE; the key-redaction regex covers
  `sk-proj-`, `sk-ant-`; external text is stripped of zero-width, bidi and Unicode tag characters; LLM09 has its own section.
- **Two grep starters carried a backspace instead of `\b`** (code-injection starter, key regex); a test now forbids control characters.
- **`audit.sh`** — Python (`pip-audit`), Rust (`cargo audit`) and Go (`govulncheck`) dependencies are audited or reported
  `UNASSESSED`, never a silent pass; console / raw-error scan covers the whole tree, not only `src/`; `.gitignore` counts only a
  line that ignores `.env` and warns on `!.env`; `gitleaks git` (8.19+) with a fallback to `detect`; placeholder words are matched
  against the found value, not the whole line.
- `git filter-branch` → `git filter-repo` in the secret-rotation advice.

### Added
- **A04:2025 Cryptographic Failures** (`crypto`): ECB, DES/3DES/RC4, weak randomness for secrets, IV/nonce reuse, RSA < 2048 and
  PKCS#1 v1.5, PBKDF2 below the OWASP count, hardcoded keys, TLS verification disabled.
- **A09:2025 Logging** (`logging`): secrets in logs, log injection, security events not logged.
- **Auth**: JWT algorithm confusion and `kid`/`jku`/`x5u`/`jwk` header trust, weak HS256 secrets; OAuth 2.0 / OIDC
  (`redirect_uri`, PKCE, `state`/`nonce`, single-use code, `iss`/`aud`, implicit flow); account enumeration.
- **API and injection classes**: XXE, prototype pollution, mass assignment, GraphQL limits and field authorization, open redirect,
  CORS with credentials, WebSocket origin, Host header in reset links, rate limits keyed on `X-Forwarded-For`.
- **`references/IAC.md`** (`iac`): Dockerfile, Kubernetes / Helm, Terraform / CloudFormation.
- **The project's own MCP server** in `AGENT-MCP.md`: instructions in tool descriptions, unauthenticated transport, `file://` in
  fetch tools, loose arguments, fail-open confirmation, no call log, toxic flows. **Model weights** in `SUPPLY-CHAIN.md`;
  `workflow_run` artifacts and `persist-credentials`; concrete dependency-confusion patterns.
- `MAPPING.md` rows for every new class; each CWE id checked on cwe.mitre.org.

## [0.9.17] — 2026-10-17

### Changed
- **Keystone no longer reads or writes AI Factory's `.ai-factory/` folder.** Plans and intents live only in
  `docs/keystone/<date>-<slug>/`; skills, agents and hooks drop every `.ai-factory/*` fallback (`paths.specs`,
  `config.yaml`, `DESCRIPTION.md`, `RULES.md`, `rules/`, `plans/`, `patches/`, `qa/`, `references/`, `ROADMAP.md`).
  Project rules come from `CLAUDE.md`, `.claude/rules`, `docs/architecture.md` and `AGENTS.md`. An older plan outside
  `docs/keystone` still works when its path is given explicitly; the gates and the status band see only
  `docs/keystone`.

### Fixed
- **Every file link is checked.** The mod resolves each link and file path in an answer: an existing file inside the
  session folder becomes a working relative link, a stray leading `../` is repaired when the file exists without it,
  and a link or a code path to a missing or outside file never stays a link — it is shown as plain text (Desktop turns
  a path in inline code into a link by itself, so code is not enough). The File links rule in every skill says the
  same and asks to link only a file that was checked to exist.

## [0.9.16] — 2026-10-17

### Changed
- **The active plan belongs to the session that works with it.** A plan is a session's once it ran
  `/keystone:<stage>` naming the plan's folder (`implement` / `verify` with no argument take the newest plan) or edited
  a file in that folder; the gates read this from the session transcript, the mod keeps it in its session state. Any
  other session in the repo gets no Stop reminder, no draft lock on code edits, no status line, buttons or handoff
  offer, and its turns are not billed to the plan; `/keystone-status` there names the repo's plan and the command that
  takes it over. The push gate stays repo-wide. Keystone stages run before the session had a plan (start, intent,
  plan before plan.md exists) are billed to it once it has one.
- **Plan choice is the same in the gates and the mod:** the newest task folder whose plan.md is in view (active, or
  verified with open `## Release` steps). A newer folder with only an intent no longer hides an implementing plan.
- **Band above the prompt:** a plan progress bar and a context bar (real bars on Desktop, block glyphs in the
  terminal); the handoff buttons sit on the context bar; commands show as short chips, the full command with its plan
  path fills the box.

### Fixed
- After a plain prompt the stage resets: no buttons after unrelated turns, and their cost is no longer billed to the
  last Keystone stage.
- The plan's next command now really replaces the engine's suggestion (a shadowed variable kept it from ever doing so).
- On L with a `Threats:` block, the band offers `/keystone:security` before `/keystone:verify`, as verify's Security
  gate needs.

## [0.9.15] — 2026-10-17

### Fixed
- **Dead links to files outside the session folder.** The Desktop file pane opens only files inside the session's
  working directory, so a link to Claude's memory (`~/.claude/projects/.../memory`), another repository or a temp
  folder showed "file not found" although the file existed. The mod now draws such a link as the path in code
  (copyable), keeping a label that says more than the path; the File links rule in every skill says the same: a file
  outside the working directory is never a link, only its absolute path in code.

## [0.9.14] — 2026-10-16

### Added
- **evolve add:** `/keystone:evolve add <rule text>` writes one rule you dictate, the missing half of AI Factory's
  `/aif-rules`: English imperative wording (always / never → `MUST` / `MUST NOT`, so `review rules` and the verifier
  check it), dedupe against every loaded rule (covered → nothing written, partial → a diff, conflict → you choose), an
  existing or new `.claude/rules/<topic>.md`, `paths:` globs checked to match files, written only after the diff and a
  "yes", logged in `docs/keystone/evolve-log.md`.

## [0.9.13] — 2026-10-15

### Fixed
- **Push gate:** a redirection after the push (`2>&1`, `> log`) was read as a ref, `git log` failed on it and the gate
  stayed closed; redirections are cut before the refs are read. 0.9.12 was never published — 0.9.13 ships it.

## [0.9.12] — 2026-10-15

### Added
- **verify:** the verifier lists every test the diff loosened (deleted or skipped asserts, exceptions added to a
  pattern, looser matchers, text that meets a test's wording but not its meaning) as `Weakened test:` — a green run says
  nothing about a loosened test, so an untied one keeps the verdict at PASS-UNPROVEN until you accept it. It also greps
  accepted intents of earlier tasks and `docs/notes` for decisions the change contradicts; a `Decision:` line is a FAIL
  unless this task's plan supersedes that decision. Both come from 0.9.10, which loosened a test and broke an accepted
  decision with every test green.

### Fixed
- **Push gate:** it closed every push while the newest plan of the repo was active, so another session's unfinished
  plan blocked unrelated releases (0.9.10 and 0.9.11 had to be pushed by hand). Now a push is closed only when a commit
  it ships, not yet on any remote, touches the active plan's task folder — implement commits the plan with every task,
  so the plan's own work stays gated. The refs come from the command (`git push <remote> <src>[:<dst>]`, `--all`,
  `-C <dir>`); an unknown ref keeps the gate closed.
- The gate hint no longer says "run with KEYSTONE_GATES=off" as if a command prefix worked: the hook reads Claude
  Code's own environment, so it has to be set before Claude Code starts.

## [0.9.11] — 2026-10-15

### Removed
- **0.9.10 was a mistake in direction, reverted here:** plan, implement, fix, verify, review and check (with the
  verifier and the analyzer) read AI Factory's per-skill files `.ai-factory/skill-context/*/SKILL.md` on every run, and
  security and verify's Security gate read `.ai-factory/SECURITY.md`. That made Keystone's stages depend on another
  tool's internal files. Stages again read only Keystone's own files (`.claude/rules`, `docs/keystone/security-ignores.md`).

### Changed
- Tests are strict again: no `/aif-` anywhere in skills, and no skill or agent mentions `skill-context` or
  `.ai-factory/SECURITY.md`.

### Kept from 0.9.10
- **Commit scope:** implement, intent, plan, fix, verify and setup pick a scope allowed by a commitlint `scope-enum`.

## [0.9.10] — 2026-10-15

### Added
- **AI Factory lessons:** plan, implement, fix, verify (and the verifier's Rules gate), review and check (and the
  analyzer) read `.ai-factory/skill-context/aif-<stage>/SKILL.md` when it exists — plan → aif-plan, implement →
  aif-implement, fix → aif-fix, verify → aif-verify, review → aif-review, check → aif-improve. Not a fallback: it is
  read next to `.claude/rules`, and its MUST / MUST NOT lines are project rules.
- **security:** the ignore-list of an AI Factory project, `.ai-factory/SECURITY.md`, is read together with
  `docs/keystone/security-ignores.md` (by the audit and by verify's Security gate); `ignore` writes where the project
  already keeps its ignores.
- **Commit scope:** implement, intent, plan, fix, verify and setup read a commitlint `scope-enum`
  (`.commitlintrc*`, `commitlint.config.*`, `commitlint` in `package.json`) and pick an allowed scope instead of
  `docs(verify)` and the like.

### Changed
- The I-15 leftovers test allows `/aif-` only inside the path `skill-context/aif-…`.

## [0.9.9] — 2026-10-15

### Added
- **implement:** a live task list (TaskCreate / TaskUpdate) mirroring the plan's open checkboxes — `in_progress` when a
  task starts, `completed` right after its box is ticked. The checkboxes stay the only state; the list is rebuilt from
  the plan on resume.
- **review rules:** `/keystone:review rules [ref]` checks only the MUST / MUST NOT rules over the diff, without a plan
  (S changes): one line per rule with every violating `file:line`, as in the verifier's Rules gate, plus
  `Suggested rule updates` that `/keystone:evolve` takes from the same session.
- **fix:** past lessons before any code change — memlab `search_decisions` on the area, the matching `.claude/rules`
  from evolve, or the 10 newest fix plans' Root cause / Prevention; a `Lessons:` line in task 1's evidence.
- **check:** a free-text request after the paths (`/keystone:check <plan> <request>`), routed into the usual finding
  groups and marked `(from request)`; the run ends with `Plan refined: N added / M changed / K removed`.
- **verify:** a context-drift question when the diff makes `docs/architecture.md`, `CLAUDE.md` or `.claude/rules`
  stale, offering the owning command (architecture / setup / evolve); `Context drift:` line in the final report.

### Changed
- The I-15 leftovers test allows `TaskCreate` / `TaskUpdate` in implement only (TaskList / TaskGet stay out: the
  list is never read back as state).

## [0.9.8] — 2026-10-15

### Added
- **A menu at the end of every stage, as in AI Factory.** Every skill ends with an AskUserQuestion menu when more than
  one next step makes sense (recommended first, `Stop here` last), and the picked option is carried out in the same
  session; a step that needs `/clear`, a push or production becomes the `Next:` command instead.
- **verify:** `Fix directly here` and `Fix critical only` on FAIL (the fix skill's rules apply, then verify runs again);
  review / security / push on a plain PASS. **fix:** `verify critical`; a Yes/Skip menu for the extra regression test.
  **implement:** a menu at the end (verify in a clean session / now / continue) and when there is no plan.
- **Status colors** in chat reports: ✅ ⚠️ ❌ ⏸️ 🔄 ⏳ for rows and tasks, 🟢 🟡 🔴 ⚪ for verdicts and gates,
  🔴 🟠 🟡 🟢 for severity and risk (security, review, roadmap check, implement progress, fix summary).

### Fixed
- **check:** the validator's `Group:` field allowed four of the seven groups, and `goal-drift` was missing from the
  numbering order, so `intent-gap`, `rule-violation` and `goal-drift` replies could be read as malformed.

## [0.9.7] — 2026-10-15

### Changed
- **Verify ends with a choice, as AI Factory's verify does.** After a FAIL, PASS-UNPROVEN or PASS with release steps,
  verify opens an AskUserQuestion menu with the recommended option first, instead of a single `Next:` command. For
  PASS-UNPROVEN a `Prove now: <check>` option comes before accept; a read-only check runs in the same turn, and
  choosing accept is the accept confirmation.

### Fixed
- **Accept offered before a security check.** With open rows about RLS, grants, auth or permissions, accept is never
  the recommended option.
- **Security gate `n/a` on RLS changes.** A diff that changes RLS policies, grants, auth or permission checks is a
  security change even when the plan has no `Threats:` block; without a `/keystone:security` run the gate is
  `not proven`.

## [0.9.6] — 2026-10-15

### Fixed
- **verify → fix → verify loop.** The verifier's Rules gate reported a single `rule, file:line`, so each verify run
  surfaced one violation (a different one each time on the same code) and each cost another fix and verify round. The
  Rules gate now gives one `rule …` line per project MUST / MUST NOT rule with every violating `file:line`.
  `/keystone:fix verify` reads the FAIL `verify.md` and fixes every finding in one pass; a FAIL and a re-run of verify
  on unchanged code both point to it instead of another verify.
- **Plan not found after `/clear`.** A session that worked in another repository (after `cd`) wrote the plan there but
  gave `Next:` with a path relative to that repository; the fresh session starts in its own working directory and found
  nothing. Every skill now gives a path in the `Next:` command that opens from the session's working directory — the
  absolute path for a file outside it.

## [0.9.4] — 2026-10-13

### Fixed
- **Dollar amounts in skill text.** Claude Code reads `$<digit>` in a skill as an argument placeholder, so the cost
  references in `start` (`$3.9`, `$6`, `$30`) and the price lesson in `grill` (`$49`) were replaced by words of the
  user's request. Amounts are now written as `USD 3.9`; a test keeps `$<digit>` out of every skill.

## [0.9.3] — 2026-10-13

### Added
- **Goal substitution guard.** `intent.md` keeps the user's first request verbatim in `## Original goal` and a
  `Goal check:` line; narrowing or replacing the goal needs the user's confirmed words. `grill` asks how the job is done
  today, treats an agent limit (password, login, CAPTCHA) as a design problem rather than a reason to drop the goal, and
  re-asks decisions borrowed from earlier tasks. `check` reports `goal-drift`; `verify` starts with
  `Original goal: met | partially | not met`.
- **Release mode in the status line.** A `verified` plan with open `## Release` steps stays in view in
  `/keystone-status`, and the suggested next command is `/keystone:implement <plan>`.

### Fixed
- **File links that did not open.** Every skill writes its files inside the session's working directory (in a worktree,
  the worktree) and links them relative to it; a file outside gets an absolute path.
- **Release ticks.** Release mode commits the ticks before a push step so the push carries them, instead of asking for
  a separate push.

## [0.9.2] — 2026-10-13

### Fixed
- **Release gap.** A release step (merge into main, push, deploy, a production job) written as a plan task could never
  run: the push gate opens only on `Status: verified`, and `/keystone:implement` refused a verified plan. Now `plan`
  writes release steps into a separate `## Release` section (`R1`, `R2`, …), `verify` does not count them as open work
  and on PASS points to `/keystone:implement <plan>` in **release mode**, which runs only those steps — each merge,
  push or deploy after your explicit yes — and keeps the plan `verified`. See the new rows in
  [`docs/scenarios.md`](docs/scenarios.md).

## [0.9.1] — 2026-10-12

### Changed
- Every skill prints its final `Next:` command in a fenced code block, so the app shows a copy button on it; the
  command is never tagged as shell, which would offer to run it.

## [0.9.0] — 2026-10-12

### Added
- **`/keystone:pentest`** — confirms the findings of `/keystone:security` against your own running app (your targets
  only: localhost, `*.test`, or a staging URL you name as yours; production only on an explicit yes, observation-only).
  Passive checks by the OWASP ZAP baseline, then one safe request per finding to raise or lower it, with a PoC and
  `Refs:`. It never brute-forces, loads or bypasses protections. `security` and `verify` offer it.
- **`/keystone:optimize`** — makes code faster or simpler on measurement. `perf`: the same command 3+ times before and
  after, a change kept only if the numbers beat the noise, else reverted, tests green. `simplify`: dead code and
  duplication removed with tests green before and after and fewer lines. Installs nothing without a yes; never touches
  production. `review` hands it a performance finding.
- 25 skills in total; the user-flow image now shows the two new tools.

### Changed
- **`/keystone:security` (P1)** — a `Confidence` and `Entry point` on every finding; MEDIUM goes to a separate
  "Needs verification" list that does not move the gate, LOW is not reported, hardening without an exploit path is a
  suggestion, not a finding. A severity rubric (`references/SEVERITY.md`, criteria decide over examples) and a
  "Do Not Flag" list (`references/DO-NOT-FLAG.md`) keep ratings stable between runs. `Refs:` ids carry the edition year
  (`A05:2025`, `LLM01:2026`). A "what you build → LLM risks" table and a CI prompt-injection check were added.

## [0.8.2] — 2026-10-12

### Added
- **What to run next**: every skill ends its answer with `Next: <exact command with paths>` (or `Next: nothing now —
  waiting for <event>; then <command>`); `/keystone-status` prints the same `Next:` line; new page
  [`docs/scenarios.md`](docs/scenarios.md) (and `.ru`) — plan status → next command, and 14 everyday scenarios.
- `grill` run directly says its decisions are not saved yet and routes them to `/keystone:intent` or `/keystone:start`.

### Fixed
- `security` `audit.sh` (found by `/keystone:verify`): secret names matched case-insensitively (`BRAVE_API_KEY` in
  `.mcp.json`), `sk-` keys after a hyphen (`${VAR:-sk-…}`) and `sk-proj-` / `sk-svcacct-` keys with `_` or `-`,
  real npm vulnerabilities are no longer reported as UNASSESSED; an executable test runs the script on temp folders.

## [0.8.1] — 2026-10-12

### Fixed
- `check` finds a plan under `.ai-factory/plans/` (current branch first) in AI Factory projects; a grill decision
  list (`D1…`) in the plan stands in for a missing `intent.md`, with an advisory verdict; an approved plan is changed
  only after the user's answer.
- `start` keeps decisions already closed in a grill, production, secrets and other people's access at level L.
- Release note: Claude Code runs a plugin from a versioned cache — start a **new session** after
  `claude plugin update keystone@keystone`; an already open session may keep the older copy.

## [0.8.0] — 2026-10-12

### Added
- **Dokploy MCP** ([`@sattva/dokploy-mcp`](https://github.com/sattva2020/dokploy-mcp)): `setup` proposes it when the project deploys on Dokploy.
- **Next-command suggestion (mod)**: after a Keystone turn the prompt box offers the next command with the plan path; Tab takes it.
- **15 new skills**, 23 in total (see [`docs/skills.md`](docs/skills.md)):
  - project context: `setup`, `architecture`, `docs`;
  - checks and quality: `security`, `review`, `qa`, `qa-check`, `ask`;
  - build and ship: `dockerize`, `ci`;
  - lessons and knowledge: `roadmap`, `evolve`, `transfer`, `reference`, `distill`.
- **`review-validator` agent**: a read-only second opinion in a clean context for every `review` finding.
- **Native project context**: `CLAUDE.md`, `docs/architecture.md` and `.claude/rules/` are read first; the
  `.ai-factory/*` files are a fallback when they are absent.
- **`setup` and `AGENTS.md`**: with an `AGENTS.md` and no `CLAUDE.md`, the new `CLAUDE.md` imports it with `@AGENTS.md`
  instead of shutting it off.
- **Architecture and security gates in `verify`**: the grep checks from `docs/architecture.md` and the result of
  `Security gate`.
- **Research mode in `intent`**: on L, when the "how" is unclear, a `research.md` is written before the grill.
- **Rules proposals in `implement`**: up to three new rules for `.claude/rules/` at the end, written only after a "yes".
- **Roadmap link**: an intent may carry `Roadmap: M-n`; `verify` after PASS offers to mark the milestone.
- User-flow image with the tools rows, a skills reference ([`docs/skills.md`](docs/skills.md)) and a page on what was
  taken from AI Factory ([`docs/ai-factory.md`](docs/ai-factory.md)), both with Russian versions.

### Changed
- `security`: OWASP Top 10:2025 (new A03 Software Supply Chain Failures, A10 Mishandling of Exceptional Conditions), OWASP GenAI LLM Top 10 2026, new categories `agent` (MCP, hooks, permissions) and `supply-chain` (GitHub Actions, lockfiles); every finding carries `Refs:` (OWASP · CWE · ASVS 5.0 · ISO 27001:2022 A.8.x, see `references/MAPPING.md`); `audit.sh` detects provider keys and reports `UNASSESSED` instead of a silent pass.
- Reports and summaries render as Markdown (tables, bold labels, lists) instead of code blocks; the grill decision list is a `# | Decision | Answer` table.
- `docs`, `dockerize`, `ci`, `qa-check` and `reference` run on Sonnet.

### Fixed
- `setup` writes `CLAUDE.md` last and links only files that were written; it warns that Claude Code asks its own permission for `.claude/` and `.mcp.json`. `review` reads a digit-only abbreviated commit hash as a ref, not a PR number.
- AI Factory bugs that were not ported: a repeated setup overwrote existing files (now it only adds, after a "yes");
  `audit.sh` was called by a wrong path and its `((ISSUES++))` stopped the script under `set -e`; the `.git` grep filter
  dropped any path containing "git".

## [0.7.0] — 2026-10-12

### Added
- **Dokploy MCP** ([`@sattva/dokploy-mcp`](https://github.com/sattva2020/dokploy-mcp)): `setup` proposes it when the project deploys on Dokploy.
- **Next-command suggestion (mod)**: after a Keystone turn the prompt box offers the next command with the plan path; Tab takes it.
- **Mod** (TypeScript, `hooks/keystone.ts`): `/keystone-status` answered without a model call; a status line
  `Keystone · L · implementing · 13/14 · $9.60`; a cost meter that adds each turn's cost to the stage you ran and hands
  `implement` / `verify` the measured numbers for their `cost:` line. Tests: `claude plugin test .`.
- **Implementation notes**: an append-only `## Implementation notes` section in `plan.md` — `implement` writes one line
  per decision the plan did not spell out (what, why, evidence); `verify` lists unexplained deviations.
- **User flow** diagram mapped onto Anthropic's AI-native SDLC playbook (`assets/flow-*.svg`) and a stage-by-stage table in the README.

### Changed
- README: memlab is a separate plugin with its own install commands; the "See it in action" example now shows grill
  inside intent, `accept` as a full command and `check` run by `plan`.

### Removed
- The AI Factory adapter is no longer part of the public repository.

## [0.6.0]

Keystone is now a standalone Claude Code plugin.

### Added
- **Dokploy MCP** ([`@sattva/dokploy-mcp`](https://github.com/sattva2020/dokploy-mcp)): `setup` proposes it when the project deploys on Dokploy.
- **Next-command suggestion (mod)**: after a Keystone turn the prompt box offers the next command with the plan path; Tab takes it.
- Eight skills: `start`, `grill`, `intent`, `plan`, `check`, `implement`, `fix`, `verify`.
- Hook gates (`hooks/gate.mjs`): no code edits while the active plan is `draft`; no edits to committed tests during a
  fix; a Stop reminder while plan tasks are open; no `git push` / `gh pr create` before `/keystone:verify`.
  Off switch: `KEYSTONE_GATES=off`.
- `analyzer`, `validator` and `verifier` agents that run in clean contexts.
- `Done means:` in the plan header, with verifiable outcomes checked first by `verify`.
- A three-part summary ("Blocked on me / Changed / Found") and a "keep going / stop" rule for `implement`.
- `Repro:` for every `wrong` row and an `Unconfirmed` section in `verify.md`.
- Per-stage `effort: high` in skill frontmatter.
- Optional memlab MCP integration (`search_decisions`, `search_code`, `add_note`) when the server is present.

### Changed
- `security`: OWASP Top 10:2025 (new A03 Software Supply Chain Failures, A10 Mishandling of Exceptional Conditions), OWASP GenAI LLM Top 10 2026, new categories `agent` (MCP, hooks, permissions) and `supply-chain` (GitHub Actions, lockfiles); every finding carries `Refs:` (OWASP · CWE · ASVS 5.0 · ISO 27001:2022 A.8.x, see `references/MAPPING.md`); `audit.sh` detects provider keys and reports `UNASSESSED` instead of a silent pass.
- `plan`, `check`, `implement`, `fix` and `verify` are ported from AI Factory 2.19.0 (MIT) and reworked; see
  `THIRD_PARTY_NOTICES.md`.
- `verify` no longer edits intent or plan; `accept` refuses when either changed after `verify.md`.
- `fix` writes its plan to `paths.specs`; unverified tasks stay `[ ]` with `BLOCKED:`.
- `grill` requires a coverage table before the final summary.

## [0.5.0]

### Added
- **Dokploy MCP** ([`@sattva/dokploy-mcp`](https://github.com/sattva2020/dokploy-mcp)): `setup` proposes it when the project deploys on Dokploy.
- **Next-command suggestion (mod)**: after a Keystone turn the prompt box offers the next command with the plan path; Tab takes it.
- Claude Code plugin form of the extension, plus an AI Factory adapter (`adapters/ai-factory`).
- S / M / L levels that size the process to the change.

## [0.4.x]

### History
- Keystone began as the AI Factory extension `aif-ext-intent-chain`: the chain `intent → plan → implement → verify`
  injected into the AI Factory skills. `spec.md` was removed in 0.4.0 (the plan is the spec).
