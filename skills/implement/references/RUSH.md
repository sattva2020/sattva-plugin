<!-- original Sattva file (MIT) -->

# Rush — the chain after Approve runs by itself

Read this file only when the plan header has `Pace: rush` or `Pace: agent`, or you came from
`/sattva:start --agent <intent>` (then § Agent decides). Without that nothing here applies: implement, plan and start
follow their own files as before.

## When

- `/sattva:plan` reads this file right after the approval commit, in the same turn — the chain starts with zero
  commands from the user.
- `/sattva:implement` reads it in Step 0, when the header has `Pace: rush`, the Status is `approved` or
  `implementing`, and the first line of its prompt is not `Sattva rush stage:` — this is how the chain continues after
  an interruption.
- A session whose prompt starts with `Sattva rush stage:` is a **stage**, never the driver: it follows
  `## Stage rules` below and never starts the driver itself.
- `/sattva:start --agent <intent>` reads it and follows `## Agent` — agent mode is rush that starts earlier (with the
  plan stage) and can be started by a message of another session.

`<skills root>` = the parent folder of the base folder of the skill that read this file (`.../skills`). The driver
only drives: every stage runs in a subagent; the driver edits no file, ticks no box and makes no commit.

## Agent

The same driver as `## Driver`, started from a signed intent. It never edits a file either: every stage is a subagent
under `## Stage rules`.

1. **Entry** only from `/sattva:start --agent <intent>`. Run `node "<skills root>/implement/scripts/rush.mjs" agent
   <intent>` (one command of its own, read its line):
   - `agent: unavailable — <why>` → `rush недоступен: <why>`;
   - `agent: refused — plan …` → `Rush остановлен на plan: режим снят (<why>)`;
   - `agent: refused — changed after accept` → `agent: отказ — changed after accept; подпишите заново: /sattva:intent
     accept <intent>` (the text is not the one the human signed; only the human signs);
   - any other `agent: refused — <why>` → `agent: отказ — <why>`;
   - in each of these cases: the line also goes to the parent (when there is one), then stop.
   - `agent: ready` → go on.
2. **Parent.** A run started by a message of another session (`<cross-session-message>`) or by an event of the app
   (`<side-sessions-event>`) or by a prompt that carries the brief of `<skills root>/sessions/references/ORCHESTRATOR.md`
   § 2 (its words `Итог одним сообщением, не больше 10 строк`; the orchestrator's `start_session` starts a child with it)
   → the parent is the session named by the `Sattva: the orchestrator of this session is <id>`
   line of this turn's context (the app's data, `hooks/family.ts`); without that line → the `from` of the
   `<cross-session-message>` that started this run; an event or a prompt with that brief without such a message and
   without that line → no parent. The human typed the command (a prompt without that brief) → no parent, as before,
   also with that line. No parent → everything as in rush: AskUserQuestion in this chat. A parent, but no
   `mcp__ccd_session_mgmt__send_message` tool (`claude -p`, CLI) → the lines for the parent are printed in this chat
   (печатаются в этом чате); the rest as with a parent (a question → `Waiting for you`, no AskUserQuestion). A later message
   `Твой оркестратор теперь <id>` from the parent makes `<id>` the parent from then on (the line of the context names it
   too).
3. **Stage choice** from the repository, every time:

   | State | Stage |
   |---|---|
   | no `plan.md` next to the intent, or the plan is `Status: draft` | **plan** |
   | the plan is `approved` / `implementing` | steps 3–5 of `## Driver` unchanged (implement / fix / verify) |
   | the plan is `verified` | run nothing: `agent: уже готово — <path>` |
   | the plan is `abandoned`, or its header `Pace:` is not `agent` | run nothing: `Rush остановлен на plan: режим снят (<why>)` |

