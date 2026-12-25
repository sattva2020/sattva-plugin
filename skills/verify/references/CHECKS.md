<!-- derived from ai-factory@2.19.0 skills/aif-verify/SKILL.md (MIT); see THIRD_PARTY_NOTICES.md -->

# Sattva verify — build / test / lint / imports

These tables are implemented by `scripts/collect.mjs`: the verify skill runs it once and passes its lines to the
verifier; during a run the skill reads only "Limits" and "Variables". Change a table here and in the script together. Never install
dependencies. A tool that is missing, or a command that cannot run here, is recorded as `not run (<reason>)`, never as a pass.

## Build & compile check

Detect the build system and verify the project compiles:

| Detection | Command |
|-----------|---------|
| `go.mod` | `go build ./...` |
| `tsconfig.json` | `npx tsc --noEmit` |
| `package.json` with `build` script | `npm run build` (or pnpm/yarn/bun) |
| `pyproject.toml` | `python -m py_compile` on changed files |
| `Cargo.toml` | `cargo check` |
| `composer.json` | `composer validate` |

If build fails → report errors with file:line references.

## Test check

If the project has tests and they were part of the plan (plan header `tests — yes`):

| Detection | Command |
|-----------|---------|
| `package.json` with a `test:fast` script | `npm run test:fast` — the line reads `test: npm run test:fast (fast set) → …`; the full `npm test` stays the gate before a merge. When the output has a `sattva tests:` line, it is appended to the `test:` line after ` — `, and collect keeps no record of its own for that check. |
| `jest.config.*` or `vitest` | `npm test` |
| `pytest` | `pytest` |
| `go test` | `go test ./...` |
| `phpunit.xml*` | `./vendor/bin/phpunit` |
| `Cargo.toml` | `cargo test` |

If tests fail → report which tests failed and whether they relate to the implemented tasks.

If no tests exist or the plan header says `tests — no` → note it but don't fail; the rows then rest on static
inspection plus the plan's runnable/manual evidence (presence only, so `not proven` for behaviour).

## Lint check

If linters are configured:

| Detection | Command |
|-----------|---------|
| `eslint.config.*` / `.eslintrc*` | `npx eslint [changed files]` |
| `.golangci.yml` | `golangci-lint run ./...` |
| `ruff` in pyproject.toml | `ruff check [changed files]` |
| `.php-cs-fixer*` | `./vendor/bin/php-cs-fixer fix --dry-run --diff` |

Only lint the changed files to keep output focused.

## Import & dependency check

- Verify no unused imports were left behind
- Check that new dependencies mentioned in tasks were actually added (`package.json`, `go.mod`, `requirements.txt`, `composer.json`)
- Check for missing dependencies (imports that reference packages not in dependency files)

## Output handed to the verifier

One line per check: `build: <command> → pass | pass (reused: …) | fail (<first error file:line>) | not run (<reason>, a timeout too)`, likewise `test`
(also `unproven (…)`, below), `lint`, `imports`. Keep the last ~20 lines of any failing output. Changed files in the
command and each output line are in backticks (`verify.md` copies these lines; Prettier mangles a bare `__tests__`).

One test run per machine: a `test` command first takes the lock of `scripts/test-lock.mjs` (the file `~/.sattva-test.lock` holds only `pid` and `since`). While another run holds it, collect waits, at most `SATTVA_TEST_WAIT_MS` (default 30 min), then the line is `test: <cmd> → not run (busy — pid <N>, since <ISO>)`, which is never a pass and never a failure. A dead owner or one older than 2 hours is taken over. `SATTVA_TEST_LOCK_FILE` names another lock file (for tests). Inside `node --test` collect takes no lock.

