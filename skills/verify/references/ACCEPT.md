<!-- derived from ai-factory@2.19.0 skills/aif-verify/SKILL.md (MIT); see THIRD_PARTY_NOTICES.md -->

# Sattva verify — accept and gates

Read by `/sattva:verify` for `accept`; the gate rules apply to every run.

## `full run — once` — the full run before the recount

With `full run — once` in `Settings:` (`FULL-RUN.md`, When it applies) the human's decision does not replace the full run. After the click of
**Accept**, **Accept a rule violation** or **Decide at the ceiling**, when no open finding is left (rows `waits for the full run` do not count as
open), and before the verdict is recomputed or `Status:` is set: `main-in.mjs` and `collect.mjs <plan> --tests` by `FULL-RUN.md` § After the judge,
items 2 and 3, then the waiting rows and `## Checks` by the outcome.
- Green or counted → go on with the recount below.
- Anything else → no PASS: `Status:` unchanged, commit `verify.md` alone, `Next:` by the outcome table of `FULL-RUN.md`.

`check: full run failed` can never be accepted. Rows `waits for the full run` are not asked about: the run settles them.

## Accept — `/sattva:verify accept`

The plan: the path in the arguments, else the active plan (`SKILL.md` Step 0). With `D<k>` in the arguments go to
**Close a debt line** below.

Only for the newest `verify.md` whose verdict is `PASS-UNPROVEN` — or `Verdict: FAIL` whose verdict recomputed by
Step 4 with its `Accepted violation by …` lines is PASS-UNPROVEN (it counts as PASS-UNPROVEN); any other verdict →
refuse and say why. Refuse
if `intent.md` or `plan.md` changed after the last `verify.md` (compare `git log -1 --format=%H -- <file>` order/dates
for each against `verify.md`): verify again first. A plan change only inside `## Debt` is not a change. A command without an explicit human confirmation is **not** a
confirmation, even when the user wrote "do accept" in text (text is a request, the button is the confirmation), so the
explicit question is always asked: show the `not proven` / `BLOCKED` list from
`verify.md` and ask with AskUserQuestion (`Accept these as unproven and mark the plan verified?` — Yes / No). If AskUserQuestion is unavailable, ask in plain text: `Accept as unproven: <list>? yes/no` and wait for the answer. Anything
but a clear Yes → change nothing. On Yes (`full run — once` → first the full run, see above):
- append to `verify.md`: `Accepted unproven by <git config user.name> <YYYY-MM-DD>: <list of not proven / BLOCKED rows>`;
- one line per accepted item in the plan's `## Debt` section (format below; create the section after `## Release`, or
  after `## Commit Plan` / `## Tasks` when there is none, before `## Implementation notes`);
- set `Status: verified` in the plan header;
- commit both: `docs(verify): accept <slug>`, then `release --any` (**Owner record** below).

### `## Debt` lines

No checkbox (hooks count `- [ ]` as tasks). One line per accepted row or `Weakened test` line, id letter for letter as
in `verify.md`, `D<k>` = the next free number in the section:

`- D<k> · <row id> · open · accepted <YYYY-MM-DD> by <git config user.name> (verify <sha7>) · prove by: <what was missing, one phrase from the row's line>`

Release mode writes `release R<n> check failed <YYYY-MM-DD>: <output line>` (or `release R<n> blocked …`) in place of
the `accepted …` part. Closing replaces `open` with `closed <YYYY-MM-DD> by <who> — <proof>` (`<who>`: `qa-check
TC-NNN`, `R<n> check`, `<user.name> (accept)`) and leaves the rest of the line as it is. A plan with open debt stays
`Status: verified`; the final report of verify and of `/sattva:qa-check` lists it, and `/sattva:qa` makes a case
for each open line.

## Accept a rule violation — from the rules menu

Only from `Accept the violation consciously` in the rules menu of `LOOP.md`; the click is the confirmation (it names
the rules), so no second question. Append to `verify.md` one line per failing `rule` line of this run:
``Accepted violation by <git config user.name> <YYYY-MM-DD>: rule `<source:line>` — `<file:line>`; `<file:line>` `` — the places
before `sites to cover:`, as the report lists them, each in backticks (Prettier rewrites a bare `__x__`). Then recompute the verdict by Step 4 without the accepted places
(each `rule` line whose every file is accepted for that rule counts as pass, at any line); with `full run — once` first the full run, see above; the `Verdict:` line of `verify.md` is never
rewritten:
- PASS → set `Status: verified` and commit `verify.md` and the plan: `docs(verify): accept violation <slug>`, then
  `release --any` (**Owner record** below);
- PASS-UNPROVEN → status unchanged; commit `verify.md` alone (`docs(verify): accept violation <slug>`), then ask the
  PASS-UNPROVEN menu of `AFTER-CHOICE.md`.