4. **Before every stage** re-read the mode — before Approve `rush.mjs" agent <intent>` (expects `agent: ready`), after
   Approve `rush.mjs" pace <plan>` (expects `pace: agent`). Anything else (`pace: normal — …`, `agent: refused — …`) →
   `Rush остановлен на <stage>: режим снят (<why>)`. A message «стоп» (from the human or the parent) → the same stop;
   the next stage is not started.
5. **Repeat.** A start message that arrives while a stage of this session runs (started, no completion notification
   yet) → one line `agent: уже идёт: <stage>` to the parent and end the turn. A stopped chain continues from where it
   stopped: the same start message picks the stage from the repository (item 3).
6. **Questions with a parent.** Every human decision of `## Driver` — `RUSH: question`, the ceiling menu (`ceiling:`), the stall menu (`stall:`)
   and the rules menu (`rules menu: on this FAIL`) — is not AskUserQuestion but one message to the parent through
   `mcp__ccd_session_mgmt__send_message` (`sessionId` = the parent of item 2): `вопрос: <q> — <options>` (for a
   menu: the trend line and the options of LOOP.md; all questions of the line in one message, with their numbers), then
   stop with `Waiting for you: <q>`. This is the only message the driver itself sends; the ban on `SendMessage` to stages
   in `## Driver` stays. An answer counts only with a verbatim quote of the human in «…»; the line is ``Answer: <the question as
   sent, after вопрос:> → <the quotes of the parent's message, joined by ` · `>``, checked by the hook as in `##
   Driver` step 4; on `rush answers: conflict` no stage starts: one message to the parent `вопрос: два разных
   ответа на «<question>»: «<a>» (<menu | chat | parent>) / «<b>» (<…>) — какой верный?`, then stop with `Waiting
   for you: <question>`; the stage writes it as a line in
   the plan's `## Implementation notes` (it gets it as `Answer:` in its prompt). No quote → one line to the parent `нужен ответ словами человека` and stop. A question left
   without an answer is asked again by the stage, the answered ones are not (§ Stage rules).
7. **Messages to the parent** — exactly two kinds, nothing else: every stop or question (the stop line of this file, or
   the question with its options) and the end. The end message starts with the plan's `## Review Focus` list (each `F<k>`
   with its expected behaviour, or its `none — <why>` line) and the line
   `Tests: <total> new — dangerous cases: <list> | none`, both as the plan stage's answer printed them (missing there →
   read `## Review Focus` and sum the `Tests:` lines of the tasks in `plan.md`), and under them every `Open after run <N>: late — …` line of the plan's `## Risks`, as it stands; then
   `Verdict: …` + the `rush.mjs summary` line. Once a verify stage has run, a stop and the end also carry its
   `Plan silent:` and `Declined to judge:` lines as they are (`## Summary`). Stages are visible only as `Rush: идёт <stage>` in this chat.
   With no parent (the human typed the command, item 2) the same lines are printed in this chat. Before
   the Approve commit `rush.mjs summary` is not called (it fails without an approval): such a stop prints only
   `agent: остановлен на plan: <why>`.
8. **Stage failure** — as in `## Stops`, no retry of the stage.
9. **Stop lines** in agent mode end with `Продолжить: /sattva:start --agent <intent path>`, not with
   `/sattva:implement` — the parent cannot run implement.

## Driver

1. `node "<skills root>/implement/scripts/rush.mjs" pace <plan>` (one command of its own, read its line):
   - `pace: normal — …` → go back to the normal path of the skill that read this file, without a word about rush.
   - `pace: unavailable — <why>`, or you have no `Agent` tool (`no Agent tool`) → one line
     `rush недоступен: <why>` and the normal path: the skill's own `Next:` command for its normal route.
   - `pace: rush` or `pace: agent` → go on.
2. The `/fast` reminder: once per run, also on a resume. The first stage line of the run has it on the same line
   (step 4: `` Rush: идёт <stage> · `/fast` ускоряет вывод на Opus и Fable, включаете вы; на стадии rush он может не действовать. ``);
   a run that stops without a stage prints that reminder text with its stop. Stages never print it.
