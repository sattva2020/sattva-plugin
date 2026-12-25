<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/sattva-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="assets/sattva-light.svg">
  <img src="assets/sattva-light.svg" alt="Sattva — intent-first workflow for Claude Code" width="640">
</picture>

<p>
  <strong>Process sized to the change. Intent first, plan as the spec, an independent check before and after the code.</strong><br>
  <sub>S / M / L by the size of the change · Gates held by hooks, not prompts · Verify in a clean context · Plugin for Claude Code</sub>
</p>

<p>
  <a href="#install">Install</a> &nbsp;·&nbsp;
  <a href="#how-it-works">How it works</a> &nbsp;·&nbsp;
  <a href="#commands">Commands</a> &nbsp;·&nbsp;
  <a href="docs/scenarios.md">What to run next</a> &nbsp;·&nbsp;
  <a href="docs/skills.md">Reference</a> &nbsp;·&nbsp;
  <a href="CHANGELOG.md">Changelog</a>
</p>

<p>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-1b1b1f?style=flat-square&labelColor=1b1b1f"></a>
  <a href="https://code.claude.com/docs/en/plugins"><img alt="Claude Code plugin" src="https://img.shields.io/badge/Claude%20Code-plugin-1b1b1f?style=flat-square&labelColor=1b1b1f"></a>
  <a href="https://github.com/sattva2020/sattva-plugin/releases"><img alt="Latest release" src="https://img.shields.io/github/v/release/sattva2020/sattva-plugin?style=flat-square&color=1b1b1f&labelColor=1b1b1f"></a>
</p>

English · [Русский](README.ru.md)

</div>

<hr>

## What it is

Sattva is a standalone Claude Code plugin that picks the amount of process by the size of the change. A small fix is
done at once and checked. A clear task goes through a short plan with risks. A task with open decisions runs the full
chain: `intent` → `plan` → independent check of the plan → `implement` → `verify` in a clean context.

The plan is the spec: there is no separate `spec.md`, and every row of the plan points back to a numbered intent line
(`I-1…`). Hard rules are held by hooks, not only by prompt text.

| Capability | What it gives you |
|---|---|
| **Process sized to the change** | `/sattva:start` sizes every task S, M or L. A one-line fix is edited and checked at once; only a task with open decisions runs the full chain. |
| **Intent in your words** | `grill` asks every decision that is yours, then `intent.md` records them as numbered `I-n` lines you sign off. Facts are found by the agent; decisions stay yours. |
| **The plan is the spec** | One `plan.md` with risks and a check per task, every row traced to an `I-n`. `/sattva:check` reviews it in clean contexts and reports intent coverage before you approve. |
| **Gates held by hooks** | No code edits while the plan is a draft, no `git push` or PR until verify passes. Plain Node hooks, not prompt text the model can talk itself out of. |
| **Independent verify** | A verifier that did not write the code gives every task and `I-n` a line: ok, missing, wrong or not proven. A checked box is not evidence; `PASS-UNPROVEN` instead of a claim it cannot back. |
| **Security in the chain** | `/sattva:security` audits OWASP Top 10:2025, LLM Top 10, agent/MCP config and supply chain; on L its gate sits under verify. |
| **Resume without replaying the chat** | Each stage ends in a committed file and a `Next:` command. The mod hands a long session to a clean one through the plan, offers a clean start when the prompt cache has gone cold, and counts cost per stage. |

## What you can use it for

| Use case | What it's for |
|---|---|
| **A feature with open decisions** | Your answers become `intent.md`, the plan is checked before Approve, verify runs in a clean context, push opens after PASS |
| **A bug** | `/sattva:fix`: a failing regression test in a new file first, then the smallest fix; committed tests stay locked |
| **A new or undocumented project** | `/sattva:setup` writes `CLAUDE.md`, rules and `.mcp.json`; then `architecture`, `docs`, `dockerize`, `ci` |
| **A check before deploy** | `/sattva:security` after auth, payments or input changes: `Security gate: pass \| warn \| fail` |
| **Testing by hand or by an agent** | `/sattva:qa` writes scenarios from the plan, `/sattva:qa-check human \| agent` runs them |
| **Mistakes that keep coming back** | `/sattva:evolve` turns them into `.claude/rules/` after your yes — only lessons with a proven effect or a repeat, each judged first; `/sattva:transfer` brings them from another project |
| **Coming back to a task** | `/sattva-status` names the plan and the next command; nothing to re-read in the chat |

