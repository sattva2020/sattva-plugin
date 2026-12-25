---
name: evolve
description: "Sattva: turn the lessons of finished tasks into project rules. Reads fix plans (Root cause, Prevention), verify FAIL and Found lines, Implementation notes deviations, saved review and security findings and docs/notes; finds recurring patterns and stack pitfalls; proposes rules for .claude/rules/ — written only after you see the diff and say yes. Processed sources are logged in docs/sattva/evolve-log.md so a re-run skips them. `add [rule text]` writes one rule you dictate (dedupe, topic file, paths:) after the same diff and yes. Use for 'evolve', 'learn from our fixes', 'what keeps going wrong', after several fixes, and for 'add rule', 'remember this convention', 'always do X'. `skills [skill]` (only in the Sattva repository) proposes diffs to a Sattva skill's text from the feedback judge's findings, written to the working branch after a yes; each diff is first checked on the judge's cases and one counterexample by fresh subagents (a model assessment, not a run); only `accept` diffs are offered."
argument-hint: "[all | plan | implement | fix | verify | <rules topic> | add <rule text> | skills [<skill>]]"
allowed-tools: Read Write Edit Glob Grep Bash(git *) AskUserQuestion Agent Bash(node *feedback.mjs*) Bash(npm test*)
model: opus
effort: high
disable-model-invocation: true
---
<!-- derived from ai-factory@2.19.0 skills/aif-evolve/SKILL.md (MIT); see THIRD_PARTY_NOTICES.md -->

# Sattva · evolve — lessons become project rules

```
fix plans (Root cause, Prevention) + verify FAIL/Found + Implementation notes + review/security findings + docs/notes
    ↓
analyze recurring problems, tech-specific pitfalls, project conventions
    ↓
propose rules → diff → explicit yes → .claude/rules/
```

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

