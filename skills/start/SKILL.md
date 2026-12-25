---
name: start
description: "Sattva: size a change as S, M or L and route it — S (diff in one sentence) → code + check, no intent, no plan; M (one clear approach) → short plan with 3-line Risks; L (several decisions, data, security, other teams' modules) → intent → plan → implement → verify. Picks the model per stage, caps exploration, and asks for the cost line in the report. Use at the start of any task: 'start', 'what level is this', 'how should we do this'."
argument-hint: "[--rush | --agent] <task in your own words | path to intent.md>"
allowed-tools: Read Glob Grep Bash(git *) AskUserQuestion Task Bash(node *feedback.mjs*) Agent mcp__ccd_session_mgmt__send_message Bash(node *rush.mjs*) Bash(node *collect.mjs*)
---

# Sattva · start — balance quality, tokens and time

Ceremony must match the change. Anthropic's best practices: "If you could describe the diff in one sentence, skip the
plan." The playbook's full chain (intent → plan → code → verify) pays off only when decisions are open.

**Output rendering.** Report and summary templates in code blocks below show structure only. Render them as Markdown —
headings, tables, **bold** labels, bullet lists — never wrapped in a code block (it shows as a monospace wall); keep paths
and commands in `inline code`.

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

**Feedback.** If the context has a `Sattva feedback: on` line, write the self-report it describes only when the owner asks, before the closing summary — never by itself (skill: `start`).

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

## 1. Size it (agent proposes, human confirms)

Look only at what you can see cheaply (the task text, file names, one or two searches). Then propose a level:

| Level | Signs | Route |
|---|---|---|
| **S** — light mode | the diff fits in one sentence; one file or a few lines; no decision for the user; behaviour is covered by an existing check | do it directly, run the check, report. No intent, no plan file. A bug → `/sattva:fix` (S mode) |
| **M** | one obvious approach; several files; no open user decisions; no data migration, no auth/security, no other team's module | `/sattva:plan <task>` → Approve → `/sattva:implement` → `/sattva:verify` (bug: `/sattva:fix`, plan-first mode) |
| **L** | several decisions the user owns, **or** data/schema/migration, **or** security/auth/payments, **or** a module owned by others, **or** an unclear "done" | `/sattva:intent` → `/sattva:plan <intent>` (runs `/sattva:check`) → Approve → fresh session → `/sattva:implement` → `/sattva:verify` |

Any single L sign makes it L. Unsure between two levels → propose the higher one and say why in one line. Decisions
already closed in a grill still count as "several decisions the user owns" — they belong in a signed intent, so the
level stays L. Production, secrets and other people's access are L however small the code change is.

No `CLAUDE.md` in the project (root or `.claude/`)? Add one line to the answer: "No CLAUDE.md — `/sattva:setup`
creates it (stack, commands, rules) after your yes." Do not block and do not run it; on S add nothing else.

Ask once: `Level: M — <one-line reason>. OK / S / L?` (AskUserQuestion, recommended first). The human's answer wins;
record the level in the plan header or the report.

**An active plan already exists.** Active plan = the plan.md of the newest task folder under docs/sattva/ — newest by the date prefix of the folder name, ties broken by the plan.md modification time — whose Status is draft, approved or implementing. If this is a different task → ask once: continue that plan, or mark it `Status: abandoned` and start
this one (after `abandoned`: `node "${CLAUDE_SKILL_DIR}/../implement/scripts/owner.mjs" release --any <that plan>`). Its gates (no edits while draft, no push before verify) apply until you choose.

**The task already has an intent or a plan.** Only record the level; create no new artifacts. If the user picked M while
an intent exists for the task and then runs `/sattva:intent`, warn that this is an L route and offer L.

**External irreversible actions** (submitting an application or a domain, live payment settings, deploy, DNS, mailings)
only after their prerequisites are explicitly checked (e.g. legal pages, test mode passed). Repeat the warning even if
the user picked the risky option (lesson: a domain was submitted to a payment provider before the legal pages existed).

## 2. Budget per level

| | S | M | L |
|---|---|---|---|
| Exploration | ≤ 2 searches/reads before acting | ≤ 1 Explore subagent sweep | Explore subagents as needed, facts only |
| Model | session model, low effort | judge (strongest — Opus) plans · orchestrator (mid — Sonnet) implements · mechanics: a script or command for fixed steps, the cheapest model (Haiku) when an LLM must read or look up | judge (Opus): grill, intent, plan, check, the verifier · orchestrator (Sonnet): implement, the verify run · mechanics: scripts; Haiku for Explore and fact lookup |
| Artifacts | none — the commit message is the record | `plan.md` | `intent.md`, `plan.md`, check report |
| Effort | low | plan, fix: high · implement: low–medium | grill, intent, plan, check, verify: high · implement: low–medium · fix: high |
| Review | the check's output | `/sattva:verify` | `/sattva:check` before approve + `/sattva:verify` |

Roles, not model names: in Claude Code judge = Opus, orchestrator = Sonnet, cheapest = Haiku. A skill's `model` applies
only when a person runs the skill with `/name`, and only for that turn. When Claude runs the skill itself, the session
keeps its model. Set a subagent's model in the call or in its agent file.