Step-by-step routes for each: [What to run next — scenarios](docs/scenarios.md).

## Install

In Claude Code:

```text
/plugin marketplace add sattva2020/sattva-plugin
/plugin install sattva@sattva
```

Or from a shell:

```bash
claude plugin marketplace add sattva2020/sattva-plugin
claude plugin install sattva@sattva
```

Update: `claude plugin marketplace update sattva`, then `claude plugin update sattva@sattva`, then start a **new session** — an open session keeps the copy it loaded.

Try it without installing: `claude --plugin-dir <path-to-this-repo>`.

Requirements: Claude Code 2.1.218 or newer (skills with `background`), and Node.js on `PATH` for the hooks. The mod
(`/sattva-status` and the status line) needs Claude Code 2.1.287+ in the terminal or 2.1.286+ in Desktop; the hooks
work without it. Plugin skills are namespaced `sattva:`, so your personal skills in `~/.claude/skills` do not shadow
them.

## How it works

<picture>
  <img src="assets/flow-dark.svg" alt="Sattva user flow mapped onto the AI-native SDLC playbook: Plan → Design → Build → Test → Deploy → Maintain" width="100%">
</picture>

Sattva follows [Anthropic's AI-native SDLC playbook](https://claude.com/resources/articles/the-ai-native-sdlc-playbook):

| Playbook stage | Ends with | In Sattva |
|---|---|---|
| 1. Plan | `intent.md` | `/sattva:intent` — grill asks every decision that is yours, then writes intent in your words; you `accept` it |
| 2. Design | `spec.md` | folded into the plan: `/sattva:plan` writes requirements + design and runs `/sattva:check` (fresh-context analyzer + validator) before you approve |
| 3. Build | `plan.md`, then the diff | Approve, `/clear`, `/sattva:implement`: task by task; no code while the plan is draft (hook) |
| 4. Test | checks + fresh-context verifier | `/sattva:verify`: runs your build/test/lint, then an independent verifier: PASS · PASS-UNPROVEN · FAIL |
| 5. Deploy | merged PR | `git push` / `gh pr create` stay closed until verify passes (hook). Release steps (merge, push, deploy, production jobs) live in the plan's `## Release`, not in its tasks; after verify, `/sattva:implement` runs them in release mode, each one after your yes — the agent prepares the release, you authorize it |
| 6. Maintain | incident → new `intent.md` | `/sattva:fix` (regression test first), or a new `/sattva:intent` when the finding is bigger |

Not every change needs all six: `/sattva:start` sizes it first. **S** — edit and check. **M** — short plan, implement,
verify. **L** — the whole chain above.

Below the chain sits a row of tools you run when you need them: `setup` (project context), `architecture`, `docs`,
`security`, `review`, `dockerize`, `ci`, `evolve` / `transfer` (lessons into rules), `roadmap`, `ask` / `reference`,
`distill`, `qa` / `qa-check`. See the [full reference](docs/skills.md).

## See it in action

An L-level task, abridged:

```text
> /sattva:start add reminders for overdue invoices
  Level: L — several decisions are yours, touches data and notifications.
  Next: /sattva:intent → /sattva:plan → /clear → /sattva:implement → /sattva:verify
> yes
> /sattva:intent add reminders for overdue invoices
  (grill runs inside intent)
  Q1 — Who creates a reminder, the system or the user?   ➡️ Recommended: system — invoices already carry due_date (src/billing/invoice.ts:41)
  Q2 — …
  …
  Wrote docs/sattva/2026-10-12-invoice-reminders/intent.md — I-1…I-9. Read it whole and correct me.
> /sattva:intent accept docs/sattva/2026-10-12-invoice-reminders/intent.md
> /sattva:plan docs/sattva/2026-10-12-invoice-reminders/intent.md
  Settings (inferred): tests — yes · logging — standard · docs — no
  Done means: npm test green; a reminder row appears for an invoice 1 day overdue
  Risks: duplicate sends on retry · timezone of "overdue" · opt-out not stored yet
  Running /sattva:check (analyzer + validator, clean contexts)…
  Coverage: 9/9 (100%) · 2 findings: task 4 depends on task 6; "snooze" in task 8 was not requested. Apply? > yes
  Approve plan? > Approve        (Status: draft → approved, baseline commit)
> /clear
> /sattva:implement
  Tasks 1–14: 13 done, 1 BLOCKED: staging SMTP not reachable.
  Blocked on me: staging SMTP.  Changed: 11 files.  Found: no opt-out flag in the schema.
> /sattva:verify
  Done means: 1 ok, 1 not proven (email delivery). I-1…I-9: ok 7 · not proven 2. Unrequested: none.
  Verdict: PASS-UNPROVEN → verify.md. git push stays closed until you prove it or /sattva:verify accept.
> /sattva-status
  Level L · implementing · tasks 13/14 · BLOCKED 1 · cost: plan $4.10 · check $3.20 · implement $2.30   (no model call)
```

## Choose your level

The agent proposes a level, you confirm it. Any single sign of L makes the task L.

| Level | Signs | Route | What you get |
|---|---|---|---|
| **S** | the diff fits in one sentence, no user-owned decisions, there is a way to check | edit → check → report; a bug goes through `/sattva:fix` | the change, a one-line `Level: S` report; no files |
| **M** | one obvious approach, several files | `/sattva:plan <task>` → Approve → `/sattva:implement` → `/sattva:verify` | `plan.md` with a 3-line Risks block, `verify.md` |
| **L** | several decisions; data or schema; security; other teams' modules; unclear "done" | `/sattva:intent` → `/sattva:plan <intent>` (with `/sattva:check`) → Approve → new session → `/sattva:implement` → `/sattva:verify` | `intent.md`, `plan.md` with Coverage, `verify.md` |

Model per role: **Opus** judges (grill, intent, plan, check, and the verifier inside verify); **Sonnet** runs implementation
from an approved plan and the verify run itself; fixed mechanical steps run as scripts (verify's facts come from
`collect.mjs`), and **Haiku** does fact lookups. A skill's `model` applies only when a person runs the skill with `/name`,
and only for that turn. When Claude runs the skill itself, the session keeps its model. Set a subagent's model in the call
or in its agent file. The `effort` in a skill's frontmatter applies only to the turn that invokes it; for
long multi-turn plan, grill and check sessions set `/effort high` for the session.

Sattva never asks about tests, logging or docs. The plan infers them from the repository and writes a `Settings:`
line in its header; you can change it at Approve.

## Rush mode

When the deadline is burning and tokens are not the issue: `/sattva:start --rush <task>` (M → `/sattva:plan <task>
--rush`, L → `/sattva:intent --rush <idea>`). The plan header gets the line `Pace: rush`, and after Approve the chain
implement → verify → fix → verify runs by itself, in the same turn: no `/clear`, no command from you until the verdict.

- **What it does.** Every stage is a subagent with high effort on the model of its stage (Opus for plan, check and review,
  Sonnet for implement, verify and fix after verify) that reads its stage's SKILL.md; the main session only drives the chain. During implement the verifier judges finished tasks in a clean context (the early
  check, the `early` section of `agents/verifier.md`): its findings are fixed before the final verify and show up as
  `early check` lines in `## Implementation notes`; the early check writes no `verify.md` and is not a verify run. After the
  last task there is none: the final verify follows at once.
  Questions before Approve come in one batch; after Approve only a requirement conflict, a blocker for a human or an
  irreversible step asks, every other menu takes its Recommended option.
