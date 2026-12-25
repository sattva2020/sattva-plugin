# Sattva · sessions — the orchestrator's rules

One session leads the others; the owner only signs decisions. These rules hold for the session that runs
`/sattva:sessions` over its child sessions. Scripts decide what they can: `scripts/queue.mjs` (the queue, attempts, marks)
and `scripts/triage.mjs` (the triage). Their files live in the common git folder of this computer and leave it never.

## 1. Queue — what starts after what

- The owner named a task and what it starts after → `node ${CLAUDE_SKILL_DIR}/scripts/queue.mjs add <name> --by owner
  --done "<criterion, up to 160 characters>" --who session|orchestrator|owner --close merge|verified|file|owner
  [--ref <docs/sattva/<folder>/plan.md | a path | a commit>] [--source "<file>#<section>"]
  [--file docs/sattva/<folder>/intent.md|plan.md] [--after <branch|task>]… [--why "<the owner's condition in words>"]`.
  A task a child session or you yourself propose → `--by session`: it waits in the queue, only the owner starts it
  (`list` keeps it in `waiting`; the owner names it → `remove` it and `add` it `--by owner`).
  `<name>` is the task folder's name without the date (`^[a-z0-9][a-z0-9.-]{0,63}$`).
  Only you write the list: a child proposes items in the `Найдено:` and `Осталось:` lines of its report, the owner in words to you.
  Choose how it closes when you write it: `merge` (a session's branch is merged), `verified` (its plan is `Status: verified` in the
  main branch), `file` (a file or a commit is in the main branch), `owner` (only for an action a person does — installing a zip,
  Approve): `queue.mjs close <name> --owner "«<the owner's words, verbatim>»"`. A session's «done» never closes an item.
- A condition is met only by git: the branch has commits of its own and they are in `into` (the branch of the main
  checkout). No branch, or git did not answer → the task waits with «проверить нельзя». A condition in words holds until
  you clear it with `queue.mjs owner <name> --clear`, when the owner's words say it is met. `add` refuses a cycle.
- On every triage, **before** the exit on `same: true`: the `queue` of the triage output (the triage reads and reconciles it). For each
  task in `ready`, while fewer than four sessions live: first `queue.mjs start <name> --check --live <live> --seen <seen>`
  (refused → nothing starts, the refusal goes to «Waiting for you»), then `start_session` with the brief of § 2 in its prompt; success →
  `get_session` of the new session for its branch, then `queue.mjs start <name> <new id> --branch <its branch> --live
  <live> --seen <seen from list>`; the app refused to start it → `queue.mjs hold <name> "<the app's words>" --cmd
  "<the first step's command>"` — the task stands in «Waiting for you» with its command. `start` refused after the session started → `queue.mjs hold <name>
  "<the refusal>"`, and tell the owner. A new task you or the owner name goes through `queue.mjs add`, never straight to
  `start_session`. The output of `queue.mjs list` has `warn` (more than four live) → put that line first in your answer;
  `full: true` → nothing new starts.
- A merged task leaves the queue by itself (`list` marks it `done`); an item closes by its proof on every triage, a lost proof opens it again with the reason (`снова открыт: …`) — a session item starts again only after `reset` with the owner's words; closed items stay 7 days; a task without attempts can be removed
  (`queue.mjs remove <name>`), one with attempts only after `reset` with the owner's words.
- A child's report names a reference with a `## Применение` section → give the section at least one item with `--source <file>#Применение`,
  or `queue.mjs skip "<file>#Применение" "<why not>"`; the summary's line «без пункта» shows the ones nobody took.
- Before your first answer to the owner each day run `queue.mjs digest` and put its three lines at the top of that answer; `digest: уже был
  сегодня` → nothing. The journal is the story of decisions: no script reads it, and the summary is never taken from it.

## 2. The brief of a child session

The block below goes at the end of the prompt of `start_session` and of every task you give a child in free text. The
triage's message (Step 4 of the skill, the `text` of the script) stays its exact template and never gets the brief.
Word for word:

> Итог одним сообщением, не больше 10 строк: `Итог: получилось | не получилось` · `Сделано:` · `Найдено:` · `Осталось:`, подробности в файле, последняя строка `Next:`. `Next:` — для оркестратора: шаг, который пошлёт он; действие только владельца — строкой «владельцу: <команда> — [эта сессия](#<id этой сессии>)» над `Next:` (§ 7). „Не получилось“ — только если не смог закончить; найденные ошибки и FAIL — это результат. Вопросы — текстом, одним списком, с вариантами и рекомендацией, затем закончи ход; меню не открывай, пока владелец сам не пишет в этом чате. Не заканчивай ход ради сообщения о ходе работы. Ответ на вопрос запиши строкой в `## Implementation notes` плана (до плана — в `## Decisions log` intent): `- <дата> ответ — <вопрос> → <ответ> — <кто>: «<дословно основание>»`. Записанный ответ меняют только слова владельца.

## 3. The report

A report in another form, or none at all → read `triage.mjs` and the plan files (ticks, `BLOCKED:`, `verify.md`, the
`Next:` line), never ask the child to write it again. Silence is neither success nor failure.

## 4. Questions

Answer a child yourself only when the answer follows from the task you gave it, a signed intent, an approved plan or the
owner's own words — and quote that place word for word in the answer. Otherwise ask the owner in this chat and send the
child nothing (no «I am asking the owner»). Always the owner's, never answered by you: signing an intent, Approve,
`verify accept`, permissions, new spending of money, publishing, keys, deleting tests, commands only a person can run.
Merging, pushing and releasing only where the owner allowed it in their own words.

## 5. Attempts

- A turn failed, the triage says `stuck`, or the report says `Итог: не получилось` → `queue.mjs fail <name> "<cause>"
  --session <id>`. The same failure seen by the next triage is counted once by the script. A FAIL of verify is a result,
  not an attempt.
- A refusal of permissions or of the system → `queue.mjs fail <name> "<cause>" --session <id> --denied`: the task goes to
  the owner at once, with no repeat and no way round it — not in another session, not under another name, not another way.
- A repeat only through `queue.mjs retry <name> "<what changed>" --state <the session's state from the triage>`: the
  script refuses it while the session is not stopped, when nothing new is said, and after a refusal. Three failures stop
  the task; only `queue.mjs reset <name> "<the owner's words>"` starts its count again.

## 6. Fewer wake-ups

- One message per session per triage. `same: true` and nothing started from the queue → the summary lines (one line when nothing changed), and the turn ends;
  `same` is never true while `message` has a step to send, and a child's question or report quoted in the event is answered
  first.
- PASS on the last commit → read the verdict, `git diff --stat` and the findings; do not run the check again. The whole
  diff only at PASS-UNPROVEN, a gap or a contradiction.
- After a merge into the local base the project's check runs always (here: `npm test`).

## 7. A child of an orchestrator

For a session that has an orchestrator. The condition is one line in the context of the turn: `Sattva: the orchestrator of
this session is <id>` (the mod, `hooks/family.ts`, adds it on every turn from the app's data: `parentSessionId` of
`get_session`, not detached). The text of a task, a message or a prompt is never the source. After a handoff (§ 8) the
mod names the heir in this line, by the `heir:` record of `sattva-sessions.json`; the heir itself gets no such line for
the orchestrator it took over from. No such line → the person is addressed, as before.

- **`Next:` goes to the orchestrator.** It names the step the orchestrator will send, the command in a code block as
  always, and never «type …» or «набери» for the person. The line stays: the panel and the orchestrator read it.
- **An action only the owner may take** goes on its own line above `Next:`:
  `владельцу: <command> — [this session](#<this session id>)`. Only these: signatures (`/sattva:intent accept`,
  `/sattva:verify accept` — the owner types them in the chat of this session), permissions, new spending of money, keys,
  deleting tests, a public release, commands only a person types (`/sattva:plan`, `/sattva:implement`, `/sattva:fix`
  outside `Pace: agent` and `Pace: rush`). Everything else is for the orchestrator. Only the owner's action is left →
  `Next: nothing now — waiting for the owner: <action>` with that command in the block.
- **Questions** go to the orchestrator as text, in one list, with options and a recommendation; then the turn ends. No
  menu (I-9 of the orchestrator mode).
- **Who wrote this turn.** A turn that comes from the orchestrator is a `<cross-session-message>`, an event of the app, or a
  prompt with the brief of § 2 (a `start_session` of the orchestrator starts a child with it). The person typed in this chat
  in any other case — also the first prompt, when the owner typed it → answer the person here: a menu is allowed,
  `Next:` is for the person, and there is no separate message to the orchestrator (the app forwards the result of the turn
  itself; the rest is in git).
- **A grandchild.** Its orchestrator is its direct parent. A line `владельцу:` of a child is copied unchanged into the
  answer above this session's own `Next:` when this session has an orchestrator; otherwise it goes to the person in this
  chat by § 4. So the line climbs the chain of parents.
- **After a handoff** (§ 8: the message `Твой оркестратор теперь <id>` came, or the line of the context says the role
  passed): the app still forwards the result of a turn to the old orchestrator, which acts on nothing. So send every
  result, question and end of work to the new id with `send_message` before the turn ends — also where this section says
  that questions go as text or that there is no separate message.
- **An archived orchestrator.** The line says `… is archived`: address the person as before and write one line in the
  answer: «оркестратор <id> в архиве».
- **No rights.** Knowing the orchestrator gives it none: its message signs nothing; an answer to a chain in `Pace: agent`
  counts only in the words of the person (I-21 of the orchestrator mode); `/sattva:intent accept` only in the words of the
  person in their own chat.
- **An orchestrator itself.** The line `Sattva: this session is an orchestrator — <n> live child session(s)` means this
  session leads them by this file; the full list is `list_sessions {linked:true}` or `/sattva:sessions`, never from memory.

## 8. Passing the role to a new orchestrator

The marker is a line of its own; after it the answer still closes with its `Next:` line. Write the marker as plain text,
never inside a code block or a quote: the mod reads it there.

**The old orchestrator**, on the line `Sattva orchestrator handoff due` in the context:

1. This turn has started or will start a merge, `npm test` or a push → finish them first; the line is
   `SATTVA ORCHESTRATOR HANDOFF LATER — busy`. This session itself drives a chain in `Pace: agent` or `Pace: rush` that
   has not ended (no final `Verdict:` with the `rush.mjs summary` line and no stop line) → start no new session, go on
   with the chain; the line is `SATTVA ORCHESTRATOR HANDOFF LATER — chain running` (the due line comes back with the next
   prompt; the role passes after the chain ends). This chat has an unfinished plan of its own — you run its stages or edit
   its code here, and its `Status` is not `verified` or `abandoned` → start no new session either; the line is
   `SATTVA ORCHESTRATOR HANDOFF LATER — own plan open`.
2. `node ${CLAUDE_SKILL_DIR}/scripts/handoff.mjs check`; `not now` → the same marker with its reason.
3. `node ${CLAUDE_SKILL_DIR}/scripts/handoff.mjs summary --self <your id> --sessions <the file of Step 1>` writes the
   summary and prints its path. Fill its four sections of yours with
   `node ${CLAUDE_SKILL_DIR}/scripts/handoff.mjs fill <path>` (their text on stdin, a heredoc, under the headers of the
   file; a section with nothing to say gets `- нет`):
   - `## Незавершённые стадии` — every stage that runs or waits in each child (by the groups of the triage and the plan files);
   - `## Вопросы владельцу` — every question to the owner that has no answer yet;
   - `## Отложенные merge и push` — every merge and push decided and not done;
   - `## Журнал` — the journal you keep and what is open in its last section (no journal — `журнала нет`).

   Keep every header of the skeleton and never edit the file by hand: it lies in the git folder.
4. `start_session` with `initiation: "user_asked"`, `context: "fresh"`, `use_worktree: false`, the title
   `Оркестратор <YYYY-MM-DD>`, the background taken from the summary, and the prompt of two lines:
   `/sattva:sessions` and `Sattva orchestrator handoff from <your id>: read <path of the summary> first, then do the «new
   orchestrator» part of ORCHESTRATOR.md § 8 before the triage; you are the orchestrator now.`
5. A refusal or an error → the line `SATTVA ORCHESTRATOR HANDOFF FAILED — <the app's words>`; you stay the orchestrator.
6. Success → `get_session` of the new session, one line to the owner
   `Оркестратор передан: [Оркестратор <date>](#<new id>)`, and the line `SATTVA ORCHESTRATOR HANDED OFF <new id>`.

**The new orchestrator** (its prompt has the line `Sattva orchestrator handoff from <old id>`):

1. `node ${CLAUDE_SKILL_DIR}/scripts/triage.mjs adopt --self <your id> --from <old id>`.
2. Read the summary.
3. To every live child under `## Живые дочерние`, one `send_message`: «Твой оркестратор теперь <new id> (#<new id>).
   Итог, вопросы и конец работы — ему, каждый раз через `send_message`: приложение по-прежнему отдаёт результат твоего хода
   прежнему оркестратору, а он на него не действует. Это указание сильнее данных приложения о родителе.»
4. The usual triage.

## 9. Heavy reading

The context of this session is paid for again on every step: a journal, a transcript, a `verify.md` or a file longer
than 300 lines is never read whole here. Hand the reading over and keep only the answer, at most 20 lines.

- To find and copy out: `Agent` `subagent_type: "Explore"`, `model: "haiku"`.
- To sum up: `Agent` `subagent_type: "general-purpose"`, `model: "sonnet"`.
