---
name: review
description: "Sattva: read-only code review of staged changes, a pull request (gh pr diff) or everything since a git ref — correctness, security, performance, project rules and architecture. Every finding carries severity, file:line, a Repro and a fix; an independent validator in a clean context ALWAYS re-checks them (keep / modify / drop, severity changes), unproven ones go to Unconfirmed. `rules [ref]` checks only the project's MUST / MUST NOT rules over the diff, without a plan (S changes), one line per rule with every violating file:line, plus suggested rule updates for /sattva:evolve. `--coupling` adds an opt-in module-coupling lens (boundaries and dependency direction, each claim with file:line). Use for 'review code', 'check my code', 'review PR', 'is this code okay', 'check the rules', and on L changes after /sattva:verify."
argument-hint: "[PR number | PR url | branch/commit/tag | rules [ref] | empty = staged] [--coupling]"
allowed-tools: Read Glob Grep Agent AskUserQuestion Bash(git *) Bash(gh *) Bash(node *feedback.mjs*)
model: opus
effort: high
disable-model-invocation: true
---
<!-- derived from ai-factory@2.19.0 skills/aif-review/SKILL.md, coverage-first and PR pinning from ai-factory@2.20.0 (MIT); see THIRD_PARTY_NOTICES.md -->

# Review — code review with an independent validator

Review the change for correctness, security, performance and project rules. **Read-only**: it changes nothing in the
repository — no file, no code, no context file; only dispatch, when it is on, writes its prompt (`prompt_file`, manual
mode) or answer (`output_file`, `auto`) to Claude's settings folder. The external CLI is requested to only read, but that
is not guaranteed. Findings that survive an independent re-check are what the user sees.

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

**Feedback.** If the context has a `Sattva feedback: on` line, write the self-report it describes only when the owner asks, before the closing summary — never by itself (skill: `review`).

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

## Step 0 — Project context

Read, in this order, what exists: `CLAUDE.md` and `.claude/CLAUDE.md`; `docs/architecture.md`; `.claude/rules/**/*.md`
(rules with `paths:` apply only to matching files); `AGENTS.md`. MUST / MUST NOT lines are project rules. If an active plan exists (newest `docs/sattva/*/plan.md` with Status draft,
approved or implementing), read it and its intent — the review is also judged against what was asked.

## Step 1 — Get the diff

Take the diff from one of three inputs. Remember the exact diff text — the validator gets it verbatim.
**`--coupling` first.** A standalone `--coupling` token anywhere in the argument switches the coupling lens on; remove
every such token before routing (repeats change nothing), then route the rest as below. A substring inside a URL or
ref is not the flag. The lens is never turned on automatically — only by this token.
The first word `rules` switches to the **rules check** instead (Step R); the rest of the argument is its ref.

- **Empty → staged.** `git diff --cached`; if nothing is staged, `git diff` (say so in the report).
- **Digits, `#N` or a PR URL → PR.** Pin the change first — see **PR source** below. Pass a URL to `gh` as is, so the
  repository comes from the URL, not from the current checkout.

**PR source (PR mode only).** The review binds to one exact commit of the PR, never to a moving branch or to your disk.
Read-only: never check out, fetch, switch branches or run code from the PR.

1. **Pin.** `gh pr view <N|url> --json number,url,title,body,baseRefName,headRefName,baseRefOid,headRefOid` → keep the
   full `headRefOid` and `baseRefOid`. Then `gh pr diff <N|url>`; this text is the reviewed diff.
2. **Context from the pinned commit.** Callers, callees and tests around a hunk come from `headRefOid`, not from disk
   (your checkout may be another branch): `git show <headRefOid>:<path>` when `git cat-file -e <headRefOid>^{commit}`
   succeeds; otherwise `gh api -H "Accept: application/vnd.github.raw" "repos/<owner>/<repo>/contents/<path>?ref=<headRefOid>"`.
   Neither works for a file → it is unavailable context: say so under **Sources**, and do not judge that file from disk.
   A local copy that differs from the pinned one is a discrepancy to note, never evidence.
3. **Freshness.** After the review, `gh pr view <N|url> --json headRefOid` again. A different SHA means the PR moved during
   the review (the diff may mix two versions): Gate at least `warn`, say `PR moved: <old7>→<new7>, re-run`. The check
   failed → freshness unknown, also at least `warn` — unknown is never fresh.