It covers the rule in each listed file at any line — the judge names another line of the same file from run to run,
so the line is not part of the match: Step 1 prints the places under `accepted violations:`, and a new file of the same
rule, or another rule in the same file, in a later run is a finding again (FAIL). The Security gate and the `Architecture gate` are never accepted this
way. Such a commit is not a run in the history.

## Decide at the ceiling — from the ceiling menu

Only from `Decide each open finding` in the ceiling menu or the stall menu of `LOOP.md` (I-7; stall — verify-loop-stall I-1). The open findings are those of the last
judged run (its `## Sweep` included), keyed as Step 1 keys them: the row id (`Task 3`, `Row 5`, `I-2`), `rule <source> <file:line>`,
`Unrequested: …`, `Decision: …`, `silent <file:line> <case>`, `review <file:line>`. Ask AskUserQuestion with at most 4 findings per call, one
question per finding, buttons `Accept` / `Debt` / `Back to the plan`; the click is the confirmation (it names the
finding), so no second question:
- `Accept` → append to `verify.md` `Accepted finding by <git config user.name> <YYYY-MM-DD>: <key>`; an accepted
  `rule <source> <file:line>` covers that rule in that file at any line, as above; an accepted row id
  covers the runs up to this commit: Step 1 carries the row as `carried: <id> — accepted — …` until its files or plan
  text change, and judged again it is a finding again;
- `Debt` → the same line, plus a line in the plan's `## Debt` (placed as above):
  `- D<k> · <key> · open · deferred <YYYY-MM-DD> by <user.name> (verify <sha7>) · prove by: <the Repro, or what is missing>`;
- `Back to the plan` → nothing is written; the key goes into `Next: /sattva:plan <plan>`.

The Security gate, the Architecture gate and `Settings: violated` cannot be accepted: they get only `Back to the plan`
(security also `/sattva:security ignore <id> <reason>`), and so does a `Security gate: fail` of the sweep. `check: full run failed` cannot be accepted either: it gets no button, its `Next:` is `/sattva:fix verify`. An accepted `silent … Case: access` key does not lift a `Security gate: fail` that the same line caused. A `silent` line with several files has a key for each:
one question for the line, one `Accepted finding by` line for each key, on `Debt` one `## Debt` line with the first key. `full run — once` and no open finding left → first the full run, see above. Then recompute the verdict by Step 4 without the accepted
keys (the `Verdict:` line is never rewritten, as for `Accepted violation by`):
- PASS → set `Status: verified`; commit `verify.md` and the plan: `docs(verify): decide <slug>`;
- PASS-UNPROVEN → commit `verify.md` (and the plan when a `Debt` line was written), then the PASS-UNPROVEN menu of
  `AFTER-CHOICE.md`;
- a `Back to the plan` finding left → commit what was written, `Next: /sattva:plan <plan>`.

Step 1 prints the keys under `accepted findings:`; such a commit is not a run in the history.

## Close a debt line — `/sattva:verify accept [<plan path>] D<k> <proof text>`

The plan: the given path, else the `docs/sattva/*/plan.md` whose `## Debt` has an open `D<k>` line; several → ask
which. No such open line, or an empty proof text → refuse and say why. The `PASS-UNPROVEN` and freshness rules above
do not apply. Ask with AskUserQuestion: `Close D<k> (<row id>) with this proof: "<proof text>"?` — Yes / No (without
AskUserQuestion, in plain text: yes/no). Only on Yes: the line becomes `closed <YYYY-MM-DD> by <user.name> (accept) —
<proof text>`; commit the plan alone: `docs(verify): close debt D<k> <slug>`. `Status` does not change.

## Gates and recovery

- Hooks close `git push` / `gh pr create` only for pushes that carry this plan's commits; `Status: verified` opens them.
  In a cloud session a push to the work branch passes anyway (the cloud keeps work only on the remote); the default
  branch and a PR stay closed. A PR, a merge or a write to the default branch through GitHub MCP tools is closed too. There `SATTVA_GATES=off` goes into the cloud environment's variables, then a new session.
- Verify never marks a task `[x]` and never edits the Reconciliation table. If a row's evidence is stale, say which
  cell and what to write; the human or `/sattva:implement` makes the edit.
- `Status: abandoned` or `SATTVA_GATES=off` lift the gates; they do not make a plan verified.

## Owner record

implement and fix keep the plan's owner on the service branch `sattva/owners`; a plan that became `verified` or
`abandoned` drops it, so a crashed run leaves no record behind. verify never takes a plan and stops no one:
`node "${CLAUDE_SKILL_DIR}/../implement/scripts/owner.mjs" release --any <plan>`. The result never changes the
verdict; an error (exit 1) → one line in the report.