Claude Code loads `.claude/rules/*.md` by itself, so a lesson written there reaches every later session with no extra
layer. **Sattva has no per-skill override layer and its skills are never edited** — a plugin's files are replaced on
update. Everything evolve learns becomes a **project rule** — except Mode skills, which runs only in the Sattva
repository itself and edits its own skills/*/SKILL.md, their references/ and agents/*.md, and a `CHANGELOG.md` line for
each accepted section.

Arguments: `$ARGUMENTS` — `all` or empty (every source and topic), a Sattva stage (`plan`, `implement`, `fix`,
`verify`, `check`, `review`) to look only at lessons for that stage, or any other word as a rules topic filter.
The first word `add` switches to **Mode add** below; the rest of the argument is the rule text. The first word `skills`
switches to **Mode skills**; the next word, if any, is the skill.

## Mode add — one rule you dictate (`/sattva:evolve add <rule text>`)

No sources, no registry, no 8-proposal cap: the human's words are the evidence. Steps 1–3 are skipped.

1. **Text.** `add` with no text → ask for the rule (AskUserQuestion, or plain text and wait). Several rules at once
   (one per line, or split by `;`) → each is handled as its own rule below.
2. **Context.** Step 0 — the loaded rules are the baseline for dedupe.
3. **Wording.** One short imperative line in English, the user's meaning kept, a concrete format, name or command kept
   verbatim. The user says always / never / must → `MUST` / `MUST NOT` (only those lines are checked by
   `/sattva:review rules` and the verifier's Rules gate); a preference → a plain imperative, and say it will not be
   gated. Evidence comment: `<!-- evolve add: user, <YYYY-MM-DD> -->`.
4. **Target.** Use the table in "Where a rule goes": an existing `.claude/rules/<topic>.md` whose topic fits, else a new
   `<topic>.md` (kebab-case). The rule names files, folders or a language → `paths:` globs; Glob each one and drop or
   fix a glob that matches nothing. A whole-project rule gets no `paths:`.
5. **Dedupe** as in Step 2, against every loaded rule including `CLAUDE.md`: **Covered** → quote the existing rule with
   `file:line`, write nothing; **Partial** → propose the strengthened rule as a diff; **Conflict** → show both and let
   the human choose.
6. **Show, then write only after "yes".** Show the exact diff (new file content or the added line), then ask once:
   `Write` / `Change topic or paths` / `Cancel`. Only on `Write` follow the Writing rules of Step 4. `Change` → ask
   what, show the new diff, ask again.
7. **Log.** Append to `docs/sattva/evolve-log.md` an entry `## <date> — evolve add` with an `Added:` line (or
   `Rejected:` on Cancel) and no `Sources:` line. Then Step 6.

## Mode skills — fix the text of a Sattva skill from the judge's findings (`/sattva:evolve skills [<skill>]`)

Only in the Sattva repository: the feedback judge's findings on the text of one skill become diffs of that skill. No
rules, no sources of Step 1, no 8-proposal cap. The script is `node '${CLAUDE_SKILL_DIR}/../feedback/scripts/feedback.mjs'`
(single quotes). One skill per run.

1. **Off.** No `Sattva feedback: on` line in the context → the single line `Sattva evolve: nothing to do — feedback is off`,
   stop; nothing is written.
2. **Findings.** Run the script with `evolve` (and `--skill <skill>` when one was named). A line starting `Sattva evolve:
   nothing to do` → show it (with the possibly-fixed table if printed) and stop: nothing is written. A line starting
   `Sattva evolve: error` → show it and stop the same way. An output starting `## Sattva evolve` lists the findings to
   take — key, address, class, source, version, text, evidence, note — a "Possibly fixed" table, and, if printed, the list
   `### Other addresses of the same finding`: the keys and addresses where the judge put the same finding, also in another
   skill, in "Possibly fixed" or already in the log. These keys are for reference only: a key that is not under "Findings to
   take" gets no decision and no outcome in this run. Anything else (no output, another line) → show it and stop the same way.
3. **Branch.** If the current branch is `main` (or `master`) or HEAD is detached, say so and stop before writing: Mode skills writes only to a
   working branch. It comes before any question, so that no answer is asked for and lost.
4. **Read** the cited sections in the working tree: `skills/<skill>/SKILL.md`, its `references/`, or `agents/<skill>.md`.
   Also read the Section text that step Check needs (CASE-CHECK.md § Run) and, read-only, every other place a finding names
   (another section, file or skill); edits stay in this skill's files. Nothing else.
   A cited file that does not exist → its passage is gone (step 5).
5. **Draft.** One minimal diff per section, answering every finding of that section that a change of the text can answer;
   never a rewrite of the skill.
   **Section** = what the script counts: a `##`–`####` heading, or a line that starts with bold text (also after a number or
   a bullet). A bold line ends at the next such heading or bold line; a heading ends at the next heading of the same or a
   higher level. A heading or a bold line inside a code block counts too, as in the script. A heading and an item inside its
   section (also under a nested heading) both need a diff → one diff, one check.
   A diff answers a finding when it changes everything the finding says about this section; each key is judged by the change
   of its own section.
   A contradiction between this section and another section, file or skill counts as said about this section: the diff
   answers it only if, with the other place as it is now, its new text alone removes the contradiction. The contradiction
   rule comes first. What concerns only another place belongs to that place's key when there is one. No such key and the
   place is outside this skill's text → the diff does not answer the finding until that part is fixed: `needs a script`,
   name the file. No such key and the place is in this skill's text → the card names that part as `not covered`. That
   place's own key = a key the output lists for this finding under `### Other addresses of the same finding`.
   A diff that can change only part of this does not answer the finding: `needs a script` when the rest must change
   outside this skill's text, `propose reject` when a partial change would be wrong.
   Diffs of one run that answer the same contradiction should state the same rule: each must remove the contradiction
   alone and also agree with the other diff's new text. After narrowing, compare them again before Ask. This compares the
   texts, it is not a combined run of their cases. They do not agree (here or after narrowing) → The check outcomes do not
   change, and there is no second narrowing. Both cards say that the diffs do not agree. If both diffs reach Ask, both
   questions say that accepting both creates a new contradiction, so at most one should be accepted.
   A finding without a diff that answers it gets one of two marks, with the reason in one line — never with
   neither: `propose reject` (the text already answers it — quote where; the passage is gone; the change would be wrong)
   or `needs a script` (the change belongs outside this skill's text — a script, another skill — name the file). A `section not found` note →
   look for the passage by its meaning in the files of step 4 first; its section is the one the same rule gives there.
6. **Check** every diff before the human sees it: read `${CLAUDE_SKILL_DIR}/references/CASE-CHECK.md` and follow it, each diff
   alone. In short: cases for the diff are at most 3 newest findings it answers (the other findings it answers get its
   outcome and are marked `not run`; a finding marked `propose reject` or `needs a script` is never a case and gets no
   outcome of the diff) plus one counterexample, all written with their expected behaviour before the first run; one fresh
   subagent per case per version (the old text and the new one, never named), `model` from the checked skill's `model:`
   (no `model:` → none passed, the card says `no model:`); the subagent gets the situation and the whole text under the
   nearest `##`–`####` heading (no heading above → the file up to the first one; no such heading at all → the whole file;
   a merged diff → the whole section of its topmost heading) — no project code.
   Outcomes, in the order of its `## Outcome`: `accept`, `keep_old`, `narrow` (narrowed and checked once more, then
   `narrow-accept` / `narrow-keep_old` / `narrow-postpone`), `postpone` (nothing to check it on, an unclear or failed answer).
   Agent is unavailable → every diff `postpone`, the findings it answers are logged `checked postpone`, nothing is offered.
7. **Show** for each finding: the address `<skill> § <section>`, its class (the kind of problem), its key, and the diff
   that answers it as a unified diff together with the diff of its `CHANGELOG.md` line (step Write) — or, without a diff, its
   mark and reason. A marked finding always shows its mark and reason, even when its section has a diff. For each checked
   diff, its card from step Check: outcome and reason, the keys it answers, cases with the counterexample, the table
   old text / new text where every cell is a model assessment, not a run, and the keys `not run` (a finding without a diff is
   in neither list); the keys `not answered after narrowing`; the parts `not covered`; the other diff that answers
   the same contradiction, and that the two do not agree when that is so. A diff whose outcome is not
   `accept` / `narrow-accept` is shown with its reason and not offered. Then the "Possibly fixed" table as it came — no
   diffs for it. Nothing is written before the human's answer, except the `checked` lines when no answer comes (step Write).
8. **Ask** with AskUserQuestion (batch up to 4): one question per diff whose outcome is `accept` or `narrow-accept` —
   `Accept` / `Reject`; a diff ending `keep_old` or `narrow-keep_old` is never accepted: the findings it answers get one
   question — `Reject` / `Keep open`, as one finding without a diff; a diff ending `postpone` or `narrow-postpone` gets no question —
   the findings it answers stay open and are checked again next run, unless an accepted diff of this run changed the text of
   their section (see "Possibly fixed" below). One question per finding without a diff (findings of one
   section with the same mark share it) — `Reject` / `Keep open`; a key `not answered after narrowing` gets none of its own.
   The `Accept` / `Reject` question on a narrowed diff names every key `not answered after narrowing` and says that after
   `Accept` it may move to "Possibly fixed" and not be offered again.
   The `Accept` / `Reject` question on a diff also names every key of a postponed diff (`postpone` or `narrow-postpone`)
   whose section contains the changed text, and says that after `Accept` it may move to "Possibly fixed" and not be offered
   again. Keys noted `not checked` or `section not found` are exempt. Every question on a diff names the other diff that answers
   the same contradiction, and when the two do not agree and both reach Ask, it carries the warning of step Draft.
   Every finding ends with exactly one outcome: accepted, rejected or open.
   Open — kept open, postponed, `not answered after narrowing`, left without an answer, or answered in other words that are none of the
   options — is not logged as accepted or rejected (its `checked` line does not close it): it comes back next run. Only an
   edit of its section in `skills/<skill>/SKILL.md` or `agents/<skill>.md`, by this run too, moves it to "Possibly fixed",
   where it is not offered again — any edit inside the section counts, also one made for another section;
   an edit in `references/` does not, and a finding whose note is `not checked` or
   `section not found` is not compared at all and comes back. Say so in the question when a diff of this run changes any text
   of the finding's section (for a heading, also an item or a nested heading inside it), whichever section the diff is for.
   AskUserQuestion is unavailable → the diffs are shown, only the `checked` lines are logged (step Write), nothing
   else is written, stop.
9. **Privacy.** In the skill text, commit messages, CHANGELOG and the log only record keys (`<record id>#<n>`) — never
   project or task names, never quotes of the findings or of project code: skills and CHANGELOG go to the public repository.
10. **Write** the accepted diffs with Edit, then the log (No diff accepted → only the log). A diff Edit cannot apply → its
   keys stay open: name them, do not log them as accepted. Before the log, one line per accepted section whose Edit applied in
   `CHANGELOG.md` under `## [Unreleased]` → `### Changed`, in the item for `/sattva:<skill>` (create the `### Changed` heading
   and the item if missing): what the text asks now, keys only through `docs/sattva/evolve-log.md`, no project or task
   names. An edit of `agents/<name>.md` goes into the item of the skill that dispatches it: `verifier` → `/sattva:verify`,
   `feedback-judge` → `/sattva:feedback`, `analyzer` and `validator` → `/sattva:check`, `fix-reader` → `/sattva:fix`, `review-validator` →
   `/sattva:review`. Its diff is shown in step Show with the diff of its section; a `Reject` of the section → no line. The log: the script with `evolved --skill <skill> --accepted <keys>
   --rejected <keys> --checked <key>=<outcome>,…` (keys joined by `,`; `--checked` for every finding a checked diff
   answers, those `not run` included, and for no other — a negative result is logged too; a key `not answered after
   narrowing` goes into none of the three lists); show its line. The script alone writes these log lines.
   The `checked` lines need no yes: they record the check, not a decision. So they are logged also when no question was
   asked, AskUserQuestion is unavailable, a question got no answer, or every answer is `Keep open`. An edit, a
   `CHANGELOG.md` line, `accepted` and `rejected` need the human's answer.
   No key to log (no accepted, rejected or checked key) → skip the call. A line starting `Sattva evolve: error` → correct the call
   once. Correct only a slip in the call: a missing, repeated or misspelled key, or a pair that differs from the card; never change an
   outcome to get `accepted` logged. An `accepted` key
   whose outcome in the card is not `accept` or `narrow-accept` → no second call.
   No second call, or still an error → show the error line and stop: the edits stay uncommitted, name the keys that were not
   logged.
11. **Test.** No edit was written → skip it, say so. `npm test` — longer than the tool's limit → run it in the background and
   wait for its result. Green → report. No result (broken off, timed out) → not green: leave the edits uncommitted, say that the tests
   did not run to the end, and stop like Red. Red → leave the edits uncommitted, show the failing lines of the output, and
    stop: do not revert, do not commit. Say that this run's log entry and its `CHANGELOG.md` lines are uncommitted with
    them: whoever discards the edits discards them too, or the findings stay logged as accepted.
12. **End.** Mode skills never commits and never releases. Report: accepted, rejected and open keys, the outcome of the check of
    each diff, the CHANGELOG lines written, `git status --short` of the touched files; an open `needs a script` finding goes
    to `Found:` with `/sattva:fix <what>`. `Next:` — review and commit the edits, then the release steps of the project.

## Where a rule goes

| Lesson applies to | Target |
|---|---|
| Specific files or folders (a module, a test layout, a config) | `.claude/rules/<topic>.md` with `paths:` frontmatter listing the globs |
| The whole project (a convention, a pitfall of the stack) | `.claude/rules/<topic>.md`, no `paths:` |
| How a Sattva stage should be run in this project | `.claude/rules/sattva.md` under the heading `## plan`, `## implement`, `## fix`, `## verify`, `## check`, `## review` |

Rules are short imperative lines in English (agents read them), one rule = one bullet, each with its evidence in a
trailing comment, for example `- MUST guard nullable relations before reading nested fields. <!-- evolve: docs/sattva/2026-09-02-x/plan.md -->`.
Never write to `CLAUDE.md` from here; never touch anything under the plugin folder — Mode skills excepted (see above).

## Step 0: context

Read what exists: `CLAUDE.md`, `.claude/CLAUDE.md`, `docs/architecture.md`, every `.claude/rules/**/*.md` (note their
`paths:`), `AGENTS.md`.
From them take the **stack** and the **existing rules** — the baseline for dedupe.

Read `docs/sattva/evolve-log.md` if it exists (format in Step 5). Its listed sources are **already processed**.

Task folders: `docs/sattva/<date>-<slug>/`.

## Step 1: collect intelligence

**1.1 Sources.** Glob the task folders and read, newest first, skipping sources listed in `evolve-log.md`:

1. `plan.md` with `Mode: fix` — `## Root cause` and `## Prevention` (the richest source).
2. `verify.md` — the `FAIL` verdict, every `wrong` / `missing` / `unrequested` line and the `Found:` lines, especially
   from a FAIL that a later fix plan or re-verify resolved.