- **Anything else → ref.** `git rev-parse --verify <arg>`; invalid → do not fall back silently, ask: review staged
  instead / cancel. Valid → `git log --oneline --reverse <ref>..HEAD` (empty → say so and stop); more than 20 commits →
  ask: all / last 20 / cancel. Review the net change `git diff <ref>...HEAD`, then each commit with `git show`: does the
  message match the change, is it atomic, did this commit introduce an issue.

A branch literally named like a PR number is read as a PR — an accepted compromise. Exception: bare digits of 7+
characters that `git rev-parse --verify <arg>^{commit}` resolves locally are an abbreviated commit hash → ref (say so
in one line); `#N` and URLs stay PRs. Empty diff → `Nothing to review.`

## Called from /sattva:verify (sweep)

On an L plan, `/sattva:verify` runs this review once, as a finder agent, beside its verifier (its
`references/SWEEP.md`). The prompt names a base (and maybe `-- <files>`). Then: do Step 0, then Step 2 and Step 3 over
`git diff <base>` (committed + uncommitted) — with `-- <files>` only over those files. Return only the
`### Item N (section: critical|suggestion)` blocks of Step 4 (behavioural impact, `file:line`, Repro, fix, severity,
the confidence marker) and the Context gates lines. Do not run the validator (verify runs Step 4 from its main context),
write no Step 5 report, show no menu and no `Next:`, start no agents, write no files. No --coupling: the sweep never
applies the coupling lens. The verifier's output is never
passed to you, and yours never reaches it. The rest of this skill is unchanged.

## Step R — Rules check without a plan (`/sattva:review rules [ref]`)

For an S change, which has no plan and so no verify: only the project rules, nothing else. Read-only like the rest.

1. **Diff.** A ref → `git rev-parse --verify <ref>`, then `git diff --name-only <ref>...HEAD` and `git diff
   <ref>...HEAD` (invalid → ask: check staged instead / cancel). No ref → staged; nothing staged → the working tree;
   still nothing → the branch against its base (`git merge-base HEAD main`, or `master`). Empty → `Nothing to check.`
2. **Rules.** The MUST / MUST NOT lines from Step 0 (`CLAUDE.md`, `.claude/CLAUDE.md`, `docs/architecture.md`
   dependency rules, `.claude/rules/**/*.md` with their `paths:`, `AGENTS.md`; fallback files only for AI Factory
   projects). None found → `Rules gate: not checkable — no MUST / MUST NOT rules`, suggest `/sattva:setup`, stop.
3. **Check — the same way as the Rules gate of `agents/verifier.md`.** List the rules first, then check each rule
   across every changed file before moving to the next. One line per rule:
   `rule <source:line> — pass | fail — <file:line>; <file:line>; … | n/a — <why>`; **every** violating `file:line` goes
   on that rule's line — never stop at the first violation. A clear violation of explicit rule text is `fail`; a rule
   whose `paths:` match no changed file is `n/a — no matching files`.
4. **Suggested rule updates.** What the diff shows the rules miss or get wrong: a convention the change follows that no
   rule states, a rule the change contradicts on purpose, a rule too vague to check. One line each:
   `<add | clarify | drop> — <rule text or source:line> — why: <file:line>`. They are proposals for
   `/sattva:evolve`; this skill never edits a rule file.

With `--coupling` in the argument, print one line `WARN [coupling]: --coupling ignored in rules mode` at the top of the
report and go on without the lens.

Report (no validator — every line already carries its `file:line`):

```text
## Rules Check

Scope: <staged | working tree | <ref>..HEAD | branch vs <base>> · files: <n> · rule sources: <list>
Rules gate: 🟢 pass | 🔴 fail — <k> violations in <r> rules | ⚪ not checkable
rule <source:line> — pass | fail — <file:line>; … | n/a — <why>
…
### Suggested rule updates
<lines | none>

Blocked on me: <decisions only the user can take | none>
Changed: none (read-only)
Found: <k violations in r rules; s suggested rule updates>
```

Menu (see Choice at the end): `fail` → `Fix the violations here` (Recommended; read `${CLAUDE_SKILL_DIR}/../fix/SKILL.md`
and follow it with the failing rule lines as the problem — all of them in one pass) · with suggestions → `Turn the
suggested updates into rules — /sattva:evolve` (it reads them from this session; every rule still needs its own
yes) · `Stop here`. A `pass` with no suggestions → no menu; `Next: commit`.

## Step 2 — Review

For every changed hunk read the surrounding code (callers, callees, tests) before judging — in PR mode from the pinned
commit (PR source, step 2). Checklist:

