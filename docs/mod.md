# Sattva status and cost (mod)

[Back to README](../README.md) · [Skills reference](skills.md)

Sattva ships a small TypeScript [mod](https://code.claude.com/docs/en/plugins/mods) next to its hooks:

- **`/sattva-status`** — the active plan, its level, status, tasks done, `BLOCKED` count, `Done means`, which gates are
  on, and the cost of each stage. Answered locally, without a model call.
- **Status line** — `Sattva · L · implementing · 13/14 · $9.60` under the prompt; the band above the prompt shows the
  same cost in its title: `Sattva · L · implementing · $9.60`.
- **Cost meter** — after every turn the session's cost delta is added to the stage you ran (`/sattva:plan`,
  `check`, `implement`, …) for the active plan; `implement` and `verify` receive the measured numbers for their
  `cost:` line.
- **Next command** — after a Sattva turn the empty prompt box shows the next step with the plan path filled in
  (`/sattva:implement docs/sattva/…/plan.md`, then `/sattva:verify …`); press Tab or → to take it.
- **Next buttons** — above the prompt, from the plan status, without a model call: the plan's next command and
  `/sattva-status`, plus `/sattva:check` for an L draft with an intent or `/sattva:review` before verify on L.
  A click puts the command into the prompt box; you press Enter.
  They stay after every turn while the session works with a plan, and come back after an app restart. A new session
  in a repo with a plan it has not worked with gets one dim row naming that plan, until the first prompt.
- **File links** — file paths in answers are clickable relative to the session folder (`` `hooks/sattva.ts:86` ``
  becomes a link); only the rendering changes, the message stays as it is.
- **Handoff** — when the context grows, `/sattva-handoff` or the Hand off button (at 200k / 350k / 600k tokens;
  100k / 150k / 170k for a short window) has the agent update `plan.md`; after `/clear` the next command is already
  in the prompt box. `/clear` runs only after `SATTVA HANDOFF READY` and only if the plan really changed.
- **Back after a pause** — Claude's prompt cache lives up to an hour; after that the next answer re-reads the whole
  conversation at full price. When the last answer is 55+ minutes old, the session works with a plan and the context
  is 30k tokens or more, the band shows *Cache went cold (2 h ago): the next answer re-reads 180k from scratch* with
  two buttons. **Start clean** runs `/clear` with no model call — the history is not re-read, the plan's next command
  lands in the prompt box, and only what the plan does not hold is lost. **Save and start** is the usual handoff: one
  re-read, the agent updates the plan, then `/clear`. Sending any message hides the band. Leaving for more than an
  hour? Run `/sattva-handoff` before you go, while the cache is still warm and the write-up is cheap.
- **Side panel** (Claude Code Desktop; no errors in the terminal or VS Code, but the look is not guaranteed there).
  On top, an overall bar: how many tasks of this session and of every session below it are done, in progress, waiting for
  you, idle or unknown. A task is done when `verify` passed and all its release steps are closed; ticked plan items alone
  never make it done. Finished tasks of archived sessions stay in the count, abandoned ones are left out. Below it, a
  roadmap bar when the project has `docs/roadmap.md`. Then *Waiting for you* with the reason and the next command, this
  session's child sessions (working or waiting, with the stage trail `intent → plan → code → check → release`), the plan
  with the same trail, the checks and the cost, and a task map of the whole project: one station per task folder, a click
  shows why the task exists and its stages. One press runs `check`, `verify` or `implement` of this session's own task when
  there is no unarchived child session, or each one is known to lead another task; otherwise, and always for a sign-off, a
  release step or another task, the command only goes into the prompt box.
  Refreshed after a turn and every 30 seconds while it is seen, with no model call; when a read fails, the last data
  stays with a *stale · data from HH:MM* mark. It opens by itself when the session has a plan, an unsigned intent or child sessions; once you
  close it, it stays closed in that session, and `/sattva-panel` or the **panel** button above the prompt opens it again.
  It reads `~/.claude/sessions` (the engine's list of live sessions), the app's list of child sessions with the archived
  ones, git and its reflog, the task files and `docs/roadmap.md`. Two limits: git keeps the reflog for 90 days, the app
  lists up to 300 sessions; what cannot be known shows as *unknown*. Apart from those three
  commands nothing is sent, and message texts are not read. To turn it off, set the plugin option *Side panel* (`panel`) to off.
- **Orchestrator panel** — in a session with child sessions the panel shows *Waiting for you* and *Working* open; tests,
  ready to merge, the queue, the map, too early, idle, this session and the cost are lines with a number that open on a
  press. It stores the cost figures of each session in the mod's storage and `sattva-early.json` in the repository's git
  folder. The panel itself never merges or pushes.
- **Economy mode** — the plugin option `economy`, off by default. The mod runs each stage on the model that fits: Opus for
  judgement (grill, intent, plan, check, review, security, fix of a bug), Sonnet for execution (implement, verify, docs,
  fix after verify), Haiku for Explore subagents. An Opus stage raises the model; implement and fix after verify bring it
  back to Sonnet. A model you picked by
  hand during a session is never touched; a pick made before the first message, or right after `/clear`, looks like the
  starting model, so the stage model applies. The band shows `economy · <model>`; `/sattva-economy off|on|status` switches
  it for one session.
- **Interface language** — the band, buttons and toasts come in English, Russian, German, French or Spanish. The
  plugin option *Interface language* (`auto` by default) picks one; `auto` follows Claude Code's own `language`
  setting (`"language": "russian"`, `"Deutsch"`, … — the name or the self-name, any case), anything else is English.
  A string without a translation falls back to English. The German, French and Spanish texts are machine translations
  — corrections are welcome. The handoff request sent to the agent stays in English in every language.

Mods need Claude Code 2.1.287+ (terminal) or 2.1.286+ (Desktop). In `claude -p` the hooks run but nothing is drawn.