- **What stays yours.** Signing the intent (L), Approve, accept, push, release, `/sattva:review`. On the third judged
  FAIL, or on the second when the runs do not converge, the chain stops at the ceiling menu.
- **What does not change.** The final verify is full and as strict; the verifier stays independent; the Security gate
  and the push gate stay; one session per plan; your permission mode. There is no spending cap.
- **A failure** (usage limit, a failed stage, a refused tool) → one line
  `Rush остановлен на <stage>: <reason>. Продолжить: /sattva:implement <plan>`; the state stays in the plan and
  `verify.md`. The closing line: `rush: <verdict> · с одобрения <Hh Mmin> · прогонов verify <n> · токены стадий <n>`;
  the session's dollar cost is in `/sattva-status`.
- **Turn it off** by deleting the `Pace: rush` line from the plan header: the usual path follows. It cannot be switched
  on for an already approved plan. No subagents available → "rush недоступен: <reason>" and the usual path.
- **Measured** — [benchmark 2026-11-21](benchmarks/results/2026-11-21-rush.md): on small tasks where the usual chain
  passes on the first verify, rush is slower in machine time (1.2–1.7×) and costs more; on a replayed real plan of 7
  tasks it was 1.33× slower and 1.48× costlier, with 3 verify runs, the same as without rush. Rush does not cut machine
  time; what it saves is one command instead of several and no human wait between stages. In `claude -p` and CI run it
  with `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0`, or background stages are stopped after 10 minutes.

