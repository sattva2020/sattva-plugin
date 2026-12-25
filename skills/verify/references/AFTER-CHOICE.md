<!-- derived from ai-factory@2.19.0 skills/aif-verify/SKILL.md (MIT); see THIRD_PARTY_NOTICES.md -->

# Sattva verify — after the Step 6 choice

Read by `/sattva:verify`: read before the Step 6 menu on FAIL / PASS / PASS-UNPROVEN, and after the pick; also when
the diff may have made a context file stale.

## Before the menu: correctness review, roadmap, lessons

Run before printing the Final report.

**Correctness review — only when the plan had no sweep** (M, a plan before the sweep, `Sweep: not run`): run the built-in
`/code-review`; on L also recommend `/sattva:review` (its validator always runs) before `git push`. After a sweep
neither runs (a manual `/sattva:review` / `/sattva:security` stays possible — one line). Security gate `warn` or
`Needs verification` items → recommend `/sattva:pentest <your staging or local URL>`.

**Roadmap and lessons (one line each, in `Found:` / `Blocked on me:`).** If the intent has `Roadmap: M-<n>` and the verdict is
PASS (or `accept` was just recorded), offer: `Milestone M-<n> done? Tick it with /sattva:roadmap` — verify never edits
`docs/roadmap.md`. After a `Mode: fix` plan, or a FAIL that was later fixed, recommend `/sattva:evolve` to turn the lesson
into a project rule.

## Step 6 options

Recommended first and marked `(Recommended)`:

- **FAIL** — `Fix directly here — every finding, in this session` (Recommended when the findings are few and small) ·
  `Fix critical only — wrong behaviour (critical silent lines too) and security / architecture gate fails` (only when there are non-critical
  findings too) · `Fix every finding in a clean session — /sattva:fix verify` (Recommended when the context is
  large or the findings are many) · `Finish an unfinished task — /sattva:implement <plan>` (only when a row is
  `missing`) · `Stop here`. With `ceiling: reached` (checked first), `cause:`, `rules menu: on this FAIL` or `stall: reached` (checked last) the menu of `LOOP.md`
  (for `cause:` the next item) replaces this one.
- **FAIL with a `cause:` line** (no `ceiling: reached`; a rules-only FAIL has no `wrong` / `missing` row, so no `cause:`) — the
  line of `collect.mjs --history` names the guilty lines: `cause: plan — <id> at <path:line>, …; intent — <id> at <path:line>, …`.
  At most four options: (1) `Back to the intent — /sattva:intent <intent path>` (Recommended) when at least one line has
  `Cause: intent`, otherwise `Back to the plan — /sattva:plan <plan path>` (Recommended); its text names every guilty line in one
  phrase each, `<id>: <path:line> — <what is wrong in it>` (the reason is in the `Cause:` of that row in `## Report`), and when
  findings of the code are open too it adds "then the code in one pass — `/sattva:fix verify`" · (2) `Fix only the code directly
  here` — findings whose cause is the plan or the intent stay open; not offered in rush (`Pace: rush`), where the driver of the chain never edits code · (3) `Fix only the code in a clean session —
  /sattva:fix verify` · (4) `Stop here`. No `cause:` line → the FAIL menu above, unchanged.
- **PASS-UNPROVEN** — one `Prove now: <check>` option for each group of open rows that can be proven before
  production (a test to run, a read-only query against the database, `/sattva:security <plan>` for a security
  row, a local run) · `Accept as unproven (<n> rows: <short list>)` · on L `Run /sattva:review first` ·
  `Stop here`. A `Prove now` option goes first whenever one exists. **Accept is never first** when an open row or the
  Security gate concerns security (RLS, grants, auth, permissions) — then the security check is the recommendation.
- **PASS** with open `## Release` steps — `Release: /sattva:implement <plan>` (on L `Run /sattva:review first`
  goes first) · `Stop here`.
- **PASS** without release steps — `Review the diff — /sattva:review` (Recommended on L) · `Security check —
  /sattva:security <plan>` (when the diff touches auth, data or user input) · `Push` · `Stop here`.