3. `plan.md` `## Implementation notes` — decisions that deviated from the plan and "unexplained deviation" entries.
4. Review and security findings saved in a task folder (`review.md`, `security.md`, `qa/` results).
5. `docs/notes/*.md` (memlab notes), when the folder exists.
6. `### Suggested rule updates` from a `/sattva:review rules` run earlier in this session — in the conversation, not
   a file; each line becomes a prevention point (source `review rules <date>`), and they are not added to the log's
   `Sources:` line.

**Re-run guard.** Never re-analyze a source listed in the log, unless the user asks for a full rescan (then ignore the
log for this run and say so). Sources not in the log are the "new" set. To limit the chance of skipping a point on one
pass, also re-read the 5 newest processed sources and mark them "overlap": they can produce proposals but are not
added to the log's `Sources:` line again.

**1.2 Prevention Point Registry.** Read every source. For each, extract:
- **Problem category** (null-check, async, validation, types, API, DB, migration, test flakiness, …)
- **Root-cause pattern** (the class of mistake)
- **Prevention points** — each independent actionable rule from Prevention / Found / the notes. A source often holds
  several independent points aimed at different stages. Extract EACH separately with its target (a rules topic or a
  Sattva stage). Do NOT treat a source as a single unit.

- **Verdict** — what the record shows the point's action actually did, judged from execution evidence (a test, a
  re-verify, a later task), never from the source's own claim:
  - `helped` — the record isolates it: a regression test that failed before and passes after, a re-verify that turned
    the FAIL into PASS on exactly this point, or the same defect absent in later tasks that followed the action.
  - `hurt` — the action was later reverted, broke something, or a later source names it as a cause.
  - `no observed effect` — applied, and the defect or its class came back anyway.
  - `confounded` — **prefer it** whenever the fix changed several things at once and nothing isolates this one, or a
    single occurrence is all that stands behind it. A `## Prevention` line, a passing build or an approved plan alone
    is intent, not evidence: it is `confounded` until something isolates it.