## Agent mode

Rush that starts earlier, at the plan, and that another session (an orchestrator) can start with a message. You sign only
the intent; plan → check → Approve → implement → verify (→ fix → verify) then run by themselves.

1. `/sattva:intent --agent <idea>` — the interview in one batch; the intent header gets `Pace: agent`.
2. `/sattva:intent accept <path>` — your sign-off, typed in your own chat. A message from another session never signs an
   intent. Changed the signed text later? Sign it again: until then the chain stops with `changed after accept`.
3. `/sattva:start --agent <path to intent.md>` — typed by you or sent by the orchestrator session.

Approve is set only on a check `PASS`; after three check runs the chain stops with a question. Push, merge into the main
branch, release, keys, payments, production and accepting unproven rows stay yours, and the push gate does not change.
To stop: `Pace: normal` or `Status: abandoned` in the plan header, or the message "stop".

## Orchestrator session

In Desktop a session can start child sessions, one per task. `/sattva:sessions` sorts them when the app reports on them:
finished ones are archived, unfinished ones get their next step, the rest wait for you with a reason. A task queue starts
the next task when the branch it waits for is merged, with at most four live children. The orchestrator runs on Sonnet; from
200k of context, or once a day, it passes its role to a new session with a summary. Its side panel shows what waits for
you, what is working and what is ready to merge.

## What to run next

Every Sattva answer ends with a `Next:` line — the exact command with paths, or "nothing now — waiting for …".
When more than one next step makes sense, the stage first opens a menu (recommended option first) and carries
out what you pick; statuses in reports are colored: ✅ ⚠️ ❌, 🟢 🟡 🔴.
The same command appears as the dim prompt suggestion (Tab takes it), and `/sattva-status` shows it any time.
For every situation — a plan in draft, a verify FAIL, "I only ran grill", "back after a break", "waiting for a deploy" —
see **[What to run next — scenarios](docs/scenarios.md)**.

## Commands

All 27 commands in five groups; each one with its parameters, model and "when to use" is in the
[skills reference](docs/skills.md).