**After the sweep — no review and security again (I-4).** When the plan had its sweep (Step 1 `sweep: done in …`, or
`Sweep: done` in this run), the menus above lose `Review the diff` and `Security check` (PASS), `Run /sattva:review
first` (PASS-UNPROVEN, PASS with `## Release`), and `Next:` carries no `/sattva:review`. Say in one line that a manual
`/sattva:review` or `/sattva:security` stays possible. M plans and plans with runs before the sweep keep the menus as they are.

**Context drift (a second question, only when found).** Verify never edits context files. Compare the diff with
`docs/architecture.md`, `CLAUDE.md` / `.claude/CLAUDE.md` and `.claude/rules/**`: a new module, top-level folder or
dependency direction the architecture file does not describe; a command, stack item or structure `CLAUDE.md` states
that the diff changed; a convention the diff introduces or a rule it now contradicts on purpose. Only when a file is
clearly stale — not merely silent about a detail — add one more question to the same AskUserQuestion call:
`Context drift: <file> — <what is stale>. Update it now?` with one option per stale file, its owning command —
`docs/architecture.md` → `/sattva:architecture`, `CLAUDE.md` → `/sattva:setup`, `.claude/rules` →
`/sattva:evolve` — and `Not now`. A pick runs that skill after the Step 6 choice is done (read its SKILL.md and follow
it; it shows a diff and writes only after a yes). No drift → no question. The final report carries
`Context drift: <file — what is stale> | none` either way.

After the choice:
- `Prove now` with a read-only check (tests, a read-only query, a GET) → run it in this turn, quote the output, and
  re-run the verifier only on the rows it covers (the evidence changed); anything that writes or needs production →
  hand it to the human as the `Next:` command.
- `Accept as unproven` → the click is the confirmation the Accept section asks for (it names the rows); go to
  **Accept** without asking again.
- `Fix directly here` → read `${CLAUDE_SKILL_DIR}/../fix/SKILL.md` and follow its **Verify findings mode** for this
  plan in this turn (verify itself still edits no code — the fix skill does, with its rules: regression check for a
  behaviour finding, build / lint / tests, Implementation notes, one commit). Then run this verify again — the code
  changed — and show its menu.
- `Fix critical only` → the same, with `verify critical` (fix mode for the critical findings only). The other
  findings stay open and keep the verdict FAIL until they are fixed or their rule is changed — say so.
- `Review`, `Security check` → run that skill now the same way (read its SKILL.md and follow it).
- `Fix … in a clean session`, `Finish an unfinished task`, `Push` → not run here: the command becomes the `Next:`
  line (a clean session, or an irreversible step the human starts).
- `Decide each open finding` (the ceiling or stall menu of `LOOP.md`) → go to **Decide at the ceiling** of `ACCEPT.md`; the
  click is the confirmation to start, each finding is then asked there.
- `Back to the plan — /sattva:plan <plan>` (the ceiling or stall menu) → nothing is written: `Next: /sattva:plan <plan>`;
  verify edits neither the plan nor the intent.
- `Back to the intent — /sattva:intent <intent>` and `Back to the plan — /sattva:plan <plan>` (the cause menu) → nothing is
  written: the command becomes `Next:`; verify edits neither the plan nor the intent. After the plan or the intent is
  corrected, the open findings of the code go through `/sattva:fix verify`.
- `Fix only the code directly here` / `Fix only the code in a clean session` (the cause menu) → as `Fix directly here` /
  `Fix … in a clean session`; fix leaves the findings whose cause is the plan or the intent open (`Cause first` of its
  Verify findings mode).
- `Fix the whole class, then one last verify — /sattva:fix verify` (the rules menu of `LOOP.md`) → the same, in a
  clean session: `Next: /sattva:fix verify`.
- `Accept the violation consciously` (the rules menu) → the click is the confirmation: go to **Accept a rule
  violation** of `ACCEPT.md` without asking again.
- AskUserQuestion unavailable (`claude -p`, CI) → no menu: print the options as a numbered list and put the first one
  in `Next:`.