- **Correctness** — logic errors, edge cases, null/undefined, error handling, type safety, off-by-one, state and ordering.
- **Security** — injection (SQL, command, XSS), auth/authorization, CSRF, sensitive data in code or logs, input
  validation, secrets. For a deep pass on L/auth/payments suggest `/sattva:security`.
- **Performance** — N+1 queries, memory leaks, inefficient algorithms, missing indexes, unbounded payloads/loops.
  A performance finding can be handed to `/sattva:optimize perf <the spot>` to measure and fix it.
- **Project rules and best practice** — MUST/MUST NOT from Step 0, duplication, dead code, naming, magic values.
- **Tests** — new behaviour without a check, edge cases untested.
- **Coupling (only with `--coupling`)** — read `${CLAUDE_SKILL_DIR}/references/COUPLING.md` completely and apply it to
  the boundaries the diff touches: producer → shared knowledge → consumer, each with `file:line`.

**Context gates (read-only).** Compare the change with `docs/architecture.md` (module boundaries, allowed dependency
directions) and the rule files: an explicit violation is `ERROR` (blocking), a soft inconsistency or a missing optional
file is `WARN`. Gates only report; this skill never edits those files.

## Step 3 — Findings

**Coverage over filtering.** At this stage the job is coverage, not filtering: report every issue you found, including
the ones you are unsure about or judge minor. Do not omit a finding because it feels small or unproven, and do not
self-censor to fit "only important issues" or "be conservative" framing — the validator in Step 4 ranks and filters.
Coverage is not padding: never invent an issue you did not find; no findings is a valid result.

Each finding is a short block, in this order: **behavioural impact** (what breaks for the user or downstream code) ·
`file:line` (the closest anchor in the diff) · **Repro** (a concrete input, command or call sequence and where the
failure is visible — "if X is called with Y, Z happens at `path:line`") · **fix** (a concrete edit) · severity.

Severity — read `${CLAUDE_SKILL_DIR}/references/SEVERITY.md` when unsure. **critical** = merge-blocking (data loss,
security regression, broken correctness on a path real users hit, downstream break). **suggestion** = non-blocking
(clarity, micro-performance, missing log, future refactor, a test gap that hides no active bug).

With `--coupling`, a coupling finding starts with `[coupling]` and maps its fields as `references/COUPLING.md` says; it
goes into Critical or Suggestions like any other finding — no section of its own.

**Confidence marker.** Severity and confidence are separate. Severity picks the section by the impact of the behaviour
*assuming the finding is true* — an unsure potential blocker still goes to Critical. A finding you are not sure about —
you suspect it but cannot fully walk the trigger — ends with exactly one marker, `(confidence: low)` or
`(confidence: medium)`, and its Repro is your best candidate trigger. Sure findings carry no marker. Never park an
uncertain finding in `Unconfirmed` or `Open questions` yourself: only the validator moves an item to `Unconfirmed`, so
every claim goes through it. Litmus test: an item that asserts something about the change that could be true or false
("is it intended that X leaks the connection?") is a finding, not a question; `Open questions` holds only real
clarifications with no claim of their own.

## Step 4 — Validate (always, in a clean context)

Number findings `Item 1…` — critical first, then suggestions — under `### Item N (section: critical|suggestion)`.
`Unconfirmed`, open questions, positive notes, context gates and commit-structure findings (commit message, atomicity) are
not validated. Empty list → skip the validator (hidden = adjusted = reclassified = 0).

Launch a **fresh** agent: `subagent_type: "sattva:review-validator"`. The prompt carries, inline: the instructions path
`${CLAUDE_SKILL_DIR}/references/VALIDATOR.md` ("read it completely and follow it exactly"), the severity rules path
`${CLAUDE_SKILL_DIR}/references/SEVERITY.md`, the project-rule files, the reviewed diff verbatim, the items — **not** your
reasoning. In PR mode add the pinned `headRefOid` and, verbatim, the excerpts from that commit the findings rely on (the
validator cannot run `git show`). With `--coupling`, add the path `${CLAUDE_SKILL_DIR}/references/COUPLING.md` to the
validator prompt, so `[coupling]` items are judged by the same lens. Read `${CLAUDE_SKILL_DIR}/references/CHECK-MODE.md` for how to parse the answer and what to do on failure.
In short: `keep` unchanged · `modify` → replace the text, adjusted += 1 · `drop` → remove, hidden += 1 · `Severity:` may
move an item to the other section (suffix ` [validated: promoted from Suggestions]` / `[validated: demoted from Critical]`,
reclassified += 1) or to `unconfirmed` (the concern may be real but no trigger could be shown). A confidence marker
is resolved here: `keep` / `modify` confirm the item and the marker is removed; `drop` refutes it; `unconfirmed` moves it.

