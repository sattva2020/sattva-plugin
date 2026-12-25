<!-- original Sattva file (MIT) -->

# Sattva verify — the verify → fix loop

Read by `/sattva:verify` when the last verdict was FAIL and nothing changed since, when Step 1 printed
`verifier: not called` (failed checks, `ceiling: …`, `stall: …`, `nothing to judge …`), when a `late watch:` id came back `wrong` /
`missing`, and on every FAIL for the menus below.

## Build or tests failed — `verifier: not called`

Step 1 printed `verifier: not called — <build | test | build, test> failed` → do not call the verifier: nothing is
judged on code that does not build or pass its tests. Only `test` failed → first **The cause is not this change** below.
Write `verify.md` in the Step 5 layout: `## Checks` = the Step-1
lines and `cost:`; `## Carried` = `none`; `## Report` = `not judged — <build | test> failed (verifier not called)`;
`## Verdict` = `FAIL — <build | test> failed`, `Late: none`. Commit it alone (`docs(verify): <slug>`). The final
report names the failed check with the tail of its output from `## Checks`; `Next: /sattva:fix verify` — the failed
check is its finding. No menu: no ceiling, no rules menu. A second command (`second: <cmd> → fail`) is a test failure: do not call the verifier; the run is a stop run like any failed `test:` (its history key is `check: test failed`). A `not run` check (a timeout too, `busy` too) and a failing lint never lead
here: the verifier is called as usual. For the history this run is a FAIL whose findings are `check: <kind> failed`
plus every finding of the run before it; the next run's delta counts from the last run that was judged.

With `full run — once` (`FULL-RUN.md`): `verifier: not called — touched tests failed` is this same stop, as for `test` —
`## Report` = `not judged — touched tests failed (verifier not called)`, `## Verdict` = `FAIL — touched tests failed`, the history key
`check: test failed`, `Sweep: not run`, first **The cause is not this change**. `verifier: not called — touched tests not run` is no
verdict: do not write `verify.md`, run `--touched` with the named files and Step 1 again. An attempt that was recorded and failed to run
(`touched: … → not run (<reason>)`) is an ordinary `not run`: the verifier is called.

**The cause is not this change.** Only a script proves it, never your reading of the output. Before writing `verify.md`,
in this order:
1. `env: the output names unset variables: <names>` → a placeholder for each (`CHECKS.md` § Variables) and the Step 1
   command once more. One such repeat, not more.
2. Still red → take the files of the red tests from `test log:` and run only them on the code before the task:
   `node ${CLAUDE_SKILL_DIR}/scripts/in-turn.mjs red-in-base.mjs <plan> -- <the project's test command for these files>`
   (like Step 1: foreground, `timeout: 600000`, `still running:` → again). Tests that run in a package folder:
   `--in <folder>` before `--`; Step 1 got a base ref → `--base <ref>` too. A red test in a file this task changed is
   refused without a run, and so is a task that changes the installed packages, a command with the path of the project in it
   (give relative paths), and a run that is red for more than the tests that can be read (types, coverage, another runner).
   - `red in base <sha7>: <n> of <n> red tests — same test, same error` → the Step 1 command again: it runs nothing, the
     line is `→ unproven`, `cap: PASS-UNPROVEN` follows and the verifier is called as usual. The final report names the
     red tests and the cause.
   - `not proven: …` → the run stays a FAIL stop, the verifier is not called, `Next: /sattva:fix verify`.
3. The full command is a chain (`a && b`): the parts after the red one did not run. Say so in the report.

With `full run — once` the same three points serve `touched: … → fail`, and after the judge `full run: … → fail`; for the full run the command
to repeat is `collect.mjs <plan> --tests`, not the one of Step 1. `main` was merged into the branch → the script runs the red tests on the merged
commit of `main`. A full run in parts is proved part by part, `--in <folder>` picks the part: `→ unproven` comes only when every red
part is proved. `not proven: …` after the judge → `FAIL — full run failed`, the `## Report` of the judge stays.

A hand-written `cause: red in base` or `cause: environment` line proves nothing and lifts nothing. When the output shows
missing dependencies, a tool or a network error, `cause: environment — <output line>` under the failed check only tells
the human what to repair (no installing): still a FAIL stop, `Next:` is that repair. A failed build and a plan's second
command have no such proof: FAIL.

## Late findings

