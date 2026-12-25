<!-- original Sattva file (MIT) -->

# Sattva verify — one full run per task

Read by `/sattva:verify` in Step 0 when the plan's `Settings:` line has `full run — once`. With it a task gets one full run of
the tests: in verify, on the code with a fresh `main` merged in, after the judge has no findings left. implement and fix
run only the tests of the touched files.

## When it applies

Nothing here applies, and verify goes by `SKILL.md` as before, when one of these holds:
- `Settings:` has no `full run — once` (an older plan, or a project rule that asks for more runs);
- `package.json` has a `test:fast` script;
- `tests — no`.

The script decides by the same three signs: `test: … → later (full run — once: after the judge)` in Step 1 means it applies.

The key may name the command in parts, each in backticks as `<folder>: <command>`:
`` full run — once (`backend: npm test`; `frontend: npm test`) ``, the root is `` `.: make test` ``. The script runs the parts one
after another, each in its folder: one full run, one record. Green = every part is green. A part that did not finish, could not
be read or did not run → `more: <folder>: not finished` in the record, and the run is not green. A part
that cannot be read → `full run: … → not run (unreadable part: <text>)`: the plan's `Settings:` line has to be corrected.

**A project rule sets the full run at another moment** (before the merge by a human, in CI only, …) → obey the rule, do not make
the run here: `full run: not run (project rule: <file:line>)`, the verdict is never above PASS-UNPROVEN.

## A fresh `main` in the branch

Twice: before Step 1, and again right before the full run. From the repository root, a command of its own:
`node ${CLAUDE_SKILL_DIR}/scripts/main-in.mjs <plan path>`. Exit 0 → go on, 3 → stop, 1 → a git error: stop and show its text.
It prints one line; copy it into `## Checks`:

| Answer | What you do |
|---|---|
| `main: in the branch (<ref> <sha7>)` | go on |
| `main: merged <sha7> — <n> files; overlap: <files of the task> \| none` | go on: the build and the touched tests now run on the merged code |
| the same with `; packages: <files>` (another lock file, dependencies or Prisma schema came in) | before Step 1: stop, no verdict, `Next:` is the install command of the project. Before the full run: `full run: not run (main changed the packages: <files>)`, never above PASS-UNPROVEN, the same `Next:` |
| `main: conflict — <files>` | the merge is already undone: stop and name the files; no verdict. `Next:` — the human or `/sattva:implement` merges `main` and resolves them |
| `main: not merged — uncommitted changes: <files>` | stop: commit them first |
| `main: not merged — <git's reason>` | the merge is already undone: stop and show the reason |
| `main: none` / `main: on main itself` | go on |

On `main` itself, and in a branch that is already inside it, the code before the task is the base of the plan: a red test is proven there,
never on the commit the task itself stands on.

A stop before Step 1 writes no `verify.md`. `conflict` or `not merged` before the full run: the judge has already answered, so
keep its report, write `full run: not run (<the main: line>)`, never above PASS-UNPROVEN. Never resolve a conflict, stash or
install anything yourself. The uncommitted `verify.md` and `plan.md` of this task do not stop the script.

## Step 1 and the touched tests

Step 1 makes no full run. It prints:

```text
test: npm test → later (full run — once: after the judge)
touched: 3 test files → pass | fail | not run — `a`, `b`; red before: `c`
no tests found for: `src/x.js` | none
full runs of this task: 0
```

`later` is not `not run`: in strict mode too it is neither a defect nor proof, and the full run settles it.
`no tests found for:` goes into the final report as it is: only the full run can catch a mistake there.

- `touched: none` — the touched files have no tests: go on.
- `touched: … → pass` — go on.
- `touched: … → fail`, `verifier: not called — touched tests failed` → `LOOP.md` § Build or tests failed.
- `verifier: not called — touched tests not run` → no verdict, no `verify.md`. Run the missing files and then Step 1 again:
  `node ${CLAUDE_SKILL_DIR}/scripts/in-turn.mjs collect.mjs <plan path> --touched [--in <subfolder>] -- <the project's test command with these files named>`
  (like Step 1: foreground, `timeout: 600000`, `still running:` → again). Name only files of the list; several commands
  (backend, frontend) add up. `→ not run (<folder> holds <m> test files, the list has <n> — name the files)` is a refusal, not an
  attempt: name the files.
- Run the named files whole, with the project's test runner: no filter by test name, no part of a file. A green `touched:` only lets the judge
  start; it never makes a PASS. The runner found no tests in the named files → `not run (the runner found no tests in the named files)`, recorded: they wait for the full run.