3. Pick the next stage from the repository, every time (so an interruption anywhere resumes at the right place):
   1. `## Tasks` has a ready task — a `- [ ]` line without `BLOCKED:` whose `Depends on:` tasks are all `[x]` (no
      `Depends on:` = ready) → stage **implement**. Open tasks without `BLOCKED:` remain but none is ready (each waits on
      a task that is not `[x]`) → stop: `Waiting for you: <the BLOCKED ids>` — another implement stage would skip them.
   2. No open task without `BLOCKED:`, `verify.md` next to the plan says `Verdict: FAIL`, the last commit of the branch
      is the commit of that `verify.md` (`git log -1 --format=%H -- <verify.md>` equals `git log -1 --format=%H`) and `git status
      --porcelain` is empty → first `node "<skills root>/verify/scripts/collect.mjs" <plan> --history` from the repo
      root: `ceiling:`, `cause:`, `rules menu: on this FAIL` or `stall:` in it → the stop of step 5 below; otherwise start with the fix
      stage (stage **fix**) — a verify here would print `0 files changed` and judge nothing.
   3. Otherwise → stage **verify**.
4. Before every stage note `git rev-parse HEAD` and the ids of the ready tasks (step 3.1). Run the stage
   (`## Stage prompt`), wait for its answer, read its last line:
   - The `Agent` result says the agent was launched in the background → end the turn with one line
     `Rush: идёт <stage>` — the first one of the run with the `/fast` reminder of step 2 — and continue when its
     completion notification arrives. A synchronous result → print the same line (first one: with the
     reminder) and continue at once.
     A notification that the stage "is waiting on its own background work" is not its answer: wait for the next one. A
     notification about an agent that is not a stage you started → ignore it.
   - Never write to a stage with `SendMessage` and never relay anything between agents: an answer without the last line
     `RUSH:` is a stage failure (below), also when the missing report reached you instead of the stage.
   - `RUSH: done` → step 5. `RUSH: question — <question> — <option 1> / <option 2>` (several: `1) …; 2) …`) → ask
     the human every question of the line (AskUserQuestion, those options, up to 4 questions per call), then run the same
     stage again with one `Answer: <question> → <the pick>` line per answer added to its prompt — the question as it
     was asked and the pick, copied as they are from the AskUserQuestion result (a line break becomes one space). The
     Sattva hook checks these lines against the session record before the stage starts (`hooks/answers.mjs`): a
     refusal `rush answers: put exactly these lines …` → the same `Agent` call again with exactly the lines it prints
     in place of yours, nothing else changed; `rush answers: conflict — …` (the human gave two different answers: the
     menu and a chat message — typed or sent by a reply button, also one that came after the menu — or two messages)
     → start no stage: ask the same question again (AskUserQuestion), its text as it was asked, with every answer the
     refusal quotes, verbatim, as the options; `rush answers: no answer …` → ask the question again; `rush answers:
     no open question …` → the same stage without `Answer:` lines (it asks its own `RUSH: question`, and that opens
     the question). — stages continue from the
     plan's checkboxes and from the answers written in the plan.
     `RUSH: stop — <reason>` → stop: `Rush остановлен на <stage>: <reason>`.
   - A stage failure — the `Agent` tool returned an error, a usage limit, a lost subagent, or the answer has no last
     line starting with `RUSH:` (not a refusal of the Sattva hook that starts with `rush answers:` — the `RUSH: question` item above says what to do with it) → stop: `Rush остановлен на <stage>: <reason>`. A tool refused inside the stage is a
     failure too, reason `tool denied: <tool>`. In `claude -p` (CI, scripts) background stages are stopped 10 minutes
     after the last turn: run it with `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0`.