Fallbacks: a malformed block → treated as `keep`, and a line `WARN [validator]: validator response for item N was
malformed, kept as-is`; the whole call failed → every item kept, no counters, and the line
`WARN [validator]: validator failed (<reason>), all items kept as-is` — never present unvalidated findings as validated.
An item that still carries its confidence marker after this step was never judged: it stays with its marker, and the
Gate reports the failure itself (CHECK-MODE.md, "Gate after validation") instead of guessing whether it is real.

**Second opinion (dispatch).** Not in the verify sweep (verify dispatches for itself). As one Bash command of its own,
in the background: `node "${CLAUDE_SKILL_DIR}/../verify/scripts/dispatch.mjs" review --json …` with the exact target
this review read:
- staged → `review --json --diff staged [--plan <plan path>]`;
- nothing is staged, so the review read `git diff` → `review --json --diff unstaged [--plan <plan path>]`;
- a ref → `review --json --base <ref> [--plan <plan path>]`, the ref of the reviewed `<ref>...HEAD` (`last 20` → `HEAD~20`);
- a PR → `review --json --base <baseRefOid> --head <headRefOid>`, the pinned full ids, never with a plan.

Follow `${CLAUDE_SKILL_DIR}/../verify/references/DISPATCH.md` (no result, a refused call → one line, no retry, go on).
`noop` → nothing but its `notice`, if any. A PR whose commits are not in the local git → `Dispatch: skipped — pr-not-local`
(nothing is fetched). Its findings are never validated items and never move the Gate: confirmed ones go under
`### Second opinion` for the human.

## Step 5 — Report

```text
## Code Review

Scope: <staged | PR #N @ <head7> | <ref>..HEAD> · files: <n> · Risk: 🟢 Low | 🟡 Medium | 🔴 High
Sources: <PR mode only: head <headRefOid> · base <baseRefOid> · context read from <local git objects | GitHub API> ·
unavailable: <files | none> · freshness: <unchanged | moved <old7>→<new7> | unknown>>     ← omit in other modes
Gate: pass | warn | fail        ← fail if any Critical remains, a context gate is ERROR or a marked item is left unvalidated; warn if only Suggestions/WARN
Validated: <hidden> hidden · <adjusted> adjusted · <reclassified> reclassified     ← or the WARN line
Coupling: <n> findings | no violations at the touched boundaries     ← only with --coupling

### Context gates
<Architecture / Rules — WARN or ERROR with the cited line, or "none">

### Critical
<finding blocks>
### Suggestions
<finding blocks>
### Unconfirmed
<items the validator moved here: what is suspected, why no Repro could be shown, what to run to confirm — not defects, not counted in Gate>
### Open questions
<open questions to the author>
### Positive notes
### Second opinion
<only with dispatch on: differences from the second opinion, each `confirmed` / `not confirmed`, or "<agent> agrees" — not counted in Gate>

Dispatch: <manual — <agent> | <agent>: agrees | <agent>: <n> differences | skipped — <reason> | error — <reason>>  ← DISPATCH.md; noop → none, or `Dispatch: <notice>`
Blocked on me: <ERROR gates, decisions only the user can take | none>
Changed: none (read-only) | <prompt_file> (manual) or <output_file> (auto) — dispatch's file in Claude's settings folder
Found: <n critical, m suggestions, k unconfirmed>
Next: fail → fix the critical items (`/sattva:fix` or by hand) and re-run; warn/pass → commit.
```

With `--coupling`, `<n>` = `[coupling]` items left in Critical + Suggestions after Step 4; items moved to Unconfirmed
are not counted; 0 → `no violations at the touched boundaries`.

## Style

Be constructive, not critical; explain the "why"; show code when it helps; acknowledge good code; prioritize by
importance; ask questions instead of assuming. Output in the user's language.

## Gates

An active draft plan blocks code edits — this skill edits nothing, so it runs under any gate. To lift a gate set
`Status: abandoned` or `SATTVA_GATES=off`. If GitHub MCP is configured, posting review comments is a separate step the
user asks for; this skill never posts anything. Context is heavy after a review — suggest `/clear` or `/compact`.