A second command the plan names (a task's `check:`, `Done means:`) is written by the model as `second: <cmd> → pass | fail` under `## Checks`; a `fail` is a test failure (`LOOP.md`, history key `check: test failed`).

`collect.mjs <plan> [base ref] --base` prints one line `base: <full sha> — <rule>` and runs no check: `/sattva:security` audits `git diff` from that sha.

With `--tests` (`collect.mjs <plan> [base ref] --tests`) the script runs and prints the checks only (`env:`, build, test, lint, `test log:`) and records them: implement and fix make their full run this way, so verify counts it.

**One full run** (`full run — once` in `Settings:`, `FULL-RUN.md`; not with `test:fast` or `tests — no`). Step 1 then runs build and lint and prints, in place of a test run:

- `test: <cmd> → later (full run — once: after the judge)` — neither a pass nor `not run`;
- `` touched: <n> test files → pass | fail | not run — `<file>`, …; red before: `<file>` `` or `touched: none` — the tests of the files this task touched: changed test files, tests that import a changed file, tests of the same name next to it or in a test folder, for Go the `*_test.go` of the same folder, and the test files that were red in the last full run of this task. For each file the latest record on this code that named it counts: one red → `fail`, all green → `pass`, otherwise `not run` with the missing files;
- `` no tests found for: `<file>` | none `` — the list is an approximation; what it misses the full run catches;
- `full runs of this task: <n>`.

`collect.mjs <plan> --touched [--in <subfolder>] -- <command>` runs the touched tests and records the result by the same rules as below (by content; a change of code ends it). The script makes the list, you give the command. Every test named must be on the list, and a folder named must hold no test outside it (a runner that takes packages, Go, is the exception); naming a part of the list is allowed. Otherwise nothing runs: `touched: … → not run (<folder> holds <m> test files, the list has <n> — name the files)`, which is not an attempt and is not recorded. A test no runner takes by its path (Rust, Java, C#, `python -m unittest`, a `conftest.py`, a test helper) is not asked for: `cannot be run separately, they wait for the full run: <files>`; the verifier is called. The lock, the placeholders and the limits are those of the full run.

With the key `--tests` prints `full run: <cmd> → pass | fail | unproven (…) | not run (…)` in place of `test: …`. Its record is one per task in the common git folder, `<git common dir>/sattva-full/<task folder>.json`, so every worktree of this repository sees it:
- `pass (counted: full run of <sha7>, <date> — same code)` — nothing was run: the same tracked files (the task folder and docs/**/*.md aside), the same node version, the same variables, not older than 7 days. `.env` files are not compared between folders. An untracked source file → the run is neither recorded nor counted, the line names the file; an untracked data file is not noticed;
- `pass (run anew: an earlier full run on this code was red)` — a red run stands for nothing and is never finished by a green `--touched`: the tests really ran again, whole, and the line says that they were red before on the same code.

The history keys: `touched: … → fail` → `check: test failed`; `full run: … → fail` in `## Checks` of a judged run → `check: full run failed`.

**The whole output.** `test log:` names the two files (stdout, stderr) with everything the run of the `test:` line printed; they stay in the git folder of this worktree until the next run. Counts, the text of an error, the parts of a suite: read them there. Never run tests again to see what they printed.

**A run that counts.** `pass (reused: …)` with `counted: run of <sha7>, <date>` under it is a pass recorded earlier by this script — in implement, fix or verify, before or after the commit — in this worktree (with `full run — once` a full run counts from any worktree of this repository: `FULL-RUN.md`), on the same content (only this task's folder or docs/**/*.md may differ), with the same node version and the same variables (set or not, for every variable the repository names; for a switch its value too), not older than 7 days. Untracked data files the checks write (reports, dumps) are not a change as long as they stay as the run left them; `left by the checks, not counted as code: …` names them — a file there that you made yourself → `git add` it and run the Step 1 command again. New source files are always a change. Nothing else counts: not a run the agent made with a command of its own, not one of another checkout (the same exception), not anyone's word. A `sattva tests:` tail is the test runner's own record of its own files and is valid from any worktree of this repository.

**`unproven`.** `test: <cmd> → unproven (<n> red tests, all red in base <sha7> with the same error; cause: …)`, then `cap: PASS-UNPROVEN — …`: the run is red, and `red-in-base.mjs` proved on the base commit that this task did not break it (`LOOP.md`). The verifier is called; the verdict is never above PASS-UNPROVEN. `red before this task: …` lists the tests.

**Edited while the checks ran.** `in-turn.mjs` gives a result only for the code it was made on: a file changed meanwhile → it starts the run again by itself, once. Changed during the second run too → `cap: PASS-UNPROVEN — files changed while the checks ran: …`: stop editing, or take the file the tests rewrite out of git, and run the Step 1 command again.

## Variables

`env:` before the checks: `nothing missing`, or `placeholders for <names> (not set here; …)` — variables the code says it cannot do without (a required key of a zod / Joi schema, a "missing … env" message, `process.env.X!`, `os.environ["X"]`) that this machine does not have. The test run gets an obvious placeholder for each; one that fitted a green run is remembered on this machine for every worktree. No placeholder for a variable that is set, next to a `.env` file, or one that switches a live test on. `.env` files are found by name and never read; only names get into `verify.md`.

After a red run `env: the output names unset variables: <names>` → `node ${CLAUDE_SKILL_DIR}/scripts/env-stubs.mjs set NAME=<placeholder of the form the error asks for>` (never a real value: the script refuses it), then the Step 1 command once more. A placeholder that harms (it starts something that needs the real service) → `env-stubs.mjs off NAME`. `env-stubs.mjs list` shows the state.

## Limits

Each check runs through `scripts/run-tree.mjs`: at the limit the whole process tree of the check ends (by its PID), so the test lock is never released while a test run lives; a check killed by a signal, one that could not start and output over `SATTVA_CHECK_MAX_OUTPUT_MB` (default 256) keep their own `not run (…)` reason.

A check is ended only when it hangs: no new output for 10 min (`SATTVA_CHECK_IDLE_MS`) or 60 min in total (`SATTVA_CHECK_TIMEOUT_MS`). Both count from the start of the run itself, not from the start of the wait for the lock; the wait for another test run has its own limit (`SATTVA_TEST_WAIT_MS`, 30 min). The line is then `not run (no output for 600 s — raise …)` or `not run (timeout after 3600 s — raise …)`, not a failure, and under it `got to: <s> s, <n> lines of output; last: …`.

Such a run is not repeated as it is: it would hang again. The test commands the plan names (`Done means:`, a task's `check:`) run as second commands: they prove their own rows, the `test:` line stays `not run`. Raise a limit only for a suite known to be silent or long by nature. `not run (nobody waited for this run)`: the run was left for 20 min and ended itself → the Step 1 command again.

## Between runs (lines after the checks)

The last committed `verify.md` of the task folder that judged its rows is the past run (a run stopped on a failed
build or test judged nothing and is skipped). Lines for the verifier:

- `verifier: not called — <build | test | build, test> failed` — the first `build:` or `test:` line is `→ fail`: the
  run stops here; no `delta:` / `judge:` lines, only the marker, `sweep:` and `history:` follow. `not
  run` (a timeout too) and a failing lint do not stop it.
- With `full run — once`: `verifier: not called — touched tests failed` — the same stop; `verifier: not called — touched tests not run` — a
  touched test file has no recorded attempt on this code: not a verdict and not a run (`FULL-RUN.md`); `verifier: not called — only
  the full run is left` — no file of this task changed since the last judged run (`main` may have been merged in, if it brought no rule
  file and no file of this task), nothing to judge but rows `waits for the full run`, no open
  finding but `check: full run failed`, and that run was not PASS for want of a green full run, whatever the reason: no `full run:`
  line, or its last one is `fail`, `unproven`, `not run` or `pass (not recorded: …)`. While that green full run is owed, `nothing to
  judge` is never printed: a rule file or a task file from the merge calls the judge as usual, and the full run comes after it.
- `verifier: not called — ceiling: <f> judged FAIL runs, last <sha7>; open: <k>` (I-7) — 3 or more judged FAIL runs
  (a stop run and an accept / decide commit are not runs), the last judged run is a FAIL with `<k>` open findings (not
  accepted; a `Settings: violated` / `Architecture gate: fail` / `Security gate: fail` counts one each), no `--full`, and
  since that run no task, Reconciliation row, `Done means:`, `I-n` or plan header line changed. Then the marker,
  `edited: none`, `late watch: none` and the record lines follow. A plan edit lifts it for one run.
  A FAIL whose only open finding is `check: full run failed` is not one of the `<f>` runs, and when it is the last judged run the
  ceiling is not reached.
- `verifier: not called — stall: <f> judged FAIL runs, not converging, last <sha7>; open: <k>` (verify-loop-stall I-1, I-8) — no ceiling; 2 or more judged FAIL runs counted as for the ceiling; the last run of the history is that judged FAIL with `<k>` open findings; the trend of the last two runs is `not converging` (the `trend:` line of `--history`); that run has no `cause:` line and the two runs are not the rules-menu pair; no `--full`; no plan edit since. Then the marker, `edited: none`, `late watch: none` and the record lines follow, as at the ceiling (`LOOP.md` § Not converging).
- `verifier: not called — nothing to judge since <sha7>; waiting for you: <ids | none>` (I-5) — `judge:` is empty and
  `0 files changed`, and no green full run is owed (above): the usual delta lines follow, so the `carried:` lines are still there.
- `open findings: <keys> | none` — only with the `nothing to judge` stop: the last judged run's findings that are not plan rows
  (`Unrequested: …`, `Decision: …`, `rule …`, `silent <file:line> <case>`, its own `review …`) and its `Settings: violated` /
  `Architecture gate: fail` / `Security gate: fail` anywhere in its text, `## Sweep` included — each once.
- `delta: full — <reason>` — every row is judged. Reasons, in this order: `first verify`, `--full`, `history rewritten`
  (a commit listed under `commits:` of the past run is no longer an ancestor of HEAD), `base moved`, `plan header
  changed` (the `Level:`, `Settings:` or `Authority:` line differs; `Status:` does not count). The base is found on the
  first-parent line, so merging main into the task branch neither moves it nor makes a full run. The plan's and
  `verify.md`'s history follows a move of the task folder (`git log --follow`): the base and the past runs stay what
  they were before the move.
- `delta: since <sha7> — <k> files changed since the last verify[; <m> more came in by merge (not counted)]` — only
  rows in `judge:` and plan rows not carried. `<k>` counts every file but `verify.md`, the plan and intent included, so
  `0` means nothing changed. A rename counts as old path + new path, except the move of the task folder itself
  (its old paths are dropped here and in `files:`); an untracked file older than the last verify commit
  is not counted (still carried as changed). `<m>`: files that only a merge commit on the first-parent line brought
  (main into the task branch) — not this task's change and not in the rules scope, but a row whose evidence names one
  is judged again.
  With `full run — once` a base that moved only because `main` was merged into the branch does not make a full run either.
- Plan and intent edits since the past run send to judge only what they touched: a rewritten or new task `N.` (with
  its indented sub-items) → `Task N`; a Reconciliation data row whose text differs at the same number → `Row n` (a row
  deleted in the middle shifts the rest, which are judged); a changed `Done means:` line → every past `Done means …`
  row; a changed or new `I-n` line of the intent (an `E-n` line of `## Acceptance examples` → `E-n`, the same way) → `I-n` and every task / row whose `Source` names it as its own (a
  `Source` segment `<path> — I-3` cites another file's intent and does not count). Ticks, `Status:`, `BLOCKED:` tails,
  `Coverage:`, `## Implementation notes`, `## Release` and `## Debt` are never edits; other plan text (Design, Risks,
  Commit Plan) and intent text (Problem, Decisions log) judge nothing.
- `judge: <ids> | none` — past rows to judge again: not `ok`, or their evidence names a changed file (path or a suffix
  at `/` or `.`), or a `Task <n>` whose `files:` changed (a path, a folder above the file, its short name, or a glob such as `skills/*/SKILL.md`, `old/**`), or
  test-backed evidence while build / test is `not run` or `unproven`, or evidence that cites a row already in `judge:` (`see Row 13`),
  or a plan / intent edit above, or (I-13) an `ok` row whose evidence or `Task` `files:` names a task file of a past
  `wrong` row (a file its evidence names or its Task owns), even if that file did not change.
- `left the plan: <ids> | none` — a struck intent line (`~~I-n …~~`) or a struck example (`~~E-n …~~`) and every Reconciliation row whose own `I-n` are
  all struck: never judged, carried or printed. Worked out from the current intent and plan on every run, the first too.
- `rules scope: all task files[ — rule files changed: <list>] | files changed since <sha7> + files on the last run's
  failing rule lines: <files> | none`.
- `silence scope: all task files | files changed since <sha7> + files on the last run's open silent lines: <files | none> | n/a — level S`
  — where the verifier asks what the plan is silent about. The whole code once: on the first verify, after runs whose reports
  have no `Silence <topic>:` line, and on `--full`, `history rewritten`, `base moved`. A changed plan header does not widen it. The files are those of
  every place on a `silent … — critical` line before its `Repro:`; an accepted line adds none.
- `release refs: <Row n (I-n) → R<k> open | done | no step | no check; …> | none` — every `proved by R<k>` in a
  Reconciliation evidence cell (`Row <n>` counts the table's data rows from 1) against step `R<k>` of `## Release`:
  `open` = unticked with a `check:`, `done` = ticked, `no step` = no such step, `no check` = the step has no `check:`.
- `carried ids: <ids> | none` — carried `ok` rows and carried `BLOCKED` rows.

Then `--- record only (not for the verifier) ---`, and under it, for the record only:

- `security: previous <Security gate line> in verify <sha7>; changed since: none | <k> files: <first 10>` — the last `Security gate: pass | warn | fail` line of an earlier judged run (its Checks, Report or Sweep) and the files changed since that run (the task folder and its former paths not counted). Facts only; whether the old audit still counts is `GATES.md` § Security gate. No earlier audit → no such line.

- `edited: <id> (task text | row text | Done means line | intent line | cites I-n), … | none` — what plan / intent
  edits sent to judge.
- `late watch: <ids> | none` — past `ok` rows (`## Report` or `## Carried`) whose files did not change, not sent by an
  edit, that are judged again all the same (full run, I-13, a `see Row n` chain). `none` on the first verify.
- `carried: <id> — ok — carried from verify <sha7> — <evidence>` — the sha and evidence of the run that judged the row.
- `carried: <id> — BLOCKED — waiting for you since verify <sha7> — <evidence>` (I-5) — a past `BLOCKED` row (from
  `## Report` or `## Carried`) whose evidence cell (a row edit), the ` BLOCKED: …` tail of its task line and its files are
  unchanged, under the same rules as an `ok` row; it counts as `BLOCKED` in the verdict. `not proven` is never carried.
- `carried: <id> — advisory | accepted — carried from verify <sha7> — <evidence>` (Design §10) — a past `wrong` /
  `missing` row parked by `Late: <id> (advisory)` or by an `Accepted finding by …: <id>` after that run: carried while
  its files, its plan text and the rows it cites are unchanged (the wrong-neighbour and not-run rules do not apply);
  not a finding. `accepted findings:` lists an accepted row id only while it is carried so.
- ``accepted violations: rule `<source>` — `<file:line>`; …; rule … | none`` — every `Accepted violation by …` line of every
  commit of `verify.md`. Each covers its rule in that file at any line (`ACCEPT.md`). Not printed on a stop run.
- `accepted findings: <key>; <key> | none` (I-7) — the keys of every `Accepted finding by <name> <date>: <key>` line
  (Decide at the ceiling, `ACCEPT.md`): a row id, `rule <source> <file:line>`, `silent <file:line> <case>`, `Unrequested: …`, `Decision: …`,
  `review <file:line>`. They are not findings.
- `carried silent: <the silent line>` — under the record-only marker: an open critical line of the last run whose places did not change since; the verifier never gets it (`JUDGE.md`, Plan silence).
- `late rule: on — <first PASS in <sha7> | no PASS yet> | off — --full` (I-3, I-4) — `on` in every run but `--full`:
  a late row the verifier gives `Impact: non-critical` then goes to `Late: <id> (advisory)` (`LOOP.md`).
- `waiting: <ids> | none` — the carried `BLOCKED` rows.
- `sweep: due — <first verify | --full | not done yet (<first line of the last ## Sweep | no record>) | tasks added
  since <sha7>: Task 7 — files: <a, b>> | done in <sha7> | n/a — <level M | runs before the sweep>` (I-1, I-6, I-12) — not
  `Level: L` → `n/a`; a plan whose earliest run has neither `## Sweep` nor a `sweep:` line → `n/a — runs before the sweep`;
  done = a run whose `## Sweep` starts with `Sweep: done`; tasks added = task numbers missing from the plan of that run.
- `history: <n> runs · FAIL <f>` and `run <i> · <date> · <verdict> · open <o> · new <n> · closed <c> · cycle cost
  <$x.xx | n/a>[ · late <l>]` — findings are `wrong` / `missing` ids, each `file:line` of a failing `rule` line (only
  the places before ` — sites to cover:` / ` — Class:`; an accepted place is not one), each `silent … — critical` line (key `silent <file:line> <case>`, one for each file listed before `Repro:`, with its first place there; `n/a` without a `Case:`), `Decision:` and `Unrequested:`
  lines, open `review <n> — critical` lines of `## Sweep` (key `review <file:line>`); `Advisory:` and `Minor:`, ids on
  `Late: … (advisory)` and accepted keys are not findings. A stop run (`## Report` = `not judged — …`) has a `check: <kind>
  failed` key per failed `build:` / `test:` line plus every finding of the run before it. `late <l>` = ids of the run's
  `late watch:` it gave `wrong` / `missing`, shown only when `l > 0`. `Accepted unproven by` / `Accepted finding by` /
  `Accepted violation by` lines are not a run.
- `ceiling: reached — <f> judged FAIL runs` — `--history` only (this run committed), from the third judged FAIL run
  under the rule of the `ceiling` stop line above; checked first and replaces `rules menu:`; a FAIL now gets the ceiling
  menu of `LOOP.md`. Step 1 `history:` prints no menu line.
- `stall: reached — <f> judged FAIL runs, not converging` — `--history` only (this run committed), under the rule of the `stall` stop line above; printed only without `ceiling:`, `rules menu:` and `cause:`, before `trend:`; a FAIL now gets the menu of `LOOP.md` § Not converging.
- `rules menu: on this FAIL` — `--history` only: the last two runs are FAIL with only unaccepted `rule` findings (no
  `wrong` / `missing` / `silent … — critical` / `Decision:` / `Unrequested:` / `check:`, no `Settings: violated`, `Architecture gate: fail`,
  `Security gate: fail`); printed before `trend:`.

`cost: verify+fix $x.xx | n/a` is not printed by the script: verify adds it to `## Checks` from the mod's cost line.