Build one flat registry:

```text
| # | Source (path) | Prevention point (specific action) | Target | Verdict — evidence |
|---|---------------|------------------------------------|--------|--------------------|
| 1 | docs/sattva/2026-09-02-x/plan.md | <concrete action to enforce> | .claude/rules/db.md | helped — test_x red→green in fix commit |
| 2 | docs/sattva/2026-09-02-x/plan.md | <different action, same source> | sattva.md ## fix | confounded — fix also changed y, z |
```

A patch with 5 prevention points produces 5 rows, not 1. The same holds for a plan, a verify.md or a note. A
confounded row is a useful record; an invented attribution poisons every later session that loads the rule.

**1.3 Aggregate patterns.** Group by category. Identify:
- **Recurring problems** — the same category 3 or more times is systemic. Fewer than 3 stays a candidate, labelled so.
- **Tech-specific pitfalls** — problems tied to the stack (React re-renders, ORM N+1, timezone handling, …).
- **Missing guards** — what check, test or convention would have prevented the defect.

**1.4 Read codebase conventions** (focus on the target stage or topic when one was given): linter configs, test layout
and assertions, error-handling style, logging, import and file-structure conventions. They show which rules the code
already follows and which a lesson would newly demand.

## Step 2: gap analysis against existing rules

A gap exists only if **no existing rule covers it**. For each (prevention point × target) pair, check the loaded
rules (`.claude/rules/**`, `CLAUDE.md`, fallback files) for a rule that addresses the **specific action described**.

