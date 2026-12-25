<!-- derived from ai-factory@2.19.0 skills/aif-verify/SKILL.md (MIT); see THIRD_PARTY_NOTICES.md -->

# Sattva verify — judging the verifier output

Read by `/sattva:verify` before it calls the verifier (Step 3): what the verifier must not be talked into, the rules you enforce on its output, implementation notes, and the cross-check of its lines.

Rules you enforce on the verifier output:
- `## Release` steps (`R<n>`) are not tasks: they run after the verdict, so they are never `missing`, `BLOCKED` or
  open work, and they never block PASS. A `pending R<n>` row (`release refs … open`) is planned proof, not open work.
- `[x]`, "done", "pass" is not evidence. A grep or a code read is presence, not behaviour → `not proven`.
- A row whose evidence starts with `BLOCKED:` is open work, never `ok`.
- A `cap:` line and the word `unproven` of `## Checks` are the script's: never remove, reword or soften them in `verify.md`.
- `full run — once`: `test: … → later` is no defect and no proof. After a green full run (counted too) change every
  `not proven — waits for the full run` to `ok — full run: <the full run: line> (full run)` and count the rows again; after a red, unproven or
  unfinished one leave them. No other `not proven` row changes so.
- A verifier line that calls a missing deliberate break of the code a defect is not a defect unless a project rule demands that break:
  fix the line, mark it `(corrected by verify)`.
- Merged-in files, formatting noise and task-folder files are never `unrequested`.
- A `wrong` / `missing` line without `Cause:` reads as `Cause: code`; it is not sent back (no new run). A `Cause: plan | intent`
  without a `path:line`, without the words of that line in quotes, or with a `path:line` that `answer.mjs refs` names unresolved,
  becomes `Cause: code (corrected by verify)`; so does one on a line whose whole fault is a divergence of plan and code that is not
  written into the plan (verifier §5 "drift not recorded"). The cause changes no verdict, no count and no ceiling.
- A green test run proves nothing about a test the diff loosened: each `Weakened test` line without a task / row that
  asks for it keeps the verdict at PASS-UNPROVEN until the human accepts it. A `Decision:` line (the change contradicts
  an accepted decision of an earlier intent or note that this plan does not supersede) is a FAIL.

## Step 3b — what the verifier must not be talked into

- Do not pass your own conclusions ("it works", "tests pass") into the prompt — only command output and paths.
- Do not shorten the plan or hide rows: every task, Reconciliation row, `I-n` and live `E-n` has a line in `## Report` (judged)
  or in `## Carried`; none drops out of both (ids in `left the plan:` excepted).
- Do not re-run the verifier hoping for a milder verdict: `delta: since <sha7> — 0 files changed`, run <sha7> FAIL
  → do not call it; Next `/sattva:fix verify` (`references/LOOP.md`).
- A Rules gate `fail` with a single `rule` line while the project has more MUST / MUST NOT lines is incomplete: the
  verifier must give one line per rule. Send it back once with the missing rules named.
- A missing or unreadable intent: say so, verify against the plan alone, and report the outcome / constraint counts
  as `n/a`. An intent whose status is not `accepted` is reported, not silently trusted.
- A plan with no `Settings:` line (older plan format): treat as `Settings: ok`, and say `Settings line absent`.

- Security gate and the verifier (I-13): the verifier gets the `Security gate:` line, never the audit's findings, and is
  not asked to confirm its verdict. If the verifier's report names a vulnerability while the gate line is `pass`, the gate
  becomes `fail` with the note `(corrected by verify)`; the finding wins over the audit line. A report line that softens a
  gate `fail` or turns `not proven` into `n/a` is `wrong` too — fix it in `verify.md` and mark it `(corrected by verify)`.

## Plan silence

The verifier asks four questions the plan may be silent about (its §5d). Check that the parts are there; never argue with
what they say. All that is missing goes back to it in one message, once:
- `## Report` has all four `Silence <topic>:` lines (or one `Silence: n/a — level S`) and at least one `Declined to judge:`
  line; one is missing → back, naming it. Each `silent` line starts its own line in the form of the verifier's Output template, not nested, numbered or wrapped; otherwise → back.
- A `silent … — critical` line has a `Case:` of `data | money | irreversible | access` and a `Repro:` with a `file:line`; one is missing → back. Still
  missing → the line becomes `Advisory: silent …`, marked `(corrected by verify)`.
- `Declined to judge:` names a task, a Reconciliation row, `Done means` or an `I-n` or a live `E-n` that has no line of its own → back: those are always judged.
- A `silent … — critical` line with `Case: access` names a vulnerability with a path to it: the Security gate rule above applies (a gate `pass` becomes `fail`, `(corrected by verify)`; the earlier owner decision I-13 of verify-infra stands). An `Advisory: silent …` line is a doubt without a path and never changes the gate.
- Before the verdict open the place of every `silent … — critical` line, as for a `wrong` row (Cross-check).
- Open critical `silent` lines of the last run never go into the verifier's prompt (its independence). A `carried silent: <line>` under the record-only
  marker is one whose places did not change since that run: after the verifier answers, a line whose key is not in `## Report` is copied there as it is,
  marked `(carried by verify, not re-judged)`, and stays open. A place that changed is in the verifier's area, and what it wrote counts.

An open `silent … — critical` line is a FAIL; its key is `silent <file:line> <case>`, one for each file listed on the line (its first place there), and a key under `accepted findings:` is not
open; the line is open while one of its keys is. `Advisory: silent …` and `Declined to judge:` never change the verdict, and the Final report shows them one by one, not as a number.

## Step 3c — implementation notes

Every drift edit of the plan after approval (`git log -p --follow <approval commit>..HEAD -- <plan>`, through a move of the task folder: a changed task text,
snippet or value) and every decision in the diff the plan did not spell out should have a line in
`## Implementation notes`. Report `Implementation notes: <n> lines; unexplained deviations: <k> — <list>`. An
unexplained deviation is not a FAIL by itself; list it under `Found:` so the human can ask why.

## Cross-check

Run `node ${CLAUDE_SKILL_DIR}/scripts/answer.mjs refs <plan folder>/verify.md`: it checks every `file:line` of `## Report`
against the repository and prints `refs: <n> places, <k> unresolved`, the unresolved ones and `open: <row ids | none>`.
Open every `wrong` row and every `ok` row listed under `open:` and confirm the cited place says what the line claims; on a
mismatch fix that line in `verify.md` with Edit and mark it `(corrected by verify)`. Also open each `path:line` of a `Cause: plan | intent`
and confirm it holds the words the line quotes; if not, the line becomes `Cause: code (corrected by verify)`. Add the `refs:` and `open:` lines to
`## Checks`. After a sweep add `sweep source: journal <finder id>, <validator id>` there (`sweep source: retyped` when a
journal was not found); the format of `## Sweep` does not change.