| Group | Commands |
|---|---|
| **Task chain** | `start` · `grill` · `intent` · `plan` · `check` · `implement` · `verify` · `fix` · `sessions` |
| **Project context** | `setup` · `architecture` · `docs` |
| **Checks and quality** | `security` · `review` · `qa` · `qa-check` · `ask` · `pentest` · `optimize` |
| **Build and ship** | `dockerize` · `ci` |
| **Lessons and knowledge** | `roadmap` · `evolve` · `transfer` · `reference` · `distill` · `feedback` |

Every command is `/sattva:<name>`, for example `/sattva:plan <intent or task>`. Two options worth knowing:

- `/sattva:check [intent] [plan] [full]` — a repeated check looks only at what changed since the last one; `full` forces a
  whole check.
- `--coupling` on `/sattva:plan` and `/sattva:review` — an opt-in look at the module boundaries the change touches.

## Gates (hooks)

Gates apply only while there is an active plan. While it is `draft`, code edits outside the task folder are denied;
`git push` and `gh pr create` for the plan's commits stay closed until `/sattva:verify` returns PASS (in a cloud
session a push to the work branch passes, since the cloud keeps work only on the remote; the default branch and a PR
stay closed), and so do a PR, a merge or a write to the default branch through GitHub MCP tools; in a fix, committed tests are locked. Release steps (`## Release`) run after verify, each after your yes. To lift a gate:
`Status: abandoned` in the plan or `SATTVA_GATES=off`. The automatic sort of child sessions (`/sattva:sessions`,
run on the app's side-sessions event) and the hand-over of the orchestrator role have their own switch, `SATTVA_SESSIONS=off`. Task files live in `docs/sattva/<YYYY-MM-DD>-<slug>/`.

**One session per plan.** `/sattva:implement` and `/sattva:fix` take the plan before their first edit: the owner
record (worktree folder or cloud session, branch, stage, time) lives on the service branch `sattva/owners` and is
pushed to origin, so other worktrees, machines and the cloud see it; work branches, `main` and the plan folder are
untouched. A second session stops with who runs the plan and asks `Стоп` / `Забрать план`; after 2 h without a beat
the record is stale and taking over becomes the recommended answer. Offline or without origin the mark stays local,
with one warning. `SATTVA_GATES=off` turns it off too.

**Conflicts between worktrees.** In a linked worktree `/sattva:implement` (and `/sattva:fix` when it runs a fix
plan) runs `worktree-check` at start: statically, by reading files only, it compares with every live worktree of the
repo (the main checkout too) the host ports, `container_name`, Compose project name, named volumes and networks from
`docker-compose*.yml` / `compose*.yml`, `.env*` (`*PORT*`, `COMPOSE_PROJECT_NAME`), `.claude/launch.json` and
`package.json` scripts. `${VAR}` resolves from the worktree's own `.env`; what cannot be resolved (no value, a port
range, YAML anchors, inline blocks) is "not checked", never a conflict. Secret values never reach the report. On a
conflict implement shows a table (resource, value, worktree · file:line) and a hint and goes on: editing code in
parallel is safe, only environments started at the same time collide. The check does not prove isolation and runs
nothing but `git`. Manual: `node skills/implement/scripts/worktree-check.mjs [--json]`.

Every gate, release mode and the plan status flow: [`docs/gates.md`](docs/gates.md).