A row in Step 1's `late watch:` was `ok` in the last run and its files have not changed since, yet it is judged again
(full run, a file of a past `wrong` row, a `see Row n` chain). If the report now gives it `wrong` or `missing`, it is a
late finding; its id goes on the `Late:` line of `## Verdict` (`Late: none` otherwise):
- `late rule: on` (every run but `--full`, before the first PASS too — I-3, I-4): the line ends with `Impact: non-critical` →
  `Late: <id> (advisory)` — outside the verdict, not a finding, `/sattva:fix verify` does not take it; the chat gets
  only the counter `Late advisory: <k>` of the final report (I-9). `Impact: critical`, no `Impact:` tail, or a bad result in one of four cases — others' data, money, an irreversible action, access (I-5) →
  `<id> (critical)` and the verdict is FAIL. The advisory row is then parked: Step 1 carries it as
  `carried: <id> — advisory — …` without the verifier until its files, its plan text or a cited row change, and a parked
  row that goes back to the verifier on unchanged code stays under `late watch:`.
- `late rule: off` (`--full`) → as before: `Late: <id> (critical)`, FAIL.

The history adds ` · late <l>` to such a run; the trend table shows it in a `Late` column (no tail → 0).

## Nothing to judge — `verifier: not called — nothing to judge`