**Source reference ≠ full coverage.** A rule that cites a source's path covers one point of that source, not all of its
points. Verify the content of the existing rule against each prevention point individually.

Classify each existing rule that touches a point:

- **Covered** — equal or more complete → no proposal.
- **Partial** — the existing rule covers part → propose a **strengthened version as a diff**, never a silent rewrite.
- **Conflict** — a proposal contradicts an existing rule → show both, let the human choose; do not pick.
- **Stale** — an existing rule cites files, tools or a stack the project no longer has → list it under "Stale rules"
  with the evidence; propose removal only as a diff that needs its own yes.

After the scan print the count: `Prevention points: <total>, covered <a>, partial <b>, uncovered <c>`.
Uncovered and partial points become inputs for Step 3.

**Stack gaps.** Compare the stack with the rules: a framework the project uses but no rule mentions, an error-handling
or logging convention the code follows consistently but nobody wrote down. These are proposals too, with the code
location as evidence.

## Step 3: generate proposals

Quality rules (these are what the human reviews):
- **One prevention point = one rule.** Do not merge independent points into a vague summary.
- **Preserve concrete formats and patterns** from the source (an exact command, a header, a field name) verbatim.
- Every proposal is traceable: **evidence = a source path** (and the line or heading), a convention's file path, or a
  stack fact. No evidence, no proposal. No generic advice ("write clean code") — project-specific only.