5. After each stage, by what it printed:
   - plan `RUSH: done`, and git has no commit of the plan with `Status: approved` → stop:
     `Rush остановлен на plan: nothing changed` (in agent mode — `agent: остановлен на plan: nothing changed`).
   - implement `RUSH: done` with `HEAD` and the ready task ids both as noted before the stage → stop:
     `Rush остановлен на implement: nothing changed`. Otherwise → step 3 again.
   - fix `RUSH: done` and `HEAD` as noted before the stage (no new commit) → stop:
     `Rush остановлен на fix: nothing changed`. Otherwise → stage verify.
   - verify printed `delta: since <sha7> — 0 files changed` → stop: `Rush остановлен на fix: nothing changed`.
     Not when it printed `verifier: not called — only the full run is left`: then its `Verdict:` decides, by the points below.
   - verify `Verdict: PASS` or `Verdict: PASS-UNPROVEN` → the chain is done: the summary (`## Summary`), then `Next:` with the options of its `menu:` line — never `Rush остановлен`. Accept, push, release and `/sattva:review` are the
     human's; the driver never picks them.
   - verify `Verdict: FAIL` with `ceiling: reached`, `verifier: not called — ceiling: …`, `stall: reached`, `verifier: not called — stall: …` or `rules menu: on this FAIL` →
     stop: show the trend table of its `--history` lines and ask the human that menu (AskUserQuestion, the options of
     `<skills root>/verify/references/LOOP.md` § The ceiling, § Not converging or § Rules-only FAIL twice); carry the pick out as
     `<skills root>/verify/references/AFTER-CHOICE.md` says. The chain does not resume by itself.
   - verify `Verdict: FAIL` and `--history` prints `cause:` → stop: show the guilty lines and ask the cause menu (AskUserQuestion, the options of
     `<skills root>/verify/references/AFTER-CHOICE.md` § Step 6 options, FAIL with a `cause:` line, without its option `Fix only the code directly here`); carry the pick out as it says.
     The chain does not resume by itself.
   - verify `verifier: not called — nothing to judge` (`BLOCKED` rows wait for the human) → stop with
     `Waiting for you: <its BLOCKED ids>`.
   - verify `not judged — build failed` or `not judged — test failed` for the second time in a row
     (`not judged — touched tests failed` and `FAIL — full run failed` count too: any two of these four in a row) →
     stop: `Rush остановлен на verify: build or test failed twice`.
   - any other `Verdict: FAIL` → stage fix, then verify again.
6. Every stop prints one line `Rush остановлен на <stage>: <reason>. Продолжить: /sattva:implement <plan>`, except
   the stops `Waiting for you: …`, the ceiling menu (`ceiling:`) and the rules menu (`rules menu: on this FAIL`): those
   print their own line or menu only. The cause menu (`cause:`) prints only its menu too. The stall menu (`stall:`) prints only its menu too. After every stop — the summary.

**After a stop.** The plan stays `implementing` with open boxes, and the Stop hook may block the turn with "If you are
implementing: continue them". Answer it with exactly `Next: nothing now — waiting for <what you wait for>` and edit no
file: the work is done only by stages.

## Stage prompt

Call `Agent` with `subagent_type: "general-purpose"`, `model: "opus"`, `effort: "high"`, and nothing else — no
permission setting, no spending limit. With the plugin option `economy` on, and without it in a session the mod marks as a chain driver or an orchestrator, the Sattva mod replaces the model of this call by the stage's own
(`implement`, `verify`, `docs` → Sonnet; the judgement stages stay Opus); the call itself is written as above. The prompt, line by line:

```text
Sattva rush stage: <stage> · <plan path>
Read <skills root>/<stage>/SKILL.md and follow it.
${CLAUDE_SKILL_DIR} in that file means <skills root>/<stage>.
$ARGUMENTS in that file means <plan path>          (fix: means verify)
the active plan in this file means <plan path>     (fix only)
Then read <skills root>/implement/references/RUSH.md, section ## Stage rules, and follow it over that file.
Answer: <question> → <answer>                      (one per answer, only after a RUSH: question; as the hook allows)
<the `Sattva feedback: on` block of your context, verbatim — only if your context has it>
```