- `cannot be run separately, they wait for the full run: <files>` — no runner takes these by their path (Rust, Java, C#, `python -m unittest`,
  a `conftest.py`, a helper of the tests). Do not try them: the verifier is called, the rows on them get `not proven — waits for the full run`,
  the line goes into the final report, and the full run catches a mistake there. Tests with a runner of their own (`npm run e2e`) → name them with
  that script, not with another runner.
- `touched: … → not run (<reason>)` after a recorded attempt (no tool, a timeout, a busy queue, a live service needed) → the
  verifier is called; the rows on those tests get `not proven — waits for the full run`, and a green full run proves them.

## After the judge

`verify.md` is written in Step 3 as always. Then:

1. A finding is open (the verdict would be FAIL) → no full run: `full run: not made — open findings` in `## Checks`, verdict FAIL,
   `Next:` as always.
2. Otherwise `main-in.mjs` once more:
   - `merged` with `overlap: none` → the full run at once;
   - `overlap:` names files → send the verifier only the rows with these files, put its lines in place of the old ones in
     `## Report` and count again; a new finding → item 1; otherwise the full run;
   - `overlap:` together with `packages:` → first the verifier on those rows, then the stop of the table, and only then the
     commit of `verify.md`. Rows nobody looked at are written `not proven — merged main not judged`.
3. The full run: `node ${CLAUDE_SKILL_DIR}/scripts/in-turn.mjs collect.mjs <plan path> [base ref] --tests` (like Step 1: foreground,
   `timeout: 600000`, `still running:` → again). It may count a run that is already recorded for this code, then nothing is run.

Copy its `full run: …` line, with `counted:`, `cap:` and `test log:` when there are any, into `## Checks`, and bring
`full runs of this task: <n>` there up to date.

| Outcome | `## Report` | `## Verdict` |
|---|---|---|
| `full run: … → pass`, also `pass (counted: …)` and `pass (run anew: …)` | every `not proven — waits for the full run` becomes `ok — full run: <the line> (full run)`; count the rows and `Sattva Chain` again | by Step 4 |
| `full run: … → fail` | unchanged: the judge's report stays, the waiting rows stay | first `LOOP.md` § The cause is not this change, with `--tests` in place of the Step 1 command; not proven → `FAIL — full run failed` (history key `check: full run failed`), `Next: /sattva:fix verify` |
| `full run: … → pass (not recorded: …)` | the waiting rows stay | never above PASS-UNPROVEN: the line names what is not in git or changed meanwhile; `Next:` commits or removes it, then `/sattva:verify <plan>` |
| `full run: … → unproven (…)` | the waiting rows stay | never above PASS-UNPROVEN; this is a legitimate end, not a loop: `Next:` names the red tests that are red in `main` (or why the run did not start) and the two choices of the human — merge as it is on his own responsibility, or fix `main` first; the agent does not start verify again by itself |
| `full run: … → not run (…)` | the waiting rows stay | never above PASS-UNPROVEN; `Next:` lifts the cause, then `/sattva:verify <plan>` |

**After a red full run.** Fix first (`/sattva:fix verify`), then `--touched` on the tests that were red and those of the touched files, and only when they
are green one new full run. PASS comes only from a full run that is green on the code of now: a green `--touched` never finishes a red one, and a PASS is never
put together from two runs. Nothing changed since the red run → `--tests` really runs again; green this time → `pass (run anew: an earlier
full run on this code was red)`. Copy that line into `## Verdict` and into the final report: the test may fail only now and then, name it there.

**The final report** gets one more line after `Status:`: `Full run: <the full run: line> · <n> in this task`.

## Only the full run is left

`verifier: not called — only the full run is left`: no file of this task changed since the last judged run (`main` may have been
merged in), and all that keeps it from PASS is the full run, whatever the reason it is missing: no `full run:` line, `fail`,
`unproven`, `not run` or `pass (not recorded: …)`. No verifier. While the full run is owed, Step 1 never answers `nothing to judge`:
a rule file or a file of this task brought by the merge calls the judge as usual, and the full run comes after it. Do items 2 and 3 above at once on the `verify.md` that is there: change the waiting rows by the
outcome, bring `## Checks` and `## Verdict` up to date and commit as in Step 5. Never answer it with `/sattva:fix verify` or
`accept`.

## After the merge

The full run is not made again on the same code. In the folder of `main`, from its root:
`node <this skill>/scripts/in-turn.mjs collect.mjs <plan path> --tests` → `full run: … → pass (counted: full run of <sha7>, <date> — same code)`:
name in the report which run was counted. `main` changed in between → the same command makes one more full run on the
merged code. The record is shared by all worktrees of the repository (`CHECKS.md` § One full run). Only files in git are compared: a run that was green
thanks to an untracked data file (`.json`, `.snap`) is counted here too, so commit such files before the full run. On PASS say this command
next to `Next:` whenever the next step is the merge.