**Second opinion (dispatch).** The judge phases `/sattva:check`, `/sattva:review` and `/sattva:verify` can also be sent to an external agent — Codex, Gemini, a separate Claude process on another model, or any CLI given as a command template. Settings live outside the repository, in `~/.claude/sattva-dispatch.json` (`$CLAUDE_CONFIG_DIR/sattva-dispatch.json` when that variable is set), and apply only to the projects listed in `projects` (absolute repository paths). No file, or the project not listed → nothing happens. `.claude/sattva-dispatch.json` inside a project is no longer read: when it exists, the result carries a `notice` that says where to move it. The prompt reaches the CLI on `stdin` only, never in its arguments: a CLI that cannot read `stdin` cannot be used. The default is `manual`: Sattva writes the prompt to a file in `~/.claude/sattva-dispatch/`, prints a copy-ready command and starts nothing. `"mode": "auto"` runs the CLI itself, with a `timeoutMs` timeout (default 600000, at most 2147483647) and a request for a read-only run; at the timeout the whole process tree is killed (on Windows `taskkill /T /F`). A custom agent command is an argv template, not a shell string: a path with spaces goes in quotes (see the example below) and the quotes are not passed to the CLI; the program is a name on `PATH` or a full path, a relative path is refused. On Windows `.cmd` and `.bat` files run through `cmd.exe` after the values are checked, `.exe` files run directly. In `auto` a custom command does not run when its program or an argument points at a file of the project (`project-file`): keep the programs and scripts outside the project. In `auto` the answer is saved next to the prompt, in `~/.claude/sattva-dispatch/` (`dispatch-<phase>.<id>.answer.md`): only the latest answer of a phase per worktree is kept, until it is replaced or deleted, and it may hold fragments of the code. The answer is a second opinion: the built-in judge, the verdict and the gates do not change; differences are checked against `file:line` and listed under "Second opinion" for the human. `plan`, `implement` and `fix` are never dispatched: the agent that writes the code is never the one that judges it. To switch it off, remove the phase from `phases`, the project from `projects`, or the whole file.

```json
{
  "mode": "manual",
  "projects": ["D:/work/my-repo"],
  "phases": { "review": { "agent": "gemini" }, "check": { "agent": "my-cli" } },
  "agents": {
    "my-cli": { "command": "'C:\\Program Files\\nodejs\\node.exe' 'D:\\tools\\my cli\\agent.mjs' --model {model}", "defaultModel": "large" }
  }
}
```

By hand (config format: `skills/verify/references/DISPATCH.md`): check and verify take a plan, review takes exactly one target; a PR needs both full commit ids and no `--plan`.

```bash
node skills/verify/scripts/dispatch.mjs check --plan <plan.md> --json
node skills/verify/scripts/dispatch.mjs verify --plan <plan.md> --base <ref> --json
node skills/verify/scripts/dispatch.mjs review --diff staged --json
node skills/verify/scripts/dispatch.mjs review --diff unstaged --json
node skills/verify/scripts/dispatch.mjs review --base <ref> --json
node skills/verify/scripts/dispatch.mjs review --base <oid> --head <oid> --json
```

## Agent feedback

Off by default. Turn it on with the plugin option `feedback` (`/config` → plugin sattva → `feedback`) or `SATTVA_FEEDBACK=on`; `SATTVA_FEEDBACK=off` switches it off for good. When on, the chain skills (start, intent, plan, check, implement, verify, fix, review) can write a short self-report about the skill text itself — what was unclear, what they deviated from, what they guessed. They write it only when you ask with `/sattva:feedback report`, and the chat gets one line. `/sattva:feedback` shows a summary of repeated problems across projects, and on request (`/sattva:feedback judge`) a read-only judge agent checks a task's reports against the traces of its work. Records stay on your machine in `~/.claude/sattva-feedback/` and are never sent anywhere; the agents are told to write no project code or secrets, and known secret patterns are masked on a best-effort basis, not as a guarantee.

## Benchmarks

Measured on a real-world Next.js + NestJS + Supabase monorepo, in fresh isolated clones:

- plan check: 6 real findings and 0 false against 2 real and 1 false for AI Factory `improve +check`, same two plans,
  comparable cost;
- gates held live: a draft-plan code edit and a `git push` were both denied;
- S level cost about $1 on Sonnet; `verify` returns `PASS-UNPROVEN` instead of claiming what it did not prove;
- the grill benchmark is inconclusive (the user simulator leaked decisions).

Method, tables and limits: [`docs/benchmarks.md`](docs/benchmarks.md).

## Status and cost (mod)

