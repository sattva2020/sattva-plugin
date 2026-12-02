# Sattva vs plain Claude Code: plan + implement on a real commit

`compare.py` answers one question: given the same task, does the Sattva chain produce better code than plain Claude
Code asked to "write a plan" and "implement the plan", and at what cost? It follows the A/B a user ran for AI Factory
(`/aif-plan full` + `/aif-implement` against plain requests in fresh sessions), so the two results can sit side by side.

## A cell

- A public repository at the **parent** of a real commit, dependencies installed, with a fresh one-commit history: the
  upstream log, where the answer lives, is not there.
- Every arm gets the same task statement, written like an issue: the behaviour wanted and the public names the author
  chose (hidden tests call them), nothing about how.
- Each stage is a separate `claude -p` session, as a person would open new chats. Same model and `--effort` for every
  arm, the same appended line: *nobody will answer questions — choose the reasonable option and carry on*.
- Isolation is that of `run.py`: no global `CLAUDE.md`, memory, plugins or MCP servers; only the sattva arms load this
  checkout with `--plugin-dir`. `--max-budget-usd 10` per session, 2400 s per session.

## Arms

| arm | sessions | plugin |
|---|---|---|
| `plain` | "Write an implementation plan for the task below into PLAN.md…" → "Implement the plan in PLAN.md." | none |
| `plain-simplify` | `plain` → `/simplify` | none |
| `sattva-noverify` | `/sattva:plan <task>` → driver sets `Status: approved` and commits (stands in for the human's Approve) → `/sattva:implement <plan>` | this checkout |
| `sattva` | `sattva-noverify` → `/sattva:verify <plan>` → up to 2 × (`/sattva:fix verify` → `/sattva:verify`) until PASS / PASS-UNPROVEN | this checkout |

Sattva skills pin their own model in places (`plan` opus, `verify` sonnet with an opus verifier agent), so the sattva
arms do not follow `--model` everywhere: they run the way people use them.

## Metrics

| metric | how |
|---|---|
| hidden tests | the author's test files are put over the cell's and run; a cell is right when every one passes |
| own suite | the cell's own full test suite (`npx jest`) before the hidden files replace anything |
| project rules | `npm run check`: eslint, prettier, tsc and tsd — the project's own rules, mechanically |
| code lines / × author | lines added + removed outside tests, plan files and bench files, against the author's commit counted the same way |
| test lines, files | the same diff, test files only; number of files touched |
| cost, time, out tokens | `total_cost_usd` summed over sessions, the driver's clock, output tokens from the transcripts (subagents in) |

`--selftest` proves the instruments before any API call: the untouched cell has a zero diff and fails the hidden
tests, the author's own commit passes all of them and `npm run check`, plan and bench files are not counted.

## Tasks

| task | commit | author's size | hidden tests |
|---|---|---|---|
| `commander-reparse` | [tj/commander.js 49423a2](https://github.com/tj/commander.js/commit/49423a288b6561190461bf91231a18085e60dad4) — repeated `.parse()` calls start from clean state | 75 code / 222 test lines, 5 files | 37 in `tests/command.parse.test.js` (25 already pass on the parent) |

A task is a dict in `TASKS`: repo, sha, statement, hidden test files, test / suite / rules commands.

## Run

```bash
python compare.py --selftest
python compare.py --dry-run
python compare.py --arms all --runs 2 --cap 45
```

`--cap` stops starting new cells once the spend reaches it; cells go round-robin (every arm's first run before any
second run), so a cap cuts the arms evenly.

## What it can and cannot show

- It **can** show, on one real change, whether the chain's code passes the author's tests, keeps the project's rules
  and stays near the author's size, against the same model asked plainly, and what that costs.
- It **cannot** generalize from one task and a couple of runs per arm, and it does not exercise what Sattva is built
  for beyond a single change: decisions only a human can make (`grill`, `intent`), work across days, hook gates.
- The task statement names the public methods, because hidden tests call them; that makes the task easier for every
  arm alike.