Step 1 printed `verifier: not called — nothing to judge since <sha7>; waiting for you: <ids | none>` (I-5): no row to
judge and nothing changed; the open rows are `BLOCKED` rows that wait for the human (`carried: … — BLOCKED — waiting
for you …`). Do not call the verifier; do not rewrite or commit `verify.md`. Show `Waiting for you: <ids>`, each with its
`BLOCKED:` reason, and `Next:` — `/sattva:verify accept <plan>` (accept them as unproven) or the check that lifts the
block (then the cell or the task's `BLOCKED:` tail changes, and that row is judged again). `open findings:` other than
`none` (findings of the last judged run that are not rows, failed gates, its `## Sweep` included) → `Next: /sattva:fix
verify` instead: they wait for a fix, and after the code fix the sweep goes with the next judged run by itself. Only
with `open findings: none` and `sweep: due — not done yet (…)` (a sweep that failed on unchanged code) →
`Next: /sattva:verify <plan> --full`: the sweep runs again together with the judge.

`verifier: not called — only the full run is left` is not this case: go to the full run by `FULL-RUN.md` § Only the full run is left, not
to fix or accept.

## Code unchanged since the last FAIL

Step 1 printed `delta: since <sha7> — 0 files changed` (nothing but `verify.md` changed since that verify — no code,
plan or intent edit, committed or not) and the verdict of run `<sha7>` — the last judged run, a later `not judged` stop
run does not count — was FAIL → do not call the verifier: say so, keep `verify.md`, and make the Next command
`/sattva:fix verify` — the open findings need a fix, not another verify. A second run is justified only after the code
or the evidence changed; never re-run the verifier hoping for a milder verdict.
Step 1 printed `verifier: not called — only the full run is left` (that FAIL or PASS-UNPROVEN rests only on the full run) → no verifier and no
`/sattva:fix verify`: make the full run now by `FULL-RUN.md`.
A verifier that broke off without an answer gave no verdict: resume it, or start it again with the same prompt.

## The ceiling — `ceiling: reached`

From the third judged FAIL run the loop stops instead of another verify → fix round (I-7). A run stopped on a failed
build or test and an `accept` / decide commit are not runs and are not counted.
A FAIL whose only open finding is `check: full run failed` is not counted either, and when it is the last judged run the ceiling is not
reached: the judge has no open findings.

1. After the Step 5 commit run `node ${CLAUDE_SKILL_DIR}/scripts/collect.mjs <plan path> --history`. It prints
   `history: <n> runs · FAIL <f>`, one `run <i> · <date> · <verdict> · open <o> · new <n> · closed <c> · cycle cost
   <$x.xx | n/a>` line per committed `verify.md` run (this run included; an accept commit is not a run), and `trend: converging | not converging`. The
   script counts; you copy.
2. Show the trend as a table — Run · Date · Verdict · Open · New · Closed · Late · cycle cost — the past runs and this one.
   `cycle cost` of run i is the cost of the cycle before it (verify i-1 plus the fix after it): the difference of the
   `cost: verify+fix` lines of two runs; `n/a` where either has none.
3. Under the table, the total: `trend: converging` when this run's open is below the last run's and new = 0 (the script's
   `trend: converging`), otherwise `trend: not converging`; and the money so far: `≥ $<sum of the cycle costs> (this
   run not included)` — the cost line arrives at the start of a run, so this run is not in it. Print these lines in
   the user's language.
4. `--history` printed `ceiling: reached — <f> judged FAIL runs` → one AskUserQuestion instead of the usual FAIL list:
   - `Decide each open finding — accept / debt / back to the plan` (Recommended) — `ACCEPT.md`, **Decide at the ceiling**;
   - `Back to the plan — /sattva:plan <plan>`;
   - `Stop here`.

   What each pick does is in `AFTER-CHOICE.md`.

**Step 1 at the ceiling.** `verifier: not called — ceiling: <f> judged FAIL runs, last <sha7>; open: <k>` → do not call
the verifier and do not touch `verify.md`; run `--history` for the table, show the open findings of run `<sha7>` (its
`wrong` / `missing` ids, failing `rule` places, `silent … — critical` lines, `Unrequested:`, `Decision:`, `review … — critical` lines of its `## Sweep`, failed gates)
and ask the same menu. **What lifts it:** an edit of a task, Reconciliation row, `Done means:`, `I-n` or header line of
the plan through `/sattva:plan` (for one run: the edited rows and every row not `ok` are judged as usual), `--full`,
or every open finding decided. The ceiling is checked before the rules menu and replaces it.

## Not converging — `stall: reached`

Two judged FAIL runs, and the last one did not converge (`trend: not converging`: its open is not below the run before it,
or it has new findings) → the loop stops before a third round, with the table and the menu of **The ceiling** (I-1). The
ceiling of three judged FAIL runs stays as it is (I-2); a converging FAIL keeps the usual FAIL menu (I-3).

1. `--history` printed `stall: reached — <f> judged FAIL runs, not converging` → steps 1–3 of **The ceiling** (the table,
   the trend, the money so far), then the AskUserQuestion of its step 4 with the same three options; what each pick does
   is in `AFTER-CHOICE.md`.
2. **Step 1.** `verifier: not called — stall: <f> judged FAIL runs, not converging, last <sha7>; open: <k>` → as **Step 1
   at the ceiling**: no verifier, `verify.md` untouched, `--history` for the table, the open findings of run `<sha7>`, the
   same menu. A code commit since does not lift it.
3. **What lifts it** — as at the ceiling (I-8): an edit of the plan through `/sattva:plan`, `--full`, or every open finding
   decided. The script counts the committed runs only, so a task that already had two such runs before this rule stops at
   its first verify after the update (I-13).
4. **Order** (I-14): `ceiling: reached` → `cause:` → `rules menu: on this FAIL` → `stall: reached`. The script prints
   `stall:` only without the other three; it replaces only the usual FAIL menu. A stop run (`not judged — …`) after the two
   FAIL runs gives no `stall:`.

## Rules-only FAIL twice — the rules menu

`--history` prints `rules menu: on this FAIL` when the last two runs (this one included) are FAIL and rest only on
unaccepted Rules gate lines: no `wrong`, `missing`, `silent … — critical`, `Decision:`, `Unrequested:` or `check:` finding, no `Settings:
violated`, `Architecture gate: fail` or `Security gate: fail`. `ceiling: reached` is checked first and replaces it;
otherwise show the history table as above, then one AskUserQuestion:
- `Fix the whole class, then one last verify — /sattva:fix verify` (Recommended);
- `Accept the violation consciously` — the rule lines of this run are recorded as accepted (`ACCEPT.md`, **Accept a
  rule violation**);
- `Stop here`.

What each pick does is in `AFTER-CHOICE.md`.

## Where the cost comes from

The sattva mod puts a `Sattva cost meter (measured by the sattva mod, …): verify $a · fix $b · … · total $t` line
into the prompt of `/sattva:verify <plan path>`; Step 3 of `SKILL.md` turns it into `cost: verify+fix $x.xx` in
`## Checks`. The line comes only when the mod has a plan for the session (the path given, the session already bound,
or the newest active plan); a verify started from the menu (`Fix directly here` → verify again) gets none — no line
means `cost: verify+fix n/a`, and that cycle shows `n/a`.