The **plan** stage (agent mode) gets the same `Agent` call (`subagent_type: "general-purpose"`, `model: "opus"`,
`effort: "high"`) and the same prompt with `Sattva rush stage: plan · <intent path>` as its first line and
`$ARGUMENTS in that file means <intent path>`.

The file is read from disk, so neither variable is substituted by itself. `fix verify` would otherwise take the newest
plan folder as "the active plan", which may be another plan.

## Stage rules

You are a stage of a rush chain: the driver runs the next stage, the human is not watching.

- No AskUserQuestion, no menu, no `/clear`, no new session. The last line of your answer is exactly one of
  `RUSH: done`, `RUSH: question — <question> — <option 1> / <option 2>`, `RUSH: stop — <reason>`.
- A decision only a human can make → `RUSH: question`: a requirement conflict (`ERROR [requirement-conflict]`), a blocker
  only the human can lift, several behaviours fit a `silent` finding in fix verify (or a `wrong` line that its item 2 names), the plan owner `taken`, `Supersede …?` in fix verify. Leave the plan as it is (ticks and
  commits made so far stay).
- **Questions and answers.** The next run of your stage is a fresh subagent: it knows only the repository and its prompt.
  - Ask everything you can ask now: all open questions that do not depend on each other go in one `RUSH: question` line,
    numbered: `RUSH: question — 1) <question> — <option 1> / <option 2>; 2) <question> — …`. A question that depends on an
    open answer waits for the next run.
  - An `Answer:` line in your prompt → before any other work write it to the plan's `## Implementation notes`:
    `- <YYYY-MM-DD> answer — <question> → «<answer>»`. The question and the answer are copied
    from that line character for character.
  - Before you ask, read the `answer —` lines there: a question answered there is never asked again (two answers to one
    question → the newest line wins). Not for decisions about the moment — plan owner `taken` and `check после 2 кругов`
    are asked each time they come up.
- Optional questions — new project rules at the end of implement, `Add a rule via /sattva:evolve` in fix → the answer
  is "do not write"; put the question as one line in your report.
- A stage menu → take its `(Recommended)` option, except an option the human approves — Accept, Approve, `abandoned`,
  push, release, `/sattva:review`: on those implement and fix answer `RUSH: stop — <the menu>`. One exception: Approve
  in the **plan** stage with `Pace: agent` is picked by the plan item below. An option that runs another stage
  (verify, fix, a clean session) is not run: the driver runs the next stage.