A small TypeScript mod next to the hooks: `/sattva-status` and a status line with the plan, tasks and cost per stage
(no model call), the next command in the prompt box and as buttons, handoff to a clean session through the plan,
a **Start clean** offer when the prompt cache has gone cold, and a side panel in Desktop (`/sattva-panel`) with the
overall progress of this session and its child sessions, who waits for you, the stage of every plan, the checks and the cost. Needs Claude Code 2.1.287+ (terminal) or 2.1.286+ (Desktop).

**Economy mode** (plugin option `economy`, off by default) runs each stage on the model that fits: Opus for judgement
(grill, intent, plan, check, review, security, fix of a bug), Sonnet for execution (implement, verify, docs, fix after
verify), Haiku for Explore subagents. A stage you start sets the model: an Opus stage raises it, implement and fix after
verify bring it back to Sonnet; a model you picked by hand during a session is not touched. With the option off, only an
orchestrator session and the driver of an agent or rush chain run on Sonnet. The band shows `economy · <model>`; `/sattva-economy off|on|status` works per session.

Every element, thresholds and the interface language option: [`docs/mod.md`](docs/mod.md).

## Integrations

- **[memlab](https://github.com/sattva2020/memlab) (optional, a separate plugin).** Project memory: code and
  decision search over a symbol graph. Install it next to Sattva:

  ```text
  /plugin marketplace add sattva2020/memlab
  /plugin install memlab@memlab
  ```

  Sattva does not install or configure it. When memlab's tools are present in a session, `grill`, `intent`, `plan`,
  `check` and `fix` use `search_decisions` / `search_code` for prior decisions and code locations, and `fix` records the
  lesson with `add_note`. Without memlab everything works as before.

- **[Dokploy MCP](https://github.com/sattva2020/dokploy-mcp) (optional, `@sattva/dokploy-mcp`).** The whole Dokploy API
  through 4 gateway tools (~1% of the context): deploy, logs, domains, databases, backups. When the project deploys on
  Dokploy, `/sattva:setup` proposes it for the project `.mcp.json` (`${DOKPLOY_URL}`, `${DOKPLOY_API_KEY}`), and
  `/sattva:dockerize` mentions it in its summary.

## Built on

- [The AI-native SDLC playbook](https://claude.com/blog/the-ai-native-sdlc-playbook) (Anthropic): each stage ends in a
  committed file, the next stage starts by reading it, and review happens in a fresh context so the verdict is not
  shaped by the assumptions that produced the code.
- [Claude Code best practices](https://code.claude.com/docs/en/best-practices): skip the plan when the diff fits in a
  sentence, give Claude a way to verify its work, use hooks for hard rules, research in subagents, implement in a new
  session, review in a clean context.

Adapted: the playbook has a `spec.md` between intent and plan; Sattva drops it, **the plan is the spec**. The S/M/L
levels are new here.

Credits: 21 skills are ported from [AI Factory](https://github.com/lee-to/ai-factory) 2.19.0 (MIT) and reworked, 5 of
its skills are replaced by Claude Code mechanisms and 6 are skipped; what was taken and why is in
[`docs/ai-factory.md`](docs/ai-factory.md). Attribution: [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

## Known limitations

- Hooks were tested on Windows (PowerShell and Git Bash). macOS and Linux are untested; the CI matrix runs the unit
  tests on both, but live runs are not covered.
- The headless test harness needs your own project and your own scenarios; none ship with the repo.
- The grill benchmark is inconclusive, so "better than a general grilling skill" is not claimed.
- Results come from one corpus with one run per scenario.

## Contributing, feedback, security

- Read [`CONTRIBUTING.md`](CONTRIBUTING.md) before opening a PR; start with an issue or a Discussion.
- Share how it went for you via the *Feedback* issue form or [Discussions](https://github.com/sattva2020/sattva-plugin/discussions).
- Report vulnerabilities privately, see [`SECURITY.md`](SECURITY.md). Community rules: [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md).
- Version history: [`CHANGELOG.md`](CHANGELOG.md).

## License

MIT, see [`LICENSE`](LICENSE). Parts derived from AI Factory 2.19.0 are MIT as well; see
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