- Minimal and additive: do not rewrite whole rule files. A new file only when no existing one fits the topic.
- Use MUST / MUST NOT only when the source shows a defect already happened; otherwise a plain imperative.
- **Verdicts decide.** A rule rests on `helped` rows, or on a recurring pattern (3+) whatever the verdicts. A rule
  that rests only on `confounded` rows is a guess: narrow it to what the record does show, or decline it. A
  `hurt` row becomes a rule only as its opposite (`MUST NOT <the action>`), and a `no observed effect` row never
  becomes a rule as written.
- **Cue and confidence.** Each proposal names its `Cue` — the shape of situation it applies to, so it fires on a
  different task (not this task's facts: "an optional relation read in a template", not "order.customer in
  invoice.php") — and its `Confidence` (high / medium / low, with the reason: which verdicts, how many occurrences).
  Too generic ("be careful with nulls") changes nothing; too specific never fires again.
- **NO_ENTRY is a real answer.** When no point is backed by `helped` rows or a recurring pattern, propose nothing and
  say so: `NO_ENTRY — <why: only confounded rows / single occurrences / all covered>`. The registry is still shown.
  A rule the evidence does not argue for is a regression: it is loaded on every session and buys nothing.
- Cap a run at **8 proposals**; if more qualify, show the 8 with the most evidence and say how many were left.

## Step 4: present, then write only after "yes"

Show the report:

```text
## Evolution report
Sources: <n new> new, <m overlap> overlap, <k skipped by the log>
Prevention points: <total>, covered <a>, partial <b>, uncovered <c> · recurring patterns: <list> · stack insights: <n>
Verdicts: helped <h>, hurt <x>, no observed effect <n>, confounded <c>

### Proposed rules   <or the single line NO_ENTRY — <why>>
1. [new]  .claude/rules/db.md (paths: src/db/**)
   Rule: MUST guard optional relations before reading nested fields.
   Cue: a template or serializer reads a field through an optional relation.
   Evidence: docs/sattva/2026-09-02-x/plan.md ## Prevention (helped — test_invoice_no_customer red→green);
             docs/sattva/2026-09-20-y/verify.md Found (confounded)
   Confidence: high — 3 fixes in 6 weeks, one isolated by a regression test.
2. [strengthen]  .claude/rules/sattva.md ## fix
   <unified diff of the change>

### Declined   <points left out on verdicts: # — why (confounded only / no observed effect / hurt) | none>

### Stale rules   <list with evidence | none>
```

With `NO_ENTRY` skip the question below and go to Step 5 (log) with nothing added.

Then ask with AskUserQuestion (one question, up to 4 options per call; batch if more): **one option per proposed
rule** with its target and first words, plus `None — save nothing`. If AskUserQuestion is unavailable, ask in plain text
and wait. For each chosen rule show the **exact diff** (new file content or changed lines) before writing, unless the
human already saw it in the report and chose it explicitly.

Writing rules:
- Only chosen rules are written. No yes → nothing is written in `.claude/rules/`.
- An existing rule is never rewritten silently: a change is a diff with its own yes.
- Create `.claude/rules/` if absent. Keep `paths:` frontmatter valid YAML (a list of globs).
- Do not commit; end with `git status --short` of the touched files and suggest committing them (rules are project
  files and deserve a review in git).

## Step 5: log (append-only)

Append to `docs/sattva/evolve-log.md` (create it with the header `# Evolve log` if missing). Never edit or delete
earlier entries. One entry per run:

```markdown
## 2026-10-12 — evolve [all]
Sources: docs/sattva/2026-09-02-x/plan.md, docs/sattva/2026-09-20-y/verify.md, … (<n>)
Added: .claude/rules/db.md — "guard optional relations" (evidence: …)
Rejected: "<rule text>" — <why: not evidence-backed / confounded only / human said no / conflicts with …>
Rules after: <n rules in .claude/rules/>
```

The `Sources:` line lists every source **read as new** (not the overlap), whether or not it produced a rule: a source
that gave nothing is still processed. If the human chose "None", ask once whether to log the sources anyway;
recommended: **no** — keep them for a re-run, since one pass can miss points. Log when at least one rule was added or
the human says to. `/sattva:transfer` writes to the same log (a `transfer from <project>` entry); those entries are
not sources of this project's lessons.

## Step 6: next steps

```text
## Evolution complete
Rules added: <n> · strengthened: <n> · rejected: <n> · stale found: <n>
Next: commit .claude/rules and docs/sattva/evolve-log.md; run /sattva:evolve again after 5–10 more fixes;
      /sattva:review on recent code to see the new rules at work
```

Context is heavy after reading many sources — suggest `/clear` or `/compact`.

## Rules

1. **Traceable** — every proposal links to a source path, a convention file or a tech fact (in Mode add, the user).
2. **Minimal** — add short rules; do not rewrite rule files or `CLAUDE.md`.
3. **Reversible** — the human approves each rule after seeing the diff; nothing is auto-applied.
4. **Cumulative** — each run builds on the log and the existing rules.
5. **No hallucination** — only what the sources and the code show; a rule rests on an isolated execution contrast
   or a recurring pattern, never on a fix having been accepted.
6. **Plugin files are never edited**; Sattva has no per-skill override files — Mode skills excepted, in the Sattva
   repository itself.
7. **English only** for rule text; the report may follow the user's language.
8. **No new skills** — a pattern that keeps recurring and needs a procedure is a candidate for `/sattva:distill`.
9. **Read-only** towards sources: plans, verify.md and notes are never changed by evolve.
10. **Ownership** — evolve writes only `.claude/rules/**` and `docs/sattva/evolve-log.md`. Mode skills also writes
    skills/**, agents/** and the `## [Unreleased]` lines of `CHANGELOG.md` of the Sattva repository; its log lines are written by feedback.mjs evolved.
