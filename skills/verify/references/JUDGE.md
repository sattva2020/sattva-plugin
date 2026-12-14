<!-- derived from ai-factory@2.19.0 skills/aif-verify/SKILL.md (MIT); see THIRD_PARTY_NOTICES.md -->

# Sattva verify — judging the verifier output

Read by `/sattva:verify` before it calls the verifier (Step 3): what the verifier must not be talked into, the rules you enforce on its output, implementation notes, and the cross-check of its lines.

Rules you enforce on the verifier output:
- `## Release` steps (`R<n>`) are not tasks: they run after the verdict, so they are never `missing`, `BLOCKED` or
  open work, and they never block PASS. A `pending R<n>` row (`release refs … open`) is planned proof, not open work.
- `[x]`, "done", "pass" is not evidence. A grep or a code read is presence, not behaviour → `not proven`.
- A row whose evidence starts with `BLOCKED:` is open work, never `ok`.
- Merged-in files, formatting noise and task-folder files are never `unrequested`.
- A green test run proves nothing about a test the diff loosened: each `Weakened test` line without a task / row that
  asks for it keeps the verdict at PASS-UNPROVEN until the human accepts it. A `Decision:` line (the change contradicts
  an accepted decision of an earlier intent or note that this plan does not supersede) is a FAIL.

## Step 3b — what the verifier must not be talked into

- Do not pass your own conclusions ("it works", "tests pass") into the prompt — only command output and paths.
- Do not shorten the plan or hide rows: every task, Reconciliation row and `I-n` has a line in `## Report` (judged)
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

## Step 3c — implementation notes

Every drift edit of the plan after approval (`git log -p --follow <approval commit>..HEAD -- <plan>`, through a move of the task folder: a changed task text,
snippet or value) and every decision in the diff the plan did not spell out should have a line in
`## Implementation notes`. Report `Implementation notes: <n> lines; unexplained deviations: <k> — <list>`. An
unexplained deviation is not a FAIL by itself; list it under `Found:` so the human can ask why.

## Cross-check

Run `node ${CLAUDE_SKILL_DIR}/scripts/answer.mjs refs <plan folder>/verify.md`: it checks every `file:line` of `## Report`
against the repository and prints `refs: <n> places, <k> unresolved`, the unresolved ones and `open: <row ids | none>`.
Open every `wrong` row and every `ok` row listed under `open:` and confirm the cited place says what the line claims; on a
mismatch fix that line in `verify.md` with Edit and mark it `(corrected by verify)`. Add the `refs:` and `open:` lines to
`## Checks`. After a sweep add `sweep source: journal <finder id>, <validator id>` there (`sweep source: retyped` when a
journal was not found); the format of `## Sweep` does not change.
