---
name: feedback
description: "Sattva: agent feedback — the summary of what agents said about the text of Sattva skills (all projects on this machine, repeated problems with counts), and the feedback judge that checks a task's self-reports against the traces of its work. `/sattva:feedback` = summary; `judge` with a plan path or `judge` (this session) = the judge on request; `report` = the self-report of this session, on request; `auto` with a plan path = the judge on request, only when the signals call for it. Off by default (plugin option `feedback`). Use for 'feedback summary', 'what do agents find unclear in the skills', 'judge this task'."
argument-hint: "[summary [--since X.Y.Z] | report | judge [<plan path>] | auto <plan path>]"
allowed-tools: Read Glob Grep Agent AskUserQuestion Bash(node *feedback.mjs*) Bash(git *)
model: sonnet
---

# Sattva · feedback — what agents say about the skill texts, and a judge that checks it

The chain skills (start, intent, plan, check, implement, verify, fix, review) write a short self-report about the text of
the skill they followed when the plugin option `feedback` is on and the owner asks for it (`/sattva:feedback report`) — never by themselves. The reports sit in `~/.claude/sattva-feedback/<project>/feedback.jsonl`
on this machine and go nowhere else. This skill reads them. **The script does the counting, you carry out:** `scripts/feedback.mjs`
(`summary`, `signals`, `add`) is mechanical and has no model; the only judgement here is the `sattva:feedback-judge` agent.
Never edit a skill, the plan or a record: a finding is for the plugin's author to read.

The script is `node '${CLAUDE_SKILL_DIR}/scripts/feedback.mjs'` — always in single quotes (the path may hold a space, a `$` or a backtick; a `'` inside the path is written `'\''`).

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


## Modes

Read the arguments:

- no arguments, or `summary [--since X.Y.Z]` → **summary**;
- `judge <plan path>` → **judge by task**;
- `judge` without a path → **judge by session**;
- `report` → **self-report on request**;
- `auto <plan path>` → **auto** (on request; judges only when the signals call for it).

**Off.** `report`, `judge` and `auto` need the option: while the context has no `Sattva feedback: on` line, answer with the
single line `feedback is off — enable the plugin option "feedback"` and stop. `summary` always works (it
reads what is already on disk). Do not read the environment yourself: with `SATTVA_FEEDBACK=on` the SessionStart hook
prints that line anyway.

## Summary

Run `node '${CLAUDE_SKILL_DIR}/scripts/feedback.mjs' summary [--since X.Y.Z]` and show its Markdown as it is — no rewording,
no suggested fixes (the author reads the table and decides). Rows under `Candidates — skill text (judge)` are the ones worth
a look first; `Self-reports of unjudged tasks` are the agents' own words, not yet checked. `Coverage` says whether the reports
were written at all: per chain skill, in how many sessions that started with feedback on it ran, and in how many of those its
self-report exists — self-reports are written only on request (`report`), so `missing` mostly means nobody asked. An error line → show it, stop.
In the Sattva repository the last line may be `Sattva feedback: <skill> has <n> skill-text findings of the judge to take — run /sattva:evolve skills <skill>`:
show it as it is — it is a count, not a fix; the fix is proposed only by `/sattva:evolve skills`.

## Self-report on request

For each chain skill this conversation ran (start, intent, plan, check, implement, verify, fix, review), write its
self-report by the instruction of the `Sattva feedback: on` block of the context — kinds, line format, rules and the
`add` command, one `add` per skill, `--skill` = that skill. None ran → the single line `no chain skill ran in this
session`. Print the lines `add` printed, then `Next: /sattva:feedback judge`.

## Judge by task / by session / auto

1. **Signals.**
   - `judge <plan path>` → `node '${CLAUDE_SKILL_DIR}/scripts/feedback.mjs' signals "<plan path>"`.
   - `judge` → the id is in the `session: <id>` line of the context; no such line → one line
     `no session id — run /sattva:feedback judge <plan path>` and stop. Then `signals --session "<id>"`.
   - `auto <plan path>` → `signals "<plan path>" --auto`.
   An `error` line from the script → show it as one line and stop.
2. **Is a judge needed?** Take the last line of the output, `judge: yes — <reasons>` or `judge: no — <reason>`.
   - `judge: no — already judged <id>` or `no — task already judged <id>` → one line saying so; do not run the judge again on the same data.
   - `auto`: run the judge only when the line says `yes` **and** the plan header has `Level: M` or `Level: L` (S never judges
     by itself). Otherwise one line `Sattva feedback judge: not needed — <reason>` (`clean run`, `level S`, `already judged`) and stop.
   - `judge` on request: run it unless the line says `already judged`; the thresholds (`yes`/`no — clean run`) do not apply to a request.
3. **Call the judge** — Agent, `subagent_type: "sattva:feedback-judge"`. The prompt holds facts only, no opinion of yours:
   the plugin root (`${CLAUDE_SKILL_DIR}/../..` as an absolute path), the plan path and the intent path of the task folder
   (or the session id), a line `Language: <the language of this conversation>`, and the `signals` output word for word.
4. **Store the answer.** Pipe the agent's lines to the script, nothing added or reworded:
   `node '${CLAUDE_SKILL_DIR}/scripts/feedback.mjs' add --kind judge --skill feedback --task "<task folder name|->" --session "<id|->" --hash <hash from the signals> --tokens <total_tokens of the Agent result> <<'EOF'` … `EOF`.
   Use the Bash tool. If a line of the answer holds a literal command that pushes to git or opens a PR, write "push" / "PR" in
   its place first: the push gate scans the whole command text.
5. **One line to the chat** — the line(s) `add` printed (`Sattva feedback judge: <n> findings → <file> (<id>)`) — a second
   line, when present, is the Evolve offer: show it as it is. The file is outside the working directory: give its path as
   plain text, never as a link.

**The judge failed** (the Agent returned an error, timed out, or gave not a single line of the format): one line
`Sattva feedback judge: error — <reason>`, no record is created, the work goes on. The script says the same itself when
`add --kind judge` gets no parseable line. Feedback never blocks anything and never changes a verdict.

## What closes the answer

- **Called by another skill** through the Skill tool (`auto` or `judge` from another skill): print the line(s) — `add`'s (with the
  offer line when present), `not needed` or `error` — and nothing else: no `Next:` and no menu, so the calling skill keeps the end of its own answer.
- **Run directly by the user:** the line (or the summary), then the `Next:` line. After a summary: with the offer line,
  `Next: /sattva:evolve skills <skill>` from that line; otherwise `Next: /sattva:feedback judge <plan path>`
  for a task with unjudged self-reports, or `Next: nothing now — waiting for more runs`. One sensible next step → no menu.