- **plan** (agent mode, `Pace: agent` in the intent): no menu for Approve. The check menu «Apply all / Let me pick /
  Nothing» (`<skills root>/check/SKILL.md`) → `Apply all`. Whether check runs again is decided only by check
  (`check § When a new run is needed`): after `Apply all` it repeats itself in the same turn — do not call it again for
  its findings. Approve is picked by itself when the line
  `Coverage: … · verdict: PASS | FAIL` of the last `/sattva:check` run says `verdict: PASS` and after that run only
  edits that need no new run by that rule were applied (improvements, dependency fixes, or nothing); any other edit after
  PASS is a new round — check runs again. A Coverage line with `not re-checked` never approves. On `verdict: FAIL` the
  findings are applied and check runs again by that rule. Every round «edit → check» counts toward the ceiling, whatever
  its verdict — any round (любой круг): at most `2` rounds (≤ 3 check runs in all — check's own limit, `run` ≥ 3). Ceiling
  reached (the limit menu of check: none of its options is taken, the first one leaves Approve to the human), or a FAIL
  that check does not run again (the plan has nothing to fix, e.g. goal drift, whose fix is `/sattva:intent`) →
  `RUSH: question — check после 2 кругов: <the main finding> — Править вручную / Остановить`. A question for the
  owner of decisions (Clarifications) and each decision of `✂️ Narrows the intent` (Narrow — via /sattva:intent / Keep
  I-n as it is) → `RUSH: question`. Accept, push and release stay `RUSH: stop`.
  A line of the form check still listed after its last run (`⚠️ Form: …`, `plan § Before approval`) never approves either,
  whatever the Coverage line says: `RUSH: question — plan form: <the line> — Править вручную / Остановить`. It is a
  decision about the moment, like `check после 2 кругов`: an `answer —` line does not lift it, it is asked each time the
  line is still listed.
  Right before you set `Status: approved` run `rush.mjs" agent <intent>` again: anything but `agent: ready` →
  `RUSH: stop — <its line>`, no Approve (the intent changed while you planned, and the approval commit would take it in).
- **plan**, questions: no `plan.md` yet → save a draft `plan.md` next to the intent before that `RUSH: question`: the
  header with `Status: draft`, `Pace: agent` and the `Why:` line copied from the intent, `## Original Request` and an
  empty `## Implementation notes` — the next
  run writes the answers there. Look for questions first: the intent's Open questions, the conflicts of the Requirements
  Reconciliation Gate, Clarifications, a `## Review Focus` item whose reasonable behaviours differ noticeably for the
  people who use it — and ask them together. A draft without `## Tasks` is only these saved answers:
  write the full plan into the same file and keep its `answer —` lines; each answer is a source of a Reconciliation row.
- **verify** picks no menu option at all, except `Prove now` with a read-only check on PASS-UNPROVEN. On FAIL — none of
  the fix options (`Fix directly here`, `Fix critical only`, `/sattva:fix verify`): the driver runs the fix stage. On
  PASS / PASS-UNPROVEN — none of the human's options (release, `Push`, Accept). At the end print the line
  `Verdict: <verdict>`, the line `menu: <the Step 6 options joined by ` · `>`, the `ceiling:` / `cause:` / `rules menu:` / `stall:` lines of
  `collect.mjs --history` and the `verifier: not called — …` line of Step 1 when there are any, the lines `Plan silent:` and
  `Declined to judge:` of its Final report exactly as they are, and always end with `RUSH: done`.
- **verify** with `full run — once` (`<skills root>/verify/references/FULL-RUN.md`): `main: conflict …`, `main: not merged …` or a `main: merged …` line with
  `packages:` → the last line is `RUSH: stop — <that line>`, not `RUSH: done`: before Step 1 at once, before the full run
  after the Step 5 commit.
- A search you hand off goes to `Agent` with `subagent_type: "Explore"`, `model: "haiku"`; scripts stay scripts.
- Every `Agent` you call gets `run_in_background: false`; agents that run in parallel are several calls in one message,
  each with `run_in_background: false`. Never end your answer before you have the result of every agent and every
  background command you started: an answer without the `RUSH:` line is a stage failure.
- **verify** with `sweep: due` — first the Skill `/sattva:security <plan> sweep` (with `tasks added` — the same
  `files:` as SWEEP.md), then in one message `sattva:verifier` and the review finder, both with
  `run_in_background: false`; not a line of the security output goes into their prompts
  (`<skills root>/verify/references/SWEEP.md`).
- Never run the driver: the `Pace: rush` / `Pace: agent` item of implement Step 0 is skipped for you.

## Early check

Only the **implement** stage, only in rush. Points: each point of the plan's `## Commit Plan` (no Commit Plan: after
every third task). Skip a point with no task ticked since the last one, and a point after which no open task is left
(every box `[x]` or `BLOCKED:`): the final verify comes next and judges those tasks. At a point:

1. `node "<skills root>/verify/scripts/in-turn.mjs" collect.mjs <plan>` from the repo root, in the foreground with
   `timeout: 600000` (`still running:` → the same command again); keep its lines from `base:` up to `delta:`. `test: not run (no test config)` and the tasks or the project name a test command → run it
   and add the line `second command: <command> → pass | fail — <its last output line>`.
   `touched: … → not run` in the lines → first `collect.mjs <plan> --touched -- <command>` with the files it names, then this same command again.
2. `Agent` with `subagent_type: "sattva:verifier"`, `run_in_background: false`; the prompt holds only those lines, the plan and intent paths, and
   the line `early: Task <a>, Task <b>, …` — the tasks ticked `[x]` since the last point. Facts only, no conclusions:
   nothing of your own reasoning, no past verdicts, no `verify.md`.
3. `wrong` / `missing` → fix now by the class rules of `<skills root>/fix/SKILL.md` (Verify findings mode, points 3–4:
   the whole class, its test by point 4), then one more early check of the same ids — one per point, never a second; what it
   still finds is `left for verify`. A `wrong` line that point 2 of that mode names (its bad result is one of the four cases and neither the plan nor
   the intent chooses the behaviour) is not edited here either: it is `left for verify`, where the fix stage asks (`RUSH: question`).
4. Each `wrong` / `missing` / failing `rule` line (`not proven` is left for verify, no line) → one line in `## Implementation notes`:
   `- <YYYY-MM-DD> early check — Task <n> — <finding> — fixed <file:line> | left for verify`.

The early check never writes verify.md and never commits it; it is not a verify run and does not count in the history
or the ceiling.

## Stops

| What | Line |
|---|---|
| `RUSH: stop`, stage failure, `tool denied: <tool>` | `Rush остановлен на <stage>: <reason>. Продолжить: /sattva:implement <plan>` |
| implement or fix made no commit, or verify `0 files changed` | `Rush остановлен на <stage>: nothing changed` (not with `only the full run is left`) |
| two `not judged` FAIL runs in a row (`touched tests failed` too), or `FAIL — full run failed` as one or both of the two | `Rush остановлен на verify: build or test failed twice` |
| `ceiling:` / `stall:` / `rules menu: on this FAIL` | the trend table and its menu to the human |
| `cause:` | the guilty lines and the cause menu to the human |
| `nothing to judge`, or open tasks remain and none is ready | `Waiting for you: <BLOCKED ids>` |
| `RUSH: question` | AskUserQuestion, then the same stage again (agent mode with a parent: § Agent item 6) |
| the hook refused the stage: `rush answers: …` (not a stage failure) | `conflict` → the same question again with every answer verbatim, no stage (agent mode with a parent: § Agent item 6); `put exactly these lines` → the same call with those lines; `no answer` → the question again; `no open question` → the same stage without `Answer:` lines |
| the mode is gone (`pace: normal — …`, `agent: refused — …`, «стоп») | `Rush остановлен на <stage>: режим снят (<why>)` |
| plan `RUSH: done` without an approval commit | `Rush остановлен на plan: nothing changed` (agent mode — `agent: остановлен на plan: nothing changed`) |

The three `Rush остановлен` lines end with `. Продолжить: /sattva:implement <plan>`; in agent mode every stop line
ends with `. Продолжить: /sattva:start --agent <intent path>` instead.

## Summary

After every stop and at the end of the chain print the `Plan silent:` and `Declined to judge:` lines of the last verify stage as they are, then the line of `rush.mjs summary` —
`node "<skills root>/implement/scripts/rush.mjs" summary <plan>` (`rush: <verdict> · с одобрения <H>ч <M>мин (<sha7>) ·
прогонов verify <n>`) and append `· токены стадий <sum>` — the sum of `subagent_tokens` of every stage result and
completion notification of this run — and `· стоимость сессии: /sattva-status`. The time comes from git commits, so
waiting for the human after a stop is not in it. Dollars are not visible to the agent; `/sattva-status` shows the
session's total.