`effort` in a skill's frontmatter applies only for the turn the skill is invoked; for multi-turn plan/grill/check
sessions set `/effort high` for the session.

**Economy mode.** With the plugin option `economy` on, the Sattva mod sets the model itself: each stage runs on the model
of the table above (a stage's `model:` in its SKILL.md is the source), the level follows the stage started at the top level (a typed command or a pick in a menu): an Opus stage raises it, `/sattva:implement` and `/sattva:fix verify` bring it back to Sonnet, other Sonnet stages (verify, docs, …) leave it, and a stage started inside another stage never changes it; a subagent gets its model from its agent file or from the stage it runs, and a model you pick by hand during the session is not
touched (a pick made before the session's first message, or right after /clear, looks like the starting model, so the stage model applies). `/sattva-economy off` turns it off for the session; the band shows `economy · <model>`, and when the step runs on another model than the picker's it names both (`economy · sonnet — step; picker opus`), as `/sattva-economy status` does: the status line at the bottom of the app always shows the picker's model. With the option off
nothing here changes, except two rules that hold with or without it: an orchestrator session (one that runs
`/sattva:sessions`, gets side-session events or starts Sattva child sessions) runs on Sonnet, and an Opus stage typed in
its chat does not raise it; `/sattva:start --agent` or the first stage of a rush chain brings the main session back to
Sonnet — the driver is on Sonnet, each of its stages on the model of the table. A model you pick by hand still wins. With it on, a `start_session` child for `/sattva:implement` or `/sattva:fix verify` gets
`model: sonnet` (the mod adds it when the call has none); an Opus-stage child gets no `model` and its own mod raises it.
A merge conflict and the release decision go to a subagent: `subagent_type: "general-purpose"`, `model: "opus"`.
Re-runs of verify are not this mode's: they stay as verify decides them.

Exceeding the exploration budget is allowed only after saying why in one line. Re-size up (S→M, M→L) as soon as a sign
from the higher row appears — say so; never re-size down silently.

## 3. Route

- **S** — no files. Make the change, run the check named in the table, report. A bug that needs a regression test is
  `/sattva:fix` (S mode).
- **M** — `/sattva:plan <task in your words>`: it writes `docs/sattva/<YYYY-MM-DD>-<slug>/plan.md`, infers the
  Settings (tests, logging, docs) from the repo instead of asking, asks the three risk questions and Approve / Adjust.
- **L** — `/sattva:intent <idea>` (grill → intent.md → human reads and accepts), then `/sattva:plan <intent path>`,
  which runs `/sattva:check` (analyzer + validator in clean contexts) before Approve.
- **`--rush`** (deadline mode: after Approve the chain implement → verify → fix → verify runs by itself, judgement stages on the
  judge model, implement, verify and fix after verify on Sonnet, all with high effort — `../implement/references/RUSH.md`): M → `/sattva:plan <task> --rush`; L →
  `/sattva:intent --rush <idea>`; S → one line "rush не нужен на S" and the S route. The level question stays one;
  the flag is not part of the task text.
- **`--agent`** (agent mode: after the human signs the intent, plan → check → Approve → implement → verify runs by
  itself; it may be started by a message of another session): the argument is a path to intent.md or to its folder
  (a folder becomes `<папка>/intent.md` first, and that path goes on — `rush.mjs` on a folder fails with EISDIR) →
  read `${CLAUDE_SKILL_DIR}/../implement/references/RUSH.md` and follow its § Agent; no level question (an intent is
  L). The argument is task text → the L route `/sattva:intent --agent <idea>`; S → one line `agent не нужен на S`;
  M → one line `--agent только с подписанным intent: /sattva:intent --agent <idea>`. On the `--agent` route the
  question about an active plan (§ 1, "An active plan already exists") goes not through AskUserQuestion but by
  RUSH.md § Agent item 6 (a question to the parent, `Waiting for you`) when there is a parent.
- **Where the other skills switch on.** Not separate steps — each is pulled in by the stage that needs it: L with
  security/auth/payments/PII → `/sattva:plan` adds a threat block and a `/sattva:security <scope>` task, and
  `/sattva:verify` requires its result; `docs — yes` → `/sattva:implement` runs `/sattva:docs update`;
  `docs/architecture.md` exists → `/sattva:verify` runs the architecture gate (`/sattva:architecture` creates that
  file); L → `/sattva:verify` recommends `/sattva:review` before push; a new project → `/sattva:setup`,
  later `/sattva:dockerize` and `/sattva:ci` on request. S gets none of these.
- After Approve: commit, then a **fresh session** (`/clear`, not `/compact`) → `/sattva:implement <plan>` on Sonnet →
  `/sattva:verify <plan>` in a fresh session. Until verify passes, `git push` / `gh pr create` are closed by the hook (a cloud session may push its work branch).

## 4. Report — always

End every level with:

```text
Level: <S|M|L> · checks: <command → result> · cost: $<X> (from /cost) | cost: not measured
```

You cannot see your own spend; ask the user to paste `/cost` if they want the number, otherwise write `not measured`.
Reference costs measured on the test bench (2026-10-11): small edit USD 3.9–10.2, plan from ready requirements USD 6, full
chain with a separate spec USD 30 — the reason S and M exist.
